# ChassisLab

ChassisLab (Chassis Laboratory) converts, analyzes, and compares vehicle chassis
simulation and measurement data. Rust manages data and workflows. Embedded
Python provide scientific computing and plotting. The project also includes a
small MATLAB multibody solver for research and prototyping.

## Workflow

```text
convert → inspect → analyze → compare
```

🔄 **Convert** Adams `.res` simulation results or Lommel `.acd` measurements to
a common HDF5 format.

🔍 **Inspect** the signals in an HDF5 file before configuring an analysis.

📊 **Analyze** data from a single input or a run file to compute metrics and
curves.

⚖️ **Compare** candidates against a baseline.

🧮 **Solve** the kinematics of a multibody model defined in JSON.

🎯 **Optimize** a design against objectives defined in a TOML problem file.

## 👀 Preview

| Compare Plot                                                 | Debug                                                      |
| ------------------------------------------------------------ | ---------------------------------------------------------- |
| <img src="docs/assets/compare-plot-spin.png" width="450em"/> | <img src="docs/assets/debug-ride-rate.png" width="450em"/> |

## Pre-built executables

Download archive
[latest release](https://github.com/JensOlschewski/chassis-lab/releases/latest).

Extract complete archive. Keep bin/, embedded Python runtime, libraries, and
dependencies together.

```bash
bin/clab --help
```

Release archives include embedded CPython runtime and scientific dependencies.
No Python, pip, virtual environment, or Rust toolchain needed.

## Configuration ⚙️

`config.toml` is the main configuration file. One configuration can be shared
across simulation and measurement runs.

Configuration is modular. `config.toml` references setup, mappings, and optional
tolerance files.

| File                                       | Purpose                                                               |
| ------------------------------------------ | --------------------------------------------------------------------- |
| `config.toml`                              | Main configuration file                                               |
| `setup.toml`                               | General subtest setup.                                                   |
| `mappings/mappings-<source>-<test>.toml` | Maps source signals to ChassisLab signals and units                   |
| `tolerances.toml`                          | Optional absolute and relative tolerances used with (`--tolerances`). |

```toml
[physics]
gravity = 9.80665 # m/s²

[setup]
file = "setup.toml"

# Example mapping: simulation source, SVC test
[mappings.simulation.svc]
file = "mappings/mappings-simulation-svc.toml"

[compare]
file = "tolerances.toml"
```

## Commands `>_`

### 🔄 clab convert

Convert raw simulation or measurement data to HDF5. By default, the output is
written next to the input with its extension replaced by `.h5`.

```bash
clab convert input.res --test svc
```

```bash
clab convert input.acd --test knc --subtest vertical --setup b1e1f1r1
```

Lateral tests also need `--phase` and `--offset`:

```bash
clab convert lat.res --test knc --subtest lateral --setup b1e0f1r1 --phase inphase --offset 30
```

- `--output` (`-o`): Write to a specified file or directory. A path ending in
  `/` is treated as a directory and created if missing.
- `--force`: Replace an existing output file.
- `--test`: Required. Use `svc` or `knc`.
- `--subtest`: Required for `knc`; not allowed for `svc`. Use `vertical`,
  `roll`, `static`, `longitudinal`, or `lateral`.
- `--setup bXeXfXrX`: Required for `knc`. A `1` means brakes applied (`b`),
  steering engine on (`e`), or the front (`f`) or rear (`r`) anti-roll bar
  connected. A `0` means the opposite.
- `--phase`: Required for `lateral`. Use `inphase` or `antiphase` for the
  relationship between the left and right wheels' lateral forces.
- `--offset MM`: Required for `lateral`. Sets the pneumatic trail offset in mm.
- `--yes` (`-y`): Proceed without prompting when motion data disagrees with
  `--subtest`.

### 🔍 clab inspect

Inspect a h5 or solver solution json file:

```bash
clab inspect examples/input/raw-measurement/example-measurement-knc-vertical.h5 --list
```

Create a mapping template for KnC vertical analysis:

```bash
clab inspect --mapping knc --subtest vertical --template
```

- `--mapping svc|knc` shows mapping requirements without opening an input file
- `--subtest SUBTEST` filters KnC requirements, and `--template` emits a TOML
  skeleton.

A solver solution (from `clab solve --json`) prints a summary with the steps,
time range, body and joint counts and the peak velocity per body:

```bash
clab inspect reports/solution.json
clab inspect reports/solution.json --view [VIEW_FILE]
```

- For HDF5 files and solver solutions, `--list` lists available signals and
  `--match TEXT` filters the list.
- `--signal NAME --json` returns selected values and the time axis for HDF5
  files or solver solutions. Repeat `--signal` to select multiple signals;
  append `.x`, `.y`, or `.z` to select a vector component.
- `--expr FORMULA --json` evaluates a formula over the signals of a solver
  solution or an HDF5 file with numpy, e.g.
  `clab inspect solution.json --json --expr "pwt.characteristics.wheel_velocities.l_wc.z * 1000"`.
  Repeat `--expr` for several. `--define NAME=EXPRESSION` names a formula the
  others may use, in any order, like Optimize's `[signals]`. Same syntax as Optimize formulas: `+ - * / ^`,
  `.* ./ .^`, `pi`, `.x .y .z`, and `abs sqrt sin cos tan atan atan2 rad2deg deg2rad round
  numel max min mean gradient cross dot vecnorm interp1` (not `inside`). Needs
  at least one signal name; in an HDF5 file `time` is the axis. Missing or
  non-finite samples are `null`.
- In `problem.toml`, prefix a listed solution path with its `[models]` alias,
  e.g. `pwt.characteristics.wheel_velocities.l_wc.x`.
- `--view [FILE]` opens the solution viewer; `FILE` optionally specifies a
  layout.
- In the app, "+ Add file to compare" in the Plot section draws every curve for
  more solver solutions too, e.g. a `clab solve` result against an optimized
  `-solution.json`. The Candidates are dashed in the plot and drawn as dashed
  ghost bodies in the viewer (same bodies required); a signal missing in one is
  skipped and named in the status line.
- `--json` returns JSON. For solutions, it includes the summary, signals, and
  viewer frames; `--view FILE` selects the frame layout.

### 📊 clab analyze

Analyze one normalized input or run manifest to calculate metrics and curves.

```bash
clab analyze examples/config.toml examples/input/run-simulation.toml
```

- `--report PATH` (`-r`) write a report bundle.
- `--label NAME` (`-l`) to explicitly name the input in plot legends and report.
  The default is "Simulation" or "Measurement".
- `--debug` to include KnC rate-filter diagnostic plots in the report (needs
  `--report`).
- `--verbose` (`-v`) to print default-value warnings, also when output is
  redirected.
- `--force` to replace an existing report bundle.
- `--json` to print one JSON line per analysis section instead of console text.
  to print one JSON line per analysis section instead of console text

Create report and label.

```bash
clab analyze examples/config.toml examples/input/run-simulation.toml \
    --report reports/simulation \
    --label "Simulation"
```

### ⚖️ clab compare

Compare a baseline with one or more compatible candidates (SVC or KnC vertical
inputs).

- `--tolerances` (`-t`) for pass/fail status from config tolerances.
- `--report PATH` (`-r`) write a report bundle.
- `--label NAME` (`-l`) once per input, baseline first. An empty name keeps the
  default ("Baseline", "Curve N").
- `--debug` to include KnC rate-filter diagnostic plots in the report (needs
  `--report`).
- `--force` to replace an existing report bundle.
- `--json` to print one JSON line per comparison section instead of console
  text.

```bash
clab compare examples/config.toml \
    examples/input/run-simulation.toml \
    examples/input/run-measurement.toml \
    --tolerances --report reports/compare \
    --label "Simulation" --label "Measurement"
```

### 🧮 clab solve

Solve a multibody kinematic or compliant model defined in JSON.

- `--json [PATH]` write the solution as JSON. Without a path it writes
  `<model>-solution.json` in the current directory. A directory path receives
  that file name. The solution is format 2: `bodies` and `joints` are keyed by
  the names in the model, points too (`RM`, not `rm3`). Solutions from older
  versions need solving again; view files that name points `rl1` need `RL`.
- `--design FILE` apply design variables from a flat JSON object, e.g.
  `{"HP_L_X": 3945.2}`
- `--view [FILE]` step through the solution in a terminal viewer. An optional
  JSON view file picks bodies, points and shapes.
- `--progress` print solver progress to stderr.
- `--force` to replace an existing solution file (needs `--json`).

```bash
clab solve examples/mlta-example/model.json \
    --design examples/mlta-example/design.json \
    --json reports/solution.json
```

Without `--json` or `--view` it prints the time and the body velocities as text.

### 🎯 clab optimize

Optimize a multibody model design against objectives and constraints defined in
a TOML problem file.

- `--design FILE` start from design variables in a JSON file, or from the
  `design` of a result file written by `--json`. Without it, optimization starts
  at the midpoint of the problem bounds.
- `--dry-run` evaluate the starting design without optimization.
- `--json [PATH]` write the result as JSON: `design`, `start_design`,
  `objectives`, `constraints`, `J`, `start_J` and `fmincon`. Without a path, it writes
  `<problem>-optimized.json` in the current directory. A directory path receives
  that file name.
  Beside it, `<result>-<model>-solution.json` holds the solution (motion) of
  each model for the final design, ready for `clab inspect`.
- `--force` replace an existing JSON output (requires `--json`).
- `--progress` print optimizer progress to stderr.
- `--yes` (`-y`) proceed without prompting when `--design` is not given.

```bash
clab optimize examples/mlta-example/problem.toml \
    --design examples/mlta-example/design.json \
    --json reports/optimized.json
```

#### `clab` on the command line

The desktop app includes clab, which means no separate CLI installation is
needed.

#### MATLAB Runtime and `mks_solver`

Desktop and `clab` archives ship `mks_solver` and a small installer for the
Runtime. `clab runtime install` (or the **Install MATLAB Runtime…** button in
the Solve pane) installs the Runtime for the current user. Environment variables
(only needed for non-standard installs):

- `CLAB_MATLAB_RUNTIME` path to the MATLAB Runtime R2024b root. Without it
  `clab` checks the standard R2024b install locations.
- `CLAB_MKS_SOLVER` path to the `mks_solver` executable. Without it `clab` looks
  next to the `clab` executable.

```bash
export CLAB_MATLAB_RUNTIME=/opt/mcr/R2024b
export CLAB_MKS_SOLVER=$PWD/dist/mks-solver/mks_solver
```
