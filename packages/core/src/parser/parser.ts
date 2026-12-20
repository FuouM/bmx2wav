// The BMS parser: reads lines, builds the #RANDOM / #IF block tree, then evaluates it into BmsData.
import { BAR_RESOLUTION_MAX, ErrorLevel } from "../constants.ts";
import { lcm, parseDouble, parseInteger } from "../format.ts";
import { strip, splitLines, decodeText } from "../text.ts";
import { BmsData } from "../base/bms-data.ts";
import { ChannelKind, WordBuffer } from "../base/channel.ts";
import { canConstructAsWord, type Word, w, word, wordToString } from "../base/word.ts";
import { BmsDescriptionError, type BmsDescriptionKind } from "./errors.ts";
import type { RawLine } from "./raw-line.ts";

type MaybePromise<T> = T | Promise<T>;

// -- Statements --------------------------------------------------------

export abstract class Statement {
  readonly rawLine: RawLine;
  constructor(rawLine: RawLine) {
    this.rawLine = rawLine;
  }
  abstract evaluate(parser: Parser): Promise<void>;
}

export abstract class RandomStatement extends Statement {
  abstract generate(random: (max: number) => number): number;
  async evaluate(parser: Parser): Promise<void> {
    parser.frame.randomValueStack.push(this.generate(parser.random));
  }
}

/** #RANDOM n */
export class GenerateRandom extends RandomStatement {
  readonly max: number;
  constructor(rawLine: RawLine, max: number) {
    super(rawLine);
    this.max = max;
  }
  generate(random: (max: number) => number): number {
    return random(this.max);
  }
}

/** #SETRANDOM n */
export class SetRandom extends RandomStatement {
  readonly value: number;
  constructor(rawLine: RawLine, value: number) {
    super(rawLine);
    this.value = value;
  }
  generate(): number {
    return this.value;
  }
}

/** #ENDRANDOM */
export class EndRandom extends Statement {
  async evaluate(parser: Parser): Promise<void> {
    if (parser.frame.randomValueStack.length <= 1) {
      await parser.error("NoBeginningEndRandom", this.rawLine);
      return;
    }
    parser.frame.randomValueStack.pop();
  }
}

export class Block extends Statement {
  readonly parent: Block | undefined;
  endLine: RawLine | undefined;
  readonly statements: Statement[] = [];
  constructor(rawLine: RawLine, parent: Block | undefined) {
    super(rawLine);
    this.parent = parent;
  }
  async evaluate(parser: Parser): Promise<void> {
    for (const s of this.statements) await s.evaluate(parser);
  }
}

export class RootBlock extends Block {
  constructor() {
    super({ number: 0, original: "", type: "Undefined", key: "", value: "" }, undefined);
  }
}

/** How an #IF block is evaluated: by the random value, or forced on or off (the random statement dialog). */
export type IfEvaluation = "Default" | "MustApply" | "MustIgnore";

/** #IF n ... #ENDIF */
export class IfBlock extends Block {
  readonly prerequisite: number;
  evaluation: IfEvaluation = "Default";
  constructor(rawLine: RawLine, parent: Block, prerequisite: number) {
    super(rawLine, parent);
    this.prerequisite = prerequisite;
  }
  override async evaluate(parser: Parser): Promise<void> {
    parser.frame.bmsData.hasRandomStatement = true;
    switch (this.evaluation) {
      case "MustApply":
        await super.evaluate(parser);
        break;
      case "MustIgnore":
        break;
      default: {
        const stack = parser.frame.randomValueStack;
        if (stack[stack.length - 1] === this.prerequisite) await super.evaluate(parser);
      }
    }
  }
}

