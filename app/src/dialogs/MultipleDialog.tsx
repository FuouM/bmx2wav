// "Conversion BMS list": several BMS converted one after another, each with its result and log.
import { createSignal, For, Show } from "solid-js";
import { ErrorLevel, errorLevelToString, type ConvertResult } from "@bmx2wav/core";
import { Button, Icon, Modal, ProgressBar } from "soulwindow/solid";
import { A, L } from "../i18n.ts";
import type { ConversionRun } from "../conversion.ts";
import { LogDialog } from "./LogDialog.tsx";

export interface MultipleRow {
  path: string;
  run: ConversionRun;
}

export interface MultipleDialogProps {
  open: boolean;
  rows: MultipleRow[];
  /** Index being converted; rows.length when finished. */
  current: number;
  aborted: boolean;
  onAbort: () => void;
  onClose: () => void;
}

function resultText(r: ConvertResult | undefined, started: boolean, message: string): string {
  if (r === undefined) return started ? message || L("MULTIPLE_STATUS_TEXT_CONVERTING") : L("MULTIPLE_COLUMN_DEFAULT_TEXT_UNCONVERTED");
  switch (r) {
    case "Success":
      return L("CONVERT_REPORT_LABEL_COMPLETED");
    case "WithError":
      return L("CONVERT_REPORT_LABEL_ERROR_EXIST");
    default:
      return L("CONVERT_REPORT_LABEL_ABORT");
  }
}

export function MultipleDialog(props: MultipleDialogProps) {
  const [logRow, setLogRow] = createSignal<MultipleRow | undefined>(undefined);
  const finished = () => props.current >= props.rows.length;
  const status = () => (props.aborted ? L("MULTIPLE_STATUS_TEXT_ABORTED") : finished() ? L("MULTIPLE_STATUS_TEXT_COMPLETED") : L("MULTIPLE_STATUS_TEXT_CONVERTING"));
  return (
    <Modal
      open={props.open}
      width={760}
      title={L("MULTIPLE_TITLE")}
      canClose={finished}
      onClose={props.onClose}
      footer={
        <Show when={finished()} fallback={<Button variant="danger" icon={<Icon name="stop-circle" />} text={L("MULTIPLE_ABORT_BUTTON")} onClick={props.onAbort} />}>
          <Button variant="primary" text={A("close")} onClick={props.onClose} />
        </Show>
      }
    >
      <div class="sw-row sw-gap-3 app-multiple-status">
        <span role="status">{status()}</span>
        <ProgressBar class="sw-grow" value={props.rows.length === 0 ? 1 : Math.min(props.current, props.rows.length) / props.rows.length} aria-label={status()} />
        <span class="sw-tabular">
          {Math.min(props.current, props.rows.length)} / {props.rows.length}
        </span>
      </div>
      <div class="app-table-wrap app-table-wrap--short">
        <table class="app-table app-table--static">
          <thead>
            <tr>
              <th>{L("MULTIPLE_COLUMN_BMS")}</th>
              <th>{L("MULTIPLE_COLUMN_RESULT")}</th>
              <th>{L("MULTIPLE_COLUMN_MOST_SERIOUS_ERROR")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <For each={props.rows}>
              {(row, i) => (
                <tr class={{ "is-current": i() === props.current }}>
                  <td class="ds-mono sw-truncate" title={row.path}>
                    {row.path}
                  </td>
                  <td>{resultText(row.run.result(), i() <= props.current, row.run.message())}</td>
                  <td>{row.run.result() === undefined ? "" : errorLevelToString(row.run.converter?.mostSeriousErrorLevel ?? ErrorLevel.None)}</td>
                  <td>
                    <Button size="icon-sm" icon={<Icon name="card-text" />} title={L("MULTIPLE_MENU_SHOW_LOG")} aria-label={L("MULTIPLE_MENU_SHOW_LOG")} disabled={row.run.log() === ""} onClick={() => setLogRow(row)} />
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
      <LogDialog open={logRow() !== undefined} title={L("MULTIPLE_LOG_DIALOG_TITLE")} text={logRow()?.run.log() ?? ""} onClose={() => setLogRow(undefined)} />
    </Modal>
  );
}
