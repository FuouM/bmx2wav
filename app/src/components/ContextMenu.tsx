// A right-click menu drawn with SoulWindow's menu classes (.daw-menu-pop / .daw-menu-item).
// TODO(soulwindow): a context menu component belongs upstream next to MenuBar.
import { For, onSettled, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import type { MenuItemDef } from "soulwindow/solid/pro";

export interface ContextMenuProps {
  at: { x: number; y: number } | undefined;
  items: MenuItemDef[];
  onClose: () => void;
}

export function ContextMenu(props: ContextMenuProps) {
  let pop: HTMLDivElement | undefined;
  onSettled(() => {
    const down = (e: PointerEvent) => {
      if (pop !== undefined && !pop.contains(e.target as Node)) props.onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    document.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", props.onClose);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", props.onClose);
    };
  });
  const place = (el: HTMLDivElement) => {
    pop = el;
    queueMicrotask(() => {
      const r = el.getBoundingClientRect();
      if (r.right > window.innerWidth) el.style.left = `${Math.max(0, window.innerWidth - r.width - 4)}px`;
      if (r.bottom > window.innerHeight) el.style.top = `${Math.max(0, window.innerHeight - r.height - 4)}px`;
      el.querySelector<HTMLButtonElement>(".daw-menu-item:not(:disabled)")?.focus();
    });
  };
  return (
    <Show when={props.at}>
      {(at) => (
        <Portal>
          <div ref={place} class="daw-menu-pop app-context-menu" role="menu" style={{ left: `${at().x}px`, top: `${at().y}px` }}>
            <For each={props.items}>
              {(it) =>
                it === "separator" ? (
                  <div class="daw-menu-sep" role="separator" />
                ) : (
                  <button
                    class="daw-menu-item"
                    role="menuitem"
                    disabled={it.disabled}
                    onClick={() => {
                      props.onClose();
                      it.action();
                    }}
                  >
                    <span class="daw-menu-check">{it.checked ? <i class="bi bi-check2" /> : null}</span>
                    <span class="daw-menu-label">{it.label}</span>
                    <span class="daw-menu-shortcut">{it.shortcut ?? ""}</span>
                  </button>
                )
              }
            </For>
          </div>
        </Portal>
      )}
    </Show>
  );
}
