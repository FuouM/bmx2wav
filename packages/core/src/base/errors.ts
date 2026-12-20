import { t, type StringKey } from "../i18n/index.ts";

/** An error from the base library (words, buffers): a programming error rather than a chart error. */
export class BaseLibraryError extends Error {
  readonly key: StringKey;
  readonly args: unknown[];
  constructor(key: StringKey, args: unknown[] = []) {
    super(t(key, ...args));
    this.key = key;
    this.args = args;
    this.name = "BaseLibraryError";
  }
}

/** The original's BMX2WAV_INTERNAL_EXCEPTION. */
export class InternalError extends Error {
  constructor(where: string) {
    super(t("MSG_INTERNAL_ERROR", where, 0));
    this.name = "InternalError";
  }
}
