// The default behaviour around a conversion, ported from bmx2wav.class.nut: the detailed log, where
// the output and the audio files go, and the after-process. Scripts replace any of these callbacks.
import { ErrorLevel, errorLevelToString } from "../constants.ts";
import { sprintf } from "../format.ts";
import { t } from "../i18n/index.ts";
import * as Path from "../path.ts";
import { wordToString, type Word } from "../base/word.ts";
import type { Parser } from "../parser/parser.ts";
import type { ConvertError } from "./errors.ts";
import { normalizeKindToString, NormalizeKind, type ConvertParameter } from "./parameter.ts";
import { stemModeToString } from "./stems.ts";
import { type Converter, type ConverterCallbacks, type ConverterHost } from "./converter.ts";
import { translateTemplatePath } from "./template.ts";

type MaybePromise<T> = T | Promise<T>;

/** Runs a program after the output is written (CLI only; the browser cannot start programs). */
export interface ProgramRunner {
  (file: string, args: string, cwd: string, options: { background: boolean; wait: boolean }): Promise<void>;
}

export interface SessionHost extends ConverterHost {
  /** Folder of the program, for %bmx2wav_directory%. */
  applicationDirectory?: string;
  runProgram?: ProgramRunner;
}

/**
 * The script callback table: the original's Main.callback_table, in camelCase. A script assigns
 * functions here to replace the defaults; `exceptionOccurred` gets every non-parser error and
 * `parserExceptionOccurred` the BMS description errors.
 */
export interface ScriptCallbacks {
  beforeInitialize?: (c: Converter) => MaybePromise<void>;
  afterInitialize?: (c: Converter) => MaybePromise<void>;
  beforeParse?: (c: Converter) => MaybePromise<void>;
  afterParse?: (c: Converter) => MaybePromise<void>;
  beforeReadAudioFiles?: (c: Converter) => MaybePromise<void>;
  afterReadAudioFiles?: (c: Converter) => MaybePromise<void>;
  beforeMixinWaves?: (c: Converter) => MaybePromise<void>;
  afterMixinWaves?: (c: Converter) => MaybePromise<void>;
  beforeAffectWave?: (c: Converter) => MaybePromise<void>;
  afterAffectWave?: (c: Converter) => MaybePromise<void>;
  beforeOutputToFile?: (c: Converter) => MaybePromise<void>;
  afterOutputToFile?: (c: Converter) => MaybePromise<void>;
  beforeFinalize?: (c: Converter) => MaybePromise<void>;
  afterFinalize?: (c: Converter) => MaybePromise<void>;
  decideOutputFilePath?: (c: Converter) => MaybePromise<string | undefined>;
  decideAudioFilePath?: (c: Converter, filename: string) => MaybePromise<string | undefined>;
  audioFileReadStart?: (c: Converter, n: Word, path: string) => MaybePromise<void>;
  audioFileReadEnd?: (c: Converter, n: Word, path: string) => MaybePromise<void>;
  completeNormalize?: (c: Converter, ratio: number) => MaybePromise<void>;
  decideStemFilePath?: (c: Converter, stemName: string) => MaybePromise<string | undefined>;
  stemStart?: (c: Converter, stemName: string, index: number, total: number) => MaybePromise<void>;
  stemWritten?: (c: Converter, stemName: string, path: string) => MaybePromise<void>;
  afterProcess?: (c: Converter) => MaybePromise<void>;
  aborted?: (c: Converter, userAbort: boolean) => MaybePromise<void>;
  exceptionOccurred?: (c: Converter, error: ConvertError) => MaybePromise<void>;
  parserExceptionOccurred?: (c: Converter, error: ConvertError) => MaybePromise<void>;
}

export interface Output {
  /** A line (the script's puts). */
  puts(text: string): void;
  /** Text without a line break (the script's print). */
  print(text: string): void;
}

