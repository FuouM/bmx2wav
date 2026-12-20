// A BMS "word": two base-36 digits, 00 to ZZ, stored as a number 0 to 1295.
import { WORD_MAX_VALUE, WORD_MIN_VALUE } from "../constants.ts";
import { BaseLibraryError } from "./errors.ts";

export type Word = number;

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function hex36ToInteger(c: string | undefined): number {
  if (c === undefined || c.length !== 1) return -1;
  const code = c.charCodeAt(0);
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 90) return code - 55;
  if (code >= 97 && code <= 122) return code - 87;
  return -1;
}

export function isHex36(c: string | undefined): boolean {
  return hex36ToInteger(c) >= 0;
}

/** Whether `text` has two base-36 digits at `offset`. */
export function canConstructAsWord(text: string, offset = 0): boolean {
  return isHex36(text[offset]) && isHex36(text[offset + 1]);
}

/** The word of the two characters at `offset`; throws when they are not base-36 digits. */
export function word(text: string, offset = 0): Word {
  const msb = text[offset];
  const lsb = text[offset + 1];
  const a = hex36ToInteger(msb);
  const b = hex36ToInteger(lsb);
  if (a < 0 || b < 0) {
    throw new BaseLibraryError("MSG_INVALID_CHAR_USED_AS_WORD", [`${msb ?? ""}${lsb ?? ""}`]);
  }
  return a * 36 + b;
}

export function wordToString(value: Word): string {
  if (!Number.isInteger(value) || value < WORD_MIN_VALUE || value > WORD_MAX_VALUE) {
    throw new BaseLibraryError("MSG_INVALID_WORD_VALUE_USED", [value]);
  }
  return DIGITS[Math.floor(value / 36)]! + DIGITS[value % 36]!;
}

/** "1Z" to 71: shorthand for constants in the code. */
export const w = (text: string): Word => word(text);

/** An object with where it is in the chart. */
export interface ObjectWithLocation {
  barNumber: number;
  channelNumber: Word;
  objectNumber: Word;
}
