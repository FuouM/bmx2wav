import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MemoryFileSystem,
  NormalizeKind,
  StemMode,
  Wave,
  Parser,
  defaultParameter,
  parameterFromIni,
  parameterToIni,
  planStems,
  fileNameGroup,
  laneName,
  stemFilePath,
  soundFeatures,
  kMeans,
  w,
} from "../src/index.ts";
import { wav, plainParameter, convert, readOutput } from "./helpers.ts";

const BAR = 88200;

function tone(length: number, value = 1000) {
  return wav([new Array(length).fill(value)]);
}

/** BGM on 01, 1P key 1, 1P scratch, a 1P long note on lane 2, and 2P key 7. */
const CHART = [
  "#BPM 120",
  "#WAV01 bgm_pad.wav",
  "#WAV02 kick01.wav",
  "#WAV03 kick02.wav",
  "#WAV04 snare_c4.wav",
  "#00101:01",
  "#00111:0200",
  "#00116:0003",
  "#00152:0404",
  "#00129:00000300",
  "#00201:01",
].join("\n");

function chartFs() {
  return new MemoryFileSystem()
    .set("song/a.bms", CHART)
    .set("song/bgm_pad.wav", tone(BAR, 300))
    .set("song/kick01.wav", tone(1000, 700))
    .set("song/kick02.wav", tone(1000, 500))
    .set("song/snare_c4.wav", tone(500, 900));
}

function stemSamples(fs: MemoryFileSystem, path: string) {
  const data = fs.get(path);
  assert.ok(data !== undefined, `missing ${path}`);
  return readOutput(data);
}

function assertSumsTo(stems: [number[], number[]][], mix: [number[], number[]], tolerance = 0) {
  for (const s of stems) assert.equal(s[0].length, mix[0].length, "every stem is as long as the mix");
  for (let ch = 0; ch < 2; ch += 1) {
    for (let i = 0; i < mix[ch]!.length; i += 1) {
      const sum = stems.reduce((a, s) => a + s[ch]![i]!, 0);
      if (Math.abs(sum - mix[ch]![i]!) > tolerance) assert.fail(`sample ${i}: stems ${sum}, mix ${mix[ch]![i]}`);
    }
  }
}

test("Keys stems: background and keys, adding up to the mix", async () => {
  const fs = chartFs();
  const { converter, samples, log } = await convert(fs, plainParameter("song/a.bms", { stemMode: StemMode.Keys }));
  assert.deepEqual(
    converter.stems.map((s) => [s.name, s.path]),
    [
      ["bgm", "song/a_stems/a_bgm.wav"],
      ["keys", "song/a_stems/a_keys.wav"],
    ],
  );
  assert.ok(log.includes("stems : Keys ; 2 files"));
  assert.ok(log.includes("stem file (bgm) : song/a_stems/a_bgm.wav"));
  const bgm = stemSamples(fs, "song/a_stems/a_bgm.wav");
  const keys = stemSamples(fs, "song/a_stems/a_keys.wav");
  assert.equal(bgm[0][BAR], 300);
  assert.equal(keys[0][BAR], 700 + 900, "key 1 and the long note on lane 2 start together");
  assertSumsTo([bgm, keys], samples!);
});

test("Lanes and Players stems name each lane and side", async () => {
  const fs = chartFs();
  const lanes = await convert(fs, plainParameter("song/a.bms", { stemMode: StemMode.Lanes }));
  assert.deepEqual(
    lanes.converter.stems.map((s) => s.name),
    ["bgm", "1p-key1", "1p-key2", "1p-scratch", "2p-key7"],
  );
  assertSumsTo(lanes.converter.stems.map((s) => stemSamples(fs, s.path)), lanes.samples!);
  const players = await convert(fs, plainParameter("song/a.bms", { stemMode: StemMode.Players }));
  assert.deepEqual(players.converter.stems.map((s) => s.name), ["bgm", "1p", "2p"]);
  assert.equal(laneName(w("16")), "1p-scratch");
  assert.equal(laneName(w("5A")), "1p-lanea");
  assert.equal(laneName(w("13"), true), "b3");
  assert.equal(laneName(w("25"), true), "b9");
});

test("FileNames stems group kick01 and kick02 and put nameless files in other", async () => {
  assert.equal(fileNameGroup("kick01.wav"), "kick");
  assert.equal(fileNameGroup("Piano C#4.ogg"), "piano");
  assert.equal(fileNameGroup("sound/bass_a-1_02.wav"), "bass");
  assert.equal(fileNameGroup("18066\\0001.wav"), "");
  assert.equal(fileNameGroup("18066\\00CY.wav"), "");
  assert.equal(fileNameGroup("hh.wav"), "hh");
  assert.equal(fileNameGroup("808kick.wav"), "808kick");
  const fs = chartFs();
  const { converter, samples } = await convert(fs, plainParameter("song/a.bms", { stemMode: StemMode.FileNames }));
  assert.deepEqual(converter.stems.map((s) => s.name).sort(), ["bgm-pad", "kick", "snare"]);
  assertSumsTo(converter.stems.map((s) => stemSamples(fs, s.path)), samples!);
});

