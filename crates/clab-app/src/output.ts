import { invoke } from "@tauri-apps/api/core";

const clean = (path: string) => path.trim().replace(/^"|"$/g, "").trim();

/**
 * The file a run writes, from the Output field, as `clab --json PATH` reads it: a file is used as given,
 * a folder (existing, or typed with a trailing separator) receives `fallback`'s name, and an empty field
 * means `fallback`, beside the input.
 */
export async function resolveOutput(entered: string, fallback: string): Promise<string> {
  const path = clean(entered);
  if (!path) return fallback;
  const kind = await invoke<string>("path_kind", { path });
  const folder = /[\\/]$/.test(path) || kind === "folder" || kind === "report";
  return folder ? path.replace(/[\\/]*$/, "/") + fallback.replace(/^.*[\\/]/, "") : path;
}
