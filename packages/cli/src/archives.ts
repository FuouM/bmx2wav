// Archives on the command line: a .zip / .7z / .rar given to `convert` is opened in memory and its
// charts are converted; what would be written inside the archive goes to a folder named after it,
// next to it ("pack.zip" -> "pack/"). With --zip, every output goes into one zip file instead.
import fs from "node:fs/promises";
import path from "node:path";
import {
  ArchiveFileSystem,
  CHART_EXTENSIONS,
  ZipWriter,
  archiveStem,
  isArchivePath,
  openArchive,
  type ByteSource,
  type DirectoryEntry,
  type FileSystem,
  type NameEncoding,
} from "@bmx2wav/core";
import { NodeFileSystem } from "./node-fs.ts";

/** Random access to a file on disk. */
export function fileSource(handle: fs.FileHandle, size: number): ByteSource {
  return {
    size,
    read: async (offset, length) => {
      const n = Math.max(0, Math.min(length, size - offset));
      const buf = Buffer.alloc(n);
      const { bytesRead } = await handle.read(buf, 0, n, offset);
      return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead);
    },
  };
}

interface Mount {
  archive: ArchiveFileSystem;
  /** Where files written "inside" the archive go. */
  outDir: string;
  stem: string;
}

/**
 * The disk, with archives mounted at their own paths: "D:/dl/pack.zip/Song/a.bms" reads from the
 * archive. Writes inside an archive go to its folder, or to the zip given with --zip.
 */
export class ArchiveAwareFileSystem implements FileSystem {
  private readonly base: NodeFileSystem;
  private readonly mounts: Mount[] = [];
  private readonly handles: fs.FileHandle[] = [];
  private zip: { writer: ZipWriter; handle: fs.FileHandle; path: string; count: number; names: Set<string> } | undefined;
  private readonly nameEncoding: NameEncoding;

  constructor(base: NodeFileSystem, nameEncoding: NameEncoding = "auto") {
    this.base = base;
    this.nameEncoding = nameEncoding;
  }

  /** Sends every written file into one zip at `file`. */
  async writeToZip(file: string): Promise<void> {
    const native = NodeFileSystem.native(file);
    await fs.mkdir(path.dirname(path.resolve(native)), { recursive: true });
    const handle = await fs.open(native, "w");
    const writer = new ZipWriter(async (chunk) => void (await handle.write(chunk)));
    this.zip = { writer, handle, path: native, count: 0, names: new Set() };
  }

  /** Finishes the zip, if any. Returns its path and the number of files in it. */
  async close(): Promise<{ zip: string; count: number } | undefined> {
    for (const h of this.handles.splice(0)) await h.close();
    const z = this.zip;
    if (z === undefined) return undefined;
    this.zip = undefined;
    await z.writer.finish();
    await z.handle.close();
    return { zip: z.path, count: z.count };
  }

  /**
   * The archive file a path is in or points at: "pack.zip/Song/a.bms" gives the archive on disk and
   * "Song/a.bms". Undefined when no part of the path is an archive file.
   */
  async archiveOf(p: string): Promise<{ archive: string; inner: string } | undefined> {
    const parts = NodeFileSystem.native(p).split(/[\\/]/);
    for (let i = parts.length; i >= 1; i -= 1) {
      const prefix = parts.slice(0, i).join(path.sep);
      if (!isArchivePath(prefix)) continue;
      const resolved = await this.base.resolve(prefix);
      if (resolved === undefined) continue;
      if ((await fs.stat(resolved)).isFile()) return { archive: path.resolve(resolved), inner: parts.slice(i).filter((x) => x !== "").join("/") };
    }
    return undefined;
  }

  /** Opens an archive (once) and returns its mount. */
  async mount(archivePath: string): Promise<ArchiveFileSystem> {
    const at = path.resolve(archivePath);
    const known = this.mounts.find((m) => m.archive.mount === at);
    if (known !== undefined) return known.archive;
    const handle = await fs.open(at, "r");
    this.handles.push(handle);
    const { size } = await handle.stat();
    const { files } = await openArchive(fileSource(handle, size), { nameEncoding: this.nameEncoding });
    const archive = new ArchiveFileSystem(at, files);
    const stem = archiveStem(path.basename(at));
    this.mounts.push({ archive, outDir: path.join(path.dirname(at), stem), stem });
    return archive;
  }

  /** The charts in an archive, as mounted paths, in name order. */
  async charts(archivePath: string): Promise<string[]> {
    return (await this.mount(archivePath)).find(CHART_EXTENSIONS).sort((a, b) => a.localeCompare(b));
  }

  private mountOf(p: string): { m: Mount; inner: string } | undefined {
    const abs = path.resolve(NodeFileSystem.native(p));
    for (const m of this.mounts) {
      const inner = m.archive.inner(abs);
      if (inner !== undefined) return { m, inner };
    }
    return undefined;
  }

  /** Where a write to `p` really goes on disk. */
  redirect(p: string): string {
    const hit = this.mountOf(p);
    return hit === undefined ? p : path.join(hit.m.outDir, ...hit.inner.split("/"));
  }

  /** The name a written file gets in the --zip file. */
  zipName(p: string): string {
    const hit = this.mountOf(p);
    if (hit !== undefined) return `${hit.m.stem}/${hit.inner}`;
    const abs = path.resolve(NodeFileSystem.native(p));
    const rel = path.relative(process.cwd(), abs);
    if (rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel)) return rel.split(path.sep).join("/");
    return `${path.basename(path.dirname(abs))}/${path.basename(abs)}`;
  }

  async readFile(p: string): Promise<Uint8Array> {
    const hit = this.mountOf(p);
    if (hit !== undefined && (await hit.m.archive.exists(p))) return hit.m.archive.readFile(p);
    return this.base.readFile(this.redirect(p));
  }

  async exists(p: string): Promise<boolean> {
    const hit = this.mountOf(p);
    if (hit !== undefined && (await hit.m.archive.exists(p))) return true;
    // With --zip nothing is written to disk, so only the zip's own names can be taken.
    if (this.zip !== undefined) return this.zip.names.has(this.zipName(p).toLowerCase()) || (hit === undefined && (await this.base.exists(p)));
    return this.base.exists(this.redirect(p));
  }

  async writeFile(p: string, data: Uint8Array): Promise<void> {
    if (this.zip !== undefined) {
      const name = await this.zip.writer.add(this.zipName(p), data);
      this.zip.names.add(name.toLowerCase());
      this.zip.count += 1;
      return;
    }
    await this.base.writeFile(this.redirect(p), data);
  }

  appendText(p: string, text: string): Promise<void> {
    return this.base.appendText(this.redirect(p), text);
  }

  deleteFile(p: string): Promise<void> {
    return this.base.deleteFile(this.redirect(p));
  }

  async listDirectory(p: string): Promise<DirectoryEntry[]> {
    const hit = this.mountOf(p);
    if (hit !== undefined) return hit.m.archive.listDirectory(p);
    return this.base.listDirectory(p);
  }
}
