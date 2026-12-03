import { invoke } from "@tauri-apps/api/core";
import { setupBrowse } from "./browse";
import { colorFor } from "./colors";
import { AXIS, Curve, SignalInfo, Signals, Summary, drawChart, labelOf, setupTools } from "./chart";
import { roleOf, setupReport } from "./report";
import { pick } from "./browse";
import { FUNCTIONS, attachCompletion } from "./complete";
import type { Viewer, ViewFrame } from "./viewer";
import { setupGrid } from "./grid";
import { helpMark, setupHelp } from "./help";
import { element } from "./sections";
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
}

const isSolution = (result: object): result is SolutionResult => "kind" in result && result.kind === "solution";

/** Line styles of the Candidates; the Baseline is solid. */
const DASHES = ["dash", "dot", "dashdot"];

async function inspect<T>(
  file: string,
  signals: string[],
  view?: string,
  exprs: string[] = [],
  defines: string[] = [],
): Promise<T> {
  const outcome = await run("run_inspect", { file, signals, view, exprs, defines });
  if (outcome.exit_code !== 0) {
    throw new Error(errorLine(outcome.stderr) ?? describe(outcome).message);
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
  const viewerSection = document.querySelector<HTMLDetailsElement>("#inspect-viewer-section")!;
  const plotSection = document.querySelector<HTMLDetailsElement>("#inspect-plot-section")!;
  /** A folded viewer draws nothing and holds no GPU resources. */
  const viewShown = () => viewerSection.open;
  const layout = form.elements.namedItem("view") as HTMLInputElement;
  const curvesRoot = document.querySelector<HTMLElement>("#curves")!;
  const addButton = document.querySelector<HTMLButtonElement>("#add-curve")!;
  const signalsRoot = document.querySelector<HTMLDetailsElement>("#plot-signals")!;
  const compareRoot = document.querySelector<HTMLElement>("#compare-files")!;
  const compareBox = document.querySelector<HTMLElement>("#inspect-compare")!;
  const compareButton = document.querySelector<HTMLButtonElement>("#add-compare")!;
  const file = pathForm.elements.namedItem("file") as HTMLInputElement;
  const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;

  let choices: Choice[] = [];
  let axes: string[] = [];
  /** A solver solution carries its signals with the listing; HDF5 signals are read per plot. */
  let solution: Signals | null = null;
  let viewer: Viewer | null = null;
  let scene: ViewFrame[] | null = null;
  /** The Candidates' frames, drawn dashed in the viewer. */
  let ghosts: ViewFrame[][] = [];
  let drawTurn = 0;
  let ghostTurn = 0;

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

  /** A labeled search field for one signal: type to filter, focus to list all. */
  function signalField(name: string, label: string, value: string): HTMLLabelElement {
    const wrap = document.createElement("label");
    wrap.className = "axis";
    const input = document.createElement("input");
    input.name = name;
    input.value = value;
    input.placeholder = "signal or formula…";
    input.autocomplete = "off";
    input.spellcheck = false;
    const caption = document.createElement("span");
    caption.textContent = label;
    wrap.append(caption, input);
    // `inside` needs an Optimize volume.
    attachCompletion(input, () => [...choices.map((choice) => choice.value), ...definedNames(), ...FUNCTIONS.filter((name) => name !== "inside(")], true);
    return wrap;
  }

  function addRow(): void {
    const row = document.createElement("div");
    row.className = "curve";

    const swatch = document.createElement("span");
    swatch.className = "swatch";
    const x = signalField("x", "X axis", choices.some((c) => c.value === "time") ? "time" : AXIS);
    const y = signalField("y", "Y axis", choices[1].value);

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

    const axesGroup = document.createElement("div");
    axesGroup.className = "curve-axes";
    axesGroup.append(x, y);
    const options = document.createElement("div");
    options.className = "curve-options";
    options.append(panel, visibleLabel, remove);
    row.append(swatch, axesGroup, options);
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
      const [x, y] = row.querySelectorAll("input");
      return {
        x: x.value.trim(),
        y: y.value.trim(),
        panel: Number(row.querySelector<HTMLSelectElement>("[name=panel]")!.value),
        plot: row.querySelector<HTMLInputElement>("[name=show]")!.checked,
      };
    });

  /** Rows the user ticked, with the color their position gives them. */
  const selectedCurves = (): Curve[] =>
    curveRows().flatMap(({ x, y, panel, plot }, index) =>
      plot ? [{ x, y, panel, color: colorFor(index) }] : [],
    );

  // Named formulas, as in Optimize's Signals table; an axis field can use a name.
  const showSignalsHelp = setupHelp(document.querySelector<HTMLDialogElement>("#inspect-help")!);
  const signalsHelp: [string, string][] = [
    ["Order", "Signals can use each other in any order"],
    ["Names", "Letters, digits and _, starting with a letter. Reserved don't use! x, y, z, xyz, end, s, pi or a function name. Use a name in an X or Y field or in another signal."],
    ["Functions", "The following Matlab functions can be used: abs sqrt atan atan2 rad2deg deg2rad round numel max min mean gradient cross dot vecnorm interp1. They run in Python (numpy) here, so edge cases can differ from MATLAB. Not available: inside, indexing like val(2:end)."],
    ["Operators", "+ - * / ^ .* ./ .^ and pi. Use .x .y .z to pick a component of a vector."],
    ["Paths", "Signals of this file by their listed name, e.g. characteristics.wheel_velocities.l_wc.z. No model alias."],
    ["problem.toml", "Take signals from problem.toml loads the [signals] of an Optimize problem. The model aliases in front of the paths (pwt.) are removed, so use it with the solution of one model. Not available for HDF5 files."],
  ];
  const defineBox = document.querySelector<HTMLInputElement>("#define-signals")!;
  const defineLabel = document.querySelector<HTMLElement>("#define-label")!;
  const signalsTable = element("table", "", "grid");
  const signalsHead = signalsTable.createTHead().insertRow();
  ["Name", "Expression", ""].forEach((text) => signalsHead.append(element("th", text)));
  const signalsBody = signalsTable.createTBody();
  // The same grid as Optimize's tables: cell selection, copy and paste.
  setupGrid(signalsBody, () => {});
  const signalsAdd = element("button", "");
  Object.assign(signalsAdd, { type: "button" });
  signalsAdd.dataset.add = "signal";
  const scroll = element("div", "", "grid-scroll");
  scroll.append(signalsTable);
  const takeButton = element("button", "Take signals from problem.toml…");
  Object.assign(takeButton, { type: "button", title: "Add the [signals] of an Optimize problem file" });
  takeButton.dataset.add = "problem";
  const signalsActions = element("div", "", "signal-actions");
  signalsActions.append(signalsAdd, takeButton);
  signalsRoot.append(scroll, signalsActions);
  // The same header as Optimize's sections.
  signalsRoot.querySelector("summary")!.append(helpMark("Signals", () => showSignalsHelp("Signals", "A named value computed from this file's signals. Use it by name in the X and Y fields.", signalsHelp)));
  new MutationObserver(() => {
    signalsAdd.textContent = `+ Add ${signalsBody.rows.length ? "another " : ""}signal`;
  }).observe(signalsBody, { childList: true });
  signalsAdd.textContent = "+ Add signal";
  // Ticking shows the table with one empty row to start with.
  defineBox.addEventListener("change", () => {
    signalsRoot.hidden = !defineBox.checked;
    signalsRoot.open = true;
    if (defineBox.checked && signalsBody.rows.length === 0) addSignalRow();
  });

  const definedNames = () => definitions().map(([name]) => name);
  /** The Signals table's filled rows as `[name, expression]`; none while the box is unticked. */
  const definitions = (): [string, string][] =>
    (defineBox.checked ? [...signalsBody.rows] : []).flatMap((row) => {
      const [name, expr] = [...row.querySelectorAll("input")].map((input) => input.value.trim());
      return name || expr ? [[name, expr] as [string, string]] : [];
    });

  function addSignalRow(name = "", expr = ""): void {
    const row = signalsBody.insertRow();
    for (const [field, value, kind] of [["name", name, "text"], ["value", expr, "expression"]]) {
      const input = document.createElement("input");
      Object.assign(input, { type: "text", name: field, value, autocomplete: "off", title: field === "name" ? "Name" : "Expression" });
      input.dataset.kind = kind;
      if (field === "value") attachCompletion(input, () => [...choices.map((choice) => choice.value), ...definedNames(), ...FUNCTIONS.filter((f) => f !== "inside(")]);
      row.insertCell().append(input);
    }
    const remove = element("button", "×");
    Object.assign(remove, { type: "button", ariaLabel: "Remove signal", title: "Remove signal" });
    remove.addEventListener("click", () => row.remove());
    row.insertCell().append(remove);
  }
  signalsAdd.addEventListener("click", () => addSignalRow());

  takeButton.addEventListener("click", async () => {
    const path = await pick(false, ["toml"]);
    if (!path) return;
    try {
      const problem = await invoke<{ models: Record<string, string>; signals: Record<string, string> }>("load_problem", { path });
      const entries = Object.entries(problem.signals ?? {});
      if (entries.length === 0) return show("The problem file has no [signals]", false);
      // This file is one model's solution: drop the alias a problem puts in front of its paths.
      const aliases = Object.keys(problem.models).map((alias) => alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const bare = (text: string) => (aliases.length ? text.replace(new RegExp(`(?<![\\w.])(?:${aliases.join("|")})\\.`, "g"), "") : text);
      // An empty first row makes room for the first signal.
      if (signalsBody.rows.length === 1 && definitions().length === 0) signalsBody.replaceChildren();
      for (const [name, expr] of entries) addSignalRow(name, bare(expr));
      defineBox.checked = true;
      signalsRoot.hidden = false;
      signalsRoot.open = true;
      show(`${entries.length} signals taken from ${path}`);
    } catch (error) {
      show(String(error), false);
    }
  });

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
    viewerSection.hidden = true;
    viewerSection.open = true;
    plotSection.open = true;
    layout.value = "";
    solution = null;
    signalsBody.replaceChildren();
    signalsRoot.hidden = true;
    defineBox.checked = false;
    defineLabel.hidden = true;
    curvesRoot.replaceChildren();
    compareRoot.replaceChildren();
    compareBox.hidden = true;
    ghosts = [];
  };

  /** Replaces the 3D view; `null`, or the Viewer button off, leaves none. */
  async function drawScene(frames: ViewFrame[] | null): Promise<void> {
    viewer?.destroy();
    viewer = null;
    const turn = ++drawTurn;
    scene = frames;
    viewRoot.hidden = !frames || !viewShown();
    if (viewRoot.hidden) return;
    const { createViewer } = await import("./viewer");
    // A newer draw (folding, a new file) started while the module loaded: it wins.
    if (turn !== drawTurn) return;
    viewer = createViewer(viewRoot, frames!, undefined, ghosts);
  }

  viewerSection.addEventListener("toggle", () => {
    if (viewShown() !== !!viewer) void drawScene(scene);
  });
  const reloadScene = async () => {
    try {
      const result = await inspect<SolutionResult>(file.value, [], layout.value.trim() || undefined);
      scene = result.frames;
      await loadGhosts();
    } catch (error) {
      show(String(error), false);
    }
  };
  layout.addEventListener("change", reloadScene);

  /** Lists the file's signals and starts with one default row; false if that failed. */
  async function loadSignals(): Promise<boolean> {
    clear();
    showBody("none");
    show("Loading signals…");
    try {
      const result = await inspect<SolutionResult | { summary: Summary; signals: SignalInfo[] }>(file.value, []);
      // Shown only now: the viewer needs a visible box to size itself.
      showBody("signals");
      let signals: SignalInfo[];
      if (isSolution(result)) {
        solution = result.signals;
        signals = solution.signals;
        summaryText.textContent = result.summary.trim();
        summaryText.hidden = false;
        // The viewer waits folded until asked for; the plot is open.
        viewerSection.hidden = !result.frames;
        viewerSection.open = false;
        plotSection.open = true;
        await drawScene(result.frames);
      } else {
        signals = result.signals;
        showInfo(result.summary);
      }
      const sorted = [...signals]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((signal) => ({ value: signal.name, text: labelOf(signal) }));
      choices = [{ value: AXIS, text: AXIS }, ...sorted];
      defineLabel.hidden = false;
      // A problem's signal paths are model paths: they only fit a solver solution.
      takeButton.hidden = !solution;
      addRow();
      updateRemoveButtons();
      compareBox.hidden = !solution;
      submit.disabled = false;
      addButton.disabled = false;
      show(`${signals.length} signals`);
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
    await open();
  });

  /** A Candidate file to draw next to the main file (the Baseline), named like in Analyze. */
  function addCompareRow(): void {
    const row = document.createElement("div");
    row.className = "input-row";
    const name = document.createElement("input");
    name.className = "name";
    name.placeholder = "name (optional)";
    name.ariaLabel = "Name";
    name.maxLength = 64;
    const path = document.createElement("input");
    path.className = "path";
    path.placeholder = "solver solution .json";
    path.addEventListener("change", () => void loadGhosts());
    path.ariaLabel = "Candidate file";
    const browse = document.createElement("button");
    browse.type = "button";
    browse.textContent = "Browse…";
    browse.addEventListener("click", async () => {
      const picked = await pick(false, ["json"]);
      if (!picked) return;
      path.value = picked;
      path.dispatchEvent(new Event("change"));
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.ariaLabel = "Remove file";
    remove.addEventListener("click", () => {
      row.remove();
      void loadGhosts();
    });
    row.append(name, path, browse, remove);
    compareRoot.append(row);
    path.focus();
  }
  compareButton.addEventListener("click", addCompareRow);

  /** Loads the Candidates' frames (same view layout) and redraws the viewer; a mismatch is named and skipped. */
  async function loadGhosts(): Promise<void> {
    const turn = ++ghostTurn;
    const found: ViewFrame[][] = [];
    const problems: string[] = [];
    const shape = (frame: ViewFrame) => frame.bodies.map(({ segments }) => segments.length).join();
    for (const row of compareRoot.querySelectorAll<HTMLElement>(".input-row")) {
      const [nameInput, pathInput] = row.querySelectorAll("input");
      const path = pathInput.value.trim();
      if (!path) continue;
      const label = nameInput.value.trim() || path;
      try {
        const result = await inspect<SolutionResult | object>(path, [], layout.value.trim() || undefined);
        if (!isSolution(result) || !result.frames) problems.push(`${label}: no bodies to draw`);
        else if (!scene || shape(result.frames[0]) !== shape(scene[0])) problems.push(`${label}: bodies differ from the main file`);
        else found.push(result.frames);
      } catch (error) {
        problems.push(`${label}: ${error}`);
      }
    }
    if (turn !== ghostTurn) return;
    ghosts = found;
    await drawScene(scene);
    show(problems.join("; "), problems.length === 0);
  }

  /** The formulas' values as signals named by their text; the Signals table's names are usable in them. */
  const withFormulas = async (path: string, formulas: string[]) => {
    const defines = definitions().map(([name, expr]) => `${name}=${expr}`);
    return (await inspect<Signals>(path, [], undefined, formulas, defines)).signals;
  };

  /** Curves for the main file and each Candidate; a signal a Candidate lacks is skipped and named in `missing`. */
  async function comparedCurves(curves: Curve[], formulas: string[]): Promise<{ curves: Curve[]; missing: string[] }> {
    const rows = [...compareRoot.querySelectorAll<HTMLElement>(".input-row")];
    if (rows.length === 0) return { curves, missing: [] };
    const missing: string[] = [];
    const out: Curve[] = curves.map((curve) => ({ ...curve, series: roleOf(0) }));
    for (const [index, row] of rows.entries()) {
      const [nameInput, pathInput] = row.querySelectorAll("input");
      const label = nameInput.value.trim() || roleOf(index + 1);
      const path = pathInput.value.trim();
      if (!path) throw new Error(`${label}: choose a file`);
      const result = await inspect<SolutionResult | object>(path, []);
      if (!isSolution(result)) throw new Error(`${label}: not a solver solution`);
      const computed = formulas.length ? await withFormulas(path, formulas).catch(() => []) : [];
      result.signals.signals.push(...computed);
      const has = (name: string) => name === AXIS || result.signals.signals.some((signal) => signal.name === name);
      for (const curve of curves) {
        const lacking = [curve.x, curve.y].filter((name) => !has(name));
        if (lacking.length) missing.push(`${lacking.join(", ")} not in ${label}`);
        else out.push({ ...curve, data: result.signals, series: label, dash: DASHES[index % DASHES.length] });
      }
    }
    return { curves: out, missing: [...new Set(missing)] };
  }

  async function plotCurves(): Promise<void> {
    const curves = selectedCurves();
    if (curves.length === 0) return show("Tick at least one curve", false);
    submit.disabled = true;
    show("Plotting…");
    try {
      // A field is a listed signal, or else a formula over the file's signals.
      const known = new Set(choices.map((choice) => choice.value));
      const used = new Set(curves.flatMap(({ x, y }) => [x, y]));
      used.delete(AXIS);
      const bad = definitions().find(([name, expr]) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(name) || !expr);
      if (bad) throw new Error(`Signal "${bad[0]}": needs a name (letters, digits, _) and an expression`);
      const formulas = [...used].filter((name) => !known.has(name));
      const names = [...used].filter((name) => known.has(name));
      // A solution already holds its signals; an HDF5 file reads the named ones and the formulas in one call.
      const data = solution
        ? // A copy: the loaded solution must not keep this plot's formulas.
          formulas.length ? { ...solution, signals: [...solution.signals, ...(await withFormulas(file.value, formulas))] } : solution
        : await inspect<Signals>(file.value, names, undefined, formulas, definitions().map(([name, expr]) => `${name}=${expr}`));
      const compared = await comparedCurves(curves, formulas);
      plot.hidden = false;
      const pressed = document.querySelector<HTMLElement>("#inspect-tools [aria-pressed=true]");
      // Keep the tool the user picked across redraws.
      axes = await drawChart(chart, data, compared.curves, pressed?.dataset.tool);
      footer.textContent = `File: ${file.value.trim()} · ${curves.length} curve${curves.length > 1 ? "s" : ""}`;
      show(compared.missing.join("; "), compared.missing.length === 0);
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
    /** Reloads `path` if it is the file on show, so a new solve replaces the old curves. */
    async reload(path: string): Promise<void> {
      const same = (a: string) => a.trim().replace(/^"|"$/g, "").trim();
      if (same(file.value) === same(path)) await open();
    },
    /** Shows a report folder (or signals file) from elsewhere in the app; the pane must be visible. */
    async show(path: string, test?: string): Promise<void> {
      file.value = path;
      await open(test);
    },
  };
}
