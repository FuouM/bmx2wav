import { BAR_MAX_COUNT, BAR_MAX_VALUE, ErrorLevel, WORD_MAX_COUNT } from "../constants.ts";
import { numberToString, parseDouble, parseInteger, sprintf } from "../format.ts";
import { Bar } from "./bar.ts";
import { ChannelKind } from "./channel.ts";
import { RegisterArray } from "./register-array.ts";
import { type Word, w, wordToString } from "./word.ts";

/** A parsed chart. Header keys are upper case. */
export class BmsData {
  readonly headers = new Map<string, string>();
  readonly wavArray = new RegisterArray("WAV");
  readonly bmpArray = new RegisterArray("BMP");
  readonly extendedBpmArray = new RegisterArray("BPM");
  readonly stopSequenceArray = new RegisterArray("STOP");
  readonly bars: Bar[] = Array.from({ length: BAR_MAX_COUNT }, () => new Bar());
  path = "";
  mostSeriousErrorLevel: ErrorLevel = ErrorLevel.None;
  hasRandomStatement = false;

  barNumberLastObjectExists(): number {
    for (let i = BAR_MAX_VALUE; i > 0; i -= 1) {
      if (this.bars[i]!.containsAnyObject()) return i;
    }
    return 0;
  }

  objectCount(): number {
    return this.objectCountOf(() => true);
  }

  /** Counts objects in the channels `shouldCount` accepts. Bar 000 is not counted, as in the original. */
  objectCountOf(shouldCount: (channel: Word) => boolean): number {
    let sum = 0;
    for (let i = BAR_MAX_VALUE; i > 0; i -= 1) sum += this.bars[i]!.objectCountOf(shouldCount);
    return sum;
  }

  objectCountOf1P(): number {
    return this.objectCountOf(ChannelKind.isFirstPlayerNote);
  }

  objectCountOf2P(): number {
    return this.objectCountOf(ChannelKind.isSecondPlayerNote);
  }

  maxResolution(): number {
    return this.bars[this.barNumberOfMaxResolution()]!.resolution;
  }

  barNumberOfMaxResolution(): number {
    let max = 0;
    for (let i = 1; i < this.bars.length; i += 1) {
      if (this.bars[i]!.resolution > this.bars[max]!.resolution) max = i;
    }
    return max;
  }

  /** Playing time in seconds, or undefined when a BPM or STOP value cannot be read. */
  calculatePlayingTime(): number | undefined {
    let sum = 0;
    let bpm = 120.0;
    const bpmHeader = this.headers.get("BPM");
    if (bpmHeader !== undefined) {
      const v = parseDouble(bpmHeader);
      if (v === undefined || v === 0) return undefined;
      bpm = v;
    }
    const extended = new Map<Word, number>();
    const stops = new Map<Word, number>();
    for (let i = 0; i < WORD_MAX_COUNT; i += 1) {
      const b = this.extendedBpmArray.get(i);
      if (b !== undefined) {
        const v = parseDouble(b);
        if (v === undefined || v === 0) return undefined;
        extended.set(i, v);
      }
      const s = this.stopSequenceArray.get(i);
      if (s !== undefined) {
        const v = parseInteger(s);
        if (v === undefined) return undefined;
        stops.set(i, v);
      }
    }
    const endBar = this.barNumberLastObjectExists();
    for (let barNumber = 0; barNumber <= endBar; barNumber += 1) {
      const bar = this.bars[barNumber]!;
      for (let position = 0; position < bar.resolution; position += 1) {
        let stop = 0;
        for (const channel of bar) {
          const value = channel.data[position]!;
          if (value === 0) continue;
          if (channel.isBpmChange) {
            const v = parseInteger(wordToString(value), 16);
            if (v === undefined) return undefined;
            bpm = v;
          } else if (channel.isExtendedBpmChange) {
            const v = extended.get(value);
            if (v === undefined) return undefined;
            bpm = v;
          } else if (channel.isStopSequence) {
            const v = stops.get(value);
            if (v === undefined) return undefined;
            stop = v;
          }
        }
        sum += (60.0 / bpm / (bar.resolution / 4.0)) * bar.ratio;
        if (stop !== 0) sum += (60.0 / bpm) * ((stop / 192.0) * 4.0);
      }
    }
    return sum;
  }

  /** Writes the chart back as BMS text (used when converting BMSON to BMS). */
  convertToFileFormat(): string {
    const lines: string[] = [];
    const add = (s: string) => lines.push(s);
    const addHeader = (key: string, value: string) => add(`#${key} ${value}`);
    const headers = new Map(this.headers);
    for (const array of [this.wavArray, this.bmpArray, this.extendedBpmArray, this.stopSequenceArray]) {
      for (let i = 0; i < WORD_MAX_COUNT; i += 1) headers.delete(array.name + wordToString(i));
    }
    const take = (key: string) => {
      const v = headers.get(key);
      if (v !== undefined) {
        addHeader(key, v);
        headers.delete(key);
      }
    };
    add("");
    add("*--- HEADER");
    for (const key of ["PLAYER", "GENRE", "TITLE", "ARTIST", "BPM", "PLAYLEVEL", "RANK", "TOTAL", "STAGEFILE"]) take(key);
    add("");
    for (const [key, value] of headers) addHeader(key, value);
    add("");
    for (const array of [this.wavArray, this.bmpArray, this.extendedBpmArray, this.stopSequenceArray]) {
      for (let i = 0; i < WORD_MAX_COUNT; i += 1) {
        const v = array.get(i);
        if (v !== undefined) addHeader(array.name + wordToString(i), v);
      }
      add("");
    }
    this.bars.forEach((bar, barNumber) => {
      if (bar.isEmpty()) return;
      const prefix = (channel: Word) => sprintf("#%03d%s:", barNumber, wordToString(channel));
      if (bar.ratio !== 1.0) add(prefix(w("02")) + numberToString(bar.ratio));
      for (const channel of bar) {
        const copy = channel.clone();
        copy.safetyShrink();
        add(prefix(copy.number) + copy.toString());
      }
      add("");
    });
    return lines.map((l) => `${l}\n`).join("");
  }
}
