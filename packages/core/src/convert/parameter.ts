// Conversion settings, read and written in the original's INI format ([ConvertParameter] section).
import { ErrorLevel, errorLevelFromString, errorLevelToString } from "../constants.ts";
import { parseDouble, parseInteger } from "../format.ts";
import { DEFAULT_STEM_SOUND_GROUPS, StemMode, stemModeFromString, stemModeToString } from "./stems.ts";

export const NormalizeKind = {
  Default: 0,
  None: 1,
  Peak: 2,
  Average: 3,
  Over: 4,
} as const;
export type NormalizeKind = (typeof NormalizeKind)[keyof typeof NormalizeKind];
const NORMALIZE_NAMES = ["Default", "None", "Peak", "Average", "Over"] as const;

export function normalizeKindToString(kind: number): string {
  return NORMALIZE_NAMES[kind] ?? String(kind);
}

export interface ConvertParameter {
  /** The BMS being converted (not saved). */
  inputFilePath: string;
  // General
  name: string;
  useScriptFile: boolean;
  scriptFilePath: string;
  outputLog: boolean;
  logFilePath: string;
  // Output
  outputAsOgg: boolean;
  oggBaseQuality: number;
  /** Samples per second of the output (and of the mix). The original only wrote 44100. */
  outputSampleRate: number;
  /** WAV sample format: 16 or 24-bit integer, or 32-bit float. The original only wrote 16. */
  outputBitDepth: number;
  neverOverwriteOutputFile: boolean;
  removeCanNotUseCharacterAsFilePath: boolean;
  outputFileTemplate: string;
  /** Stems written next to the output (new in the port). StemMode.None writes only the mix. */
  stemMode: StemMode;
  /** Group count for StemMode.Sounds. */
  stemSoundGroups: number;
  // BMS
  readAsUtf8: boolean;
  ignoreBgaChannel: boolean;
  notNestingIfStatement: boolean;
  // Conversion
  cancelAtResounding: boolean;
  convertStartBarNumber: number;
  convertEndBarNumber: number;
  doTriming: boolean;
  trimingStartBarNumber: number;
  trimingEndBarNumber: number;
  removeFrontSilence: boolean;
  insertFrontSilence: boolean;
  insertFrontSilenceSecond: number;
  // Volume
  normalizeKind: NormalizeKind;
  normalizeOverPpm: number;
  volume: number;
  // After process
  executeAfterProcess: boolean;
  afterProcessExecuteFile: string;
  afterProcessExecuteArguments: string;
  afterProcessStartOnBackground: boolean;
  afterProcessWaitForProcessExit: boolean;
  afterProcessDeleteOutputFile: boolean;
  // Control
  immediatelyAbortErrorLevel: ErrorLevel;
  delayAbortErrorLevel: ErrorLevel;
  /** 0 means the built-in limit (1048576). */
  barResolutionMax: number;
  /** 0 means no limit. */
  usableMemoryMegaByteSize: number;
}

/**
 * The original's defaults, except the output template: the original's was empty (no file written until
 * one was set); here a new parameter writes "<bms name>.wav" (or .ogg) next to the BMS.
 */
export function defaultParameter(): ConvertParameter {
  return {
    inputFilePath: "",
    name: "",
    useScriptFile: false,
    scriptFilePath: "",
    outputLog: false,
    logFilePath: "",
    outputAsOgg: false,
    oggBaseQuality: 0.5,
    outputSampleRate: 44100,
    outputBitDepth: 16,
    neverOverwriteOutputFile: true,
    removeCanNotUseCharacterAsFilePath: true,
    outputFileTemplate: "%change_auto_extension%{%input%}%",
    stemMode: StemMode.None,
    stemSoundGroups: DEFAULT_STEM_SOUND_GROUPS,
    readAsUtf8: false,
    ignoreBgaChannel: true,
    notNestingIfStatement: true,
    cancelAtResounding: true,
    convertStartBarNumber: 0,
    convertEndBarNumber: 999,
    doTriming: false,
    trimingStartBarNumber: 0,
    trimingEndBarNumber: 999,
    removeFrontSilence: true,
    insertFrontSilence: true,
    insertFrontSilenceSecond: 0.7,
    normalizeKind: NormalizeKind.Default,
    normalizeOverPpm: 100,
    volume: 100,
    executeAfterProcess: false,
    afterProcessExecuteFile: "",
    afterProcessExecuteArguments: "",
    afterProcessStartOnBackground: false,
    afterProcessWaitForProcessExit: false,
    afterProcessDeleteOutputFile: false,
    immediatelyAbortErrorLevel: ErrorLevel.ImmediatelyAbort,
    delayAbortErrorLevel: ErrorLevel.Fatal,
    barResolutionMax: 0,
    usableMemoryMegaByteSize: 0,
  };
}

