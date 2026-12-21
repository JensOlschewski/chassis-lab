import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { resolveColor } from "./colors";

export interface SignalInfo {
  name: string;
  unit: string;
}

/** File facts from `clab inspect --json --list`; test metadata only exists for measurements. */
export interface Summary {
  source_file: string;
  source_kind: string;
  setup: string | null;
  schema_version: number;
  samples: number;
  signals: number;
  test_metadata: number | null;
  /** The summary box text, as the CLI prints it. */
  text: string;
}

export interface Signals {
  axis: number[];
  signals: (SignalInfo & { values: number[] })[];
}

export interface Curve {
  x: string;
  y: string;
  panel: number;
  color: string;
  /** Another file's signals, drawn dashed and named by `series`; the main file's when absent. */
  data?: Signals;
  series?: string;
  dash?: string;
}

interface Series {
  label: string;
  values: number[];
}

/** Selectable X/Y value: the 0-based row number, in every file kind. */
export const SAMPLE = "sample";

const PANEL_HEIGHT = 200;
const BASE_HEIGHT = 480;
const PANEL_GAP = 0.06;

export const labelOf = ({ name, unit }: SignalInfo) => (unit ? `${name} [${unit}]` : name);

/** Looks up what the user selected: the sample index, a returned signal, or a solution's `time` (its axis). */
export function seriesFor(data: Signals, name: string): Series {
  if (name === SAMPLE) return { label: SAMPLE, values: data.axis.map((_, index) => index) };
  const signal = data.signals.find((signal) => signal.name === name);
  if (!signal && name === "time") return { label: name, values: data.axis };
  return { label: labelOf(signal!), values: signal!.values };
}

