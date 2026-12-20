// BMX2WAV Searcher's search: walk a folder tree and list the BMS files a search method accepts.
// Ported from bmx2wav_searcher.class.nut.
import { t } from "./i18n/index.ts";
import { parseInteger } from "./format.ts";
import type { FileSystem } from "./fs.ts";
import { Parser } from "./parser/parser.ts";
import { extensionsFilter, type ListEntry } from "./columns.ts";

export interface SearchEntry extends ListEntry {
  isFile: boolean;
  /** Set false in byEachDirectory to leave the entry out of the results. */
  searchHit: boolean;
}

export interface SearchContext {
  /** Parses the entry once (the original's parse_as_bms_data_once). */
  parse(entry: SearchEntry): Promise<void>;
  /** Lists the folder itself among the results. */
  addDirectory(directory: SearchEntry): void;
}

export interface SearchMethod {
  name: string;
  /** Whether a file is a candidate. */
  search(entry: SearchEntry): boolean;
  /** Called per folder with that folder's candidates. */
  byEachDirectory?(directory: SearchEntry, entries: SearchEntry[], context: SearchContext): Promise<void> | void;
}

const bmsGeneral = () => extensionsFilter(t("SRC_MAIN_TB_SEARCH_METHOD_FILTER_BMS_GENERAL"), "bms", "bme", "bml", "pms");

export function bmsAllSearchMethod(): SearchMethod {
  const filter = bmsGeneral();
  return {
    name: t("SRC_MAIN_TB_SEARCH_METHOD_BMS_ALL"),
    search: (e) => filter.filtering(e),
    byEachDirectory: (dir, entries, ctx) => {
      if (entries.length > 0) ctx.addDirectory(dir);
    },
  };
}

/** Keeps only the highest #PLAYLEVEL chart of each folder (the later one on a tie). */
export function mostPlaylevelSearchMethod(): SearchMethod {
  const filter = bmsGeneral();
  return {
    name: t("SRC_MAIN_TB_SEARCH_METHOD_MOST_PLAYLEVEL"),
    search: (e) => filter.filtering(e),
    byEachDirectory: async (dir, entries, ctx) => {
      if (entries.length > 0) ctx.addDirectory(dir);
      let current: SearchEntry | undefined;
      for (const entry of entries) {
        await ctx.parse(entry);
        const level = parseInteger(entry.bmsData?.headers.get("PLAYLEVEL") ?? "");
        if (level === undefined) continue;
        if (current === undefined) {
          current = entry;
          continue;
        }
        const best = parseInteger(current.bmsData!.headers.get("PLAYLEVEL")!)!;
        if (best > level) {
          entry.searchHit = false;
        } else {
          current.searchHit = false;
          current = entry;
        }
      }
    },
  };
}

export function searchMethods(): SearchMethod[] {
  return [bmsAllSearchMethod(), mostPlaylevelSearchMethod()];
}

export interface SearchOptions {
  /** Called with each folder as it is searched. */
  progress?: (path: string) => void;
  /** Stops the walk when it returns true. */
  cancelled?: () => boolean;
  readAsUtf8?: boolean;
}

/** Parses a BMS for listing (headers and counts; errors ignored). */
export async function parseForList(fs: FileSystem, entry: ListEntry, readAsUtf8 = false): Promise<void> {
  if (entry.bmsData !== undefined) return;
  try {
    entry.bmsData = await new Parser({ readAsUtf8, mustAbortErrorLevel: 0 }).parse(await fs.readFile(entry.path), entry.path);
  } catch {
    entry.bmsData = undefined;
  }
}

/** Walks `root` depth first and returns the folders and files the method keeps, in walk order. */
export async function searchFolder(fs: FileSystem, root: string, method: SearchMethod, options: SearchOptions = {}): Promise<SearchEntry[]> {
  if (fs.listDirectory === undefined) throw new Error("This file source cannot list folders.");
  const results: SearchEntry[] = [];
  const context: SearchContext = {
    parse: (e) => parseForList(fs, e, options.readAsUtf8),
    addDirectory: (d) => results.push(d),
  };
  const walk = async (path: string): Promise<void> => {
    if (options.cancelled?.() === true) return;
    options.progress?.(path);
    const listing = await fs.listDirectory!(path);
    listing.sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0));
    const candidates: SearchEntry[] = [];
    for (const item of listing) {
      if (item.isDirectory) continue;
      const entry: SearchEntry = { path: item.path, isFile: true, searchHit: true };
      if (method.search(entry)) candidates.push(entry);
    }
    await method.byEachDirectory?.({ path, isFile: false, searchHit: true }, candidates, context);
    for (const c of candidates) if (c.searchHit) results.push(c);
    for (const item of listing) if (item.isDirectory) await walk(item.path);
  };
  await walk(root);
  return results;
}
