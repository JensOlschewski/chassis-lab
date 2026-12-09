//! `clab optimize`: evaluates or optimizes a design against a problem file.
//!
//! The optimization runs inside the compiled MATLAB solver (`mks_solver
//! --optimize`); this side validates the problem, starts the solver and reports.

use std::fmt::Write;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use clab_core::config::problem::Problem;
use clap::Args;
use serde_json::Value;

use crate::convert;
use crate::matlab::{self, file_path};

#[derive(Debug, Args)]
pub(crate) struct OptimizeArgs {
    /// Optimization problem TOML.
    problem: PathBuf,
    /// Start design JSON, or a result file written by --json (its optimized
    /// design). Also sets the objective scales that are not given. Without it,
    /// the start is the midpoint of the bounds.
    #[arg(long, value_name = "FILE")]
    design: Option<PathBuf>,
    /// Write the result (design, objectives, constraints, J, fmincon) to PATH:
    /// a file, or a directory that receives `<problem>-optimized.json`. Without
    /// PATH, the file goes to the current directory. Give the problem before
    /// this flag.
    #[arg(long, value_name = "PATH", num_args = 0..=1)]
    json: Option<Option<PathBuf>>,
    /// Evaluate the start design and stop.
    #[arg(long)]
    dry_run: bool,
    /// Replace an existing --json file.
    #[arg(long, requires = "json")]
    force: bool,
    /// Show optimizer progress on stderr.
    #[arg(long)]
    progress: bool,
    /// Proceed without prompting when --design is not given.
    #[arg(short, long)]
    yes: bool,
}

pub(crate) fn optimize(args: OptimizeArgs) -> Result<()> {
    let problem_file = file_path(&args.problem, "problem")?;
    let given_design = args
        .design
        .as_deref()
        .map(|path| file_path(path, "design"))
        .transpose()?;
    let problem = Problem::load(&problem_file)?;
    let output = args
        .json
        .as_ref()
        .map(|path| matlab::output_path(path.as_deref(), &args.problem, "optimized"))
        .transpose()?;
    if let Some(output) = &output {
        let mut inputs = vec![(problem_file.as_path(), "problem")];
        if let Some(design) = &given_design {
            inputs.push((design.as_path(), "design"));
        }
        matlab::check_output(output, &inputs, args.force)?;
        for alias in problem.models.keys() {
            matlab::check_output(&solution_path(output, alias), &inputs, args.force)?;
        }
    }

    let start_file;
    let design = match given_design {
        Some(design) => match result_design(&design)? {
            Some(file) => {
                start_file = file;
                start_file.path().to_path_buf()
            }
            None => design,
        },
        None => {
            start_file = midpoint_design(&problem, args.yes)?;
            start_file.path().to_path_buf()
        }
    };

    let mut problem_json = scratch_json()?;
    serde_json::to_writer(&mut problem_json, &problem.solver_json())?;
    let result_file = matlab::scratch_file(output.as_deref())?;

    let mut solver_args = vec![
        Path::new("--optimize"),
        problem_json.path(),
        result_file.path(),
        Path::new("--design"),
        design.as_path(),
    ];
    if args.dry_run {
        solver_args.push(Path::new("--dry-run"));
    }
    matlab::run_solver(
        &solver_args,
        problem_file.parent().unwrap_or(Path::new(".")),
        args.progress,
    )?;

    let mut result: Value = serde_json::from_slice(&std::fs::read(result_file.path())?)
        .context("solver wrote invalid JSON")?;
    // The motion of each model for the final design: written beside the result, not inside it.
    let solutions = result
        .as_object_mut()
        .and_then(|result| result.remove("solutions"))
        .context(
            "solver wrote no solutions: mks_solver is older than clab, rebuild or update it",
        )?;
    print!("{}", report(&result, &problem, args.dry_run)?);

    if let Some(output) = &output {
        let mut text = String::new();
        matlab::format_json(&result, 0, &mut text);
        text.push('\n');
        std::fs::write(result_file.path(), text)
            .with_context(|| format!("cannot write {}", output.display()))?;
        result_file
            .persist(output)
            .with_context(|| format!("cannot write {}", output.display()))?;
        println!();
        println!("{}", output.display());
        for (alias, solution) in solutions.as_object().into_iter().flatten() {
            let path = solution_path(output, alias);
            let mut text = String::new();
            matlab::format_json(solution, 0, &mut text);
            text.push('\n');
            std::fs::write(&path, text)
                .with_context(|| format!("cannot write {}", path.display()))?;
            println!("{}", path.display());
        }
    }
    Ok(())
}

