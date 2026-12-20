// 7z, RAR and the other formats, read with libarchive compiled to WebAssembly by libarchive.js (MIT;
// libarchive itself is BSD). Its build sets a UTF-8 locale, so Japanese names in 7z and RAR archives
// come through. The whole archive has to be in memory (7z is usually one solid stream), so the files
// are handed out one by one as they are extracted, and the archive is closed at the end.
// Loaded only when such an archive is opened.
/// <reference path="./libarchive-js.d.ts" />

export interface LibarchiveOptions {
  /**
   * Set on the Emscripten module before it starts, e.g. `{ locateFile: () => wasmUrl }` when a
   * bundler moved libarchive.wasm. Node finds the file in the package by itself.
   */
  moduleOptions?: Record<string, unknown>;
}

interface RunCode {
  openArchive(ptr: number, size: number, passphrase: string | null, locale: string): number;
  getNextEntry(archive: number): number;
  getFileData(archive: number, size: number): number;
  skipEntry(archive: number): number;
  closeArchive(archive: number): void;
  getEntrySize(entry: number): number;
  getEntryName(entry: number): string | null;
  getEntryType(entry: number): number;
  entryIsEncrypted(entry: number): number;
  getError(archive: number): string | null;
  malloc(size: number): number;
}
interface Module {
  runCode: RunCode;
  HEAPU8: Uint8Array;
  _free(ptr: number): void;
  initFunctions(): void;
}

const REGULAR_FILE = 0o100000;

let loaded: Promise<Module> | undefined;

function load(options: LibarchiveOptions): Promise<Module> {
  loaded ??= (async () => {
    const [{ default: factory }, { WasmModule }] = await Promise.all([
      import("libarchive.js/src/webworker/wasm-gen/libarchive.js"),
      import("libarchive.js/src/webworker/wasm-module.js"),
    ]);
    // Quiet by default: libarchive prints its read errors, which come back as exceptions anyway.
    const module = (await factory(Object.assign(new WasmModule(), { print() {}, printErr() {} }, options.moduleOptions ?? {}))) as Module;
    module.initFunctions();
    return module;
  })();
  loaded.catch(() => (loaded = undefined));
  return loaded;
}

/**
 * Extracts every regular file of an archive in memory, calling `onFile` for each in archive order.
 * Throws for encrypted archives and for data libarchive cannot read.
 */
export async function extractWithLibarchive(
  data: Uint8Array,
  onFile: (path: string, data: Uint8Array) => void | Promise<void>,
  options: LibarchiveOptions = {},
): Promise<void> {
  const m = await load(options);
  const run = m.runCode;
  const ptr = run.malloc(Math.max(1, data.length));
  if (ptr === 0) throw new Error("Not enough memory to open the archive.");
  m.HEAPU8.set(data, ptr);
  const archive = run.openArchive(ptr, data.length, null, "en_US.UTF-8");
  try {
    if (archive === 0) throw new Error("The archive could not be opened.");
    let index = 0;
    for (;;) {
      const entry = run.getNextEntry(archive);
      if (entry === 0) break;
      index += 1;
      if ((run.getEntryType(entry) & 0o170000) !== REGULAR_FILE) {
        run.skipEntry(archive);
        continue;
      }
      if (run.entryIsEncrypted(entry)) throw new Error("Encrypted archives are not supported.");
      const path = run.getEntryName(entry) ?? `file-${index}`;
      const size = run.getEntrySize(entry);
      let bytes = new Uint8Array(0);
      if (size > 0) {
        const at = run.getFileData(archive, size);
        if (at <= 0) throw new Error(`${path}: ${run.getError(archive) ?? "could not be extracted"}`);
        bytes = m.HEAPU8.slice(at, at + size);
        m._free(at);
      } else {
        run.skipEntry(archive);
      }
      await onFile(path, bytes);
    }
    const error = run.getError(archive);
    if (index === 0 && error) throw new Error(error);
  } finally {
    if (archive !== 0) run.closeArchive(archive);
    m._free(ptr);
  }
}
