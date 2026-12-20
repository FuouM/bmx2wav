// BMSON to a BMS folder: each sound slice becomes its own WAV file. A port of
// Core::BmsonConverter::ConvertToFileAndWave.
import { WORD_MAX_VALUE } from "../constants.ts";
import * as Path from "../path.ts";
import { encodeShiftJis } from "../text.ts";
import type { FileSystem } from "../fs.ts";
import { BmsData } from "../base/bms-data.ts";
import { w, type Word, wordToString } from "../base/word.ts";
import type { BmsonData, BmsonNote, BmsonSoundChannel } from "../bmson/parser.ts";
import { BmsonError } from "../bmson/errors.ts";
import { PositionConverter } from "../bmson/position.ts";
import { bpmEventsToBms, informationToHeaders, stopEventsToBms } from "../bmson/to-bms-data.ts";
import { Wave } from "../audio/wave.ts";
import { type OggDecoder, readAudio } from "../audio/wave-maker.ts";
import { encodeWav } from "../audio/wav-writer.ts";
import { wasmOggDecoder } from "../audio/ogg.ts";

interface Trim {
  channel: BmsonSoundChannel;
  start: number;
  end: number;
}

interface ObjectInfo {
  lane: number;
  notes: [BmsonSoundChannel, BmsonNote][];
  time: number;
  synthesis: Trim[];
}

/**
 * BMSON lane to BMS channel. The original mapped 2P lanes (9 to 16) to wrong channels and never
 * reached its long-note branch; this maps 1P to 11-19, 2P to 21-29 and long notes to 51-69.
 */
export function bmsonLaneToChannel(lane: number): number {
  const key = (n: number) => [0, 1, 2, 3, 4, 5, 8, 9, 6][n]!; // 1-5 keys, 6-7 are 18-19, 8 is scratch 16
  if (lane === 0) return w("01");
  if (lane >= 1 && lane <= 8) return 36 + key(lane);
  if (lane >= 9 && lane <= 16) return 72 + key(lane - 8);
  return lane;
}

export interface BmsonToBmsOptions {
  /** Folder of the .bmson; sound and image names are relative to it. */
  inputPath: string;
  /** Folder to write into (the original used "<name>_bms" next to the input). */
  outputDirectory: string;
  /** Reads the input folder. */
  source: FileSystem;
  /** Receives the written files. */
  writeFile: (path: string, data: Uint8Array) => Promise<void>;
  oggDecoder?: OggDecoder;
}

export function defaultBmsonOutputDirectory(inputPath: string): string {
  return `${Path.removeExtension(inputPath)}_bms`;
}

