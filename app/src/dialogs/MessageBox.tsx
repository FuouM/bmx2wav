// Message boxes and input prompts as promises, like the original's MessageBox and
// UserInputDialog. <MessageBoxHost /> draws the one on top of the queue.
import { createEffect, createSignal, For, Show } from "solid-js";
import { Button, InputField, Modal } from "soulwindow/solid";
import type { ScriptUi } from "@bmx2wav/core";
import { A } from "../i18n.ts";

interface Request {
  title: string;
  text: string;
  buttons: { label: string; value: string; primary?: boolean }[];
  input?: { value: string; numeric?: boolean };
  resolve: (r: { button: string; input: string }) => void;
}

const [queue, setQueue] = createSignal<Request[]>([]);

function ask(r: Omit<Request, "resolve">): Promise<{ button: string; input: string }> {
  return new Promise((resolve) => setQueue((q) => [...q, { ...r, resolve }]));
}

export async function messageBox(text: string, title = "BMX2WAV"): Promise<void> {
  await ask({ title, text, buttons: [{ label: A("ok"), value: "ok", primary: true }] });
}

export async function confirmBox(text: string, title = "BMX2WAV"): Promise<boolean> {
  const r = await ask({
    title,
    text,
    buttons: [
      { label: A("yes"), value: "yes", primary: true },
      { label: A("no"), value: "no" },
    ],
  });
  return r.button === "yes";
}

export async function promptBox(title: string, text: string, initial = "", numeric = false): Promise<string | undefined> {
  const r = await ask({
    title,
    text,
    input: { value: initial, numeric },
    buttons: [
      { label: A("ok"), value: "ok", primary: true },
      { label: A("cancel"), value: "cancel" },
    ],
  });
  return r.button === "ok" ? r.input : undefined;
}

export function MessageBoxHost() {
  const current = () => queue()[0];
  const [input, setInput] = createSignal("");
  const finish = (button: string) => {
    const r = current();
    if (r === undefined) return;
    setQueue((q) => q.slice(1));
    r.resolve({ button, input: input() });
  };
  createEffect(
    () => current(),
    (r) => {
      setInput(r?.input?.value ?? "");
    },
  );
  return (
    <Show when={current()}>
      {(r) => (
        <Modal
          open
          width={420}
          title={r().title}
          onClose={() => finish(r().input !== undefined ? "cancel" : (r().buttons[r().buttons.length - 1]?.value ?? "ok"))}
          footer={
            <For each={r().buttons}>
              {(b) => <Button variant={b.primary ? "primary" : "default"} text={b.label} onClick={() => finish(b.value)} />}
            </For>
          }
        >
          <p class="app-message-text">{r().text}</p>
          <Show when={r().input}>
            {(inp) => (
              <InputField
                value={input()}
                inputmode={inp().numeric ? "decimal" : "text"}
                autofocus
                noClear
                aria-label={r().title}
                onInput={setInput}
                onEnter={() => finish("ok")}
              />
            )}
          </Show>
        </Modal>
      )}
    </Show>
  );
}

/** The message boxes as the scripts' dialogs (the original's MessageBox and UserInputDialog). */
export const messageBoxScriptUi: ScriptUi = {
  message: (text, caption) => messageBox(text, caption),
  confirm: (text, caption) => confirmBox(text, caption),
  promptText: (title, explanation) => promptBox(title, explanation),
  promptNumber: async (title, explanation) => {
    const s = await promptBox(title, explanation, "", true);
    if (s === undefined) return undefined;
    const n = Number(s);
    return Number.isFinite(n) ? n : undefined;
  },
};
