import { test } from "node:test";
import assert from "node:assert/strict";
import { Parser, ErrorLevel, w, buildRandomTree, checkRandomly, applyRandomTree, type BmsDescriptionError, IfBlock } from "../src/index.ts";

async function parse(text: string, options = {}, random?: (max: number) => number) {
  const errors: BmsDescriptionError[] = [];
  const parser = new Parser(options, { error: (e) => void errors.push(e) });
  if (random) parser.random = random;
  const data = await parser.parseText(text, "test.bms");
  return { data, errors, parser };
}

test("headers, definitions and channels", async () => {
  const { data, errors } = await parse(
    ["#TITLE  Song A", "#bpm 150", "#WAV01 kick.wav", "#wav0z snare.ogg", "#00111:0100", "#00111:0000000Z", "#00102:0.75", "*comment"].join("\r\n"),
  );
  assert.equal(data.headers.get("TITLE"), "Song A");
  assert.equal(data.headers.get("BPM"), "150");
  assert.equal(data.wavArray.get(1), "kick.wav");
  assert.equal(data.wavArray.get(35), "snare.ogg");
  const bar = data.bars[1]!;
  assert.equal(bar.resolution, 4);
  assert.equal(bar.ratio, 0.75);
  assert.deepEqual([...bar.channel(w("11")).data], [1, 0, 0, 35]);
  assert.equal(errors.length, 0);
  assert.equal(data.objectCount(), 2);
  assert.equal(data.objectCountOf1P(), 2);
});

test("channel 01 lines each make a BGM channel", async () => {
  const { data } = await parse("#WAV01 a.wav\n#WAV02 b.wav\n#00101:01\n#00101:0002\n");
  assert.equal(data.bars[1]!.bgmChannels.length, 2);
  assert.equal(data.bars[1]!.resolution, 2);
});

test("errors carry the line and the original's levels", async () => {
  const { data, errors } = await parse("#TITLE a\n#TITLE b\n#WAV01 a.wav\n#WAV02 b.wav\n#00111:0103\n#0011:01\n#00111:0\n");
  const kinds = errors.map((e) => [e.kind, e.line.number, e.errorLevel]);
  assert.deepEqual(kinds, [
    ["InvalidChannelOrHeaderSyntax", 6, ErrorLevel.NeedFix],
    ["InvalidObjectExpression", 7, ErrorLevel.NeedFix],
    ["HeaderCollision", 2, ErrorLevel.NeedFix],
    ["UndefinedObjectUsed", 5, ErrorLevel.NeedFix],
    ["DefinedObjectNotUsed", 4, ErrorLevel.NeedFix],
  ]);
  assert.equal(data.mostSeriousErrorLevel, ErrorLevel.NeedFix);
  assert.match(errors[2]!.message, /TITLE is collided/);
});

test("#RANDOM picks one #IF block", async () => {
  const text = "#WAV01 a.wav\n#WAV02 b.wav\n#RANDOM 2\n#IF 1\n#00111:01\n#ENDIF\n#IF 2\n#00111:02\n#ENDIF\n#ENDRANDOM\n";
  for (const roll of [1, 2]) {
    const { data } = await parse(text, {}, () => roll);
    assert.deepEqual([...data.bars[1]!.channel(w("11")).data], [roll]);
    assert.ok(data.hasRandomStatement);
  }
});

test("random statement tree: roll and force blocks", async () => {
  const text = "#WAV01 a.wav\n#WAV02 b.wav\n#RANDOM 2\n#IF 1\n#00111:01\n#ENDIF\n#IF 2\n#00111:02\n#ENDIF\n#ENDRANDOM\n";
  const parser = new Parser();
  parser.callbacks.randomAnalysisComplete = (p) => {
    const tree = buildRandomTree(p.frame.root);
    assert.deepEqual(
      tree.map((n) => n.title),
      ["3 : #RANDOM 2", "4 : #IF 1  ~  6 : #ENDIF", "7 : #IF 2  ~  9 : #ENDIF", "10 : #ENDRANDOM"],
    );
    checkRandomly(tree, () => 2);
    assert.deepEqual(
      tree.map((n) => n.checked),
      [true, false, true, true],
    );
    tree[1]!.checked = true;
    applyRandomTree(tree);
    assert.equal((tree[1]!.statement as IfBlock).evaluation, "MustApply");
  };
  const data = await parser.parseText(text);
  // Both blocks applied: the second line collides with the first.
  assert.deepEqual([...data.bars[1]!.channel(w("11")).data], [2]);
});

test("ignoring BGA lines through the callbacks", async () => {
  const parser = new Parser({}, { headerDetected: (key, p) => p.frame.bmsData.bmpArray.canApply(key), channelNumberDetected: (n) => n === 4 });
  const data = await parser.parseText("#BMP01 a.bmp\n#00104:01\n");
  assert.equal(data.bmpArray.existCount(), 0);
  assert.ok(data.bars[1]!.isEmpty());
});

test("resolution limit aborts parsing", async () => {
  const { errors } = await parse("#WAV01 a\n#00111:" + "01".repeat(7) + "\n#00111:" + "01".repeat(11) + "\n", { barResolutionMax: 50 });
  assert.equal(errors.at(-1)!.kind, "ResolutionExceededLimit");
});

test("playing time", async () => {
  const { data } = await parse("#BPM 120\n#WAV01 a\n#00211:01\n#BPM01 240\n#00108:01\n#STOP01 192\n#00109:01\n");
  // Bar 0: 2 s at 120. Bar 1: BPM 240 and a 4-beat stop at its start: 1 s + 1 s. Bar 2: 1 s.
  assert.equal(data.calculatePlayingTime(), 5);
});
