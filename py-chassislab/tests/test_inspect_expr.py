import json

import numpy as np
import pytest

from chassis_lab.inspect_expr_kernel import evaluate, evaluate_one

SIGNALS = {
    "time": [0.0, 1.0, 2.0],
    "pwt.characteristics.wheel_velocities.l_wc.z": [1.0, None, 3.0],
    "m.bodies.A.cm.position.x": [2.0, 4.0, 8.0],
    "v": [[3.0, 0.0, 1.0], [4.0, 0.0, 0.0], [0.0, 2.0, 0.0]],
    "w": [[0.0, 0.0, 1.0], [0.0, 1.0, 0.0], [1.0, 0.0, 0.0]],
}
Z = "pwt.characteristics.wheel_velocities.l_wc.z"


def test_arithmetic_on_dotted_names_and_missing_samples():
    assert evaluate_one(f"{Z} * 1000", SIGNALS) == [1000.0, None, 3000.0]


def test_functions_constants_and_bare_names():
    assert evaluate_one(
        "gradient(m.bodies.A.cm.position.x, time)", SIGNALS
    ) == [2.0, 3.0, 4.0]
    assert evaluate_one("rad2deg(pi) + time", SIGNALS) == [180.0, 181.0, 182.0]
    assert evaluate_one("-sqrt(4)", SIGNALS) == [-2.0, -2.0, -2.0]


def test_division_by_zero_is_a_gap():
    assert evaluate_one("1 / (time - 1)", SIGNALS) == [-1.0, None, 1.0]


@pytest.mark.parametrize(
    "formula",
    [
        "__import__('os').system('x')",
        "time.__class__",
        "open('f')",
        "unknown.signal",
        "nope + 1",
        "time[0]",
        "lambda: 1",
        "1 +",
        "'a'",
        "True",
    ],
)
def test_everything_else_is_rejected(formula):
    with pytest.raises(ValueError):
        evaluate_one(formula, SIGNALS)


def test_evaluate_batches_formulas_as_json():
    out = json.loads(
        evaluate(
            json.dumps(
                {"formulas": ["time * 2", "time + 1"], "signals": SIGNALS}
            )
        )
    )
    assert out == {"time * 2": [0.0, 2.0, 4.0], "time + 1": [1.0, 2.0, 3.0]}


def test_vector_functions_and_components():
    assert evaluate_one("vecnorm(v)", SIGNALS) == [5.0, 2.0, 1.0]
    assert evaluate_one("dot(v, w)", SIGNALS) == [0.0, 0.0, 1.0]
    assert evaluate_one("cross(v, w).x", SIGNALS) == [4.0, -2.0, 0.0]
    assert evaluate_one("v.z * 2", SIGNALS) == [0.0, 4.0, 0.0]


def test_matlab_operators_and_scalar_functions():
    assert evaluate_one("time.^2 + time.*3 + 2^2", SIGNALS) == [4.0, 8.0, 14.0]
    assert evaluate_one("round(-2.5) + round(2.5)", SIGNALS) == [0.0] * 3
    assert evaluate_one("numel(time)", SIGNALS) == [3.0] * 3
    assert evaluate_one("max(time) + min(time, 1)", SIGNALS) == [2.0, 3.0, 3.0]
    assert evaluate_one("interp1(time, time * 2, 0.5)", SIGNALS) == [1.0] * 3


def test_inside_and_a_vector_result_are_explained():
    for formula in ("inside(vol, v)", "v"):
        with pytest.raises(ValueError):
            evaluate_one(formula, SIGNALS)


def test_defined_signals_use_each_other_in_any_order():
    defs = {"double": "time * 2", "both": "double + half", "half": "time / 2"}
    assert evaluate_one("both", SIGNALS, defs) == [0.0, 2.5, 5.0]
    assert evaluate_one("both + 1", SIGNALS, defs) == [1.0, 3.5, 6.0]


def test_defined_vector_signal_takes_components():
    assert evaluate_one("vv.y", SIGNALS, {"vv": "v * 2"}) == [8.0, 0.0, 0.0]


def test_a_signal_that_uses_itself_is_rejected():
    with pytest.raises(ValueError, match="uses itself"):
        evaluate_one("a", SIGNALS, {"a": "b + 1", "b": "a + 1"})


def test_indexing_a_defined_signal_and_a_stretch():
    defs = {"mid": "round(numel(time)/2)", "twice": "time * 2"}
    # a defined signal sampled at an index: one value, over the whole axis
    assert evaluate_one("twice(mid)", SIGNALS, defs) == [2.0, 2.0, 2.0]
    assert evaluate_one("twice(end)", SIGNALS, defs) == [4.0, 4.0, 4.0]
    # a stretch keeps its samples and leaves the rest a gap
    assert evaluate_one("twice(2:3)", SIGNALS, defs) == [None, 2.0, 4.0]
    assert evaluate_one("time(1:end-1)", SIGNALS) == [0.0, 1.0, None]


def test_an_index_outside_the_signal_is_rejected():
    with pytest.raises(ValueError, match="outside 1..3"):
        evaluate_one("time(4)", SIGNALS)
    with pytest.raises(ValueError, match="cannot index"):
        evaluate_one("time(1:2:3)", SIGNALS)


def test_trig_functions_take_radians():
    values = evaluate_one(
        "sin(deg2rad(time)) + cos(time - time) + tan(atan(time))", SIGNALS
    )
    time = np.asarray(SIGNALS["time"])
    assert values == pytest.approx(np.sin(np.deg2rad(time)) + 1 + time)
