// The main window: menu bar, tool bar, the added folders, the BMS list and the status bar, with the
// dialogs it opens. Mirrors the original's main window (main_window.cpp).
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { defaultParameter, errorText, fullPathColumn, isArchivePath, Path, VERSION, type ConvertParameter, type RandomTreeNode } from "@bmx2wav/core";
import { Banner, Button, DropZone, EmptyState, Icon, Modal, Select } from "soulwindow/solid";
import { MenuBar, type MenuDef, type MenuItemDef } from "soulwindow/solid/pro";
import { A, L, language } from "./i18n.ts";
import {
  addPaths,
  autoDisplayCells,
  busy,
  clearDownloads,
  columnGroupIndex,
  commonParameter,
  displayCells,
  downloads,
  entries,
  fs,
  parameterFor,
  removeAllEntries,
  removeEntries,
  removeRoot,
  rootsVersion,
  selected,
  selectedEntries,
  setAutoDisplayCells,
  setColumnGroupIndex,
  setCommonParameter,
  setSelected,
  touchEntries,
  type Entry,
} from "./store.ts";
import { addDropped, download } from "./browser-fs.ts";
import { openArchiveFile, zipFileName, zipKept } from "./archive.ts";
import { ConversionRun } from "./conversion.ts";
import { EntryList, type SortState } from "./components/EntryList.tsx";
import { ContextMenu } from "./components/ContextMenu.tsx";
import { MessageBoxHost, confirmBox } from "./dialogs/MessageBox.tsx";
import { ParameterDialog } from "./dialogs/ParameterDialog.tsx";
import { ConverterDialog } from "./dialogs/ConverterDialog.tsx";
import { RandomDialog } from "./dialogs/RandomDialog.tsx";
import { MultipleDialog, type MultipleRow } from "./dialogs/MultipleDialog.tsx";
import { EntryDialog } from "./dialogs/EntryDialog.tsx";
import { SettingsDialog } from "./dialogs/SettingsDialog.tsx";
import { BmsonDialog } from "./dialogs/BmsonDialog.tsx";
import { SearcherDialog } from "./dialogs/SearcherDialog.tsx";
import { ToolsDialog } from "./dialogs/ToolsDialog.tsx";
import { LogDialog } from "./dialogs/LogDialog.tsx";
import { appScriptApi, appScriptCallbacks, clearScriptOutput, executeScript, forgetScripts, reloadScripts, scriptOutput, scripts } from "./app-script.ts";
import { entryProcessorItems } from "./entry-processors.ts";
import { messageBox } from "./dialogs/MessageBox.tsx";

/** Which parameter the dialog edits, with the value it opened with (so list updates do not reset it). */
type ParameterTarget = { kind: "common"; parameter: ConvertParameter } | { kind: "individual"; ids: number[]; parameter: ConvertParameter };

