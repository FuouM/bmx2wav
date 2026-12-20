// Reads WAV and Ogg Vorbis files into 44.1 kHz stereo Waves, resampling the way the original did.
import { AudioFileError } from "./errors.ts";
import { FREQUENCY, Wave } from "./wave.ts";

/** Decoded PCM: per-channel float samples in [-1, 1]. */
export interface DecodedAudio {
  sampleRate: number;
  channelData: Float32Array[];
}

/** Decodes Ogg Vorbis. The default (oggCodec) uses a WebAssembly build of libvorbis. */
export interface OggDecoder {
  decode(bytes: Uint8Array): Promise<DecodedAudio>;
}

/** Integer samples scaled to the signed 32-bit range, as the original's readers produced them. */
interface Frames {
  left: Float64Array;
  right: Float64Array;
  count: number;
}

const RIFF = 0x46464952;
const WAVE = 0x45564157;
const FMT = 0x20746d66;
const DATA = 0x61746164;

const SQRT2 = Math.SQRT2;

/** The original's second-order low-pass applied while resampling. */
class ButterworthFilter {
  private readonly a1: number;
  private readonly a2: number;
  private readonly b0: number;
  private l0 = 0;
  private l1 = 0;
  private l2 = 0;
  private r0 = 0;
  private r1 = 0;
  private r2 = 0;
  lastLeft = 0;
  lastRight = 0;

  constructor(cutoff: number) {
    const Q = SQRT2;
    const T = 1.0 / FREQUENCY;
    const omega = 2.0 * Math.PI * cutoff;
    const denominator = 4 * Q + 2 * T * omega + Q * T * T * omega * omega;
    this.a1 = (8 * Q - 2 * Q * T * T * omega * omega) / denominator;
    this.a2 = -(4 * Q - 2 * T * omega + Q * T * T * omega * omega) / denominator;
    this.b0 = (Q * T * T * omega * omega) / denominator;
  }

  /** Filters one sample; the result is in lastLeft / lastRight. */
  input(left: number, right: number): void {
    this.l0 = left + this.a1 * this.l1 + this.a2 * this.l2;
    this.r0 = right + this.a1 * this.r1 + this.a2 * this.r2;
    this.lastLeft = Math.trunc(this.b0 * this.l0 + this.b0 * 2.0 * this.l1 + this.b0 * this.l2) || 0;
    this.lastRight = Math.trunc(this.b0 * this.r0 + this.b0 * 2.0 * this.r1 + this.b0 * this.r2) || 0;
    this.l2 = this.l1;
    this.r2 = this.r1;
    this.l1 = this.l0;
    this.r1 = this.r0;
  }
}

/** Integer division truncating toward zero, as C++ does for int64. */
const div = (a: number, b: number): number => Math.trunc(a / b) || 0;

/** Builds a 44.1 kHz wave from frames at `frequency`, with the original's three resampling paths. */
export function framesToWave(frames: Frames, frequency: number): Wave {
  const wave = new Wave();
  const { left: L, right: R, count } = frames;
  if (count === 0) return wave;
  const filter = new ButterworthFilter(Math.trunc(frequency / 2));
  const put = (l: number, r: number) => {
    filter.input(l, r);
    wave.push(filter.lastLeft, filter.lastRight);
  };
  const median = (a: number, b: number) => div(a + b, 2);

  if (frequency === FREQUENCY) {
    for (let i = 0; i < count; i += 1) wave.push(L[i]!, R[i]!);
    return wave;
  }
  if (frequency === 22050 || frequency === 11025) {
    let p1l = L[0]!;
    let p1r = R[0]!;
    let p2l = 0;
    let p2r = 0;
    put(p1l, p1r);
    for (let i = 1; i < count; i += 1) {
      const cl = L[i]!;
      const cr = R[i]!;
      if (frequency === 22050) {
        put(median(p1l, cl), median(p1r, cr));
        put(cl, cr);
      } else {
        const tl = median(p1l, cl);
        const tr = median(p1r, cr);
        put(median(p1l, tl), median(p1r, tr));
        put(tl, tr);
        put(median(tl, cl), median(tr, cr));
        put(cl, cr);
      }
      p2l = p1l;
      p2r = p1r;
      p1l = cl;
      p1r = cr;
    }
    if (frequency === 22050) {
      put(div(p1l * 3 - p2l, 2), div(p1r * 3 - p2r, 2));
    } else {
      put(div(p1l * 5 - p2l, 4), div(p1r * 5 - p2r, 4));
      put(div(p1l * 3 - p2l, 2), div(p1r * 3 - p2r, 2));
      put(div(p1l * 7 - p2l * 3, 4), div(p1r * 7 - p2r * 3, 4));
    }
    return wave;
  }
  // Any other rate: linear interpolation between source samples.
  if (count < 2) return wave;
  const step = 1.0 / frequency;
  filter.input(L[0]!, R[0]!);
  let prev = 0;
  let next = 1;
  let prevT = step * prev;
  let nextT = step * next;
  for (let i = 1; ; i += 1) {
    const current = (1.0 / FREQUENCY) * i;
    if (prevT <= current && current <= nextT) {
      put(
        Math.trunc((L[prev]! * (nextT - current) + L[next]! * (current - prevT)) / step) || 0,
        Math.trunc((R[prev]! * (nextT - current) + R[next]! * (current - prevT)) / step) || 0,
      );
    } else {
      prev = next;
      prevT = nextT;
      next += 1;
      if (next >= count) break;
      nextT = step * next;
      i -= 1;
    }
  }
  return wave;
}

