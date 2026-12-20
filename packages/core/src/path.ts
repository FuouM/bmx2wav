// Path helpers that accept both "\" (the original's Windows paths) and "/" as separators.

const SEPARATORS = /[\\/]/;

function lastSeparator(path: string): number {
  return Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
}

/** The separator a path already uses, "/" when it has none. */
export function separatorOf(path: string): string {
  const slash = path.indexOf("/");
  const backslash = path.indexOf("\\");
  if (backslash >= 0 && (slash < 0 || backslash < slash)) return "\\";
  return "/";
}

export function dirname(path: string): string {
  const i = lastSeparator(path);
  if (i < 0) return "";
  if (i === 0) return path.slice(0, 1);
  if (i === 2 && path[1] === ":") return path.slice(0, 3);
  return path.slice(0, i);
}

export function basename(path: string): string {
  return path.slice(lastSeparator(path) + 1);
}

/** The extension without the dot, "" when there is none. */
export function extension(path: string): string {
  const base = basename(path);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot + 1);
}

export function hasExtension(path: string, ext: string): boolean {
  return extension(path).toLowerCase() === ext.replace(/^\./, "").toLowerCase();
}

export function removeExtension(path: string): string {
  const base = basename(path);
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return path;
  return path.slice(0, path.length - (base.length - dot));
}

/** Replaces the extension, or appends one when there is none. */
export function changeExtension(path: string, ext: string): string {
  return `${removeExtension(path)}.${ext.replace(/^\./, "")}`;
}

/** Joins with the separator `dir` already uses. */
export function join(dir: string, ...names: string[]): string {
  let result = dir;
  for (const name of names) {
    if (name === "") continue;
    if (result === "") {
      result = name;
      continue;
    }
    const sep = separatorOf(result);
    result = SEPARATORS.test(result[result.length - 1] ?? "") ? result + name : result + sep + name;
  }
  return result;
}

export function isAbsolute(path: string): boolean {
  return /^([A-Za-z]:[\\/]|[\\/])/.test(path);
}

/** Splits into parts on either separator, dropping empty parts and ".". ".." removes the part before it. */
export function segments(path: string): string[] {
  const out: string[] = [];
  for (const part of path.split(SEPARATORS)) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out;
}

/** A path with "/" separators and "." / ".." resolved, keeping a leading "/" or drive letter. */
export function normalize(path: string): string {
  const drive = /^[A-Za-z]:/.exec(path)?.[0] ?? "";
  const rest = path.slice(drive.length);
  const rooted = /^[\\/]/.test(rest);
  return drive + (rooted ? "/" : "") + segments(rest).join("/");
}

/** Path equality the way Windows compares them: separators and letter case ignored. */
export function samePath(a: string, b: string): boolean {
  return normalize(a).toLowerCase() === normalize(b).toLowerCase();
}

/**
 * The original's Utility::RemoveCanNotUseCharacterAsFilePathFrom: drops : * ? " < > | from the path
 * (after a drive's first two characters). The original also dropped "/" because "\" was its only
 * separator; here both are separators, so "/" inside a header value is removed where the value is
 * inserted instead (see translateTemplatePath).
 */
export function removeInvalidPathCharacters(path: string): string {
  let head = "";
  let rest = path;
  if (/^[A-Za-z]:/.test(path)) {
    head = path.slice(0, 2);
    rest = path.slice(2);
  }
  return head + rest.replace(/[:*?"<>|]/g, "");
}

/**
 * A path that does not exist yet: `path` itself, else "name(2).ext", "name(3).ext" and so on.
 * (The original's exact numbering scheme lived in its TTL library, which is not in the repository.)
 */
export async function nonExistingPath(path: string, exists: (p: string) => Promise<boolean>): Promise<string> {
  if (!(await exists(path))) return path;
  const ext = extension(path);
  const stem = ext === "" ? path : removeExtension(path);
  for (let i = 2; ; i += 1) {
    const candidate = ext === "" ? `${stem}(${i})` : `${stem}(${i}).${ext}`;
    if (!(await exists(candidate))) return candidate;
  }
}