/** The output path the parameter's template gives for a parsed chart, as the default script decides it. */
export async function decideOutputPath(parameter: ConvertParameter, bmsData: Converter["bmsData"], host: SessionHost): Promise<string> {
  let path = translateTemplatePath({
    template: parameter.outputFileTemplate,
    inputPath: parameter.inputFilePath,
    outputAsOgg: parameter.outputAsOgg,
    bmsData,
    applicationDirectory: host.applicationDirectory ?? "",
    sanitizeHeaderSeparators: parameter.removeCanNotUseCharacterAsFilePath,
  });
  if (parameter.removeCanNotUseCharacterAsFilePath) path = Path.removeInvalidPathCharacters(path);
  if (parameter.neverOverwriteOutputFile && path !== "") path = await Path.nonExistingPath(path, (p) => host.fs.exists(p));
  return path;
}

/** Looks for the #WAV file next to the BMS as .wav, then .ogg, as the default script does. */
export async function decideAudioPath(inputFilePath: string, filename: string, host: ConverterHost): Promise<string> {
  const base = Path.join(Path.dirname(inputFilePath), filename);
  const wav = Path.changeExtension(base, "wav");
  const ogg = Path.changeExtension(base, "ogg");
  if (await host.fs.exists(wav)) return wav;
  if (await host.fs.exists(ogg)) return ogg;
  return base;
}

/** The defaults from bmx2wav.class.nut, writing the detailed log to `out`. */
export function defaultScriptCallbacks(out: Output, host: SessionHost): ScriptCallbacks {
  let endString: string | undefined;
  const putsWithEnd = (s: string) => out.puts(endString !== undefined ? `${s}: ${endString}` : s);
  const errorExists = (e: ConvertError) => {
    if (e.errorLevel <= ErrorLevel.Tiny) endString = t("MSG_C_EXCEPTION_OCCURRED_ERROR_EXIST");
  };
  return {
    aborted: (_c, userAbort) => {
      if (userAbort) out.puts(t("MSG_C_REQUEST_TO_ABORT_BY_USER"));
      out.puts(t("MSG_C_ABORTED"));
    },
    exceptionOccurred: (_c, e) => {
      out.puts(`${errorLevelToString(e.errorLevel)} : ${e.message}`);
      errorExists(e);
    },
    parserExceptionOccurred: (c, e) => {
      out.puts(`${c.parameter.inputFilePath}(${e.line?.number ?? 0}): ${errorLevelToString(e.errorLevel)} : ${e.message}`);
      errorExists(e);
    },
    beforeInitialize: (c) => {
      out.puts(t("MSG_C_CONVERT_START"));
      out.puts(`BMS File Path : ${c.parameter.inputFilePath}`);
      out.puts(t("MSG_C_INITIALIZE_START"));
      endString = undefined;
    },
    afterInitialize: () => putsWithEnd(t("MSG_C_INITIALIZE_END")),
    beforeParse: () => {
      out.puts(t("MSG_C_PARSE_START"));
      endString = undefined;
    },
    decideOutputFilePath: (c) => decideOutputPath(c.parameter, c.bmsData, host),
    afterParse: (c) => {
      putsWithEnd(t("MSG_C_PARSE_END"));
      out.puts(t("MSG_C_MAX_RESOLUTION_AND_BAR_NUMBER", c.bmsData?.maxResolution() ?? 0, c.bmsData?.barNumberOfMaxResolution() ?? 0));
    },
    beforeReadAudioFiles: () => {
      out.puts(t("MSG_C_READ_AUDIO_FILES_START"));
      endString = undefined;
    },
    decideAudioFilePath: (c, filename) => decideAudioPath(c.parameter.inputFilePath, filename, host),
    audioFileReadStart: (_c, n, path) => out.print(`WAV${wordToString(n)} read : ${path}  start ... `),
    audioFileReadEnd: () => out.puts("end"),
    afterReadAudioFiles: () => putsWithEnd(t("MSG_C_READ_AUDIO_FILES_END")),
    beforeMixinWaves: () => {
      out.puts(t("MSG_C_MIXIN_WAVES_START"));
      endString = undefined;
    },
    afterMixinWaves: () => putsWithEnd(t("MSG_C_MIXIN_WAVES_END")),
    beforeAffectWave: () => {
      out.puts(t("MSG_C_AFFECT_WAVE_START"));
      endString = undefined;
    },
    afterAffectWave: () => putsWithEnd(t("MSG_C_AFFECT_WAVE_END")),
    completeNormalize: (c, ratio) => {
      let kind = normalizeKindToString(c.parameter.normalizeKind);
      if (c.parameter.normalizeKind === NormalizeKind.Over || c.parameter.normalizeKind === NormalizeKind.Default) {
        kind += ` : OverPPM : ${c.parameter.normalizeOverPpm}`;
      }
      out.puts(t("MSG_C_NORMALIZE_KIND") + kind);
      out.puts(t("MSG_C_NORMALIZE_RATIO") + String(ratio));
    },
    stemStart: (c, _name, index, total) => {
      if (index === 0) out.puts(t("MSG_C_STEM_MODE", stemModeToString(c.parameter.stemMode), total));
    },
    stemWritten: (_c, name, path) => out.puts(t("MSG_C_STEM_FILE", name) + path),
    beforeOutputToFile: () => {
      out.puts(t("MSG_C_OUTPUT_TO_FILE_START"));
      endString = undefined;
    },
    afterOutputToFile: (c) => {
      if (c.outputFilePath === "") {
        out.puts(t("MSG_C_OUTPUT_TO_FILE_NO_OUTPUT_NOTICE"));
        putsWithEnd(t("MSG_C_OUTPUT_TO_FILE_NO_OUTPUT_END"));
      } else {
        out.puts(t("MSG_C_OUTPUT_FILE") + c.outputFilePath);
        putsWithEnd(t("MSG_C_OUTPUT_TO_FILE_END"));
      }
      out.puts(sprintf(t("MSG_C_PROCESSING_TIME"), c.processingTime()));
    },
    afterProcess: async (c) => {
      const p = c.parameter;
      if (p.executeAfterProcess) {
        if (host.runProgram === undefined) {
          out.puts(`after process: ${p.afterProcessExecuteFile} (not available here)`);
        } else {
          await host.runProgram(p.afterProcessExecuteFile, p.afterProcessExecuteArguments.split("@@output_file_path@@").join(c.outputFilePath), Path.dirname(p.afterProcessExecuteFile), {
            background: p.afterProcessStartOnBackground,
            wait: p.afterProcessWaitForProcessExit,
          });
        }
      }
      if (p.afterProcessDeleteOutputFile && c.outputFilePath !== "") await host.fs.deleteFile?.(c.outputFilePath);
    },
    beforeFinalize: () => {},
    afterFinalize: () => {},
  };
}

