// The conversion pipeline: parse, read audio, mix, adjust, write. A port of core/converter.cpp.
import { BAR_MAX_VALUE, ErrorLevel, WORD_MAX_COUNT } from "../constants.ts";
import { t } from "../i18n/index.ts";
import { parseDouble, parseInteger } from "../format.ts";
import * as Path from "../path.ts";
import { type FileSystem, errorText } from "../fs.ts";
import type { BmsData } from "../base/bms-data.ts";
import { ChannelKind } from "../base/channel.ts";
import { canConstructAsWord, type ObjectWithLocation, type Word, word, wordToString } from "../base/word.ts";
import { Parser } from "../parser/parser.ts";
import { BmsDescriptionError } from "../parser/errors.ts";
import { parseBmson, BmsonDescriptionError } from "../bmson/parser.ts";
import { BmsonError } from "../bmson/errors.ts";
import { bmsonToBmsData } from "../bmson/to-bms-data.ts";
import { Wave } from "../audio/wave.ts";
import { type OggDecoder, readAudio } from "../audio/wave-maker.ts";
import { AudioFileError } from "../audio/errors.ts";
import { encodeWav } from "../audio/wav-writer.ts";
import { encodeOgg, type OggEncoder, wasmOggDecoder, wasmOggEncoder } from "../audio/ogg.ts";
import { ConvertError, Errors } from "./errors.ts";
import { type ConvertParameter, effectiveBitDepth, effectiveSampleRate, NormalizeKind } from "./parameter.ts";

type MaybePromise<T> = T | Promise<T>;

export interface ConverterHost {
  fs: FileSystem;
  oggDecoder?: OggDecoder;
  oggEncoder?: OggEncoder;
  /** Milliseconds, for the processing time. */
  now?: () => number;
  /** Memory in use, in MB, for the UsableMemoryMegaByteSize limit. Undefined disables the check. */
  memoryUsageMB?: () => number | undefined;
  /** Awaited now and then during long loops, so a UI on the same thread stays responsive. */
  yieldNow?: () => Promise<void>;
  /** Writes the output file. Defaults to fs.writeFile. */
  writeOutput?: (path: string, data: Uint8Array) => Promise<void>;
}

/** The original's converter callbacks, all optional and all allowed to be async. */
export interface ConverterCallbacks {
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
  justBeforeParse?: (c: Converter, parser: Parser) => MaybePromise<void>;
  justAfterParse?: (c: Converter, parser: Parser) => MaybePromise<void>;
  /** The #RANDOM / #IF tree is ready: the place for the random statement dialog. */
  randomStatements?: (c: Converter, parser: Parser) => MaybePromise<void>;
  /** Returns the output file path; "" writes nothing. Undefined keeps the current one. */
  decideOutputFilePath?: (c: Converter) => MaybePromise<string | undefined>;
  /** Returns the path of a #WAV file name. Undefined keeps the default (next to the BMS). */
  decideAudioFilePath?: (c: Converter, filename: string) => MaybePromise<string | undefined>;
  oneAudioFileRead?: (c: Converter, index: number, total: number) => MaybePromise<void>;
  audioFileReadStart?: (c: Converter, n: Word, path: string) => MaybePromise<void>;
  audioFileReadEnd?: (c: Converter, n: Word, path: string) => MaybePromise<void>;
  /** Mixing progress, 0 to 1 (new in the port, for progress bars). */
  mixinProgress?: (c: Converter, fraction: number) => MaybePromise<void>;
  completeNormalize?: (c: Converter, ratio: number) => MaybePromise<void>;
  afterProcess?: (c: Converter) => MaybePromise<void>;
  aborted?: (c: Converter, userAbort: boolean) => MaybePromise<void>;
  /** Every error and note, including the parser's. */
  exceptionOccurred?: (c: Converter, error: ConvertError) => MaybePromise<void>;
}

class ConverterAbort {
  readonly message: string | undefined;
  constructor(message?: string) {
    this.message = message;
  }
}