export function App() {
  // ── Columns and sorting ──
  // Column groups, the first column and the entry dialog's items come from the window's script API
  // (the defaults unless a script replaced them); it is rebuilt when the language changes.
  createEffect(
    () => language(),
    () => void reloadScripts(),
    { defer: true },
  );
  const groups = () => appScriptApi().columnGroups;
  const group = () => groups()[Math.min(columnGroupIndex(), groups().length - 1)] ?? groups()[0]!;
  const defaultFirstColumn = createMemo(() => (language(), { ...fullPathColumn(), name: L("MAIN_DEFAULT_FIRST_COLUMN_NAME") }));
  const firstColumn = () => appScriptApi().firstColumn ?? defaultFirstColumn();
  const [sort, setSort] = createSignal<SortState | undefined>(undefined);
  const sortText = () => {
    const s = sort();
    const name = s === undefined ? L("MAIN_DEFAULT_SORT_METHOD_NAME") : s.column < 0 ? firstColumn().name : (group().columns[s.column]?.name ?? "");
    return L("MAIN_STATUS_BAR_SORT_METHOD_TITLE") + name + (s?.descending ? L("MAIN_STATUS_BAR_SORT_METHOD_DESCENDING") : "");
  };

  // ── Dialog state ──
  const [paramTarget, setParamTarget] = createSignal<ParameterTarget | undefined>(undefined);
  const [singleRun, setSingleRun] = createSignal<ConversionRun | undefined>(undefined);
  const [multiple, setMultiple] = createSignal<{ rows: MultipleRow[]; current: number; aborted: boolean } | undefined>(undefined);
  const [randomReq, setRandomReq] = createSignal<{ nodes: RandomTreeNode[]; label: string; resolve: () => void } | undefined>(undefined);
  const [entryDialog, setEntryDialog] = createSignal<number | undefined>(undefined);
  const [showSettings, setShowSettings] = createSignal(false);
  const [showBmson, setShowBmson] = createSignal(false);
  const [showAbout, setShowAbout] = createSignal(false);
  const [showSearcher, setShowSearcher] = createSignal(false);
  const [showTools, setShowTools] = createSignal(false);
  const [showScriptOutput, setShowScriptOutput] = createSignal(false);
  let scriptInput: HTMLInputElement | undefined;
  const [menuAt, setMenuAt] = createSignal<{ x: number; y: number } | undefined>(undefined);
  const [dragging, setDragging] = createSignal(false);
  let folderInput: HTMLInputElement | undefined;
  let fileInput: HTMLInputElement | undefined;
  let archiveInput: HTMLInputElement | undefined;
  /** What is being opened or zipped, for the menu bar's busy note. */
  const [working, setWorking] = createSignal<string | undefined>(undefined);

  const entryById = (id: number | undefined) => entries().find((e) => e.id === id);
  const one = () => selectedEntries()[0];

  // ── Adding ──
  const addFolder = async () => {
    if (window.showDirectoryPicker === undefined) {
      folderInput?.click();
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: "readwrite", id: "bmx2wav" });
      await addPaths([fs.addDirectoryHandle(handle)]);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) throw e;
    }
  };
  /** Opens archives one by one, each as a read-only root, and lists their charts. */
  const addArchives = async (files: File[]) => {
    for (const file of files) {
      setWorking(A("openingArchive", file.name));
      try {
        const contents = await openArchiveFile(file, (n) => setWorking(A("openingArchiveCount", file.name, n)));
        const root = fs.addArchive(file.name, contents);
        const added = await addPaths([root]);
        if (added.length === 0 && !entries().some((e) => e.path.startsWith(`${root}/`))) await messageBox(A("archiveNoBms", file.name), "BMX2WAV");
      } catch (e) {
        await messageBox(A("archiveFailed", file.name, errorText(e)), "BMX2WAV");
      } finally {
        setWorking(undefined);
      }
    }
  };
  const addFromInput = async (input: HTMLInputElement) => {
    const all = [...(input.files ?? [])].map((file) => ({ file, relativePath: file.webkitRelativePath || file.name }));
    input.value = "";
    // Archives picked as files are opened; archives inside a picked folder are left alone.
    const archives = all.filter((f) => !f.relativePath.includes("/") && isArchivePath(f.file.name)).map((f) => f.file);
    const files = all.filter((f) => !archives.includes(f.file));
    if (files.length > 0) {
      const roots = fs.addFiles(files);
      const loose = files.filter((f) => !f.relativePath.includes("/")).map((f) => `${roots[0]}/${f.file.name}`);
      await addPaths(loose.length > 0 ? loose : roots);
    }
    await addArchives(archives);
  };
  const onDrop = (ev: DragEvent) => {
    ev.preventDefault();
    setDragging(false);
    if (ev.dataTransfer === null) return;
    void addDropped(fs, ev.dataTransfer).then(async ({ roots, files, archives }) => {
      if (roots.length > 0) await addPaths(files.length > 0 ? [...roots.filter((r) => !files.some((f) => f.startsWith(`${r}/`))), ...files] : roots);
      await addArchives(archives);
    });
  };

  // ── Downloads ──
  const downloadAllZip = async () => {
    const list = downloads();
    if (list.length === 0) return;
    setWorking(A("zipping", 0, list.length));
    try {
      const zip = await zipKept(list, (n) => setWorking(A("zipping", n, list.length)));
      download(zipFileName(list.map((d) => d.path)), zip);
    } finally {
      setWorking(undefined);
    }
  };

  // ── Parameters ──
  const editIndividual = async (list: Entry[]) => {
    if (list.length === 0) return;
    if (list.some((e) => e.parameter === undefined)) {
      const copy = await confirmBox(L("MAIN_MB_EDIT_INDIVIDUAL_PARAMETER_COPY_CAUTION_MSG"), L("MAIN_MB_EDIT_INDIVIDUAL_PARAMETER_COPY_CAUTION_CAP"));
      for (const e of list) if (e.parameter === undefined) e.parameter = copy ? { ...commonParameter() } : defaultParameter();
      touchEntries();
    }
    setParamTarget({ kind: "individual", ids: list.map((e) => e.id), parameter: list[0]!.parameter ?? commonParameter() });
  };
  const paramOk = (p: ConvertParameter) => {
    const t = paramTarget();
    if (t?.kind === "individual") {
      for (const id of t.ids) {
        const e = entryById(id);
        if (e !== undefined) e.parameter = { ...p };
      }
      touchEntries();
    } else {
      setCommonParameter(p);
    }
    setParamTarget(undefined);
  };
  const example = () => {
    const t = paramTarget();
    const e = t?.kind === "individual" ? entryById(t.ids[0]) : one();
    return e === undefined ? undefined : { path: e.path, bmsData: e.bmsData };
  };

  // ── Converting ──
  const chooseRandom = (label: string) => (nodes: RandomTreeNode[]) => new Promise<void>((resolve) => setRandomReq({ nodes, label, resolve }));
  const writableFor = (list: Entry[]) => fs.requestWrite(list.flatMap((e) => [e.path, parameterFor(e).logFilePath].filter((p) => p !== "")));

  const convertEntries = async (list: Entry[]) => {
    if (list.length === 0) return;
    const writable = await writableFor(list);
    if (list.length === 1) {
      const entry = list[0]!;
      const run = new ConversionRun(parameterFor(entry), writable, appScriptCallbacks());
      setSingleRun(run);
      await run.run(chooseRandom(Path.basename(entry.path)));
      return;
    }
    const rows = list.map((e) => ({ path: e.path, run: new ConversionRun(parameterFor(e), writable, appScriptCallbacks()) }));
    setMultiple({ rows, current: 0, aborted: false });
    for (let i = 0; i < rows.length; i++) {
      const state = multiple();
      if (state === undefined || state.aborted) break;
      setMultiple({ ...state, current: i });
      await rows[i]!.run.run(chooseRandom(Path.basename(rows[i]!.path)));
    }
    setMultiple((s) => (s === undefined ? s : { ...s, current: rows.length }));
  };
  const abortMultiple = () => {
    const s = multiple();
    if (s === undefined) return;
    s.rows[s.current]?.run.requestAbort();
    setMultiple({ ...s, aborted: true });
  };

  // ── Scripts ──
  const runScriptInput = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = "";
    if (file === undefined) return;
    try {
      await executeScript(file.name, await file.text());
    } catch (e) {
      await messageBox(`${L("MAIN_MB_SCRIPT_ERROR_MSG")}\n\n${file.name}: ${errorText(e)}`, L("MAIN_MB_SCRIPT_ERROR_CAP"));
    }
  };
  const reportReload = async (failed: { name: string; message: string } | undefined) => {
    if (failed !== undefined) await messageBox(`${L("MAIN_MB_SCRIPT_ERROR_MSG")}\n\n${failed.name}: ${failed.message}`, L("MAIN_MB_SCRIPT_ERROR_CAP"));
  };

  // ── Deleting ──
  const deleteSelected = () => removeEntries(selected());
  const deleteAll = async () => {
    if (entries().length === 0) return;
    if (await confirmBox(L("MAIN_MB_DELETE_ALL_ENTRY_CAUTION_MSG"), L("MAIN_MB_DELETE_ALL_ENTRY_CAUTION_CAP"))) removeAllEntries();
  };

  // ── Menus ──
  const none = () => selected().size === 0;
  const menus = (): MenuDef[] => [
    {
      label: L("MAIN_MENU_FILE"),
      items: [
        { label: A("addFolder"), shortcut: "Ctrl+O", action: () => void addFolder() },
        { label: A("addFiles"), action: () => fileInput?.click() },
        { label: A("addArchive"), action: () => archiveInput?.click() },
        "separator",
        { label: A("downloadAllZip"), disabled: downloads().length === 0 || working() !== undefined, action: () => void downloadAllZip() },
      ],
    },
    {
      label: L("MAIN_MENU_VIEW"),
      items: [
        ...groups().map((g, i): MenuItemDef => ({ label: `${L("MAIN_MENU_VIEW_COLUMN_GROUP")}: ${g.name}`, checked: i === columnGroupIndex(), action: () => setColumnGroupIndex(i) })),
        "separator",
        { label: L("MAIN_MENU_VIEW_DISPLAY_CELLS"), action: () => void displayCells(none() ? entries() : selectedEntries()) },
        { label: L("MAIN_MENU_VIEW_AUTO_DISPLAY_CELLS"), checked: autoDisplayCells(), action: () => setAutoDisplayCells(!autoDisplayCells()) },
        { label: L("MAIN_MENU_VIEW_RELOAD"), shortcut: "F5", action: () => void displayCells(none() ? entries() : selectedEntries(), true) },
      ],
    },
    {
      label: L("MAIN_MENU_EDIT"),
      items: [
        { label: L("MAIN_MENU_EDIT_ADD_ENTRY"), action: () => void addFolder() },
        { label: L("MAIN_MENU_EDIT_DELETE_ENTRY"), shortcut: "Del", disabled: none(), action: deleteSelected },
        { label: L("MAIN_MENU_EDIT_DELETE_ALL_ENTRY"), disabled: entries().length === 0, action: () => void deleteAll() },
        "separator",
        { label: L("MAIN_MENU_EDIT_EDIT_COMMON_PARAMETER"), action: () => setParamTarget({ kind: "common", parameter: commonParameter() }) },
        { label: L("MAIN_MENU_EDIT_EDIT_INDIVIDUAL_PARAMETER"), disabled: none(), action: () => void editIndividual(selectedEntries()) },
        { label: L("MAIN_MENU_EDIT_SHOW_PROPERTY_OF_ENTRY"), disabled: none(), action: () => setEntryDialog(one()?.id) },
      ],
    },
    {
      label: L("MAIN_MENU_CONVERT"),
      items: [
        { label: L("MAIN_MENU_CONVERT_CONVERT_ONE_BMS"), shortcut: "Enter", disabled: none(), action: () => void convertEntries(selectedEntries()) },
        { label: L("MAIN_MENU_CONVERT_CONVERT_ALL_BMS"), disabled: entries().length === 0, action: () => void convertEntries(entries()) },
      ],
    },
    {
      label: L("MAIN_MENU_TOOL"),
      items: [
        { label: L("MAIN_MENU_TOOL_START_SEARCHER"), action: () => setShowSearcher(true) },
        "separator",
        { label: L("MAIN_MENU_TOOL_EXECUTE_SQUIRREL_SCRIPT"), action: () => scriptInput?.click() },
        { label: L("MAIN_MENU_TOOL_RELOAD_SQUIRREL_SCRIPT"), disabled: scripts().length === 0, action: async () => reportReload(await reloadScripts()) },
        { label: L("MAIN_MENU_TOOL_SHOW_SQUIRREL_OUTPUT_DIALOG"), action: () => setShowScriptOutput(true) },
        { label: A("forgetScripts"), disabled: scripts().length === 0, action: async () => reportReload(await forgetScripts()) },
        "separator",
        { label: `${A("scriptTools")}...`, action: () => setShowTools(true) },
        { label: L("MAIN_MENU_TOOL_CONVERT_BMSON_TO_BMS"), action: () => setShowBmson(true) },
        "separator",
        { label: L("MAIN_MENU_TOOL_SETTINGS"), action: () => setShowSettings(true) },
      ],
    },
    {
      label: L("MAIN_MENU_HELP"),
      items: [{ label: L("MAIN_MENU_HELP_VERSION_INFORMATION"), action: () => setShowAbout(true) }],
    },
  ];

  const contextItems = (): MenuItemDef[] => [
    { label: L("MAIN_PO_ENTRY_CONVERT_ONE_BMS"), action: () => void convertEntries(selectedEntries()) },
    { label: L("MAIN_PO_ENTRY_EDIT_INDIVIDUAL_PARAMETER"), action: () => void editIndividual(selectedEntries()) },
    { label: L("MAIN_PO_ENTRY_SHOW_PROPERTY_OF_ENTRY"), action: () => setEntryDialog(one()?.id) },
    "separator",
    ...entryProcessorItems(appScriptApi().entryProcessors, selectedEntries, "MAIN_ENTRY_PROCESSOR_MENU_EMPTY").map((it) =>
      it === "separator" ? it : { ...it, label: `${L("MAIN_PO_ENTRY_PROCESSOR_MENU")}: ${it.label}` },
    ),
    "separator",
    { label: L("MAIN_PO_ENTRY_DELETE_ENTRY"), action: deleteSelected },
  ];

  const onKeyDown = (ev: KeyboardEvent) => {
    if (document.querySelector(".ds-modal-backdrop") !== null) return;
    const target = ev.target as HTMLElement;
    if (target.closest("input, textarea, select")) return;
    if (ev.key === "Delete" && !none()) deleteSelected();
    else if (ev.key === "F5") {
      ev.preventDefault();
      void displayCells(none() ? entries() : selectedEntries(), true);
    } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "o") {
      ev.preventDefault();
      void addFolder();
    }
  };

  const tbtn = (icon: string, title: string, action: () => void, disabled = false) => (
    <button class="daw-tbtn" title={title} aria-label={title} disabled={disabled} onClick={action}>
      <Icon name={icon} />
    </button>
  );

  const roots = () => (rootsVersion(), [...fs.roots.values()]);

  return (
    <div
      class={["daw-app", "app-root", { "ds-drop-active": dragging() }]}
      onKeyDown={onKeyDown}
      onDragOver={(ev) => {
        ev.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(ev) => {
        if (ev.relatedTarget === null) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <MenuBar
        menus={menus()}
        brand={
          <>
            <Icon name="music-note-beamed" /> BMX2WAV
          </>
        }
      >
        <Show when={working() ?? (busy() ? A("parsing") : undefined)}>
          {(text) => (
            <span class="ds-muted">
              <Icon name="arrow-repeat" spin /> {text()}
            </span>
          )}
        </Show>
      </MenuBar>

      <div class="daw-transport app-toolbar" role="toolbar" aria-label="BMX2WAV">
        <div class="daw-transport-group">
          {tbtn("folder-plus", A("addFolder"), () => void addFolder())}
          {tbtn("dash-square", L("MAIN_TB_DELETE_ENTRY"), deleteSelected, none())}
          {tbtn("x-square", L("MAIN_TB_DELETE_ALL_ENTRY"), () => void deleteAll(), entries().length === 0)}
        </div>
        <div class="daw-transport-group">
          {tbtn("arrow-clockwise", L("MAIN_TB_RELOAD"), () => void displayCells(none() ? entries() : selectedEntries(), true))}
          {tbtn("table", L("MAIN_TB_DISPLAY_CELLS"), () => void displayCells(none() ? entries() : selectedEntries()))}
          <button
            class={["daw-tbtn", { "daw-tbtn--accent": autoDisplayCells() }]}
            title={L("MAIN_TB_AUTO_DISPLAY_CELLS")}
            aria-label={L("MAIN_TB_AUTO_DISPLAY_CELLS")}
            aria-pressed={autoDisplayCells() ? "true" : "false"}
            onClick={() => setAutoDisplayCells(!autoDisplayCells())}
          >
            <Icon name="lightning-charge" />
          </button>
        </div>
        <div class="daw-transport-group">
          {tbtn("sliders", L("MAIN_TB_EDIT_COMMON_PARAMETER"), () => setParamTarget({ kind: "common", parameter: commonParameter() }))}
          {tbtn("sliders2-vertical", L("MAIN_TB_EDIT_INDIVIDUAL_PARAMETER"), () => void editIndividual(selectedEntries()), none())}
          {tbtn("info-square", L("MAIN_TB_SHOW_PROPERTY_OF_ENTRY"), () => setEntryDialog(one()?.id), none())}
        </div>
        <div class="daw-transport-group">
          {tbtn("search", L("MAIN_TB_START_SEARCHER"), () => setShowSearcher(true))}
          {tbtn("file-earmark-code", L("MAIN_TB_EXECUTE_SQUIRREL_SCRIPT"), () => scriptInput?.click())}
          {tbtn("arrow-repeat", L("MAIN_TB_RELOAD_SQUIRREL_SCRIPT"), async () => reportReload(await reloadScripts()), scripts().length === 0)}
          {tbtn("terminal", L("MAIN_TB_SHOW_SQUIRREL_OUTPUT_DIALOG"), () => setShowScriptOutput(true))}
        </div>
        <div class="daw-transport-group">
          <Button icon={<Icon name="play-fill" />} text={L("MAIN_TB_CONVERT_ONE_BMS")} disabled={none()} onClick={() => void convertEntries(selectedEntries())} />
          <Button variant="primary" icon={<Icon name="fast-forward-fill" />} text={L("MAIN_TB_CONVERT_ALL_BMS")} disabled={entries().length === 0} onClick={() => void convertEntries(entries())} />
        </div>
        <div class="daw-transport-spacer" />
        <label class="daw-transport-group app-column-select">
          <span class="ds-label">{L("MAIN_TB_SELECT_COLUMN_LABEL")}</span>
          <Select value={String(columnGroupIndex())} options={groups().map((g, i) => ({ value: String(i), label: g.name }))} aria-label={L("MAIN_TB_SELECT_COLUMN_LABEL")} onChange={(v) => setColumnGroupIndex(Number(v))} />
        </label>
      </div>

      <div class="app-body">
        <aside class="daw-panel app-side">
          <div class="daw-panel-title">
            <span>{A("folders")}</span>
            <span class="daw-panel-title-actions">
              <Button size="icon-sm" icon={<Icon name="folder-plus" />} title={A("addFolder")} aria-label={A("addFolder")} onClick={() => void addFolder()} />
              <Button size="icon-sm" icon={<Icon name="file-earmark-zip" />} title={A("addArchive")} aria-label={A("addArchive")} onClick={() => archiveInput?.click()} />
            </span>
          </div>
          <div class="daw-panel-body app-side-body">
            <For each={roots()}>
              {(r) => (
                <div class="app-root-row">
                  <Icon name={r.archive ? "file-earmark-zip" : r.writable ? "folder2" : "folder-x"} title={r.writable ? undefined : A(r.archive ? "archiveNotice" : "readOnlyNotice")} />
                  <span class="sw-truncate sw-grow" title={r.writable ? r.name : `${r.name}\n${A(r.archive ? "archiveNotice" : "readOnlyNotice")}`}>
                    {r.name}
                  </span>
                  <Button size="icon-sm" icon={<Icon name="x-lg" />} title={A("removeFolder")} aria-label={`${A("removeFolder")} ${r.name}`} onClick={() => removeRoot(r.name)} />
                </div>
              )}
            </For>
            <Show when={window.showDirectoryPicker === undefined}>
              <p class="ds-muted app-note">{A("noFolderApi")}</p>
            </Show>
          </div>
          <div class="daw-panel-title">
            <span>{A("downloads")}</span>
            <span class="daw-panel-title-actions">
              <Button size="icon-sm" icon={<Icon name="file-earmark-zip" />} title={A("downloadAllZip")} aria-label={A("downloadAllZip")} disabled={downloads().length === 0 || working() !== undefined} onClick={() => void downloadAllZip()} />
              <Button size="icon-sm" icon={<Icon name="eraser" />} title={A("clear")} aria-label={A("clear")} disabled={downloads().length === 0} onClick={clearDownloads} />
            </span>
          </div>
          <div class="daw-panel-body app-side-body">
            <Show when={downloads().length > 0} fallback={<p class="ds-muted app-note">{A("downloadsEmpty")}</p>}>
              <For each={downloads()}>
                {(d) => (
                  <div class="app-root-row">
                    <Icon name="file-earmark-music" />
                    <span class="sw-truncate sw-grow" title={d.path}>
                      {Path.basename(d.path)}
                    </span>
                    <Button size="icon-sm" icon={<Icon name="download" />} title={A("download")} aria-label={`${A("download")} ${Path.basename(d.path)}`} onClick={() => download(d.path, d.data)} />
                  </div>
                )}
              </For>
            </Show>
          </div>
        </aside>

        <main class="app-main">
          <Show
            when={entries().length > 0}
            fallback={
              <div class="app-empty">
                <DropZone icon="folder-plus" active={dragging()}>
                  {dragging() ? A("dropActive") : A("dropHere")}
                </DropZone>
                <div class="sw-row sw-gap-3">
                  <Button variant="primary" icon={<Icon name="folder-plus" />} text={A("addFolder")} onClick={() => void addFolder()} />
                  <Button icon={<Icon name="file-earmark-plus" />} text={A("addFiles")} onClick={() => fileInput?.click()} />
                  <Button icon={<Icon name="file-earmark-zip" />} text={A("addArchive")} onClick={() => archiveInput?.click()} />
                </div>
                <Show when={roots().length > 0 && !busy()}>
                  <EmptyState icon="search">{A("noEntries")}</EmptyState>
                </Show>
              </div>
            }
          >
            <EntryList
              entries={entries()}
              version={entries()}
              firstColumn={firstColumn()}
              columns={group().columns}
              sort={sort()}
              selected={selected()}
              ariaLabel="BMS"
              onSort={setSort}
              onSelect={setSelected}
              onOpen={(e) => setEntryDialog(e.id)}
              onContextMenu={(_e, x, y) => setMenuAt({ x, y })}
            />
          </Show>
        </main>
      </div>

      <div class="daw-statusbar">
        <span class="daw-status-cell">{A("entries", entries().length)}</span>
        <span class="daw-status-cell">{sortText()}</span>
        <span class="daw-status-cell daw-status-cell--grow" />
        <Show when={scripts().length > 0}>
          <span class="daw-status-cell ds-muted sw-truncate">{A("scriptsLoaded", scripts().map((x) => x.name).join(", "))}</span>
        </Show>
        <span class="daw-status-cell ds-muted">{L("MAIN_COLUMN_NAME_PARAMETER")}: {commonParameter().name || "-"}</span>
      </div>

      <input ref={(el) => (folderInput = el)} type="file" class="sw-hidden" webkitdirectory multiple aria-label={A("addFolder")} onChange={(ev) => void addFromInput(ev.currentTarget)} />
      <input ref={(el) => (fileInput = el)} type="file" class="sw-hidden" multiple accept=".bms,.bme,.bml,.pms,.bmson,.zip,.7z,.rar" aria-label={A("addFiles")} onChange={(ev) => void addFromInput(ev.currentTarget)} />
      <input ref={(el) => (archiveInput = el)} type="file" class="sw-hidden" multiple accept=".zip,.7z,.rar" aria-label={A("addArchive")} onChange={(ev) => void addFromInput(ev.currentTarget)} />

      <input ref={(el) => (scriptInput = el)} type="file" class="sw-hidden" accept=".js,.mjs,text/javascript" aria-label={L("MAIN_MENU_TOOL_EXECUTE_SQUIRREL_SCRIPT")} onChange={(ev) => void runScriptInput(ev.currentTarget)} />

      <ContextMenu at={menuAt()} items={contextItems()} onClose={() => setMenuAt(undefined)} />

      <Show when={paramTarget()}>
        <ParameterDialog
          open
          subtitle={paramTarget()?.kind === "individual" ? L("EMTRY_USING_PARAMETER_LABEL_INDIVIDUAL") : L("EMTRY_USING_PARAMETER_LABEL_COMMON")}
          parameter={paramTarget()!.parameter}
          example={example()}
          onOk={paramOk}
          onCancel={() => setParamTarget(undefined)}
        />
      </Show>

      <EntryDialog
        open={entryDialog() !== undefined}
        entry={entryById(entryDialog())}
        items={appScriptApi().entryDialogItems}
        onClose={() => setEntryDialog(undefined)}
        onConvert={() => {
          const e = entryById(entryDialog());
          setEntryDialog(undefined);
          if (e !== undefined) void convertEntries([e]);
        }}
        onEditParameter={() => {
          const e = entryById(entryDialog());
          if (e !== undefined) void editIndividual([e]);
        }}
        onUseCommon={async () => {
          const e = entryById(entryDialog());
          if (e !== undefined && (await confirmBox(L("EMTRY_MB_USE_COMMON_MSG"), L("EMTRY_MB_USE_COMMON_CAP")))) {
            delete e.parameter;
            touchEntries();
          }
        }}
        onUseIndividual={async () => {
          const e = entryById(entryDialog());
          if (e === undefined) return;
          const copy = await confirmBox(L("EMTRY_MB_USE_INDIVIDUAL_MSG"), L("EMTRY_MB_USE_INDIVIDUAL_CAP"));
          e.parameter = copy ? { ...commonParameter() } : defaultParameter();
          touchEntries();
        }}
      />

      <ConverterDialog open={singleRun() !== undefined} run={singleRun()} onClose={() => setSingleRun(undefined)} />
      <MultipleDialog
        open={multiple() !== undefined}
        rows={multiple()?.rows ?? []}
        current={multiple()?.current ?? 0}
        aborted={multiple()?.aborted ?? false}
        onAbort={abortMultiple}
        onClose={() => setMultiple(undefined)}
      />
      <Show when={randomReq()}>
        {(r) => (
          <RandomDialog
            open
            rootLabel={r().label}
            nodes={r().nodes}
            onDone={() => {
              const req = r();
              setRandomReq(undefined);
              req.resolve();
            }}
          />
        )}
      </Show>
      <SettingsDialog open={showSettings()} onClose={() => setShowSettings(false)} />
      <Show when={showBmson()}>
        <BmsonDialog open initial={one()?.path.toLowerCase().endsWith(".bmson") ? one()?.path : undefined} onClose={() => setShowBmson(false)} />
      </Show>
      <Modal open={showAbout()} width={440} title={L("MAIN_MENU_HELP_VERSION_INFORMATION")} onClose={() => setShowAbout(false)} footer={<Button variant="primary" text={A("ok")} onClick={() => setShowAbout(false)} />}>
        <p>
          <strong>BMX2WAV</strong> {VERSION}
        </p>
        <p>{A("about")}</p>
        <Banner icon="info-circle">
          {A("original")}: BMX2WAV 2.2.1 (C++, Windows)
        </Banner>
      </Modal>
      <Show when={showSearcher()}>
        <SearcherDialog open onClose={() => setShowSearcher(false)} />
      </Show>
      <Show when={showTools()}>
        <ToolsDialog open initialPath={one() !== undefined ? Path.dirname(one()!.path) : ""} onClose={() => setShowTools(false)} />
      </Show>
      <LogDialog
        open={showScriptOutput()}
        title={L("MAIN_SQUIRREL_STANDARD_OUTPUT_DIALOG_TITLE")}
        text={scriptOutput()}
        fileName="script-output.txt"
        onClear={clearScriptOutput}
        onClose={() => setShowScriptOutput(false)}
      />
      <MessageBoxHost />
    </div>
  );
}
