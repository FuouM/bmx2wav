// Opening BMS packages from .zip / .7z / .rar files, and saving the download list as one zip.
// A zip is read straight from the File, one entry at a time, when the converter asks for it.
// 7z and RAR go through libarchive in a worker (archive-worker.ts), loaded only then.
import {
  archiveStem,
  cleanEntryPath,
  isJunkEntry,
  looksLikeZip,
  openArchive,
  sniffArchive,
  ZipWriter,
  type ArchiveFile,
  type ByteSource,
} from "@bmx2wav/core/archive";
import type { ArchiveWorkerMessage } from "./archive-worker.ts";

/** Random access to a Blob or File without reading it whole. */
export function blobSource(blob: Blob): ByteSource {
  return {
    size: blob.size,
    read: async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()),
  };
}

function extractInWorker(file: Blob, onProgress: (count: number) => void): Promise<ArchiveFile[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./archive-worker.ts", import.meta.url), { type: "module" });
    const files: ArchiveFile[] = [];
    const finish = (error?: Error) => {
      worker.terminate();
      if (error === undefined) resolve(files);
      else reject(error);
    };
    worker.onmessage = (ev: MessageEvent<ArchiveWorkerMessage>) => {
      const m = ev.data;
      if (m.type === "file") {
        const path = cleanEntryPath(m.path);
        if (path === "" || isJunkEntry(path)) return;
        const blob = m.blob;
        files.push({ path, size: m.size, read: async () => new Uint8Array(await blob.arrayBuffer()) });
        onProgress(files.length);
      } else if (m.type === "done") finish();
      else finish(new Error(m.message));
    };
    worker.onerror = (ev) => finish(new Error(ev.message || "The archive could not be read."));
    worker.postMessage(file);
  });
}

/** The files of an archive the user picked. `onProgress` counts files extracted (7z / RAR). */
export async function openArchiveFile(file: Blob, onProgress: (count: number) => void = () => {}): Promise<ArchiveFile[]> {
  const source = blobSource(file);
  // Zips (and anything ending like one) are read in place; the rest is extracted in a worker.
  if (sniffArchive(await source.read(0, 8)) === "zip" || typeof Worker === "undefined" || (await looksLikeZip(source))) return (await openArchive(source)).files;
  return extractInWorker(file, onProgress);
}

/** The name a kept file gets in the zip: its path without the leading "/", archive roots without ".zip". */
export function zipEntryName(path: string): string {
  const parts = path.split(/[\\/]+/).filter((p) => p !== "");
  if (parts.length > 1) parts[0] = archiveStem(parts[0]!);
  return parts.join("/");
}

/** A file name for the zip of `paths`: named after their folder when they share one. */
export function zipFileName(paths: string[]): string {
  const tops = new Set(paths.map((p) => p.split(/[\\/]+/).find((x) => x !== "") ?? ""));
  const only = tops.size === 1 ? [...tops][0]! : "";
  return only === "" ? "bmx2wav-output.zip" : `${archiveStem(only)}-bmx2wav.zip`;
}

/**
 * The kept files as one zip, built a file at a time: each piece becomes a Blob right away, so at
 * most one file's bytes are in the page's memory.
 */
export async function zipKept(list: { path: string; data: Blob }[], onProgress: (done: number) => void = () => {}): Promise<Blob> {
  const parts: Blob[] = [];
  const writer = new ZipWriter((chunk) => void parts.push(new Blob([chunk as BlobPart])));
  let done = 0;
  for (const d of list) {
    await writer.add(zipEntryName(d.path), new Uint8Array(await d.data.arrayBuffer()));
    onProgress(++done);
  }
  await writer.finish();
  return new Blob(parts, { type: "application/zip" });
}
