// List columns and display filters, ported from bmx2wav.base.nut / bmx2wav.class.nut so scripts
// can build their own the same way.
import { errorLevelToString } from "./constants.ts";
import { parseInteger, sprintf } from "./format.ts";
import { t } from "./i18n/index.ts";
import * as Path from "./path.ts";
import type { BmsData } from "./base/bms-data.ts";
import type { ConvertParameter } from "./convert/parameter.ts";

/** A BMS in a list: the main window's entries and the searcher's results. */
export interface ListEntry {
  path: string;
  bmsData?: BmsData | undefined;
  /** Its own parameter, when it does not use the common one. */
  parameter?: ConvertParameter | undefined;
  /** Cached playing time (seconds), undefined when it could not be worked out. */
  playingTime?: number | undefined;
}

export interface Column {
  name: string;
  displayCell(entry: ListEntry): string;
  compare(x: ListEntry, y: ListEntry): number;
}

export interface ColumnGroup {
  name: string;
  columns: Column[];
}

const stringCompare = (x: string, y: string): number => {
  if (x === "") return y === "" ? 0 : 1;
  if (y === "") return -1;
  const a = x.toLowerCase();
  const b = y.toLowerCase();
  return a < b ? -1 : a > b ? 1 : 0;
};
const cmp = (a: number, b: number) => (a < b ? -1 : a > b ? 1 : 0);

/** Entries without parsed data sort last. */
function withData(f: (x: ListEntry & { bmsData: BmsData }, y: ListEntry & { bmsData: BmsData }) => number) {
  return (x: ListEntry, y: ListEntry): number => {
    if (x.bmsData === undefined) return y.bmsData === undefined ? 0 : 1;
    if (y.bmsData === undefined) return -1;
    return f(x as ListEntry & { bmsData: BmsData }, y as ListEntry & { bmsData: BmsData });
  };
}

export type HeaderCompare = "string" | "integerAsc" | "integerDesc";

export function headerColumn(header: string, compare: HeaderCompare = "string", name = `#${header}`): Column {
  const value = (e: ListEntry) => e.bmsData?.headers.get(header) ?? "";
  const integer = (s: string) => parseInteger(s);
  return {
    name,
    displayCell: (e) => e.bmsData?.headers.get(header) ?? "-",
    compare: withData((x, y) => {
      if (compare === "string") return stringCompare(value(x), value(y));
      const a = integer(value(x));
      const b = integer(value(y));
      if (a === undefined) return b !== undefined ? 1 : 0;
      if (b === undefined) return -1;
      return compare === "integerAsc" ? cmp(a, b) : cmp(b, a);
    }),
  };
}

export function playerColumn(): Column {
  const base = headerColumn("PLAYER", "integerAsc");
  return {
    ...base,
    displayCell: (e) => {
      const v = base.displayCell(e);
      return ({ "1": "1P", "2": "2P", "3": "DP", "4": "Battle Play" } as Record<string, string>)[v] ?? v;
    },
  };
}

export const objectCountColumn = (): Column => ({
  name: t("MAIN_COLUMN_NAME_OBJECT_COUNT"),
  displayCell: (e) => (e.bmsData === undefined ? "-" : String(e.bmsData.objectCount())),
  compare: withData((x, y) => cmp(y.bmsData.objectCount(), x.bmsData.objectCount())),
});

export const objectOf1PCountColumn = (): Column => ({
  name: t("MAIN_COLUMN_NAME_OBJECT_OF_1P_COUNT"),
  displayCell: (e) => (e.bmsData === undefined ? "-" : String(e.bmsData.objectCountOf1P())),
  compare: withData((x, y) => cmp(y.bmsData.objectCountOf1P(), x.bmsData.objectCountOf1P())),
});

export const objectOf2PCountColumn = (): Column => ({
  name: t("MAIN_COLUMN_NAME_OBJECT_OF_2P_COUNT"),
  displayCell: (e) => (e.bmsData === undefined ? "-" : String(e.bmsData.objectCountOf2P())),
  compare: withData((x, y) => cmp(y.bmsData.objectCountOf2P(), x.bmsData.objectCountOf2P())),
});

