import { fuzzy } from "./fuzzy";
import { element } from "./sections";

/** Functions a formula may call, as `docs/optimize-problem.md` lists them; a bracket marks a call. */
export const FUNCTIONS = "abs sqrt sin cos tan atan atan2 rad2deg deg2rad round numel max min mean gradient cross dot vecnorm interp1 inside".split(" ").map((name) => `${name}(`);

const WORD = /[A-Za-z0-9_.]/;

/** The identifier-like text left of the caret, and where it starts. */
function tokenAt(input: HTMLInputElement) {
  const caret = input.selectionStart ?? input.value.length;
  let start = caret;
  while (start > 0 && WORD.test(input.value[start - 1])) start--;
  return { start, caret, text: input.value.slice(start, caret) };
}

let popup: HTMLElement | null = null;

const close = () => {
  popup?.remove();
  popup = null;
};

/**
 * Suggestions while typing in `input`, like an editor's: the word at the caret is matched fuzzily against
 * `candidates()`, the matching letters are bold. Arrows choose, Tab or Enter accepts, Esc closes.
 * A candidate ending in `(` is a function and keeps the bracket.
 * With `whole`, the input holds one candidate or a formula: focusing it lists them all (a dropdown); while
 * the text is a plain name, all of it is the query and accepting replaces all of it.
 */
export function attachCompletion(input: HTMLInputElement, candidates: () => string[], whole = false) {
  let matches: { text: string; at: number[] }[] = [];
  let selected = 0;

  const render = () => {
    if (!matches.length) return close();
    if (!popup) {
      popup = element("ul", "", "completion");
      // Clicking a suggestion must not take the focus from the cell.
      popup.addEventListener("mousedown", (event) => event.preventDefault());
      document.body.append(popup);
    }
    const box = input.getBoundingClientRect();
    Object.assign(popup.style, { left: `${box.left}px`, top: `${box.bottom + 2}px`, minWidth: `${Math.min(box.width, 480)}px` });
    popup.replaceChildren(
      ...matches.map((match, index) => {
        const item = element("li", "", index === selected ? "selected" : "");
        const marked = new Set(match.at);
        [...match.text].forEach((char, i) => item.append(marked.has(i) ? element("b", char) : document.createTextNode(char)));
        item.addEventListener("click", () => accept(index));
        return item;
      }),
    );
    popup.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
  };

  const browse = () => {
    selected = 0;
    matches = candidates().map((text) => ({ text, at: [] }));
    render();
  };

  /** One plain name, nothing else: the whole field is the query. Once a formula starts, complete word by word. */
  const single = () => whole && /^[\w.\s]*$/.test(input.value);

  const update = () => {
    const text = single() ? input.value.trim() : tokenAt(input).text;
    selected = 0;
    if (!text) {
      if (single()) return browse();
      matches = [];
      return render();
    }
    matches = candidates()
      .flatMap((candidate) => {
        const found = fuzzy(text, candidate);
        // A word that is already complete needs no suggestion, but a single-value field lists its own name too.
        return found && (single() || candidate !== text) ? [{ text: candidate, ...found }] : [];
      })
      .sort((a, b) => b.score - a.score);
    render();
  };

  const accept = (index: number) => {
    const { start, caret } = single() ? { start: 0, caret: input.value.length } : tokenAt(input);
    input.setRangeText(matches[index].text, start, caret, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    matches = [];
    close();
  };

  input.addEventListener("input", update);
  if (whole) {
    input.addEventListener("focus", () => {
      input.select();
      browse();
    });
    input.addEventListener("click", () => !popup && browse());
  }
  input.addEventListener("blur", () => {
    matches = [];
    close();
  });
  // Runs before the grid's own key handling on the table body, so the arrows and Enter belong to the popup while it is open.
  input.addEventListener("keydown", (event) => {
    if (!popup || !matches.length) return;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) {
      selected = (selected + step + matches.length) % matches.length;
      render();
    } else if (event.key === "Tab" || event.key === "Enter") {
      accept(selected);
    } else if (event.key === "Escape") {
      matches = [];
      close();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  });
}