export type ConvertResult = "Success" | "WithError" | "Aborted" | "UserAborted";

export class Converter {
  readonly parameter: ConvertParameter;
  readonly host: ConverterHost;
  callbacks: ConverterCallbacks;

  bmsData: BmsData | undefined;
  outputFilePath = "";
  outputData: Uint8Array | undefined;
  bpm = 120.0;
  readonly extendedBpmTable = new Map<Word, number>();
  readonly stopSequenceTable = new Map<Word, number>();
  lnobjWord: Word = 0;
  readonly waveTable = new Map<Word, Wave>();
  wave: Wave | undefined;
  readonly errors: ConvertError[] = [];
  mostSeriousErrorLevel: ErrorLevel = ErrorLevel.None;
  abortedMessage: string | undefined;
  isAborted = false;
  userAbort = false;
  isConverting = false;
  /** Milliseconds spent waiting for the user (the random statement dialog), not counted as processing. */
  correctionTime = 0;
  private startTime = 0;
  private needToAbortImmediately = false;
  private needToAbortDelay = false;
  private temporaryAudioFilePath = "";

  constructor(parameter: ConvertParameter, host: ConverterHost, callbacks: ConverterCallbacks = {}) {
    this.parameter = parameter;
    this.host = host;
    this.callbacks = callbacks;
  }

  private now(): number {
    return this.host.now?.() ?? Date.now();
  }

  /** Seconds since the start, without time spent waiting for the user. */
  processingTime(): number {
    return (this.now() - this.startTime - this.correctionTime) / 1000;
  }

  /** Asks the conversion to stop at the next check (the Abort button). */
  requestAbort(): void {
    if (this.isConverting) {
      this.userAbort = true;
      this.needToAbortImmediately = true;
    }
  }

  setOutputFilePath(path: string): void {
    this.outputFilePath = path;
  }

  /** Runs the conversion. Returns true when it finished, false when it was aborted. */
  async convert(): Promise<boolean> {
    try {
      const stage = async (f: () => Promise<void>) => {
        await f();
        if (this.needToAbortDelay) throw new ConverterAbort();
      };
      await stage(async () => {
        await this.call("beforeInitialize");
        this.initialize();
        await this.call("afterInitialize");
      });
      await stage(async () => {
        await this.call("beforeParse");
        await this.parse();
      });
      await stage(async () => {
        await this.preprocess();
        await this.call("afterParse");
      });
      await stage(async () => {
        await this.call("beforeReadAudioFiles");
        await this.readAudioFiles();
        await this.call("afterReadAudioFiles");
      });
      await stage(async () => {
        await this.call("beforeMixinWaves");
        await this.mixinWaves();
        await this.call("afterMixinWaves");
      });
      await stage(async () => {
        await this.call("beforeAffectWave");
        await this.affectWave();
        await this.call("afterAffectWave");
      });
      await stage(async () => {
        await this.call("beforeOutputToFile");
        await this.outputToFile();
        await this.call("afterOutputToFile");
      });
      await this.call("afterProcess");
      return true;
    } catch (e) {
      if (!(e instanceof ConverterAbort)) throw e;
      this.isAborted = true;
      this.abortedMessage = e.message;
      await this.callbacks.aborted?.(this, this.userAbort);
      return false;
    } finally {
      try {
        await this.callbacks.beforeFinalize?.(this);
      } finally {
        this.isConverting = false;
        await this.callbacks.afterFinalize?.(this);
      }
    }
  }

  /** Success, WithError (a Tiny or worse error), Aborted or UserAborted. */
  get result(): ConvertResult {
    if (this.isAborted) return this.userAbort ? "UserAborted" : "Aborted";
    return this.mostSeriousErrorLevel <= ErrorLevel.Tiny ? "WithError" : "Success";
  }

