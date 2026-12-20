// The converter dialog: the five stages with their state, the result line, Abort while it runs and,
// when done, play, save as WAV or Ogg, the output file and the detailed log.
import { createSignal, For, Show } from "solid-js";
import { encodeOgg, encodeWav, Path, type StringKey } from "@bmx2wav/core";
import { Banner, Button, GroupBox, Icon, Modal, ProgressBar } from "soulwindow/solid";
import { A, L } from "../i18n.ts";
import { STAGES, type ConversionRun, type StageKey, type StageState } from "../conversion.ts";
import { download } from "../browser-fs.ts";
import { downloads } from "../store.ts";
import { play, playing, stop } from "../player.ts";
import { LogDialog } from "./LogDialog.tsx";

const STAGE_TITLE: Record<StageKey, StringKey> = {
  initialize: "CONVERT_INITIALIZE_TITLE_LABEL",
  parse: "CONVERT_PARSE_TITLE_LABEL",
  audio: "CONVERT_WAV_TITLE_LABEL",
  mixin: "CONVERT_MIXIN_TITLE_LABEL",
  after: "CONVERT_AFTER_TITLE_LABEL",
};

function statusText(s: StageState): string {
  switch (s.status) {
    case "waiting":
      return L("CONVERT_INITIALIZE_REPORT_LABEL");
    case "running":
      return s.detail !== "" ? `${L("CONVERT_REPORT_LABEL_MIXIN_RUNNING")} ${s.detail}` : L("CONVERT_REPORT_LABEL_MIXIN_RUNNING");
    case "done":
      return L("CONVERT_REPORT_LABEL_COMPLETED");
    case "error":
      return L("CONVERT_REPORT_LABEL_ERROR_EXIST");
    case "aborted":
      return L("CONVERT_REPORT_LABEL_ABORT");
    case "noOutput":
      return L("CONVERT_REPORT_LABEL_AFTER_OUTPUT_TO_FILE_NO_OUTPUT");
  }
}

const STATUS_ICON: Record<StageState["status"], string> = {
  waiting: "circle",
  running: "arrow-repeat",
  done: "check-circle-fill",
  error: "exclamation-triangle-fill",
  aborted: "x-circle-fill",
  noOutput: "dash-circle",
};

export interface ConverterDialogProps {
  open: boolean;
  run: ConversionRun | undefined;
  onClose: () => void;
}

export function ConverterDialog(props: ConverterDialogProps) {
  const [showLog, setShowLog] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const done = () => props.run?.result() !== undefined;
  const wave = () => (done() ? props.run?.converter?.wave : undefined);
  const baseName = () => Path.removeExtension(Path.basename(props.run?.parameter.inputFilePath ?? "output"));

  const saveAs = async (ogg: boolean) => {
    const w = wave();
    if (w === undefined) return;
    setSaving(true);
    try {
      const data = ogg ? await encodeOgg(w, props.run!.parameter.oggBaseQuality) : encodeWav(w);
      download(`${baseName()}.${ogg ? "ogg" : "wav"}`, data, ogg ? "audio/ogg" : "audio/wav");
    } finally {
      setSaving(false);
    }
  };

  const openOutput = () => {
    const out = props.run?.output();
    if (out === undefined) return;
    const kept = downloads().find((d) => d.path === out.path);
    const data = kept?.data ?? props.run?.converter?.outputData;
    if (data !== undefined) download(out.path, data);
  };

  const close = () => {
    stop();
    props.onClose();
  };

  return (
    <Modal
      open={props.open}
      width={560}
      title={L("CONVERT_TITLE")}
      canClose={() => done()}
      onClose={close}
      footer={
        <Show
          when={done()}
          fallback={<Button variant="danger" icon={<Icon name="stop-circle" />} text={L("CONVERT_ABORT_BUTTON")} onClick={() => props.run?.requestAbort()} />}
        >
          <Button icon={<Icon name="card-text" />} text={L("CONVERT_SHOW_OUTPUT_BOX_BUTTON")} onClick={() => setShowLog(true)} />
          <Button variant="primary" text={A("close")} onClick={close} />
        </Show>
      }
    >
      <Show when={props.run}>
        {(run) => (
          <>
            <div class="app-path ds-mono sw-truncate" title={run().parameter.inputFilePath}>
              {run().parameter.inputFilePath}
            </div>
            <div class="app-stage-grid">
              <For each={STAGES}>
                {(key) => {
                  const s = () => run().stages[key]();
                  return (
                    <div class={["app-stage-row", `is-${s().status}`]}>
                      <span class="app-stage-title">{L(STAGE_TITLE[key])}</span>
                      <span class="app-stage-status">
                        <Icon name={STATUS_ICON[s().status]} spin={s().status === "running"} /> {statusText(s())}
                      </span>
                      <ProgressBar
                        thin
                        class="app-stage-progress"
                        value={s().status === "running" ? s().progress : s().status === "waiting" ? 0 : 1}
                        error={s().status === "aborted"}
                        aria-label={L(STAGE_TITLE[key])}
                      />
                    </div>
                  );
                }}
              </For>
            </div>
            <p class="app-result-line" role="status">
              {run().message()}
            </p>
            <Show when={run().output()}>
              {(out) => (
                <Banner
                  tone={out().where === "folder" ? "ok" : "info"}
                  icon={out().where === "folder" ? "folder-check" : "download"}
                  actions={<Button size="sm" icon={<Icon name="download" />} text={L("CONVERT_OPEN_WAV_BUTTON")} onClick={openOutput} />}
                >
                  {out().where === "folder" ? A("writtenTo", out().path) : A("keptInBrowser", out().path)}
                </Banner>
              )}
            </Show>
            <Show when={run().stems().length > 0}>
              <Banner tone={run().stems().every((s) => s.where === "folder") ? "ok" : "info"} icon="collection">
                {run().stems().every((s) => s.where === "folder")
                  ? A("stemsWritten", run().stems().length, Path.dirname(run().stems()[0]!.path))
                  : A("stemsKept", run().stems().length)}
              </Banner>
            </Show>
            <Show when={wave()}>
              {(w) => (
                <GroupBox title={L("CONVERT_PLAY_WAV_BUTTON")}>
                  <div class="sw-row sw-wrap sw-gap-3">
                    <Show
                      when={playing()}
                      fallback={<Button icon={<Icon name="play-fill" />} text={L("CONVERT_PLAY_WAV_BUTTON")} onClick={() => void play(w())} />}
                    >
                      <Button icon={<Icon name="stop-fill" />} text={L("CONVERT_STOP_WAV_BUTTON")} onClick={stop} />
                    </Show>
                    <Button icon={<Icon name="file-earmark-music" />} text={L("CONVERT_SAVE_AS_WAV_BUTTON")} disabled={saving()} onClick={() => void saveAs(false)} />
                    <Button icon={<Icon name="file-earmark-zip" />} text={L("CONVERT_SAVE_AS_OGG_BUTTON")} loading={saving()} onClick={() => void saveAs(true)} />
                  </div>
                </GroupBox>
              )}
            </Show>
            <LogDialog open={showLog()} title={L("CONVERT_OUTPUT_DIALOG_TITLE")} text={run().log()} onClose={() => setShowLog(false)} />
          </>
        )}
      </Show>
    </Modal>
  );
}
