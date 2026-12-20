import { InternalError } from "./errors.ts";
import { Channel } from "./channel.ts";
import { type Word, w } from "./word.ts";

const BGM = w("01");

/** One bar (measure): its resolution, length ratio (#xxx02) and channels. Channel 01 may repeat. */
export class Bar {
  resolution = 1;
  ratio = 1.0;
  readonly bgmChannels: Channel[] = [];
  readonly channels = new Map<Word, Channel>();

  multiplyResolution(multiplier: number): void {
    if (multiplier === 0) throw new InternalError("Bar.multiplyResolution");
    if (multiplier === 1) return;
    this.resolution *= multiplier;
    for (const c of this.bgmChannels) c.magnifyBy(multiplier);
    for (const c of this.channels.values()) c.magnifyBy(multiplier);
  }

  containsAnyObject(): boolean {
    for (const c of this) if (c.containsAnyObject()) return true;
    return false;
  }

  isEmpty(): boolean {
    return !this.containsAnyObject();
  }

  objectCountOf(shouldCount: (channel: Word) => boolean): number {
    let sum = 0;
    for (const c of this) if (shouldCount(c.number)) sum += c.objectCount();
    return sum;
  }

  /** The channel with this number, made when missing. For 01, the first BGM channel. */
  channel(number: Word): Channel {
    if (number === BGM) {
      return this.bgmChannels[0] ?? this.makeNewBgmChannel();
    }
    let c = this.channels.get(number);
    if (c === undefined) {
      c = new Channel(number, this.resolution);
      this.channels.set(number, c);
    }
    return c;
  }

  makeNewBgmChannel(): Channel {
    const c = new Channel(BGM, this.resolution);
    this.bgmChannels.push(c);
    return c;
  }

  /** BGM channels first, then the others in the order they were made. */
  *[Symbol.iterator](): IterableIterator<Channel> {
    yield* this.bgmChannels;
    yield* this.channels.values();
  }
}