type Kind = "string" | "bool" | "int" | "double" | "error" | "normalize" | "stem";

/** INI key, field, type: the original's Tag names. */
const FIELDS: [string, keyof ConvertParameter, Kind][] = [
  ["Name", "name", "string"],
  ["UseScriptFile", "useScriptFile", "bool"],
  ["ScriptFilePath", "scriptFilePath", "string"],
  ["OutputLog", "outputLog", "bool"],
  ["LogFilePath", "logFilePath", "string"],
  ["OutputAsOgg", "outputAsOgg", "bool"],
  ["OggBaseQuality", "oggBaseQuality", "double"],
  ["OutputSampleRate", "outputSampleRate", "int"],
  ["OutputBitDepth", "outputBitDepth", "int"],
  ["NeverOverwriteOutputFile", "neverOverwriteOutputFile", "bool"],
  ["RemoveCanNotUseCharacterAsFilePath", "removeCanNotUseCharacterAsFilePath", "bool"],
  ["OutputFileTemplate", "outputFileTemplate", "string"],
  ["StemMode", "stemMode", "stem"],
  ["StemSoundGroups", "stemSoundGroups", "int"],
  ["ReadAsUTF8", "readAsUtf8", "bool"],
  ["IgnoreBgaChannel", "ignoreBgaChannel", "bool"],
  ["NotNestingIfStatement", "notNestingIfStatement", "bool"],
  ["CancelAtResounding", "cancelAtResounding", "bool"],
  ["ConvertStartBarNumber", "convertStartBarNumber", "int"],
  ["ConvertEndBarNumber", "convertEndBarNumber", "int"],
  ["DoTriming", "doTriming", "bool"],
  ["TrimingStartBarNumber", "trimingStartBarNumber", "int"],
  ["TrimingEndBarNumber", "trimingEndBarNumber", "int"],
  ["RemoveFrontSilence", "removeFrontSilence", "bool"],
  ["InsertFrontSilence", "insertFrontSilence", "bool"],
  ["InsertFrontSilenceSecond", "insertFrontSilenceSecond", "double"],
  ["NormalizeKind", "normalizeKind", "normalize"],
  ["NormalizeOverPPM", "normalizeOverPpm", "int"],
  ["Volume", "volume", "int"],
  ["ExecuteAfterProcess", "executeAfterProcess", "bool"],
  ["AfterProcessExecuteFile", "afterProcessExecuteFile", "string"],
  ["AfterProcessExecuteArguments", "afterProcessExecuteArguments", "string"],
  ["AfterProcessStartOnBackground", "afterProcessStartOnBackground", "bool"],
  ["AfterProcessWaitForProcessExit", "afterProcessWaitForProcessExit", "bool"],
  ["AfterProcessDeleteOutputFile", "afterProcessDeleteOutputFile", "bool"],
  ["ImmediatelyAbortErrorLevel", "immediatelyAbortErrorLevel", "error"],
  ["DelayAbortErrorLevel", "delayAbortErrorLevel", "error"],
  ["BarResolutionMax", "barResolutionMax", "int"],
  ["UsableMemoryMegaByteSize", "usableMemoryMegaByteSize", "int"],
];

const SECTION = "ConvertParameter";

