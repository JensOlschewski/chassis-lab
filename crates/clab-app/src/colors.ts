/** Same order as the Python reports: black baseline, then the compare palette. The baseline follows the theme. */
const CURVE_COLORS = ["var(--baseline)", "#e41a1c", "#377eb8", "#e7298a", "#00a6a6", "#ff7f00", "#6a3d9a"];

/** Color of the `index`th series; 0 is the baseline. A CSS color, so DOM swatches follow the theme. */
export const colorFor = (index: number) => CURVE_COLORS[index % CURVE_COLORS.length];

/** A CSS color with any `var(--x)` looked up, for canvases (Plotly, three.js) that cannot read variables. */
export function resolveColor(color: string): string {
  const name = /^var\((--[\w-]+)\)$/.exec(color)?.[1];
  return name ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : color;
}

export const resolvedColorFor = (index: number) => resolveColor(colorFor(index));

/** A round color marker for a series. */
export function swatch(index: number): HTMLSpanElement {
  const marker = document.createElement("span");
  marker.className = "swatch";
  marker.style.background = colorFor(index);
  return marker;
}