  private initialize(): void {
    this.bmsData = undefined;
    this.bpm = 120.0;
    this.extendedBpmTable.clear();
    this.stopSequenceTable.clear();
    this.lnobjWord = 0;
    this.waveTable.clear();
    this.wave = undefined;
    this.errors.length = 0;
    this.mostSeriousErrorLevel = ErrorLevel.None;
    this.startTime = this.now();
    this.correctionTime = 0;
    this.needToAbortImmediately = false;
    this.needToAbortDelay = false;
    this.isConverting = true;
    this.isAborted = false;
  }

  private async parse(): Promise<void> {
    const p = this.parameter;
    const parser = new Parser({
      readAsUtf8: p.readAsUtf8,
      notNestingIfStatement: p.notNestingIfStatement,
      mustAbortErrorLevel: p.immediatelyAbortErrorLevel,
      barResolutionMax: p.barResolutionMax,
    });
    parser.callbacks = {
      error: (e) => this.raise(ConvertError.fromParser(e)),
      aborted: () => {
        this.needToAbortImmediately = true;
      },
      // Ignoring BGA lines saves memory and avoids errors about missing images.
      headerDetected: (key, ps) => p.ignoreBgaChannel && ps.frame.bmsData.bmpArray.canApply(key),
      channelNumberDetected: (n) => p.ignoreBgaChannel && ChannelKind.isBmp(n),
      randomAnalysisComplete: async (ps) => {
        if (this.callbacks.randomStatements === undefined) return;
        const started = this.now();
        await this.callbacks.randomStatements(this, ps);
        this.correctionTime += this.now() - started;
      },
      resolutionExtended: async (channel, newResolution) => {
        const limit = p.usableMemoryMegaByteSize;
        const used = this.host.memoryUsageMB?.();
        if (limit !== 0 && used !== undefined && used > limit) {
          await parser.raise(
            new BmsDescriptionError("Custom", channel.rawLine, [], {}, ErrorLevel.ImmediatelyAbort, t("MSG_C_USED_MEMORY_EXCEEDED_LIMIT", Math.floor(used), newResolution)),
          );
        }
      },
    };
    await this.callbacks.justBeforeParse?.(this, parser);
    this.checkAbort();
    let bytes: Uint8Array;
    try {
      bytes = await this.host.fs.readFile(p.inputFilePath);
    } catch (e) {
      await this.raise(Errors.bmsFileAccess(p.inputFilePath, errorText(e)));
      throw new ConverterAbort(t("MSG_P_FILE_ACCESS_ERROR", p.inputFilePath, errorText(e)));
    }
    if (p.inputFilePath.toLowerCase().endsWith(".bmson")) {
      try {
        this.bmsData = bmsonToBmsData(parseBmson(bytes));
        this.bmsData.path = p.inputFilePath;
      } catch (e) {
        if (e instanceof BmsonDescriptionError) await this.raise(Errors.bmsonDescription(e.message));
        else if (e instanceof BmsonError) await this.raise(Errors.bmson(e.message));
        else throw e;
      }
    } else {
      this.bmsData = await parser.parse(bytes, p.inputFilePath);
    }
    if (this.bmsData === undefined) throw new ConverterAbort();
    if (this.bmsData.mostSeriousErrorLevel < this.mostSeriousErrorLevel) this.mostSeriousErrorLevel = this.bmsData.mostSeriousErrorLevel;
    if (this.needToAbortImmediately) throw new ConverterAbort();
    await this.callbacks.justAfterParse?.(this, parser);
    this.checkAbort();
  }

