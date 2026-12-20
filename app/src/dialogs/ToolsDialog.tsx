// Tools > Script tools: the original's script_tools/*.nut (encode to Ogg, decode to WAV, change
// volume, check a folder's sounds, make missing WAV / Ogg twins), on the added folders.
import { createSignal, Show } from "solid-js";
import {
  errorText,
  toolChangeVolume,
  toolChangeVolumeFolder,
  toolCheckWavsOfFolder,
  toolConvertFolderOggAndWav,
  toolDecodeToWav,
  toolEncodeToOgg,
  type Output,
} from "@bmx2wav/core";
import { Banner, Button, Icon, InputField, Modal, NumericUpDown, Select } from "soulwindow/solid";
import { A } from "../i18n.ts";
import { fs, outputFileSystem } from "../store.ts";

type Tool = "encodeOgg" | "decodeWav" | "volume" | "checkWavs" | "convertFolder";

export interface ToolsDialogProps {
  open: boolean;
  /** A starting path, from the list selection. */
  initialPath: string;
  onClose: () => void;
}

export function ToolsDialog(props: ToolsDialogProps) {
  const [tool, setTool] = createSignal<Tool>("encodeOgg");
  const [path, setPath] = createSignal(() => props.initialPath);
  const [quality, setQuality] = createSignal(0.5);
  const [percent, setPercent] = createSignal(100);
  const [log, setLog] = createSignal("");
  const [running, setRunning] = createSignal(false);
  const [kept, setKept] = createSignal(0);

  const tools = () => [
    { value: "encodeOgg" as const, label: A("toolEncodeOgg") },
    { value: "decodeWav" as const, label: A("toolDecodeWav") },
    { value: "volume" as const, label: A("toolVolume") },
    { value: "checkWavs" as const, label: A("toolCheckWavs") },
    { value: "convertFolder" as const, label: A("toolConvertFolder") },
  ];
  const needsFolder = () => tool() === "checkWavs" || tool() === "convertFolder";

  const run = async () => {
    setRunning(true);
    setLog("");
    setKept(0);
    const out: Output = { puts: (s) => setLog((l) => `${l}${s}\n`), print: (s) => setLog((l) => l + s) };
    try {
      const target = await fs.realPath(path());
      const ofs = outputFileSystem(await fs.requestWrite([target]));
      switch (tool()) {
        case "encodeOgg":
          await toolEncodeToOgg(ofs, target, out, quality());
          break;
        case "decodeWav":
          await toolDecodeToWav(ofs, target, out);
          break;
        case "volume": {
          let isFolder = true;
          try {
            await fs.listDirectory(target);
          } catch {
            isFolder = false;
          }
          if (isFolder) await toolChangeVolumeFolder(ofs, target, percent(), out);
          else await toolChangeVolume(ofs, target, percent(), out);
          break;
        }
        case "checkWavs":
          await toolCheckWavsOfFolder(ofs, target, out);
          break;
        case "convertFolder":
          await toolConvertFolderOggAndWav(ofs, target, out, quality());
          break;
      }
      setKept(ofs.kept.length);
      out.puts("done");
    } catch (e) {
      out.puts(`error: ${errorText(e)}`);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Modal
      open={props.open}
      width={640}
      title={A("scriptTools")}
      canClose={() => !running()}
      onClose={props.onClose}
      footer={
        <>
          <Button variant="primary" icon={<Icon name="play-fill" />} text={A("run")} loading={running()} disabled={path() === ""} onClick={() => void run()} />
          <Button text={A("close")} disabled={running()} onClick={props.onClose} />
        </>
      }
    >
      <label class="app-field">
        <span class="ds-label">{A("tool")}</span>
        <Select value={tool()} options={tools()} aria-label={A("tool")} onChange={setTool} />
      </label>
      <label class="app-field">
        <span class="ds-label">{needsFolder() ? A("toolFolder") : A("toolTarget")}</span>
        <InputField value={path()} class="ds-mono" placeholder={A("workspacePathHint")} noClear onInput={setPath} />
      </label>
      <Show when={tool() === "encodeOgg" || tool() === "convertFolder"}>
        <label class="app-field">
          <span class="ds-label">{A("oggQuality")}</span>
          <NumericUpDown value={quality()} min={-0.1} max={1} step={0.1} decimals={1} onChange={setQuality} />
        </label>
      </Show>
      <Show when={tool() === "volume"}>
        <label class="app-field">
          <span class="ds-label">%</span>
          <NumericUpDown value={percent()} min={0} max={10000} onChange={setPercent} />
        </label>
      </Show>
      <Show when={kept() > 0}>
        <Banner icon="download">{A("keptFiles", kept())}</Banner>
      </Show>
      <textarea class="input-field app-log app-log--short" readonly spellcheck={false} value={log()} aria-label={A("scriptTools")} />
    </Modal>
  );
}
