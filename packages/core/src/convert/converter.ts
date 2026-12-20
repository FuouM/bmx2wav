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
import { planStems, StemMode, type StemPlan } from "./stems.ts";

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
  /** Writes a stem file. Defaults to writeOutput. */
  writeStem?: (path: string, data: Uint8Array) => Promise<void>;
}

/** The full mix's length before trimming, which every stem is padded to. */
interface MixLayout {
  length: number;
}

/** What the adjust stage did to the full mix, repeated on each stem so they still add up to it. */
interface AffectRecord {
  /** The front-silence cut, as Wave.trim's start and end; undefined when nothing was cut. */
  frontTrim: [number, number] | undefined;
  /** Normalize ratio times the volume. */
  gain: number;
}

/** A stem file the conversion wrote. */
export interface WrittenStem {
  name: string;
  path: string;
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
  /** Returns the path of a stem file. Undefined keeps the default (see stemFilePath). */
  decideStemFilePath?: (c: Converter, stemName: string) => MaybePromise<string | undefined>;
  /** Called before each stem is mixed, with its place in the list (new in the port). */
  stemStart?: (c: Converter, stemName: string, index: number, total: number) => MaybePromise<void>;
  /** A stem file was written. */
  stemWritten?: (c: Converter, stemName: string, path: string) => MaybePromise<void>;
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
  /** The stem grouping used for this conversion, when stems were asked for. */
  stemPlan: StemPlan | undefined;
  /** Stem files written so far. */
  readonly stems: WrittenStem[] = [];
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
  /** The tempo from the header, where every mixing pass starts. */
  private initialBpm = 120.0;
  private mixLayout: MixLayout | undefined;
  private affectRecord: AffectRecord = { frontTrim: undefined, gain: 1 };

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
    this.stemPlan = undefined;
    this.stems.length = 0;
    this.mixLayout = undefined;
    this.affectRecord = { frontTrim: undefined, gain: 1 };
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
    this.initialBpm = this.bpm;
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
    const result = await this.mixPass(undefined);
    this.wave = result.wave;
    this.mixLayout = result.layout;
    await this.callbacks.mixinProgress?.(this, 1);
  }

  /**
   * One pass over the chart. With `select`, only the objects it accepts are mixed and nothing is
   * reported (a stem); without, everything is mixed and errors are raised (the full mix). Every pass
   * walks the same tempo changes and cut-offs, so the stems add up to the full mix exactly.
   */
  private async mixPass(select: ((channel: Word, object: Word) => boolean) | undefined): Promise<{ wave: Wave; layout: MixLayout }> {
    const p = this.parameter;
    const data = this.bmsData!;
    const report = select === undefined;
    const raise = async (e: ConvertError) => {
      if (report) await this.raise(e);
    };
    const note = async (m: string) => {
      if (report) await this.note(m);
    };
    const lastUsed = new Float64Array(WORD_MAX_COUNT);
    for (const [n, wave] of this.waveTable) lastUsed[n] = -wave.positiveLength;
    // Whether the last time each sound started, it went into this pass's mix (for the cut-off).
    const lastSelected = new Uint8Array(WORD_MAX_COUNT);
    const onLongNote = new Map<Word, ObjectWithLocation>();
    const convertStart = p.convertStartBarNumber;
    // The original took max(end bar, last bar with objects), so a smaller end bar did nothing.
    const convertEnd = Math.min(Math.max(0, p.convertEndBarNumber), BAR_MAX_VALUE);
    const out = new Wave();
    const rate = effectiveSampleRate(p);
    out.sampleRate = rate;
    let bpm = this.initialBpm;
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
                  await raise(Errors.longNoteInvalidEnclose(open, { barNumber, channelNumber: channel.number, objectNumber: value }));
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
                await raise(Errors.notEntriedWavWasUsed({ barNumber, channelNumber: channel.number, objectNumber: value }));
              } else {
                const selected = select === undefined || select(channel.number, value);
                // The same sound again before it ended: cut the earlier one off here (in the mix that has it).
                if (p.cancelAtResounding && at - lastUsed[value]! < sound.positiveLength && (report || lastSelected[value] === 1)) {
                  out.deductAt(at, sound, at - lastUsed[value]!);
                }
                if (selected) out.mixinAt(at, sound);
                lastUsed[value] = at;
                lastSelected[value] = selected ? 1 : 0;
              }
            }
          } else if (channel.isBpmChange) {
            const v = parseInteger(wordToString(value), 16);
            if (v === undefined) {
              await raise(Errors.invalidBpmChange(barNumber, value));
              await note(t("MSG_C_TREAT_BPM_AS_NOT_CHANGED_WITH_NUMBER", barNumber));
            } else {
              bpm = v;
            }
          } else if (channel.isExtendedBpmChange) {
            const v = this.extendedBpmTable.get(value);
            if (v === undefined) {
              await raise(Errors.extendedBpmEntryNotExist(barNumber, value));
              await note(t("MSG_C_TREAT_BPM_AS_NOT_CHANGED_WITH_NUMBER_OBJECT", barNumber, wordToString(value)));
            } else {
              bpm = v;
            }
          } else if (channel.isStopSequence) {
            const v = this.stopSequenceTable.get(value);
            if (v === undefined) {
              await raise(Errors.stopSequenceEntryNotExist(barNumber, value));
              await note(t("MSG_C_TREAT_STOP_SEQUENCE_AS_NOTHING", barNumber, wordToString(value)));
            } else {
              stop = v;
            }
          }
        }
        if (report) this.bpm = bpm;
        wavePosition += ((rate * 60) / bpm / (bar.resolution / 4.0)) * bar.ratio;
        if (stop !== 0.0) wavePosition += ((rate * 60) / bpm) * ((stop / 192.0) * 4.0);
      }
      if (barNumber === p.trimingEndBarNumber) trimEnd = Math.trunc(wavePosition);
      if (barNumber <= lastObjectBar && barNumber % 8 === 0) {
        this.checkAbort();
        if (report) await this.callbacks.mixinProgress?.(this, lastObjectBar === 0 ? 1 : barNumber / lastObjectBar);
        await this.host.yieldNow?.();
      }
    }
    if (report) {
      for (const open of onLongNote.values()) {
        if (open.objectNumber !== 0) await this.raise(Errors.longNoteNotEnclosed(open));
      }
    }
    // A stem is as long as the full mix before trimming, so every file lines up from the same start.
    const length = report ? out.positiveLength : this.mixLayout!.length;
    out.extendTo(length);
    if (p.doTriming) {
      const start = Math.min(length, trimStart);
      const end = Math.min(length, trimEnd);
      if (start < end) out.trim(start, end);
    }
    return { wave: out, layout: { length } };
  }

  private async affectWave(): Promise<void> {
    const p = this.parameter;
    const wave = this.wave!;
    let frontTrim: [number, number] | undefined;
    if (p.removeFrontSilence) frontTrim = wave.trimFrontSilence();
    if (p.insertFrontSilence) wave.insertFrontSilenceBySecond(p.insertFrontSilenceSecond);
    let ratio = 1.0;
    switch (p.normalizeKind) {
      case NormalizeKind.Peak:
        ratio = wave.peakNormalize();
        await this.call("completeNormalize", ratio);
        break;
      case NormalizeKind.Average:
        ratio = wave.averageNormalize();
        await this.call("completeNormalize", ratio);
        break;
      case NormalizeKind.Default:
      case NormalizeKind.Over:
        ratio = wave.overNormalize(p.normalizeOverPpm * 0.000001);
        await this.call("completeNormalize", ratio);
        break;
      default:
        break;
    }
    if (p.volume !== 100) wave.changeVolume(p.volume / 100.0);
    this.affectRecord = { frontTrim, gain: ratio * (p.volume / 100.0) };
  }

  /** The same cut, silence and gain as the full mix got, so stems keep its timing and level. */
  private affectStem(wave: Wave): void {
    const p = this.parameter;
    const { frontTrim, gain } = this.affectRecord;
    if (frontTrim !== undefined) wave.trim(frontTrim[0], frontTrim[1]);
    if (p.insertFrontSilence) wave.insertFrontSilenceBySecond(p.insertFrontSilenceSecond);
    if (gain !== 1) wave.changeVolume(gain);
  }

  /** The finished wave as file bytes, in the format the parameter asks for. */
  async encode(wave: Wave = this.wave ?? new Wave()): Promise<Uint8Array> {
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
    await this.outputStems();
  }

  /**
   * Writes one file per stem when the parameter asks for stems. Each stem is mixed, adjusted, encoded
   * and written on its own, so only one extra wave is in memory at a time.
   */
  private async outputStems(): Promise<void> {
    const p = this.parameter;
    if (p.stemMode === StemMode.None || this.outputFilePath === "" || this.mixLayout === undefined) return;
    const plan = planStems({ mode: p.stemMode, bmsData: this.bmsData!, waveTable: this.waveTable, inputPath: p.inputFilePath, soundGroups: p.stemSoundGroups });
    this.stemPlan = plan;
    if (plan === undefined) return;
    const write = this.host.writeStem ?? this.host.writeOutput ?? this.host.fs.writeFile?.bind(this.host.fs);
    for (let index = 0; index < plan.names.length; index += 1) {
      const name = plan.names[index]!;
      await this.call("stemStart", name, index, plan.names.length);
      const { wave } = await this.mixPass((channel, object) => plan.stemOf(channel, object) === index);
      this.affectStem(wave);
      const decided = await this.callbacks.decideStemFilePath?.(this, name);
      this.checkAbort();
      let path = decided ?? stemFilePath(this.outputFilePath, name);
      if (decided === undefined && p.neverOverwriteOutputFile) path = await Path.nonExistingPath(path, (x) => this.host.fs.exists(x));
      if (path === "") continue;
      try {
        if (write === undefined) throw new Error("This file source cannot be written to.");
        await write(path, await this.encode(wave));
      } catch (e) {
        await this.raise(Errors.outputFileAccess(path, errorText(e)));
        continue;
      }
      this.stems.push({ name, path });
      await this.call("stemWritten", name, path);
      await this.host.yieldNow?.();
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

/**
 * Where a stem goes by default: a "<name>_stems" folder next to the output, with files named
 * "<name>_<stem>.<ext>" so they stay apart when downloaded. "song.wav" and "bgm" give
 * "song_stems/song_bgm.wav".
 */
export function stemFilePath(outputPath: string, stemName: string): string {
  const ext = Path.extension(outputPath);
  const base = ext === "" ? outputPath : Path.removeExtension(outputPath);
  const name = Path.basename(base);
  const dir = Path.dirname(outputPath);
  const folder = Path.join(dir, `${name}_stems`);
  return Path.join(folder, ext === "" ? `${name}_${stemName}` : `${name}_${stemName}.${ext}`);
}
