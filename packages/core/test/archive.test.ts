import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { zipSync } from "fflate";
import {
  ArchiveFileSystem,
  Converter,
  MemoryFileSystem,
  ZipWriter,
  archiveStem,
  bytesSource,
  chainCallbacks,
  cleanEntryPath,
  crc32,
  defaultScriptCallbacks,
  isArchivePath,
  openArchive,
  readZipEntries,
  scriptToConverterCallbacks,
  zipToBytes,
  type ByteSource,
} from "../src/index.ts";
import { nonZero, plainParameter, readOutput } from "./helpers.ts";

const text = (s: string) => new TextEncoder().encode(s);
const decode = (b: Uint8Array) => new TextDecoder().decode(b);

/** A one-entry stored zip with the name's raw bytes, no UTF-8 flag, and optional extra field. */
function rawZip(nameBytes: Uint8Array, data: Uint8Array, extra = new Uint8Array(0)): Uint8Array {
  const crc = crc32(data);
  const local = new Uint8Array(30 + nameBytes.length + data.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint32(14, crc, true);
  lv.setUint32(18, data.length, true);
  lv.setUint32(22, data.length, true);
  lv.setUint16(26, nameBytes.length, true);
  local.set(nameBytes, 30);
  local.set(data, 30 + nameBytes.length);
  const central = new Uint8Array(46 + nameBytes.length + extra.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(4, 20, true);
  cv.setUint16(6, 20, true);
  cv.setUint32(16, crc, true);
  cv.setUint32(20, data.length, true);
  cv.setUint32(24, data.length, true);
  cv.setUint16(28, nameBytes.length, true);
  cv.setUint16(30, extra.length, true);
  central.set(nameBytes, 46);
  central.set(extra, 46 + nameBytes.length);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, local.length, true);
  const out = new Uint8Array(local.length + central.length + end.length);
  out.set(local);
  out.set(central, local.length);
  out.set(end, local.length + central.length);
  return out;
}

/** A source that counts how many bytes were read. */
function counting(data: Uint8Array): ByteSource & { bytesRead: number } {
  const s = {
    size: data.length,
    bytesRead: 0,
    read: async (offset: number, length: number) => {
      const part = data.subarray(offset, Math.min(data.length, offset + length));
      s.bytesRead += part.length;
      return part;
    },
  };
  return s;
}

test("archive names and paths", () => {
  assert.ok(isArchivePath("C:/dl/Pack.ZIP"));
  assert.ok(isArchivePath("pack.7z"));
  assert.ok(!isArchivePath("song.bms"));
  assert.equal(archiveStem("pack.tar.7z"), "pack.tar");
  assert.equal(cleanEntryPath("../../etc/passwd"), "etc/passwd");
  assert.equal(cleanEntryPath("C:\\Songs\\.\\a.bms"), "Songs/a.bms");
  assert.equal(cleanEntryPath("/abs//x/"), "abs/x");
});

test("a zip written by ZipWriter reads back, with UTF-8 names and taken names numbered", async () => {
  const zip = await zipToBytes([
    { name: "曲/song.wav", data: text("one") },
    { name: "曲/SONG.wav", data: text("two") },
    { name: "empty.txt", data: new Uint8Array(0) },
  ]);
  const { format, files } = await openArchive(bytesSource(zip));
  assert.equal(format, "zip");
  assert.deepEqual(
    files.map((f) => f.path),
    ["曲/song.wav", "曲/SONG (2).wav", "empty.txt"],
  );
  assert.equal(decode(await files[1]!.read()), "two");
  assert.equal((await files[2]!.read()).length, 0);
});

test("ZIP64 records are written and read", async () => {
  const zip = await zipToBytes([{ name: "a.wav", data: text("hello") }, { name: "b/c.wav", data: text("world") }], { zip64: "always" });
  const entries = await readZipEntries(bytesSource(zip));
  assert.deepEqual(
    entries.map((e) => [e.name, e.size, e.compressedSize]),
    [
      ["a.wav", 5, 5],
      ["b/c.wav", 5, 5],
    ],
  );
  const { files } = await openArchive(bytesSource(zip));
  assert.equal(decode(await files[1]!.read()), "world");
});

test("deflated zips from another writer are read, only the entry asked for", async () => {
  const big = new Uint8Array(200_000).fill(7);
  const zip = zipSync({ "pack/a.bms": text("#BPM 120\n"), "pack/big.wav": big, "pack/sub/": new Uint8Array(0) }, { level: 6 });
  const source = counting(zip);
  const { files } = await openArchive(source);
  assert.deepEqual(
    files.map((f) => [f.path, f.size]),
    [
      ["pack/a.bms", 9],
      ["pack/big.wav", 200_000],
    ],
  );
  const listed = source.bytesRead;
  assert.equal(decode(await files[0]!.read()), "#BPM 120\n");
  assert.ok(source.bytesRead - listed < 200, "reading a.bms did not read big.wav");
  assert.deepEqual(await files[1]!.read(), big);
});

test("zip names in Shift_JIS, UTF-8 without the flag, and Info-ZIP's Unicode path", async () => {
  const sjis = new Uint8Array([0x89, 0xb9, 0x2e, 0x77, 0x61, 0x76]); // 音.wav
  let { files } = await openArchive(bytesSource(rawZip(sjis, text("x"))));
  assert.equal(files[0]!.path, "音.wav");
  ({ files } = await openArchive(bytesSource(rawZip(text("音.wav"), text("x")))));
  assert.equal(files[0]!.path, "音.wav");
  ({ files } = await openArchive(bytesSource(rawZip(sjis, text("x")), ), { nameEncoding: "euc-kr" }));
  assert.notEqual(files[0]!.path, "音.wav");
  // Info-ZIP Unicode path (0x7075): version 1, CRC of the stored name, then UTF-8.
  const stored = text("garbled.wav");
  const utf8 = text("ドラム.wav");
  const extra = new Uint8Array(4 + 5 + utf8.length);
  const xv = new DataView(extra.buffer);
  xv.setUint16(0, 0x7075, true);
  xv.setUint16(2, 5 + utf8.length, true);
  extra[4] = 1;
  xv.setUint32(5, crc32(stored), true);
  extra.set(utf8, 9);
  ({ files } = await openArchive(bytesSource(rawZip(stored, text("x"), extra))));
  assert.equal(files[0]!.path, "ドラム.wav");
});

test("a zip after other data (self-extracting) opens, junk entries are skipped, unsafe paths are cleaned", async () => {
  const zip = await zipToBytes([
    { name: "../evil/a.bms", data: text("a") },
    { name: "__MACOSX/._a.bms", data: text("fork") },
    { name: "pack/.DS_Store", data: text("ds") },
  ]);
  const withPrefix = new Uint8Array(1000 + zip.length);
  withPrefix.fill(0x4d, 0, 1000);
  withPrefix.set(zip, 1000);
  const { files } = await openArchive(bytesSource(withPrefix));
  assert.deepEqual(
    files.map((f) => f.path),
    ["evil/a.bms"],
  );
  assert.equal(decode(await files[0]!.read()), "a");
});

test("damaged data is reported", async () => {
  const zip = await zipToBytes([{ name: "a.wav", data: text("hello") }]);
  zip[30 + 5] = 0x48; // "hello" -> "Hello"
  const { files } = await openArchive(bytesSource(zip));
  await assert.rejects(files[0]!.read(), /damaged/);
});

test("ZipWriter streams files to its sink in order and the result passes a CRC check", async () => {
  const chunks: Uint8Array[] = [];
  const writer = new ZipWriter((c) => void chunks.push(c));
  const data = text("payload");
  await writer.add("x/y.wav", data);
  assert.ok(chunks.includes(data), "file bytes are passed on, not copied");
  await writer.finish();
  await assert.rejects(writer.add("late.wav", data));
  const all = new Uint8Array(writer.size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  const [entry] = await readZipEntries(bytesSource(all));
  assert.equal(entry!.crc, crc32(data));
  assert.equal(entry!.name, "x/y.wav");
});

test("a 7z package opens with its Japanese names, and a chart in it converts", async () => {
  const bytes = new Uint8Array(readFileSync(new URL("./fixtures/package.7z", import.meta.url)));
  const { format, files } = await openArchive(bytesSource(bytes));
  assert.equal(format, "7z");
  assert.deepEqual(files.map((f) => f.path).sort(), ["曲/other.bme", "曲/song.bms", "曲/音.wav"]);

  const archive = new ArchiveFileSystem("C:\\dl\\package.7z", files);
  assert.deepEqual(archive.find([".bms", ".bme"]).sort(), ["C:\\dl\\package.7z/曲/other.bme", "C:\\dl\\package.7z/曲/song.bms"]);
  assert.ok(await archive.exists("c:/DL/package.7z/曲/音.WAV"));
  assert.deepEqual(
    (await archive.listDirectory("C:/dl/package.7z")).map((e) => [e.name, e.isDirectory]),
    [["曲", true]],
  );

  // Reads from the archive, writes to memory: #WAV01 is "音.wav" in Shift_JIS inside song.bms.
  const written = new MemoryFileSystem();
  const fs = {
    readFile: (p: string) => archive.readFile(p),
    exists: (p: string) => archive.exists(p),
    writeFile: (p: string, d: Uint8Array) => written.writeFile(p, d),
  };
  const out = { puts: () => {}, print: () => {} };
  const host = { fs };
  const converter = new Converter(plainParameter("C:/dl/package.7z/曲/song.bms"), host, chainCallbacks(scriptToConverterCallbacks(defaultScriptCallbacks(out, host))));
  assert.ok(await converter.convert());
  const [left] = readOutput(written.get(converter.outputFilePath)!);
  assert.deepEqual(nonZero(left), [88200, 88201, 88202, 88203]);
});

test("something that is not an archive is refused", async () => {
  await assert.rejects(openArchive(bytesSource(text("just some text, not an archive at all"))));
});
