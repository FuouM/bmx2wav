// Stem export: which part of the mix each played object goes to.
//
// A BMS file says where each sound is placed (the channel: background, a player's key, a long note)
// and which file it is (#WAV), but nothing about what instrument a sound is. So every grouping here
// is either exact about the chart's own structure (Keys, Players, Lanes) or a guess from the file
// names or from how the sounds themselves sound (FileNames, Sounds). See docs/stems.md.
import type { BmsData } from "../base/bms-data.ts";
import { ChannelKind } from "../base/channel.ts";
import { type Word, w, wordToString } from "../base/word.ts";
import type { Wave } from "../audio/wave.ts";

export const StemMode = {
  /** No stems: only the full mix is written. */
  None: 0,
  /** Background (channel 01) and every player key, 1P and 2P together. */
  Keys: 1,
  /** Background, 1P keys and 2P keys. */
  Players: 2,
  /** Background and one stem per key lane (scratch, key 1 to 7, and so on) of each player. */
  Lanes: 3,
  /** Grouped by the #WAV file names, with numbers and note names taken off (kick01, kick02 to "kick"). */
  FileNames: 4,
  /** Grouped by how the sounds sound: length, brightness, noisiness, attack. A guess, not instruments. */
  Sounds: 5,
} as const;
export type StemMode = (typeof StemMode)[keyof typeof StemMode];
export const STEM_MODE_NAMES = ["None", "Keys", "Players", "Lanes", "FileNames", "Sounds"] as const;

export function stemModeToString(mode: number): string {
  return STEM_MODE_NAMES[mode] ?? String(mode);
}

export function stemModeFromString(name: string): StemMode | undefined {
  const i = STEM_MODE_NAMES.findIndex((n) => n.toLowerCase() === name.trim().toLowerCase());
  return i < 0 ? undefined : (i as StemMode);
}

/** Sound groups for StemMode.Sounds when none is set. */
export const DEFAULT_STEM_SOUND_GROUPS = 6;
/** File-name groups beyond this many are put together in "other". */
export const MAX_FILE_NAME_STEMS = 24;

export interface StemPlan {
  /** File-safe stem names, in output order. */
  readonly names: readonly string[];
  /** The stem index of an object on a played channel, or -1 for none (the object makes no sound). */
  stemOf(channel: Word, object: Word): number;
}

export interface StemPlanInput {
  mode: StemMode;
  bmsData: BmsData;
  /** The loaded sounds by #WAV number (Sounds mode reads them). */
  waveTable: ReadonlyMap<Word, Wave>;
  /** The input path: a .pms file names its nine buttons b1 to b9. */
  inputPath?: string;
  /** Group count for Sounds mode. */
  soundGroups?: number;
}

/** Makes a name safe for a file name: lower case letters, digits and hyphens. */
export function stemSafeName(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s === "" ? "stem" : s;
}

/** The plan for a mode, or undefined for StemMode.None. */
export function planStems(input: StemPlanInput): StemPlan | undefined {
  switch (input.mode) {
    case StemMode.Keys:
      return channelPlan(input.bmsData, () => "keys");
    case StemMode.Players:
      return channelPlan(input.bmsData, (ch) => (ChannelKind.isFirstPlayerNote(ch) ? "1p" : "2p"));
    case StemMode.Lanes: {
      const pms = (input.inputPath ?? "").toLowerCase().endsWith(".pms");
      return channelPlan(input.bmsData, (ch) => laneName(ch, pms));
    }
    case StemMode.FileNames:
      return fileNamePlan(input.bmsData);
    case StemMode.Sounds:
      return soundPlan(input.bmsData, input.waveTable, input.soundGroups ?? DEFAULT_STEM_SOUND_GROUPS);
    default:
      return undefined;
  }
}

/** Every object on a played channel of the chart, as channel and object number. */
function* playedObjects(data: BmsData): Generator<[Word, Word]> {
  for (const bar of data.bars) {
    for (const channel of bar) {
      if (!channel.isShouldPlay) continue;
      for (const value of channel.data) if (value !== 0) yield [channel.number, value];
    }
  }
}

/** Long note channels 5x / 6x belong to the lane of 1x / 2x. */
function noteChannel(ch: Word): Word {
  if (ChannelKind.isLongNote(ch)) return ch - (w("51") - w("11"));
  return ch;
}

