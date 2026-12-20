import { WORD_MAX_VALUE } from "../constants.ts";
import { BmsData } from "../base/bms-data.ts";
import { ChannelKind } from "../base/channel.ts";
import { w, wordToString } from "../base/word.ts";
import { BmsonError } from "./errors.ts";
import type { BmsonData, BmsonInformation } from "./parser.ts";
import { PositionConverter } from "./position.ts";

/**
 * A full-precision number as text. (The original wrote BMSON numbers with six significant digits,
 * which made a BPM such as 133.3333 drift; these strings are only read back by this program.)
 */
export const exactNumber = (n: number): string => String(n);

export function informationToHeaders(info: BmsonInformation, bms: BmsData): void {
  const h = bms.headers;
  h.set("TITLE", info.title);
  h.set("SUBTITLE", info.subTitle);
  h.set("ARTIST", info.artist);
  h.set("SUBARTIST", info.subArtists.join(", "));
  h.set("GENRE", info.genre);
  h.set("MODE_HINT", info.modeHint);
  h.set("BPM", exactNumber(info.initBpm));
  h.set("JUDGE_RANK", exactNumber(info.judgeRank));
  h.set("TOTAL", exactNumber(info.total));
  h.set("BACKBMP", info.backImage);
  h.set("STAGEFILE", info.eyecatchImage);
  h.set("BANNER", info.bannerImage);
  h.set("PREVIWE_MUSIC", info.previewMusic);
  h.set("RESOLUTION", exactNumber(info.resolution));
}

export function bpmEventsToBms(bmson: BmsonData, positions: PositionConverter, bms: BmsData): void {
  const events = [...bmson.bpmEvents].sort((a, b) => a.position - b.position);
  events.forEach((event, index) => {
    const n = index + 1;
    if (n > WORD_MAX_VALUE) throw BmsonError.tooManyObjects("BpmEvent");
    const text = exactNumber(event.bpm);
    bms.headers.set(`BPM${wordToString(n)}`, text);
    bms.extendedBpmArray.register(n, text);
    positions.at(event.position, (bar, slot) => {
      bar.channel(w("08")).data[slot] = n;
    });
  });
}

export function stopEventsToBms(bmson: BmsonData, positions: PositionConverter, bms: BmsData): void {
  const events = [...bmson.stopEvents].sort((a, b) => a.position - b.position);
  events.forEach((event, index) => {
    const n = index + 1;
    if (n > WORD_MAX_VALUE) throw BmsonError.tooManyObjects("StopEvent");
    const text = exactNumber(event.duration / ((bmson.info.resolution * 4.0) / 192.0));
    bms.headers.set(`STOP${wordToString(n)}`, text);
    bms.stopSequenceArray.register(n, text);
    positions.at(event.position, (bar, slot) => {
      bar.channel(w("09")).data[slot] = n;
    });
  });
}

/** BMSON to BMS data for rendering: every sound channel becomes a #WAV, every note a BGM object. */
export function bmsonToBmsData(bmson: BmsonData): BmsData {
  const bms = new BmsData();
  informationToHeaders(bmson.info, bms);
  const positions = new PositionConverter(bms, bmson);
  bpmEventsToBms(bmson, positions, bms);
  stopEventsToBms(bmson, positions, bms);
  bmson.soundChannels.forEach((channel, index) => {
    const n = index + 1;
    if (n > WORD_MAX_VALUE) throw BmsonError.tooManyObjects("SoundChannel");
    bms.headers.set(`WAV${wordToString(n)}`, channel.name);
    bms.wavArray.register(n, channel.name);
    for (const note of channel.notes) {
      if (note.continuation) continue;
      if (ChannelKind.isInvisibleObject(note.lane) || ChannelKind.isLandmine(note.lane)) continue;
      positions.at(note.position, (bar, slot) => {
        for (const bgm of bar.bgmChannels) {
          if (bgm.data[slot] === 0) {
            bgm.data[slot] = n;
            return;
          }
        }
        bar.makeNewBgmChannel().data[slot] = n;
      });
    }
  });
  return bms;
}
