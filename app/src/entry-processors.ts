// Script "Run script function" items as flat menu rows ("Files > Open" for a sub menu's item).
import { errorText, type EntryProcessor, type ListEntry } from "@bmx2wav/core";
import type { MenuItemDef } from "soulwindow/solid/pro";
import { L } from "./i18n.ts";
import { scriptOut } from "./app-script.ts";
import { messageBox } from "./dialogs/MessageBox.tsx";

export function entryProcessorItems(processors: EntryProcessor[], targets: () => ListEntry[], emptyKey: "MAIN_ENTRY_PROCESSOR_MENU_EMPTY" | "SRC_MAIN_ENTRY_PROCESSOR_MENU_EMPTY"): MenuItemDef[] {
  const out: MenuItemDef[] = [];
  const walk = (list: EntryProcessor[], prefix: string) => {
    for (const p of list) {
      if ("items" in p) walk(p.items, `${prefix}${p.name} > `);
      else
        out.push({
          label: `${prefix}${p.name}`,
          action: async () => {
            for (const e of targets()) {
              try {
                await p.execute(e);
              } catch (err) {
                scriptOut.puts(`${p.name}: ${errorText(err)}`);
                await messageBox(`${L("MAIN_MB_SCRIPT_ERROR_MSG")}\n\n${errorText(err)}`, L("MAIN_MB_SCRIPT_ERROR_CAP"));
                return;
              }
            }
          },
        });
    }
  };
  walk(processors, "");
  if (out.length === 0) out.push({ label: L(emptyKey), disabled: true, action: () => {} });
  return out;
}