/** "scratch", "key1" ... "key7", "pedal" for BMS / BME; "b1" ... "b9" for PMS. */
export function laneName(channel: Word, pms = false): string {
  const ch = noteChannel(channel);
  const side = ChannelKind.isFirstPlayerNote(ch) ? 1 : 2;
  const lane = wordToString(ch)[1]!;
  if (pms) {
    const button = side === 1 ? "12345".indexOf(lane) + 1 : "2345".indexOf(lane) + 6;
    if (button >= 1 && (side === 1 || button >= 6)) return `b${button}`;
  }
  const names: Record<string, string> = { "1": "key1", "2": "key2", "3": "key3", "4": "key4", "5": "key5", "6": "scratch", "7": "pedal", "8": "key6", "9": "key7" };
  return `${side}p-${names[lane] ?? `lane${lane.toLowerCase()}`}`;
}

/** Background plus stems named by channel, in the order they are first listed (1P before 2P, lane order). */
function channelPlan(data: BmsData, nameOf: (channel: Word) => string): StemPlan {
  const used = new Set<Word>();
  let hasBgm = false;
  for (const [ch] of playedObjects(data)) {
    if (ch === w("01")) hasBgm = true;
    else used.add(noteChannel(ch));
  }
  const names: string[] = hasBgm ? ["bgm"] : [];
  const index = new Map<string, number>();
  if (hasBgm) index.set("bgm", 0);
  // 1P lanes 1-5, scratch, pedal, 6, 7, then 2P: sorting by channel number gives 11..19, 21..29.
  for (const ch of [...used].sort((a, b) => a - b)) {
    const name = nameOf(ch);
    if (!index.has(name)) {
      index.set(name, names.length);
      names.push(name);
    }
  }
  const byChannel = new Map<Word, number>();
  return {
    names,
    stemOf(channel) {
      if (channel === w("01")) return hasBgm ? 0 : -1;
      const ch = noteChannel(channel);
      let i = byChannel.get(ch);
      if (i === undefined) {
        i = index.get(nameOf(ch)) ?? -1;
        byChannel.set(ch, i);
      }
      return i;
    },
  };
}

