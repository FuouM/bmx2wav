import { MemoryFileSystem, defaultParameter, Converter, type ConvertParameter, NormalizeKind, chainCallbacks, defaultScriptCallbacks, scriptToConverterCallbacks } from "../src/index.ts";

/** A 16-bit PCM WAV file. `samples` are per channel ([l, r] for stereo, [m] for mono). */
export function wav(samples: number[][], rate = 44100, bits = 16): Uint8Array {
  const channels = samples.length;
  const frames = samples[0]!.length;
  const block = (bits / 8) * channels;
  const out = new Uint8Array(44 + frames * block);
  const v = new DataView(out.buffer);
  const str = (at: number, s: string) => [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + frames * block, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * block, true);
  v.setUint16(32, block, true);
  v.setUint16(34, bits, true);
  str(36, "data");
  v.setUint32(40, frames * block, true);
  for (let i = 0; i < frames; i += 1) {
    for (let c = 0; c < channels; c += 1) {
      const at = 44 + i * block + c * (bits / 8);
      const s = samples[c]![i]!;
      if (bits === 16) v.setInt16(at, s, true);
      else if (bits === 8) out[at] = s + 128;
      else if (bits === 24) {
        out[at] = s & 0xff;
        out[at + 1] = (s >> 8) & 0xff;
        out[at + 2] = (s >> 16) & 0xff;
      }
    }
  }
  return out;
}

/** Reads a 16-bit stereo WAV the converter wrote: [left, right]. */
export function readOutput(bytes: Uint8Array): [number[], number[]] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = v.getUint32(40, true) / 4;
  const l: number[] = [];
  const r: number[] = [];
  for (let i = 0; i < n; i += 1) {
    l.push(v.getInt16(44 + i * 4, true));
    r.push(v.getInt16(46 + i * 4, true));
  }
  return [l, r];
}

/** A plain parameter for tests: no normalize, no silence handling, output next to the BMS. */
export function plainParameter(input: string, extra: Partial<ConvertParameter> = {}): ConvertParameter {
  return {
    ...defaultParameter(),
    inputFilePath: input,
    removeFrontSilence: false,
    insertFrontSilence: false,
    normalizeKind: NormalizeKind.None,
    neverOverwriteOutputFile: false,
    ...extra,
  };
}

/** Converts with the default callbacks; returns the converter, the log and the output samples. */
export async function convert(fs: MemoryFileSystem, parameter: ConvertParameter) {
  const lines: string[] = [];
  let pending = "";
  const out = {
    puts: (s: string) => {
      lines.push(pending + s);
      pending = "";
    },
    print: (s: string) => {
      pending += s;
    },
  };
  const host = { fs };
  const converter = new Converter(parameter, host, chainCallbacks(scriptToConverterCallbacks(defaultScriptCallbacks(out, host))));
  const ok = await converter.convert();
  const data = converter.outputFilePath === "" ? undefined : fs.get(converter.outputFilePath);
  return { converter, ok, log: lines, samples: data === undefined || data[0] !== 0x52 ? undefined : readOutput(data) };
}

/** Indexes of non-zero samples. */
export function nonZero(samples: number[]): number[] {
  const out: number[] = [];
  samples.forEach((s, i) => {
    if (s !== 0) out.push(i);
  });
  return out;
}
