// The folders the user added, as one file system for @bmx2wav/core. Every added folder is a root:
// "/Songs/abc/abc.bms". Folders added through the File System Access API (Chrome, Edge) can be
// written to after the user allows it; folders from a file input or a drop without handles, and
// opened archives ("/pack.zip/Song/a.bms"), are read-only, and outputs then go to the download list.
import { isArchivePath, type DirectoryEntry, type FileSystem } from "@bmx2wav/core";

// File System Access API pieces that TypeScript's DOM library leaves out.
type PermissionMode = "read" | "readwrite";
interface PermissionHandle {
  queryPermission?(o: { mode: PermissionMode }): Promise<PermissionState>;
  requestPermission?(o: { mode: PermissionMode }): Promise<PermissionState>;
}
declare global {
  interface Window {
    showDirectoryPicker?(o?: { mode?: PermissionMode; id?: string }): Promise<FileSystemDirectoryHandle>;
  }
  interface DataTransferItem {
    getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
  }
}

interface FileNode {
  kind: "file";
  name: string;
  handle?: FileSystemFileHandle;
  file?: File;
  /** A file inside an archive. */
  read?: () => Promise<Uint8Array>;
}
interface DirNode {
  kind: "dir";
  name: string;
  handle?: FileSystemDirectoryHandle;
  /** Keyed by lower-case name: BMS files often name their sounds in another case. */
  children: Map<string, Node>;
  loaded: boolean;
}
type Node = FileNode | DirNode;

export interface Root {
  name: string;
  /** Can be written to (a directory handle). Permission may still need asking. */
  writable: boolean;
  /** Opened from a .zip / .7z / .rar file. */
  archive?: boolean;
  node: DirNode;
}

function splitPath(path: string): string[] {
  const out: string[] = [];
  for (const part of path.split(/[\\/]+/)) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out;
}

export function rootOf(path: string): string | undefined {
  return splitPath(path)[0];
}

function newDir(name: string, handle?: FileSystemDirectoryHandle, loaded = handle === undefined): DirNode {
  const dir: DirNode = { kind: "dir", name, children: new Map(), loaded };
  if (handle !== undefined) dir.handle = handle;
  return dir;
}

async function loadChildren(dir: DirNode): Promise<void> {
  if (dir.loaded || dir.handle === undefined) return;
  const children = new Map<string, Node>();
  for await (const [name, h] of dir.handle.entries()) {
    if (h.kind === "directory") children.set(name.toLowerCase(), newDir(name, h as FileSystemDirectoryHandle));
    else children.set(name.toLowerCase(), { kind: "file", name, handle: h as FileSystemFileHandle });
  }
  dir.children = children;
  dir.loaded = true;
}

export class BrowserFileSystem implements FileSystem {
  readonly roots = new Map<string, Root>();
  /** Called after roots are added or removed. */
  onChange: () => void = () => {};

  private uniqueName(name: string): string {
    let n = name;
    for (let i = 2; this.roots.has(n.toLowerCase()); i++) n = `${name} (${i})`;
    return n;
  }

  /** Adds a folder from a directory handle. Returns its root path ("/name"). */
  addDirectoryHandle(handle: FileSystemDirectoryHandle): string {
    for (const r of this.roots.values()) {
      if (r.node.handle !== undefined && r.name === handle.name) {
        // The same folder again: reread it.
        r.node.loaded = false;
        return `/${r.name}`;
      }
    }
    const name = this.uniqueName(handle.name);
    this.roots.set(name.toLowerCase(), { name, writable: true, node: newDir(name, handle, false) });
    this.onChange();
    return `/${name}`;
  }

  /**
   * Adds files that carry their own relative paths (an <input webkitdirectory>, or a drop read
   * through webkitGetAsEntry). The first path part becomes the root. Returns the new roots' paths.
   */
  addFiles(files: { file: File; relativePath: string }[], looseRootName = "Files"): string[] {
    const created = new Map<string, DirNode>();
    for (const { file, relativePath } of files) {
      let parts = splitPath(relativePath);
      if (parts.length < 2) parts = [looseRootName, ...parts];
      const top = parts[0]!;
      let root = created.get(top.toLowerCase());
      if (root === undefined) {
        const name = this.uniqueName(top);
        root = newDir(name);
        created.set(top.toLowerCase(), root);
        this.roots.set(name.toLowerCase(), { name, writable: false, node: root });
      }
      let dir = root;
      for (const part of parts.slice(1, -1)) {
        let next = dir.children.get(part.toLowerCase());
        if (next === undefined || next.kind !== "dir") {
          next = newDir(part);
          dir.children.set(part.toLowerCase(), next);
        }
        dir = next;
      }
      const leaf = parts[parts.length - 1]!;
      dir.children.set(leaf.toLowerCase(), { kind: "file", name: leaf, file });
    }
    if (created.size > 0) this.onChange();
    return [...created.values()].map((d) => `/${d.name}`);
  }

