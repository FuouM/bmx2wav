import { ErrorLevel } from "../constants.ts";
import { t } from "../i18n/index.ts";
import { type ObjectWithLocation, wordToString } from "../base/word.ts";
import type { BmsDescriptionError } from "../parser/errors.ts";
import type { RawLine } from "../parser/raw-line.ts";

export type ConvertErrorKind =
  | "MessageOnly"
  | "BmsDescription"
  | "BmsonDescription"
  | "Bmson"
  | "AudioFile"
  | "BadAllocation"
  | "BmsFileAccess"
  | "EntriedAudioFileNotFound"
  | "OutputFileIsInputFilePath"
  | "InvalidFormatAsBpmHeader"
  | "InvalidFormatAsExtendedBpmChangeValue"
  | "InvalidFormatAsStopSequence"
  | "InvalidFormatAsLongNoteObjectHeader"
  | "LongNoteObjectInvalidEnclose"
  | "LongNoteObjectNotEnclosed"
  | "NotEntriedWavWasUsed"
  | "InvalidFormatAsBpmChangeValue"
  | "ExtendedBpmChangeEntryNotExist"
  | "StopSequenceEntryNotExist"
  | "OutputFileAccess";

/** Something that went wrong or was noted during a conversion, with how serious it is. */
export class ConvertError {
  readonly kind: ConvertErrorKind;
  errorLevel: ErrorLevel;
  readonly message: string;
  /** The BMS line, for parser errors (BmsDescription). */
  readonly line: RawLine | undefined;

  constructor(kind: ConvertErrorKind, errorLevel: ErrorLevel, message: string, line?: RawLine) {
    this.kind = kind;
    this.errorLevel = errorLevel;
    this.message = message;
    this.line = line;
  }

  /** A message-only note (Warning): what the converter assumed instead. */
  static message(message: string): ConvertError {
    return new ConvertError("MessageOnly", ErrorLevel.Warning, message);
  }

  static fromParser(e: BmsDescriptionError): ConvertError {
    return new ConvertError("BmsDescription", e.errorLevel, e.message, e.line);
  }
}

const loc = (o: ObjectWithLocation) => [o.barNumber, wordToString(o.channelNumber), wordToString(o.objectNumber)] as const;

/** The original's converter exceptions, each with its level and message. */
export const Errors = {
  bmsFileAccess: (path: string, reason: string) => new ConvertError("BmsFileAccess", ErrorLevel.ImmediatelyAbort, t("MSG_BMS_FILE_ACCESS_ERROR", path, reason)),
  bmsonDescription: (message: string) => new ConvertError("BmsonDescription", ErrorLevel.ImmediatelyAbort, message),
  bmson: (message: string) => new ConvertError("Bmson", ErrorLevel.ImmediatelyAbort, message),
  badAllocation: (what: string) => new ConvertError("BadAllocation", ErrorLevel.ImmediatelyAbort, t("MSG_BAD_ALLOCATION", what)),
  audioFile: (level: ErrorLevel, message: string) => new ConvertError("AudioFile", level, message),
  entriedAudioFileNotFound: (n: number, path: string) => new ConvertError("EntriedAudioFileNotFound", ErrorLevel.NeedFix, t("MSG_ENTRIED_AUDIO_FILE_NOT_FOUND", wordToString(n), path)),
  outputFileIsInputFilePath: (n: number, path: string) => new ConvertError("OutputFileIsInputFilePath", ErrorLevel.Fatal, t("MSG_OUTPUT_FILE_IS_INPUT_FILE_PATH", wordToString(n), path)),
  invalidBpmHeader: () => new ConvertError("InvalidFormatAsBpmHeader", ErrorLevel.NeedFix, t("MSG_INVALID_FORMAT_AS_BPM_HEADER")),
  invalidExtendedBpm: (n: number) => new ConvertError("InvalidFormatAsExtendedBpmChangeValue", ErrorLevel.NeedFix, t("MSG_INVALID_FORMAT_AS_EXTENDED_BPM", wordToString(n))),
  invalidStopSequence: (n: number) => new ConvertError("InvalidFormatAsStopSequence", ErrorLevel.NeedFix, t("MSG_INVALID_FORMAT_AS_STOP_SEQUENCE", wordToString(n))),
  invalidLnobj: () => new ConvertError("InvalidFormatAsLongNoteObjectHeader", ErrorLevel.NeedFix, t("MSG_INVALID_FORMAT_AS_LNOBJ_HEADER")),
  longNoteInvalidEnclose: (start: ObjectWithLocation, end: ObjectWithLocation) =>
    new ConvertError(
      "LongNoteObjectInvalidEnclose",
      ErrorLevel.NeedFix,
      t("MSG_LN_OBJECT_INVALID_ENCLOSE", t("MSG_LN_OBJECT_INVALID_ENCLOSE_ADD", ...loc(start)), t("MSG_LN_OBJECT_INVALID_ENCLOSE_ADD", ...loc(end))),
    ),
  longNoteNotEnclosed: (o: ObjectWithLocation) => new ConvertError("LongNoteObjectNotEnclosed", ErrorLevel.Tiny, t("MSG_LN_OBJECT_NOT_ENCLOSED", ...loc(o))),
  notEntriedWavWasUsed: (o: ObjectWithLocation) => new ConvertError("NotEntriedWavWasUsed", ErrorLevel.Tiny, t("MSG_NOT_ENTRIED_WAV_WAS_USED", ...loc(o))),
  invalidBpmChange: (bar: number, n: number) => new ConvertError("InvalidFormatAsBpmChangeValue", ErrorLevel.NeedFix, t("MSG_INVALID_FORMAT_AS_BPM_CHANGE", bar, wordToString(n))),
  extendedBpmEntryNotExist: (bar: number, n: number) => new ConvertError("ExtendedBpmChangeEntryNotExist", ErrorLevel.NeedFix, t("MSG_EX_BPM_CHANGE_ENTRY_NOT_EXIST", bar, wordToString(n))),
  stopSequenceEntryNotExist: (bar: number, n: number) => new ConvertError("StopSequenceEntryNotExist", ErrorLevel.NeedFix, t("MSG_STOP_SEQUENCE_ENTRY_NOT_EXIST", bar, wordToString(n))),
  outputFileAccess: (path: string, reason: string) => new ConvertError("OutputFileAccess", ErrorLevel.ImmediatelyAbort, t("MSG_OUTPUT_FILE_ACCESS_ERROR", path, reason)),
};