export class Header extends Statement {
  readonly key: string;
  readonly value: string;
  constructor(rawLine: RawLine, key: string, value: string) {
    super(rawLine);
    this.key = key;
    this.value = value;
  }
  async evaluate(parser: Parser): Promise<void> {
    const f = parser.frame;
    const data = f.bmsData;
    const upper = this.key.toUpperCase();
    if (data.headers.has(upper)) {
      await parser.error("HeaderCollision", this.rawLine, [this.rawLine.key]);
      return;
    }
    data.headers.set(upper, this.value);
    if (upper === "BPM") {
      const v = parseDouble(this.value);
      if (v === undefined || v === 0) await parser.error("InvalidBpm", this.rawLine);
    }
    if (upper === "LNOBJ") {
      const ok = this.value.length === 2 && canConstructAsWord(this.value) && word(this.value) !== 0;
      if (!ok) await parser.error("InvalidLnobj", this.rawLine);
      f.lnobjWord = canConstructAsWord(this.value) ? word(this.value) : 0;
    }
    const position = (): Word => word(this.key, this.key.length - 2);
    if (data.wavArray.canApply(this.key)) {
      data.wavArray.register(position(), this.value);
      f.wavUsed.set(position(), { header: this, used: false });
    }
    if (data.bmpArray.canApply(this.key)) {
      data.bmpArray.register(position(), this.value);
      f.bmpUsed.set(position(), { header: this, used: false });
    }
    if (data.extendedBpmArray.canApply(this.key)) {
      data.extendedBpmArray.register(position(), this.value);
      f.extendedBpmUsed.set(position(), { header: this, used: false });
      const v = parseDouble(this.value);
      if (v === undefined || v === 0) await parser.error("InvalidExtendedBpm", this.rawLine);
    }
    if (data.stopSequenceArray.canApply(this.key)) {
      data.stopSequenceArray.register(position(), this.value);
      f.stopSequenceUsed.set(position(), { header: this, used: false });
      if (parseInteger(this.value) === undefined) await parser.error("InvalidStopSequence", this.rawLine);
    }
  }
}

/** #xxxCC:objects */
export class ChannelStatement extends Statement {
  readonly barNumber: number;
  readonly channelNumber: Word;
  readonly objects = new WordBuffer(0);
  constructor(rawLine: RawLine, barNumber: number, channelNumber: Word) {
    super(rawLine);
    this.barNumber = barNumber;
    this.channelNumber = channelNumber;
  }
  async evaluate(parser: Parser): Promise<void> {
    // Channels are placed after every header has been read, so LNOBJ and #WAV definitions are known.
    parser.frame.lazyEvaluation.push(() => this.place(parser));
  }

  private async place(parser: Parser): Promise<void> {
    const f = parser.frame;
    const data = f.bmsData;
    const bar = data.bars[this.barNumber]!;
    const newResolution = lcm(bar.resolution, this.objects.length);
    const limit = parser.options.barResolutionMax === 0 ? BAR_RESOLUTION_MAX : parser.options.barResolutionMax;
    if (newResolution > limit) {
      await parser.error("ResolutionExceededLimit", this.rawLine, [newResolution], { requiredResolution: newResolution });
      throw new ParserAbort();
    }
    bar.multiplyResolution(newResolution / bar.resolution);
    await parser.callbacks.resolutionExtended?.(this, newResolution);
    parser.checkAbort();
    this.objects.magnifyBy(newResolution / this.objects.length);
    const channel = this.channelNumber === w("01") ? bar.makeNewBgmChannel() : bar.channel(this.channelNumber);
    const objects = this.objects.data;
    for (let i = 0; i < newResolution; i += 1) {
      const value = objects[i]!;
      if (value === 0) continue;
      const old = channel.data[i]!;
      if (old !== 0) await parser.error("ObjectCollision", this.rawLine, [], { oldWord: old, newWord: value });
      channel.data[i] = value;
      if (channel.isWav) {
        if (channel.isPlayerNote && value === f.lnobjWord) {
          // An LNOBJ end marker is not a sound.
        } else if (!data.wavArray.exists(value)) {
          await parser.error("UndefinedObjectUsed", this.rawLine, [wordToString(value)], { usedObject: value });
        } else {
          markUsed(f.wavUsed, value);
        }
      }
      if (channel.isBmp) {
        if (!data.bmpArray.exists(value)) await parser.error("UndefinedObjectUsed", this.rawLine, [wordToString(value)], { usedObject: value });
        else markUsed(f.bmpUsed, value);
      }
      if (channel.isExtendedBpmChange) {
        if (!data.extendedBpmArray.exists(value)) await parser.error("UndefinedObjectUsed", this.rawLine, [wordToString(value)], { usedObject: value });
        else markUsed(f.extendedBpmUsed, value);
      }
      if (channel.isStopSequence) {
        if (!data.stopSequenceArray.exists(value)) await parser.error("UndefinedObjectUsed", this.rawLine, [wordToString(value)], { usedObject: value });
        else markUsed(f.stopSequenceUsed, value);
      }
    }
  }
}

