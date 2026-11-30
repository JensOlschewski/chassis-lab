import { invoke } from "@tauri-apps/api/core";
import { setupBrowse } from "./browse";
import { colorFor } from "./colors";
import { AXIS, Curve, SignalInfo, Signals, Summary, drawChart, labelOf, setupTools } from "./chart";
import { setupReport } from "./report";
import type { Colors, Viewer, ViewFrame, Volumes } from "./viewer";
import { describe, errorLine, run } from "./worker";

interface Choice {
  value: string;
  text: string;
}


/** `clab inspect --json` of a solver solution; HDF5 listings have no `kind`. */
interface SolutionResult {
  kind: "solution";
  summary: string;
  /** Body velocities, ready to plot. */
  signals: Signals;
  /** Null for solutions without body data. */
  frames: ViewFrame[] | null;
  /** Packaging volumes of the optimize result given as `volumes`; absent otherwise. */
  volumes?: Volumes | null;
  /** Colors of the view file; null without one. */
  colors?: Colors | null;
  /** Why the given volumes file was not used. */
  volumesError?: string;
}

const isSolution = (result: object): result is SolutionResult => "kind" in result && result.kind === "solution";

async function inspect<T>(file: string, signals: string[], view?: string, volumes?: string): Promise<T> {
  const outcome = await run("run_inspect", { file, signals, view, volumes });
  if (outcome.exit_code !== 0) {
    const message = errorLine(outcome.stderr) ?? describe(outcome).message;
    // A wrong volumes file must not hide the solution itself.
    if (volumes) {
      const result = await inspect<T>(file, signals, view);
      Object.assign(result as object, { volumesError: message });
      return result;
    }
    throw new Error(message);
  }
  return JSON.parse(outcome.stdout) as T;
}

function createSelect(options: Choice[], selected: string): HTMLSelectElement {
  const select = document.createElement("select");
  select.replaceChildren(...options.map(({ value, text }) => new Option(text, value)));
  select.value = selected;
  return select;
}

