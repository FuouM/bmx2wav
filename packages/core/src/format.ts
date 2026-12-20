// printf-style formatting and number conversions that behave like the original C++ helpers.

/** A small sprintf supporting %s %d %u %i %c %f %e %g %x %X %% with flags, width and precision. */
export function sprintf(format: string, ...args: unknown[]): string {
  let index = 0;
  return format.replace(/%([-+ 0#]*)(\d+|\*)?(?:\.(\d+|\*))?(?:hh|h|ll|l|z)?([sdiucfFeEgGxX%])/g, (_m, flags: string, widthRaw: string | undefined, precRaw: string | undefined, conv: string) => {
    if (conv === "%") return "%";
    const width = widthRaw === "*" ? Number(args[index++]) : widthRaw !== undefined ? Number(widthRaw) : undefined;
    const precision = precRaw === "*" ? Number(args[index++]) : precRaw !== undefined ? Number(precRaw) : undefined;
    const arg = args[index++];
    let body: string;
    let numeric = true;
    let negative = false;
    switch (conv) {
      case "s":
        numeric = false;
        body = String(arg ?? "");
        if (precision !== undefined) body = body.slice(0, precision);
        break;
      case "c":
        numeric = false;
        body = typeof arg === "number" ? String.fromCharCode(arg) : String(arg ?? "").slice(0, 1);
        break;
      case "d":
      case "i":
      case "u": {
        const n = Math.trunc(Number(arg));
        negative = n < 0;
        body = String(Math.abs(n));
        if (precision !== undefined) body = body.padStart(precision, "0");
        break;
      }
      case "x":
      case "X": {
        const n = Math.trunc(Number(arg)) >>> 0;
        body = n.toString(16);
        if (conv === "X") body = body.toUpperCase();
        break;
      }
      case "f":
      case "F": {
        const n = Number(arg);
        negative = n < 0 || Object.is(n, -0);
        body = Math.abs(n).toFixed(precision ?? 6);
        break;
      }
      case "e":
      case "E": {
        const n = Number(arg);
        negative = n < 0;
        body = cExponential(Math.abs(n), precision ?? 6);
        if (conv === "E") body = body.toUpperCase();
        break;
      }
      default: {
        const n = Number(arg);
        negative = n < 0;
        body = formatG(Math.abs(n), precision ?? 6, flags.includes("#"));
        if (conv === "G") body = body.toUpperCase();
      }
    }
    let sign = "";
    if (numeric) {
      if (negative) sign = "-";
      else if (flags.includes("+")) sign = "+";
      else if (flags.includes(" ")) sign = " ";
    }
    let text = sign + body;
    if (width !== undefined && text.length < width) {
      if (flags.includes("-")) text = text.padEnd(width, " ");
      else if (numeric && flags.includes("0")) text = sign + body.padStart(width - sign.length, "0");
      else text = text.padStart(width, " ");
    }
    return text;
  });
}

function cExponential(n: number, precision: number): string {
  if (!Number.isFinite(n)) return String(n).toLowerCase().replace("infinity", "inf");
  const [mantissa, exp] = n.toExponential(precision).split("e") as [string, string];
  const e = Number(exp);
  return `${mantissa}e${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`;
}

/** C's %g: `precision` significant digits, trailing zeros removed. */
export function formatG(n: number, precision = 6, keepZeros = false): string {
  if (!Number.isFinite(n)) return Number.isNaN(n) ? "nan" : n < 0 ? "-inf" : "inf";
  const p = precision === 0 ? 1 : precision;
  if (n === 0) return keepZeros ? (0).toFixed(p - 1) : "0";
  const abs = Math.abs(n);
  const exponent = Number(abs.toExponential(p - 1).split("e")[1]);
  let text: string;
  if (exponent < -4 || exponent >= p) {
    text = cExponential(n, p - 1);
    if (!keepZeros) text = text.replace(/\.?0+e/, "e");
  } else {
    text = n.toFixed(Math.max(0, p - 1 - exponent));
    if (!keepZeros && text.includes(".")) text = text.replace(/\.?0+$/, "");
  }
  return text;
}

/** `std::ostringstream << double`: six significant digits, as TtUtility::ToStringFrom writes numbers. */
export function numberToString(n: number): string {
  return formatG(n, 6);
}

const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";

/** strtol over the whole string: leading whitespace and a sign are allowed, nothing may follow the digits. */
export function parseInteger(text: string, base = 10): number | undefined {
  let s = text.replace(/^[ \t\n\v\f\r]+/, "");
  let sign = 1;
  if (s.startsWith("+") || s.startsWith("-")) {
    if (s.startsWith("-")) sign = -1;
    s = s.slice(1);
  }
  if (base === 16 && /^0[xX][0-9a-fA-F]/.test(s)) s = s.slice(2);
  if (s.length === 0) return undefined;
  let value = 0;
  for (const ch of s.toLowerCase()) {
    const d = DIGITS.indexOf(ch);
    if (d < 0 || d >= base) return undefined;
    value = value * base + d;
  }
  value *= sign;
  // strtol fails with ERANGE outside a 32-bit long (Windows long is 32-bit).
  if (value > 2147483647 || value < -2147483648) return undefined;
  return value;
}

/** strtod over the whole string: leading whitespace, a sign, decimals, an exponent, "inf" and "nan". */
export function parseDouble(text: string): number | undefined {
  const s = text.replace(/^[ \t\n\v\f\r]+/, "");
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) {
    const value = Number(s);
    return Number.isFinite(value) ? value : undefined;
  }
  if (/^[+-]?(inf|infinity)$/i.test(s)) return s.startsWith("-") ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(s)) return Number.NaN;
  return undefined;
}

export function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b !== 0) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

export function lcm(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return (a / gcd(a, b)) * b;
}
