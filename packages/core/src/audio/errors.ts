import { ErrorLevel } from "../constants.ts";
import { t } from "../i18n/index.ts";

export type AudioErrorKind = "Open" | "WavRead" | "WavWrite" | "OggOpen" | "OggRead" | "InvalidWav" | "UnsupportedWav";

/** A problem with one audio file. Every kind is NeedFix except a failed write (Fatal). */
export class AudioFileError extends Error {
  readonly kind: AudioErrorKind;
  readonly path: string;
  readonly errorLevel: ErrorLevel;

  constructor(kind: AudioErrorKind, path: string, detail: string | number = "") {
    super(AudioFileError.text(kind, path, detail));
    this.kind = kind;
    this.path = path;
    this.errorLevel = kind === "WavWrite" ? ErrorLevel.Fatal : ErrorLevel.NeedFix;
    this.name = "AudioFileError";
  }

  private static text(kind: AudioErrorKind, path: string, detail: string | number): string {
    switch (kind) {
      case "Open":
        return t("MSG_AUDIO_FILE_OPEN_ERROR", path, detail);
      case "WavRead":
        return t("MSG_WAV_FILE_READ_ERROR", path, detail);
      case "WavWrite":
        return t("MSG_WAV_FILE_WRITE_ERROR", path, detail);
      case "OggOpen":
        return t("MSG_OGG_FILE_OPEN_ERROR", path, Number(detail) || 0);
      case "OggRead":
        return t("MSG_OGG_FILE_READ_ERROR", path);
      case "InvalidWav":
        return t("MSG_INVALID_WAV_FILE_FORMAT", path, detail);
      case "UnsupportedWav":
        return t("MSG_UNSUPPORTED_WAV_FILE_FORMAT", path, detail);
    }
  }
}
