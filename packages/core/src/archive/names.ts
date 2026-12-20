// File names inside archives. Zips made on Japanese Windows store names in Shift_JIS (CP932) without
// saying so; the zip's UTF-8 flag or Info-ZIP's Unicode path field say when a name is UTF-8.

/** How to read zip names that are not marked UTF-8: "auto" (UTF-8 if valid, else Shift_JIS) or a TextDecoder label. */
export type NameEncoding = "auto" | (string & {});

const decoders = new Map<string, { decode(b: Uint8Array): string }>();
function decoder(label: string, fatal = false): { decode(b: Uint8Array): string } {
  const key = `${label}:${fatal}`;
  let d = decoders.get(key);
  if (d === undefined) {
    d = new TextDecoder(label, { fatal });
    decoders.set(key, d);
  }
  return d;
}

function isAscii(bytes: Uint8Array): boolean {
  for (const b of bytes) if (b >= 0x80) return false;
  return true;
}

/** Decodes a name the archive did not mark as UTF-8. */
export function decodeName(bytes: Uint8Array, encoding: NameEncoding = "auto"): string {
  if (isAscii(bytes)) return String.fromCharCode(...bytes);
  if (encoding !== "auto") return decoder(encoding).decode(bytes);
  try {
    return decoder("utf-8", true).decode(bytes);
  } catch {
    // Shift_JIS, as BMS text itself is read, so the names match the #WAV lines.
    return decoder("shift_jis").decode(bytes);
  }
}

export function decodeUtf8(bytes: Uint8Array): string {
  return decoder("utf-8").decode(bytes);
}

/**
 * An entry's path made safe and plain: "\" and "/" both separate, and drive letters, leading slashes,
 * "." and ".." are dropped, so nothing points outside the archive. "" for nothing left.
 */
export function cleanEntryPath(path: string): string {
  const out: string[] = [];
  for (const part of path.split(/[\\/]+/)) {
    if (part === "" || part === "." || part === "..") continue;
    if (out.length === 0 && /^[A-Za-z]:$/.test(part)) continue;
    out.push(part);
  }
  return out.join("/");
}

/** Entries no one wants listed: macOS resource forks and folder caches. */
export function isJunkEntry(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.startsWith("__macosx/") || lower === "__macosx" || /(^|\/)(\.ds_store|thumbs\.db|desktop\.ini)$/.test(lower);
}
