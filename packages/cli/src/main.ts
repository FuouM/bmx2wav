// bmx2wav: BMS / BMSON to WAV or Ogg on the command line.
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  VERSION,
  Converter,
  type ConvertParameter,
  type ScriptApi,
  type Output,
  chainCallbacks,
  createScriptApi,
  defaultParameter,
  defaultScriptCallbacks,
  errorLevelToString,
  parameterFromIni,
  parameterToIni,
  runScriptModule,
  scriptToConverterCallbacks,
  setLanguage,
  detectLanguage,
  t,
  tPlain,
  Parser,
  type BmsDescriptionError,
  parseBmson,
  bmsonToBmsData,
  convertBmsonToBms,
  defaultBmsonOutputDirectory,
  entryDialogItems,
  searchFolder,
  searchMethods,
  searcherColumnGroups,
  translateTemplatePath,
  TEMPLATE_FUNCTIONS,
  type Language,
  type FileSystem,
  STEM_MODE_NAMES,
  stemModeFromString,
} from "@bmx2wav/core";
import { NodeFileSystem } from "./node-fs.ts";
import { ArchiveAwareFileSystem } from "./archives.ts";
import { runProgram } from "./run-program.ts";
import { flag, last, parseArgs, type Parsed } from "./args.ts";
import { runTool } from "./tools.ts";
import { io } from "./io.ts";

const fsys = new NodeFileSystem();

const USAGE = `bmx2wav ${VERSION}: BMS / BMSON to WAV or Ogg

Usage:
  bmx2wav convert <file.bms|file.bmson|pack.zip|pack.7z|pack.rar>... [options]
  bmx2wav info <file>                       headers, counts, playing time and errors
  bmx2wav bmson2bms <file.bmson> [--out <folder>]
  bmx2wav search <folder> [--method all|maxlevel] [--group <n>] [--tsv]
  bmx2wav param [--param <file.ini>] [--set Key=Value]... [--write <file.ini>]
  bmx2wav template <template> [--input <bms path>] [--ogg]
  bmx2wav script <file.js>                  run a script file
  bmx2wav tool <encode-ogg|decode-wav|volume|check-wavs|convert-folder> ...

Convert options:
  -p, --param <file.ini>   convert parameter in the original INI format ([ConvertParameter])
  --set Key=Value          set one INI key, e.g. --set NormalizeKind=Peak (repeatable)
  -o, --output <template>  output file template, e.g. "%change_auto_extension%{%input%}%"
  --ogg, --wav             output format; --quality <-0.1..1.0> for Ogg
  --stems <mode>           also write stems into "<name>_stems/": keys (background / keys),
                           players (background / 1P / 2P), lanes (one per key lane),
                           filenames (by #WAV file name), sounds (by how the sounds sound;
                           a guess, not instruments), none. See docs/stems.md
  --stem-groups <n>        how many groups "sounds" makes (default 6)
  --script <file.js>       script module (default export receives the bmx2wav API)
  --log <file>             append the detailed log to a file
  -q, --quiet              print only the summary
  --lang <en|ja>           message language (default: from LANG)
  --zip <out.zip>          put every output file into one zip instead of writing them
  --name-encoding <enc>    zip names not marked UTF-8: auto (UTF-8, else Shift_JIS), shift_jis, euc-kr, gbk...

An archive converts every chart in it (or name one: pack.zip/Song/a.bms). Files are read from the
archive in memory; outputs go to a folder named after it next to it (pack.zip -> pack/), or to --zip.
`;

function makeOutput(quiet: boolean, sinks: ((s: string) => void)[] = []): Output & { text: string } {
  let line = "";
  const o = {
    text: "",
    puts(s: string) {
      const full = line + s;
      line = "";
      o.text += `${full}\n`;
      if (!quiet) io.out(`${s}\n`);
      for (const sink of sinks) sink(`${full}\n`);
    },
    print(s: string) {
      line += s;
      o.text += "";
      if (!quiet) io.out(s);
    },
  };
  return o;
}