/// Where the solution of model `alias` for the final design goes: `<result>-<alias>-solution.json`.
fn solution_path(result: &Path, alias: &str) -> PathBuf {
    let stem = result.file_stem().unwrap_or_default().to_string_lossy();
    result.with_file_name(format!("{stem}-{alias}-solution.json"))
}

fn scratch_json() -> Result<tempfile::NamedTempFile> {
    tempfile::Builder::new()
        .suffix(".json")
        .tempfile()
        .context("cannot create a scratch file")
}

/// The `design` of a result file written by `--json`, as a plain design file;
/// `None` for a plain design file, which has no object values.
fn result_design(path: &Path) -> Result<Option<tempfile::NamedTempFile>> {
    let text = std::fs::read_to_string(path)
        .with_context(|| format!("cannot read design file {}", path.display()))?;
    let value: Value = serde_json::from_str(&text)
        .with_context(|| format!("design file is not JSON: {}", path.display()))?;
    let design = &value["design"];
    if !design.is_object() {
        return Ok(None);
    }
    let mut file = scratch_json()?;
    serde_json::to_writer(&mut file, design)?;
    Ok(Some(file))
}

/// A start design at the midpoint of each bound, after the user confirms it.
fn midpoint_design(problem: &Problem, yes: bool) -> Result<tempfile::NamedTempFile> {
    let start: serde_json::Map<String, Value> = problem
        .design
        .iter()
        .map(|d| (d.name.clone(), Value::from((d.lower + d.upper) / 2.0)))
        .collect();
    let values: Vec<String> = start
        .iter()
        .map(|(name, v)| format!("{name} = {v}"))
        .collect();
    convert::confirm(
        vec![format!(
            "no --design given; starting from the midpoint of the bounds: {}",
            values.join(", ")
        )],
        yes,
    )?;
    let mut file = scratch_json()?;
    serde_json::to_writer(&mut file, &start)?;
    Ok(file)
}

/// MATLAB's `jsonencode` writes a one-element struct array as an object and an
/// empty one as `[]`.
fn items(value: &Value) -> Vec<&Value> {
    match value {
        Value::Array(items) => items.iter().collect(),
        Value::Object(_) => vec![value],
        _ => Vec::new(),
    }
}

fn number(value: &Value) -> f64 {
    value.as_f64().unwrap_or(f64::NAN)
}

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or("?")
}

fn table(header: &[&str], rows: &[Vec<String>]) -> String {
    let widths: Vec<usize> = (0..header.len())
        .map(|col| {
            rows.iter()
                .map(|row| row[col].chars().count())
                .chain([header[col].chars().count()])
                .max()
                .unwrap_or(0)
        })
        .collect();
    let mut out = String::new();
    for row in std::iter::once(header.iter().map(|s| s.to_string()).collect()).chain(rows.to_vec())
    {
        let cells: Vec<String> = row
            .iter()
            .zip(&widths)
            .map(|(cell, width)| format!("{cell:<width$}"))
            .collect();
        writeln!(out, "  {}", cells.join("  ").trim_end()).unwrap();
    }
    out
}

/// Rows without the columns at `skip`.
fn drop_columns(rows: Vec<Vec<String>>, skip: &[usize]) -> Vec<Vec<String>> {
    rows.into_iter()
        .map(|row| {
            (row.into_iter().enumerate())
                .filter(|(i, _)| !skip.contains(i))
                .map(|(_, cell)| cell)
                .collect()
        })
        .collect()
}

/// How many objectives the report lists before folding the rest into "N more".
const TOP_OBJECTIVES: usize = 5;

/// fmincon's exit flag in words.
fn exit_meaning(flag: f64) -> &'static str {
    match flag as i64 {
        1..=5 => "converged",
        0 => "iteration or evaluation limit",
        -1 => "stopped by the solver",
        -2 => "no feasible point",
        _ => "unknown",
    }
}