/** A minimal Windows INI reader: [section], key=value, ; and # comments, surrounding quotes stripped. */
export function parseIni(text: string): Map<string, Map<string, string>> {
  const sections = new Map<string, Map<string, string>>();
  let current: Map<string, string> | undefined;
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith(";") || line.startsWith("#")) continue;
    const section = /^\[(.*)\]$/.exec(line);
    if (section) {
      const name = section[1]!.trim().toLowerCase();
      current = sections.get(name) ?? new Map();
      sections.set(name, current);
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 0 || current === undefined) continue;
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) value = value.slice(1, -1);
    current.set(line.slice(0, eq).trim().toLowerCase(), value);
  }
  return sections;
}

function readBool(v: string): boolean | undefined {
  const s = v.trim().toLowerCase();
  if (s === "true" || s === "1" || s === "yes" || s === "on") return true;
  if (s === "false" || s === "0" || s === "no" || s === "off") return false;
  return undefined;
}

/** Reads a parameter from INI text, taking defaults for missing or unreadable keys. */
export function parameterFromIni(text: string, base: ConvertParameter = defaultParameter()): ConvertParameter {
  const p: ConvertParameter = { ...base };
  const section = parseIni(text).get(SECTION.toLowerCase());
  if (section === undefined) return p;
  const record = p as unknown as Record<string, unknown>;
  for (const [key, field, kind] of FIELDS) {
    const raw = section.get(key.toLowerCase());
    if (raw === undefined) continue;
    let value: unknown;
    switch (kind) {
      case "string":
        value = raw;
        break;
      case "bool":
        value = readBool(raw);
        break;
      case "int":
        value = parseInteger(raw);
        if (key === "BarResolutionMax" && value === -1) value = 4294967295;
        break;
      case "double":
        value = parseDouble(raw);
        break;
      case "error":
        value = errorLevelFromString(raw) ?? numberInRange(raw, 0, 6);
        break;
      case "normalize": {
        const i = NORMALIZE_NAMES.indexOf(raw as (typeof NORMALIZE_NAMES)[number]);
        value = i >= 0 ? i : numberInRange(raw, 0, 4);
        break;
      }
      case "stem":
        value = stemModeFromString(raw) ?? numberInRange(raw, 0, 5);
        break;
    }
    if (value !== undefined) record[field] = value;
  }
  return p;
}

function numberInRange(raw: string, min: number, max: number): number | undefined {
  const n = parseInteger(raw);
  return n !== undefined && n >= min && n <= max ? n : undefined;
}

/** Writes the [ConvertParameter] section. */
export function parameterToIni(p: ConvertParameter): string {
  const lines = [`[${SECTION}]`];
  const record = p as unknown as Record<string, unknown>;
  for (const [key, field, kind] of FIELDS) {
    const v = record[field];
    let text: string;
    switch (kind) {
      case "bool":
        text = v ? "true" : "false";
        break;
      case "error":
        text = errorLevelToString(Number(v));
        break;
      case "normalize":
        text = normalizeKindToString(Number(v));
        break;
      case "stem":
        text = stemModeToString(Number(v));
        break;
      default:
        text = String(v);
    }
    lines.push(`${key}=${text}`);
  }
  return `${lines.join("\r\n")}\r\n`;
}

/** Sample rates offered in the parameter editor; any rate from 8000 to 768000 works. */
export const COMMON_SAMPLE_RATES = [22050, 32000, 44100, 48000, 88200, 96000, 176400, 192000] as const;

/** The output sample rate to use: the parameter's when it is a whole number from 8000 to 768000, else 44100. */
export function effectiveSampleRate(p: ConvertParameter): number {
  const r = p.outputSampleRate;
  return Number.isInteger(r) && r >= 8000 && r <= 768000 ? r : 44100;
}

/** The WAV bit depth to use: 16, 24 or 32 (float); anything else is 16. */
export function effectiveBitDepth(p: ConvertParameter): 16 | 24 | 32 {
  const b = p.outputBitDepth;
  return b === 24 || b === 32 ? b : 16;
}
