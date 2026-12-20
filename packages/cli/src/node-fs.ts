// The converter's FileSystem on Node, with Windows-like lookups: "\" and "/" both separate, and a
// name that differs only in letter case is found (BMS packages are made on Windows).
import fs from "node:fs/promises";
import path from "node:path";
import type { DirectoryEntry, FileSystem } from "@bmx2wav/core";

export class NodeFileSystem implements FileSystem {
  private readonly listings = new Map<string, string[]>();

  /** "\" to "/" on POSIX; Windows takes both. */
  static native(p: string): string {
    return path.sep === "/" ? p.replace(/\\/g, "/") : p;
  }

  private async list(dir: string): Promise<string[] | undefined> {
    const cached = this.listings.get(dir);
    if (cached !== undefined) return cached;
    try {
      const names = await fs.readdir(dir);
      this.listings.set(dir, names);
      return names;
    } catch {
      return undefined;
    }
  }

  /** The path as it exists on disk, matching letter case per segment; undefined when there is none. */
  async resolve(p: string): Promise<string | undefined> {
    const native = NodeFileSystem.native(p);
    try {
      await fs.access(native);
      return native;
    } catch {
      // look it up case-insensitively below
    }
    const absolute = path.resolve(native);
    const { root } = path.parse(absolute);
    let current = root;
    for (const part of absolute.slice(root.length).split(path.sep).filter((s) => s !== "")) {
      const names = await this.list(current);
      if (names === undefined) return undefined;
      const exact = names.find((n) => n === part) ?? names.find((n) => n.toLowerCase() === part.toLowerCase());
      if (exact === undefined) return undefined;
      current = path.join(current, exact);
    }
    return current;
  }

  async readFile(p: string): Promise<Uint8Array> {
    const resolved = await this.resolve(p);
    if (resolved === undefined) {
      const e = new Error(`No such file or directory: ${p}`);
      throw e;
    }
    return new Uint8Array(await fs.readFile(resolved));
  }

  async exists(p: string): Promise<boolean> {
    return (await this.resolve(p)) !== undefined;
  }

  async writeFile(p: string, data: Uint8Array): Promise<void> {
    const native = NodeFileSystem.native(p);
    await fs.mkdir(path.dirname(native), { recursive: true });
    await fs.writeFile(native, data);
    this.listings.delete(path.dirname(path.resolve(native)));
  }

  async appendText(p: string, text: string): Promise<void> {
    const native = NodeFileSystem.native(p);
    await fs.mkdir(path.dirname(native), { recursive: true });
    await fs.appendFile(native, text, "utf8");
  }

  async deleteFile(p: string): Promise<void> {
    const resolved = await this.resolve(p);
    if (resolved !== undefined) await fs.rm(resolved);
    this.listings.clear();
  }

  async listDirectory(p: string): Promise<DirectoryEntry[]> {
    const resolved = (await this.resolve(p)) ?? NodeFileSystem.native(p);
    const entries = await fs.readdir(resolved, { withFileTypes: true });
    return entries.map((e) => ({ name: e.name, path: path.join(resolved, e.name), isDirectory: e.isDirectory() }));
  }
}
