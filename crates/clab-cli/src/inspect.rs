use std::collections::BTreeMap;
use std::fmt::Write;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use clab_core::canonical_hdf5::{CanonicalFile, SourceKind};
use clab_core::svc::SvcSimulationFile;
use clab_core::view::ViewLayout;
use clap::{Args, ValueEnum};
use serde_json::{Value, json};

use crate::{signals, solution};

#[derive(Debug, Clone, Copy, ValueEnum)]
enum Mapping {
    Svc,
    Knc,
}

#[derive(Debug, Args)]
pub(crate) struct InspectArgs {
    /// Solver solution JSON, normalized SVC JSON or HDF5 simulation/measurement file.
    file: Option<PathBuf>,
    /// Show canonical mapping requirements instead of inspecting a file.
    #[arg(long, value_enum)]
    mapping: Option<Mapping>,
    /// List all available signals or channels.
    #[arg(long)]
    list: bool,
    /// Filter signals or channels by case-insensitive catalog text.
    #[arg(long)]
    r#match: Option<String>,
    /// Restrict KnC mapping output to one subtest.
    #[arg(long)]
    subtest: Option<String>,
    /// Emit editable TOML mapping skeleton.
    #[arg(long)]
    template: bool,
    /// Read one signal by its listed name; repeatable. Requires --json.
    #[arg(long)]
    signal: Vec<String>,
    /// Evaluate a formula over the signals of a solver solution or HDF5 file, e.g. `m.bodies.A.cm.position.x * 1000`;
    /// repeatable. Requires --json.
    #[arg(long)]
    expr: Vec<String>,
    /// Name a formula the --expr formulas may use, as NAME=EXPRESSION; repeatable.
    #[arg(long, value_name = "NAME=EXPRESSION")]
    define: Vec<String>,
    /// Emit JSON for --list/--match or --signal (HDF5 or solver solution).
    #[arg(long)]
    json: bool,
    /// Show a solver solution in the terminal. An optional view file (JSON)
    /// picks the bodies and points to draw.
    #[arg(long, value_name = "FILE", num_args = 0..=1)]
    view: Option<Option<PathBuf>>,
}

