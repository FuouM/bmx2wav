// The window's scripts and the tool file system, under Node.
import "./setup-globals.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { toolDecodeToWav, type ScriptCallbacks } from "@bmx2wav/core";
import { wav } from "../../packages/core/test/helpers.ts";
import { FakeDir, FakeFile } from "./fake-handles.ts";
import { appScriptApi, appScriptCallbacks, executeScript, forgetScripts, reloadScripts, scriptOutput, scripts } from "../src/app-script.ts";
import { downloads, fs, outputFileSystem } from "../src/store.ts";

const SCRIPT = `
export default function (bmx2wav) {
  bmx2wav.puts("hello from " + bmx2wav.version);
  bmx2wav.columnGroups.push({ name: "Mine", columns: [bmx2wav.Columns.basenameColumn()] });
  bmx2wav.entryProcessors.push({ name: "Shout", execute: (e) => bmx2wav.puts("entry " + e.path) });
  bmx2wav.callbacks.decideOutputFilePath = () => "/elsewhere/out.wav";
}
`;

test("a script changes the window and is run again on reload", async () => {
  const before = appScriptApi().columnGroups.length;
  await executeScript("mine.js", SCRIPT);
  assert.equal(appScriptApi().columnGroups.length, before + 1);
  assert.equal(appScriptApi().columnGroups.at(-1)!.name, "Mine");
  assert.match(scriptOutput(), /hello from 3\./);
  const processor = appScriptApi().entryProcessors[0]!;
  assert.ok("execute" in processor);
  await processor.execute({ path: "/a/b.bms" });
  assert.match(scriptOutput(), /entry \/a\/b\.bms/);
  const cb: ScriptCallbacks = appScriptCallbacks();
  assert.equal(await cb.decideOutputFilePath?.(undefined as never), "/elsewhere/out.wav");
  assert.deepEqual(JSON.parse(localStorage.getItem("bmx2wav-scripts")!).map((s: { name: string }) => s.name), ["mine.js"]);

  // Reload runs it on a fresh API: still one extra group, not two.
  assert.equal(await reloadScripts(), undefined);
  assert.equal(appScriptApi().columnGroups.length, before + 1);

  await forgetScripts();
  assert.equal(scripts().length, 0);
  assert.equal(appScriptApi().columnGroups.length, before);
  assert.equal(appScriptCallbacks().decideOutputFilePath, undefined);
});

test("a broken script reports its error and changes nothing", async () => {
  await assert.rejects(executeScript("bad.js", "export default function () { throw new Error('boom'); }"), /boom/);
  assert.equal(scripts().length, 0);
});

test("tools write into allowed folders and keep the rest for download", async () => {
  const dir = new FakeDir("Sounds");
  dir.children.set("a.wav", new FakeFile("a.wav", wav([[1, 2, 3], [1, 2, 3]])));
  fs.addDirectoryHandle(dir as unknown as FileSystemDirectoryHandle);
  const out = { puts: () => {}, print: () => {} };
  // a.wav exists, so the output is a(2).wav.
  const allowed = outputFileSystem(await fs.requestWrite(["/Sounds/a.wav"]));
  assert.equal(await toolDecodeToWav(allowed, "/Sounds/a.wav", out), "/Sounds/a(2).wav");
  assert.ok(dir.children.has("a(2).wav"));
  const readOnly = outputFileSystem(new Set());
  assert.equal(await toolDecodeToWav(readOnly, "/Sounds/a.wav", out), "/Sounds/a(3).wav");
  assert.deepEqual(readOnly.kept, ["/Sounds/a(3).wav"]);
  assert.ok(downloads().some((d) => d.path === "/Sounds/a(3).wav"));
});
