// "Edit convert parameter": the original's six property pages as sub tabs, editing a copy that OK
// hands back. Load / Save read and write the original's INI format.
import { createMemo, createSignal, For, Show } from "solid-js";
import {
  COMMON_SAMPLE_RATES,
  decodeText,
  NormalizeKind,
  parameterFromIni,
  parameterToIni,
  Path,
  StemMode,
  TEMPLATE_FUNCTIONS,
  translateTemplatePath,
  type BmsData,
  type ConvertParameter,
  type StringKey,
} from "@bmx2wav/core";
import { Banner, Button, Checkbox, GroupBox, Icon, InputField, Modal, NumericUpDown, RadioGroup, Select, SubTabs, type SubTab } from "soulwindow/solid";
import { A, L } from "../i18n.ts";
import { download } from "../browser-fs.ts";
import { messageBox } from "./MessageBox.tsx";

type Tab = "general" | "output" | "parser" | "mixin" | "audio" | "after";

export interface ParameterDialogProps {
  open: boolean;
  /** Shown in the title: "(common)" or the BMS name. */
  subtitle: string;
  parameter: ConvertParameter;
  /** For the template example: a BMS path and its parsed data, when one is selected. */
  example?: { path: string; bmsData: BmsData | undefined } | undefined;
  onOk: (p: ConvertParameter) => void;
  onCancel: () => void;
}

/** The INI as UTF-8, or Shift_JIS when it is not valid UTF-8 (files saved by the Windows version). */
function decodeIni(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return decodeText(bytes);
  }
}

