// The random statement selection dialog: the #RANDOM / #IF tree of the BMS with a box on each #IF.
// Ticked blocks are applied, the rest ignored (the conversion applies them after OK).
import { createSignal, For, Show } from "solid-js";
import { checkRandomly, defaultRandom, type RandomTreeNode } from "@bmx2wav/core";
import { Banner, Button, Checkbox, Icon, Modal } from "soulwindow/solid";
import { L } from "../i18n.ts";

export interface RandomDialogProps {
  open: boolean;
  /** The BMS file name, shown as the tree's root. */
  rootLabel: string;
  nodes: RandomTreeNode[];
  onDone: () => void;
}

export function RandomDialog(props: RandomDialogProps) {
  // The nodes are plain objects ticked in place; the version redraws the tree.
  const [version, setVersion] = createSignal(0);
  const redraw = () => setVersion((v) => v + 1);

  const Tree = (p: { nodes: RandomTreeNode[] }) => (
    <ul class="app-tree" role="group">
      <For each={p.nodes}>
        {(node) => (
          <li role="treeitem">
            <Show when={node.checkable} fallback={<span class="app-tree-label ds-mono">{node.title}</span>}>
              <Checkbox
                checked={(version(), node.checked)}
                text={<span class="ds-mono">{node.title}</span>}
                onChange={(v) => {
                  node.checked = v;
                  redraw();
                }}
              />
            </Show>
            <Show when={node.children.length > 0}>
              <Tree nodes={node.children} />
            </Show>
          </li>
        )}
      </For>
    </ul>
  );

  return (
    <Modal
      open={props.open}
      width={560}
      title={L("RANDOM_TITLE")}
      canClose={() => false}
      footer={
        <>
          <Button
            icon={<Icon name="shuffle" />}
            text={L("RANDOM_CHECK_BUTTON")}
            onClick={() => {
              checkRandomly(props.nodes, defaultRandom);
              redraw();
            }}
          />
          <Button variant="primary" text={L("RANDOM_OK_BUTTON")} onClick={() => props.onDone()} />
        </>
      }
    >
      <Banner icon="info-circle">{L("CONVERT_MB_INFO_RANDOM_DIALOG_MSG")}</Banner>
      <div class="app-tree-box" role="tree" aria-label={L("RANDOM_TITLE")}>
        <div class="app-tree-root">
          <Icon name="file-earmark-music" /> {props.rootLabel}
        </div>
        <Tree nodes={props.nodes} />
      </div>
    </Modal>
  );
}
