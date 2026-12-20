// Ogg Vorbis through WebAssembly builds of libvorbis, loaded on first use.
import type { DecodedAudio, OggDecoder } from "./wave-maker.ts";
import type { Wave } from "./wave.ts";
import { FREQUENCY } from "./wave.ts";

export interface OggEncoder {
  /** `quality` is libvorbis' base quality, -0.1 to 1.0 (the original's OggBaseQuality). */
  encode(left: Float32Array, right: Float32Array, sampleRate: number, quality: number): Promise<Uint8Array>;
}

/** Decodes with @wasm-audio-decoders/ogg-vorbis (libvorbis). */
export const wasmOggDecoder: OggDecoder = {
  async decode(bytes: Uint8Array): Promise<DecodedAudio> {
    const { OggVorbisDecoder } = await import("@wasm-audio-decoders/ogg-vorbis");
    const decoder = new OggVorbisDecoder();
    await decoder.ready;
    try {
      const result = await decoder.decodeFile(bytes);
      if (result.channelData.length === 0 || (result.errors.length > 0 && result.samplesDecoded === 0)) {
        throw new Error("Ogg decode failed");
      }
      return { sampleRate: result.sampleRate, channelData: result.channelData };
    } finally {
      decoder.free();
    }
  },
};

/** Encodes with wasm-media-encoders (libvorbis VBR). */
export const wasmOggEncoder: OggEncoder = {
  async encode(left, right, sampleRate, quality) {
    const { createOggEncoder } = await import("wasm-media-encoders");
    const encoder = await createOggEncoder();
    // vorbis_encode_init_vbr's base quality -0.1..1.0 is the encoder's -1..10 scale divided by ten.
    encoder.configure({ channels: 2, sampleRate, vbrQuality: Math.max(-1, Math.min(10, quality * 10)) });
    const chunks: Uint8Array[] = [];
    const block = 1 << 16;
    for (let i = 0; i < left.length; i += block) {
      chunks.push(encoder.encode([left.subarray(i, i + block), right.subarray(i, i + block)]).slice());
    }
    chunks.push(encoder.finalize().slice());
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  },
};

export async function encodeOgg(wave: Wave, quality: number, encoder: OggEncoder = wasmOggEncoder): Promise<Uint8Array> {
  const [l, r] = wave.toFloat32();
  return encoder.encode(l, r, FREQUENCY, quality);
}