export const mostSeriousErrorColumn = (): Column => ({
  name: t("MAIN_COLUMN_NAME_MOST_SERIOUS_ERROR"),
  displayCell: (e) => (e.bmsData === undefined ? "-" : errorLevelToString(e.bmsData.mostSeriousErrorLevel)),
  compare: withData((x, y) => cmp(y.bmsData.mostSeriousErrorLevel, x.bmsData.mostSeriousErrorLevel)),
});

export const randomStatementColumn = (): Column => ({
  name: t("MAIN_COLUMN_NAME_RANDOM_STATEMENT"),
  displayCell: (e) =>
    e.bmsData === undefined ? "-" : e.bmsData.hasRandomStatement ? t("MAIN_COLUMN_NAME_RANDOM_STATEMENT_EXIST") : t("MAIN_COLUMN_NAME_RANDOM_STATEMENT_NOT_EXIST"),
  compare: withData((x, y) => cmp(y.bmsData.hasRandomStatement ? 1 : 0, x.bmsData.hasRandomStatement ? 1 : 0)),
});

export const fullPathColumn = (): Column => ({
  name: t("MAIN_COLUMN_NAME_FULL_PATH"),
  displayCell: (e) => e.path,
  compare: (x, y) => stringCompare(x.path, y.path),
});

export const basenameColumn = (): Column => ({
  name: t("MAIN_COLUMN_NAME_BASENAME"),
  displayCell: (e) => Path.basename(e.path),
  compare: (x, y) => stringCompare(Path.basename(x.path), Path.basename(y.path)),
});

const parentDir = (e: ListEntry) => Path.basename(Path.dirname(e.path));
const grandParentDir = (e: ListEntry) => Path.basename(Path.dirname(Path.dirname(e.path)));

export const parentDirectoryColumn = (): Column => ({
  name: t("MAIN_COLUMN_NAME_PARENT_DIRECTORY"),
  displayCell: parentDir,
  compare: (x, y) => stringCompare(parentDir(x), parentDir(y)),
});

export const parentsParentDirectoryColumn = (): Column => ({
  name: t("MAIN_COLUMN_NAME_PARENTS_PARENT_DIRECTORY"),
  displayCell: grandParentDir,
  compare: (x, y) => stringCompare(grandParentDir(x), grandParentDir(y)),
});

/** m:ss, or "Error" when a BPM or STOP cannot be read. */
export function formatPlayingTime(seconds: number | undefined): string {
  if (seconds === undefined) return "Error";
  const minute = Math.trunc(seconds / 60);
  const second = Math.trunc(seconds - 60 * minute);
  return sprintf("%d:%02d", minute, second);
}

const playingTime = (e: ListEntry): number | undefined => {
  if (e.bmsData === undefined) return undefined;
  if (!("playingTime" in e) || e.playingTime === undefined) e.playingTime = e.bmsData.calculatePlayingTime();
  return e.playingTime;
};

export const playingTimeColumn = (): Column => ({
  name: t("MAIN_COLUMN_NAME_PLAYING_TIME"),
  displayCell: (e) => (e.bmsData === undefined ? "-" : formatPlayingTime(playingTime(e))),
  compare: withData((x, y) => cmp(playingTime(x) ?? -1, playingTime(y) ?? -1)),
});

/** Which parameter the entry uses, with the common parameter's name. */
export const parameterColumn = (commonName: () => string): Column => ({
  name: t("MAIN_COLUMN_NAME_PARAMETER"),
  displayCell: (e) => (e.parameter !== undefined ? e.parameter.name + t("MAIN_COLUMN_NAME_PARAMETER_INDIVIDUAL") : commonName() + t("MAIN_COLUMN_NAME_PARAMETER_COMMON")),
  compare: (x, y) => cmp(x.parameter === undefined ? 1 : 0, y.parameter === undefined ? 1 : 0),
});

