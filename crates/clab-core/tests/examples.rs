use clab_core::config::load_config_and_run;
use std::path::Path;

/// The shipped example config and run manifests must keep loading, so a renamed key breaks CI.
#[test]
fn example_config_loads_with_both_runs() {
    let examples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples");
    for run in ["run-simulation.toml", "run-measurement.toml"] {
        let config = load_config_and_run(
            examples.join("config.toml"),
            examples.join("input").join(run),
        )
        .unwrap_or_else(|error| panic!("{run}: {error}"));
        assert!(config.vertical.is_some() && config.roll.is_some(), "{run}");
    }
}