  /** Adds the files of an opened archive as a read-only root named after it. Returns its path. */
  addArchive(name: string, files: { path: string; read: () => Promise<Uint8Array> }[]): string {
    const rootName = this.uniqueName(name);
    const root = newDir(rootName);
    for (const f of files) {
      const parts = splitPath(f.path);
      if (parts.length === 0) continue;
      let dir = root;
      for (const part of parts.slice(0, -1)) {
        let next = dir.children.get(part.toLowerCase());
        if (next === undefined || next.kind !== "dir") {
          next = newDir(part);
          dir.children.set(part.toLowerCase(), next);
        }
        dir = next;
      }
      const leaf = parts[parts.length - 1]!;
      dir.children.set(leaf.toLowerCase(), { kind: "file", name: leaf, read: f.read });
    }
    this.roots.set(rootName.toLowerCase(), { name: rootName, writable: false, archive: true, node: root });
    this.onChange();
    return `/${rootName}`;
  }

  removeRoot(name: string): void {
    this.roots.delete(name.toLowerCase());
    this.onChange();
  }

  private async resolve(path: string): Promise<Node | undefined> {
    const parts = splitPath(path);
    const root = this.roots.get((parts[0] ?? "").toLowerCase());
    if (root === undefined) return undefined;
    let node: Node = root.node;
    for (const part of parts.slice(1)) {
      if (node.kind !== "dir") return undefined;
      await loadChildren(node);
      const next: Node | undefined = node.children.get(part.toLowerCase());
      if (next === undefined) return undefined;
      node = next;
    }
    return node;
  }

  /** The path with each part in the case it has on disk. */
  async realPath(path: string): Promise<string> {
    const parts = splitPath(path);
    const root = this.roots.get((parts[0] ?? "").toLowerCase());
    if (root === undefined) return path;
    const out = [root.name];
    let node: Node = root.node;
    for (const part of parts.slice(1)) {
      if (node.kind === "dir") {
        await loadChildren(node);
        const next = node.children.get(part.toLowerCase());
        if (next !== undefined) {
          out.push(next.name);
          node = next;
          continue;
        }
      }
      out.push(part);
    }
    return `/${out.join("/")}`;
  }

  async readFile(path: string): Promise<Uint8Array> {
    const node = await this.resolve(path);
    if (node === undefined || node.kind !== "file") throw new Error(`No such file: ${path}`);
    if (node.read !== undefined) return node.read();
    const file = node.file ?? (await node.handle!.getFile());
    return new Uint8Array(await file.arrayBuffer());
  }

  async exists(path: string): Promise<boolean> {
    return (await this.resolve(path)) !== undefined;
  }

