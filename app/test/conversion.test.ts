// A conversion as the converter dialog runs it, against folders made of fake handles.
import "./setup-globals.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { defaultParameter, NormalizeKind, StemMode, type ConvertParameter } from "@bmx2wav/core";
import { wav } from "../../packages/core/test/helpers.ts";
import { FakeDir, FakeFile } from "./fake-handles.ts";
import { fs, downloads, clearDownloads } from "../src/store.ts";
import { ConversionRun, STAGES } from "../src/conversion.ts";

const bytes = (s: string) => new TextEncoder().encode(s);
const tone = [Array.from({ length: 4410 }, (_, i) => Math.round(8000 * Math.sin(i / 10))), Array.from({ length: 4410 }, () => 0)];

function parameter(input: string, extra: Partial<ConvertParameter> = {}): ConvertParameter {
  return { ...defaultParameter(), normalizeKind: NormalizeKind.None, inputFilePath: input, ...extra };
}

function folder(name: string, bms: string): FakeDir {
  const root = new FakeDir(name);
  const song = new FakeDir("song");
  song.children.set("song.bms", new FakeFile("song.bms", bytes(bms)));
  song.children.set("hit.wav", new FakeFile("hit.wav", wav(tone)));
  root.children.set("song", song);
  return root;
}

const BMS = "#BPM 120\n#WAV01 hit.wav\n#00001:01\n#00101:0101\n";

test("a conversion writes into a folder it may write to", async () => {
  const dir = folder("Writable", BMS);
  fs.addDirectoryHandle(dir as unknown as FileSystemDirectoryHandle);
  const writable = await fs.requestWrite(["/Writable/song/song.bms"]);
  assert.deepEqual([...writable], ["writable"]);
  const run = new ConversionRun(parameter("/Writable/song/song.bms"), writable);
  let asked = false;
  await run.run(async () => {
    asked = true;
  });
  assert.equal(run.result(), "Success");
  assert.equal(asked, false);
  for (const k of STAGES) assert.equal(run.stages[k]().status, "done", k);
  assert.deepEqual(run.output(), { path: "/Writable/song/song.wav", where: "folder" });
  const out = (dir.children.get("song") as FakeDir).children.get("song.wav") as FakeFile;
  assert.equal(new TextDecoder().decode(out.data.subarray(0, 4)), "RIFF");
  assert.match(run.log(), /song\.wav/);
  assert.match(run.message(), /\d\.\d\d sec/);
});

test("stems go into a <name>_stems folder next to the output", async () => {
  const dir = folder("StemsRoot", "#BPM 120\n#WAV01 hit.wav\n#00101:01\n#00111:01\n");
  fs.addDirectoryHandle(dir as unknown as FileSystemDirectoryHandle);
  const writable = await fs.requestWrite(["/StemsRoot/song/song.bms"]);
  const run = new ConversionRun(parameter("/StemsRoot/song/song.bms", { stemMode: StemMode.Keys }), writable);
  await run.run(async () => {});
  assert.equal(run.result(), "Success");
  assert.deepEqual(run.stems(), [
    { path: "/StemsRoot/song/song_stems/song_bgm.wav", where: "folder" },
    { path: "/StemsRoot/song/song_stems/song_keys.wav", where: "folder" },
  ]);
  assert.deepEqual(run.output(), { path: "/StemsRoot/song/song.wav", where: "folder" });
  const stems = (dir.children.get("song") as FakeDir).children.get("song_stems") as FakeDir;
  assert.deepEqual([...stems.children.keys()].sort(), ["song_bgm.wav", "song_keys.wav"]);
  assert.equal(run.stages.after().status, "done");
});

test("a read-only folder keeps the output for download, and the log goes there too", async () => {
  clearDownloads();
  const roots = fs.addFiles([
    { file: new File([bytes(BMS)], "song.bms"), relativePath: "ReadOnly/song/song.bms" },
    { file: new File([wav(tone) as BlobPart], "hit.wav"), relativePath: "ReadOnly/song/hit.wav" },
  ]);
  assert.deepEqual(roots, ["/ReadOnly"]);
  const p = parameter("/ReadOnly/song/song.bms", { outputAsOgg: true, outputLog: true, logFilePath: "/ReadOnly/log.txt" });
  const run = new ConversionRun(p, await fs.requestWrite([p.inputFilePath]));
  await run.run(async () => {});
  assert.equal(run.result(), "Success");
  assert.deepEqual(run.output(), { path: "/ReadOnly/song/song.ogg", where: "download" });
  const kept = downloads().map((d) => d.path);
  assert.deepEqual(kept, ["/ReadOnly/song/song.ogg", "/ReadOnly/log.txt"]);
  assert.equal(new TextDecoder().decode(new Uint8Array(await downloads()[0]!.data.slice(0, 4).arrayBuffer())), "OggS");
});

test("the random statement tree is offered and the choice applied", async () => {
  const bms = "#WAV01 hit.wav\n#RANDOM 2\n#IF 1\n#00101:01\n#ENDIF\n#IF 2\n#00201:01\n#ENDIF\n#ENDRANDOM\n";
  fs.addDirectoryHandle(folder("Random", bms) as unknown as FileSystemDirectoryHandle);
  const run = new ConversionRun(parameter("/Random/song/song.bms", { outputFileTemplate: "", removeFrontSilence: false, insertFrontSilence: false }), new Set());
  let titles: string[] = [];
  await run.run(async (nodes) => {
    titles = nodes.map((n) => n.title);
    nodes[1]!.checked = true; // #IF 1 only
  });
  assert.deepEqual(titles, ["2 : #RANDOM 2", "3 : #IF 1  ~  5 : #ENDIF", "6 : #IF 2  ~  8 : #ENDIF", "9 : #ENDRANDOM"]);
  assert.equal(run.result(), "Success");
  assert.equal(run.stages.after().status, "noOutput");
  // Bar 1 at 120 BPM starts at 2 s; the sound is 0.1 s long.
  assert.equal(run.converter?.wave?.length, 44100 * 2 + 4410);
});

test("a script that fails to load stops the conversion with the script error", async () => {
  fs.addDirectoryHandle(folder("Script", BMS) as unknown as FileSystemDirectoryHandle);
  const run = new ConversionRun(parameter("/Script/song/song.bms", { useScriptFile: true, scriptFilePath: "/Script/missing.js" }), new Set());
  await run.run(async () => {});
  assert.equal(run.result(), "Aborted");
  assert.match(run.log(), /script/i);
});
