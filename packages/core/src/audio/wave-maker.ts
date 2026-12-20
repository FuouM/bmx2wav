// Reads WAV and Ogg Vorbis files into stereo Waves at the sample rate the conversion uses (44.1 kHz
// unless the parameter asks for another), resampling with a band-limited (windowed-sinc) filter.
import { AudioFileError } from "./errors.ts";
import { FREQUENCY, TICK_MAX, Wave } from "./wave.ts";

/** Decoded PCM: per-channel float samples in [-1, 1]. */
export interface DecodedAudio {
  sampleRate: number;
  channelData: Float32Array[];
}

/** Decodes Ogg Vorbis. The default (oggCodec) uses a WebAssembly build of libvorbis. */
export interface OggDecoder {
  decode(bytes: Uint8Array): Promise<DecodedAudio>;
}

/** Samples on the mixing scale (full scale is TICK_MAX), before resampling. */
interface Frames {
  left: Float64Array;
  right: Float64Array;
  count: number;
}

const RIFF = 0x46464952;
const WAVE = 0x45564157;
const FMT = 0x20746d66;
const DATA = 0x61746164;

/** Kernel half-width, in zero crossings of the sinc. */
const TAPS = 24;

/** Blackman window over [-1, 1]. */
function blackman(x: number): number {
  return 0.42 + 0.5 * Math.cos(Math.PI * x) + 0.08 * Math.cos(2 * Math.PI * x);
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Most kernel phases kept in the table; a ratio with more is rounded to the nearest of these. */
const MAX_PHASES = 4096;

/**
 * One channel resampled from `from` Hz to `to` Hz with a windowed-sinc low-pass at the lower Nyquist
 * frequency. The kernel is tabulated per phase (the fractional position between input samples), so
 * the inner loop is a plain multiply-add.
 */
function resampleChannel(input: Float64Array, count: number, from: number, to: number): Float64Array {
  const outCount = Math.max(1, Math.round((count * to) / from));
  const out = new Float64Array(outCount);
  // Cut-off relative to the input's Nyquist: below 1 when downsampling, to avoid aliasing.
  const cutoff = Math.min(1, to / from);
  const half = TAPS / cutoff;
  const reach = Math.ceil(half);
  const width = 2 * reach;
  const g = gcd(from, to);
  const exactPhases = to / g;
  const phases = exactPhases <= MAX_PHASES ? exactPhases : MAX_PHASES;
  // table[p * width + j]: weight of input sample (base - reach + 1 + j) for fractional position p / phases.
  const table = new Float64Array(phases * width);
  for (let p = 0; p < phases; p += 1) {
    const frac = p / phases;
    for (let j = 0; j < width; j += 1) {
      const d = frac + reach - 1 - j;
      if (Math.abs(d) >= half) continue;
      const t = d * cutoff;
      const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
      table[p * width + j] = cutoff * sinc * blackman(d / half);
    }
  }
  const exact = phases === exactPhases;
  const stepNum = from / g;
  for (let n = 0; n < outCount; n += 1) {
    let base: number;
    let phase: number;
    if (exact) {
      // x = n * from / to = (n * stepNum) / exactPhases, in integers.
      const num = n * stepNum;
      base = Math.floor(num / exactPhases);
      phase = num - base * exactPhases;
    } else {
      const x = (n * from) / to;
      base = Math.floor(x);
      phase = Math.round((x - base) * phases);
      if (phase === phases) {
        base += 1;
        phase = 0;
      }
    }
    const first = base - reach + 1;
    const row = phase * width;
    let sum = 0;
    const jStart = first < 0 ? -first : 0;
    const jEnd = Math.min(width, count - first);
    for (let j = jStart; j < jEnd; j += 1) sum += input[first + j]! * table[row + j]!;
    out[n] = sum;
  }
  return out;
}

/** A stereo wave at `targetRate` from frames at `frequency`. */
export function framesToWave(frames: Frames, frequency: number, targetRate = FREQUENCY): Wave {
  const { left, right, count } = frames;
  if (count === 0 || !(frequency > 0)) {
    const empty = new Wave();
    empty.sampleRate = targetRate;
    return empty;
  }
  if (frequency === targetRate) return Wave.fromSamples(left.subarray(0, count), right.subarray(0, count), targetRate);
  const l = resampleChannel(left, count, frequency, targetRate);
  const r = left === right ? l : resampleChannel(right, count, frequency, targetRate);
  return Wave.fromSamples(l, r, targetRate);
}

function framesOf(count: number): Frames {
  return { left: new Float64Array(count), right: new Float64Array(count), count };
}

/**
 * Reads a WAV file at any sample rate and channel count (more than two: the first two are left and
 * right, as WAV orders them; one: the same on both sides). Integer PCM of 8, 16, 24 or 32 bits and
 * float PCM of 32 or 64 bits, plain or WAVE_FORMAT_EXTENSIBLE. `overlookError` (true when converting,
 * as in the original) ignores bad RIFF/WAVE tags, inconsistent block sizes and a data size that is not
 * a whole number of frames; a data chunk that is cut short is read as far as it goes.
 */
export function readWav(bytes: Uint8Array, path: string, overlookError = true, targetRate = FREQUENCY): Wave {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  const need = (n: number) => {
    if (pos + n > bytes.length) throw new AudioFileError("WavRead", path, "unexpected end of file");
  };
  const u32 = () => {
    need(4);
    const v = view.getUint32(pos, true);
    pos += 4;
    return v;
  };
  const i16 = () => {
    need(2);
    const v = view.getInt16(pos, true);
    pos += 2;
    return v;
  };
  const skipChunk = (size: number) => {
    pos += size;
    // Chunks are word-aligned; skip the pad byte when one is there.
    if (size % 2 === 1 && pos < bytes.length && bytes[pos] === 0 && /^[\x20-\x7e]{4}$/.test(String.fromCharCode(...bytes.subarray(pos + 1, pos + 5)))) pos += 1;
  };
  if (u32() !== RIFF && !overlookError) throw new AudioFileError("InvalidWav", path, "RIFF header");
  u32();
  if (u32() !== WAVE && !overlookError) throw new AudioFileError("InvalidWav", path, "WAVE header");
  for (;;) {
    const id = u32();
    if (id === FMT) break;
    skipChunk(u32());
  }
  const fmtSize = u32();
  const fmtStart = pos;
  let formatId = i16() & 0xffff;
  const channels = i16();
  const frequency = u32();
  const bytesPerSecond = u32();
  const blockSize = i16();
  const bits = i16();
  if (formatId === 0xfffe && fmtSize >= 40) {
    need(fmtStart + 26 - pos);
    formatId = view.getUint16(fmtStart + 24, true);
  }
  if (formatId !== 1 && formatId !== 3) throw new AudioFileError("InvalidWav", path, "fmt id");
  if (channels < 1) throw new AudioFileError("UnsupportedWav", path, `channel count is ${channels}`);
  const isFloat = formatId === 3;
  if (isFloat ? bits !== 32 && bits !== 64 : bits !== 8 && bits !== 16 && bits !== 24 && bits !== 32) {
    throw new AudioFileError("UnsupportedWav", path, `bit rate is ${bits}`);
  }
  if (blockSize !== (bits / 8) * channels && !overlookError) throw new AudioFileError("InvalidWav", path, "block size, bit rate, and channel count");
  if (bytesPerSecond !== frequency * blockSize && !overlookError) throw new AudioFileError("InvalidWav", path, "byte per second, frequency, and block size");
  pos = fmtStart + fmtSize;
  for (;;) {
    const id = u32();
    if (id === DATA) break;
    skipChunk(u32());
  }
  let dataSize = u32();
  const frame = (bits / 8) * channels;
  if (dataSize % frame !== 0) {
    if (!overlookError) throw new AudioFileError("InvalidWav", path, "data size can not be divided by block size");
    dataSize -= dataSize % frame;
  }
  if (pos + dataSize > bytes.length) dataSize = Math.floor((bytes.length - pos) / frame) * frame;
  const count = dataSize / frame;
  const out = framesOf(count);
  const read = (offset: number): number => {
    switch (bits) {
      case 8:
        return (bytes[offset]! - 128) * 16777216;
      case 16:
        return view.getInt16(offset, true) * 65536;
      case 24: {
        const v = bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16);
        return ((v << 8) >> 8) * 256;
      }
      case 64:
        return view.getFloat64(offset, true) * TICK_MAX;
      default:
        return isFloat ? view.getFloat32(offset, true) * TICK_MAX : view.getInt32(offset, true);
    }
  };
  const bytesPerSample = bits / 8;
  for (let i = 0; i < count; i += 1) {
    const at = pos + i * frame;
    const l = read(at);
    out.left[i] = l;
    out.right[i] = channels >= 2 ? read(at + bytesPerSample) : l;
  }
  return framesToWave(out, frequency, targetRate);
}

