// The entry dialog: facts about one BMS, which parameter it uses, and Convert.
import { For, Show } from "solid-js";
import { entryDialogItems, type Column } from "@bmx2wav/core";
import { Button, GroupBox, Icon, Modal } from "soulwindow/solid";
import { A, L, language } from "../i18n.ts";
import type { Entry } from "../store.ts";

export interface EntryDialogProps {
  open: boolean;
  entry: Entry | undefined;
  /** Script-replaced items; the defaults otherwise. */
  items?: Column[] | undefined;
  onUseCommon: () => void;
  onUseIndividual: () => void;
  onEditParameter: () => void;
  onConvert: () => void;
  onClose: () => void;
}

export function EntryDialog(props: EntryDialogProps) {
  const items = () => (language(), props.items ?? entryDialogItems());
  return (
    <Modal
      open={props.open}
      width={560}
      title={L("EMTRY_TITLE")}
      onClose={props.onClose}
      footer={
        <>
          <Button variant="primary" icon={<Icon name="play-circle" />} text={L("EMTRY_CONVERT_BUTTON")} onClick={props.onConvert} />
          <Button text={A("close")} onClick={props.onClose} />
        </>
      }
    >
      <Show when={props.entry}>
        {(entry) => (
          <>
            <div class="app-path ds-mono sw-truncate" title={entry().path}>
              {entry().path}
            </div>
            <div class="app-table-wrap app-table-wrap--short">
              <table class="app-table app-table--static">
                <thead>
                  <tr>
                    <th>{L("EMTRY_COLUMN_NAME")}</th>
                    <th>{L("EMTRY_COLUMN_VALUE")}</th>
                  </tr>
                </thead>
                <tbody>
                  <For each={items()}>
                    {(c) => (
                      <tr>
                        <td>{c.name}</td>
                        <td>{c.displayCell(entry())}</td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </div>
            <GroupBox title={L("EMTRY_USING_PARAMETER_TITLE_LABEL")}>
              <p>
                <strong>{entry().parameter !== undefined ? L("EMTRY_USING_PARAMETER_LABEL_INDIVIDUAL") : L("EMTRY_USING_PARAMETER_LABEL_COMMON")}</strong>
              </p>
              <div class="sw-row sw-wrap sw-gap-3">
                <Button text={L("EMTRY_USE_COMMON_PARAMETER_BUTTON")} disabled={entry().parameter === undefined} onClick={props.onUseCommon} />
                <Button text={L("EMTRY_USE_INDIVIDUAL_PARAMETER_BUTTON")} disabled={entry().parameter !== undefined} onClick={props.onUseIndividual} />
                <Button icon={<Icon name="sliders" />} text={L("MAIN_MENU_EDIT_EDIT_INDIVIDUAL_PARAMETER")} onClick={props.onEditParameter} />
              </div>
            </GroupBox>
          </>
        )}
      </Show>
    </Modal>
  );
}