export function ParameterDialog(props: ParameterDialogProps) {
  const [tab, setTab] = createSignal<Tab>("general");
  // A writable copy of the prop: reset whenever the parent passes another parameter.
  const [draft, setDraft] = createSignal<ConvertParameter>(() => ({ ...props.parameter }));
  // A memo first: the example object is new on every list update, its path is not.
  const examplePathProp = createMemo(() => props.example?.path ?? "/Songs/song/song.bms");
  const [examplePath, setExamplePath] = createSignal(() => examplePathProp());
  const [showHelp, setShowHelp] = createSignal(false);
  const set = <K extends keyof ConvertParameter>(key: K, value: ConvertParameter[K]) => setDraft((d) => ({ ...d, [key]: value }));
  let fileInput: HTMLInputElement | undefined;

  const tabs = (): SubTab<Tab>[] => [
    { id: "general", label: L("PPS_GENERAL"), icon: "bi-sliders" },
    { id: "output", label: L("PPS_OUTPUT"), icon: "bi-box-arrow-right" },
    { id: "parser", label: L("PPS_PARSER"), icon: "bi-file-earmark-code" },
    { id: "mixin", label: L("PPS_MIXIN"), icon: "bi-shuffle" },
    { id: "audio", label: L("PPS_AUDIO"), icon: "bi-volume-up" },
    { id: "after", label: L("PPS_AFTER_PROCESS"), icon: "bi-play-circle" },
  ];

  const exampleResult = () => {
    const d = draft();
    const ex = props.example;
    try {
      let path = translateTemplatePath({
        template: d.outputFileTemplate,
        inputPath: examplePath(),
        outputAsOgg: d.outputAsOgg,
        bmsData: ex !== undefined && ex.path === examplePath() ? ex.bmsData : undefined,
        sanitizeHeaderSeparators: d.removeCanNotUseCharacterAsFilePath,
      });
      if (d.removeCanNotUseCharacterAsFilePath) path = Path.removeInvalidPathCharacters(path);
      return path;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };

  /** The checks the original ran when leaving a page. Returns the first problem. */
  const validate = (d: ConvertParameter): StringKey | undefined => {
    if (!(d.oggBaseQuality >= -0.1 && d.oggBaseQuality <= 1.0)) return "PPS_OUTPUT_MB_OGG_BASE_QUALITY_MSG";
    if (d.convertStartBarNumber > d.convertEndBarNumber) return "PPS_MIXIN_MB_KILL_ACTIVE_MSG_ORDER";
    if (d.doTriming && d.trimingStartBarNumber > d.trimingEndBarNumber) return "PPS_MIXIN_MB_KILL_ACTIVE_MSG_TRIM_ORDER";
    if (!(d.insertFrontSilenceSecond >= 0)) return "PPS_MIXIN_MB_KILL_ACTIVE_MSG_FRONT_SILENCE";
    if (!(d.volume >= 0)) return "PPS_AUDIO_MB_KILL_ACTIVE_MSG_VOLUME";
    if (!(d.normalizeOverPpm >= 0)) return "PPS_AUDIO_MB_KILL_ACTIVE_MSG_OVER_PPM";
    return undefined;
  };

  const ok = async () => {
    const problem = validate(draft());
    if (problem !== undefined) {
      await messageBox(L(problem), L("PPS_MIXIN_MB_KILL_ACTIVE_CAP"));
      return;
    }
    props.onOk(draft());
  };

  const load = async (file: File) => {
    const text = decodeIni(new Uint8Array(await file.arrayBuffer()));
    setDraft((d) => ({ ...parameterFromIni(text), inputFilePath: d.inputFilePath }));
  };

  const field = (label: string, control: JSX_Element) => (
    <label class="app-field">
      <span class="ds-label">{label}</span>
      {control}
    </label>
  );

  const barRange = (startKey: "convertStartBarNumber" | "trimingStartBarNumber", endKey: "convertEndBarNumber" | "trimingEndBarNumber", disabled = false) => (
    <div class="sw-row sw-gap-3 sw-wrap">
      {field(L("PPS_MIXIN_START_LABEL"), <NumericUpDown value={draft()[startKey]} min={0} max={999} disabled={disabled} aria-label={L("PPS_MIXIN_START_LABEL")} onChange={(v) => set(startKey, v)} />)}
      {field(L("PPS_MIXIN_END_LABEL"), <NumericUpDown value={draft()[endKey]} min={0} max={999} disabled={disabled} aria-label={L("PPS_MIXIN_END_LABEL")} onChange={(v) => set(endKey, v)} />)}
    </div>
  );

  return (
    <Modal
      open={props.open}
      width={640}
      title={`${L("PPS_TITLE")} - ${props.subtitle}`}
      onClose={props.onCancel}
      footer={
        <>
          <Button variant="primary" text={A("ok")} onClick={() => void ok()} />
          <Button text={A("cancel")} onClick={props.onCancel} />
        </>
      }
    >
      <SubTabs tabs={tabs()} activeTab={tab()} onSwitch={setTab} compact aria-label={L("PPS_TITLE")} />
      <div class="app-tab-page">
        <Show when={tab() === "general"}>
          {field(L("PPS_GENERAL_NAME_LABEL"), <InputField value={draft().name} noClear onInput={(v) => set("name", v)} />)}
          <GroupBox title={L("PPS_GENERAL_USE_SCRIPT_CHECK")}>
            <Checkbox checked={draft().useScriptFile} text={L("PPS_GENERAL_USE_SCRIPT_CHECK")} onChange={(v) => set("useScriptFile", v)} />
            {field(L("PPS_GENERAL_SCRIPT_LABEL"), <InputField value={draft().scriptFilePath} placeholder={A("workspacePathHint")} disabled={!draft().useScriptFile} onInput={(v) => set("scriptFilePath", v)} />)}
          </GroupBox>
          <GroupBox title={L("PPS_GENERAL_OUTPUT_LOG_CHECK")}>
            <Checkbox checked={draft().outputLog} text={L("PPS_GENERAL_OUTPUT_LOG_CHECK")} onChange={(v) => set("outputLog", v)} />
            {field(L("PPS_GENERAL_LOG_LABEL"), <InputField value={draft().logFilePath} placeholder={A("workspacePathHint")} disabled={!draft().outputLog} onInput={(v) => set("logFilePath", v)} />)}
          </GroupBox>
          <GroupBox title={L("PPS_GENERAL_LOAD_SAVE_GROUP")}>
            <div class="sw-row sw-gap-3">
              <Button icon={<Icon name="folder2-open" />} text={L("PPS_GENERAL_LOAD_BUTTON")} onClick={() => fileInput?.click()} />
              <Button
                icon={<Icon name="save" />}
                text={L("PPS_GENERAL_SAVE_BUTTON")}
                onClick={() => download(`${Path.removeInvalidPathCharacters(draft().name || "parameter")}.ini`, parameterToIni(draft()), "text/plain;charset=utf-8")}
              />
              <input
                ref={(el) => (fileInput = el)}
                type="file"
                accept=".ini,text/plain"
                class="sw-hidden"
                aria-label={A("iniFile")}
                onChange={(ev) => {
                  const f = ev.currentTarget.files?.[0];
                  if (f !== undefined) void load(f);
                  ev.currentTarget.value = "";
                }}
              />
            </div>
          </GroupBox>
        </Show>

        <Show when={tab() === "output"}>
          <Checkbox checked={draft().outputAsOgg} text={L("PPS_OUTPUT_OUTPUT_AS_OGG_CHECK")} onChange={(v) => set("outputAsOgg", v)} />
          {field(
            L("PPS_OUTPUT_OGG_BASE_QUALITY_LABEL"),
            <NumericUpDown value={draft().oggBaseQuality} min={-0.1} max={1} step={0.1} decimals={1} disabled={!draft().outputAsOgg} onChange={(v) => set("oggBaseQuality", v)} />,
          )}
          <div class="sw-row sw-gap-3 sw-wrap">
            {field(
              A("sampleRate"),
              <Select
                value={String(draft().outputSampleRate)}
                options={[...new Set([...COMMON_SAMPLE_RATES, draft().outputSampleRate])].sort((a, b) => a - b).map((r) => ({ value: String(r), label: `${r} Hz` }))}
                aria-label={A("sampleRate")}
                onChange={(v) => set("outputSampleRate", Number(v))}
              />,
            )}
            {field(
              A("bitDepth"),
              <Select
                value={String(draft().outputBitDepth)}
                disabled={draft().outputAsOgg}
                options={[
                  { value: "16", label: A("bits16") },
                  { value: "24", label: A("bits24") },
                  { value: "32", label: A("bits32") },
                ]}
                aria-label={A("bitDepth")}
                onChange={(v) => set("outputBitDepth", Number(v))}
              />,
            )}
          </div>
          <Checkbox checked={draft().neverOverwriteOutputFile} text={L("PPS_OUTPUT_NEVER_OVERWRITE_CHECK")} onChange={(v) => set("neverOverwriteOutputFile", v)} />
          <Checkbox checked={draft().removeCanNotUseCharacterAsFilePath} text={L("PPS_OUTPUT_REMOVE_CHAR_CHECK")} onChange={(v) => set("removeCanNotUseCharacterAsFilePath", v)} />
          <GroupBox
            title={L("PPS_OUTPUT_OUTPUT_FILE_TEMPLATE_LABEL")}
            actions={<Button size="xs" icon={<Icon name="question-circle" />} text={L("PPS_OUTPUT_OUTPUT_FILE_HELP_BUTTON")} onClick={() => setShowHelp(true)} />}
          >
            <InputField value={draft().outputFileTemplate} class="ds-mono" aria-label={L("PPS_OUTPUT_OUTPUT_FILE_TEMPLATE_LABEL")} onInput={(v) => set("outputFileTemplate", v)} />
            {field(L("PPS_OUTPUT_OUTPUT_FILE_EXAMPLE_BMS"), <InputField value={examplePath()} class="ds-mono" noClear onInput={setExamplePath} />)}
            <div class="app-field">
              <span class="ds-label">{L("PPS_OUTPUT_OUTPUT_FILE_EXAMPLE_RESULT")}</span>
              <output class="app-example ds-mono">{exampleResult() || " "}</output>
            </div>
          </GroupBox>
          <GroupBox title={A("stems")}>
            {field(
              A("stemMode"),
              <Select
                value={String(draft().stemMode)}
                aria-label={A("stemMode")}
                options={[
                  { value: String(StemMode.None), label: A("stemNone") },
                  { value: String(StemMode.Keys), label: A("stemKeys") },
                  { value: String(StemMode.Players), label: A("stemPlayers") },
                  { value: String(StemMode.Lanes), label: A("stemLanes") },
                  { value: String(StemMode.FileNames), label: A("stemFileNames") },
                  { value: String(StemMode.Sounds), label: A("stemSounds") },
                ]}
                onChange={(v) => set("stemMode", Number(v) as StemMode)}
              />,
            )}
            {field(
              A("stemSoundGroups"),
              <NumericUpDown value={draft().stemSoundGroups} min={1} max={64} disabled={draft().stemMode !== StemMode.Sounds} onChange={(v) => set("stemSoundGroups", v)} />,
            )}
            <p class="ds-muted">{A("stemHelp")}</p>
          </GroupBox>
        </Show>

        <Show when={tab() === "parser"}>
          <Checkbox checked={draft().readAsUtf8} text={L("PPS_PARSER_READ_AS_UTF8_CHECK")} onChange={(v) => set("readAsUtf8", v)} />
          <Checkbox checked={draft().ignoreBgaChannel} text={L("PPS_PARSER_IGNORE_BGA_CHANNEL_CHECK")} onChange={(v) => set("ignoreBgaChannel", v)} />
          <Checkbox checked={draft().notNestingIfStatement} text={L("PPS_PARSER_NOT_NESTING_IF_STATEMENT_CHECK")} onChange={(v) => set("notNestingIfStatement", v)} />
        </Show>

        <Show when={tab() === "mixin"}>
          <Checkbox checked={draft().cancelAtResounding} text={L("PPS_MIXIN_CANCEL_AT_RESOUNDING_CHECK")} onChange={(v) => set("cancelAtResounding", v)} />
          <GroupBox title={L("PPS_MIXIN_CONVERT_START_END_BAR_NUMBER_LABEL")}>{barRange("convertStartBarNumber", "convertEndBarNumber")}</GroupBox>
          <GroupBox title={L("PPS_MIXIN_DO_TRIMING_CHECK")}>
            <Checkbox checked={draft().doTriming} text={L("PPS_MIXIN_DO_TRIMING_CHECK")} onChange={(v) => set("doTriming", v)} />
            {barRange("trimingStartBarNumber", "trimingEndBarNumber", !draft().doTriming)}
          </GroupBox>
          <Checkbox checked={draft().removeFrontSilence} text={L("PPS_MIXIN_REMOVE_FRONT_SILENCE_CHECK")} onChange={(v) => set("removeFrontSilence", v)} />
          <Checkbox checked={draft().insertFrontSilence} text={L("PPS_MIXIN_INSERT_FRONT_SILENCE_CHECK")} onChange={(v) => set("insertFrontSilence", v)} />
          {field(
            L("PPS_MIXIN_INSERT_FRONT_SILENCE_SECOND_LABEL"),
            <NumericUpDown value={draft().insertFrontSilenceSecond} min={0} max={3600} step={0.1} decimals={1} disabled={!draft().insertFrontSilence} onChange={(v) => set("insertFrontSilenceSecond", v)} />,
          )}
        </Show>

        <Show when={tab() === "audio"}>
          <GroupBox title={L("PPS_AUDIO_NORMALIZE_KIND_GROUP")}>
            <RadioGroup
              value={String(draft().normalizeKind === NormalizeKind.Default ? NormalizeKind.Over : draft().normalizeKind)}
              aria-label={L("PPS_AUDIO_NORMALIZE_KIND_GROUP")}
              options={[
                { value: String(NormalizeKind.None), text: L("PPS_AUDIO_NORMALIZE_KIND_NONE_RADIO") },
                { value: String(NormalizeKind.Peak), text: L("PPS_AUDIO_NORMALIZE_KIND_PEAK_RADIO") },
                { value: String(NormalizeKind.Average), text: L("PPS_AUDIO_NORMALIZE_KIND_AVERAGE_RADIO") },
                { value: String(NormalizeKind.Over), text: L("PPS_AUDIO_NORMALIZE_KIND_OVER_RADIO") },
              ]}
              onChange={(v) => set("normalizeKind", Number(v) as NormalizeKind)}
            />
            {field(
              L("PPS_AUDIO_NORMALIZE_OVER_PPM_LABEL"),
              <NumericUpDown
                value={draft().normalizeOverPpm}
                min={0}
                max={1000000}
                disabled={draft().normalizeKind !== NormalizeKind.Over && draft().normalizeKind !== NormalizeKind.Default}
                onChange={(v) => set("normalizeOverPpm", v)}
              />,
            )}
          </GroupBox>
          {field(L("PPS_AUDIO_VOLUME_LABEL"), <NumericUpDown value={draft().volume} min={0} max={1000000} onChange={(v) => set("volume", v)} />)}
        </Show>

        <Show when={tab() === "after"}>
          <Banner icon="info-circle">{A("afterProcessBrowser")}</Banner>
          <Checkbox checked={draft().executeAfterProcess} text={L("PPS_AFTER_PROCESS_EXECUTE_AFTER_PROCESS_CHECK")} onChange={(v) => set("executeAfterProcess", v)} />
          {field(L("PPS_AFTER_PROCESS_EXECUTE_FILE_LABEL"), <InputField value={draft().afterProcessExecuteFile} class="ds-mono" onInput={(v) => set("afterProcessExecuteFile", v)} />)}
          {field(L("PPS_AFTER_PROCESS_EXECUTE_ARGUMENTS_LABEL"), <InputField value={draft().afterProcessExecuteArguments} class="ds-mono" onInput={(v) => set("afterProcessExecuteArguments", v)} />)}
          <p class="ds-muted">{L("PPS_AFTER_PROCESS_EXECUTE_ARGUMENTS_HELP")}</p>
          <Checkbox checked={draft().afterProcessStartOnBackground} text={L("PPS_AFTER_PROCESS_START_ON_BACKGROUND_CHECK")} onChange={(v) => set("afterProcessStartOnBackground", v)} />
          <Checkbox checked={draft().afterProcessWaitForProcessExit} text={L("PPS_AFTER_PROCESS_WAIT_FOR_PROCESS_EXIT_CHECK")} onChange={(v) => set("afterProcessWaitForProcessExit", v)} />
          <Checkbox checked={draft().afterProcessDeleteOutputFile} text={L("PPS_AFTER_PROCESS_DELETE_OUTPUT_FILE_CHECK")} onChange={(v) => set("afterProcessDeleteOutputFile", v)} />
        </Show>
      </div>

      <Modal open={showHelp()} width={620} title={L("TEMPLATE_PATH_TITLE")} onClose={() => setShowHelp(false)} footer={<Button variant="primary" text={A("close")} onClick={() => setShowHelp(false)} />}>
        <table class="app-table app-table--static">
          <thead>
            <tr>
              <th>{L("TEMPLATE_PATH_COLUMN_NAME")}</th>
              <th>{L("TEMPLATE_PATH_COLUMN_DESCRIPTION")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <For each={TEMPLATE_FUNCTIONS}>
              {([name, key]) => (
                <tr>
                  <td class="ds-mono">{name}</td>
                  <td>{L(key)}</td>
                  <td>
                    <Button size="icon-sm" icon={<Icon name="clipboard" />} title={L("TEMPLATE_PATH_MENU_COPY")} aria-label={L("TEMPLATE_PATH_MENU_COPY")} onClick={() => void navigator.clipboard?.writeText(name)} />
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </Modal>
    </Modal>
  );
}

type JSX_Element = import("@solidjs/web").JSX.Element;
