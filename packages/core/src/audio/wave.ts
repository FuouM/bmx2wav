// The mixing buffer: stereo at any sample rate (44.1 kHz unless the parameter asks for another),
// samples held as floating-point numbers on the original's signed 32-bit scale (full scale is
// TICK_MAX). Index 0 is the first played sample; negative indexes hold silence or audio inserted in
// front of it. Values may go past full scale while mixing; they are clipped only when written.
import { InternalError } from "../base/errors.ts";

/** The default sample rate (the original's only one). */
export const FREQUENCY = 44100;
export const TICK_MAX = 2147483647;
export const TICK_MIN = -2147483648;


/** One growable stereo run of samples. */
class Track {
  left: Float64Array;
  right: Float64Array;
  length = 0;

  constructor(capacity = 0) {
    this.left = new Float64Array(capacity);
    this.right = new Float64Array(capacity);
  }

  /** Sets the length, zero-filling growth (std::vector::resize). */
  resize(length: number): void {
    if (length > this.left.length) {
      const capacity = Math.max(length, Math.ceil(this.left.length * 1.5), 1024);
      const l = new Float64Array(capacity);
      const r = new Float64Array(capacity);
      l.set(this.left.subarray(0, this.length));
      r.set(this.right.subarray(0, this.length));
      this.left = l;
      this.right = r;
    } else if (length < this.length) {
      this.left.fill(0, length, this.length);
      this.right.fill(0, length, this.length);
    }
    this.length = length;
  }

  push(l: number, r: number): void {
    if (this.length === this.left.length) {
      const n = this.length;
      this.resize(n + 1);
      this.length = n;
    }
    this.left[this.length] = l;
    this.right[this.length] = r;
    this.length += 1;
  }

  clone(): Track {
    const t = new Track(0);
    t.left = this.left.slice(0, this.length);
    t.right = this.right.slice(0, this.length);
    t.length = this.length;
    return t;
  }
}

export class Wave {
  /** Samples per second. */
  sampleRate = FREQUENCY;
  /** Index 0 and after. */
  private data = new Track();
  /** Index -1 at [0], -2 at [1], and so on. */
  private opposite = new Track();

  static fromSamples(left: ArrayLike<number>, right: ArrayLike<number>, sampleRate = FREQUENCY): Wave {
    const w = new Wave();
    w.sampleRate = sampleRate;
    w.data.resize(left.length);
    w.data.left.set(left);
    w.data.right.set(right);
    return w;
  }

  get length(): number {
    return this.data.length + this.opposite.length;
  }
  get positiveLength(): number {
    return this.data.length;
  }
  get negativeLength(): number {
    return this.opposite.length;
  }
  /** The first index: minus the negative length. */
  get frontPosition(): number {
    return -this.opposite.length;
  }

  left(index: number): number {
    return index < 0 ? this.opposite.left[-index - 1]! : this.data.left[index]!;
  }
  right(index: number): number {
    return index < 0 ? this.opposite.right[-index - 1]! : this.data.right[index]!;
  }
  set(index: number, l: number, r: number): void {
    const t = index < 0 ? this.opposite : this.data;
    const i = index < 0 ? -index - 1 : index;
    t.left[i] = l;
    t.right[i] = r;
  }
  hasValue(index: number): boolean {
    return index < 0 ? -index - 1 < this.opposite.length : index < this.data.length;
  }

  /** Appends a sample at the end (used by the readers). */
  push(l: number, r: number): void {
    this.data.push(l, r);
  }

  clone(): Wave {
    const w = new Wave();
    w.sampleRate = this.sampleRate;
    w.data = this.data.clone();
    w.opposite = this.opposite.clone();
    return w;
  }

  /** Calls f for every sample from the front to the end. */
  forEach(f: (l: number, r: number, index: number) => void): void {
    const o = this.opposite;
    for (let i = o.length - 1; i >= 0; i -= 1) f(o.left[i]!, o.right[i]!, -i - 1);
    const d = this.data;
    for (let i = 0; i < d.length; i += 1) f(d.left[i]!, d.right[i]!, i);
  }

  changeVolume(ratio: number): void {
    for (const t of [this.data, this.opposite]) {
      for (let i = 0; i < t.length; i += 1) {
        t.left[i] = t.left[i]! * ratio;
        t.right[i] = t.right[i]! * ratio;
      }
    }
  }

