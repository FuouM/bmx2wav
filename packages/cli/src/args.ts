/** A small argument parser: positionals, --flag, --key value, --key=value, and short aliases. */
export interface Parsed {
  positionals: string[];
  options: Map<string, string[]>;
}

export function parseArgs(argv: string[], valued: Set<string>, aliases: Record<string, string> = {}): Parsed {
  const positionals: string[] = [];
  const options = new Map<string, string[]>();
  const add = (k: string, v: string) => options.set(k, [...(options.get(k) ?? []), v]);
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    if (a === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--") || (a.startsWith("-") && a.length === 2)) {
      let key = a.startsWith("--") ? a.slice(2) : (aliases[a.slice(1)] ?? a.slice(1));
      let value: string | undefined;
      const eq = key.indexOf("=");
      if (eq >= 0) {
        value = key.slice(eq + 1);
        key = key.slice(0, eq);
      }
      if (valued.has(key)) {
        if (value === undefined) {
          value = argv[i + 1];
          if (value === undefined) throw new Error(`--${key} needs a value`);
          i += 1;
        }
        add(key, value);
      } else {
        add(key, value ?? "true");
      }
      continue;
    }
    positionals.push(a);
  }
  return { positionals, options };
}

export const last = (p: Parsed, key: string): string | undefined => p.options.get(key)?.at(-1);
export const flag = (p: Parsed, key: string): boolean => p.options.has(key) && last(p, key) !== "false";
