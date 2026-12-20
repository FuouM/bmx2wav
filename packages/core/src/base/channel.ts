// A channel row of one bar: `length` slots, each a word (0 means empty).
import { gcd } from "../format.ts";
import { BaseLibraryError, InternalError } from "./errors.ts";
import { type Word, w, wordToString } from "./word.ts";

const inRange = (n: Word, from: string, to: string): boolean => n >= w(from) && n <= w(to);

export const ChannelKind = {
  isWav: (n: Word): boolean =>
    n === w("01") ||
    inRange(n, "11", "1Z") ||
    inRange(n, "21", "2Z") ||
    inRange(n, "31", "3Z") ||
    inRange(n, "41", "4Z") ||
    inRange(n, "51", "5Z") ||
    inRange(n, "61", "6Z"),
  isShouldPlay: (n: Word): boolean =>
    n === w("01") || inRange(n, "11", "1Z") || inRange(n, "21", "2Z") || inRange(n, "51", "5Z") || inRange(n, "61", "6Z"),
  /** 04 06 07 0A A5 */
  isBmp: (n: Word): boolean => n === 4 || n === 6 || n === 7 || n === 10 || n === 365,
  isBpmChange: (n: Word): boolean => n === w("03"),
  isExtendedBpmChange: (n: Word): boolean => n === w("08"),
  isInvisibleObject: (n: Word): boolean => inRange(n, "31", "3Z") || inRange(n, "41", "4Z"),
  isLongNote: (n: Word): boolean => inRange(n, "51", "5Z") || inRange(n, "61", "6Z"),
  isStopSequence: (n: Word): boolean => n === w("09"),
  isFirstPlayerNote: (n: Word): boolean => inRange(n, "11", "1Z") || inRange(n, "51", "5Z"),
  isSecondPlayerNote: (n: Word): boolean => inRange(n, "21", "2Z") || inRange(n, "61", "6Z"),
  isPlayerNote: (n: Word): boolean => ChannelKind.isFirstPlayerNote(n) || ChannelKind.isSecondPlayerNote(n),
  isLandmine: (n: Word): boolean => inRange(n, "D1", "DZ") || inRange(n, "E1", "EZ"),
};

/** A row of words. Slot value 0 ("00") is empty. */
export class WordBuffer {
  data: Uint16Array;

  constructor(length = 1) {
    this.data = new Uint16Array(length);
  }

  get length(): number {
    return this.data.length;
  }

  at(position: number): Word {
    this.check(position);
    return this.data[position]!;
  }

  set(position: number, value: Word): void {
    this.check(position);
    this.data[position] = value;
  }

  clearAll(): void {
    this.data.fill(0);
  }

  containsAnyObject(): boolean {
    for (const v of this.data) if (v !== 0) return true;
    return false;
  }

  isEmpty(): boolean {
    return !this.containsAnyObject();
  }

  objectCount(): number {
    let n = 0;
    for (const v of this.data) if (v !== 0) n += 1;
    return n;
  }

  /** Spreads the slots out: slot i moves to i * multiplier. */
  magnifyBy(multiplier: number): void {
    if (multiplier === 0) throw new InternalError("WordBuffer.magnifyBy");
    if (multiplier === 1) return;
    const next = new Uint16Array(this.data.length * multiplier);
    for (let i = 0; i < this.data.length; i += 1) next[i * multiplier] = this.data[i]!;
    this.data = next;
  }

  /** Shrinks to the smallest length that keeps every object's position. */
  safetyShrink(): void {
    let divisor = this.data.length;
    for (let i = 0; i < this.data.length; i += 1) {
      if (this.data[i] !== 0) divisor = gcd(divisor, i);
    }
    this.shrinkBy(divisor);
  }

  shrinkBy(divisor: number): void {
    if (divisor === 0) throw new InternalError("WordBuffer.shrinkBy");
    if (divisor === 1) return;
    const next = new Uint16Array(this.data.length / divisor);
    for (let i = 0; i < next.length; i += 1) next[i] = this.data[i * divisor]!;
    this.data = next;
  }

  toString(): string {
    let s = "";
    for (const v of this.data) s += wordToString(v);
    return s;
  }

  clone(): WordBuffer {
    const copy = new WordBuffer(0);
    copy.data = this.data.slice();
    return copy;
  }

  private check(position: number): void {
    if (position < 0 || position >= this.data.length) {
      throw new BaseLibraryError("MSG_BUFFER_OUT_OF_RANGE_ACCESS", [position]);
    }
  }
}

export class Channel extends WordBuffer {
  readonly number: Word;

  constructor(number: Word, length = 1) {
    super(length);
    this.number = number;
  }

  get isWav(): boolean {
    return ChannelKind.isWav(this.number);
  }
  get isShouldPlay(): boolean {
    return ChannelKind.isShouldPlay(this.number);
  }
  get isBmp(): boolean {
    return ChannelKind.isBmp(this.number);
  }
  get isBpmChange(): boolean {
    return ChannelKind.isBpmChange(this.number);
  }
  get isExtendedBpmChange(): boolean {
    return ChannelKind.isExtendedBpmChange(this.number);
  }
  get isLongNote(): boolean {
    return ChannelKind.isLongNote(this.number);
  }
  get isStopSequence(): boolean {
    return ChannelKind.isStopSequence(this.number);
  }
  get isPlayerNote(): boolean {
    return ChannelKind.isPlayerNote(this.number);
  }

  override clone(): Channel {
    const copy = new Channel(this.number, 0);
    copy.data = this.data.slice();
    return copy;
  }
}