test("the cut-off of a sound that plays again happens in the stem that holds it", async () => {
  // The same long sound on the background and on a key: the key's start cuts the background's off.
  const fs = new MemoryFileSystem()
    .set("a.bms", "#BPM 120\n#WAV01 long.wav\n#00101:01\n#00111:0001\n#00211:01\n")
    .set("long.wav", tone(BAR, 1000));
  const { converter, samples } = await convert(fs, plainParameter("a.bms", { stemMode: StemMode.Keys }));
  const [bgm, keys] = converter.stems.map((s) => stemSamples(fs, s.path));
  assert.equal(bgm![0][BAR + 10], 1000);
  assert.equal(bgm![0][BAR + BAR / 2 + 10], 0, "the background copy stops where the key copy starts");
  assert.equal(keys![0][BAR + BAR / 2 + 10], 1000);
  assertSumsTo([bgm!, keys!], samples!);
});

test("stems get the mix's front-silence cut and normalize gain", async () => {
  const fs = chartFs();
  const { converter, samples } = await convert(
    fs,
    plainParameter("song/a.bms", { stemMode: StemMode.Keys, removeFrontSilence: true, insertFrontSilence: true, insertFrontSilenceSecond: 0.25, normalizeKind: NormalizeKind.Peak }),
  );
  const stems = converter.stems.map((s) => stemSamples(fs, s.path));
  // Each file is rounded to 16 bits on its own, so the sum can be one step off per stem.
  assertSumsTo(stems, samples!, stems.length);
  assert.equal(samples![0][0], 0);
  assert.notEqual(stems[0]![0][Math.round(0.25 * 44100)], 0);
});

test("no stems without a mode, without an output, and never-overwrite applies", async () => {
  const fs = chartFs();
  const none = await convert(fs, plainParameter("song/a.bms"));
  assert.equal(none.converter.stems.length, 0);
  fs.files.clear();
  const fresh = chartFs().set("song/a_stems/a_bgm.wav", "old");
  for (const [k, v] of fresh.files) fs.files.set(k, v);
  const kept = await convert(fs, plainParameter("song/a.bms", { stemMode: StemMode.Keys, neverOverwriteOutputFile: true }));
  assert.equal(kept.converter.stems[0]!.path, "song/a_stems/a_bgm(2).wav");
  assert.equal(new TextDecoder().decode(fs.get("song/a_stems/a_bgm.wav")), "old");
  const ogg = stemFilePath("x/song.ogg", "keys");
  assert.equal(ogg, "x/song_stems/song_keys.ogg");
});

test("StemMode reads and writes in the INI", () => {
  const p = parameterFromIni("[ConvertParameter]\nStemMode=Lanes\nStemSoundGroups=4\n");
  assert.equal(p.stemMode, StemMode.Lanes);
  assert.equal(p.stemSoundGroups, 4);
  const back = parameterFromIni(parameterToIni(p));
  assert.equal(back.stemMode, StemMode.Lanes);
  assert.equal(parameterFromIni("[ConvertParameter]\nStemMode=sounds\n").stemMode, StemMode.Sounds);
  assert.equal(defaultParameter().stemMode, StemMode.None);
});

function sine(freq: number, seconds: number, amp = 1e9) {
  const n = Math.round(seconds * 44100);
  const s = Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / 44100) * Math.exp((-3 * i) / n));
  return Wave.fromSamples(s, s);
}

function noise(seconds: number, seed: number, amp = 1e9) {
  let x = seed;
  const n = Math.round(seconds * 44100);
  const s = Array.from({ length: n }, () => {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    return ((x / 4294967296) * 2 - 1) * amp;
  });
  return Wave.fromSamples(s, s);
}

test("Sounds stems group sounds by how they sound", async () => {
  const low = sine(60, 2);
  const hat = noise(0.08, 7);
  assert.ok(soundFeatures(low)!.centroid < 400);
  assert.ok(soundFeatures(hat)!.centroid > 5000);
  assert.equal(soundFeatures(new Wave()), undefined);

  const ids = ["01", "02", "03", "04", "05", "06"];
  const waves = [sine(55, 2), sine(65, 2.2), noise(0.08, 1), noise(0.1, 2), sine(1500, 0.2), sine(1800, 0.25)];
  const text = [...ids.map((id) => `#WAV${id} ${id}.wav`), `#00111:${ids.join("")}`].join("\n");
  const data = await new Parser().parse(new TextEncoder().encode(text), "a.bms");
  const table = new Map<number, Wave>(ids.map((id, i) => [w(id), waves[i]!] as const));
  const plan = planStems({ mode: StemMode.Sounds, bmsData: data, waveTable: table, soundGroups: 3 });
  assert.ok(plan !== undefined);
  assert.equal(plan.names.length, 3);
  const s = ids.map((id) => plan.stemOf(w("11"), w(id)));
  assert.equal(s[0], s[1]);
  assert.equal(s[2], s[3]);
  assert.equal(s[4], s[5]);
  assert.equal(new Set(s).size, 3);
  assert.equal(plan.names[s[0]!], "low-long");
  assert.match(plan.names[s[2]!]!, /^high-noise-hit$/);
});

test("k-means is the same every run", () => {
  const pts = [[0, 0], [0, 1], [10, 10], [10, 11], [20, 0], [21, 0]];
  const a = kMeans(pts, 3);
  assert.deepEqual(a, kMeans(pts, 3));
  assert.equal(a[0], a[1]);
  assert.equal(a[2], a[3]);
  assert.equal(a[4], a[5]);
  assert.equal(new Set(a).size, 3);
});