async function loadParameter(p: Parsed): Promise<ConvertParameter> {
  let parameter = defaultParameter();
  const file = last(p, "param");
  if (file !== undefined) parameter = parameterFromIni(new TextDecoder().decode(await fsys.readFile(file)), parameter);
  const sets = p.options.get("set") ?? [];
  if (sets.length > 0) parameter = parameterFromIni(`[ConvertParameter]\n${sets.join("\n")}\n`, parameter);
  const output = last(p, "output");
  if (output !== undefined) parameter.outputFileTemplate = output;
  if (flag(p, "ogg")) parameter.outputAsOgg = true;
  if (flag(p, "wav")) parameter.outputAsOgg = false;
  const quality = last(p, "quality");
  if (quality !== undefined) parameter.oggBaseQuality = Number(quality);
  const stems = last(p, "stems");
  if (stems !== undefined) {
    const mode = stemModeFromString(stems);
    if (mode === undefined) throw new UsageError(`--stems takes ${STEM_MODE_NAMES.map((n) => n.toLowerCase()).join(", ")}`);
    parameter.stemMode = mode;
  }
  const groups = last(p, "stem-groups");
  if (groups !== undefined) {
    const n = Number(groups);
    if (!Number.isInteger(n) || n < 1 || n > 64) throw new UsageError("--stem-groups takes a whole number from 1 to 64");
    parameter.stemSoundGroups = n;
  }
  const script = last(p, "script");
  if (script !== undefined) {
    parameter.useScriptFile = true;
    parameter.scriptFilePath = script;
  }
  const log = last(p, "log");
  if (log !== undefined) {
    parameter.outputLog = true;
    parameter.logFilePath = log;
  }
  return parameter;
}

async function loadScript(file: string, api: ScriptApi): Promise<void> {
  const resolved = (await fsys.resolve(file)) ?? file;
  await runScriptModule(await import(pathToFileURL(path.resolve(resolved)).href), api);
}

const hostFor = (files: FileSystem) => ({
  fs: files,
  applicationDirectory: path.dirname(process.argv[1] ?? "."),
  runProgram,
  memoryUsageMB: () => process.memoryUsage().rss / 1000 / 1000,
});
const host = hostFor(fsys);

async function convertOne(parameter: ConvertParameter, quiet: boolean, files: FileSystem = fsys): Promise<Converter> {
  const logSinks: ((s: string) => void)[] = [];
  let pendingLog = "";
  if (parameter.outputLog && parameter.logFilePath !== "") logSinks.push((s) => (pendingLog += s));
  const out = makeOutput(quiet, logSinks);
  const h = hostFor(files);
  const api = createScriptApi({ fs: files, out, callbacks: defaultScriptCallbacks(out, h), runProgram, commonParameterName: () => parameter.name });
  if (parameter.useScriptFile && parameter.scriptFilePath !== "") await loadScript(parameter.scriptFilePath, api);
  const converter = new Converter(parameter, h, chainCallbacks(scriptToConverterCallbacks(api.callbacks)));
  try {
    await converter.convert();
  } finally {
    if (pendingLog !== "") await files.appendText!(parameter.logFilePath, pendingLog);
  }
  return converter;
}

