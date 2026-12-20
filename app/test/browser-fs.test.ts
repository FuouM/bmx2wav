// The browser file system with in-memory stand-ins for the File System Access API handles
// (fake-handles.ts), so it runs under node --test without a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { BrowserFileSystem } from "../src/browser-fs.ts";
import { FakeDir, FakeFile } from "./fake-handles.ts";

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

function songsFolder(): FakeDir {
  const root = new FakeDir("Songs");
  const song = new FakeDir("Song A");
  song.children.set("song.BMS", new FakeFile("song.BMS", bytes("#TITLE A\n")));
  song.children.set("Kick.WAV", new FakeFile("Kick.WAV", bytes("RIFF")));
  root.children.set("Song A", song);
  return root;
}

test("folders from handles: case-insensitive reads, listing and search", async () => {
  const fs = new BrowserFileSystem();
  const root = fs.addDirectoryHandle(songsFolder() as unknown as FileSystemDirectoryHandle);
  assert.equal(root, "/Songs");
  assert.equal(text(await fs.readFile("/songs/song a/SONG.bms")), "#TITLE A\n");
  assert.ok(await fs.exists("/Songs/Song A/kick.wav"));
  assert.ok(!(await fs.exists("/Songs/Song A/snare.wav")));
  assert.equal(await fs.realPath("/songs/song a/kick.wav"), "/Songs/Song A/Kick.WAV");
  assert.deepEqual(await fs.findFiles("/Songs", [".bms"]), ["/Songs/Song A/song.BMS"]);
  assert.ok(fs.isWritable("/Songs/x.wav"));
});

test("writing makes folders, keeps the file's case and appends logs", async () => {
  const fs = new BrowserFileSystem();
  const dir = songsFolder();
  fs.addDirectoryHandle(dir as unknown as FileSystemDirectoryHandle);
  await fs.writeFile("/Songs/out/sub/a.wav", bytes("one"));
  assert.equal(text(await fs.readFile("/Songs/out/sub/a.wav")), "one");
  assert.ok((dir.children.get("out") as FakeDir).children.get("sub") instanceof FakeDir);
  await fs.writeFile("/Songs/Song A/kick.wav", bytes("two"));
  assert.equal(text(((dir.children.get("Song A") as FakeDir).children.get("Kick.WAV") as FakeFile).data), "two");
  await fs.appendText("/Songs/log.txt", "a\n");
  await fs.appendText("/Songs/log.txt", "b\n");
  assert.equal(text(await fs.readFile("/Songs/log.txt")), "a\nb\n");
  await fs.deleteFile("/Songs/log.txt");
  assert.ok(!(await fs.exists("/Songs/log.txt")));
});

test("files with relative paths are read-only roots", async () => {
  const fs = new BrowserFileSystem();
  const roots = fs.addFiles([
    { file: new File([bytes("#TITLE B\n")], "b.bme"), relativePath: "Pack/B/b.bme" },
    { file: new File([bytes("RIFF")], "hit.wav"), relativePath: "Pack/B/hit.wav" },
  ]);
  assert.deepEqual(roots, ["/Pack"]);
  assert.equal(text(await fs.readFile("/pack/b/B.BME")), "#TITLE B\n");
  assert.ok(!fs.isWritable("/Pack/B/out.wav"));
  await assert.rejects(fs.writeFile("/Pack/B/out.wav", bytes("x")), /Read-only/);
  // Deleting in a read-only folder does nothing (the output was never written there).
  await fs.deleteFile("/Pack/B/hit.wav");
  assert.ok(await fs.exists("/Pack/B/hit.wav"));
  // A second folder with the same name gets its own root.
  assert.deepEqual(fs.addFiles([{ file: new File([bytes("")], "c.bms"), relativePath: "Pack/c.bms" }]), ["/Pack (2)"]);
  // Loose files go under a root of their own.
  assert.deepEqual(fs.addFiles([{ file: new File([bytes("")], "d.bms"), relativePath: "d.bms" }], "Dropped files"), ["/Dropped files"]);
});
