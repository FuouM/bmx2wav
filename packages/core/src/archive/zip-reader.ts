// Reads zip files from any random-access source: the central directory is read first, and an entry is
// only read and inflated when it is asked for, so a large package is never held in memory whole.
// Handles ZIP64, data in front of the zip (self-extracting archives), Shift_JIS names and Info-ZIP's
// Unicode path field. Stored and deflated entries are read; deflate uses fflate.
import { inflateSync } from "fflate";
import { crc32 } from "./crc32.ts";
import { decodeName, decodeUtf8, type NameEncoding } from "./names.ts";

/** Random access to bytes: a file on disk, a browser File or Blob, or bytes in memory. */
export interface ByteSource {
  readonly size: number;
  /** `length` bytes from `offset` (fewer only at the end). */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** A ByteSource over bytes already in memory. */
export function bytesSource(data: Uint8Array): ByteSource {
  return { size: data.length, read: async (offset, length) => data.subarray(offset, Math.min(data.length, offset + length)) };
}

export interface ZipEntry {
  /** The name as stored, decoded ("/" or "\" separated). */
  name: string;
  isDirectory: boolean;
  size: number;
  compressedSize: number;
  method: number;
  encrypted: boolean;
  crc: number;
  /** Offset of the local header in the source. */
  localOffset: number;
  modified: Date;
}

export class ZipFormatError extends Error {}

const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_LOCATOR64 = 0x07064b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

function u16(b: Uint8Array, at: number): number {
  return b[at]! | (b[at + 1]! << 8);
}
function u32(b: Uint8Array, at: number): number {
  return (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
}
function u64(b: Uint8Array, at: number): number {
  return u32(b, at) + u32(b, at + 4) * 0x100000000;
}

function dosDate(date: number, time: number): Date {
  return new Date(((date >> 9) & 0x7f) + 1980, ((date >> 5) & 0x0f) - 1, date & 0x1f, (time >> 11) & 0x1f, (time >> 5) & 0x3f, (time & 0x1f) * 2);
}

/** True when the source ends like a zip (has an end of central directory record). */
export async function looksLikeZip(source: ByteSource): Promise<boolean> {
  return (await findEnd(source)) !== undefined;
}

async function findEnd(source: ByteSource): Promise<{ at: number; tail: Uint8Array; tailStart: number } | undefined> {
  const tailLength = Math.min(source.size, 22 + 0xffff + 20);
  const tailStart = source.size - tailLength;
  const tail = await source.read(tailStart, tailLength);
  for (let i = tail.length - 22; i >= 0; i -= 1) {
    if (u32(tail, i) !== SIG_EOCD) continue;
    // The comment must reach exactly to the end, or this is a stray signature in the data.
    if (i + 22 + u16(tail, i + 20) !== tail.length) continue;
    return { at: tailStart + i, tail, tailStart };
  }
  return undefined;
}

/** Lists the entries of a zip. */
export async function readZipEntries(source: ByteSource, encoding: NameEncoding = "auto"): Promise<ZipEntry[]> {
  const end = await findEnd(source);
  if (end === undefined) throw new ZipFormatError("Not a zip file (no end of central directory).");
  const e = end.at - end.tailStart;
  let count = u16(end.tail, e + 10);
  let cdSize = u32(end.tail, e + 12);
  let cdOffset = u32(end.tail, e + 16);
  let cdEnd = end.at;
  const loc = e - 20;
  if (loc >= 0 && u32(end.tail, loc) === SIG_LOCATOR64) {
    const eocd64At = u64(end.tail, loc + 8);
    const rec = await source.read(eocd64At, 56);
    if (rec.length === 56 && u32(rec, 0) === SIG_EOCD64) {
      count = u64(rec, 32);
      cdSize = u64(rec, 40);
      cdOffset = u64(rec, 48);
      cdEnd = eocd64At;
    }
    // A bad ZIP64 record (e.g. after data was put in front): the offsets below find the directory.
    else cdEnd = end.at - 20;
  }
  // Data in front of the zip (a self-extracting .exe, or a concatenation) shifts every offset.
  const shift = cdEnd - cdSize - cdOffset;
  if (shift < 0) throw new ZipFormatError("The zip's central directory lies outside the file.");
  const cd = await source.read(cdOffset + shift, cdSize);
  if (cd.length < cdSize) throw new ZipFormatError("The zip file is cut short.");
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.length; n += 1) {
    if (u32(cd, p) !== SIG_CENTRAL) throw new ZipFormatError("The zip's central directory is damaged.");
    const flags = u16(cd, p + 8);
    const method = u16(cd, p + 10);
    const time = u16(cd, p + 12);
    const date = u16(cd, p + 14);
    const crc = u32(cd, p + 16);
    let compressedSize = u32(cd, p + 20);
    let size = u32(cd, p + 24);
    const nameLength = u16(cd, p + 28);
    const extraLength = u16(cd, p + 30);
    const commentLength = u16(cd, p + 32);
    const externalAttributes = u32(cd, p + 38);
    let localOffset = u32(cd, p + 42);
    const rawName = cd.subarray(p + 46, p + 46 + nameLength);
    const extra = cd.subarray(p + 46 + nameLength, p + 46 + nameLength + extraLength);
    let name = flags & 0x800 ? decodeUtf8(rawName) : decodeName(rawName, encoding);
    for (let x = 0; x + 4 <= extra.length; ) {
      const id = u16(extra, x);
      const len = u16(extra, x + 2);
      const body = extra.subarray(x + 4, x + 4 + len);
      if (id === 0x0001) {
        let q = 0;
        if (size === 0xffffffff && q + 8 <= body.length) (size = u64(body, q)), (q += 8);
        if (compressedSize === 0xffffffff && q + 8 <= body.length) (compressedSize = u64(body, q)), (q += 8);
        if (localOffset === 0xffffffff && q + 8 <= body.length) localOffset = u64(body, q);
      } else if (id === 0x7075 && body.length > 5 && body[0] === 1 && u32(body, 1) === crc32(rawName)) {
        name = decodeUtf8(body.subarray(5));
      }
      x += 4 + len;
    }
    const isDirectory = /[\\/]$/.test(name) || (externalAttributes & 0x10) !== 0;
    entries.push({ name, isDirectory, size, compressedSize, method, encrypted: (flags & 1) !== 0, crc, localOffset: localOffset + shift, modified: dosDate(date, time) });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

const METHOD_NAMES: Record<number, string> = { 9: "Deflate64", 12: "BZIP2", 14: "LZMA", 93: "Zstandard", 95: "XZ", 98: "PPMd" };

/** Reads and decompresses one entry, checking its CRC. */
export async function readZipEntry(source: ByteSource, entry: ZipEntry): Promise<Uint8Array> {
  if (entry.encrypted) throw new ZipFormatError(`${entry.name}: encrypted zip entries are not supported.`);
  if (entry.method !== 0 && entry.method !== 8) {
    throw new ZipFormatError(`${entry.name}: compression method ${METHOD_NAMES[entry.method] ?? entry.method} is not supported (only stored and deflated entries).`);
  }
  const head = await source.read(entry.localOffset, 30);
  if (head.length < 30 || u32(head, 0) !== SIG_LOCAL) throw new ZipFormatError(`${entry.name}: the entry's local header is damaged.`);
  const dataStart = entry.localOffset + 30 + u16(head, 26) + u16(head, 28);
  const raw = await source.read(dataStart, entry.compressedSize);
  if (raw.length < entry.compressedSize) throw new ZipFormatError(`${entry.name}: the zip file is cut short.`);
  const data = entry.method === 0 ? raw : inflateSync(raw, { out: new Uint8Array(entry.size) });
  if (data.length !== entry.size || crc32(data) !== entry.crc) throw new ZipFormatError(`${entry.name}: the data is damaged (CRC or size does not match).`);
  return data;
}
