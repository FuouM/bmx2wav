export type RawLineType = "Undefined" | "Header" | "Channel" | "FlowControl" | "Other";

/** One line of the BMS file as read: its number, the original text and how it splits. */
export interface RawLine {
  number: number;
  original: string;
  type: RawLineType;
  key: string;
  value: string;
}
