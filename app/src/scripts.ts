// Scripts in the browser: a script is a JavaScript module in one of the added folders, loaded from a
// blob URL. It gets the same API as in the command-line tool (see packages/core/src/script.ts).
import { createScriptApi, runScriptModule, type Output, type ScriptApi, type ScriptCallbacks, type ScriptUi } from "@bmx2wav/core";
import { fs } from "./store.ts";

/** The dialogs scripts can open; the app sets them at start (see dialogs/MessageBox.tsx). */
let scriptUi: ScriptUi | undefined;
export function setScriptUi(ui: ScriptUi): void {
  scriptUi = ui;
}

async function importText(text: string): Promise<{ default?: unknown }> {
  // A data: URL imports in browsers and in Node (tests), unlike a blob: URL.
  const url = `data:text/javascript;charset=utf-8,${encodeURIComponent(text)}`;
  return (await import(/* @vite-ignore */ url)) as { default?: unknown };
}

/** A script API over the added folders, with `callbacks` as the starting table. */
export function browserScriptApi(out: Output, callbacks: ScriptCallbacks, commonName: () => string): ScriptApi {
  return createScriptApi({ fs, out, callbacks, commonParameterName: commonName, ui: scriptUi });
}

/** Loads the script at `path` (in an added folder) into `api`. */
export async function runScriptFile(path: string, api: ScriptApi): Promise<void> {
  await runScriptModule(await importText(new TextDecoder().decode(await fs.readFile(path))), api);
}

/** Runs script source text against `api`. */
export async function runScriptText(text: string, api: ScriptApi): Promise<void> {
  await runScriptModule(await importText(text), api);
}
