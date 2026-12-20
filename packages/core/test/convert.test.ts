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
  assert.equal(peak.samples![0][2], -32768);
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

test("resampling: 22050 and 11025 double and quadruple, other rates interpolate", () => {
  const n = 100;
  const src = Array.from({ length: n }, (_, i) => Math.round(Math.sin(i / 5) * 10000));
  assert.equal(readWav(wav([src], 22050), "a").positiveLength, 2 * n);
  assert.equal(readWav(wav([src], 11025), "a").positiveLength, 4 * n);
  const at48 = readWav(wav([src], 48000), "a");
  assert.equal(at48.positiveLength, Math.floor(((n - 1) / 48000) * 44100));
  const frames = { left: new Float64Array([1, 2]), right: new Float64Array([1, 2]), count: 2 };
  assert.equal(framesToWave(frames, 44100).positiveLength, 2);
});
