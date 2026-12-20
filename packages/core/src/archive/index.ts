// Opening BMS packages from archives (.zip, .7z, .rar) and writing results as a zip.
import { MemoryFileSystem, type DirectoryEntry, type FileSystem } from "../fs.ts";
import { extractWithLibarchive, type LibarchiveOptions } from "./libarchive.ts";
import { cleanEntryPath, isJunkEntry, type NameEncoding } from "./names.ts";
import { looksLikeZip, readZipEntries, readZipEntry, type ByteSource } from "./zip-reader.ts";

export { crc32 } from "./crc32.ts";
export { cleanEntryPath, decodeName, isJunkEntry, type NameEncoding } from "./names.ts";
export { bytesSource, looksLikeZip, readZipEntries, readZipEntry, ZipFormatError, type ByteSource, type ZipEntry } from "./zip-reader.ts";
export { ZipWriter, zipToBytes, type ZipSink } from "./zip-writer.ts";
export { extractWithLibarchive, type LibarchiveOptions } from "./libarchive.ts";

/** Extensions opened as archives. */
export const ARCHIVE_EXTENSIONS = [".zip", ".7z", ".rar"];

export function isArchivePath(path: string): boolean {
  const lower = path.toLowerCase();
  return ARCHIVE_EXTENSIONS.some((x) => lower.endsWith(x));
}

/** The name without its archive extension: "pack.zip" -> "pack". */
export function archiveStem(name: string): string {
  const lower = name.toLowerCase();
  const ext = ARCHIVE_EXTENSIONS.find((x) => lower.endsWith(x));
  return ext === undefined ? name : name.slice(0, name.length - ext.length);
}

export type ArchiveFormat = "zip" | "7z" | "rar" | "other";

/** The format from the first bytes; "other" goes to libarchive, which knows more. */
export function sniffArchive(head: Uint8Array): ArchiveFormat {
  const starts = (sig: number[]) => sig.every((b, i) => head[i] === b);
  if (starts([0x50, 0x4b, 0x03, 0x04]) || starts([0x50, 0x4b, 0x05, 0x06])) return "zip";
  if (starts([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return "7z";
  if (starts([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) return "rar";
  return "other";
}

/** A file inside an opened archive. `path` is clean and "/" separated. */
export interface ArchiveFile {
  path: string;
  size: number;
  read(): Promise<Uint8Array>;
}

export interface OpenArchiveOptions {
  /** How zip names without the UTF-8 flag are read (default "auto": UTF-8 if valid, else Shift_JIS). */
  nameEncoding?: NameEncoding;
  libarchive?: LibarchiveOptions;
  /**
   * Where 7z / RAR files go once extracted (they cannot be read one at a time later). The default
   * keeps the bytes; a browser can keep them as Blobs instead, out of the JavaScript heap.
   */
  keep?: (data: Uint8Array, path: string) => () => Promise<Uint8Array>;
  /** Called after each file is extracted (7z / RAR), for a progress display. */
  onProgress?: (done: number, path: string) => void;
}

export interface OpenedArchive {
  format: ArchiveFormat;
  files: ArchiveFile[];
}

/**
 * Lists the files of an archive. A zip's files are read from the source when asked for; other
 * formats are read whole and extracted at once.
 */
export async function openArchive(source: ByteSource, options: OpenArchiveOptions = {}): Promise<OpenedArchive> {
  const format = sniffArchive(await source.read(0, 8));
  if (format === "zip" || (format === "other" && (await looksLikeZip(source)))) {
    const entries = await readZipEntries(source, options.nameEncoding);
    const files: ArchiveFile[] = [];
    for (const e of entries) {
      const path = cleanEntryPath(e.name);
      if (e.isDirectory || path === "" || isJunkEntry(path)) continue;
      files.push({ path, size: e.size, read: () => readZipEntry(source, e) });
    }
    return { format: "zip", files };
  }
  const keep = options.keep ?? ((data: Uint8Array) => async () => data);
  const files: ArchiveFile[] = [];
  const whole = await source.read(0, source.size);
  await extractWithLibarchive(
    whole,
    (name, data) => {
      const path = cleanEntryPath(name);
      if (path === "" || isJunkEntry(path)) return;
      files.push({ path, size: data.length, read: keep(data, path) });
      options.onProgress?.(files.length, path);
    },
    options.libarchive,
  );
  return { format, files };
}

/**
 * An archive's files as a read-only file system mounted at `mount` (a folder path such as
 * "C:/songs/pack.zip"): "C:/songs/pack.zip/Song/a.bms". Lookups ignore letter case and take "\" or
 * "/", as on Windows.
 */
export class ArchiveFileSystem implements FileSystem {
  readonly mount: string;
  private readonly mountKey: string;
  private readonly files = new Map<string, ArchiveFile>();
  private readonly dirs = new Map<string, Map<string, DirectoryEntry>>();

  constructor(mount: string, files: ArchiveFile[]) {
    this.mount = mount.replace(/[\\/]+$/, "");
    this.mountKey = MemoryFileSystem.key(this.mount);
    this.dirs.set("", new Map());
    for (const f of files) {
      this.files.set(f.path.toLowerCase(), f);
      const parts = f.path.split("/");
      for (let i = 0; i < parts.length; i += 1) {
        const parent = parts.slice(0, i).join("/").toLowerCase();
        const own = parts.slice(0, i + 1).join("/");
        let listing = this.dirs.get(parent);
        if (listing === undefined) this.dirs.set(parent, (listing = new Map()));
        const isDirectory = i < parts.length - 1;
        if (!listing.has(parts[i]!.toLowerCase())) listing.set(parts[i]!.toLowerCase(), { name: parts[i]!, path: `${this.mount}/${own}`, isDirectory });
        if (isDirectory && !this.dirs.has(own.toLowerCase())) this.dirs.set(own.toLowerCase(), new Map());
      }
    }
  }

  /** The path inside the archive ("Song/a.bms"), or undefined when `path` is not under the mount. */
  inner(path: string): string | undefined {
    const key = MemoryFileSystem.key(path).replace(/\/$/, "");
    if (key === this.mountKey) return "";
    if (!key.startsWith(`${this.mountKey}/`)) return undefined;
    return cleanEntryPath(path.replace(/\\/g, "/").slice(this.mount.replace(/\\/g, "/").length));
  }

  contains(path: string): boolean {
    return this.inner(path) !== undefined;
  }

  async readFile(path: string): Promise<Uint8Array> {
    const inner = this.inner(path);
    const f = inner === undefined ? undefined : this.files.get(inner.toLowerCase());
    if (f === undefined) throw new Error(`No such file: ${path}`);
    return f.read();
  }

  async exists(path: string): Promise<boolean> {
    const inner = this.inner(path)?.toLowerCase();
    return inner !== undefined && (this.files.has(inner) || this.dirs.has(inner));
  }

  async listDirectory(path: string): Promise<DirectoryEntry[]> {
    const inner = this.inner(path)?.toLowerCase();
    const listing = inner === undefined ? undefined : this.dirs.get(inner);
    if (listing === undefined) throw new Error(`No such folder: ${path}`);
    return [...listing.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Every file whose name ends with one of `extensions` (lower case, with dots), as mounted paths. */
  find(extensions: string[]): string[] {
    return [...this.files.values()].filter((f) => extensions.some((x) => f.path.toLowerCase().endsWith(x))).map((f) => `${this.mount}/${f.path}`);
  }
}