/** Every signal the curves use, once each, as CSV columns after a 0-based `sample` index; shorter columns end blank. */
export function buildCsv(data: Signals, curves: Curve[]): string {
  const columns = new Map<string, number[]>();
  for (const curve of curves) {
    for (const name of [curve.x, curve.y]) {
      const { label, values } = seriesFor(curve.data ?? data, name);
      columns.set(`${curve.series ? `${curve.series}: ` : ""}${label}`, values);
    }
  }
  const quote = (cell: string) => (/[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);
  const rows = Math.max(...[...columns.values()].map((values) => values.length));
  const lines = [["sample", ...columns.keys()].map(quote).join(",")];
  for (let i = 0; i < rows; i++) lines.push([i, ...[...columns.values()].map((values) => values[i] ?? "")].join(","));
  return lines.join("\n") + "\n";
}

/** `rgb()`/`rgba()` text (what `getComputedStyle` returns) with another alpha; other colors stay as they are. */
const tint = (color: string, alpha: number) => {
  const channels = color.match(/[\d.]+/g);
  return channels && color.startsWith("rgb") ? `rgba(${channels.slice(0, 3).join(",")},${alpha})` : color;
};

/** Frame, ticks, grid and zero line of one axis. The transparent plot would otherwise get Plotly's white-page greys. */
const frameColors = (text: string) => ({
  linecolor: text,
  tickcolor: text,
  gridcolor: tint(text, 0.12),
  zerolinecolor: tint(text, 0.4),
});

const pageText = () => getComputedStyle(document.body).color;

/** Plotly names the first axis `x`/`y` and the rest `x2`/`y2`, … */
const suffix = (index: number) => (index === 0 ? "" : String(index + 1));

/** Trace and layout for curves stacked in panels, lowest panel number on top. */
export function buildChart(data: Signals, curves: Curve[], text: string) {
  const panels = [...new Set(curves.map((curve) => curve.panel))].sort((a, b) => a - b);
  const indexOf = (curve: Curve) => panels.indexOf(curve.panel);
  const sharedX = new Set(curves.map((curve) => curve.x)).size === 1;

  const traces = curves.map((curve) => {
    const source = curve.data ?? data;
    const [xs, ys] = [seriesFor(source, curve.x), seriesFor(source, curve.y)];
    const s = suffix(indexOf(curve));
    return {
      x: xs.values,
      y: ys.values,
      name: `${curve.series ? `${curve.series}: ` : ""}${ys.label} vs ${xs.label}`,
      type: "scatter",
      mode: "lines",
      line: { color: resolveColor(curve.color), width: 1.5, dash: curve.dash ?? "solid" },
      // A themed color is looked up again when the theme changes.
      meta: curve.color.startsWith("var(") ? curve.color : undefined,
      xaxis: `x${s}`,
      yaxis: `y${s}`,
    };
  });

  // An axis title is only meaningful when every curve in the panel shares it.
  const common = (members: Curve[], pick: (curve: Curve) => string) =>
    new Set(members.map(pick)).size === 1 ? seriesFor(data, pick(members[0])).label : "";

  const frame = { showline: true, mirror: true, ticks: "outside", zerolinewidth: 1, ...frameColors(text) };
  const height = (1 - PANEL_GAP * (panels.length - 1)) / panels.length;
  const axes: Record<string, object> = {};
  panels.forEach((panel, index) => {
    const members = curves.filter((curve) => curve.panel === panel);
    const s = suffix(index);
    const top = 1 - index * (height + PANEL_GAP);
    const last = index === panels.length - 1;
    // Linked X axes only label the bottom panel.
    const linked = sharedX && !last;
    axes[`yaxis${s}`] = {
      ...frame,
      domain: [top - height, top],
      anchor: `x${s}`,
      title: { text: common(members, (curve) => curve.y) },
    };
    axes[`xaxis${s}`] = {
      ...frame,
      anchor: `y${s}`,
      showticklabels: !linked,
      title: { text: linked ? "" : common(sharedX ? curves : members, (curve) => curve.x) },
      ...(sharedX && index > 0 ? { matches: "x" } : {}),
    };
  });

  const layout = {
    ...axes,
    showlegend: curves.length > 1,
    legend: { orientation: "h", y: -0.2 },
    margin: { t: 16 },
    paper_bgcolor: "transparent",
    plot_bgcolor: "transparent",
    font: { color: text },
  };
  return {
    traces,
    layout,
    axes: Object.keys(axes),
    pixels: BASE_HEIGHT + PANEL_HEIGHT * (panels.length - 1),
  };
}

/** Draws the chart and returns the layout keys of its axes. */
export async function drawChart(
  root: HTMLElement,
  data: Signals,
  curves: Curve[],
  dragmode: string | undefined,
): Promise<string[]> {
  // Plotly is large; load it on first plot only.
  const { default: Plotly } = await import("plotly.js-basic-dist-min");
  const { traces, layout, axes, pixels } = buildChart(data, curves, pageText());
  root.style.height = `${pixels}px`;
  await Plotly.newPlot(root, traces, { ...layout, dragmode }, { responsive: true, displayModeBar: false });
  return axes;
}

/** The chart as Plotly holds it now. */
type Drawn = HTMLElement & { data?: { meta?: string }[]; layout?: Record<string, unknown> };

/** Indices of the traces drawn in a themed color. */
const themedTraces = (chart: Drawn) => (chart.data ?? []).flatMap((trace, index) => (trace.meta ? [index] : []));

/** Repaints a drawn chart from the current theme: text, frame, grid, zero line and themed curves. */
export async function themeChart(chart: HTMLElement, axes: string[]): Promise<void> {
  const { default: Plotly } = await import("plotly.js-basic-dist-min");
  const text = pageText();
  await Plotly.relayout(chart, {
    "font.color": text,
    ...Object.fromEntries(axes.flatMap((axis) => Object.entries(frameColors(text)).map(([key, value]) => [`${axis}.${key}`, value]))),
  });
  for (const index of themedTraces(chart)) {
    await Plotly.restyle(chart, { "line.color": resolveColor((chart as Drawn).data![index].meta!) }, [index]);
  }
}

/** The value at a dotted path such as `xaxis.linecolor`; `undefined` when unset. */
const read = (root: unknown, path: string) =>
  path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], root);

/**
 * Runs `work` with the chart on white, black text and a black baseline, then puts back what was there.
 * The previous values are read from the chart, so a chart that is always white stays white.
 */
