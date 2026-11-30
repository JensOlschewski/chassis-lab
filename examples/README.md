# Examples

Run every command from the repository root.

| Folder                          | For                                  | Files                                                      |
| ------------------------------- | ------------------------------------ | ---------------------------------------------------------- |
| `input/`, `mappings/`, `*.toml` | `clab convert`, `analyze`, `compare` | raw simulation and measurement data, run manifests, config |
| `mlta-example/`                 | `clab solve`, `inspect`, `optimize`  | one suspension: model, design, view, optimization problem  |

## Convert, analyze, compare

The `.h5` files are generated and not committed. Convert the raw files next to
themselves (`-o dir/` derives the file name; `--yes` accepts the warnings the
example data has):

```bash
S=examples/input/raw-simulation
M=examples/input/raw-measurement
clab convert $S/example-simulation-svc.res --test svc --yes -o $S/
for t in vertical static roll; do
  clab convert $S/example-simulation-knc-$t.res --test knc --subtest $t --setup b1e0f1r1 --yes -o $S/
done
for t in vertical roll; do
  clab convert $M/example-measurement-knc-$t.acd --test knc --subtest $t --setup b0e0f1r1 --yes -o $M/
done
```

Then analyze one run, or compare simulation against measurement:

```bash
clab analyze examples/config.toml examples/input/run-simulation.toml
clab compare examples/config.toml examples/input/run-simulation.toml examples/input/run-measurement.toml
```

`example-measurement-svc.json` is already normalized and needs no convert.

`config.toml` points to the other files: `setup.toml` (fit windows, branch
detection, optional `sprung_mass_*_kg`), `mappings/` (signal names per source
and test) and `tolerances.toml` (svc, KnC vertical, roll and longitudinal).
The raw data here has no longitudinal run. To analyze one, list it in the run
manifest as `[[input.knc.longitudinal]]`.

## Solve, inspect, optimize

`mlta-example/` holds one suspension (MLTA 1E2). It needs the MKS solver, see the
README.

| File                    | Role                                                  |
| ----------------------- | ----------------------------------------------------- |
| `model.json`            | the solver model                                      |
| `model-with-param.json` | the same model with parameters, the optimizer's start |
| `design.json`           | design point values                                   |
| `view.json`             | which bodies and points the viewer draws              |
| `problem.toml`          | optimization problem, see `docs/optimize-problem.md`  |
| `rl-volume.hmascii`     | packaging volume used by `problem.toml`               |
| `bushings/`             | bushing characteristics the models refer to           |

```bash
clab solve examples/mlta-example/model.json --design examples/mlta-example/design.json --json reports/solution.json
clab optimize examples/mlta-example/problem.toml --design examples/mlta-example/design.json --json reports/optimized.json
clab inspect reports/solution.json --view examples/mlta-example/view.json
```

Outputs go to `reports/`, which is gitignored.