async function cmdConvert(p: Parsed): Promise<number> {
  if (p.positionals.length === 0) throw new UsageError("convert needs at least one BMS file");
  const base = await loadParameter(p);
  const quiet = flag(p, "quiet");
  const encoding = last(p, "name-encoding") ?? "auto";
  if (encoding !== "auto") {
    try {
      new TextDecoder(encoding);
    } catch {
      throw new UsageError(`unknown --name-encoding: ${encoding}`);
    }
  }
  const files = new ArchiveAwareFileSystem(fsys, encoding);
  const rows: [string, string, string][] = [];
  let worst = 0;
  try {
    const zip = last(p, "zip");
    if (zip !== undefined) await files.writeToZip(zip);
    // Archives expand to their charts; "pack.zip/Song/a.bms" names one chart inside.
    const inputs: string[] = [];
    for (const input of p.positionals) {
      const found = await files.archiveOf(input);
      if (found === undefined) {
        inputs.push(input);
        continue;
      }
      if (found.inner !== "") {
        await files.mount(found.archive);
        inputs.push(`${found.archive}/${found.inner}`);
        continue;
      }
      const charts = await files.charts(found.archive);
      if (charts.length === 0) {
        rows.push([input, "No BMS files in the archive", "-"]);
        worst = Math.max(worst, 2);
      }
      inputs.push(...charts);
    }
    for (const input of inputs) {
      const converter = await convertOne({ ...base, inputFilePath: input }, quiet, files);
      const result = converter.result;
      if (result !== "Success") worst = Math.max(worst, result === "WithError" ? 1 : 2);
      const stemNote = converter.stems.length > 0 ? ` (+${converter.stems.length} stems)` : "";
      const written = converter.outputFilePath === "" || converter.isAborted ? "" : ` -> ${zip !== undefined ? files.zipName(converter.outputFilePath) : files.redirect(converter.outputFilePath)}${stemNote}`;
      rows.push([input, result + written, errorLevelToString(converter.mostSeriousErrorLevel)]);
      if (!quiet && inputs.length > 1) io.out("\n");
    }
  } finally {
    const done = await files.close();
    printTable([tPlain("MULTIPLE_COLUMN_BMS"), tPlain("MULTIPLE_COLUMN_RESULT"), tPlain("MULTIPLE_COLUMN_MOST_SERIOUS_ERROR")], rows);
    if (done !== undefined) io.out(`${done.count} files written to ${done.zip}\n`);
  }
  return worst;
}

async function cmdInfo(p: Parsed): Promise<number> {
  const file = p.positionals[0];
  if (file === undefined) throw new UsageError("info needs a file");
  const bytes = await fsys.readFile(file);
  const errors: BmsDescriptionError[] = [];
  const data = file.toLowerCase().endsWith(".bmson")
    ? bmsonToBmsData(parseBmson(bytes))
    : await new Parser({ readAsUtf8: flag(p, "utf8"), mustAbortErrorLevel: 0 }, { error: (e) => void errors.push(e) }).parse(bytes, file);
  const entry = { path: file, bmsData: data };
  const rows: [string, string][] = entryDialogItems().map((c) => [c.name, c.displayCell(entry)]);
  rows.push([t("MAIN_COLUMN_NAME_OBJECT_COUNT"), String(data.objectCount())]);
  rows.push(["#WAV", String(data.wavArray.existCount())]);
  printTable([tPlain("EMTRY_COLUMN_NAME"), tPlain("EMTRY_COLUMN_VALUE")], rows);
  for (const e of errors) io.out(`${file}(${e.line.number}): ${errorLevelToString(e.errorLevel)} : ${e.message}\n`);
  return 0;
}

async function cmdBmson2bms(p: Parsed): Promise<number> {
  const file = p.positionals[0];
  if (file === undefined) throw new UsageError("bmson2bms needs a .bmson file");
  const outDir = last(p, "out") ?? defaultBmsonOutputDirectory(file);
  const written = await convertBmsonToBms(parseBmson(await fsys.readFile(file)), {
    inputPath: file,
    outputDirectory: outDir,
    source: fsys,
    writeFile: (f, d) => fsys.writeFile(f, d),
  });
  io.out(`${t("MAIN_CONVERT_BMSON_COMPLETE_MSG", outDir)}\n${written.length} files\n`);
  return 0;
}

async function cmdSearch(p: Parsed): Promise<number> {
  const root = p.positionals[0];
  if (root === undefined) throw new UsageError("search needs a folder");
  const methods = searchMethods();
  const method = last(p, "method") === "maxlevel" ? methods[1]! : methods[0]!;
  const groups = searcherColumnGroups();
  const group = groups[Math.max(0, Math.min(groups.length - 1, Number(last(p, "group") ?? 1) - 1))]!;
  const results = await searchFolder(fsys, root, method);
  const files = results.filter((e) => e.isFile);
  for (const e of files) {
    if (e.bmsData === undefined) {
      try {
        e.bmsData = await new Parser({ mustAbortErrorLevel: 0 }).parse(await fsys.readFile(e.path), e.path);
      } catch {
        // listed without data
      }
    }
  }
  const header = [tPlain("SRC_MAIN_DEFAULT_FIRST_COLUMN_NAME"), ...group.columns.map((c) => c.name)];
  const rows = files.map((e) => [e.path, ...group.columns.map((c) => c.displayCell(e))]);
  if (flag(p, "tsv")) {
    io.out(`${[header, ...rows].map((r) => r.join("\t")).join("\n")}\n`);
  } else {
    printTable(header, rows);
  }
  return 0;
}

