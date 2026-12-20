import { t } from "../i18n/index.ts";

/** A BMSON chart that cannot be expressed as BMS data. Stops the conversion (ImmediatelyAbort). */
export class BmsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BmsonError";
  }
  static contradiction(reason: string): BmsonError {
    return new BmsonError(t("MSG_BMSON_BMSON_DATA_CONTRADICTION", reason));
  }
  static barOutOfRange(): BmsonError {
    return new BmsonError(t("MSG_BMSON_BAR_IS_OUT_OF_BMS_RANGE"));
  }
  static tooManyObjects(kind: string): BmsonError {
    return new BmsonError(t("MSG_BMSON_NUMBER_OF_OBJECTS_IS_OUT_OF_BMS_RANGE", kind));
  }
  static outOfLineRange(): BmsonError {
    return new BmsonError(t("MSG_BMSON_BMSON_OBJECT_IS_OUT_OF_BMSON_LINE_RANGE"));
  }
}