pub(crate) fn inspect(args: InspectArgs) -> Result<()> {
    if let Some(mapping) = args.mapping {
        if args.file.is_some() {
            bail!("--mapping cannot be combined with FILE");
        }
        if args.list || args.r#match.is_some() {
            bail!("--list and --match require FILE");
        }
        return signals::mapping(
            Some(match mapping {
                Mapping::Svc => signals::Test::Svc,
                Mapping::Knc => signals::Test::Knc,
            }),
            args.subtest.as_deref(),
            args.template,
        );
    }
    let Some(file) = args.file else {
        bail!("FILE is required unless --mapping is provided");
    };
    if args.subtest.is_some() || args.template {
        bail!("--subtest and --template require --mapping");
    }
    if !file.is_file() {
        bail!("input file does not exist: {}", file.display());
    }
    let kind = detect(&file)?;
    if let Kind::Solution(solution) = &kind {
        if args.view.is_some()
            && (args.r#match.is_some()
                || !args.signal.is_empty()
                || !args.expr.is_empty()
                || args.list)
        {
            bail!("--view cannot be combined with signal catalog options");
        }
        if args.r#match.is_some() || args.list || !args.signal.is_empty() || !args.expr.is_empty() {
            return inspect_solution_signals(
                solution,
                args.json,
                args.list || args.r#match.is_some(),
                args.r#match.as_deref(),
                &args.signal,
                &args.expr,
                &args.define,
            );
        }
        return inspect_solution(&file, solution, args.json, args.view);
    }
    if args.view.is_some() {
        bail!("--view applies to solver solutions only");
    }
    if args.json {
        return inspect_json(
            &file,
            &kind,
            &args.signal,
            args.list || args.r#match.is_some(),
            args.r#match.as_deref(),
            &args.expr,
            &args.define,
        );
    }
    if !args.expr.is_empty() || !args.define.is_empty() {
        bail!("--expr and --define require --json");
    }
    if !args.signal.is_empty() {
        bail!("--signal requires --json");
    }
    let signals = args.list || args.r#match.is_some();
    match kind {
        Kind::SvcJson => inspect_svc_json(&file, signals, args.r#match.as_deref()),
        Kind::Hdf5 => inspect_hdf5(&file, signals, args.r#match.as_deref()),
        Kind::Solution(_) => unreachable!("handled above"),
    }
}

fn inspect_solution_signals(
    solution: &Value,
    json: bool,
    listing: bool,
    filter: Option<&str>,
    names: &[String],
    formulas: &[String],
    defines: &[String],
) -> Result<()> {
    if listing && !(names.is_empty() && formulas.is_empty()) {
        bail!("choose --list/--match or --signal/--expr, not both");
    }
    if !(names.is_empty() && formulas.is_empty()) && !json {
        bail!("--signal and --expr require --json");
    }
    let catalog = clab_core::solution::catalog(solution)?;
    let axis = &solution["time"];
    if listing {
        let n = axis.as_array().context("missing time axis")?.len();
        let needle = filter.unwrap_or("").to_ascii_lowercase();
        let rows = catalog
            .iter()
            .filter(|(name, _)| name.to_ascii_lowercase().contains(&needle));
        if json {
            let signals: Vec<_> = rows
                .map(|(name, s)| json!({"name":name,"shape":[s.rows,n],"unit":""}))
                .collect();
            println!("{}", json!({"kind":"solution","signals":signals}));
        } else {
            for (name, s) in rows {
                println!("{name}\t{}×{n}", s.rows);
            }
        }
    } else {
        let selected = names
            .iter()
            .map(|name| {
                let s = catalog
                    .get(name)
                    .with_context(|| format!("unknown solution signal `{name}`; use --list"))?;
                Ok(json!({"name": name,"unit":"","values":s.values}))
            })
            .collect::<Result<Vec<_>>>()?;
        let computed = if formulas.is_empty() {
            Vec::new()
        } else {
            crate::inspect_expr::evaluate(solution, formulas, defines)?
        };
        let selected: Vec<Value> = selected
            .into_iter()
            .chain(
                formulas
                    .iter()
                    .zip(computed)
                    .map(|(name, values)| json!({"name": name, "unit": "", "values": values})),
            )
            .collect();
        println!("{}", json!({"axis":axis,"signals":selected}));
    }
    Ok(())
}

fn inspect_solution(
    file: &Path,
    solution: &Value,
    json: bool,
    view: Option<Option<PathBuf>>,
) -> Result<()> {
    let header = format!("source: {}\nkind: solver solution\n", file.display());
    let layout = match &view {
        Some(Some(path)) => Some(ViewLayout::load(path)?),
        _ => None,
    };
    if json {
        // The layout is picked with `--view FILE`; frames exist only for body data.
        let frames = (view.is_some() || solution.get("bodies").is_some())
            .then(|| clab_core::view::frames_from_solution(solution, layout.as_ref()))
            .transpose()?;
        let summary = header + &solution::render_summary(solution)?;
        println!(
            "{}",
            json!({
                "kind": "solution",
                "summary": summary,
                "signals": solution::plot_signals(solution)?,
                "frames": frames,
            })
        );
    } else if view.is_some() {
        view_solution(solution, layout.as_ref())?;
    } else {
        print!("{header}{}", solution::render_summary(solution)?);
    }
    Ok(())
}

/// Opens the terminal viewer; shared by `inspect --view` and `solve --view`.
pub(crate) fn view_solution(solution: &Value, layout: Option<&ViewLayout>) -> Result<()> {
    let frames = clab_core::view::frames_from_solution(solution, layout)?;
    crate::view::run_viewer(frames)
}

/// What a file given to `inspect` holds.
enum Kind {
    Hdf5,
    SvcJson,
    /// A solver solution, already parsed.
    Solution(Value),
}

/// HDF5 is told by extension. A `.json` is a solver solution if it has the
/// solver's `time` and `v_hat`/`bodies` fields (`v_hat` marks the old format, which the
/// readers reject with a clear message), otherwise it is normalized SVC JSON
/// (whose reader reports any further problem).
fn detect(path: &Path) -> Result<Kind> {
    match extension(path).as_deref() {
        Some("h5" | "hdf5") => Ok(Kind::Hdf5),
        Some("json") => {
            let text = std::fs::read_to_string(path)
                .with_context(|| format!("cannot read '{}'", path.display()))?;
            Ok(match serde_json::from_str::<Value>(&text) {
                Ok(value)
                    if value.get("time").is_some()
                        && (value.get("v_hat").is_some() || value.get("bodies").is_some()) =>
                {
                    Kind::Solution(value)
                }
                _ => Kind::SvcJson,
            })
        }
        _ => bail!("unsupported input extension; clab inspect accepts .json, .h5, or .hdf5"),
    }
}

fn extension(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase)
}