export function setupInspect() {
  const pathForm = document.querySelector<HTMLFormElement>("#inspect-form")!;
  const form = document.querySelector<HTMLFormElement>("#inspect-signals")!;
  const reportRoot = document.querySelector<HTMLElement>("#inspect-report")!;
  const status = document.querySelector<HTMLElement>("#inspect-status")!;
  const chart = document.querySelector<HTMLElement>("#inspect-chart")!;
  const plot = document.querySelector<HTMLElement>("#inspect-plot")!;
  const footer = document.querySelector<HTMLElement>("#inspect-footer")!;
  const info = document.querySelector<HTMLElement>("#inspect-info")!;
  const summaryText = document.querySelector<HTMLElement>("#inspect-summary")!;
  const viewRoot = document.querySelector<HTMLElement>("#inspect-view")!;
  const viewBar = document.querySelector<HTMLElement>("#inspect-viewbar")!;
  const viewOn = document.querySelector<HTMLButtonElement>("#inspect-view-on")!;
  const viewShown = () => viewOn.getAttribute("aria-pressed") === "true";
  /** A checkbox reveals its path field; unchecking clears the path so it no longer applies. */
  const optional = (box: string, field: string, input: HTMLInputElement, changed: () => void) => {
    const check = document.querySelector<HTMLInputElement>(box)!;
    const row = document.querySelector<HTMLElement>(field)!;
    check.addEventListener("change", () => {
      row.hidden = !check.checked;
      if (!check.checked && input.value) {
        input.value = "";
        changed();
      }
    });
    return (on: boolean) => {
      check.checked = on;
      row.hidden = !on;
    };
  };
  const layout = form.elements.namedItem("view") as HTMLInputElement;
  const curvesRoot = document.querySelector<HTMLElement>("#curves")!;
  const addButton = document.querySelector<HTMLButtonElement>("#add-curve")!;
  const file = pathForm.elements.namedItem("file") as HTMLInputElement;
  const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;

  let choices: Choice[] = [];
  let axes: string[] = [];
  /** A solver solution carries its signals with the listing; HDF5 signals are read per plot. */
  let solution: Signals | null = null;
  let viewer: Viewer | null = null;
  let scene: ViewFrame[] | null = null;
  let sceneVolumes: Volumes = {};
  let sceneColors: Colors = {};
  const volumesInput = form.elements.namedItem("volumes") as HTMLInputElement;

  const show = (message: string, ok = true) => {
    status.textContent = message;
    status.classList.toggle("error", !ok);
  };

  const report = setupReport(show);

  /** Only one body shows at a time: signals form and chart, or the report. */
  const showBody = (body: "signals" | "report" | "none") => {
    form.hidden = body !== "signals";
    reportRoot.hidden = body !== "report";
  };

  const showInfo = (summary: Summary) => {
    const fields: [string, string | number][] = [
      ["Source", summary.source_file],
      ["Kind", summary.source_kind],
      ...(summary.setup ? [["Setup", summary.setup] as [string, string]] : []),
      ["Samples", summary.samples],
      ["Signals", summary.signals],
    ];
    info.replaceChildren(
      ...fields.flatMap(([label, value]) => {
        const [dt, dd] = [document.createElement("dt"), document.createElement("dd")];
        dt.textContent = label;
        dd.textContent = String(value);
        return [dt, dd];
      }),
    );
    info.hidden = false;
  };

  const rows = () => [...curvesRoot.querySelectorAll<HTMLElement>(".curve")];

  /** Keeps swatch colors in step with row order after adding or removing rows. */
  const recolor = () =>
    rows().forEach((row, index) => {
      row.querySelector<HTMLElement>(".swatch")!.style.background = colorFor(index);
    });

  function addRow(): void {
    const row = document.createElement("div");
    row.className = "curve";

    const swatch = document.createElement("span");
    swatch.className = "swatch";
    const x = createSelect(choices, choices.some((c) => c.value === "time") ? "time" : AXIS);
    const y = createSelect(choices, choices[1].value);
    x.name = "x";
    y.name = "y";

    const visible = document.createElement("input");
    visible.type = "checkbox";
    visible.name = "show";
    visible.checked = true;
    const visibleLabel = document.createElement("label");
    visibleLabel.className = "check";
    visibleLabel.append(visible, "Plot");

    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.ariaLabel = "Remove curve";
    remove.addEventListener("click", () => {
      row.remove();
      recolor();
      syncPanels();
      updateRemoveButtons();
    });

    const panel = createSelect([], "1");
    panel.name = "panel";
    panel.ariaLabel = "Panel";

    row.append(swatch, x, y, panel, visibleLabel, remove);
    curvesRoot.append(row);
    recolor();
    syncPanels();
  }

  /** Offers panels 1..N for N rows, keeping each choice that is still valid. */
  const syncPanels = () => {
    const options = rows().map((_, index) => ({ value: String(index + 1), text: `Panel ${index + 1}` }));
    rows().forEach((row) => {
      const select = row.querySelector<HTMLSelectElement>("[name=panel]")!;
      const kept = Math.min(Number(select.value) || 1, options.length);
      select.replaceChildren(...options.map(({ value, text }) => new Option(text, value)));
      select.value = String(kept);
    });
  };

  const updateRemoveButtons = () =>
    rows().forEach((row) => {
      row.querySelector<HTMLButtonElement>("button")!.hidden = rows().length === 1;
    });

  const curveRows = () =>
    rows().map((row) => {
      const [x, y, panel] = row.querySelectorAll("select");
      return {
        x: x.value,
        y: y.value,
        panel: Number(panel.value),
        plot: row.querySelector<HTMLInputElement>("[name=show]")!.checked,
      };
    });

  /** Rows the user ticked, with the color their position gives them. */
  const selectedCurves = (): Curve[] =>
    curveRows().flatMap(({ x, y, panel, plot }, index) =>
      plot ? [{ x, y, panel, color: colorFor(index) }] : [],
    );

  setupBrowse(pathForm);
  setupBrowse(form);
  setupTools(chart, document.querySelector<HTMLElement>("#inspect-tools")!, () => axes, show);

  addButton.addEventListener("click", () => {
    addRow();
    updateRemoveButtons();
  });

  /** Drops the previous file's rows, or report, and disables plotting until signals load. */
  const clear = () => {
    report.clear();
    plot.hidden = true;
    submit.disabled = true;
    addButton.disabled = true;
    info.hidden = true;
    summaryText.hidden = true;
    drawScene(null);
    viewBar.hidden = true;
    layout.value = "";
    showLayout(false);
    showVolumes(false);
    viewOn.setAttribute("aria-pressed", "true");
    solution = null;
    curvesRoot.replaceChildren();
  };

  /** Replaces the 3D view; `null`, or the Viewer button off, leaves none. */
  async function drawScene(frames: ViewFrame[] | null, volumes: Volumes = {}, colors: Colors = {}): Promise<void> {
    viewer?.destroy();
    viewer = null;
    scene = frames;
    sceneVolumes = volumes;
    sceneColors = colors;
    viewRoot.hidden = !frames || !viewShown();
    if (viewRoot.hidden) return;
    const { createViewer } = await import("./viewer");
    viewer = createViewer(viewRoot, frames!, undefined, volumes, colors);
  }

  viewOn.addEventListener("click", () => {
    viewOn.setAttribute("aria-pressed", String(!viewShown()));
    void drawScene(scene, sceneVolumes, sceneColors);
  });
  const reloadScene = async () => {
    try {
      const result = await inspect<SolutionResult>(file.value, [], layout.value.trim() || undefined, volumesInput.value.trim() || undefined);
      await drawScene(result.frames, result.volumes ?? {}, result.colors ?? {});
      show(result.volumesError ?? "", !result.volumesError);
    } catch (error) {
      show(String(error), false);
    }
  };
  layout.addEventListener("change", reloadScene);
  volumesInput.addEventListener("change", reloadScene);
  const showLayout = optional("#inspect-layout-on", "#inspect-layout-field", layout, reloadScene);
  const showVolumes = optional("#inspect-volumes-on", "#inspect-volumes-field", volumesInput, reloadScene);

  /** Lists the file's signals and starts with one default row; false if that failed. */
  async function loadSignals(): Promise<boolean> {
    clear();
    showBody("signals");
    show("Loading signals…");
    try {
      const result = await inspect<SolutionResult | { summary: Summary; signals: SignalInfo[] }>(file.value, [], undefined, volumesInput.value.trim() || undefined);
      let signals: SignalInfo[];
      if (isSolution(result)) {
        solution = result.signals;
        signals = solution.signals;
        summaryText.textContent = result.summary;
        summaryText.hidden = false;
        viewBar.hidden = !result.frames;
        if (volumesInput.value) showVolumes(true);
        await drawScene(result.frames, result.volumes ?? {}, result.colors ?? {});
      } else {
        signals = result.signals;
        showInfo(result.summary);
      }
      const sorted = [...signals]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((signal) => ({ value: signal.name, text: labelOf(signal) }));
      choices = [{ value: AXIS, text: AXIS }, ...sorted];
      addRow();
      updateRemoveButtons();
      submit.disabled = false;
      addButton.disabled = false;
      const volumesError = isSolution(result) ? result.volumesError : undefined;
      show(volumesError ?? `${signals.length} signals`, !volumesError);
      return true;
    } catch (error) {
      show(String(error), false);
      return false;
    }
  }

  /** Opens whatever the field points at: a signals file or a report folder. */
  async function open(test?: string): Promise<"signals" | "report" | undefined> {
    clear();
    showBody("none");
    show("");
    const kind = await invoke<string>("path_kind", { path: file.value });
    if (kind === "signals") return (await loadSignals()) ? "signals" : undefined;
    else if (kind === "report") {
      showBody("report");
      await report.open(file.value, test);
      return "report";
    } else show(kind === "folder" ? "Not a report folder: report.json is missing" : "Not found", false);
  }

  file.addEventListener("change", async () => {
    volumesInput.value = "";
    await open();
  });

  async function plotCurves(): Promise<void> {
    const curves = selectedCurves();
    if (curves.length === 0) return show("Tick at least one curve", false);
    submit.disabled = true;
    show("Plotting…");
    try {
      const names = new Set(curves.flatMap(({ x, y }) => [x, y]));
      names.delete(AXIS);
      const data = solution ?? (await inspect<Signals>(file.value, [...names]));
      plot.hidden = false;
      const pressed = document.querySelector<HTMLElement>("#inspect-tools [aria-pressed=true]");
      // Keep the tool the user picked across redraws.
      axes = await drawChart(chart, data, curves, pressed?.dataset.tool);
      footer.textContent = `File: ${file.value.trim()} · ${curves.length} curve${curves.length > 1 ? "s" : ""}`;
      show("");
    } catch (error) {
      show(String(error), false);
    } finally {
      submit.disabled = false;
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    return plotCurves();
  });

  return {
    /** Shows a report folder (or signals file) from elsewhere in the app; the pane must be visible. */
    async show(path: string, test?: string, volumes = ""): Promise<void> {
      file.value = path;
      volumesInput.value = volumes;
      await open(test);
    },
  };
}
