// The right-click menu: SoulWindow's ContextMenu, open while `at` is set, with the items of the app's menus.
import { onSettled, Show } from "solid-js";
import { ContextMenu as Menu, type ContextMenuItem } from "soulwindow/solid";
import type { MenuItemDef } from "soulwindow/solid/pro";

export interface ContextMenuProps {
  at: { x: number; y: number } | undefined;
  items: MenuItemDef[];
  onClose: () => void;
}

/** A menu bar has separators between its items; a context menu has them on the item below. */
function toContextItems(items: MenuItemDef[]): ContextMenuItem[] {
  const out: ContextMenuItem[] = [];
  let separator = false;
  for (const it of items) {
    if (it === "separator") separator = out.length > 0;
    else {
      out.push({ ...it, separator });
      separator = false;
    }
  }
  return out;
}

export function ContextMenu(props: ContextMenuProps) {
  onSettled(() => {
    const blur = () => props.onClose();
    window.addEventListener("blur", blur);
    return () => window.removeEventListener("blur", blur);
  });
  return <Show when={props.at}>{(at) => <Menu x={at().x} y={at().y} items={toContextItems(props.items)} onClose={() => props.onClose()} />}</Show>;
}