/// Prints either the signal catalog or the axis plus the named signals' values.
fn inspect_json(
    path: &Path,
    kind: &Kind,
    names: &[String],
    list: bool,
    match_text: Option<&str>,
    formulas: &[String],
    defines: &[String],
) -> Result<()> {
    if !matches!(kind, Kind::Hdf5) {
        bail!(
            "'{}' has no signals to show: inspect needs a solver solution.json or an .h5/.hdf5 file",
            path.display()
        );
    }
    if list == (!names.is_empty() || !formulas.is_empty()) {
        bail!("--json needs exactly one of --list/--match or --signal/--expr");
    }
    let file = CanonicalFile::open(path)
        .with_context(|| format!("failed to inspect HDF5 '{}'", path.display()))?;
    let document = if list {
        let rows = match match_text {
            Some(text) => file.matching_signals(text),
            None => file.signals().iter().collect(),
        };
        let signals: Vec<_> = rows
            .into_iter()
            .map(|signal| {
                json!({
                    "name": signal.safe_name,
                    "component": signal.component,
                    "unit": signal.unit,
                    "source_path": signal.source_path,
                })
            })
            .collect();
        let summary = file.summary();
        json!({
            "summary": {
                "source_file": summary.source_file,
                "source_kind": summary.source_kind.as_str(),
                "test": summary.test,
                "subtest": summary.subtest,
                "setup": summary.setup,
                "phase": summary.phase,
                "offset_mm": summary.offset_mm,
                "schema_version": summary.schema_version,
                "samples": summary.sample_count,
                "signals": summary.signal_count,
                "test_metadata": (summary.source_kind == SourceKind::Measurement)
                    .then(|| file.test_info().len()),
                "text": hdf5_summary(&file)?,
            },
            "signals": signals,
        })
    } else {
        let signals = names
            .iter()
            .map(|name| {
                let signal = file.read_signal(name, None, None)?;
                Ok(json!({
                    "name": signal.info.safe_name,
                    "unit": signal.info.unit,
                    "values": signal.values,
                }))
            })
            .collect::<Result<Vec<_>>>()?;
        let axis = file.read_axis()?;
        let mut signals = signals;
        if !formulas.is_empty() {
            // Every signal a formula mentions is read; `time` is the axis unless a signal has that name.
            let all = file
                .signals()
                .iter()
                .filter(|info| {
                    formulas
                        .iter()
                        .chain(defines)
                        .any(|f| f.contains(&info.safe_name))
                })
                .map(|info| {
                    let signal = file.read_signal(&info.safe_name, None, None)?;
                    Ok((info.safe_name.clone(), json!(signal.values)))
                })
                .collect::<Result<BTreeMap<String, Value>>>()?;
            let time = json!(axis);
            let mut all: BTreeMap<&str, &Value> =
                all.iter().map(|(k, v)| (k.as_str(), v)).collect();
            all.entry("time").or_insert(&time);
            let computed = crate::inspect_expr::evaluate_signals(all, formulas, defines)?;
            signals.extend(
                formulas
                    .iter()
                    .zip(computed)
                    .map(|(name, values)| json!({"name": name, "unit": "", "values": values})),
            );
        }
        json!({ "axis": axis, "signals": signals })
    };
    println!("{document}");
    Ok(())
}

