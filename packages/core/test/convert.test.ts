import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryFileSystem, NormalizeKind, ErrorLevel, Wave, readWav, encodeWav, TICK_MAX, framesToWave } from "../src/index.ts";
import { wav, plainParameter, convert, nonZero, readOutput } from "./helpers.ts";

const BAR = 88200; // one 4/4 bar at 120 BPM

function impulse(value = 1000, length = 4) {
  return wav([new Array(length).fill(value)]);
}

test("objects land at their bar positions", async () => {
  const fs = new MemoryFileSystem()
    .set("song/a.bms", "#BPM 120\n#WAV01 hit.wav\n#00111:01\n#00211:0001\n")
    .set("song/hit.wav", impulse());
  const { ok, samples, converter } = await convert(fs, plainParameter("song/a.bms"));
  assert.ok(ok);
  assert.equal(converter.outputFilePath, "song/a.wav");
  const [l, r] = samples!;
  assert.deepEqual(nonZero(l), [BAR, BAR + 1, BAR + 2, BAR + 3, 2 * BAR + BAR / 2, 2 * BAR + BAR / 2 + 1, 2 * BAR + BAR / 2 + 2, 2 * BAR + BAR / 2 + 3]);
  assert.equal(l[BAR], 1000);
  assert.equal(r[BAR], 1000);
  assert.equal(l.length, 2 * BAR + BAR / 2 + 4);
});

test("front silence is removed and inserted", async () => {
  const fs = new MemoryFileSystem().set("a.bms", "#BPM 120\n#WAV01 hit.wav\n#00111:01\n").set("hit.wav", impulse());
  const { samples } = await convert(fs, plainParameter("a.bms", { removeFrontSilence: true, insertFrontSilence: true, insertFrontSilenceSecond: 0.5 }));
  assert.deepEqual(nonZero(samples![0]), [22050, 22051, 22052, 22053]);
});

test("BPM changes, extended BPM and STOP move later objects", async () => {
  const fs = new MemoryFileSystem()
    .set(
      "a.bms",
      [
        "#BPM 120",
        "#WAV01 hit.wav",
        "#BPM01 60",
        "#STOP01 96",
        "#00003:F0", // BPM 240 for bar 0: 1 s
        "#00108:01", // bar 1 at 60 BPM: 4 s, with a 2-beat stop (2 s) at its start
        "#00109:01",
        "#00211:01",
      ].join("\n"),
    )
    .set("hit.wav", impulse());
  const { samples } = await convert(fs, plainParameter("a.bms"));
  // Bar 0 has its BPM change at slot 0, so it runs at 240 BPM: 1 s. Bar 1: 2 s stop + 4 s.
  assert.equal(nonZero(samples![0])[0], 44100 * 7);
});

test("the same sound again cuts the earlier one off", async () => {
  const fs = new MemoryFileSystem().set("a.bms", "#BPM 120\n#WAV01 long.wav\n#00111:0101\n").set("long.wav", impulse(1000, BAR));
  const cut = await convert(fs, plainParameter("a.bms"));
  const overlap = await convert(fs, plainParameter("a.bms", { cancelAtResounding: false }));
  const half = BAR + BAR / 2;
  assert.equal(cut.samples![0][half + 10], 1000);
  assert.equal(overlap.samples![0][half + 10], 2000);
  // As in the original, the cut sound still makes the buffer as long as a full second copy would.
  assert.equal(cut.samples![0].length, half + BAR);
});

test("long notes and LNOBJ", async () => {
  const fs = new MemoryFileSystem()
    .set("a.bms", "#BPM 120\n#WAV01 hit.wav\n#WAV02 hit.wav\n#LNOBJ 02\n#00151:0101\n#00211:0102\n")
    .set("hit.wav", impulse());
  const { samples, converter } = await convert(fs, plainParameter("a.bms"));
  // LN start sounds, LN end does not; the LNOBJ object does not sound.
  assert.deepEqual(nonZero(samples![0]).filter((_, i) => i % 4 === 0), [BAR, 2 * BAR]);
  // As in the original, a #WAV used only as LNOBJ counts as defined but not used.
  assert.deepEqual(
    converter.errors.filter((e) => e.errorLevel <= ErrorLevel.Tiny).map((e) => e.message),
    ["Specified object WAV02 was not used."],
  );
});

test("missing files are noted and skipped", async () => {
  const fs = new MemoryFileSystem().set("a.bms", "#WAV01 gone.wav\n#WAV02 hit\n#00111:0102\n").set("HIT.OGG.wav", impulse()).set("hit.wav", impulse());
  const { ok, converter, log } = await convert(fs, plainParameter("a.bms"));
  assert.ok(ok);
  assert.ok(converter.errors.some((e) => e.kind === "EntriedAudioFileNotFound"));
  assert.ok(log.some((l) => l.startsWith("WAV02 read : hit.wav  start ... end")));
  assert.ok(log.some((l) => l.includes("Because BPM was not specified")));
});