async function onWhite<T>(chart: Drawn, axes: string[], work: () => Promise<T>): Promise<T> {
  const { default: Plotly } = await import("plotly.js-basic-dist-min");
  const black = frameColors("black");
  const paint = {
    paper_bgcolor: "white",
    plot_bgcolor: "white",
    "font.color": "black",
    ...Object.fromEntries(axes.flatMap((axis) => Object.entries({ ...black, gridcolor: "rgba(0,0,0,0.12)", zerolinecolor: "rgba(0,0,0,0.4)" }).map(([key, value]) => [`${axis}.${key}`, value]))),
  };
  const before = Object.fromEntries(Object.keys(paint).map((key) => [key, read(chart.layout, key) ?? null]));
  const baselines = themedTraces(chart);
  const colors = baselines.map((index) => read(chart.data![index], "line.color"));
  await Plotly.relayout(chart, paint);
  if (baselines.length) await Plotly.restyle(chart, { "line.color": "black" }, baselines);
  try {
    return await work();
  } finally {
    await Plotly.relayout(chart, before);
    for (const [i, index] of baselines.entries()) await Plotly.restyle(chart, { "line.color": colors[i] }, [index]);
  }
}

/** Remembers the chart's height from the draw, so leaving fullscreen restores it. */
function toggleFullscreen(chart: HTMLElement, tools: HTMLElement, button: HTMLButtonElement): void {
  const plot = tools.parentElement!;
  const on = !plot.classList.contains("plot-full");
  plot.classList.toggle("plot-full", on);
  button.setAttribute("aria-pressed", String(on));
  button.textContent = on ? "Exit fullscreen" : "Fullscreen";
  if (on) chart.dataset.height = chart.style.height;
  chart.style.height = on ? "" : (chart.dataset.height ?? "");
  // Plotly sizes to its box once; ask it to measure again after the layout change.
  void import("plotly.js-basic-dist-min").then(({ default: Plotly }) => Plotly.relayout(chart, { autosize: true }));
}

/** Buttons beside the chart replace Plotly's own toolbar. */
export function setupTools(
  chart: HTMLElement,
  tools: HTMLElement,
  axes: () => string[],
  report: (message: string, ok?: boolean) => void,
  csv: () => string = () => "",
): void {
  const buttons = [...tools.querySelectorAll<HTMLButtonElement>("button")];
  // Esc leaves fullscreen.
  document.addEventListener("keydown", (event) => {
    const on = tools.parentElement?.classList.contains("plot-full");
    if (event.key === "Escape" && on) tools.querySelector<HTMLButtonElement>("[data-tool=fullscreen]")!.click();
  });
  tools.addEventListener("click", async (event) => {
    const button = (event.target as HTMLElement).closest("button");
    if (!button) return;
    const { default: Plotly } = await import("plotly.js-basic-dist-min");
    const tool = button.dataset.tool!;
    if (tool === "fullscreen") {
      toggleFullscreen(chart, tools, button);
      return;
    }
    if (tool === "csv") {
      try {
        const path = await save({ defaultPath: "signals.csv", filters: [{ name: "CSV", extensions: ["csv"] }] });
        if (!path) return;
        await invoke("save_file", { path, bytes: Array.from(new TextEncoder().encode(csv())) });
        report(`Saved ${path}`);
      } catch (error) {
        report(String(error), false);
      }
      return;
    }
    if (tool === "export") {
      try {
        const path = await save({ defaultPath: "plot.png", filters: [{ name: "PNG", extensions: ["png"] }] });
        if (!path) return;
        // Export on white with dark text, whatever the app theme is.
        const image = await onWhite(chart, axes(), () => Plotly.toImage(chart, { format: "png", scale: 2 }));
        const bytes = new Uint8Array(await (await fetch(image)).arrayBuffer());
        await invoke("save_file", { path, bytes: Array.from(bytes) });
        report(`Saved ${path}`);
      } catch (error) {
        report(String(error), false);
      }
      return;
    }
    if (tool === "fit") {
      await Plotly.relayout(chart, Object.fromEntries(axes().map((axis) => [`${axis}.autorange`, true])));
      return;
    }
    await Plotly.relayout(chart, { dragmode: tool });
    buttons.forEach((b) => b.dataset.tool !== "fullscreen" && b.setAttribute("aria-pressed", String(b === button)));
  });
}
