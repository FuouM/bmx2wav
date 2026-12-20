// JavaScript scripting, in place of the original's Squirrel scripts. A script is an ES module whose
// default export receives this API:
//
//   export default function (bmx2wav) {
//     bmx2wav.callbacks.decideOutputFilePath = (c) => "out/" + bmx2wav.Path.basename(c.parameter.inputFilePath) + ".wav";
//   }
//
// The names follow the original (Main.callback_table, column groups, entry processors) in camelCase.
import { VERSION, ErrorLevel, errorLevelToString } from "./constants.ts";
import { sprintf } from "./format.ts";
import { t } from "./i18n/index.ts";
import * as Path from "./path.ts";
import type { FileSystem } from "./fs.ts";
import { wordToString } from "./base/word.ts";
import type { BmsData } from "./base/bms-data.ts";
import { Parser, type ParserOptions } from "./parser/parser.ts";
import { parseBmson, type BmsonData } from "./bmson/parser.ts";
import { Wave } from "./audio/wave.ts";
import { readAudio } from "./audio/wave-maker.ts";
import { encodeWav } from "./audio/wav-writer.ts";
import { encodeOgg, wasmOggDecoder } from "./audio/ogg.ts";
import { NormalizeKind, normalizeKindToString } from "./convert/parameter.ts";
import { translateTemplatePath } from "./convert/template.ts";
import type { ScriptCallbacks, Output, ProgramRunner } from "./convert/session.ts";
import * as Columns from "./columns.ts";

/** Dialogs a host offers scripts (the original's MessageBox, FileDialog, UserInputDialog). */
export interface ScriptUi {
  message(text: string, caption?: string): Promise<void>;
  confirm?(text: string, caption?: string): Promise<boolean>;
  promptText?(title: string, explanation: string): Promise<string | undefined>;
  promptNumber?(title: string, explanation: string): Promise<number | undefined>;
  /** A file path the user picks; undefined when cancelled. */
  pickFile?(extensions?: string[]): Promise<string | undefined>;
  pickFolder?(): Promise<string | undefined>;
}

/** One item of the entry's "Run script function" menu, or a sub menu of them. */
export type EntryProcessor = { name: string; execute(entry: Columns.ListEntry): unknown } | { name: string; items: EntryProcessor[] };

export interface ScriptApi {
  version: string;
  /** Main.callback_table: replace a function to change how conversions behave. */
  callbacks: ScriptCallbacks;
  /** The main window's column groups (Main.column_groups). */
  columnGroups: Columns.ColumnGroup[];
  /** The searcher's column groups (Searcher.column_groups). */
  searcherColumnGroups: Columns.ColumnGroup[];
  /** The searcher's display filters (Searcher.display_filters). */
  displayFilters: Columns.DisplayFilter[];
  /** The entry dialog's facts (Main.entry_dialog_list_items). */
  entryDialogItems: Columns.Column[];
  /** The entry's "Run script function" menu (Main.entry_processors). */
  entryProcessors: EntryProcessor[];
  /** The first list column; undefined shows the full path. */
  firstColumn: Columns.Column | undefined;
  puts(text: string): void;
  print(text: string): void;
  t: typeof t;
  sprintf: typeof sprintf;
  Path: typeof Path;
  Columns: typeof Columns;
  ErrorLevel: typeof ErrorLevel;
  NormalizeKind: typeof NormalizeKind;
  errorLevelToString: typeof errorLevelToString;
  normalizeKindToString: typeof normalizeKindToString;
  wordToString: typeof wordToString;
  translateTemplatePath: typeof translateTemplatePath;
  /** The path, or "name(2).ext" and so on when it exists. */
  nonExistingPath(path: string): Promise<string>;
  fs: FileSystem;
  /** Reads a WAV or Ogg file (the original's Wave( path )). */
  readWave(path: string): Promise<Wave>;
  writeWav(path: string, wave: Wave): Promise<void>;
  writeOgg(path: string, wave: Wave, quality?: number): Promise<void>;
  /** Parses a BMS file (the original's Parser().parse( path )). */
  parseBms(path: string, options?: Partial<ParserOptions>): Promise<BmsData>;
  parseBmson(path: string): Promise<BmsonData>;
  Wave: typeof Wave;
  ui: ScriptUi | undefined;
  runProgram: ProgramRunner | undefined;
}

export interface ScriptApiOptions {
  fs: FileSystem;
  out: Output;
  callbacks: ScriptCallbacks;
  commonParameterName?: () => string;
  ui?: ScriptUi;
  runProgram?: ProgramRunner;
}

export function createScriptApi(o: ScriptApiOptions): ScriptApi {
  const fs = o.fs;
  const write = async (path: string, data: Uint8Array) => {
    if (fs.writeFile === undefined) throw new Error("This file source cannot be written to.");
    await fs.writeFile(path, data);
  };
  return {
    version: VERSION,
    callbacks: o.callbacks,
    columnGroups: Columns.mainColumnGroups(o.commonParameterName ?? (() => "")),
    searcherColumnGroups: Columns.searcherColumnGroups(),
    displayFilters: Columns.searcherDisplayFilters(),
    entryDialogItems: Columns.entryDialogItems(),
    entryProcessors: [],
    firstColumn: undefined,
    puts: (s) => o.out.puts(s),
    print: (s) => o.out.print(s),
    t,
    sprintf,
    Path,
    Columns,
    ErrorLevel,
    NormalizeKind,
    errorLevelToString,
    normalizeKindToString,
    wordToString,
    translateTemplatePath,
    nonExistingPath: (path) => Path.nonExistingPath(path, (p) => fs.exists(p)),
    fs,
    readWave: async (path) => readAudio(await fs.readFile(path), path, wasmOggDecoder),
    writeWav: (path, wave) => write(path, encodeWav(wave)),
    writeOgg: async (path, wave, quality = 0.5) => write(path, await encodeOgg(wave, quality)),
    parseBms: async (path, options) => new Parser(options).parse(await fs.readFile(path), path),
    parseBmson: async (path) => parseBmson(await fs.readFile(path)),
    Wave,
    ui: o.ui,
    runProgram: o.runProgram,
  };
}

/** A script's default export. */
export type ScriptSetup = (api: ScriptApi) => unknown;

/** Runs a loaded script module's setup against the API. */
export async function runScriptModule(module: { default?: unknown }, api: ScriptApi): Promise<void> {
  if (typeof module.default !== "function") throw new Error("A script must export a default function that takes the bmx2wav API.");
  await (module.default as ScriptSetup)(api);
}
