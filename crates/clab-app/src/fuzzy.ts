/** Start of the text, after `.` or `_`, or a camelCase hump. */
const boundary = (text: string, i: number) =>
  i === 0 || text[i - 1] === "." || text[i - 1] === "_" || (/[A-Z]/.test(text[i]) && /[a-z]/.test(text[i - 1]));

/** One term in `text`: its best substring, else a subsequence. `null` when neither fits. */
function matchTerm(term: string, text: string, lower: string): { score: number; at: number[] } | null {
  const q = term.toLowerCase();
  let best: { score: number; at: number[] } | null = null;
  for (let i = lower.indexOf(q); i >= 0; i = lower.indexOf(q, i + 1)) {
    const score = 10 + 3 * q.length + (boundary(text, i) ? 5 : 0) + (text.startsWith(term, i) ? 2 : 0);
    if (!best || score > best.score) best = { score, at: [...q].map((_, k) => i + k) };
  }
  if (best) return best;
  const at: number[] = [];
  let score = 0;
  let from = 0;
  for (const char of q) {
    const index = lower.indexOf(char, from);
    if (index < 0) return null;
    // Runs of letters and starts of words count most.
    if (index === from && at.length) score += 3;
    if (boundary(text, index)) score += 2;
    at.push(index);
    from = index + 1;
  }
  return { score, at };
}

/**
 * Positions of `query` in `text`, with a score; `null` when it does not match.
 * The query is whitespace-separated terms, all of which must match, in any order.
 */
export function fuzzy(query: string, text: string): { score: number; at: number[] } | null {
  const lower = text.toLowerCase();
  const at = new Set<number>();
  let score = 0;
  for (const term of query.split(/\s+/).filter(Boolean)) {
    const found = matchTerm(term, text, lower);
    if (!found) return null;
    score += found.score;
    found.at.forEach((i) => at.add(i));
  }
  // The exact name leads.
  if (lower === query.trim().toLowerCase()) score += 100;
  return { score: score - text.length / 100, at: [...at].sort((a, b) => a - b) };
}