  mixinAt(start: number, other: Wave, otherStart = 0): void {
    this.synthesizeAt(start, other, otherStart, 1);
  }

  /** Subtracts `other` (from otherStart) at `start`: cuts off a sound that is still ringing. */
  deductAt(start: number, other: Wave, otherStart = 0): void {
    this.synthesizeAt(start, other, otherStart, -1);
  }

  private synthesizeAt(start: number, other: Wave, otherStart: number, sign: 1 | -1): void {
    if (otherStart >= other.positiveLength) return;
    // As in the original, the buffer grows to start + the whole other length even when otherStart > 0.
    if (start + other.positiveLength - otherStart > this.positiveLength) this.data.resize(start + other.positiveLength);
    if (start < 0 && Math.abs(start) >= this.negativeLength) this.opposite.resize(Math.abs(start));
    // Negative part of `other`, if any.
    let i = 0;
    if (otherStart < 0) {
      const skip = -otherStart - other.negativeLength;
      if (skip > 0) i = skip;
      for (; otherStart + i < 0; i += 1) this.addSample(start + i, other.left(otherStart + i), other.right(otherStart + i), sign);
    }
    // Positive part: a straight run over typed arrays.
    const from = otherStart + i;
    const count = other.positiveLength - from;
    const to = start + i;
    if (to + count > this.data.length) this.data.resize(to + count);
    if (to >= 0) {
      const dl = this.data.left;
      const dr = this.data.right;
      const ol = other.data.left;
      const or = other.data.right;
      if (sign === 1) {
        for (let k = 0; k < count; k += 1) {
          dl[to + k] = dl[to + k]! + ol[from + k]!;
          dr[to + k] = dr[to + k]! + or[from + k]!;
        }
      } else {
        for (let k = 0; k < count; k += 1) {
          dl[to + k] = dl[to + k]! - ol[from + k]!;
          dr[to + k] = dr[to + k]! - or[from + k]!;
        }
      }
    } else {
      for (let k = 0; k < count; k += 1) this.addSample(to + k, other.data.left[from + k]!, other.data.right[from + k]!, sign);
    }
  }

  private addSample(index: number, l: number, r: number, sign: 1 | -1): void {
    this.set(index, this.left(index) + sign * l, this.right(index) + sign * r);
  }

  private maxAbs(): number {
    let max = 0;
    this.forEach((l, r) => {
      const a = Math.abs(l);
      const b = Math.abs(r);
      if (a > max) max = a;
      if (b > max) max = b;
    });
    return max;
  }

  /** Scales so the loudest sample reaches full scale. Returns the ratio used. */
  peakNormalize(): number {
    const max = this.maxAbs();
    if (max === 0) return 1.0;
    const ratio = TICK_MAX / max;
    this.changeVolume(ratio);
    return ratio;
  }

  /** Scales so the mean absolute sample is a tenth of full scale. Returns the ratio used. */
  averageNormalize(): number {
    let sum = 0;
    let count = 0;
    this.forEach((l, r) => {
      sum += Math.abs(l);
      sum += Math.abs(r);
      count += 1;
    });
    if (sum === 0 || count === 0) return 1.0;
    const ratio = TICK_MAX / 10.0 / (sum / (count * 2));
    this.changeVolume(ratio);
    return ratio;
  }

  /**
   * The ratio that brings the k-th loudest sample value (k = length * 2 * overRatio, rounded up) to full
   * scale, so that only that many samples clip ("few sample disposal").
   */
  overNormalizeRatio(overRatio: number): number {
    const k = Math.ceil(this.length * 2 * overRatio);
    if (k <= 0) {
      const max = this.maxAbs();
      return max === 0 ? 1.0 : TICK_MAX / max;
    }
    // A min-heap of the k largest values seen so far (zeros to start, as the original's list).
    const heap = new Float64Array(k);
    const siftDown = (value: number) => {
      let i = 0;
      for (;;) {
        const a = 2 * i + 1;
        if (a >= k) break;
        const b = a + 1;
        const c = b < k && heap[b]! < heap[a]! ? b : a;
        if (heap[c]! >= value) break;
        heap[i] = heap[c]!;
        i = c;
      }
      heap[i] = value;
    };
    const offer = (value: number) => {
      if (value > heap[0]!) siftDown(value);
    };
    this.forEach((l, r) => {
      offer(Math.abs(l));
      offer(Math.abs(r));
    });
    const kth = heap[0]!;
    // The original divided by zero here (silent or nearly silent audio); leave the volume alone instead.
    if (kth === 0) return 1.0;
    return TICK_MAX / kth;
  }