/** Reads an Ogg Vorbis file through `decoder`, keeping the decoder's float precision. */
export async function readOgg(bytes: Uint8Array, path: string, decoder: OggDecoder, targetRate = FREQUENCY): Promise<Wave> {
  if (!(bytes.length >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53)) {
    throw new AudioFileError("OggOpen", path, -132);
  }
  let decoded: DecodedAudio;
  try {
    decoded = await decoder.decode(bytes);
  } catch {
    throw new AudioFileError("OggRead", path);
  }
  const channels = decoded.channelData.length;
  if (channels < 1) throw new AudioFileError("OggRead", path);
  const left = decoded.channelData[0]!;
  const right = decoded.channelData[channels >= 2 ? 1 : 0]!;
  const out = framesOf(left.length);
  for (let i = 0; i < left.length; i += 1) {
    out.left[i] = left[i]! * TICK_MAX;
    out.right[i] = right[i]! * TICK_MAX;
  }
  return framesToWave(out, decoded.sampleRate, targetRate);
}

export type AudioContainer = "wav" | "ogg" | "unknown";

/** What the bytes are, by their first four bytes. */
export function sniffAudio(bytes: Uint8Array): AudioContainer {
  const tag = String.fromCharCode(...bytes.subarray(0, 4));
  if (tag === "OggS") return "ogg";
  if (tag === "RIFF") return "wav";
  return "unknown";
}

/**
 * Reads WAV or Ogg. The original chose by extension only; here the file's own signature wins, so an
 * Ogg file named .wav (common in BMS packages) still loads. Unknown contents go by the extension.
 */
export async function readAudio(bytes: Uint8Array, path: string, decoder: OggDecoder, targetRate = FREQUENCY): Promise<Wave> {
  const kind = sniffAudio(bytes);
  if (kind === "ogg" || (kind === "unknown" && path.toLowerCase().endsWith(".ogg"))) return readOgg(bytes, path, decoder, targetRate);
  return readWav(bytes, path, true, targetRate);
}
