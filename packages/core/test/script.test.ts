import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryFileSystem, Converter, createScriptApi, runScriptModule, defaultScriptCallbacks, chainCallbacks, scriptToConverterCallbacks, type ScriptApi } from "../src/index.ts";
import { wav, plainParameter } from "./helpers.ts";

test("a script replaces default callbacks and can read and write audio", async () => {
  const fs = new MemoryFileSystem().set("a.bms", "#TITLE Hello\n#WAV01 hit.wav\n#00111:01\n").set("hit.wav", wav([[1000, -1000]]));
  const lines: string[] = [];
  const out = { puts: (s: string) => lines.push(s), print: (s: string) => lines.push(s) };
  const host = { fs };
  const api = createScriptApi({ fs, out, callbacks: defaultScriptCallbacks(out, host) });
  await runScriptModule(
    {
      default: (b: ScriptApi) => {
        b.callbacks.decideOutputFilePath = (c) => `rendered/${c.bmsData!.headers.get("TITLE")}.wav`;
        const previous = b.callbacks.afterOutputToFile;
        b.callbacks.afterOutputToFile = async (c) => {
          await previous?.(c);
          b.puts(`script saw ${c.outputFilePath}`);
        };
      },
    },
    api,
  );
  const converter = new Converter(plainParameter("a.bms"), host, chainCallbacks(scriptToConverterCallbacks(api.callbacks)));
  assert.ok(await converter.convert());
  assert.ok(fs.get("rendered/Hello.wav"));
  assert.ok(lines.includes("script saw rendered/Hello.wav"));

  const w = await api.readWave("hit.wav");
  w.changeVolume(0.5);
  await api.writeWav("half.wav", w);
  assert.equal(new DataView(fs.get("half.wav")!.buffer).getInt16(44, true), 500);
  const data = await api.parseBms("a.bms");
  assert.equal(data.headers.get("TITLE"), "Hello");
  assert.equal(await api.nonExistingPath("a.bms"), "a(2).bms");
});

test("a script without a default function is refused", async () => {
  const fs = new MemoryFileSystem();
  const out = { puts: () => {}, print: () => {} };
  const api = createScriptApi({ fs, out, callbacks: {} });
  await assert.rejects(runScriptModule({}, api), /default function/);
});
