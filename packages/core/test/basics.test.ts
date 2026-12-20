import { test } from "node:test";
import assert from "node:assert/strict";
import { word, wordToString, sprintf, formatG, parseInteger, parseDouble, Path, translateTemplatePath, BmsData, parameterFromIni, parameterToIni, defaultParameter, NormalizeKind, ErrorLevel, encodeShiftJis, decodeText, lcm } from "../src/index.ts";

test("words", () => {
  assert.equal(word("00"), 0);
  assert.equal(word("ZZ"), 1295);
  assert.equal(word("1z"), 71);
  assert.equal(wordToString(71), "1Z");
  assert.throws(() => word("0!"));
});

test("sprintf and %g", () => {
  assert.equal(sprintf("%03d%s:", 7, "11"), "00711:");
  assert.equal(sprintf("%.2f sec", 1.005), "1.00 sec");
  assert.equal(sprintf("%d:%02d", 3, 5), "3:05");
  assert.equal(sprintf("'%c'", "x"), "'x'");
  assert.equal(formatG(133.33333333), "133.333");
  assert.equal(formatG(0.75), "0.75");
  assert.equal(formatG(1500000), "1.5e+06");
  assert.equal(formatG(120), "120");
});

test("number parsing like strtol / strtod", () => {
  assert.equal(parseInteger(" 12"), 12);
  assert.equal(parseInteger("12 "), undefined);
  assert.equal(parseInteger("1.5"), undefined);
  assert.equal(parseInteger("FF", 16), 255);
  assert.equal(parseInteger("0Z", 16), undefined);
  assert.equal(parseDouble("150.5"), 150.5);
  assert.equal(parseDouble("1e2"), 100);
  assert.equal(parseDouble("abc"), undefined);
  assert.equal(lcm(4, 6), 12);
});

test("paths", () => {
  assert.equal(Path.dirname("C:\\bms\\song\\a.bme"), "C:\\bms\\song");
  assert.equal(Path.basename("songs/a/b.bms"), "b.bms");
  assert.equal(Path.changeExtension("a/b.wav", "ogg"), "a/b.ogg");
  assert.equal(Path.changeExtension("a/b", "wav"), "a/b.wav");
  assert.equal(Path.join("C:\\x", "y.wav"), "C:\\x\\y.wav");
  assert.equal(Path.join("x/y", "sub\\z.wav"), "x/y/sub\\z.wav");
  assert.ok(Path.samePath("A\\b.WAV", "a/B.wav"));
  assert.equal(Path.removeInvalidPathCharacters('C:\\a?b*"c<>|.wav'), "C:\\abc.wav");
});

test("output template", () => {
  const data = new BmsData();
  data.headers.set("TITLE", "Song/Name");
  const tr = (template: string, ogg = false) => translateTemplatePath({ template, inputPath: "C:\\bms\\song\\a.bme", outputAsOgg: ogg, bmsData: data });
  assert.equal(tr("%change_auto_extension%{%input%}%"), "C:\\bms\\song\\a.wav");
  assert.equal(tr("%change_auto_extension%{%input%}%", true), "C:\\bms\\song\\a.ogg");
  assert.equal(tr('%dirname%{%input%}%\\%header%("title").%auto_extension%'), "C:\\bms\\song\\Song/Name.wav");
  assert.equal(tr("%basename%{%remove_extension%{%input%}%}%"), "a");
  assert.equal(tr("100% sure"), "100% sure");
  assert.equal(tr("%unknown%{x}%"), "%unknown%{x}%");
  assert.equal(tr("%header%"), "%header%");
  assert.equal(tr("%basename%{unclosed"), "%basename%{unclosed");
  assert.equal(translateTemplatePath({ template: '%header%("TITLE")', inputPath: "", outputAsOgg: false }), "VALUE_TITLE");
  assert.equal(translateTemplatePath({ template: '%header%("TITLE")', inputPath: "", outputAsOgg: false, bmsData: data, sanitizeHeaderSeparators: true }), "SongName");
});

test("INI round trip in the original's format", () => {
  const p = { ...defaultParameter(), name: "My settings", normalizeKind: NormalizeKind.Peak, delayAbortErrorLevel: ErrorLevel.NeedFix, oggBaseQuality: 0.7, volume: 80 };
  const ini = parameterToIni(p);
  assert.match(ini, /^\[ConvertParameter\]\r\n/);
  assert.match(ini, /NormalizeKind=Peak/);
  assert.match(ini, /DelayAbortErrorLevel=NeedFix/);
  const back = parameterFromIni(ini);
  assert.deepEqual(back, p);
  const legacy = parameterFromIni("[ConvertParameter]\nOutputAsOgg=1\nBarResolutionMax=-1\nVolume=abc\n");
  assert.equal(legacy.outputAsOgg, true);
  assert.equal(legacy.barResolutionMax, 4294967295);
  assert.equal(legacy.volume, 100);
});

test("Shift_JIS round trip", () => {
  const text = "#TITLE 音楽 テスト ｶﾅ\n";
  assert.equal(decodeText(encodeShiftJis(text)), text);
});
