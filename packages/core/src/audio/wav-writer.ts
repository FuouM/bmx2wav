import type { Wave } from "./wave.ts";
import { FREQUENCY } from "./wave.ts";

/** A 16-bit stereo 44.1 kHz RIFF WAVE file, byte for byte as the original wrote it. */
export function encodeWav(wave: Wave): Uint8Array {
  const samples = wave.toInt16Interleaved();
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x46464952, true);
  v.setUint32(4, dataBytes + 36, true);
  v.setUint32(8, 0x45564157, true);
  v.setUint32(12, 0x20746d66, true);
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, FREQUENCY, true);
  v.setUint32(28, FREQUENCY * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  v.setUint32(36, 0x61746164, true);
  v.setUint32(40, dataBytes, true);
  new Int16Array(out.buffer, 44, samples.length).set(samples);
  if (!littleEndian()) {
    for (let i = 44; i < out.length; i += 2) {
      const a = out[i]!;
      out[i] = out[i + 1]!;
      out[i + 1] = a;
    }
  }
  return out;
}

function littleEndian(): boolean {
  return new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
}
