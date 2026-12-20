// The output file template language: %name%, %name%("arg") and %name%{ ... }% with nesting.
// A faithful port of core/output_file_template.cpp: anything that is not a well-formed function
// stays as literal text, and unknown functions are written back as they were.
import type { BmsData } from "../base/bms-data.ts";
import * as Path from "../path.ts";

interface Element {
  text: string;
  make(maker: TemplateMaker): string;
}

class TextElement implements Element {
  text = "";
  make(): string {
    return this.text;
  }
}

class CloserElement implements Element {
  text = "";
  make(): string {
    return "";
  }
}

export class TemplateFunction implements Element {
  text = "";
  readonly isRoot: boolean;
  name = "";
  argumentInteger: number | undefined;
  argumentString: string | undefined;
  blockString = "";
  readonly block: Element[] = [];

  constructor(isRoot: boolean) {
    this.isRoot = isRoot;
  }

  get blockExists(): boolean {
    return this.block.length > 0 && this.block[this.block.length - 1] instanceof CloserElement;
  }

  /** The function as written, with its block evaluated: what an unknown function turns into. */
  get original(): string {
    return this.text + this.blockString + (this.blockExists ? "}%" : "");
  }

  make(maker: TemplateMaker): string {
    this.blockString = this.block.map((e) => e.make(maker)).join("");
    const f = this.isRoot ? undefined : maker.functions.get(this.name);
    if (f !== undefined) return f(this);
    return this.original;
  }
}

class Illegal {}

const isIdChar = (c: string | undefined) => c !== undefined && /^[A-Za-z0-9_]$/.test(c);
const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";

class TemplateParser {
  private s = "";
  private i = 0;
  private target: Element = new TextElement();

  parse(text: string): TemplateFunction {
    this.s = text;
    this.i = 0;
    const root = new TemplateFunction(true);
    root.block.push(new TextElement());
    this.target = root.block[0]!;
    this.parseBlock(root);
    return root;
  }

  private ch(): string | undefined {
    return this.s[this.i];
  }

  private next(): void {
    this.target.text += this.s[this.i] ?? "";
    this.i += 1;
  }

  private skipSpace(): void {
    while (this.ch() === " ") this.next();
  }

  private parseBlock(fn: TemplateFunction): void {
    for (;;) {
      if (fn.isRoot) {
        if (this.ch() === undefined) return;
      } else {
        if (this.ch() === undefined) throw new Illegal();
        if (this.ch() === "}" && this.s[this.i + 1] === "%") {
          const closer = new CloserElement();
          fn.block.push(closer);
          this.target = closer;
          this.next();
          this.next();
          return;
        }
      }
      if (this.ch() === "%") {
        const child = new TemplateFunction(false);
        const backup = this.i;
        try {
          this.target = child;
          this.parseFunction(child);
          fn.block.push(child);
          const text = new TextElement();
          fn.block.push(text);
          this.target = text;
          continue;
        } catch (e) {
          if (!(e instanceof Illegal)) throw e;
          this.i = backup;
          this.target = fn.block[fn.block.length - 1]!;
        }
      }
      fn.block[fn.block.length - 1]!.text += this.ch();
      this.i += 1;
    }
  }

  private parseFunction(child: TemplateFunction): void {
    if (this.ch() !== "%") throw new Illegal();
    this.next();
    if (!isIdChar(this.ch())) throw new Illegal();
    for (;;) {
      if (isIdChar(this.ch())) {
        child.name += this.ch();
        this.next();
        continue;
      }
      if (this.ch() === "%") {
        this.next();
        break;
      }
      throw new Illegal();
    }
    let backup = this.i;
    let textBackup = this.target.text;
    this.skipSpace();
    if (this.ch() === "(") {
      this.parseArgument(child);
      backup = this.i;
      textBackup = this.target.text;
    }
    this.skipSpace();
    if (this.ch() === "{") {
      this.next();
      const text = new TextElement();
      child.block.push(text);
      this.target = text;
      this.parseBlock(child);
    } else {
      this.i = backup;
      this.target.text = textBackup;
    }
  }

