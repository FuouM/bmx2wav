// The main window's state: added folders, the BMS list, the common parameter and the files waiting
// for download. Plain module state with signals; the app has one window.
import { createSignal } from "solid-js";
import {
  bmsonToBmsData,
  CHART_EXTENSIONS,
  defaultParameter,
  parameterFromIni,
  parameterToIni,
  parseBmson,
  Parser,
  ErrorLevel,
  type ConvertParameter,
  type FileSystem,
  type ListEntry,
} from "@bmx2wav/core";
import { BrowserFileSystem, rootOf } from "./browser-fs.ts";

export interface Entry extends ListEntry {
  id: number;
}

export const BMS_EXTENSIONS = CHART_EXTENSIONS;

export const fs = new BrowserFileSystem();
const [rootsVersion, setRootsVersion] = createSignal(0);
fs.onChange = () => setRootsVersion((v) => v + 1);
export { rootsVersion };

// ── Settings kept in localStorage ───────────────────────────
const KEY = {
  parameter: "bmx2wav-common-parameter",
  columnGroup: "bmx2wav-column-group",
  autoDisplay: "bmx2wav-auto-display-cells",
};

function loadParameter(): ConvertParameter {
  const ini = localStorage.getItem(KEY.parameter);
  if (ini === null) return defaultParameter();
  try {
    return parameterFromIni(ini);
  } catch {
    return defaultParameter();
  }
}

const [commonParameter, setCommonParameterSignal] = createSignal<ConvertParameter>(loadParameter());
export { commonParameter };
export function setCommonParameter(p: ConvertParameter): void {
  localStorage.setItem(KEY.parameter, parameterToIni(p));
  setCommonParameterSignal(p);
}

const [columnGroupIndex, setColumnGroupIndexSignal] = createSignal(Number(localStorage.getItem(KEY.columnGroup) ?? 1) || 0);
export { columnGroupIndex };
export function setColumnGroupIndex(i: number): void {
  localStorage.setItem(KEY.columnGroup, String(i));
  setColumnGroupIndexSignal(i);
}

const [autoDisplayCells, setAutoDisplayCellsSignal] = createSignal(localStorage.getItem(KEY.autoDisplay) !== "false");
export { autoDisplayCells };
export function setAutoDisplayCells(on: boolean): void {
  localStorage.setItem(KEY.autoDisplay, String(on));
  setAutoDisplayCellsSignal(on);
}

// ── The BMS list ────────────────────────────────────────────
let nextId = 1;
const [entries, setEntries] = createSignal<Entry[]>([]);
const [selected, setSelected] = createSignal<ReadonlySet<number>>(new Set());
const [busy, setBusy] = createSignal(false);
export { entries, selected, setSelected, busy };

/** Redraws the list after entries were changed in place (parsed, parameter set). */
export function touchEntries(): void {
  setEntries((list) => [...list]);
}

export function selectedEntries(): Entry[] {
  const set = selected();
  return entries().filter((e) => set.has(e.id));
}

export function parameterFor(entry: ListEntry): ConvertParameter {
  return { ...(entry.parameter ?? commonParameter()), inputFilePath: entry.path };
}

/** Parses an entry for the list columns. Errors leave it without data. */
async function parseEntry(entry: Entry): Promise<void> {
  const p = parameterFor(entry);
  try {
    const bytes = await fs.readFile(entry.path);
    if (entry.path.toLowerCase().endsWith(".bmson")) {
      entry.bmsData = bmsonToBmsData(parseBmson(bytes));
    } else {
      entry.bmsData = await new Parser({ readAsUtf8: p.readAsUtf8, notNestingIfStatement: p.notNestingIfStatement, mustAbortErrorLevel: ErrorLevel.None }).parse(bytes, entry.path);
    }
  } catch {
    entry.bmsData = undefined;
  }
  delete entry.playingTime;
}

/** Fills the columns of `list` (Display cells). `force` reparses entries that already have data (Reload). */
export async function displayCells(list: Entry[], force = false): Promise<void> {
  const todo = list.filter((e) => force || e.bmsData === undefined);
  if (todo.length === 0) return;
  setBusy(true);
  try {
    let lastDraw = performance.now();
    for (const e of todo) {
      await parseEntry(e);
      if (performance.now() - lastDraw > 250) {
        touchEntries();
        lastDraw = performance.now();
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } finally {
    touchEntries();
    setBusy(false);
  }
}

/** Adds BMS files: folders are searched for every BMS inside them. */
export async function addPaths(paths: string[]): Promise<Entry[]> {
  const files: string[] = [];
  for (const p of paths) {
    if (BMS_EXTENSIONS.some((x) => p.toLowerCase().endsWith(x))) files.push(p);
    else {
      try {
        files.push(...(await fs.findFiles(p, BMS_EXTENSIONS)));
      } catch {
        // Not a folder: ignored.
      }
    }
  }
  const have = new Set(entries().map((e) => e.path.toLowerCase()));
  const added: Entry[] = [];
  for (const path of files) {
    if (have.has(path.toLowerCase())) continue;
    have.add(path.toLowerCase());
    added.push({ id: nextId++, path });
  }
  if (added.length > 0) setEntries((list) => [...list, ...added]);
  if (autoDisplayCells()) await displayCells(added);
  return added;
}

export function removeEntries(ids: ReadonlySet<number>): void {
  setEntries((list) => list.filter((e) => !ids.has(e.id)));
  setSelected(new Set<number>());
}

export function removeAllEntries(): void {
  setEntries([]);
  setSelected(new Set<number>());
}

/** Drops a folder and its entries. */
export function removeRoot(name: string): void {
  const prefix = `/${name.toLowerCase()}/`;
  setEntries((list) => list.filter((e) => !e.path.toLowerCase().startsWith(prefix)));
  setSelected(new Set<number>());
  fs.removeRoot(name);
}

// ── Files kept for download ─────────────────────────────────
export interface PendingDownload {
  id: number;
  path: string;
  /** Kept as a Blob, which browsers can hold outside the page's memory. */
  data: Blob;
  size: number;
}
let nextDownload = 1;
const [downloads, setDownloads] = createSignal<PendingDownload[]>([]);
export { downloads };
export function keepForDownload(path: string, data: Uint8Array): void {
  const blob = new Blob([data as BlobPart]);
  setDownloads((list) => [...list.filter((d) => d.path !== path), { id: nextDownload++, path, data: blob, size: data.length }]);
}
export function clearDownloads(): void {
  setDownloads([]);
}

/**
 * The added folders for tools that write: files go into folders the user allowed writing to and to
 * the download list otherwise. `kept` lists what went to downloads.
 */
export function outputFileSystem(writableRoots: ReadonlySet<string>): FileSystem & { kept: string[] } {
  const kept: string[] = [];
  const canWrite = (path: string) => fs.isWritable(path) && writableRoots.has((rootOf(path) ?? "").toLowerCase());
  return {
    kept,
    readFile: (p) => fs.readFile(p),
    exists: async (p) => (await fs.exists(p)) || downloads().some((d) => d.path.toLowerCase() === p.toLowerCase()),
    listDirectory: (p) => fs.listDirectory(p),
    writeFile: async (p, data) => {
      if (canWrite(p)) await fs.writeFile(p, data);
      else {
        keepForDownload(p, data);
        kept.push(p);
      }
    },
  };
}
