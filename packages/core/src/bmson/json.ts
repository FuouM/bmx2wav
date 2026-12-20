// A JSON reader that keeps the line of every value, for the original's line-numbered BMSON errors.

export type JsonNode =
  | { type: "HashTable"; line: number; value: Map<string, JsonNode> }
  | { type: "Array"; line: number; value: JsonNode[] }
  | { type: "String"; line: number; value: string }
  | { type: "Number"; line: number; value: number }
  | { type: "Boolean"; line: number; value: boolean }
  | { type: "Null"; line: number; value: null };

export type JsonType = JsonNode["type"];

export class JsonSyntaxError extends Error {
  readonly kind: "UnexpectedToken" | "NumberFormat" | "UnicodeFormat";
  readonly line: number;
  readonly token: string;
  constructor(kind: JsonSyntaxError["kind"], line: number, token = "") {
    super(`${kind} at line ${line}${token ? ` near '${token}'` : ""}`);
    this.kind = kind;
    this.line = line;
    this.token = token;
  }
}

export function parseJson(text: string): JsonNode {
  let i = 0;
  let line = 1;
  const peek = () => text[i];
  const skip = () => {
    for (;;) {
      const c = text[i];
      if (c === "\n") line += 1;
      if (c === " " || c === "\t" || c === "\r" || c === "\n") i += 1;
      else break;
    }
  };
  const unexpected = (): never => {
    throw new JsonSyntaxError("UnexpectedToken", line, text[i] ?? "\0");
  };
  const value = (): JsonNode => {
    skip();
    const c = peek();
    const start = line;
    if (c === "{") {
      i += 1;
      const map = new Map<string, JsonNode>();
      skip();
      if (peek() === "}") {
        i += 1;
        return { type: "HashTable", line: start, value: map };
      }
      for (;;) {
        skip();
        if (peek() !== '"') unexpected();
        const key = string();
        skip();
        if (peek() !== ":") unexpected();
        i += 1;
        map.set(key, value());
        skip();
        if (peek() === ",") {
          i += 1;
          continue;
        }
        if (peek() === "}") {
          i += 1;
          return { type: "HashTable", line: start, value: map };
        }
        unexpected();
      }
    }
    if (c === "[") {
      i += 1;
      const arr: JsonNode[] = [];
      skip();
      if (peek() === "]") {
        i += 1;
        return { type: "Array", line: start, value: arr };
      }
      for (;;) {
        arr.push(value());
        skip();
        if (peek() === ",") {
          i += 1;
          continue;
        }
        if (peek() === "]") {
          i += 1;
          return { type: "Array", line: start, value: arr };
        }
        unexpected();
      }
    }
    if (c === '"') return { type: "String", line: start, value: string() };
    if (c === "-" || (c !== undefined && c >= "0" && c <= "9")) {
      const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 400));
      if (m === null) throw new JsonSyntaxError("NumberFormat", line);
      i += m[0].length;
      return { type: "Number", line: start, value: Number(m[0]) };
    }
    for (const [word, node] of [
      ["true", { type: "Boolean", line: start, value: true }],
      ["false", { type: "Boolean", line: start, value: false }],
      ["null", { type: "Null", line: start, value: null }],
    ] as const) {
      if (text.startsWith(word, i)) {
        i += word.length;
        return node;
      }
    }
    return unexpected();
  };
  const string = (): string => {
    i += 1;
    let out = "";
    for (;;) {
      const c = text[i];
      if (c === undefined) unexpected();
      if (c === '"') {
        i += 1;
        return out;
      }
      if (c === "\n") line += 1;
      if (c === "\\") {
        const e = text[i + 1];
        i += 2;
        switch (e) {
          case '"':
          case "\\":
          case "/":
            out += e;
            break;
          case "b":
            out += "\b";
            break;
          case "f":
            out += "\f";
            break;
          case "n":
            out += "\n";
            break;
          case "r":
            out += "\r";
            break;
          case "t":
            out += "\t";
            break;
          case "u": {
            const hex = text.slice(i, i + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new JsonSyntaxError("UnicodeFormat", line);
            out += String.fromCharCode(parseInt(hex, 16));
            i += 4;
            break;
          }
          default:
            i -= 1;
            unexpected();
        }
        continue;
      }
      out += c;
      i += 1;
    }
  };
  const root = value();
  skip();
  if (i < text.length) unexpected();
  return root;
}