  private parseArgument(child: TemplateFunction): void {
    this.next();
    this.skipSpace();
    if (isDigit(this.ch())) {
      let digits = "";
      while (isDigit(this.ch())) {
        digits += this.ch();
        this.next();
      }
      const n = Number(digits);
      if (!Number.isSafeInteger(n) || n > 2147483647) throw new Illegal();
      child.argumentInteger = n;
    } else if (this.ch() === '"') {
      this.next();
      let value = "";
      for (;;) {
        const c = this.ch();
        if (c === undefined) throw new Illegal();
        if (c === '"') {
          child.argumentString = value;
          this.next();
          break;
        }
        if (c === "\\") {
          this.next();
          const e = this.ch();
          if (e === undefined) throw new Illegal();
          value += e === "n" ? "\n" : e === "t" ? "\t" : e === "r" ? "\r" : e;
        } else {
          value += c;
        }
        this.next();
      }
    } else if (this.ch() !== ")") {
      throw new Illegal();
    }
    this.skipSpace();
    if (this.ch() !== ")") throw new Illegal();
    this.next();
  }
}

export class TemplateMaker {
  readonly functions = new Map<string, (f: TemplateFunction) => string>();

  make(template: string): string {
    return new TemplateParser().parse(template).make(this);
  }
}

export interface TranslateOptions {
  template: string;
  inputPath: string;
  outputAsOgg: boolean;
  bmsData?: BmsData | undefined;
  /** What %bmx2wav_directory% becomes (the folder of the program). */
  applicationDirectory?: string;
  /** Drop "/" and "\" from %header% values, so a title like "A/B" does not make folders. */
  sanitizeHeaderSeparators?: boolean;
}

/** Translates the output file template, the original's Core::TranslateTemplatePath. */
export function translateTemplatePath(o: TranslateOptions): string {
  const maker = new TemplateMaker();
  const ext = o.outputAsOgg ? "ogg" : "wav";
  maker.functions.set("input_bms_path", () => o.inputPath);
  maker.functions.set("input", () => o.inputPath);
  maker.functions.set("auto_extension", () => ext);
  maker.functions.set("bmx2wav_directory", () => o.applicationDirectory ?? "");
  maker.functions.set("header", (f) => {
    if (f.argumentString === undefined) return f.original;
    const key = f.argumentString.toUpperCase();
    if (o.bmsData === undefined) return `VALUE_${key}`;
    const value = o.bmsData.headers.get(key) ?? "";
    return o.sanitizeHeaderSeparators ? value.replace(/[\\/]/g, "") : value;
  });
  maker.functions.set("basename", (f) => Path.basename(f.blockString));
  maker.functions.set("dirname", (f) => Path.dirname(f.blockString));
  maker.functions.set("remove_extension", (f) => Path.removeExtension(f.blockString));
  maker.functions.set("change_auto_extension", (f) => Path.changeExtension(f.blockString, ext));
  return maker.make(o.template);
}

/** The functions the template help list shows, with their string keys for the description. */
export const TEMPLATE_FUNCTIONS = [
  ["%input_bms_path%", "TEMPLATE_PATH_TEXT_INPUT_BMS_PATH"],
  ["%input%", "TEMPLATE_PATH_TEXT_OMITTED"],
  ["%auto_extension%", "TEMPLATE_PATH_TEXT_AUTO_EXTENSION"],
  ["%bmx2wav_directory%", "TEMPLATE_PATH_TEXT_BMX2WAV_DIRECTORY"],
  ['%header%("XXXXX")', "TEMPLATE_PATH_TEXT_HEADER_XXXXX"],
  ["%basename%{...}%", "TEMPLATE_PATH_TEXT_BASENAME"],
  ["%dirname%{...}%", "TEMPLATE_PATH_TEXT_DIRNAME"],
  ["%remove_extension%{...}%", "TEMPLATE_PATH_TEXT_REMOVE_EXTENSION"],
  ["%change_auto_extension%{...}%", "TEMPLATE_PATH_TEXT_CHANGE_AUTO_EXTENSION"],
] as const;