function markUsed(table: Map<Word, UsedEntry>, value: Word): void {
  const entry = table.get(value);
  if (entry !== undefined) entry.used = true;
}

/** #xxx02:ratio */
export class BarLengthChange extends Statement {
  readonly barNumber: number;
  readonly ratio: number;
  constructor(rawLine: RawLine, barNumber: number, ratio: number) {
    super(rawLine);
    this.barNumber = barNumber;
    this.ratio = ratio;
  }
  async evaluate(parser: Parser): Promise<void> {
    const f = parser.frame;
    if (f.barLengthChanged[this.barNumber]) await parser.error("BarLengthChangeCollision", this.rawLine);
    f.bmsData.bars[this.barNumber]!.ratio = this.ratio;
    f.barLengthChanged[this.barNumber] = true;
  }
}

// -- Parser ------------------------------------------------------------

class ParserAbort {}

interface UsedEntry {
  header: Header;
  used: boolean;
}

export interface ParserOptions {
  /** Read as UTF-8 even without a BOM (otherwise Shift_JIS). */
  readAsUtf8: boolean;
  /** An #IF while inside an #IF closes the open one first (the original's default). */
  notNestingIfStatement: boolean;
  /** Errors this serious or worse stop parsing. */
  mustAbortErrorLevel: ErrorLevel;
  /** Resolution limit per bar; 0 means the built-in maximum (1048576). */
  barResolutionMax: number;
}

export interface ParserCallbacks {
  /** Every error, before its own handling. May throw to stop everything. */
  error?: (error: BmsDescriptionError, parser: Parser) => MaybePromise<void>;
  /** A header line was found; return true to skip it. */
  headerDetected?: (key: string, parser: Parser) => boolean;
  /** A channel line was found; return true to skip it. */
  channelNumberDetected?: (channel: Word, parser: Parser) => boolean;
  /** The #RANDOM / #IF tree is built; the place to let a user pick blocks. */
  randomAnalysisComplete?: (parser: Parser) => MaybePromise<void>;
  resolutionExtended?: (channel: ChannelStatement, newResolution: number) => MaybePromise<void>;
  aborted?: (parser: Parser) => void;
}

export class Frame {
  readonly bmsData = new BmsData();
  readonly rawData: RawLine[] = [];
  readonly root = new RootBlock();
  readonly randomValueStack: number[] = [0];
  readonly barLengthChanged: boolean[] = [];
  readonly lazyEvaluation: (() => Promise<void>)[] = [];
  readonly errors: BmsDescriptionError[] = [];
  needToAbort = false;
  readonly wavUsed = new Map<Word, UsedEntry>();
  readonly bmpUsed = new Map<Word, UsedEntry>();
  readonly extendedBpmUsed = new Map<Word, UsedEntry>();
  readonly stopSequenceUsed = new Map<Word, UsedEntry>();
  lnobjWord: Word = 0;
}

export const DEFAULT_PARSER_OPTIONS: ParserOptions = {
  readAsUtf8: false,
  notNestingIfStatement: true,
  mustAbortErrorLevel: ErrorLevel.ImmediatelyAbort,
  barResolutionMax: BAR_RESOLUTION_MAX,
};