function framesOf(count: number): Frames {
  return { left: new Float64Array(count), right: new Float64Array(count), count };
}

/**
 * Reads a WAV file. `overlookError` (true when converting, as in the original) ignores bad RIFF/WAVE
 * tags, inconsistent block sizes and a data size that is not a whole number of frames.
 * Beyond the original: WAVE_FORMAT_EXTENSIBLE, 32-bit integer and 32-bit float data are read, and a
 * data chunk that is cut short is read as far as it goes instead of failing.
 */
export function readWav(bytes: Uint8Array, path: string, overlookError = true): Wave {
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
  if (channels !== 1 && channels !== 2) throw new AudioFileError("UnsupportedWav", path, `channel count is ${channels}`);
  const isFloat = formatId === 3;
  if (isFloat ? bits !== 32 : bits !== 8 && bits !== 16 && bits !== 24 && bits !== 32) {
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
      default:
        if (isFloat) {
          const f = Math.max(-1, Math.min(1, view.getFloat32(offset, true)));
          return Math.trunc(f * 2147483647) || 0;
        }
        return view.getInt32(offset, true);
    }
  };
  const bytesPerSample = bits / 8;
  for (let i = 0; i < count; i += 1) {
    const at = pos + i * frame;
    const l = read(at);
    out.left[i] = l;
    out.right[i] = channels === 2 ? read(at + bytesPerSample) : l;
  }
  return framesToWave(out, frequency);
}

/** Float to 16-bit as libvorbis' ov_read does (round half to even, clamp), scaled to the 32-bit range. */
function floatTo16(f: number): number {
  const x = f * 32768;
  let v = Math.round(x);
  if (v - x === 0.5 && v % 2 !== 0) v -= 1;
  if (v > 32767) v = 32767;
  else if (v < -32768) v = -32768;
  return v * 65536;
}

/** Reads an Ogg Vorbis file through `decoder`, as 16-bit samples like the original's ov_read. */
export async function readOgg(bytes: Uint8Array, path: string, decoder: OggDecoder): Promise<Wave> {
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
  if (channels !== 1 && channels !== 2) throw new AudioFileError("OggRead", path);
  const left = decoded.channelData[0]!;
  const right = decoded.channelData[channels === 2 ? 1 : 0]!;
  const out = framesOf(left.length);
  for (let i = 0; i < left.length; i += 1) {
    out.left[i] = floatTo16(left[i]!);
    out.right[i] = floatTo16(right[i]!);
  }
  return framesToWave(out, decoded.sampleRate);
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
export async function readAudio(bytes: Uint8Array, path: string, decoder: OggDecoder): Promise<Wave> {
  const kind = sniffAudio(bytes);
  if (kind === "ogg" || (kind === "unknown" && path.toLowerCase().endsWith(".ogg"))) return readOgg(bytes, path, decoder);
  return readWav(bytes, path, true);
}
