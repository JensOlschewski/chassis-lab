//! Formulas over a solver solution's signals, evaluated by the embedded numpy kernel.

use std::collections::BTreeMap;

use anyhow::{Context, Result, bail};
use pyo3::prelude::*;
use pyo3::types::PyModule;
use serde_json::{Value, json};

use crate::analysis::knc::add_venv_site_packages;

const KERNEL: &str = concat!(
    include_str!("../../../py-chassislab/src/chassis_lab/inspect_expr_kernel.py"),
    "\0"
);

/// `NAME=EXPRESSION` pairs, as `--define` gives them.
fn parse_defines(defines: &[String]) -> Result<BTreeMap<&str, &str>> {
    defines
        .iter()
        .map(|define| {
            let (name, expr) = define
                .split_once('=')
                .with_context(|| format!("--define needs NAME=EXPRESSION, got `{define}`"))?;
            Ok((name.trim(), expr.trim()))
        })
        .collect()
}

/// The values of each formula over the solution's time axis, in `formulas` order.
pub(crate) fn evaluate(
    solution: &Value,
    formulas: &[String],
    defines: &[String],
) -> Result<Vec<Value>> {
    let catalog = clab_core::solution::catalog(solution)?;
    let signals = catalog.iter().map(|(name, s)| (name.as_str(), s.values));
    evaluate_signals(signals.collect(), formulas, defines)
}

/// The values of each formula over `signals`, in `formulas` order.
pub(crate) fn evaluate_signals(
    all: BTreeMap<&str, &Value>,
    formulas: &[String],
    defines: &[String],
) -> Result<Vec<Value>> {
    let defs = parse_defines(defines)?;
    // Only signals a formula mentions go to Python: a full file has thousands.
    let signals: BTreeMap<&str, &Value> = all
        .into_iter()
        .filter(|(name, _)| {
            let used = |text: &str| text.contains(name);
            formulas.iter().any(|f| used(f)) || defs.values().any(|d| used(d))
        })
        .collect();
    if signals.is_empty() {
        bail!("a formula needs at least one signal; use --list to see the names");
    }
    let request = json!({"formulas": formulas, "signals": signals, "defs": defs}).to_string();
    let reply: String = Python::attach(|py| -> PyResult<String> {
        add_venv_site_packages(py)?;
        let source =
            std::ffi::CStr::from_bytes_with_nul(KERNEL.as_bytes()).expect("NUL-terminated");
        let kernel = PyModule::from_code(
            py,
            source,
            c"inspect_expr_kernel.py",
            c"chassis_lab.inspect_expr_kernel",
        )?;
        kernel.getattr("evaluate")?.call1((request,))?.extract()
    })
    .map_err(|error| {
        Python::attach(|py| match error.get_type(py).name() {
            Ok(kind) if kind == "ValueError" => anyhow::anyhow!("{}", error.value(py)),
            _ => anyhow::anyhow!("formula evaluation failed (is numpy installed?): {error}"),
        })
    })?;
    let mut values: BTreeMap<String, Value> =
        serde_json::from_str(&reply).context("kernel reply")?;
    formulas
        .iter()
        .map(|f| {
            values
                .remove(f)
                .with_context(|| format!("no result for `{f}`"))
        })
        .collect()
}
