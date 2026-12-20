// The BMS list: a WinForms-style list view with a column group, sortable headers, multi-select and a
// context menu. TODO(soulwindow): a list view (sortable table) belongs upstream; the styles are in
// app.css under @layer app until then.
import { createMemo, For, Show } from "solid-js";
import type { Column, ListEntry } from "@bmx2wav/core";
import { Icon } from "soulwindow/solid";
import type { Entry } from "../store.ts";

export interface SortState {
  /** -1 is the first (path) column. */
  column: number;
  descending: boolean;
}

export interface EntryListProps<E extends Entry> {
  entries: E[];
  /** The first column; the full path by default. */
  firstColumn: Column;
  columns: Column[];
  sort: SortState | undefined;
  selected: ReadonlySet<number>;
  /** Changes whenever entries were parsed, so cells redraw. */
  version?: unknown;
  ariaLabel: string;
  onSort: (s: SortState) => void;
  onSelect: (ids: ReadonlySet<number>) => void;
  onOpen: (e: E) => void;
  onContextMenu: (e: E, x: number, y: number) => void;
}

export function sortEntries<E extends ListEntry>(list: E[], firstColumn: Column, columns: Column[], sort: SortState | undefined): E[] {
  if (sort === undefined) return list;
  const col = sort.column < 0 ? firstColumn : columns[sort.column];
  if (col === undefined) return list;
  const sorted = [...list].sort((a, b) => col.compare(a, b));
  return sort.descending ? sorted.reverse() : sorted;
}

export function EntryList<E extends Entry>(props: EntryListProps<E>) {
  let anchor: number | undefined;
  const rows = createMemo(() => (props.version, sortEntries(props.entries, props.firstColumn, props.columns, props.sort)));

  const clickRow = (ev: MouseEvent, e: E, index: number) => {
    const list = rows();
    if (ev.shiftKey && anchor !== undefined) {
      const from = list.findIndex((x) => x.id === anchor);
      const [a, b] = from < index ? [from, index] : [index, from];
      const ids = new Set(ev.ctrlKey || ev.metaKey ? props.selected : []);
      for (const x of list.slice(Math.max(0, a), b + 1)) ids.add(x.id);
      props.onSelect(ids);
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      const ids = new Set(props.selected);
      if (ids.has(e.id)) ids.delete(e.id);
      else ids.add(e.id);
      anchor = e.id;
      props.onSelect(ids);
      return;
    }
    anchor = e.id;
    props.onSelect(new Set([e.id]));
  };

  const onKeyDown = (ev: KeyboardEvent) => {
    const list = rows();
    if (list.length === 0) return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "a") {
      ev.preventDefault();
      props.onSelect(new Set(list.map((x) => x.id)));
      return;
    }
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp" && ev.key !== "Enter") return;
    ev.preventDefault();
    const at = list.findIndex((x) => x.id === anchor);
    if (ev.key === "Enter") {
      if (at >= 0) props.onOpen(list[at]!);
      return;
    }
    const next = Math.max(0, Math.min(list.length - 1, at + (ev.key === "ArrowDown" ? 1 : -1)));
    const e = list[next]!;
    anchor = e.id;
    props.onSelect(new Set([e.id]));
    document.getElementById(`app-row-${e.id}`)?.scrollIntoView({ block: "nearest" });
  };

  const header = (name: string, index: number) => {
    const active = () => props.sort?.column === index;
    return (
      <th aria-sort={active() ? (props.sort!.descending ? "descending" : "ascending") : "none"}>
        <button class="app-th-btn" onClick={() => props.onSort({ column: index, descending: active() ? !props.sort!.descending : false })}>
          <span class="sw-truncate">{name}</span>
          <Show when={active()}>
            <Icon name={props.sort!.descending ? "caret-down-fill" : "caret-up-fill"} />
          </Show>
        </button>
      </th>
    );
  };

  return (
    <div class="app-table-wrap" tabindex="0" role="grid" aria-label={props.ariaLabel} aria-multiselectable="true" onKeyDown={onKeyDown}>
      <table class="app-table">
        <thead>
          <tr>
            {header(props.firstColumn.name, -1)}
            <For each={props.columns}>{(c, i) => header(c.name, i())}</For>
          </tr>
        </thead>
        <tbody>
          <For each={rows()}>
            {(e, i) => (
              <tr
                id={`app-row-${e.id}`}
                aria-selected={props.selected.has(e.id) ? "true" : "false"}
                class={{ "is-selected": props.selected.has(e.id) }}
                onClick={(ev) => clickRow(ev, e, i())}
                onDblClick={() => props.onOpen(e)}
                onContextMenu={(ev) => {
                  ev.preventDefault();
                  if (!props.selected.has(e.id)) {
                    anchor = e.id;
                    props.onSelect(new Set([e.id]));
                  }
                  props.onContextMenu(e, ev.clientX, ev.clientY);
                }}
              >
                <td class="ds-mono sw-truncate" title={e.path}>
                  {(props.version, props.firstColumn.displayCell(e))}
                </td>
                <For each={props.columns}>{(c) => <td class="sw-truncate">{(props.version, c.displayCell(e))}</td>}</For>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
}