/** Converts and writes the folder. Returns the written paths. */
export async function convertBmsonToBms(bmson: BmsonData, o: BmsonToBmsOptions): Promise<string[]> {
  const inputDir = Path.dirname(o.inputPath);
  const bms = new BmsData();
  informationToHeaders(bmson.info, bms);
  const positions = new PositionConverter(bms, bmson);
  bpmEventsToBms(bmson, positions, bms);
  stopEventsToBms(bmson, positions, bms);
  // BGA
  const bgaIds = new Map<number, Word>();
  let bmpNumber = 0;
  for (const header of bmson.bga.header) {
    bmpNumber += 1;
    if (bmpNumber > WORD_MAX_VALUE) throw BmsonError.tooManyObjects("BgaHeader");
    bgaIds.set(header.id, bmpNumber);
    bms.bmpArray.register(bmpNumber, header.name);
  }
  for (const [events, channel] of [
    [bmson.bga.events, w("04")],
    [bmson.bga.layerEvents, w("07")],
    [bmson.bga.poorEvents, w("06")],
  ] as const) {
    for (const event of events) {
      positions.at(event.position, (bar, slot) => {
        bar.channel(channel).data[slot] = bgaIds.get(event.id) ?? 0;
      });
    }
  }

  // Objects by position and channel.
  const objects = new Map<number, Map<number, ObjectInfo>>();
  const events = new Map<number, { bpm?: number; stop?: number; notes: boolean }>();
  const event = (p: number) => {
    let e = events.get(p);
    if (e === undefined) {
      e = { notes: false };
      events.set(p, e);
    }
    return e;
  };
  const register = (channel: BmsonSoundChannel, note: BmsonNote, lane: number) => {
    let byLane = objects.get(note.position);
    if (byLane === undefined) {
      byLane = new Map();
      objects.set(note.position, byLane);
    }
    let info = byLane.get(lane);
    if (info === undefined) {
      info = { lane, notes: [], time: 0, synthesis: [] };
      byLane.set(lane, info);
    }
    info.notes.push([channel, note]);
    event(note.position).notes = true;
  };
  for (const channel of bmson.soundChannels) {
    for (const note of channel.notes) {
      let lane = bmsonLaneToChannel(note.lane);
      if (note.length !== 0 && note.lane >= 1 && note.lane <= 16) {
        lane += 4 * 36;
        register(channel, { ...note, position: note.position + note.length }, lane);
      }
      register(channel, note, lane);
    }
  }
  for (const e of bmson.bpmEvents) event(e.position).bpm = e.bpm;
  for (const e of bmson.stopEvents) {
    const ev = event(e.position);
    ev.stop = (ev.stop ?? 0) + e.duration;
  }
  const sortedPositions = [...events.keys()].sort((a, b) => a - b);

  // Times, and which slice of which sound each object plays.
  const previous = new Map<BmsonSoundChannel, { time: number; trim: Trim }>();
  {
    let bpm = bmson.info.initBpm;
    let prevPosition = 0;
    let prevTime = 0;
    const spanToTime = (span: number, b: number) => (span * ((44100 * 60) / b)) / bmson.info.resolution;
    for (const position of sortedPositions) {
      const ev = events.get(position)!;
      const current = prevTime + spanToTime(position - prevPosition, bpm);
      if (ev.notes) {
        for (const info of objects.get(position)!.values()) {
          info.time = Math.trunc(current);
          for (const [channel, note] of info.notes) {
            if (note.continuation) {
              const prev = previous.get(channel);
              if (prev === undefined) {
                throw BmsonError.contradiction("An note without a continuation flag does not exist before an note with a continuation flag.");
              }
              prev.trim.end = info.time - prev.time - 1;
              const trim: Trim = { channel, start: info.time - prev.time, end: 0 };
              info.synthesis.push(trim);
              previous.set(channel, { time: prev.time, trim });
            } else {
              const trim: Trim = { channel, start: 0, end: 0 };
              info.synthesis.push(trim);
              previous.set(channel, { time: info.time, trim });
            }
          }
        }
      }
      if (ev.bpm !== undefined) bpm = ev.bpm;
      prevTime = current;
      if (ev.stop !== undefined) prevTime += spanToTime(ev.stop, bpm);
      prevPosition = position;
    }
  }

  // One WAV per distinct slice mix (the original compared these by pointer, so never shared one).
  const decoder = o.oggDecoder ?? wasmOggDecoder;
  const sources = new Map<BmsonSoundChannel, Wave>();
  const made = new Map<string, { number: Word; wave: Wave; name: string }>();
  let waveNumber = 0;
  const nameOf = (s: Trim[]) => s.map((t) => `${t.channel.name}-${t.start}-${t.end}`).join("+");
  const loadSource = async (channel: BmsonSoundChannel): Promise<Wave> => {
    let wave = sources.get(channel);
    if (wave !== undefined) return wave;
    let path = Path.join(inputDir, channel.name);
    if (!path.toLowerCase().endsWith(".ogg") && !(await o.source.exists(path))) path = Path.changeExtension(path, "ogg");
    wave = await readAudio(await o.source.readFile(path), path, decoder);
    sources.set(channel, wave);
    return wave;
  };
  for (const position of sortedPositions) {
    const ev = events.get(position)!;
    if (!ev.notes) continue;
    const pending: [ObjectInfo, string][] = [];
    for (const info of objects.get(position)!.values()) {
      const key = nameOf(info.synthesis);
      if (!made.has(key)) {
        waveNumber += 1;
        if (waveNumber > WORD_MAX_VALUE) throw BmsonError.tooManyObjects("SoundChannel");
        const wave = new Wave();
        for (const trim of info.synthesis) {
          const piece = (await loadSource(trim.channel)).clone();
          const end = trim.end === 0 ? piece.length : trim.end;
          // A continuation after the sound has ended is silence (the original stopped with an internal error).
          if (trim.start > end) continue;
          piece.trim(trim.start, end);
          wave.mixinAt(0, piece);
        }
        made.set(key, { number: waveNumber, wave, name: `${key}.wav` });
      }
      pending.push([info, key]);
    }
    positions.at(position, (bar, slot) => {
      for (const [info, key] of pending) bar.channel(info.lane).data[slot] = made.get(key)!.number;
    });
  }

  const written: string[] = [];
  const write = async (name: string, data: Uint8Array) => {
    const path = Path.join(o.outputDirectory, name);
    await o.writeFile(path, data);
    written.push(path);
  };
  for (const { number, wave, name } of made.values()) {
    await write(name, encodeWav(wave));
    bms.wavArray.register(number, name);
    bms.headers.set(`WAV${wordToString(number)}`, name);
  }
  const base = Path.removeExtension(Path.basename(o.inputPath));
  await write(`${base}.bms`, encodeShiftJis(bms.convertToFileFormat()));
  const copy = async (target: string) => {
    if (target === "") return;
    const from = Path.join(inputDir, Path.basename(target));
    if (!(await o.source.exists(from))) return;
    await write(Path.basename(target), await o.source.readFile(from));
  };
  const info = bmson.info;
  for (const f of [info.backImage, info.eyecatchImage, info.bannerImage, info.previewMusic]) await copy(f);
  for (const h of bmson.bga.header) await copy(h.name);
  return written;
}