/** A uniform random integer from 1 to max, like std::uniform_int_distribution(1, max). */
export function defaultRandom(max: number): number {
  if (max < 1) return 1;
  return 1 + Math.floor(Math.random() * max);
}

export class Parser {
  options: ParserOptions;
  callbacks: ParserCallbacks;
  random: (max: number) => number = defaultRandom;
  frame = new Frame();

  constructor(options: Partial<ParserOptions> = {}, callbacks: ParserCallbacks = {}) {
    this.options = { ...DEFAULT_PARSER_OPTIONS, ...options };
    this.callbacks = callbacks;
  }

  /** Parses BMS file bytes. Errors go to the callbacks; the data is returned even when parsing stopped early. */
  async parse(bytes: Uint8Array, path = ""): Promise<BmsData> {
    return this.parseText(decodeText(bytes, this.options.readAsUtf8), path);
  }

  async parseText(text: string, path = ""): Promise<BmsData> {
    this.frame = new Frame();
    this.frame.bmsData.path = path;
    try {
      await this.readLines(text);
      await this.randomSyntacticAnalysis();
      await this.callbacks.randomAnalysisComplete?.(this);
      this.checkAbort();
      await this.evaluateStatements();
    } catch (e) {
      if (!(e instanceof ParserAbort)) throw e;
      this.callbacks.aborted?.(this);
    }
    this.finalize();
    return this.frame.bmsData;
  }

  /** Records an error, tells the callbacks, and stops parsing when it is serious enough. */
  async error(kind: BmsDescriptionKind, line: RawLine, args: unknown[] = [], details: Record<string, unknown> = {}): Promise<void> {
    await this.raise(new BmsDescriptionError(kind, line, args, details));
  }

  async raise(error: BmsDescriptionError): Promise<void> {
    this.frame.errors.push(error);
    await this.callbacks.error?.(error, this);
    if (error.errorLevel <= this.options.mustAbortErrorLevel) this.frame.needToAbort = true;
    if (this.frame.needToAbort) throw new ParserAbort();
  }

  /** Asks parsing to stop at the next check. */
  requestAbort(): void {
    this.frame.needToAbort = true;
  }

  checkAbort(): void {
    if (this.frame.needToAbort) throw new ParserAbort();
  }

  private async readLines(text: string): Promise<void> {
    const lines = splitLines(text);
    for (let i = 0; i < lines.length; i += 1) {
      const original = lines[i]!;
      const number = i + 1;
      const s = strip(original);
      let type: RawLine["type"] = "Undefined";
      let key = "";
      let value = "";
      if (s[0] === "#") {
        const c = s[1];
        if (c !== undefined && isDigit(c)) {
          if (isDigit(s[2]) && isDigit(s[3]) && isAlnum(s[4]) && isAlnum(s[5]) && s[6] === ":") {
            type = "Channel";
            key = s.slice(1, 6);
            value = s.slice(7);
          } else {
            await this.error("InvalidChannelOrHeaderSyntax", { number, original, type: "Undefined", key: "", value: "" });
          }
        } else if (c !== undefined && c !== " " && c !== "\t") {
          let end = 1;
          while (end < s.length && s[end] !== " " && s[end] !== "\t") end += 1;
          key = s.slice(1, end);
          while (end < s.length && (s[end] === " " || s[end] === "\t")) end += 1;
          value = s.slice(end);
          type = "Header";
        }
      }
      this.frame.rawData.push({ number, original, type, key, value });
    }
  }

