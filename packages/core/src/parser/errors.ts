import { ErrorLevel } from "../constants.ts";
import { t, type StringKey } from "../i18n/index.ts";
import type { RawLine } from "./raw-line.ts";

/** What went wrong in a BMS description, one kind per exception class of the original. */
export type BmsDescriptionKind =
  | "NoBeginningEndRandom"
  | "HeaderCollision"
  | "InvalidBpm"
  | "InvalidLnobj"
  | "ObjectCollision"
  | "BarLengthChangeCollision"
  | "InvalidChannelOrHeaderSyntax"
  | "CorrespondingEndIfIsNothing"
  | "InvalidRandomStatementValue"
  | "CorrespondingIfIsNothing"
  | "InvalidBarLengthChangeValue"
  | "InvalidObjectExpression"
  | "InvalidExtendedBpm"
  | "InvalidStopSequence"
  | "UndefinedObjectUsed"
  | "DefinedObjectNotUsed"
  | "ResolutionExceededLimit"
  | "Custom";

const DEFAULT_LEVEL: Record<BmsDescriptionKind, ErrorLevel> = {
  NoBeginningEndRandom: ErrorLevel.Tiny,
  HeaderCollision: ErrorLevel.NeedFix,
  InvalidBpm: ErrorLevel.NeedFix,
  InvalidLnobj: ErrorLevel.NeedFix,
  ObjectCollision: ErrorLevel.NeedFix,
  BarLengthChangeCollision: ErrorLevel.NeedFix,
  InvalidChannelOrHeaderSyntax: ErrorLevel.NeedFix,
  CorrespondingEndIfIsNothing: ErrorLevel.Tiny,
  InvalidRandomStatementValue: ErrorLevel.Fatal,
  CorrespondingIfIsNothing: ErrorLevel.Tiny,
  InvalidBarLengthChangeValue: ErrorLevel.NeedFix,
  InvalidObjectExpression: ErrorLevel.NeedFix,
  InvalidExtendedBpm: ErrorLevel.NeedFix,
  InvalidStopSequence: ErrorLevel.NeedFix,
  UndefinedObjectUsed: ErrorLevel.NeedFix,
  DefinedObjectNotUsed: ErrorLevel.NeedFix,
  ResolutionExceededLimit: ErrorLevel.ImmediatelyAbort,
  Custom: ErrorLevel.Warning,
};

const MESSAGE_KEY: Record<Exclude<BmsDescriptionKind, "Custom">, StringKey> = {
  NoBeginningEndRandom: "MSG_P_NO_BEGINNING_END_RAMDOM",
  HeaderCollision: "MSG_P_HEADER_COLLISION",
  InvalidBpm: "MSG_P_INVALID_BPM",
  InvalidLnobj: "MSG_P_INVALID_LNOBJ",
  ObjectCollision: "MSG_P_OBJECT_COLLISION",
  BarLengthChangeCollision: "MSG_P_BAR_LENGTH_CHANGE_COLLISION",
  InvalidChannelOrHeaderSyntax: "MSG_P_INVALID_CHANNEL_OR_HEADER_SYNTAX",
  CorrespondingEndIfIsNothing: "MSG_P_CORRESPONDING_END_IF_IS_NOTING",
  InvalidRandomStatementValue: "MSG_P_INVALID_RANDOM_STATEMENT_VALUE",
  CorrespondingIfIsNothing: "MSG_P_CORRESPONDING_IF_IS_NOTIONG",
  InvalidBarLengthChangeValue: "MSG_P_INVALID_BAR_LENGTH_CHANGE_VALUE",
  InvalidObjectExpression: "MSG_P_INVALID_OBJECT_EXPRESSION",
  InvalidExtendedBpm: "MSG_P_INVALID_EXTENDED_BPM",
  InvalidStopSequence: "MSG_P_INVALID_STOP_SEQUENCE",
  UndefinedObjectUsed: "MSG_P_UNDEFINED_OBJECT_USED",
  DefinedObjectNotUsed: "MSG_P_DEFINED_OBJECT_NOT_USED",
  ResolutionExceededLimit: "MSG_P_RESOLUTION_EXCEEDED_LIMIT",
};

/** An error in the BMS text, with the line it was found on. */
export class BmsDescriptionError {
  readonly kind: BmsDescriptionKind;
  readonly line: RawLine;
  errorLevel: ErrorLevel;
  readonly message: string;
  readonly details: Record<string, unknown>;

  constructor(kind: BmsDescriptionKind, line: RawLine, args: unknown[] = [], details: Record<string, unknown> = {}, level?: ErrorLevel, customMessage?: string) {
    this.kind = kind;
    this.line = line;
    this.errorLevel = level ?? DEFAULT_LEVEL[kind];
    this.details = details;
    this.message = kind === "Custom" ? (customMessage ?? "") : t(MESSAGE_KEY[kind], ...args);
  }
}

/** The BMS file could not be read. */
export class FileAccessError extends Error {
  readonly path: string;
  readonly reason: string;
  constructor(path: string, reason: string) {
    super(t("MSG_P_FILE_ACCESS_ERROR", path, reason));
    this.path = path;
    this.reason = reason;
    this.name = "FileAccessError";
  }
}