/** "kick_01.wav" -> "kick", "Piano C#4.ogg" -> "piano", "18066\\0001.wav" -> "" (nothing left). */
export function fileNameGroup(filename: string): string {
  let s = filename.split(/[\\/]/).pop() ?? "";
  s = s.replace(/\.[^.]*$/, "").toLowerCase();
  for (let i = 0; i < 3; i += 1) {
    s = s
      .replace(/[\s_\-.]*[a-g](?:#|s|b)?-?\d$/, "") // a note name at the end: c4, c#4, db-1
      .replace(/[\s_\-.()[\]]*\d+[a-z]?$/, "") // a number, maybe with a letter: 01, 12b
      .replace(/[\s_\-.()[\]]+$/, "");
  }
  const name = stemSafeName(s);
  // What is left of a numbered name ("0001", "00CY" from a converter's base-36 numbering) says nothing.
  if (name === "stem" || !/[a-z].*[a-z]/.test(name) || /^\d[0-9a-z]{0,3}$/.test(name)) return "";
  return name;
}

function fileNamePlan(data: BmsData): StemPlan {
  const count = new Map<string, number>();
  const groupOf = new Map<Word, string>();
  for (const [, value] of playedObjects(data)) {
    let g = groupOf.get(value);
    if (g === undefined) {
      const file = data.wavArray.get(value);
      g = file === undefined ? "" : fileNameGroup(file);
      groupOf.set(value, g);
    }
    count.set(g, (count.get(g) ?? 0) + 1);
  }
  // Most used first; the long tail and the nameless go to "other".
  const ranked = [...count.entries()].filter(([g]) => g !== "" && g !== "other").sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const kept = ranked.slice(0, MAX_FILE_NAME_STEMS - 1).map(([g]) => g);
  const needOther = ranked.length > kept.length || count.has("") || count.has("other");
  const names = needOther ? [...kept, "other"] : kept;
  const index = new Map(names.map((n, i) => [n, i] as const));
  const otherIndex = needOther ? names.length - 1 : -1;
  return {
    names,
    stemOf(_channel, object) {
      return index.get(groupOf.get(object) ?? "") ?? otherIndex;
    },
  };
}

/** What Sounds mode measures for one sound. */
export interface SoundFeatures {
  /** Seconds. */
  duration: number;
  /** Spectral centroid in Hz (brightness). */
  centroid: number;
  /** Zero crossings per second (noisiness). */
  zeroCrossingRate: number;
  /** Seconds from the start to the loudest sample. */
  attack: number;
  /** Level of the second half against the first half of the sound (how much it fades). */
  sustain: number;
  /** RMS level, 0 to 1. */
  level: number;
}

const ANALYSIS_SECONDS = 1.0;
const FFT_SIZE = 1024;

/** Measures a sound (its first second for the spectrum and level shape). */
export function soundFeatures(wave: Wave): SoundFeatures | undefined {
  const total = wave.positiveLength;
  if (total === 0) return undefined;
  const rate = wave.sampleRate;
  const n = Math.min(total, Math.round(ANALYSIS_SECONDS * rate));
  const mono = new Float64Array(n);
  let peak = 0;
  let peakAt = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i += 1) {
    const v = (wave.left(i) + wave.right(i)) / 2 / 2147483648;
    mono[i] = v;
    const a = Math.abs(v);
    if (a > peak) {
      peak = a;
      peakAt = i;
    }
    sumSq += v * v;
  }
  if (peak === 0) return undefined;
  let crossings = 0;
  for (let i = 1; i < n; i += 1) if (mono[i - 1]! < 0 !== mono[i]! < 0) crossings += 1;
  const half = Math.max(1, Math.floor(n / 2));
  let first = 0;
  let second = 0;
  for (let i = 0; i < half; i += 1) first += mono[i]! * mono[i]!;
  for (let i = half; i < n; i += 1) second += mono[i]! * mono[i]!;
  return {
    duration: total / rate,
    centroid: spectralCentroid(mono, rate),
    zeroCrossingRate: (crossings / n) * rate,
    attack: peakAt / rate,
    sustain: first === 0 ? 0 : Math.sqrt(second / Math.max(1, n - half) / (first / half)),
    level: Math.sqrt(sumSq / n),
  };
}

/** Power-weighted mean frequency over Hann-windowed frames. */
function spectralCentroid(mono: Float64Array, rate: number): number {
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const power = new Float64Array(FFT_SIZE / 2);
  const frames = Math.max(1, Math.floor(mono.length / FFT_SIZE));
  for (let f = 0; f < frames; f += 1) {
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < FFT_SIZE; i += 1) {
      const v = mono[f * FFT_SIZE + i] ?? 0;
      re[i] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
    }
    fft(re, im);
    for (let k = 0; k < FFT_SIZE / 2; k += 1) power[k] = power[k]! + re[k]! * re[k]! + im[k]! * im[k]!;
  }
  let num = 0;
  let den = 0;
  for (let k = 1; k < FFT_SIZE / 2; k += 1) {
    num += power[k]! * ((k * rate) / FFT_SIZE);
    den += power[k]!;
  }
  return den === 0 ? 0 : num / den;
}

/** In-place radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** The vector k-means works on: logs so that a doubling counts the same everywhere. */
function featureVector(f: SoundFeatures): number[] {
  return [
    Math.log(f.duration + 0.01),
    Math.log(f.centroid + 20),
    Math.log(f.zeroCrossingRate + 20),
    Math.log(f.attack + 0.002),
    Math.log(f.sustain + 0.01),
  ];
}

/** Groups vectors with k-means (k-means++ start from a fixed seed, so the same chart always groups the same). */
export function kMeans(points: readonly number[][], k: number, seed = 1, restarts = 4, iterations = 50): number[] {
  const n = points.length;
  if (n === 0) return [];
  k = Math.max(1, Math.min(k, n));
  let rand = seed >>> 0 || 1;
  const random = () => {
    rand = (Math.imul(rand, 1664525) + 1013904223) >>> 0;
    return rand / 4294967296;
  };
  const dist = (a: readonly number[], b: readonly number[]) => a.reduce((s, v, i) => s + (v - b[i]!) ** 2, 0);
  let best: number[] = new Array<number>(n).fill(0);
  let bestCost = Infinity;
  for (let r = 0; r < restarts; r += 1) {
    const centers: number[][] = [points[Math.floor(random() * n)]!.slice()];
    while (centers.length < k) {
      const d = points.map((p) => Math.min(...centers.map((c) => dist(p, c))));
      const sum = d.reduce((a, b) => a + b, 0);
      if (sum === 0) break;
      let pick = random() * sum;
      let i = 0;
      while (i < n - 1 && pick > d[i]!) pick -= d[i++]!;
      centers.push(points[i]!.slice());
    }
    const assign = new Array<number>(n).fill(0);
    for (let it = 0; it < iterations; it += 1) {
      let changed = false;
      for (let i = 0; i < n; i += 1) {
        let bi = 0;
        let bd = Infinity;
        for (let c = 0; c < centers.length; c += 1) {
          const dd = dist(points[i]!, centers[c]!);
          if (dd < bd) {
            bd = dd;
            bi = c;
          }
        }
        if (assign[i] !== bi) {
          assign[i] = bi;
          changed = true;
        }
      }
      for (let c = 0; c < centers.length; c += 1) {
        const members = points.filter((_, i) => assign[i] === c);
        if (members.length === 0) continue;
        centers[c] = members[0]!.map((_, d) => members.reduce((s, m) => s + m[d]!, 0) / members.length);
      }
      if (!changed && it > 0) break;
    }
    const cost = points.reduce((s, p, i) => s + dist(p, centers[assign[i]!]!), 0);
    if (cost < bestCost) {
      bestCost = cost;
      best = assign.slice();
    }
  }
  return best;
}

