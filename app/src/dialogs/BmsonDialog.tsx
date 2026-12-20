// Tools > Convert BMSON to BMS: writes a BMS and its sounds cut into one file per note, into
// "<name>_bms" next to the BMSON (or the download list when that folder is read-only).
import { createSignal, For, Show } from "solid-js";
import { convertBmsonToBms, defaultBmsonOutputDirectory, errorText, parseBmson } from "@bmx2wav/core";
import { Banner, Button, Icon, InputField, Modal, Select } from "soulwindow/solid";
import { A, L } from "../i18n.ts";
import { entries, fs, keepForDownload } from "../store.ts";
import { rootOf } from "../browser-fs.ts";

export interface BmsonDialogProps {
  open: boolean;
  /** Preselected .bmson path, from the list selection. */
  initial: string | undefined;
  onClose: () => void;
}

export function BmsonDialog(props: BmsonDialogProps) {
  const bmsons = () => entries().filter((e) => e.path.toLowerCase().endsWith(".bmson"));
  const [input, setInput] = createSignal(() => props.initial ?? bmsons()[0]?.path ?? "");
  const [output, setOutput] = createSignal(() => (input() === "" ? "" : defaultBmsonOutputDirectory(input())));
  const [state, setState] = createSignal<{ tone: "ok" | "error" | "info"; text: string } | undefined>(undefined);
  const [working, setWorking] = createSignal(false);

  const run = async () => {
    if (input() === "") return;
    setWorking(true);
    setState(undefined);
    try {
      const writable = (await fs.requestWrite([output()])).has((rootOf(output()) ?? "").toLowerCase()) && fs.isWritable(output());
      const written = await convertBmsonToBms(parseBmson(await fs.readFile(input())), {
        inputPath: input(),
        outputDirectory: output(),
        source: fs,
        writeFile: async (path, data) => {
          if (writable) await fs.writeFile(path, data);
          else keepForDownload(path, data);
        },
      });
      setState({ tone: "ok", text: `${L("MAIN_CONVERT_BMSON_COMPLETE_MSG", output())} (${written.length})${writable ? "" : `\n${A("readOnlyNotice")}`}` });
    } catch (e) {
      setState({ tone: "error", text: `${L("MAIN_CONVERT_BMSON_ERROR_MSG", errorText(e))}` });
    } finally {
      setWorking(false);
    }
  };

  return (
    <Modal
      open={props.open}
      width={560}
      title={L("MAIN_MENU_TOOL_CONVERT_BMSON_TO_BMS")}
      onClose={props.onClose}
      footer={
        <>
          <Button variant="primary" icon={<Icon name="arrow-right-circle" />} text={A("convert")} loading={working()} disabled={input() === ""} onClick={() => void run()} />
          <Button text={A("close")} onClick={props.onClose} />
        </>
      }
    >
      <Show when={bmsons().length > 0} fallback={<Banner icon="info-circle">{L("MAIN_CONVERT_BMSON_FILE_DIALOG_BMSON_FILE")}: {A("noEntries")}</Banner>}>
        <label class="app-field">
          <span class="ds-label">{A("bmsonPick")}</span>
          <Select value={input()} options={bmsons().map((e) => ({ value: e.path, label: e.path }))} aria-label={A("bmsonPick")} onChange={setInput} />
        </label>
        <label class="app-field">
          <span class="ds-label">{A("bmsonOutput")}</span>
          <InputField value={output()} class="ds-mono" noClear onInput={setOutput} />
        </label>
      </Show>
      <Show when={state()}>
        {(s) => (
          <Banner tone={s().tone} icon={s().tone === "ok" ? "check-circle" : "exclamation-triangle"}>
            <For each={s().text.split("\n")}>{(line) => <div>{line}</div>}</For>
          </Banner>
        )}
      </Show>
    </Modal>
  );
}
