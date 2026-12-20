import { WORD_MAX_COUNT } from "../constants.ts";
import { canConstructAsWord, type Word } from "./word.ts";

/** #WAVxx, #BMPxx, #BPMxx or #STOPxx definitions, indexed by word. */
export class RegisterArray {
  readonly name: string;
  readonly array: (string | undefined)[] = new Array<string | undefined>(WORD_MAX_COUNT).fill(undefined);

  constructor(name: string) {
    this.name = name;
  }

  register(position: Word, value: string): void {
    this.array[position] = value;
  }

  at(position: Word): string {
    const v = this.array[position];
    if (v === undefined) throw new RangeError(`${this.name}${position} is not defined`);
    return v;
  }

  get(position: Word): string | undefined {
    return this.array[position];
  }

  /** Whether a header key is this array's "NAMExx". */
  canApply(key: string): boolean {
    if (key.length !== this.name.length + 2) return false;
    if (key.slice(0, this.name.length).toUpperCase() !== this.name.toUpperCase()) return false;
    return canConstructAsWord(key, this.name.length);
  }

  existCount(): number {
    let n = 0;
    for (const v of this.array) if (v !== undefined) n += 1;
    return n;
  }

  exists(position: Word): boolean {
    return this.array[position] !== undefined;
  }
}
