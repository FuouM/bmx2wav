import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { main } from "../src/main.ts";
import { io } from "../src/io.ts";
import { wav } from "../../core/test/helpers.ts";
import { encodeShiftJis, zipToBytes, bytesSource, readZipEntries } from "@bmx2wav/core";

let dir = "";
let stdout = "";
io.out = (s) => {
  stdout += s;
};
io.err = () => {};

async function run(...args: string[]): Promise<[number, string]> {
  stdout = "";
  return [await main(args), stdout];
}

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bmx2wav-cli-"));
  fs.mkdirSync(path.join(dir, "Song"));
  // Shift_JIS text and a #WAV whose letter case differs from the file on disk.
  fs.writeFileSync(path.join(dir, "Song", "a.bms"), encodeShiftJis("#TITLE テスト\n#ARTIST me\n#BPM 120\n#PLAYLEVEL 3\n#WAV01 HIT.WAV\n#00111:01\n"));
  fs.writeFileSync(path.join(dir, "Song", "b.bme"), encodeShiftJis("#TITLE b\n#BPM 120\n#PLAYLEVEL 7\n#WAV01 hit.wav\n#00111:01\n"));
  fs.writeFileSync(path.join(dir, "Song", "hit.wav"), wav([[1000, 2000, 1000]]));
});

after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("convert writes the output next to the BMS and prints the original's log", async () => {
  const [code, out] = await run("convert", path.join(dir, "Song", "a.bms"), "--lang", "en", "--log", path.join(dir, "log.txt"));
  assert.equal(code, 0);
  assert.ok(fs.existsSync(path.join(dir, "Song", "a.wav")));
  assert.match(out, /== start conversion =====/);
  assert.match(out, /WAV01 read : .*HIT\.wav {2}start \.\.\. end/);
  assert.match(out, /Success -> .*a\.wav/);
  assert.match(fs.readFileSync(path.join(dir, "log.txt"), "utf8"), /output to file: completed/);
  // Never overwrite: a second run writes a(2).wav.
  await run("convert", path.join(dir, "Song", "a.bms"), "-q");
  assert.ok(fs.existsSync(path.join(dir, "Song", "a(2).wav")));
});

test("convert --stems writes one file per stem into <name>_stems", async () => {
  const own = fs.mkdtempSync(path.join(os.tmpdir(), "bmx2wav-stems-"));
  fs.mkdirSync(path.join(own, "Stems"));
  fs.writeFileSync(path.join(own, "Stems", "s.bms"), "#BPM 120\n#WAV01 hit.wav\n#00101:01\n#00111:01\n#00126:01\n");
  fs.writeFileSync(path.join(own, "Stems", "hit.wav"), wav([[1000, 2000, 1000]]));
  const [code, out] = await run("convert", path.join(own, "Stems", "s.bms"), "--lang", "en", "--stems", "players");
  assert.equal(code, 0);
  assert.match(out, /stems : Players ; 3 files/);
  assert.match(out, /\(\+3 stems\)/);
  for (const name of ["bgm", "1p", "2p"]) assert.ok(fs.existsSync(path.join(own, "Stems", "s_stems", `s_${name}.wav`)), name);
  const [bad] = await run("convert", path.join(own, "Stems", "s.bms"), "-q", "--stems", "drums");
  assert.equal(bad, 2);
  fs.rmSync(own, { recursive: true, force: true });
});

test("convert with --set, --ogg and an after-process", async () => {
  const marker = path.join(dir, "after.txt");
  const [code] = await run(
    "convert",
    path.join(dir, "Song", "b.bme"),
    "-q",
    "--ogg",
    "--set",
    "NormalizeKind=Peak",
    "--set",
    "ExecuteAfterProcess=true",
    "--set",
    `AfterProcessExecuteFile=${process.execPath}`,
    "--set",
    `AfterProcessExecuteArguments=-e "require('fs').writeFileSync(process.argv[1], 'done')" "${marker}"`,
    "--set",
    "AfterProcessWaitForProcessExit=true",
  );
  assert.equal(code, 0);
  assert.equal(fs.readFileSync(path.join(dir, "Song", "b.ogg")).subarray(0, 4).toString(), "OggS");
  assert.equal(fs.readFileSync(marker, "utf8"), "done");
});

test("info, param, template and search", async () => {
  const [, info] = await run("info", path.join(dir, "Song", "a.bms"), "--lang", "en");
  assert.match(info, /#TITLE\s+テスト/);
  assert.match(info, /Playing time\s+0:04/);
  const [, ini] = await run("param", "--set", "Volume=80");
  assert.match(ini, /Volume=80/);
  const [, translated] = await run("template", '%header%("TITLE")-%basename%{%input%}%', "--input", path.join(dir, "Song", "a.bms"));
  assert.equal(translated, "テスト-a.bms\n");
  const [, found] = await run("search", dir, "--method", "maxlevel", "--tsv");
  const lines = found.trim().split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[1]!, /b\.bme\t.*\t7\tb/);
});

test("tools: volume and check", async () => {
  const [code] = await run("tool", "volume", path.join(dir, "Song", "hit.wav"), "--volume", "50");
  assert.equal(code, 0);
  const halved = fs.readFileSync(path.join(dir, "Song", "volume_changed", "hit.wav"));
  assert.equal(halved.readInt16LE(44), 500);
  const [, check] = await run("tool", "check-wavs", path.join(dir, "Song"));
  assert.match(check, /hit :\s+OK :\s+-- :\s+OK/);
});

test("a script module changes the output path", async () => {
  const script = path.join(dir, "rename.js");
  fs.writeFileSync(script, `export default (b) => { b.callbacks.decideOutputFilePath = (c) => b.Path.join(b.Path.dirname(c.parameter.inputFilePath), "renamed.wav"); };`);
  const [code] = await run("convert", path.join(dir, "Song", "a.bms"), "-q", "--script", script);
  assert.equal(code, 0);
  assert.ok(fs.existsSync(path.join(dir, "Song", "renamed.wav")));
});

test("convert opens a zip or 7z, writes beside it in a folder, or into one zip with --zip", async () => {
  // The chart names its sound in Shift_JIS; the archive stores the name as UTF-8.
  const zip = await zipToBytes([
    { name: "Pack/a.bms", data: encodeShiftJis("#BPM 120\n#WAV01 音.wav\n#00111:01\n") },
    { name: "Pack/音.wav", data: wav([[1000, 2000, 1000]]) },
  ]);
  fs.writeFileSync(path.join(dir, "pack.zip"), zip);
  let [code, out] = await run("convert", path.join(dir, "pack.zip"), "-q");
  assert.equal(code, 0, out);
  assert.ok(fs.existsSync(path.join(dir, "pack", "Pack", "a.wav")));

  fs.copyFileSync(new URL("../../core/test/fixtures/package.7z", import.meta.url), path.join(dir, "package.7z"));
  const target = path.join(dir, "out", "all.zip");
  [code, out] = await run("convert", path.join(dir, "pack.zip", "Pack", "a.bms"), path.join(dir, "package.7z", "曲", "song.bms"), "-q", "--zip", target);
  assert.equal(code, 0, out);
  assert.match(out, /2 files written to/);
  const names = (await readZipEntries(bytesSource(new Uint8Array(fs.readFileSync(target))))).map((e) => e.name);
  assert.deepEqual(names, ["pack/Pack/a.wav", "package/曲/song.wav"]);
  assert.ok(!fs.existsSync(path.join(dir, "package")), "nothing written beside the 7z");
});

test("usage errors exit with 2", async () => {
  const [code] = await run("convert");
  assert.equal(code, 2);
});