  async listDirectory(path: string): Promise<DirectoryEntry[]> {
    const node = await this.resolve(path);
    if (node === undefined || node.kind !== "dir") throw new Error(`No such folder: ${path}`);
    await loadChildren(node);
    const base = path.replace(/[\\/]+$/, "");
    return [...node.children.values()]
      .map((c) => ({ name: c.name, path: `${base}/${c.name}`, isDirectory: c.kind === "dir" }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Every file under `path` whose name ends with one of `extensions` (lower case, with dots). */
  async findFiles(path: string, extensions: string[]): Promise<string[]> {
    const out: string[] = [];
    const walk = async (p: string) => {
      for (const e of await this.listDirectory(p)) {
        if (e.isDirectory) await walk(e.path);
        else if (extensions.some((x) => e.name.toLowerCase().endsWith(x))) out.push(e.path);
      }
    };
    await walk(path);
    return out;
  }

  isWritable(path: string): boolean {
    const root = this.roots.get((rootOf(path) ?? "").toLowerCase());
    return root !== undefined && root.writable;
  }

  /**
   * Asks for write permission on the roots of `paths`. Call from a click handler: browsers only show
   * the prompt during a user gesture. Returns the roots that may be written to.
   */
  async requestWrite(paths: string[]): Promise<Set<string>> {
    const ok = new Set<string>();
    const names = new Set(paths.map((p) => (rootOf(p) ?? "").toLowerCase()));
    for (const name of names) {
      const root = this.roots.get(name);
      const handle = root?.node.handle as (FileSystemDirectoryHandle & PermissionHandle) | undefined;
      if (handle === undefined) continue;
      try {
        let state = (await handle.queryPermission?.({ mode: "readwrite" })) ?? "granted";
        if (state === "prompt") state = (await handle.requestPermission?.({ mode: "readwrite" })) ?? "denied";
        if (state === "granted") ok.add(name);
      } catch {
        // Treated as read-only.
      }
    }
    return ok;
  }

  private async parentDir(path: string, create: boolean): Promise<{ dir: DirNode; name: string }> {
    const parts = splitPath(path);
    const root = this.roots.get((parts[0] ?? "").toLowerCase());
    if (root === undefined) throw new Error(`Not in an added folder: ${path}`);
    if (root.node.handle === undefined) throw new Error(`Read-only folder: /${root.name}`);
    if (parts.length < 2) throw new Error(`Not a file path: ${path}`);
    let dir = root.node;
    for (const part of parts.slice(1, -1)) {
      await loadChildren(dir);
      let next = dir.children.get(part.toLowerCase());
      if (next === undefined) {
        if (!create) throw new Error(`No such folder: ${path}`);
        const h = await dir.handle!.getDirectoryHandle(part, { create: true });
        next = newDir(part, h, true);
        dir.children.set(part.toLowerCase(), next);
      }
      if (next.kind !== "dir") throw new Error(`Not a folder: ${part}`);
      dir = next;
    }
    await loadChildren(dir);
    return { dir, name: parts[parts.length - 1]! };
  }

  async writeFile(path: string, data: Uint8Array): Promise<void> {
    const { dir, name } = await this.parentDir(path, true);
    const existing = dir.children.get(name.toLowerCase());
    const fileName = existing?.name ?? name;
    const handle = await dir.handle!.getFileHandle(fileName, { create: true });
    const writable = await handle.createWritable();
    await writable.write(data as Uint8Array<ArrayBuffer>);
    await writable.close();
    dir.children.set(fileName.toLowerCase(), { kind: "file", name: fileName, handle });
  }

  async appendText(path: string, text: string): Promise<void> {
    let before: Uint8Array = new Uint8Array();
    if (await this.exists(path)) before = await this.readFile(path);
    const add = new TextEncoder().encode(text);
    const all = new Uint8Array(before.length + add.length);
    all.set(before);
    all.set(add, before.length);
    await this.writeFile(path, all);
  }

  /** Deletes a file. Does nothing in a read-only folder (the output was never written there). */
  async deleteFile(path: string): Promise<void> {
    if (!this.isWritable(path)) return;
    const { dir, name } = await this.parentDir(path, false);
    const existing = dir.children.get(name.toLowerCase());
    if (existing === undefined) return;
    await dir.handle!.removeEntry(existing.name);
    dir.children.delete(name.toLowerCase());
  }
}

/** Reads a dropped folder through the older entry API (Firefox, Safari): files with relative paths. */
async function readEntry(entry: FileSystemEntry, prefix: string, out: { file: File; relativePath: string }[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
    out.push({ file, relativePath: `${prefix}${entry.name}` });
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
    if (batch.length === 0) break;
    for (const child of batch) await readEntry(child, `${prefix}${entry.name}/`, out);
  }
}

/**
 * Adds what was dropped. Must be called inside the drop event: the items are read before the
 * first await. Returns the root paths that were added, the dropped files' own paths, and dropped
 * archive files (.zip, .7z, .rar), which are left for the caller to open.
 */
export function addDropped(fs: BrowserFileSystem, data: DataTransfer): Promise<{ roots: string[]; files: string[]; archives: File[] }> {
  const items = [...data.items].filter((i) => i.kind === "file");
  const handles = items.map((i) => i.getAsFileSystemHandle?.());
  const entries = items.map((i) => i.webkitGetAsEntry?.() ?? null);
  const plainFiles = [...data.files];
  return (async () => {
    const roots: string[] = [];
    const files: string[] = [];
    const archives: File[] = [];
    const loose: { file: File; relativePath: string }[] = [];
    for (let i = 0; i < items.length; i++) {
      const handle = await handles[i]?.catch(() => null);
      if (handle != null && handle.kind === "directory") {
        roots.push(fs.addDirectoryHandle(handle as FileSystemDirectoryHandle));
        continue;
      }
      const entry = entries[i];
      if (entry != null && entry.isDirectory) {
        const list: { file: File; relativePath: string }[] = [];
        await readEntry(entry, "", list);
        roots.push(...fs.addFiles(list));
        continue;
      }
      const file = plainFiles[i] ?? items[i]!.getAsFile();
      if (file === null) continue;
      if (isArchivePath(file.name)) archives.push(file);
      else loose.push({ file, relativePath: file.name });
    }
    if (loose.length > 0) {
      const added = fs.addFiles(loose, "Dropped files");
      roots.push(...added);
      for (const l of loose) files.push(`${added[0]}/${l.file.name}`);
    }
    return { roots, files, archives };
  })();
}

/** Starts a download of `data` named after the last part of `path`. */
export function download(path: string, data: Uint8Array | string | Blob, type = "application/octet-stream"): void {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = splitPath(path).pop() ?? "output";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
