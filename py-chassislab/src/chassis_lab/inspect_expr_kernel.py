"""Formulas over solver-solution signals for `clab inspect --expr`.

A formula is parsed with `ast` and walked here; nothing is `eval`ed, so
only numbers, signal names, arithmetic and whitelisted numpy functions run.
"""

import ast
import json
import operator
import re

import numpy as np

# Signal names are dotted (`pwt.characteristics.wheel_velocities.l_wc.z`),
# which Python cannot parse as a name.
_DOTTED = re.compile(r"(?<![\w.])[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+")

_BINARY = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
}
_UNARY = {ast.USub: operator.neg, ast.UAdd: operator.pos}


# The functions Optimize formulas use, under their MATLAB names.
def _reduce_or_pair(pair, reduce):
    """MATLAB `max(a)` reduces, `max(a, b)` compares element-wise."""
    return lambda a, b=None: reduce(a) if b is None else pair(a, b)


# A 3-vector signal is 3 x n: the axis of the components is 0.
_FUNCTIONS = {
    "abs": np.abs,
    "sqrt": np.sqrt,
    "sin": np.sin,
    "cos": np.cos,
    "tan": np.tan,
    "atan": np.arctan,
    "atan2": np.arctan2,
    "rad2deg": np.rad2deg,
    "deg2rad": np.deg2rad,
    "round": lambda v: np.sign(v) * np.floor(np.abs(v) + 0.5),
    "numel": lambda v: float(np.size(v)),
    "max": _reduce_or_pair(np.fmax, np.nanmax),
    "min": _reduce_or_pair(np.fmin, np.nanmin),
    "mean": np.nanmean,
    "gradient": lambda y, x=None: (
        np.gradient(y) if x is None else np.gradient(y, x)
    ),
    "cross": lambda a, b: np.cross(a, b, axis=0),
    "dot": lambda a, b: np.sum(a * b, axis=0),
    "vecnorm": lambda v: np.linalg.norm(v, axis=0),
    "interp1": lambda x, v, q: np.interp(q, x, v, left=np.nan, right=np.nan),
}


# MATLAB indexing, 1-based and inclusive: `v(i)` is one sample, `v(a:b)` a
# stretch. A stretch keeps the full length with a gap outside it, so it still
# fits the time axis.
def _sample(v, i):
    v, k = np.asarray(v), float(i)
    if k != int(k) or not 1 <= k <= v.shape[-1]:
        raise ValueError(f"index {i:g} is outside 1..{v.shape[-1]}")
    return v[..., int(k) - 1]


def _stretch(v, a, b):
    v = np.asarray(v)
    _sample(v, a), _sample(v, b)
    out = np.full(v.shape, np.nan)
    out[..., int(a) - 1 : int(b)] = v[..., int(a) - 1 : int(b)]
    return out


_FUNCTIONS |= {
    "_sample": _sample,
    "_stretch": _stretch,
    "_len": lambda v: float(np.shape(v)[-1]),
}
_COMPONENTS = {"x": 0, "y": 1, "z": 2}
_CONSTANTS = {"pi": np.pi}


def _walk(node: ast.AST, names: dict[str, np.ndarray]):
    if isinstance(node, ast.Expression):
        return _walk(node.body, names)
    if (
        isinstance(node, ast.Constant)
        and isinstance(node.value, (int, float))
        and not isinstance(node.value, bool)
    ):
        return float(node.value)
    if isinstance(node, ast.Name):
        if node.id in names:
            return names[node.id]
        if node.id in _CONSTANTS:
            return _CONSTANTS[node.id]
        raise ValueError(f"unknown name `{node.id}`")
    if isinstance(node, ast.Attribute) and node.attr in _COMPONENTS:
        value = np.asarray(_walk(node.value, names))
        if value.ndim != 2 or value.shape[0] != 3:
            raise ValueError(f"`.{node.attr}` needs a 3 x n vector")
        return value[_COMPONENTS[node.attr]]
    if isinstance(node, ast.BinOp) and type(node.op) in _BINARY:
        return _BINARY[type(node.op)](
            _walk(node.left, names), _walk(node.right, names)
        )
    if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY:
        return _UNARY[type(node.op)](_walk(node.operand, names))
    if (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and not node.keywords
    ):
        if node.func.id == "inside":
            raise ValueError(
                "`inside` needs a [volumes] entry of an optimize problem"
            )
        if node.func.id not in _FUNCTIONS:
            raise ValueError(f"unknown function `{node.func.id}`")
        return _FUNCTIONS[node.func.id](
            *(_walk(arg, names) for arg in node.args)
        )
    raise ValueError("unsupported syntax")


