import { STRINGS, type StringKey } from "./strings.ts";
import { sprintf } from "../format.ts";

export type Language = "en" | "ja";
export type { StringKey };

let current: Language = "en";

/** Sets the language every later `t()` call uses. */
export function setLanguage(language: Language): void {
  current = language;
}

export function getLanguage(): Language {
  return current;
}

/** Picks "ja" for a Japanese locale and "en" otherwise, like the original's "Auto" language. */
export function detectLanguage(locale: string | undefined): Language {
  return locale !== undefined && locale.toLowerCase().startsWith("ja") ? "ja" : "en";
}

/** The string for `key` in the current language, formatted printf-style with `args`. */
export function t(key: StringKey, ...args: unknown[]): string {
  const entry = STRINGS[key];
  const text: string = entry[current];
  return args.length === 0 ? text : sprintf(text, ...args);
}

/** The string without Windows menu accelerators ("&File" becomes "File"). */
export function tPlain(key: StringKey, ...args: unknown[]): string {
  return stripAccelerator(t(key, ...args));
}

export function stripAccelerator(text: string): string {
  return text.replace(/\(&[A-Za-z0-9]\)/g, "").replace(/&&/g, "\u0000").replace(/&/g, "").replace(/\u0000/g, "&");
}