  private async preprocess(): Promise<void> {
    const data = this.bmsData!;
    const bpmHeader = data.headers.get("BPM");
    if (bpmHeader !== undefined) {
      const v = parseDouble(bpmHeader);
      if (v === undefined || v === 0) {
        await this.raise(Errors.invalidBpmHeader());
        await this.note(t("MSG_C_USE_DEFAULT_BPM"));
        this.bpm = 120.0;
      } else {
        this.bpm = v;
      }
    } else {
      await this.note(t("MSG_C_USE_DEFAULT_BPM_NO_SPECIFIED"));
      this.bpm = 120.0;
    }
    for (let i = 0; i < WORD_MAX_COUNT; i += 1) {
      const b = data.extendedBpmArray.get(i);
      if (b !== undefined) {
        const v = parseDouble(b);
        if (v === undefined || v === 0) {
          await this.raise(Errors.invalidExtendedBpm(i));
          await this.note(t("MSG_C_TREAT_EXTENDED_BPM_AS_NOT_SPECIFIED", wordToString(i)));
        } else {
          this.extendedBpmTable.set(i, v);
        }
      }
      const s = data.stopSequenceArray.get(i);
      if (s !== undefined) {
        const v = parseInteger(s);
        if (v === undefined) {
          await this.raise(Errors.invalidStopSequence(i));
          const d = parseDouble(s);
          if (d === undefined) {
            await this.note(t("MSG_C_TREAT_STOP_SEQUENCE_AS_NOT_SPECIFIED", wordToString(i)));
          } else {
            await this.note(t("MSG_C_DECIMAL_IS_SPECIFIED_AS_STOP_SEQUENCE", wordToString(i)));
            this.stopSequenceTable.set(i, d);
          }
        } else {
          this.stopSequenceTable.set(i, v);
        }
      }
    }
    const lnobj = data.headers.get("LNOBJ");
    if (lnobj !== undefined) {
      if (lnobj.length !== 2 || !canConstructAsWord(lnobj) || word(lnobj) === 0) {
        await this.raise(Errors.invalidLnobj());
        await this.note(t("MSG_C_TREAT_LNOBJ_AS_NOT_SPECIFIED"));
      } else {
        this.lnobjWord = word(lnobj);
      }
    }
    const decided = await this.callbacks.decideOutputFilePath?.(this);
    this.checkAbort();
    if (decided !== undefined) this.outputFilePath = decided;
  }

  private async readAudioFiles(): Promise<void> {
    const data = this.bmsData!;
    const fs = this.host.fs;
    const decoder = this.host.oggDecoder ?? wasmOggDecoder;
    const bmsDir = Path.dirname(this.parameter.inputFilePath);
    const total = data.wavArray.existCount();
    let index = 0;
    for (let i = 0; i < WORD_MAX_COUNT; i += 1) {
      const filename = data.wavArray.get(i);
      if (filename === undefined) continue;
      await this.call("oneAudioFileRead", index, total);
      index += 1;
      const decided = await this.callbacks.decideAudioFilePath?.(this, filename);
      this.checkAbort();
      this.temporaryAudioFilePath = decided ?? Path.join(bmsDir, filename);
      const path = this.temporaryAudioFilePath;
      if (!(await fs.exists(path))) {
        await this.raise(Errors.entriedAudioFileNotFound(i, path));
        await this.note(t("MSG_C_TREAT_WAV_AS_NOT_SPECIFIED", wordToString(i)));
        continue;
      }
      if (this.outputFilePath !== "" && Path.samePath(path, this.outputFilePath)) {
        await this.raise(Errors.outputFileIsInputFilePath(i, path));
        await this.note(t("MSG_C_TREAT_WAV_AS_NOT_SPECIFIED", wordToString(i)));
        continue;
      }
      try {
        await this.call("audioFileReadStart", i, path);
        let bytes: Uint8Array;
        try {
          bytes = await fs.readFile(path);
        } catch (e) {
          throw new AudioFileError("Open", path, errorText(e));
        }
        this.waveTable.set(i, await readAudio(bytes, path, decoder, effectiveSampleRate(this.parameter)));
        await this.call("audioFileReadEnd", i, path);
      } catch (e) {
        if (!(e instanceof AudioFileError)) throw e;
        await this.raise(Errors.audioFile(e.errorLevel, e.message));
        await this.note(t("MSG_C_TREAT_EMPTY_FILE_AS_SPECIFIED_AS_WAV", wordToString(i)));
        const empty = new Wave();
        empty.sampleRate = effectiveSampleRate(this.parameter);
        this.waveTable.set(i, empty);
      }
      await this.host.yieldNow?.();
    }
  }