fn inspect_svc_json(path: &Path, signals: bool, match_text: Option<&str>) -> Result<()> {
    let file = SvcSimulationFile::open(path)?;
    println!("source file: {}", file.source_file());
    println!("format version: 1");
    println!("samples: {}", file.sample_count());
    println!("signals: {}", file.signals().count());
    if signals {
        println!("ENTITY\tCOMPONENT\tUNIT\tADAMS ID");
        let matches = match match_text {
            Some(text) => file.matching_signals(text),
            None => file.signals().collect(),
        };
        for signal in matches {
            let entity = if signal.source_path.is_empty() {
                &signal.entity
            } else {
                &signal.source_path
            };
            println!(
                "{}\t{}\t{}\t{}",
                entity, signal.component, signal.unit, signal.adams_id
            );
        }
    }
    Ok(())
}

/// The summary box of an HDF5 file, in the same `label: value` form as a solution's.
fn hdf5_summary(file: &CanonicalFile) -> Result<String> {
    let summary = file.summary();
    let mut out = String::new();
    writeln!(out, "source: {}", summary.source_file)?;
    writeln!(out, "kind: {}", summary.source_kind.as_str())?;
    writeln!(out, "signals: {}", summary.signal_count)?;
    writeln!(out, "samples: {}", summary.sample_count)?;
    // A simulation's axis is sample indices; only a measurement has time.
    if summary.source_kind == SourceKind::Measurement {
        let axis = file.read_axis()?;
        if let (Some(first), Some(last)) = (axis.first(), axis.last()) {
            writeln!(out, "time: {first:.4} to {last:.4}")?;
        }
    }
    for (label, value) in [
        ("test", summary.test.clone()),
        ("subtest", summary.subtest.clone()),
        ("setup", summary.setup.clone()),
        ("phase", summary.phase.clone()),
        ("offset", summary.offset_mm.map(|mm| format!("{mm} mm"))),
    ] {
        if let Some(value) = value {
            writeln!(out, "{label}: {value}")?;
        }
    }
    writeln!(out, "schema version: {}", summary.schema_version)?;
    if summary.source_kind == SourceKind::Measurement {
        writeln!(out, "test metadata: {}", file.test_info().len())?;
    }
    Ok(out)
}

fn inspect_hdf5(path: &Path, signals: bool, match_text: Option<&str>) -> Result<()> {
    let file = CanonicalFile::open(path)
        .with_context(|| format!("failed to inspect HDF5 '{}'", path.display()))?;
    if let Some(warning) = file.summary().legacy_warning() {
        eprintln!("warning: {warning}");
    }
    print!("{}", hdf5_summary(&file)?);
    if signals {
        let rows = match match_text {
            Some(text) => file.matching_signals(text),
            None => file.signals().iter().collect(),
        };
        println!("SIGNAL\tCOMPONENT\tUNIT\tSOURCE");
        for signal in rows {
            println!(
                "{}\t{}\t{}\t{}",
                signal.safe_name, signal.component, signal.unit, signal.source_path
            );
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kind_of(name: &str, text: &str) -> Result<Kind> {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join(name);
        std::fs::write(&path, text).unwrap();
        detect(&path)
    }

    #[test]
    fn json_with_solver_fields_is_a_solution() {
        assert!(matches!(
            kind_of("a.json", r#"{"time": [0.0], "v_hat": []}"#).unwrap(),
            Kind::Solution(_)
        ));
        assert!(matches!(
            kind_of("a.json", r#"{"time": [0.0], "bodies": []}"#).unwrap(),
            Kind::Solution(_)
        ));
    }

    #[test]
    fn other_json_is_left_to_the_svc_reader() {
        for text in [r#"{"schema_version": 1}"#, r#"{"time": [0.0]}"#, "not json"] {
            assert!(matches!(kind_of("a.json", text).unwrap(), Kind::SvcJson));
        }
    }

    #[test]
    fn hdf5_is_told_by_extension_and_others_are_refused() {
        assert!(matches!(kind_of("a.H5", "").unwrap(), Kind::Hdf5));
        assert!(matches!(kind_of("a.hdf5", "").unwrap(), Kind::Hdf5));
        assert!(kind_of("a.txt", "").is_err());
    }
}
