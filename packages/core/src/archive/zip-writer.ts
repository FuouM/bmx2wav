// Writes a zip one file at a time to a sink, without holding the whole zip: each file's bytes are
// passed on as they are (stored, not compressed: WAV and Ogg hardly shrink, and storing is fast).
// Names are UTF-8 with the zip's UTF-8 flag set; ZIP64 records are added when the zip passes 4 GB
// or 65535 files.
import { crc32 } from "./crc32.ts";

/** Receives the zip's bytes in order. The chunks it gets are not reused, so it may keep them. */
export type ZipSink = (chunk: Uint8Array) => void | Promise<void>;

interface Written {
  name: Uint8Array;
  crc: number;
  size: number;
  offset: number;
  time: number;
  date: number;
}

const MAX32 = 0xffffffff;

function dosTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

class Bytes {
  readonly buf: Uint8Array;
  private readonly view: DataView;
  private at = 0;
  constructor(length: number) {
    this.buf = new Uint8Array(length);
    this.view = new DataView(this.buf.buffer);
  }
  u16(v: number): this {
    this.view.setUint16(this.at, v, true);
    this.at += 2;
    return this;
  }
  u32(v: number): this {
    this.view.setUint32(this.at, v >>> 0, true);
    this.at += 4;
    return this;
  }
  u64(v: number): this {
    this.view.setUint32(this.at, v % 0x100000000, true);
    this.view.setUint32(this.at + 4, Math.floor(v / 0x100000000), true);
    this.at += 8;
    return this;
  }
  bytes(b: Uint8Array): this {
    this.buf.set(b, this.at);
    this.at += b.length;
    return this;
  }
}

export class ZipWriter {
  private readonly sink: ZipSink;
  private readonly files: Written[] = [];
  private readonly names = new Set<string>();
  private offset = 0;
  private finished = false;
  private readonly alwaysZip64: boolean;

  /** `zip64: "always"` writes ZIP64 records even for small files (for tests and picky tools). */
  constructor(sink: ZipSink, options: { zip64?: "auto" | "always" } = {}) {
    this.sink = sink;
    this.alwaysZip64 = options.zip64 === "always";
  }

  /** Bytes written so far. */
  get size(): number {
    return this.offset;
  }

  private async emit(chunk: Uint8Array): Promise<void> {
    this.offset += chunk.length;
    await this.sink(chunk);
  }

  /** A name not used yet: "a.wav", then "a (2).wav". Letter case counts as the same name, as on Windows. */
  private uniqueName(name: string): string {
    const clean = name.replace(/\\/g, "/").replace(/^\/+/, "") || "file";
    const dot = clean.lastIndexOf(".");
    const slash = clean.lastIndexOf("/");
    const [stem, ext] = dot > slash + 1 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
    let candidate = clean;
    for (let i = 2; this.names.has(candidate.toLowerCase()); i += 1) candidate = `${stem} (${i})${ext}`;
    this.names.add(candidate.toLowerCase());
    return candidate;
  }

  /** Adds a file. Returns the name it got (a number is added when the name was taken). */
  async add(name: string, data: Uint8Array, modified: Date = new Date()): Promise<string> {
    if (this.finished) throw new Error("The zip is already finished.");
    const unique = this.uniqueName(name);
    const nameBytes = new TextEncoder().encode(unique);
    const crc = crc32(data);
    const { time, date } = dosTime(modified);
    const zip64 = this.alwaysZip64 || data.length >= MAX32;
    const extraLength = zip64 ? 20 : 0;
    const head = new Bytes(30 + nameBytes.length + extraLength)
      .u32(0x04034b50)
      .u16(zip64 ? 45 : 20)
      .u16(0x800)
      .u16(0)
      .u16(time)
      .u16(date)
      .u32(crc)
      .u32(zip64 ? MAX32 : data.length)
      .u32(zip64 ? MAX32 : data.length)
      .u16(nameBytes.length)
      .u16(extraLength)
      .bytes(nameBytes);
    if (zip64) head.u16(0x0001).u16(16).u64(data.length).u64(data.length);
    this.files.push({ name: nameBytes, crc, size: data.length, offset: this.offset, time, date });
    await this.emit(head.buf);
    if (data.length > 0) await this.emit(data);
    return unique;
  }

  /** Writes the central directory. Nothing can be added afterwards. */
  async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    const cdStart = this.offset;
    for (const f of this.files) {
      const bigSize = this.alwaysZip64 || f.size >= MAX32;
      const bigOffset = this.alwaysZip64 || f.offset >= MAX32;
      const extraLength = bigSize || bigOffset ? 4 + (bigSize ? 16 : 0) + (bigOffset ? 8 : 0) : 0;
      const rec = new Bytes(46 + f.name.length + extraLength)
        .u32(0x02014b50)
        .u16(bigSize || bigOffset ? 45 : 20)
        .u16(bigSize || bigOffset ? 45 : 20)
        .u16(0x800)
        .u16(0)
        .u16(f.time)
        .u16(f.date)
        .u32(f.crc)
        .u32(bigSize ? MAX32 : f.size)
        .u32(bigSize ? MAX32 : f.size)
        .u16(f.name.length)
        .u16(extraLength)
        .u16(0)
        .u16(0)
        .u16(0)
        .u32(0)
        .u32(bigOffset ? MAX32 : f.offset)
        .bytes(f.name);
      if (extraLength > 0) {
        rec.u16(0x0001).u16(extraLength - 4);
        if (bigSize) rec.u64(f.size).u64(f.size);
        if (bigOffset) rec.u64(f.offset);
      }
      await this.emit(rec.buf);
    }
    const cdSize = this.offset - cdStart;
    const count = this.files.length;
    const zip64 = this.alwaysZip64 || count >= 0xffff || cdStart >= MAX32 || cdSize >= MAX32;
    if (zip64) {
      const eocd64At = this.offset;
      await this.emit(
        new Bytes(56 + 20)
          .u32(0x06064b50)
          .u64(44)
          .u16(45)
          .u16(45)
          .u32(0)
          .u32(0)
          .u64(count)
          .u64(count)
          .u64(cdSize)
          .u64(cdStart)
          .u32(0x07064b50)
          .u32(0)
          .u64(eocd64At)
          .u32(1).buf,
      );
    }
    await this.emit(
      new Bytes(22)
        .u32(0x06054b50)
        .u16(0)
        .u16(0)
        .u16(zip64 ? 0xffff : count)
        .u16(zip64 ? 0xffff : count)
        .u32(zip64 ? MAX32 : cdSize)
        .u32(zip64 ? MAX32 : cdStart)
        .u16(0).buf,
    );
  }
}

/** A whole zip in memory, for small outputs and tests. */
export async function zipToBytes(files: { name: string; data: Uint8Array; modified?: Date }[], options: { zip64?: "auto" | "always" } = {}): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const writer = new ZipWriter((c) => void chunks.push(c), options);
  for (const f of files) await writer.add(f.name, f.data, f.modified);
  await writer.finish();
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