def _split_top(text: str, sep: str) -> list[str]:
    """`text` split at `sep` outside parentheses."""
    parts, depth, start = [], 0, 0
    for i, char in enumerate(text):
        depth += (char == "(") - (char == ")")
        if char == sep and depth == 0:
            parts.append(text[start:i])
            start = i + 1
    return [*parts, text[start:]]


def _indexing(text: str, names: dict) -> str:
    """Rewrites `name(i)` and `name(a:b)` of a known name.

    They become `_sample` and `_stretch` calls.

    `end` inside the parentheses is the name's length.
    """
    alternatives = "|".join(map(re.escape, names))
    pattern = re.compile(rf"(?<![\w.])({alternatives})\(")
    while match := pattern.search(text) if names else None:
        depth, i = 1, match.end()
        while i < len(text) and depth:
            depth += (text[i] == "(") - (text[i] == ")")
            i += 1
        if depth:
            raise ValueError("unbalanced parentheses")
        name, inner = match[1], _indexing(text[match.end() : i - 1], names)
        inner = re.sub(r"(?<![\w.])end(?![\w.])", f"_len({name})", inner)
        parts = _split_top(inner, ":")
        if len(parts) > 2 or not all(part.strip() for part in parts):
            raise ValueError(f"cannot index `{name}({inner})`")
        call = "_sample" if len(parts) == 1 else "_stretch"
        args = ",".join(parts)
        text = f"{text[: match.start()]}{call}({name},{args}){text[i:]}"
    return text


def _compute(
    formula: str,
    signals: dict[str, list],
    defs: dict[str, str],
    stack: tuple[str, ...] = (),
) -> np.ndarray:
    """The formula's array; `defs` are named formulas it may use by name."""
    names: dict[str, np.ndarray] = {}

    def mangle(match: re.Match) -> str:
        name = match[0]
        base, _, part = name.rpartition(".")
        if name in signals:
            values = np.asarray(signals[name], dtype=np.float64)
        elif part in _COMPONENTS and base in signals:
            values = np.asarray(signals[base], dtype=np.float64)[
                _COMPONENTS[part]
            ]
        elif part in _COMPONENTS and base in defs:
            values = _compute(defs[base], signals, defs, stack + (base,))
            values = values[_COMPONENTS[part]]
        else:
            raise ValueError(f"unknown signal `{name}`")
        key = f"_s{len(names)}"
        names[key] = values
        return key

    # MATLAB operators: `^` and the element-wise `.*` `./` `.^`.
    text = _DOTTED.sub(mangle, formula)
    for matlab, python in ((".^", "**"), (".*", "*"), ("./", "/"), ("^", "**")):
        text = text.replace(matlab, python)
    # Bare names: a signal such as `time`, or a defined signal.
    for name in [*signals, *defs]:
        if (
            "." in name
            or not re.search(rf"(?<![\w.]){re.escape(name)}(?![\w.])", text)
            or name in _FUNCTIONS
        ):
            continue
        if name in signals:
            names[name] = np.asarray(signals[name], dtype=np.float64)
        elif name in stack:
            raise ValueError(f"signal `{name}` uses itself")
        else:
            names[name] = _compute(defs[name], signals, defs, stack + (name,))
    try:
        tree = ast.parse(_indexing(text, names).strip(), mode="eval")
    except SyntaxError as error:
        raise ValueError(f"cannot parse `{formula}`") from error
    with np.errstate(all="ignore"):
        return np.asarray(_walk(tree, names), dtype=np.float64)


def evaluate_one(
    formula: str, signals: dict[str, list], defs: dict[str, str] | None = None
) -> list:
    """The formula's values over the time axis.

    `None` where a sample is missing or not finite.
    """
    result = _compute(formula, signals, defs or {})
    if result.ndim == 2:
        raise ValueError("a vector result needs `.x`, `.y` or `.z`")
    size = np.shape(signals["time"])[-1] if "time" in signals else 0
    if not size:
        size = np.shape(next(iter(signals.values())))[-1]
    result = np.broadcast_to(result, (size,))
    return [float(v) if np.isfinite(v) else None for v in result]


def evaluate(request: str) -> str:
    """Evaluate `{"formulas": [...], "signals": {...}, "defs": {...}}`.

    JSON in and out; the reply maps each formula to its values.
    """
    data = json.loads(request)
    defs = data.get("defs", {})
    return json.dumps(
        {f: evaluate_one(f, data["signals"], defs) for f in data["formulas"]}
    )