async function cmdParam(p: Parsed): Promise<number> {
  const parameter = await loadParameter(p);
  const ini = parameterToIni(parameter);
  const target = last(p, "write");
  if (target !== undefined) await fsys.writeFile(target, new TextEncoder().encode(ini));
  else io.out(ini);
  return 0;
}

async function cmdTemplate(p: Parsed): Promise<number> {
  const template = p.positionals[0];
  if (template === undefined) {
    printTable([tPlain("TEMPLATE_PATH_COLUMN_NAME"), tPlain("TEMPLATE_PATH_COLUMN_DESCRIPTION")], TEMPLATE_FUNCTIONS.map(([f, k]) => [f, t(k)]));
    return 0;
  }
  const input = last(p, "input") ?? "C:\\bms\\song\\song.bms";
  let bmsData;
  if (await fsys.exists(input)) bmsData = await new Parser({ mustAbortErrorLevel: 0 }).parse(await fsys.readFile(input), input);
  io.out(`${translateTemplatePath({ template, inputPath: input, outputAsOgg: flag(p, "ogg"), bmsData, applicationDirectory: host.applicationDirectory })}\n`);
  return 0;
}

async function cmdScript(p: Parsed): Promise<number> {
  const file = p.positionals[0];
  if (file === undefined) throw new UsageError("script needs a .js file");
  const out = makeOutput(false);
  const api = createScriptApi({ fs: fsys, out, callbacks: defaultScriptCallbacks(out, host), runProgram, ui: consoleUi() });
  await loadScript(file, api);
  return 0;
}

function consoleUi(): ScriptApi["ui"] {
  return {
    message: async (text, caption) => void io.out(`${caption ? `[${caption}] ` : ""}${text}\n`),
  };
}

function printTable(header: string[], rows: string[][]): void {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (r: string[]) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i]!))).join("  ");
  io.out(`${line(header)}\n${widths.map((w) => "-".repeat(w)).join("  ")}\n`);
  for (const r of rows) io.out(`${line(r)}\n`);
}

class UsageError extends Error {}

export async function main(argv: string[]): Promise<number> {
  const valued = new Set(["param", "set", "output", "quality", "script", "log", "lang", "out", "method", "group", "write", "input", "volume", "stems", "stem-groups", "zip", "name-encoding"]);
  const p = parseArgs(argv, valued, { p: "param", o: "output", q: "quiet", h: "help" });
  const lang = last(p, "lang");
  setLanguage(lang === "ja" || lang === "en" ? (lang as Language) : detectLanguage(process.env.LC_ALL ?? process.env.LANG));
  const [command, ...rest] = p.positionals;
  const sub: Parsed = { positionals: rest, options: p.options };
  if (flag(p, "version")) {
    io.out(`${VERSION}\n`);
    return 0;
  }
  try {
    switch (command) {
      case "convert":
        return await cmdConvert(sub);
      case "info":
        return await cmdInfo(sub);
      case "bmson2bms":
        return await cmdBmson2bms(sub);
      case "search":
        return await cmdSearch(sub);
      case "param":
        return await cmdParam(sub);
      case "template":
        return await cmdTemplate(sub);
      case "script":
        return await cmdScript(sub);
      case "tool":
        return await runTool(sub, fsys);
      case undefined:
      case "help":
        io.out(USAGE);
        return command === undefined && !flag(p, "help") ? 2 : 0;
      default:
        throw new UsageError(`unknown command: ${command}`);
    }
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(`${e.message}\n\n${USAGE}`);
      return 2;
    }
    io.err(`${e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  }
}

const invokedDirectly = process.argv[1] !== undefined && /(main\.ts|bmx2wav(\.mjs)?)$/.test(process.argv[1]);
if (invokedDirectly) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