  private async mixinWaves(): Promise<void> {
    const p = this.parameter;
    const data = this.bmsData!;
    const lastUsed = new Float64Array(WORD_MAX_COUNT);
    for (const [n, wave] of this.waveTable) lastUsed[n] = -wave.positiveLength;
    const onLongNote = new Map<Word, ObjectWithLocation>();
    const convertStart = p.convertStartBarNumber;
    // The original took max(end bar, last bar with objects), so a smaller end bar did nothing.
    const convertEnd = Math.min(Math.max(0, p.convertEndBarNumber), BAR_MAX_VALUE);
    const out = new Wave();
    const rate = effectiveSampleRate(p);
    out.sampleRate = rate;
    this.wave = out;
    let wavePosition = 0.0;
    const UNSET = 4294967295;
    let trimStart = UNSET;
    let trimEnd = UNSET;
    const lastObjectBar = data.barNumberLastObjectExists();
    for (let barNumber = 0; barNumber <= convertEnd; barNumber += 1) {
      const bar = data.bars[barNumber]!;
      if (barNumber === p.trimingStartBarNumber) trimStart = Math.trunc(wavePosition);
      if (barNumber < convertStart) continue;
      const channels = [...bar];
      for (let position = 0; position < bar.resolution; position += 1) {
        const at = Math.trunc(wavePosition);
        let stop = 0.0;
        for (const channel of channels) {
          const value = channel.data[position]!;
          if (value === 0) continue;
          if (channel.isShouldPlay) {
            if (channel.isLongNote) {
              const open = onLongNote.get(channel.number);
              if (open === undefined || open.objectNumber === 0) {
                onLongNote.set(channel.number, { barNumber, channelNumber: channel.number, objectNumber: value });
              } else {
                if (value !== open.objectNumber) {
                  await this.raise(Errors.longNoteInvalidEnclose(open, { barNumber, channelNumber: channel.number, objectNumber: value }));
                }
                onLongNote.delete(channel.number);
                continue;
              }
            }
            if (channel.isPlayerNote && value === this.lnobjWord) {
              // The LNOBJ object ends a long note and makes no sound.
            } else {
              const sound = this.waveTable.get(value);
              if (sound === undefined) {
                await this.raise(Errors.notEntriedWavWasUsed({ barNumber, channelNumber: channel.number, objectNumber: value }));
              } else {
                // The same sound again before it ended: cut the earlier one off here.
                if (p.cancelAtResounding && at - lastUsed[value]! < sound.positiveLength) {
                  out.deductAt(at, sound, at - lastUsed[value]!);
                }
                out.mixinAt(at, sound);
                lastUsed[value] = at;
              }
            }
          } else if (channel.isBpmChange) {
            const v = parseInteger(wordToString(value), 16);
            if (v === undefined) {
              await this.raise(Errors.invalidBpmChange(barNumber, value));
              await this.note(t("MSG_C_TREAT_BPM_AS_NOT_CHANGED_WITH_NUMBER", barNumber));
            } else {
              this.bpm = v;
            }
          } else if (channel.isExtendedBpmChange) {
            const v = this.extendedBpmTable.get(value);
            if (v === undefined) {
              await this.raise(Errors.extendedBpmEntryNotExist(barNumber, value));
              await this.note(t("MSG_C_TREAT_BPM_AS_NOT_CHANGED_WITH_NUMBER_OBJECT", barNumber, wordToString(value)));
            } else {
              this.bpm = v;
            }
          } else if (channel.isStopSequence) {
            const v = this.stopSequenceTable.get(value);
            if (v === undefined) {
              await this.raise(Errors.stopSequenceEntryNotExist(barNumber, value));
              await this.note(t("MSG_C_TREAT_STOP_SEQUENCE_AS_NOTHING", barNumber, wordToString(value)));
            } else {
              stop = v;
            }
          }
        }
        wavePosition += ((rate * 60) / this.bpm / (bar.resolution / 4.0)) * bar.ratio;
        if (stop !== 0.0) wavePosition += ((rate * 60) / this.bpm) * ((stop / 192.0) * 4.0);
      }
      if (barNumber === p.trimingEndBarNumber) trimEnd = Math.trunc(wavePosition);
      if (barNumber <= lastObjectBar && barNumber % 8 === 0) {
        this.checkAbort();
        await this.callbacks.mixinProgress?.(this, lastObjectBar === 0 ? 1 : barNumber / lastObjectBar);
        await this.host.yieldNow?.();
      }
    }
    for (const open of onLongNote.values()) {
      if (open.objectNumber !== 0) await this.raise(Errors.longNoteNotEnclosed(open));
    }
    if (p.doTriming) {
      const start = Math.min(out.positiveLength, trimStart);
      const end = Math.min(out.positiveLength, trimEnd);
      if (start < end) out.trim(start, end);
    }
    await this.callbacks.mixinProgress?.(this, 1);
  }

