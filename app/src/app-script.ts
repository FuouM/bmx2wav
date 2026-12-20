// The window's own scripts: Tools > Execute script file and Reload script files. Like the original's
// startup scripts, they can replace the column groups, the entry dialog's items, the first column,
// the searcher's groups and filters, add "Run script function" items, and override conversion
// callbacks (applied before a parameter's own script). The scripts run are remembered (their text,
// in local storage) and run again on Reload and at the next start.
import { createSignal } from "solid-js";
import { errorText, type Output, type ScriptApi, type ScriptCallbacks } from "@bmx2wav/core";
import { browserScriptApi, runScriptText } from "./scripts.ts";
import { commonParameter } from "./store.ts";

export interface SavedScript {
  name: string;
  text: string;
}

const STORAGE_KEY = "bmx2wav-scripts";

function loadSaved(): SavedScript[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as SavedScript[]).filter((s) => typeof s?.name === "string" && typeof s?.text === "string") : [];
  } catch {
    return [];
  }
}

const [scripts, setScripts] = createSignal<SavedScript[]>(loadSaved());
const [scriptOutput, setScriptOutput] = createSignal("");
export { scripts, scriptOutput };

export const scriptOut: Output = {
  puts: (s) => setScriptOutput((o) => `${o}${s}\n`),
  print: (s) => setScriptOutput((o) => o + s),
};
export function clearScriptOutput(): void {
  setScriptOutput("");
}

function freshApi(): ScriptApi {
  return browserScriptApi(scriptOut, {}, () => commonParameter().name);
}

const [api, setApi] = createSignal<ScriptApi>(freshApi(), { equals: false });
/** The window's script API; read it to follow Reload. */
export { api as appScriptApi };

/** Conversion callbacks the window's scripts replaced. */
export function appScriptCallbacks(): ScriptCallbacks {
  return { ...api().callbacks };
}

function save(list: SavedScript[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  setScripts(list);
}

/** Runs every remembered script on a fresh API. Returns the first error, if any. */
export async function reloadScripts(): Promise<{ name: string; message: string } | undefined> {
  const next = freshApi();
  let failed: { name: string; message: string } | undefined;
  for (const s of scripts()) {
    try {
      await runScriptText(s.text, next);
    } catch (e) {
      failed ??= { name: s.name, message: errorText(e) };
      scriptOut.puts(`${s.name}: ${errorText(e)}`);
    }
  }
  setApi(next);
  return failed;
}

/** Runs a script file on the current API and remembers it. Throws when the script fails. */
export async function executeScript(name: string, text: string): Promise<void> {
  const current = api();
  await runScriptText(text, current);
  save([...scripts().filter((s) => s.name !== name), { name, text }]);
  setApi(current);
}

export function forgetScripts(): Promise<{ name: string; message: string } | undefined> {
  save([]);
  return reloadScripts();
}
