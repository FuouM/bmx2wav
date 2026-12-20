import { t } from "../i18n/index.ts";
import { decodeText } from "../text.ts";
import { parseDouble } from "../format.ts";
import { type JsonNode, type JsonType, JsonSyntaxError, parseJson } from "./json.ts";

export interface BmsonInformation {
  title: string;
  subTitle: string;
  artist: string;
  subArtists: string[];
  genre: string;
  modeHint: string;
  chartName: string;
  level: number;
  initBpm: number;
  judgeRank: number;
  total: number;
  backImage: string;
  eyecatchImage: string;
  bannerImage: string;
  previewMusic: string;
  resolution: number;
}

export interface BmsonNote {
  lane: number;
  position: number;
  length: number;
  continuation: boolean;
}

export interface BmsonSoundChannel {
  name: string;
  notes: BmsonNote[];
}

export interface BmsonData {
  version: string;
  info: BmsonInformation;
  lines: { position: number }[];
  bpmEvents: { position: number; bpm: number }[];
  stopEvents: { position: number; duration: number }[];
  soundChannels: BmsonSoundChannel[];
  bga: {
    header: { id: number; name: string }[];
    events: { position: number; id: number }[];
    layerEvents: { position: number; id: number }[];
    poorEvents: { position: number; id: number }[];
  };
}

/** A BMSON description error: bad JSON or a missing or mistyped key. */
export class BmsonDescriptionError extends Error {
  readonly line: number;
  constructor(message: string, line: number) {
    super(message);
    this.line = line;
    this.name = "BmsonDescriptionError";
  }
}

const u64 = (n: number): number => (n < 0 ? 0 : Math.trunc(n));

class Reader {
  get(table: JsonNode, key: string): JsonNode {
    const map = this.as(table, "HashTable");
    const v = map.get(key);
    if (v === undefined) throw new BmsonDescriptionError(t("MSG_BMSON_REQUIRED_KEY_IS_NOTHING", table.line, key), table.line);
    return v;
  }

  as(node: JsonNode, type: "HashTable"): Map<string, JsonNode>;
  as(node: JsonNode, type: "Array"): JsonNode[];
  as(node: JsonNode, type: "String"): string;
  as(node: JsonNode, type: "Boolean"): boolean;
  as(node: JsonNode, type: JsonType): unknown {
    if (node.type !== type) throw new BmsonDescriptionError(t("MSG_BMSON_DATA_TYPE_ERROR", node.line, type, node.type), node.line);
    return node.value;
  }

  /** A number, or a string holding one (the original accepted both). */
  number(node: JsonNode): number {
    if (node.type === "Number") return node.value;
    if (node.type === "String") {
      const n = parseDouble(node.value);
      if (n !== undefined) return n;
    }
    throw new BmsonDescriptionError(t("MSG_BMSON_DATA_TYPE_ERROR", node.line, "Number", node.type), node.line);
  }

  string(table: JsonNode, key: string): string {
    return this.as(this.get(table, key), "String");
  }

  num(table: JsonNode, key: string): number {
    return this.number(this.get(table, key));
  }

  optional(table: JsonNode, key: string, f: (node: JsonNode) => void): void {
    if (this.as(table, "HashTable").has(key)) f(this.get(table, key));
  }
}

