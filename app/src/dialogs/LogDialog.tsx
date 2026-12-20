// A read-only text window: the detailed conversion log, the batch log and the script output.
import { Button, Icon, Modal } from "soulwindow/solid";
import { A } from "../i18n.ts";
import { download } from "../browser-fs.ts";

export interface LogDialogProps {
  open: boolean;
  title: string;
  text: string;
  /** File name for Download. */
  fileName?: string;
  onClear?: () => void;
  onClose: () => void;
}

export function LogDialog(props: LogDialogProps) {
  return (
    <Modal
      open={props.open}
      width={720}
      title={props.title}
      onClose={props.onClose}
      footer={
        <>
          {props.onClear && <Button icon={<Icon name="eraser" />} text={A("clear")} onClick={() => props.onClear?.()} />}
          <Button icon={<Icon name="clipboard" />} text={A("copy")} onClick={() => void navigator.clipboard?.writeText(props.text)} />
          <Button icon={<Icon name="download" />} text={A("download")} onClick={() => download(props.fileName ?? "log.txt", props.text, "text/plain;charset=utf-8")} />
          <Button variant="primary" text={A("close")} onClick={props.onClose} />
        </>
      }
    >
      <textarea class="input-field app-log" readonly spellcheck={false} value={props.text} aria-label={props.title} />
    </Modal>
  );
}