test("the extension is tried as .wav then .ogg", async () => {
  const fs = new MemoryFileSystem().set("a.bms", "#WAV01 hit.ogg\n#00111:01\n").set("hit.wav", impulse());
  const { converter } = await convert(fs, plainParameter("a.bms"));
  assert.equal(converter.waveTable.get(1)!.positiveLength, 4);
});

test("normalize kinds", async () => {
  const fs = new MemoryFileSystem().set("a.bms", "#BPM 120\n#WAV01 hit.wav\n#00111:01\n").set("hit.wav", wav([[100, 200, -400, 50]]));
  const peak = await convert(fs, plainParameter("a.bms", { normalizeKind: NormalizeKind.Peak, removeFrontSilence: true }));
  // Full scale is symmetric now (the original's ">> 16" reached -32768).
  assert.equal(peak.samples![0][2], -32767);
  // 100 ppm of 8 values rounds up to the single loudest one: the same as peak here.
  const over = await convert(fs, plainParameter("a.bms", { normalizeKind: NormalizeKind.Default, removeFrontSilence: true }));
  assert.deepEqual(over.samples![0], peak.samples![0]);
  const volume = await convert(fs, plainParameter("a.bms", { volume: 50, removeFrontSilence: true }));
  assert.deepEqual(volume.samples![0], [50, 100, -200, 25]);
});

test("over normalize picks the k-th loudest value", () => {
  const w = Wave.fromSamples([1, 2, 3, 4], [5, 6, 7, 8]);
  // k = ceil(4 * 2 * 0.25) = 2: the second loudest of all 8 values is 7.
  assert.equal(w.overNormalizeRatio(0.25), TICK_MAX / 7);
  assert.equal(new Wave().overNormalizeRatio(0.0001), 1);
});

test("trimming by bar", async () => {
  const fs = new MemoryFileSystem().set("a.bms", "#BPM 120\n#WAV01 hit.wav\n#00111:01\n#00311:01\n").set("hit.wav", impulse());
  const { samples } = await convert(fs, plainParameter("a.bms", { doTriming: true, trimingStartBarNumber: 1, trimingEndBarNumber: 1 }));
  assert.equal(samples![0].length, BAR + 1);
  assert.deepEqual(nonZero(samples![0]), [0, 1, 2, 3]);
});

test("convert range: start and end bar", async () => {
  const fs = new MemoryFileSystem().set("a.bms", "#BPM 120\n#WAV01 hit.wav\n#00111:01\n#00311:01\n").set("hit.wav", impulse());
  const { samples } = await convert(fs, plainParameter("a.bms", { convertStartBarNumber: 2, convertEndBarNumber: 3 }));
  assert.deepEqual(nonZero(samples![0]).slice(0, 1), [BAR]);
  const short = await convert(fs, plainParameter("a.bms", { convertEndBarNumber: 2 }));
  assert.equal(nonZero(short.samples![0]).length, 4);
});

test("a fatal error aborts after its stage (delay abort)", async () => {
  const fs = new MemoryFileSystem().set("a.bms", "#WAV01 a.wav\n#00111:01\n").set("a.wav", impulse());
  // Output path equal to a #WAV input is Fatal.
  const { ok, converter, log } = await convert(fs, plainParameter("a.bms", { outputFileTemplate: "a.wav" }));
  assert.equal(ok, false);
  assert.equal(converter.result, "Aborted");
  assert.ok(log.includes("Conversion aborted."));
});

test("the output file template and never-overwrite", async () => {
  const fs = new MemoryFileSystem().set("x/a.bms", "#TITLE T:1\n#WAV01 h.wav\n#00111:01\n").set("x/h.wav", impulse()).set("x/T1.wav", new Uint8Array(1));
  const { converter } = await convert(fs, plainParameter("x/a.bms", { outputFileTemplate: '%dirname%{%input%}%/%header%("TITLE").wav', neverOverwriteOutputFile: true }));
  assert.equal(converter.outputFilePath, "x/T1(2).wav");
});

test("WAV reading: 8, 24 bit, stereo and the writer's exact header", () => {
  const eight = readWav(wav([[-128, 127]], 44100, 8), "8.wav");
  assert.equal(eight.left(0), -128 * 16777216);
  const twentyFour = readWav(wav([[-8388608, 8388607]], 44100, 24), "24.wav");
  assert.equal(twentyFour.left(0), -2147483648);
  const stereo = readWav(wav([[1, 2], [3, 4]]), "s.wav");
  assert.equal(stereo.right(1), 4 * 65536);
  const bytes = encodeWav(stereo);
  assert.equal(bytes.length, 44 + 8);
  assert.deepEqual(readOutput(bytes), [[1, 2], [3, 4]]);
});