  overNormalize(overRatio: number): number {
    const ratio = this.overNormalizeRatio(overRatio);
    this.changeVolume(ratio);
    return ratio;
  }

  /** Keeps indexes start..end (inclusive); index `start` becomes 0 when start >= 0. */
  trim(start: number, end: number): void {
    if (start > end) throw new InternalError("Wave.trim");
    const data = new Track();
    const opposite: [number, number][] = [];
    for (let i = start; i <= end; i += 1) {
      if (i < 0) {
        opposite.push(-i - 1 < this.opposite.length ? [this.left(i), this.right(i)] : [0, 0]);
      } else {
        if (i < this.data.length) data.push(this.data.left[i]!, this.data.right[i]!);
        else data.push(0, 0);
      }
    }
    const o = new Track();
    for (let j = opposite.length - 1; j >= 0; j -= 1) o.push(opposite[j]![0], opposite[j]![1]);
    this.data = data;
    this.opposite = o;
  }

  /** Drops leading silence. Returns the trim range used (to repeat it on another wave), if any. */
  trimFrontSilence(): [number, number] | undefined {
    let start = this.frontPosition;
    while (start < this.positiveLength) {
      if (this.left(start) !== 0 || this.right(start) !== 0) break;
      start += 1;
    }
    if (start < this.positiveLength - 1) {
      const range: [number, number] = [start, this.positiveLength - 1];
      this.trim(range[0], range[1]);
      return range;
    }
    return undefined;
  }

  insertFrontSilence(length: number): void {
    this.extendTo(-1 * (length + this.negativeLength));
  }

  insertFrontSilenceBySecond(second: number): void {
    this.insertFrontSilence(Math.max(0, Math.round(second * this.sampleRate)));
  }

  fadeIn(start: number, end: number, ratio = 0.0): void {
    if (start > end) throw new InternalError("Wave.fadeIn");
    let count = 0;
    for (let i = start; i <= end; i += 1) {
      const r = ratio + ((1.0 - ratio) * count) / (end - start);
      this.scaleAt(i, r);
      count += 1;
    }
  }

  fadeOut(start: number, end: number, ratio = 0.0): void {
    if (start > end) throw new InternalError("Wave.fadeOut");
    let count = 0;
    for (let i = start; i <= end; i += 1) {
      const r = 1.0 - ((1.0 - ratio) * count) / (end - start);
      this.scaleAt(i, r);
      count += 1;
    }
  }

  private scaleAt(i: number, ratio: number): void {
    if (this.hasValue(i)) this.set(i, this.left(i) * ratio, this.right(i) * ratio);
  }

  /** Grows to `size` samples after 0, or to -size samples before 0 when negative. */
  extendTo(size: number): void {
    if (size < 0 && Math.abs(size) > this.negativeLength) this.opposite.resize(Math.abs(size));
    else if (size > this.positiveLength) this.data.resize(size);
  }

  clear(): void {
    this.data = new Track();
    this.opposite = new Track();
  }

  /** 16-bit stereo samples, front to end: clipped to full scale and rounded. */
  toInt16Interleaved(): Int16Array {
    const out = new Int16Array(this.length * 2);
    let j = 0;
    this.forEach((l, r) => {
      out[j++] = toInt16(l);
      out[j++] = toInt16(r);
    });
    return out;
  }

  /** Float channels in [-1, 1] for the Ogg encoder and for playback. */
  toFloat32(): [Float32Array, Float32Array] {
    const l = new Float32Array(this.length);
    const r = new Float32Array(this.length);
    let j = 0;
    this.forEach((a, b) => {
      l[j] = a / TICK_MAX;
      r[j] = b / TICK_MAX;
      j += 1;
    });
    return [l, r];
  }
}

/** A sample as a signed integer of `bits` bits (16 or 24): clipped to full scale, then rounded. */
export function toIntSample(value: number, bits: number): number {
  const top = 2 ** (bits - 1);
  const v = Math.round((value / TICK_MAX) * (top - 1));
  return v >= top ? top - 1 : v < -top ? -top : v;
}

export function toInt16(value: number): number {
  return toIntSample(value, 16);
}
