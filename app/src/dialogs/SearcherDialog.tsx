// BMX2WAV Searcher: walks a folder with a search method and lists the BMS it finds, with its own
// column groups and display filters, export to TSV / CSV, and "Add to BMS list" for the main window.
import { createMemo, createSignal, Show } from "solid-js";
import { fullPathColumn, parseForList, Path, searchFolder, searchMethods, type DisplayFilter, type SearchEntry } from "@bmx2wav/core";
import { Banner, Button, Checkbox, Icon, InputField, Modal, ProgressBar, Select } from "soulwindow/solid";
import type { MenuItemDef } from "soulwindow/solid/pro";
import { A, L, language } from "../i18n.ts";
import { addPaths, commonParameter, fs, rootsVersion } from "../store.ts";
import { appScriptApi } from "../app-script.ts";
import { download } from "../browser-fs.ts";
import { entryProcessorItems } from "../entry-processors.ts";
import { EntryList, sortEntries, type SortState } from "../components/EntryList.tsx";
import { ContextMenu } from "../components/ContextMenu.tsx";

interface Row extends SearchEntry {
  id: number;
}

export interface SearcherDialogProps {
  open: boolean;
  onClose: () => void;
}

const csvCell = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function SearcherDialog(props: SearcherDialogProps) {
  const roots = () => (rootsVersion(), [...fs.roots.values()].map((r) => `/${r.name}`));
  const [folder, setFolder] = createSignal(() => roots()[0] ?? "");
  const methods = createMemo(() => (language(), searchMethods()));
  const [methodIndex, setMethodIndex] = createSignal(0);
  const groups = () => appScriptApi().searcherColumnGroups;
  const [groupIndex, setGroupIndex] = createSignal(0);
  const group = () => groups()[Math.min(groupIndex(), groups().length - 1)];
  const filters = (): DisplayFilter[] => [{ name: L("SRC_MAIN_TB_DISPLAY_FILTER_ALL_PASS"), filtering: () => true }, ...appScriptApi().displayFilters];
  const [filterIndex, setFilterIndex] = createSignal(1);
  const firstColumn = createMemo(() => (language(), { ...fullPathColumn(), name: L("SRC_MAIN_DEFAULT_FIRST_COLUMN_NAME") }));
  const [autoDisplay, setAutoDisplay] = createSignal(true);

  const [results, setResults] = createSignal<Row[]>([]);
  const [hidden, setHidden] = createSignal<ReadonlySet<number>>(new Set());
  const [selected, setSelected] = createSignal<ReadonlySet<number>>(new Set());
  const [sort, setSort] = createSignal<SortState | undefined>(undefined);
  const [progress, setProgress] = createSignal<string | undefined>(undefined);
  const [message, setMessage] = createSignal<string | undefined>(undefined);
  const [menuAt, setMenuAt] = createSignal<{ x: number; y: number } | undefined>(undefined);
  let cancelled = false;

  const shown = () => {
    const f = filters()[filterIndex()] ?? filters()[0]!;
    const h = hidden();
    return results().filter((r) => !h.has(r.id) && f.filtering(r));
  };
  const chosen = () => {
    const s = selected();
    return shown().filter((r) => s.has(r.id));
  };

  const displayCells = async (rows: Row[]) => {
    let last = performance.now();
    for (const [i, r] of rows.entries()) {
      if (cancelled) break;
      await parseForList(fs, r, commonParameter().readAsUtf8);
      if (performance.now() - last > 250) {
        setProgress(`${i + 1} / ${rows.length}`);
        setResults((list) => [...list]);
        last = performance.now();
      }
    }
    setResults((list) => [...list]);
  };

  const search = async () => {
    const root = folder();
    if (root === "" || !(await fs.exists(root))) {
      setMessage(L("SRC_MAIN_MB_EXECUTE_SEARCH_IMPOSSIBLE_DIRECTORY_MSG"));
      return;
    }
    setMessage(undefined);
    cancelled = false;
    setProgress(root);
    try {
      let id = 1;
      const found = await searchFolder(fs, root, methods()[methodIndex()] ?? methods()[0]!, {
        progress: (p) => setProgress(p),
        cancelled: () => cancelled,
        readAsUtf8: commonParameter().readAsUtf8,
      });
      const rows = found.filter((e) => e.isFile).map((e) => ({ ...e, id: id++ }));
      setResults(rows);
      setHidden(new Set<number>());
      setSelected(new Set<number>());
      if (autoDisplay()) await displayCells(rows);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress(undefined);
    }
  };

  const table = (): string[][] => {
    const cols = group()?.columns ?? [];
    const rows = sortEntries(shown(), firstColumn(), cols, sort());
    return [[firstColumn().name, ...cols.map((c) => c.name)], ...rows.map((r) => [firstColumn().displayCell(r), ...cols.map((c) => c.displayCell(r))])];
  };
  const exportTsv = () => void navigator.clipboard?.writeText(table().map((r) => r.join("\t")).join("\n"));
  const exportCsv = () => download("searcher.csv", `\uFEFF${table().map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`, "text/csv;charset=utf-8");
  const addToList = (rows: Row[]) => void addPaths(rows.map((r) => r.path));

  const contextItems = (): MenuItemDef[] => [
    { label: A("addToList"), action: () => addToList(chosen()) },
    { label: L("SRC_MAIN_PO_ENTRY_HIDE_ENTRY"), action: () => setHidden(new Set([...hidden(), ...selected()])) },
    "separator",
    ...entryProcessorItems(appScriptApi().entryProcessors, chosen, "SRC_MAIN_ENTRY_PROCESSOR_MENU_EMPTY"),
  ];

  return (
    <Modal
      open={props.open}
      width={1040}
      title="BMX2WAV Searcher"
      canClose={() => progress() === undefined}
      onClose={props.onClose}
      footer={
        <>
          <Button icon={<Icon name="clipboard" />} text={L("SRC_MAIN_FILE_EXPORT_TSV_TO_CLIPBOARD")} disabled={shown().length === 0} onClick={exportTsv} />
          <Button icon={<Icon name="filetype-csv" />} text={L("SRC_MAIN_FILE_EXPORT_CSV_TO_FILE")} disabled={shown().length === 0} onClick={exportCsv} />
          <Button
            icon={<Icon name="plus-square" />}
            text={selected().size > 0 ? A("addSelectedToList") : A("addToList")}
            disabled={shown().length === 0}
            onClick={() => addToList(selected().size > 0 ? chosen() : shown())}
          />
          <Button variant="primary" text={A("close")} disabled={progress() !== undefined} onClick={props.onClose} />
        </>
      }
    >
      <div class="app-searcher-bar">
        <label class="app-field">
          <span class="ds-label">{A("folders")}</span>
          <Select value={roots().includes(folder()) ? folder() : ""} options={[{ value: "", label: "-" }, ...roots().map((r) => ({ value: r, label: r }))]} aria-label={A("folders")} onChange={(v) => v !== "" && setFolder(v)} />
        </label>
        <label class="app-field sw-grow">
          <span class="ds-label">{A("searchFolder")}</span>
          <InputField value={folder()} class="ds-mono" noClear onInput={setFolder} onEnter={() => void search()} />
        </label>
        <label class="app-field">
          <span class="ds-label">{L("SRC_MAIN_TB_EXECUTE_SEARCH_LABEL")}</span>
          <Select value={String(methodIndex())} options={methods().map((m, i) => ({ value: String(i), label: m.name }))} aria-label={L("SRC_MAIN_TB_EXECUTE_SEARCH_LABEL")} onChange={(v) => setMethodIndex(Number(v))} />
        </label>
        <Show
          when={progress() === undefined}
          fallback={
            <Button
              variant="danger"
              icon={<Icon name="stop-circle" />}
              text={L("MULTIPLE_ABORT_BUTTON")}
              onClick={() => {
                cancelled = true;
              }}
            />
          }
        >
          <Button variant="primary" icon={<Icon name="search" />} text={L("SRC_MAIN_TB_EXECUTE_SEARCH")} disabled={folder() === ""} onClick={() => void search()} />
        </Show>
      </div>
      <div class="app-searcher-bar">
        <label class="app-field">
          <span class="ds-label">{L("SRC_MAIN_TB_FILTER_LABEL")}</span>
          <Select value={String(filterIndex())} options={filters().map((f, i) => ({ value: String(i), label: f.name }))} aria-label={L("SRC_MAIN_TB_FILTER_LABEL")} onChange={(v) => setFilterIndex(Number(v))} />
        </label>
        <label class="app-field">
          <span class="ds-label">{L("SRC_MAIN_TB_SELECT_COLUMN_LABEL")}</span>
          <Select value={String(groupIndex())} options={groups().map((g, i) => ({ value: String(i), label: g.name }))} aria-label={L("SRC_MAIN_TB_SELECT_COLUMN_LABEL")} onChange={(v) => setGroupIndex(Number(v))} />
        </label>
        <Button icon={<Icon name="table" />} text={L("SRC_MAIN_TB_DISPLAY_CELLS")} disabled={progress() !== undefined || results().length === 0} onClick={() => void displayCells(chosen().length > 0 ? chosen() : shown())} />
        <Checkbox checked={autoDisplay()} text={L("SRC_MAIN_TB_AUTO_DISPLAY_CELLS")} onChange={setAutoDisplay} />
        <span class="sw-grow" />
        <span class="ds-muted sw-tabular">{A("entries", shown().length)}</span>
      </div>
      <Show when={progress()}>
        {(p) => (
          <div class="sw-row sw-gap-3 app-multiple-status">
            <ProgressBar class="sw-grow" aria-label={L("SRC_MAIN_TB_EXECUTE_SEARCH")} />
            <span class="ds-mono sw-truncate app-searcher-progress">{Path.basename(p()) || p()}</span>
          </div>
        )}
      </Show>
      <Show when={message()}>{(m) => <Banner tone="warn" icon="exclamation-triangle">{m()}</Banner>}</Show>
      <div class="app-searcher-list">
        <EntryList
          entries={shown()}
          version={results()}
          firstColumn={firstColumn()}
          columns={group()?.columns ?? []}
          sort={sort()}
          selected={selected()}
          ariaLabel="BMX2WAV Searcher"
          onSort={setSort}
          onSelect={setSelected}
          onOpen={(r) => addToList([r])}
          onContextMenu={(_r, x, y) => setMenuAt({ x, y })}
        />
      </div>
      <ContextMenu at={menuAt()} items={contextItems()} onClose={() => setMenuAt(undefined)} />
    </Modal>
  );
}
