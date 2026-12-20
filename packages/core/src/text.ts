// Text decoding for BMS files: Shift_JIS (CP932) unless the file starts with a UTF-8 BOM or UTF-8 is asked for.

const BOM = [0xef, 0xbb, 0xbf];

export function hasUtf8Bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === BOM[0] && bytes[1] === BOM[1] && bytes[2] === BOM[2];
}

type Decoder = { decode(input: Uint8Array): string };
let sjis: Decoder | undefined;
let utf8: Decoder | undefined;

/** Decodes BMS text: UTF-8 when it has a BOM or `forceUtf8` is set, Shift_JIS otherwise. */
export function decodeText(bytes: Uint8Array, forceUtf8 = false): string {
  if (hasUtf8Bom(bytes)) {
    utf8 ??= new TextDecoder("utf-8");
    return utf8.decode(bytes.subarray(3));
  }
  if (forceUtf8) {
    utf8 ??= new TextDecoder("utf-8");
    return utf8.decode(bytes);
  }
  sjis ??= new TextDecoder("shift_jis");
  return sjis.decode(bytes);
}

/** Splits into lines on CRLF, LF or CR. A final empty line after a trailing newline is not returned. */
export function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** TtString::Strip: trims spaces, tabs and line breaks from both ends. */
export function strip(text: string): string {
  return text.replace(/^[ \t\r\n\v\f]+|[ \t\r\n\v\f]+$/g, "");
}

let sjisTable: Map<string, number> | undefined;

/** Builds the reverse of the platform's Shift_JIS decoder once. */
function shiftJisTable(): Map<string, number> {
  if (sjisTable !== undefined) return sjisTable;
  const table = new Map<string, number>();
  const decoder = new TextDecoder("shift_jis", { fatal: true });
  const tryAdd = (bytes: number[]) => {
    try {
      const s = decoder.decode(new Uint8Array(bytes));
      if (s.length === 1 && !table.has(s)) table.set(s, bytes.length === 1 ? bytes[0]! : (bytes[0]! << 8) | bytes[1]!);
    } catch {
      // not a character
    }
  };
  for (let b = 0x00; b <= 0xdf; b += 1) if (b < 0x80 || b >= 0xa1) tryAdd([b]);
  for (let lead = 0x81; lead <= 0xfc; lead += 1) {
    if (lead >= 0xa0 && lead <= 0xdf) continue;
    for (let trail = 0x40; trail <= 0xfc; trail += 1) if (trail !== 0x7f) tryAdd([lead, trail]);
  }
  sjisTable = table;
  return table;
}

/** Encodes text as Shift_JIS (CP932), with "?" for characters it cannot hold. */
export function encodeShiftJis(text: string): Uint8Array {
  const table = shiftJisTable();
  const out: number[] = [];
  for (const ch of text) {
    const code = table.get(ch);
    if (code === undefined) out.push(0x3f);
    else if (code > 0xff) out.push(code >> 8, code & 0xff);
    else out.push(code);
  }
  return new Uint8Array(out);
}
