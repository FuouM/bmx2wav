export const VERSION = "3.0.0-alpha.1";
export const ORIGINAL_VERSION = "2.2.1";
export const APPLICATION_NAME = "BMX2WAV";

export const DEFAULT_BAR_RESOLUTION_COUNT = 1;
export const BAR_RESOLUTION_MAX = 1048576;
export const WORD_MIN_VALUE = 0;
export const WORD_MAX_VALUE = 1295;
export const WORD_MAX_COUNT = 1296;
export const BAR_MAX_VALUE = 999;
export const BAR_MAX_COUNT = 1000;

/** How serious an error is. A smaller number is more serious. */
export const ErrorLevel = {
  Internal: 0,
  ImmediatelyAbort: 1,
  Fatal: 2,
  NeedFix: 3,
  Tiny: 4,
  Warning: 5,
  None: 6,
} as const;
export type ErrorLevel = (typeof ErrorLevel)[keyof typeof ErrorLevel];

const ERROR_LEVEL_NAMES = ["Internal", "ImmediatelyAbort", "Fatal", "NeedFix", "Tiny", "Warning", "None"] as const;
export type ErrorLevelName = (typeof ERROR_LEVEL_NAMES)[number];

export function errorLevelToString(level: number): string {
  return ERROR_LEVEL_NAMES[level] ?? String(level);
}

export function errorLevelFromString(name: string): ErrorLevel | undefined {
  const i = ERROR_LEVEL_NAMES.indexOf(name as ErrorLevelName);
  return i < 0 ? undefined : (i as ErrorLevel);
}

/** Chart files the app and the command line pick up in folders and archives. */
export const CHART_EXTENSIONS = [".bms", ".bme", ".bml", ".pms", ".bmson"];