/** The main window's three column groups, as bmx2wav.class.nut sets them up. */
export function mainColumnGroups(commonName: () => string): ColumnGroup[] {
  return [
    {
      name: t("MAIN_COLUMN_GROUP_NAME_SIMPLE"),
      columns: [parameterColumn(commonName), headerColumn("TITLE"), headerColumn("ARTIST"), playerColumn(), headerColumn("PLAYLEVEL", "integerDesc")],
    },
    {
      name: t("MAIN_COLUMN_GROUP_NAME_DETAILS"),
      columns: [
        parameterColumn(commonName),
        headerColumn("TITLE"),
        headerColumn("ARTIST"),
        headerColumn("GENRE"),
        playerColumn(),
        headerColumn("PLAYLEVEL", "integerDesc"),
        headerColumn("BPM", "integerAsc"),
        mostSeriousErrorColumn(),
        playingTimeColumn(),
      ],
    },
    {
      name: t("MAIN_COLUMN_GROUP_NAME_VARIOUS"),
      columns: [
        parameterColumn(commonName),
        playerColumn(),
        headerColumn("TITLE"),
        headerColumn("ARTIST"),
        objectCountColumn(),
        objectOf1PCountColumn(),
        objectOf2PCountColumn(),
        randomStatementColumn(),
        parentDirectoryColumn(),
        parentsParentDirectoryColumn(),
        fullPathColumn(),
      ],
    },
  ];
}

/** The searcher's column groups. */
export function searcherColumnGroups(): ColumnGroup[] {
  return [
    {
      name: t("MAIN_COLUMN_GROUP_NAME_SIMPLE"),
      columns: [playerColumn(), headerColumn("PLAYLEVEL", "integerDesc"), headerColumn("TITLE"), headerColumn("ARTIST")],
    },
    {
      name: t("MAIN_COLUMN_GROUP_NAME_DETAILS"),
      columns: [playerColumn(), headerColumn("PLAYLEVEL", "integerDesc"), headerColumn("TITLE"), headerColumn("ARTIST"), headerColumn("GENRE"), headerColumn("BPM", "integerAsc"), playingTimeColumn()],
    },
    {
      name: t("MAIN_COLUMN_GROUP_NAME_VARIOUS"),
      columns: [
        playerColumn(),
        headerColumn("TITLE"),
        headerColumn("ARTIST"),
        objectCountColumn(),
        objectOf1PCountColumn(),
        objectOf2PCountColumn(),
        randomStatementColumn(),
        parentDirectoryColumn(),
        parentsParentDirectoryColumn(),
        fullPathColumn(),
      ],
    },
    {
      name: t("MAIN_COLUMN_GROUP_NAME_FOR_SEARCH"),
      columns: [parentDirectoryColumn(), playerColumn(), headerColumn("PLAYLEVEL", "integerDesc"), headerColumn("TITLE"), headerColumn("ARTIST"), parentsParentDirectoryColumn(), fullPathColumn()],
    },
  ];
}

/** The entry dialog's list of facts. */
export function entryDialogItems(): Column[] {
  return [
    headerColumn("TITLE"),
    headerColumn("ARTIST"),
    headerColumn("GENRE"),
    playerColumn(),
    headerColumn("PLAYLEVEL"),
    headerColumn("BPM"),
    mostSeriousErrorColumn(),
    playingTimeColumn(),
    randomStatementColumn(),
  ];
}

export interface DisplayFilter {
  name: string;
  filtering(entry: ListEntry): boolean;
}

export function extensionsFilter(name: string, ...extensions: string[]): DisplayFilter {
  const list = extensions.map((e) => `.${e.toLowerCase()}`);
  return { name, filtering: (e) => list.some((x) => e.path.toLowerCase().endsWith(x)) };
}

export function searcherDisplayFilters(): DisplayFilter[] {
  return [
    extensionsFilter(t("SRC_MAIN_TB_DISPLAY_FILTER_BMS_GENERAL"), "bms", "bme", "bml", "pms"),
    extensionsFilter(t("SRC_MAIN_TB_DISPLAY_FILTER_ONLY_BMS"), "bms"),
    extensionsFilter(t("SRC_MAIN_TB_DISPLAY_FILTER_ONLY_BME"), "bme"),
  ];
}
