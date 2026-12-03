# Agent notes

## Generated and local-only paths

- `target/`, `dist/`, `.venv/`: build or environment output. Do not edit or grep these.
- `ford-b479-data/`: local data, git-ignored. Do not edit it. Read only when the task names it.

## Running tests

Only run tests when the user explicitly asks. Do not run them after code changes on your own initiative. Write code, then stop unless told to test.

Activate the venv first (`source .venv/bin/activate`; the pyo3 link step needs
its Python), then run the full suite with the license gate skipped:

```bash
source .venv/bin/activate
cargo test --workspace --no-fail-fast --features skip-license-gate
```

Without `--features skip-license-gate` the CLI tests write the real
`~/Library/Application Support/clab/license.json` in parallel, and fail at
random.
