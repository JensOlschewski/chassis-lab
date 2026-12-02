"""Formulas over solver-solution signals for `clab inspect --expr`.

A formula is parsed with `ast` and walked here; nothing is `eval`ed, so
only numbers, signal names, arithmetic and the whitelisted numpy functions can run.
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
    "round": np.round,
    "max": np.fmax,
    "min": np.fmin,
    "mean": np.nanmean,
    "gradient": lambda y, x=None: (
        np.gradient(y) if x is None else np.gradient(y, x)
    ),
}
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
        if node.func.id not in _FUNCTIONS:
            raise ValueError(f"unknown function `{node.func.id}`")
        return _FUNCTIONS[node.func.id](
            *(_walk(arg, names) for arg in node.args)
        )
    raise ValueError("unsupported syntax")


def evaluate_one(formula: str, signals: dict[str, list]) -> list:
    """The formula's values over the time axis.

    `None` where a sample is missing or not finite.
    """
    names: dict[str, np.ndarray] = {}

    def mangle(match: re.Match) -> str:
        if match[0] not in signals:
            raise ValueError(f"unknown signal `{match[0]}`")
        key = f"_s{len(names)}"
        names[key] = np.asarray(signals[match[0]], dtype=np.float64)
        return key

    text = _DOTTED.sub(mangle, formula)
    # A bare signal name such as `time`.
    for name in signals:
        if "." not in name and re.search(
            rf"(?<![\w.]){re.escape(name)}(?![\w.(])", text
        ):
            names[name] = np.asarray(signals[name], dtype=np.float64)
    try:
        tree = ast.parse(text.strip(), mode="eval")
    except SyntaxError as error:
        raise ValueError(f"cannot parse `{formula}`") from error
    size = len(next(iter(signals.values()))) if signals else 0
    with np.errstate(all="ignore"):
        result = np.broadcast_to(
            np.asarray(_walk(tree, names), dtype=np.float64), (size,)
        )
    return [float(v) if np.isfinite(v) else None for v in result]


def evaluate(request: str) -> str:
    """Evaluate `{"formulas": [...], "signals": {...}}`; JSON in and out.

    The reply maps each formula to its values.
    """
    data = json.loads(request)
    return json.dumps(
        {f: evaluate_one(f, data["signals"]) for f in data["formulas"]}
    )
