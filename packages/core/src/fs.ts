// File access the converter needs, so the same code runs on Node and in a browser.

export interface DirectoryEntry {
  name: string;
  path: string;
  isDirectory: boolean;
}

export interface FileSystem {
  /** The file's bytes. Throws (any error) when it cannot be read. */
  readFile(path: string): Promise<Uint8Array>;
  exists(path: string): Promise<boolean>;
  /** Writes a file, making folders as needed. Absent on read-only sources. */
  writeFile?(path: string, data: Uint8Array): Promise<void>;
  /** Appends text (log files). */
  appendText?(path: string, text: string): Promise<void>;
  deleteFile?(path: string): Promise<void>;
  listDirectory?(path: string): Promise<DirectoryEntry[]>;
}

/** Message text of anything thrown. */
export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

/** An in-memory file system: paths compare with "/" or "\" and any letter case, like Windows. */
export class MemoryFileSystem implements FileSystem {
  readonly files = new Map<string, { path: string; data: Uint8Array }>();

  static key(path: string): string {
    return path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\.\//, "").toLowerCase();
  }

  set(path: string, data: Uint8Array | string): this {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    this.files.set(MemoryFileSystem.key(path), { path, data: bytes });
    return this;
  }

  get(path: string): Uint8Array | undefined {
    return this.files.get(MemoryFileSystem.key(path))?.data;
  }

  async readFile(path: string): Promise<Uint8Array> {
    const f = this.files.get(MemoryFileSystem.key(path));
    if (f === undefined) throw new Error(`No such file: ${path}`);
    return f.data;
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(MemoryFileSystem.key(path));
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    this.set(path, data);
  }

  async appendText(path: string, text: string): Promise<void> {
    const old = this.get(path) ?? new Uint8Array(0);
    const add = new TextEncoder().encode(text);
    const next = new Uint8Array(old.length + add.length);
    next.set(old);
    next.set(add, old.length);
    this.set(path, next);
  }

  async deleteFile(path: string): Promise<void> {
    this.files.delete(MemoryFileSystem.key(path));
  }

  async listDirectory(path: string): Promise<DirectoryEntry[]> {
    const prefix = MemoryFileSystem.key(path).replace(/\/$/, "");
    const seen = new Map<string, DirectoryEntry>();
    for (const { path: p } of this.files.values()) {
      const k = MemoryFileSystem.key(p);
      if (prefix !== "" && !k.startsWith(`${prefix}/`)) continue;
      const rest = p.replace(/\\/g, "/").split("/").slice(prefix === "" ? 0 : prefix.split("/").length);
      const name = rest[0];
      if (name === undefined || name === "") continue;
      const base = prefix === "" ? "" : `${p.replace(/\\/g, "/").split("/").slice(0, prefix.split("/").length).join("/")}/`;
      if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), { name, path: base + name, isDirectory: rest.length > 1 });
    }
    return [...seen.values()];
  }
}