/** Reads BMSON JSON into BmsonData, with the original's required and optional keys. */
export function readBmson(root: JsonNode): BmsonData {
  const r = new Reader();
  const data: BmsonData = {
    version: "",
    info: {
      title: "",
      subTitle: "",
      artist: "",
      subArtists: [],
      genre: "",
      modeHint: "beat-7k",
      chartName: "",
      level: 0,
      initBpm: 0,
      judgeRank: 100,
      total: 100,
      backImage: "",
      eyecatchImage: "",
      bannerImage: "",
      previewMusic: "",
      resolution: 240,
    },
    lines: [],
    bpmEvents: [],
    stopEvents: [],
    soundChannels: [],
    bga: { header: [], events: [], layerEvents: [], poorEvents: [] },
  };
  r.as(root, "HashTable");
  data.version = r.string(root, "version");
  const info = r.get(root, "info");
  const i = data.info;
  i.title = r.string(info, "title");
  r.optional(info, "subtitle", (n) => (i.subTitle = r.as(n, "String")));
  i.artist = r.string(info, "artist");
  r.optional(info, "subartists", (n) => {
    for (const v of r.as(n, "Array")) i.subArtists.push(r.as(v, "String"));
  });
  i.genre = r.string(info, "genre");
  r.optional(info, "mode_hint", (n) => (i.modeHint = r.as(n, "String")));
  i.chartName = r.string(info, "chart_name");
  i.level = u64(r.num(info, "level"));
  i.initBpm = r.num(info, "init_bpm");
  r.optional(info, "judge_rank", (n) => (i.judgeRank = r.number(n)));
  r.optional(info, "total", (n) => (i.total = r.number(n)));
  r.optional(info, "back_image", (n) => (i.backImage = r.as(n, "String")));
  r.optional(info, "eyecatch_image", (n) => (i.eyecatchImage = r.as(n, "String")));
  r.optional(info, "banner_image", (n) => (i.bannerImage = r.as(n, "String")));
  r.optional(info, "preview_music", (n) => (i.previewMusic = r.as(n, "String")));
  r.optional(info, "resolution", (n) => (i.resolution = u64(r.number(n))));

  r.optional(root, "lines", (n) => {
    for (const v of r.as(n, "Array")) data.lines.push({ position: u64(r.num(v, "y")) });
  });
  r.optional(root, "bpm_events", (n) => {
    for (const v of r.as(n, "Array")) data.bpmEvents.push({ position: u64(r.num(v, "y")), bpm: r.num(v, "bpm") });
  });
  r.optional(root, "stop_events", (n) => {
    for (const v of r.as(n, "Array")) data.stopEvents.push({ position: u64(r.num(v, "y")), duration: u64(r.num(v, "duration")) });
  });
  for (const ch of r.as(r.get(root, "sound_channels"), "Array")) {
    const channel: BmsonSoundChannel = { name: r.string(ch, "name"), notes: [] };
    for (const note of r.as(r.get(ch, "notes"), "Array")) {
      channel.notes.push({
        lane: u64(r.num(note, "x")),
        position: u64(r.num(note, "y")),
        length: u64(r.num(note, "l")),
        continuation: r.as(r.get(note, "c"), "Boolean"),
      });
    }
    data.soundChannels.push(channel);
  }
  r.optional(root, "bga", (bga) => {
    r.optional(bga, "bga_header", (n) => {
      for (const v of r.as(n, "Array")) data.bga.header.push({ id: u64(r.num(v, "id")), name: r.string(v, "name") });
    });
    const events = (key: string, list: { position: number; id: number }[]) =>
      r.optional(bga, key, (n) => {
        for (const v of r.as(n, "Array")) list.push({ position: u64(r.num(v, "y")), id: u64(r.num(v, "id")) });
      });
    events("bga_events", data.bga.events);
    events("layer_events", data.bga.layerEvents);
    events("poor_events", data.bga.poorEvents);
  });
  return data;
}

/** Parses BMSON file bytes (UTF-8). Throws BmsonDescriptionError. */
export function parseBmson(bytes: Uint8Array): BmsonData {
  const text = decodeText(bytes, true);
  let root: JsonNode;
  try {
    root = parseJson(text);
  } catch (e) {
    if (e instanceof JsonSyntaxError) {
      const message =
        e.kind === "UnexpectedToken"
          ? t("MSG_BMSON_UNEXPECTED_TOKEN", e.line, e.token)
          : e.kind === "NumberFormat"
            ? t("MSG_BMSON_NUMBER_FORMAT_ERROR", e.line)
            : t("MSG_BMSON_UNICODE_FORMAT_ERROR", e.line);
      throw new BmsonDescriptionError(message, e.line);
    }
    throw e;
  }
  return readBmson(root);
}