/**
 * Joins converter callbacks from several layers (UI first, then the script table). Each layer's
 * function runs in order; for the decide functions the last defined result wins.
 */
export function chainCallbacks(...layers: ConverterCallbacks[]): ConverterCallbacks {
  const names = new Set<keyof ConverterCallbacks>();
  for (const l of layers) for (const k of Object.keys(l) as (keyof ConverterCallbacks)[]) names.add(k);
  const out: Record<string, unknown> = {};
  for (const name of names) {
    const fns = layers.map((l) => l[name] as ((...a: unknown[]) => unknown) | undefined).filter((f) => f !== undefined);
    out[name] = async (...args: unknown[]) => {
      let result: unknown;
      for (const f of fns) {
        const r = await f(...args);
        if (r !== undefined) result = r;
      }
      return result;
    };
  }
  return out as ConverterCallbacks;
}

/** Turns a script callback table into converter callbacks (splitting parser errors out). */
export function scriptToConverterCallbacks(table: ScriptCallbacks): ConverterCallbacks {
  const { exceptionOccurred, parserExceptionOccurred, ...rest } = table;
  return {
    ...rest,
    exceptionOccurred: async (c, e) => {
      if (e.kind === "BmsDescription") await parserExceptionOccurred?.(c, e);
      else await exceptionOccurred?.(c, e);
    },
  };
}

/** Everything a random statement dialog needs: which #IF blocks apply. */
export type RandomStatementChooser = (c: Converter, parser: Parser) => MaybePromise<void>;