test("resampling: any rate to any rate, band-limited", () => {
  const n = 4800;
  const sine = (rate: number, hz: number, count: number) => Array.from({ length: count }, (_, i) => Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 16000));
  for (const rate of [8000, 11025, 22050, 32000, 48000, 96000]) {
    assert.equal(readWav(wav([sine(rate, 440, n)], rate), "a").positiveLength, Math.round((n * 44100) / rate), `length at ${rate}`);
  }
  // A 1 kHz tone keeps its level from 48 kHz to 44.1 kHz (away from the edges).
  const at44 = readWav(wav([sine(48000, 1000, n)], 48000), "a");
  let peak = 0;
  for (let i = 500; i < at44.positiveLength - 500; i += 1) peak = Math.max(peak, Math.abs(at44.left(i)));
  assert.ok(Math.abs(peak / (16000 * 65536) - 1) < 0.01, `peak ratio ${peak / (16000 * 65536)}`);
  // A 30 kHz tone at 96 kHz is above 44.1 kHz's Nyquist frequency and is filtered out, not aliased.
  const high = readWav(wav([sine(96000, 30000, 9600)], 96000), "a");
  let rms = 0;
  for (let i = 500; i < high.positiveLength - 500; i += 1) rms += high.left(i) ** 2;
  rms = Math.sqrt(rms / (high.positiveLength - 1000));
  assert.ok(rms < 0.01 * 16000 * 65536 * Math.SQRT1_2, `rms ${rms}`);
  // Same rate: copied as is. Any target rate can be asked for.
  const frames = { left: new Float64Array([1, 2]), right: new Float64Array([1, 2]), count: 2 };
  assert.equal(framesToWave(frames, 44100).positiveLength, 2);
  const to48 = readWav(wav([sine(44100, 440, 4410)], 44100), "a", true, 48000);
  assert.equal(to48.sampleRate, 48000);
  assert.equal(to48.positiveLength, 4800);
});

test("WAV reading: more than two channels, 64-bit float", () => {
  const quad = readWav(wav([[1, 2], [3, 4], [5, 6], [7, 8]]), "q.wav");
  assert.deepEqual([quad.left(1), quad.right(1)], [2 * 65536, 4 * 65536]);
  // A 64-bit float mono file, written by hand.
  const out = new Uint8Array(44 + 16);
  const v = new DataView(out.buffer);
  const tags: [number, string][] = [[0, "RIFF"], [8, "WAVE"], [12, "fmt "], [36, "data"]];
  for (const [at, tag] of tags) [...tag].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
  v.setUint32(4, 36 + 16, true);
  v.setUint32(16, 16, true);
  v.setUint16(20, 3, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 44100, true);
  v.setUint32(28, 44100 * 8, true);
  v.setUint16(32, 8, true);
  v.setUint16(34, 64, true);
  v.setUint32(40, 16, true);
  v.setFloat64(44, 0.5, true);
  v.setFloat64(52, -1.5, true);
  const f64 = readWav(out, "f.wav");
  assert.equal(f64.left(0), 0.5 * TICK_MAX);
  // Past full scale is kept while mixing, and clipped only when written as integers.
  assert.equal(f64.right(1), -1.5 * TICK_MAX);
});

test("WAV writing: 16 and 24-bit PCM and 32-bit float at the wave's rate", () => {
  const w = Wave.fromSamples([0.5 * TICK_MAX, -2 * TICK_MAX], [0.25 * TICK_MAX, 0], 96000);
  const pcm24 = encodeWav(w, 24);
  assert.equal(new DataView(pcm24.buffer).getUint32(24, true), 96000);
  assert.equal(new DataView(pcm24.buffer).getUint16(34, true), 24);
  const back24 = readWav(pcm24, "24.wav", false, 96000);
  assert.equal(back24.left(0), Math.round(0.5 * 8388607) * 256);
  assert.equal(back24.left(1), -8388608 * 256);
  const float = readWav(encodeWav(w, 32), "f.wav", false, 96000);
  assert.ok(Math.abs(float.left(0) / TICK_MAX - 0.5) < 1e-7);
  assert.ok(Math.abs(float.left(1) / TICK_MAX + 2) < 1e-7);
  assert.deepEqual(readOutput(encodeWav(w, 16)), [[16384, -32768], [8192, 0]]);
});

test("output sample rate and bit depth from the parameter", async () => {
  const fs = new MemoryFileSystem().set("a.bms", "#BPM 120\n#WAV01 hit.wav\n#00111:01\n").set("hit.wav", impulse());
  const { converter } = await convert(fs, plainParameter("a.bms", { outputSampleRate: 48000, outputBitDepth: 24 }));
  const out = converter.outputData!;
  const v = new DataView(out.buffer, out.byteOffset);
  assert.equal(v.getUint32(24, true), 48000);
  assert.equal(v.getUint16(34, true), 24);
  // Bar 1 at 120 BPM starts 2 seconds in: 96000 samples at 48 kHz.
  assert.equal(converter.wave!.sampleRate, 48000);
  let first = -1;
  for (let i = 0; i < converter.wave!.positiveLength && first < 0; i += 1) if (converter.wave!.left(i) !== 0) first = i;
  assert.ok(Math.abs(first - 96000) <= 30, `first sound at ${first}`);
});