  private async randomSyntacticAnalysis(): Promise<void> {
    const f = this.frame;
    let current: Block = f.root;
    for (const line of f.rawData) {
      switch (line.type) {
        case "Header": {
          const key = line.key.toUpperCase();
          if (key === "RANDOM" || key === "SETRANDOM") {
            line.type = "FlowControl";
            let v = parseInteger(line.value);
            if (v === undefined) {
              await this.error("InvalidRandomStatementValue", line, [line.key]);
              v = key === "RANDOM" ? 1 : 0;
            }
            current.statements.push(key === "RANDOM" ? new GenerateRandom(line, v) : new SetRandom(line, v));
          } else if (key === "ENDRANDOM") {
            line.type = "FlowControl";
            current.statements.push(new EndRandom(line));
          } else if (key === "IF") {
            line.type = "FlowControl";
            if (this.options.notNestingIfStatement && current.parent !== undefined) {
              current.endLine = line;
              current = current.parent;
            }
            let prerequisite = parseInteger(line.value);
            if (prerequisite === undefined) {
              await this.error("InvalidRandomStatementValue", line, [line.key]);
              prerequisite = 1;
            }
            const block: IfBlock = new IfBlock(line, current, prerequisite);
            current.statements.push(block);
            current = block;
          } else if (key === "ENDIF") {
            line.type = "FlowControl";
            if (current.parent === undefined) {
              await this.error("CorrespondingIfIsNothing", line);
            } else {
              current.endLine = line;
              current = current.parent;
            }
          } else {
            if (this.callbacks.headerDetected?.(line.key, this) === true) continue;
            current.statements.push(new Header(line, line.key, line.value));
          }
          break;
        }
        case "Channel": {
          const barNumber = Number(line.key.slice(0, 3));
          const channelNumber = word(line.key, 3);
          if (this.callbacks.channelNumberDetected?.(channelNumber, this) === true) continue;
          if (channelNumber === w("02")) {
            const ratio = parseDouble(line.value);
            // The original tested `!parsed && ratio <= 0.0`; an unreadable or non-positive ratio is an error.
            if (ratio === undefined || ratio <= 0) await this.error("InvalidBarLengthChangeValue", line);
            else current.statements.push(new BarLengthChange(line, barNumber, ratio));
          } else {
            const statement = new ChannelStatement(line, barNumber, channelNumber);
            const parsed = parseObjects(line.value);
            if (parsed !== undefined) {
              statement.objects.data = parsed;
              current.statements.push(statement);
            } else {
              await this.error("InvalidObjectExpression", line);
            }
          }
          break;
        }
        default:
          line.type = "Other";
      }
    }
    while (current !== f.root) {
      await this.error("CorrespondingEndIfIsNothing", current.rawLine);
      current.endLine = f.rawData[f.rawData.length - 1];
      current = current.parent!;
    }
  }

  private async evaluateStatements(): Promise<void> {
    const f = this.frame;
    await f.root.evaluate(this);
    for (const job of f.lazyEvaluation) await job();
    for (const table of [f.wavUsed, f.bmpUsed, f.extendedBpmUsed, f.stopSequenceUsed]) {
      for (const [position, entry] of table) {
        if (!entry.used && position !== 0) await this.error("DefinedObjectNotUsed", entry.header.rawLine, [entry.header.rawLine.key]);
      }
    }
  }

  private finalize(): void {
    const data = this.frame.bmsData;
    for (const e of this.frame.errors) {
      if (e.errorLevel < data.mostSeriousErrorLevel) data.mostSeriousErrorLevel = e.errorLevel;
    }
  }
}

function isDigit(c: string | undefined): boolean {
  return c !== undefined && c >= "0" && c <= "9";
}

function isAlnum(c: string | undefined): boolean {
  return c !== undefined && /^[0-9A-Za-z]$/.test(c);
}

function parseObjects(value: string): Uint16Array | undefined {
  if (value.length === 0) return undefined;
  const out = new Uint16Array(Math.ceil(value.length / 2));
  for (let i = 0, j = 0; i < value.length; i += 2, j += 1) {
    if (!canConstructAsWord(value, i)) return undefined;
    out[j] = word(value, i);
  }
  return out;
}

export { ChannelKind };