fn report(result: &Value, problem: &Problem, dry_run: bool) -> Result<String> {
    let mut out = String::new();
    let j = number(&result["J"]);

    // Design rows first: the header needs how many variables moved.
    let (mut moved, mut at_bound) = (0, 0);
    let rows: Vec<Vec<String>> = problem
        .design
        .iter()
        .map(|d| {
            let start = number(&result["start_design"][&d.name]);
            let design = number(&result["design"][&d.name]);
            let tol = 1e-6 * (d.upper - d.lower);
            let delta = design - start;
            moved += usize::from(delta.abs() > 1e-9);
            let mark = if (design - d.upper).abs() <= tol {
                "<- at upper bound"
            } else if (design - d.lower).abs() <= tol {
                "<- at lower bound"
            } else {
                ""
            };
            at_bound += usize::from(!mark.is_empty());
            vec![
                d.name.clone(),
                format!("{start:.6}"),
                format!("{design:.6}"),
                format!("{delta:+.3}"),
                format!("[{}, {}]", d.lower, d.upper),
                mark.to_owned(),
            ]
        })
        .collect();

    let f = &result["fmincon"];
    writeln!(out, "\nsummary")?;
    if dry_run {
        writeln!(
            out,
            "  mode: dry-run, start design evaluated, no optimization"
        )?;
        writeln!(out, "  J: {j:.4}   (start design)")?;
        writeln!(
            out,
            "  design: {} variables, {at_bound} at bound",
            rows.len()
        )?;
    } else {
        let start_j = number(&result["start_J"]);
        writeln!(
            out,
            "  mode: optimized    fmincon exit {} ({}), {} iterations, {} evaluations ({} failed)",
            number(&f["exitflag"]),
            exit_meaning(number(&f["exitflag"])),
            number(&f["iterations"]),
            number(&f["evaluations"]),
            number(&f["failed_evaluations"])
        )?;
        let change = start_j - j;
        let change = if change >= 0.0 {
            format!("improved {change:.4}")
        } else {
            format!("worse by {:.4}", -change)
        };
        writeln!(out, "  J: {start_j:.4} -> {j:.4}   ({change})")?;
        writeln!(
            out,
            "  design: {moved} of {} variables moved, {at_bound} at bound",
            rows.len()
        )?;
        if number(&f["failed_evaluations"]) > 0.0 {
            writeln!(out, "  last evaluation error: {}", text(&f["last_error"]))?;
        }
    }

    writeln!(out, "\ndesign")?;
    // A dry run has no optimized design: no design and delta columns.
    out += &if dry_run {
        table(
            &["variable", "start", "bounds", ""],
            &drop_columns(rows, &[2, 3]),
        )
    } else {
        table(
            &["variable", "start", "optimized", "delta", "bounds", ""],
            &rows,
        )
    };

    // contribution = weight * (value/scale) / sum(weight); the contributions add up to J.
    let objectives = items(&result["objectives"]);
    let weights: Vec<f64> = objectives.iter().map(|o| number(&o["weight"])).collect();
    let weight_sum: f64 = weights.iter().sum();
    let mut order: Vec<usize> = (0..objectives.len()).collect();
    let contribution = |k: usize| weights[k] * number(&objectives[k]["loss"]) / weight_sum;
    let hidden = if objectives.len() > TOP_OBJECTIVES {
        order.sort_by(|&a, &b| contribution(b).abs().total_cmp(&contribution(a).abs()));
        order.split_off(TOP_OBJECTIVES).len()
    } else {
        0
    };
    let mut rows: Vec<Vec<String>> = order
        .iter()
        .map(|&k| {
            let o = objectives[k];
            vec![
                text(&o["name"]).to_owned(),
                format!("{:.1}", weights[k]),
                format!("{:.6}", number(&o["scale"])),
                format!("{:.4}", number(&o["start"])),
                format!("{:.4}", number(&o["value"])),
                format!("{:.4}", contribution(k)),
            ]
        })
        .collect();
    rows.push(vec![
        "total (J)".to_owned(),
        String::new(),
        String::new(),
        String::new(),
        String::new(),
        format!("{j:.4}"),
    ]);
    // A dry run's value is the start value: no value column.
    let listing = if dry_run {
        table(
            &["name", "weight", "scale", "start", "contribution"],
            &drop_columns(rows, &[4]),
        )
    } else {
        table(
            &[
                "name",
                "weight",
                "scale",
                "start",
                "optimized",
                "contribution",
            ],
            &rows,
        )
    };
    let mut lines: Vec<&str> = listing.lines().collect();
    let width = lines.iter().map(|l| l.chars().count()).max().unwrap_or(2) - 2;
    let rule = format!("  {}", "-".repeat(width));
    lines.insert(lines.len() - 1, &rule);
    writeln!(out, "\nobjectives (minimized)")?;
    for line in lines {
        writeln!(out, "{line}")?;
    }
    if hidden > 0 {
        writeln!(out, "  ... {hidden} more, in the --json result")?;
    }
    let weights_note = if weights.iter().all(|&w| w == 1.0) {
        String::new()
    } else {
        format!(", sum(weight) = {weight_sum}")
    };
    writeln!(
        out,
        "  contribution = weight * (value/scale) / sum(weight){weights_note}"
    )?;

    let constraints = items(&result["constraints"]);
    if !constraints.is_empty() {
        let rows: Vec<Vec<String>> = constraints
            .iter()
            .map(|c| {
                let (value, limit) = (number(&c["value"]), number(&c["limit"]));
                let margin = number(&c["margin"]);
                let ok = c["ok"] == true;
                let status = if !ok {
                    "VIOLATED"
                } else if margin < 0.1 * limit.abs() {
                    "ok  <- near limit"
                } else {
                    "ok"
                };
                vec![
                    text(&c["name"]).to_owned(),
                    format!("{value:.6}"),
                    format!("{} {limit:.6}", text(&c["relation"])),
                    format!("{margin:.4}"),
                    status.to_owned(),
                ]
            })
            .collect();
        writeln!(out, "\nconstraints")?;
        out += &table(&["name", "value", "limit", "margin", "status"], &rows);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn problem() -> Problem {
        Problem::parse(
            r#"
[models]
m = "m.json"
[design]
A = [0, 10]
[objectives.o]
value = "m.characteristics.x"
"#,
            Path::new("/base"),
        )
        .unwrap()
    }

    #[test]
    fn reports_single_objective_object_and_no_constraints() {
        let result: Value = serde_json::json!({
            "design": {"A": 5.0}, "start_design": {"A": 1.0},
            "objectives": {"name": "o", "weight": 1, "scale": 3.0, "start": 3.0,
                "value": 2.0, "loss": 0.6667},
            "constraints": [],
            "J": 0.6667, "start_J": 1.0,
            "fmincon": {"exitflag": 1, "iterations": 4, "evaluations": 12, "failed_evaluations": 0, "last_error": ""},
        });
        let text = report(&result, &problem(), false).unwrap();
        assert!(
            text.contains("A         1.000000  5.000000   +4.000  [0, 10]"),
            "{text}"
        );
        assert!(
            text.contains("o          1.0     3.000000  3.0000  2.0000     0.6667"),
            "{text}"
        );
        assert!(text.contains("total (J)"), "{text}");
        assert!(!text.contains("constraints"));
        assert!(
            text.contains("J: 1.0000 -> 0.6667   (improved 0.3333)"),
            "{text}"
        );
        assert!(text.contains("exit 1 (converged), 4 iterations, 12 evaluations (0 failed)"));
        assert!(!text.contains("sum(weight) ="));
    }

    #[test]
    fn flags_violated_constraints() {
        let result: Value = serde_json::json!({
            "design": {"A": 1.0}, "start_design": {"A": 1.0},
            "objectives": [], "J": 1.0,
            "constraints": {"name": "c", "value": 2.0, "relation": "<=", "limit": 1.0, "margin": -1.0, "ok": false},
        });
        let text = report(&result, &problem(), true).unwrap();
        assert!(text.contains("VIOLATED"), "{text}");
        assert!(
            text.contains("mode: dry-run, start design evaluated, no optimization"),
            "{text}"
        );
        assert!(text.contains("J: 1.0000   (start design)"), "{text}");
        assert!(!text.contains("delta"), "{text}");
    }
}
