import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryFileSystem, parseBmson, bmsonToBmsData, convertBmsonToBms, bmsonLaneToChannel, w, Wave, encodeOgg, readAudio, wasmOggDecoder, decodeText, Parser, BmsonDescriptionError } from "../src/index.ts";
import { wav, plainParameter, convert, nonZero } from "./helpers.ts";

const BAR = 88200;

function bmson(extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    version: "1.0.0",
    info: { title: "T", artist: "A", genre: "G", chart_name: "", level: 1, init_bpm: 120, resolution: 240 },
    sound_channels: [
      { name: "hit.wav", notes: [{ x: 1, y: 960, l: 0, c: false }, { x: 0, y: 1920 + 300, l: 0, c: false }] },
    ],
    ...extra,
  });
}

test("BMSON renders at its pulse positions, including off-grid ones", async () => {
  const fs = new MemoryFileSystem().set("s/a.bmson", bmson()).set("s/hit.wav", wav([[1000, 1000]]));
  const { samples, ok } = await convert(fs, plainParameter("s/a.bmson"));
  assert.ok(ok);
  // y=960 is bar 1; y=2220 is bar 2 plus 300/960 of a bar (the original rounded this one down).
  assert.deepEqual(nonZero(samples![0]), [BAR, BAR + 1, 2 * BAR + Math.trunc((BAR * 300) / 960), 2 * BAR + Math.trunc((BAR * 300) / 960) + 1]);
});

test("BMSON errors name the line and the key", () => {
  assert.throws(() => parseBmson(new TextEncoder().encode('{"version": "1",\n "info": {}}')), (e: unknown) => {
    assert.ok(e instanceof BmsonDescriptionError);
    assert.match(e.message, /Line : 2 ; Key : title/);
    return true;
  });
  assert.throws(() => parseBmson(new TextEncoder().encode('{\n\n "version": x}')), /Line : 3 ; Token : 'x'/);
});

test("BMSON bar lines set bar lengths", () => {
  const data = bmsonToBmsData(parseBmson(new TextEncoder().encode(bmson({ lines: [{ y: 0 }, { y: 960 }, { y: 1680 }, { y: 2640 }, { y: 3600 }] }))));
  assert.equal(data.bars[1]!.ratio, 0.75);
  assert.equal(data.headers.get("WAV01"), "hit.wav");
});

test("BMSON lanes map to BMS channels", () => {
  assert.equal(bmsonLaneToChannel(0), w("01"));
  assert.equal(bmsonLaneToChannel(1), w("11"));
  assert.equal(bmsonLaneToChannel(6), w("18"));
  assert.equal(bmsonLaneToChannel(8), w("16"));
  assert.equal(bmsonLaneToChannel(9), w("21"));
  assert.equal(bmsonLaneToChannel(16), w("26"));
});

test("BMSON to a BMS folder", async () => {
  const source = new MemoryFileSystem()
    .set("s/a.bmson", bmson({ sound_channels: [{ name: "hit.wav", notes: [{ x: 1, y: 960, l: 480, c: false }, { x: 2, y: 1200, l: 0, c: true }] }] }))
    .set("s/hit.wav", wav([new Array(200).fill(1000)]));
  const out = new MemoryFileSystem();
  const written = await convertBmsonToBms(parseBmson(source.get("s/a.bmson")!), {
    inputPath: "s/a.bmson",
    outputDirectory: "s/a_bms",
    source,
    writeFile: (p, d) => out.writeFile(p, d),
  });
  assert.ok(written.includes("s/a_bms/a.bms"));
  const text = decodeText(out.get("s/a_bms/a.bms")!);
  const data = await new Parser().parseText(text);
  // A long note on lane 1 is channel 51 with its end; the continuation note on lane 2 plays a slice.
  assert.ok(data.bars[1]!.channels.has(w("51")));
  assert.ok(data.bars[1]!.channels.has(w("12")));
  assert.equal(data.wavArray.existCount(), 3);
  assert.equal(data.headers.get("TITLE"), "T");
});

test("Ogg Vorbis encode and decode through WebAssembly", async () => {
  const n = 44100;
  const l = Array.from({ length: n }, (_, i) => Math.round(Math.sin((i / 44100) * 2 * Math.PI * 440) * 0.5 * 2147483647));
  const wave = Wave.fromSamples(l, l);
  const bytes = await encodeOgg(wave, 0.5);
  assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), "OggS");
  const back = await readAudio(bytes, "x.wav", wasmOggDecoder);
  assert.ok(Math.abs(back.positiveLength - n) < 2048);
  let peak = 0;
  for (let i = 0; i < back.positiveLength; i += 1) peak = Math.max(peak, Math.abs(back.left(i)));
  assert.ok(peak > 0.4 * 2147483647 && peak < 0.6 * 2147483647, `peak ${peak}`);
});

test("an Ogg file named .wav still loads", async () => {
  const ogg = await encodeOgg(Wave.fromSamples(new Array(4410).fill(1 << 28), new Array(4410).fill(1 << 28)), 0.3);
  const fs = new MemoryFileSystem().set("a.bms", "#BPM 120\n#WAV01 hit.wav\n#00111:01\n").set("hit.wav", ogg);
  const { converter } = await convert(fs, plainParameter("a.bms", { outputAsOgg: true }));
  assert.ok(converter.waveTable.get(1)!.positiveLength > 4000);
  assert.equal(converter.outputFilePath, "a.ogg");
  assert.equal(String.fromCharCode(...fs.get("a.ogg")!.subarray(0, 4)), "OggS");
});