  private async affectWave(): Promise<void> {
    const p = this.parameter;
    const wave = this.wave!;
    if (p.removeFrontSilence) wave.trimFrontSilence();
    if (p.insertFrontSilence) wave.insertFrontSilenceBySecond(p.insertFrontSilenceSecond);
    switch (p.normalizeKind) {
      case NormalizeKind.Peak:
        await this.call("completeNormalize", wave.peakNormalize());
        break;
      case NormalizeKind.Average:
        await this.call("completeNormalize", wave.averageNormalize());
        break;
      case NormalizeKind.Default:
      case NormalizeKind.Over:
        await this.call("completeNormalize", wave.overNormalize(p.normalizeOverPpm * 0.000001));
        break;
      default:
        break;
    }
    if (p.volume !== 100) wave.changeVolume(p.volume / 100.0);
  }

  /** The finished wave as file bytes, in the format the parameter asks for. */
  async encode(): Promise<Uint8Array> {
    const wave = this.wave ?? new Wave();
    if (this.parameter.outputAsOgg) return encodeOgg(wave, this.parameter.oggBaseQuality, this.host.oggEncoder ?? wasmOggEncoder);
    return encodeWav(wave, effectiveBitDepth(this.parameter));
  }

  private async outputToFile(): Promise<void> {
    if (this.outputFilePath === "") return;
    const path = this.outputFilePath;
    try {
      const bytes = await this.encode();
      this.outputData = bytes;
      const write = this.host.writeOutput ?? this.host.fs.writeFile?.bind(this.host.fs);
      if (write === undefined) throw new Error("This file source cannot be written to.");
      await write(path, bytes);
    } catch (e) {
      await this.raise(Errors.outputFileAccess(path, errorText(e)));
      throw new ConverterAbort(t("MSG_OUTPUT_FILE_ACCESS_ERROR", path, errorText(e)));
    }
  }

  /** Records an error, tells the callbacks and aborts when the parameter says it is serious enough. */
  async raise(error: ConvertError): Promise<void> {
    this.errors.push(error);
    if (error.errorLevel < this.mostSeriousErrorLevel) this.mostSeriousErrorLevel = error.errorLevel;
    await this.callbacks.exceptionOccurred?.(this, error);
    if (error.errorLevel <= this.parameter.immediatelyAbortErrorLevel) this.needToAbortImmediately = true;
    if (error.errorLevel <= this.parameter.delayAbortErrorLevel) this.needToAbortDelay = true;
    if (this.needToAbortImmediately) throw new ConverterAbort(error.message);
  }

  /** A message-only note (what was assumed instead), the original's PushExceptionMessage. */
  async note(message: string): Promise<void> {
    await this.raise(ConvertError.message(message));
  }

  private checkAbort(): void {
    if (!this.isAborted && this.needToAbortImmediately) throw new ConverterAbort();
  }

  private async call<K extends keyof ConverterCallbacks>(name: K, ...args: unknown[]): Promise<void> {
    const f = this.callbacks[name] as ((c: Converter, ...a: unknown[]) => unknown) | undefined;
    if (f !== undefined) await f(this, ...args);
    this.checkAbort();
  }
}
