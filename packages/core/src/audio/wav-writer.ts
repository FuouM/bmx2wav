import type { Wave } from "./wave.ts";
import { TICK_MAX, toIntSample } from "./wave.ts";

/** Output sample formats: 16- or 24-bit integer PCM, or 32-bit float. */
export type WavBitDepth = 16 | 24 | 32;

export const WAV_BIT_DEPTHS: readonly WavBitDepth[] = [16, 24, 32];

/** 4 GiB less the header: the most a RIFF WAVE file can hold. */
const RIFF_LIMIT = 0xffffffff - 64;

/**
 * A stereo RIFF WAVE file at the wave's sample rate. 16 and 24 bits are integer PCM, clipped and
 * rounded; 32 bits is IEEE float, written as mixed (values past full scale are kept).
 */
export function encodeWav(wave: Wave, bits: WavBitDepth = 16): Uint8Array {
  const float = bits === 32;
  const bytesPerSample = bits / 8;
  const block = bytesPerSample * 2;
  const dataBytes = wave.length * block;
  if (dataBytes > RIFF_LIMIT) throw new Error(`The output is ${Math.ceil(dataBytes / 2 ** 30)} GiB, over the 4 GiB a WAV file can hold. Use Ogg, a lower sample rate or fewer bits.`);
  const fmtSize = float ? 18 : 16;
  const factBytes = float ? 12 : 0;
  const header = 12 + 8 + fmtSize + factBytes + 8;
  const out = new Uint8Array(header + dataBytes);
  const v = new DataView(out.buffer);
  let at = 0;
  const u32 = (x: number) => {
    v.setUint32(at, x, true);
    at += 4;
  };
  const u16 = (x: number) => {
    v.setUint16(at, x, true);
    at += 2;
  };
  u32(0x46464952); // RIFF
  u32(out.length - 8);
  u32(0x45564157); // WAVE
  u32(0x20746d66); // fmt
  u32(fmtSize);
  u16(float ? 3 : 1);
  u16(2);
  u32(wave.sampleRate);
  u32(wave.sampleRate * block);
  u16(block);
  u16(bits);
  if (float) {
    u16(0); // cbSize
    u32(0x74636166); // fact
    u32(4);
    u32(wave.length);
  }
  u32(0x61746164); // data
  u32(dataBytes);
  wave.forEach((l, r) => {
    for (const s of [l, r]) {
      if (bits === 32) v.setFloat32(at, s / TICK_MAX, true);
      else if (bits === 16) v.setInt16(at, toIntSample(s, 16), true);
      else {
        const x = toIntSample(s, 24);
        out[at] = x & 0xff;
        out[at + 1] = (x >> 8) & 0xff;
        out[at + 2] = (x >> 16) & 0xff;
      }
      at += bytesPerSample;
    }
  });
  return out;
}
