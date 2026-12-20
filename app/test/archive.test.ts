// Archives in the app: a zip opened from a File becomes a read-only root, a chart in it converts with
// its output kept for download, and the download list zips back up. 7z / RAR go through a Web Worker,
// which node --test does not have, so they are covered by the core tests only.
import "./setup-globals.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { defaultParameter, encodeShiftJis, NormalizeKind, readZipEntries, zipToBytes } from "@bmx2wav/core";
import { wav } from "../../packages/core/test/helpers.ts";
import { blobSource, openArchiveFile, zipEntryName, zipFileName, zipKept } from "../src/archive.ts";
import { downloads, fs } from "../src/store.ts";
import { ConversionRun } from "../src/conversion.ts";

test("blobSource reads parts of a Blob", async () => {
  const src = blobSource(new Blob([new TextEncoder().encode("0123456789")]));
  assert.equal(src.size, 10);
  assert.equal(new TextDecoder().decode(await src.read(3, 4)), "3456");
  assert.equal((await src.read(8, 10)).length, 2);
});

test("a zip package opens as a read-only root and its chart converts to the download list", async () => {
  const zip = await zipToBytes([
    { name: "曲/song.bms", data: encodeShiftJis("#BPM 120\n#WAV01 音.wav\n#00111:01\n") },
    { name: "曲/音.wav", data: wav([[1000, 1000]]) },
    { name: "__MACOSX/曲/._song.bms", data: new Uint8Array(4) },
  ]);
  const files = await openArchiveFile(new File([zip as BlobPart], "pack.zip"));
  assert.deepEqual(files.map((f) => f.path), ["曲/song.bms", "曲/音.wav"]);
  const root = fs.addArchive("pack.zip", files);
  assert.equal(root, "/pack.zip");
  assert.ok(fs.roots.get("pack.zip")?.archive);
  assert.deepEqual(await fs.findFiles(root, [".bms"]), ["/pack.zip/曲/song.bms"]);
  assert.ok(!fs.isWritable("/pack.zip/曲/song.wav"));

  const p = { ...defaultParameter(), inputFilePath: "/pack.zip/曲/song.bms", normalizeKind: NormalizeKind.None, neverOverwriteOutputFile: false };
  const run = new ConversionRun(p, await fs.requestWrite([p.inputFilePath]));
  await run.run(async () => {});
  assert.equal(run.result(), "Success");
  assert.deepEqual(run.output(), { path: "/pack.zip/曲/song.wav", where: "download" });

  const kept = downloads().filter((d) => d.path.startsWith("/pack.zip/"));
  const out = await zipKept(kept);
  const entries = await readZipEntries(blobSource(out));
  assert.deepEqual(entries.map((e) => e.name), ["pack/曲/song.wav"]);
  assert.equal(entries[0]!.size, kept[0]!.size);
  assert.equal(zipFileName(kept.map((d) => d.path)), "pack-bmx2wav.zip");
});

test("zip entry and file names", () => {
  assert.equal(zipEntryName("/pack.7z/Song/a.wav"), "pack/Song/a.wav");
  assert.equal(zipEntryName("/Songs/a/a.ogg"), "Songs/a/a.ogg");
  assert.equal(zipFileName(["/A/x.wav", "/B/y.wav"]), "bmx2wav-output.zip");
});
