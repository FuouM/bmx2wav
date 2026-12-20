// Settings: language (the original's only setting), plus the SoulWindow theme and layout.
import { Button, Checkbox, GroupBox, LayoutSwitch, Modal, RadioGroup, Select } from "soulwindow/solid";
import { A, L, languagePref, setLanguagePref, type LanguagePref } from "../i18n.ts";
import { sw, swSignals } from "../theme.ts";
import { autoDisplayCells, setAutoDisplayCells } from "../store.ts";

export interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
}

export function SettingsDialog(props: SettingsDialogProps) {
  const themeOptions = () => [
    { value: "system", label: "System" },
    ...Object.entries(sw.themes).map(([id, def]) => ({ value: id, label: def.label })),
  ];
  return (
    <Modal open={props.open} width={460} title={L("SPS_TITLE")} onClose={props.onClose} footer={<Button variant="primary" text={A("close")} onClick={props.onClose} />}>
      <GroupBox title={L("SPS_LANGUAGE_LANGUAGE_GROUP")}>
        <RadioGroup<LanguagePref>
          value={languagePref()}
          aria-label={L("SPS_LANGUAGE")}
          options={[
            { value: "auto", text: L("SPS_LANGUAGE_AUTO") },
            { value: "en", text: "English" },
            { value: "ja", text: "日本語" },
          ]}
          onChange={setLanguagePref}
        />
      </GroupBox>
      <GroupBox title={A("appearance")}>
        <label class="app-field">
          <span class="ds-label">{A("theme")}</span>
          <Select value={swSignals.themePref()} options={themeOptions()} aria-label={A("theme")} onChange={(v) => sw.setTheme(v)} />
        </label>
        <div class="app-field">
          <span class="ds-label">{A("layout")}</span>
          <LayoutSwitch sw={sw} />
        </div>
      </GroupBox>
      <Checkbox checked={autoDisplayCells()} text={L("MAIN_MENU_VIEW_AUTO_DISPLAY_CELLS")} onChange={setAutoDisplayCells} />
    </Modal>
  );
}
