// The random statement dialog's tree, independent of any UI: which #IF blocks apply.
import { Block, EndRandom, GenerateRandom, IfBlock, RandomStatement, SetRandom, type RootBlock, type Statement } from "./parser.ts";

export interface RandomTreeNode {
  /** "12 : #IF 2  ~  20 : #ENDIF", as the original's tree showed it. */
  title: string;
  statement: Statement;
  /** Only #IF blocks can be ticked. */
  checkable: boolean;
  checked: boolean;
  children: RandomTreeNode[];
}

/** Builds the tree under the root (the BMS file itself), nothing ticked. */
export function buildRandomTree(root: RootBlock): RandomTreeNode[] {
  const walk = (block: Block): RandomTreeNode[] => {
    const out: RandomTreeNode[] = [];
    for (const s of block.statements) {
      const n = s.rawLine.number;
      if (s instanceof IfBlock) {
        out.push({ title: `${n} : #IF ${s.prerequisite}  ~  ${s.endLine?.number ?? n} : #ENDIF`, statement: s, checkable: true, checked: false, children: walk(s) });
      } else if (s instanceof GenerateRandom) {
        out.push({ title: `${n} : #RANDOM ${s.max}`, statement: s, checkable: false, checked: false, children: [] });
      } else if (s instanceof SetRandom) {
        out.push({ title: `${n} : #SETRANDOM ${s.value}`, statement: s, checkable: false, checked: false, children: [] });
      } else if (s instanceof EndRandom) {
        out.push({ title: `${n} : #ENDRANDOM`, statement: s, checkable: false, checked: false, children: [] });
      }
    }
    return out;
  };
  return walk(root);
}

/** Whether a statement list has any #IF block at the top level (when the dialog is shown). */
export function hasRandomBlocks(root: RootBlock): boolean {
  return root.statements.some((s) => s instanceof IfBlock);
}

/** "Check randomly according to the statement": rolls every #RANDOM and ticks the blocks that apply. */
export function checkRandomly(nodes: RandomTreeNode[], random: (max: number) => number): void {
  const stack = [0];
  const walk = (list: RandomTreeNode[], parentChecked: boolean) => {
    for (const node of list) {
      const s = node.statement;
      if (s instanceof IfBlock) {
        node.checked = parentChecked && stack[stack.length - 1] === s.prerequisite;
        walk(node.children, node.checked);
      } else if (s instanceof RandomStatement) {
        stack.push(s.generate(random));
        node.checked = parentChecked;
      } else if (s instanceof EndRandom) {
        if (stack.length > 1) stack.pop();
        node.checked = parentChecked;
      }
    }
  };
  walk(nodes, true);
}

/** Applies the ticks: ticked #IF blocks are forced on, the rest forced off (the dialog's OK). */
export function applyRandomTree(nodes: RandomTreeNode[]): void {
  for (const node of nodes) {
    if (node.statement instanceof IfBlock) {
      node.statement.evaluation = node.checked ? "MustApply" : "MustIgnore";
      applyRandomTree(node.children);
    }
  }
}