/** A plain-words name for a group's typical sound: "low-hit", "high-noise", "mid-long" and so on. */
export function describeSound(f: SoundFeatures): string {
  const pitch = f.centroid < 400 ? "low" : f.centroid < 2500 ? "mid" : "high";
  const noisy = f.zeroCrossingRate > 6000 && f.centroid > 2500;
  const length = f.duration < 0.3 ? "hit" : f.duration < 1.5 ? "note" : "long";
  return noisy ? `${pitch}-noise-${length}` : `${pitch}-${length}`;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s[Math.floor(s.length / 2)]!;
}

function soundPlan(data: BmsData, waveTable: ReadonlyMap<Word, Wave>, groups: number): StemPlan {
  const used = new Set<Word>();
  for (const [, value] of playedObjects(data)) used.add(value);
  const ids: Word[] = [];
  const features: SoundFeatures[] = [];
  for (const id of [...used].sort((a, b) => a - b)) {
    const wave = waveTable.get(id);
    const f = wave === undefined ? undefined : soundFeatures(wave);
    if (f === undefined) continue;
    ids.push(id);
    features.push(f);
  }
  const vectors = features.map(featureVector);
  // Each feature scaled to unit spread, so no one measure decides alone.
  const dims = vectors[0]?.length ?? 0;
  for (let d = 0; d < dims; d += 1) {
    const mean = vectors.reduce((s, v) => s + v[d]!, 0) / vectors.length;
    const sd = Math.sqrt(vectors.reduce((s, v) => s + (v[d]! - mean) ** 2, 0) / vectors.length) || 1;
    for (const v of vectors) v[d] = (v[d]! - mean) / sd;
  }
  const assign = kMeans(vectors, Math.max(1, Math.floor(groups)));
  const clusterCount = assign.length === 0 ? 0 : Math.max(...assign) + 1;
  // Name each group by its typical (median) sound; order groups from low to high brightness.
  const typical = Array.from({ length: clusterCount }, (_, c) => {
    const m = features.filter((_, i) => assign[i] === c);
    return {
      cluster: c,
      size: m.length,
      f: {
        duration: median(m.map((x) => x.duration)),
        centroid: median(m.map((x) => x.centroid)),
        zeroCrossingRate: median(m.map((x) => x.zeroCrossingRate)),
        attack: median(m.map((x) => x.attack)),
        sustain: median(m.map((x) => x.sustain)),
        level: median(m.map((x) => x.level)),
      },
    };
  })
    .filter((g) => g.size > 0)
    .sort((a, b) => a.f.centroid - b.f.centroid);
  const names: string[] = [];
  const clusterToStem = new Map<number, number>();
  const seen = new Map<string, number>();
  for (const g of typical) {
    const base = describeSound(g.f);
    const k = (seen.get(base) ?? 0) + 1;
    seen.set(base, k);
    clusterToStem.set(g.cluster, names.length);
    names.push(k === 1 ? base : `${base}-${k}`);
  }
  // A name used more than once gets "-1" on its first stem too, so the set reads evenly.
  for (const [base, k] of seen) {
    if (k > 1) {
      const i = names.indexOf(base);
      if (i >= 0) names[i] = `${base}-1`;
    }
  }
  const stemById = new Map<Word, number>();
  ids.forEach((id, i) => stemById.set(id, clusterToStem.get(assign[i]!) ?? -1));
  return {
    names,
    stemOf(_channel, object) {
      return stemById.get(object) ?? -1;
    },
  };
}
