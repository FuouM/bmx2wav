// Extracts a 7z / RAR archive with libarchive (WebAssembly) off the main thread. Each file goes back
// as a Blob as soon as it is out, so the page never holds the whole package as one array, and the
// worker is ended afterwards, which gives libarchive's memory back.
import { extractWithLibarchive } from "@bmx2wav/core/archive";
import wasmUrl from "libarchive.js/src/webworker/wasm-gen/libarchive.wasm?url";

export type ArchiveWorkerMessage =
  | { type: "file"; path: string; size: number; blob: Blob }
  | { type: "done" }
  | { type: "error"; message: string };

const post = (m: ArchiveWorkerMessage) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (ev: MessageEvent<File | Blob>) => {
  try {
    const bytes = new Uint8Array(await ev.data.arrayBuffer());
    await extractWithLibarchive(bytes, (path, data) => post({ type: "file", path, size: data.length, blob: new Blob([data as BlobPart]) }), {
      moduleOptions: { locateFile: () => wasmUrl },
    });
    post({ type: "done" });
  } catch (e) {
    post({ type: "error", message: e instanceof Error ? e.message : String(e) });
  }
};
