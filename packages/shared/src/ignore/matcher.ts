/**
 * Gitignore-syntax matcher (dependency-free, no filesystem access).
 *
 * Implements the rules of `gitignore(5)`:
 * - Blank lines and lines starting with `#` are skipped; `\#` starts a literal `#`.
 * - Trailing spaces are removed unless escaped with a backslash (`\ `).
 * - `!` negates a pattern (re-includes what an earlier pattern excluded); `\!`
 *   starts a literal `!`. The LAST matching pattern decides ("last match wins").
 * - A trailing `/` makes the pattern match directories only.
 * - A `/` at the start or in the middle anchors the pattern to the folder of
 *   the ignore file; otherwise it matches a name at any depth.
 * - `*` and `?` never match `/`; `[...]` is a character class (`!`/`^` negate it).
 * - `**`: a leading `**​/` matches in every folder, a trailing `/**` matches
 *   everything inside, `/**​/` matches zero or more folders; any other `**` is a
 *   plain `*`.
 * - A path is ignored when any of its parent folders is ignored: a file cannot
 *   be re-included when a parent folder of it is excluded (like git).
 *
 * Paths are relative to the folder the patterns are written against, with
 * forward slashes and no leading `/`.
 */

export interface IgnoreRule {
  /** The pattern as written (trailing spaces removed). */
  pattern: string;
  /** `!pattern`: re-includes a path. */
  negate: boolean;
  /** Trailing `/`: matches directories only. */
  dirOnly: boolean;
  /** Pattern contains a `/` (other than a trailing one): relative to the ignore file's folder. */
  anchored: boolean;
  /** Compiled matcher against a relative path. */
  regex: RegExp;
  /** Where the rule comes from (e.g. `.nexgileignore`), for messages. */
  source?: string;
  /** 1-based line number in the source. */
  line?: number;
}

export interface ParseIgnoreOptions {
  /** Label stored on each rule (e.g. the ignore file's display name). */
  source?: string;
  /** Case-insensitive matching (like `core.ignorecase` on macOS / Windows). */
  nocase?: boolean;
}

export interface IgnoreDecision {
  ignored: boolean;
  /** The rule that decided (the excluding rule for an ignored path). */
  rule?: IgnoreRule;
}

const POSIX_CLASSES: Record<string, string> = {
  alnum: 'a-zA-Z0-9',
  alpha: 'a-zA-Z',
  blank: ' \\t',
  cntrl: '\\x00-\\x1f\\x7f',
  digit: '0-9',
  graph: '\\x21-\\x7e',
  lower: 'a-z',
  print: '\\x20-\\x7e',
  punct: '!-\\/:-@\\[-`{-~',
  space: ' \\t\\n\\r\\f\\v',
  upper: 'A-Z',
  xdigit: '0-9A-Fa-f',
};

function escapeRegexChar(ch: string): string {
  return /[.*+?^${}()|[\]\\/-]/.test(ch) ? `\\${ch}` : ch;
}

/** Parse a `[...]` class starting at `start` (the `[`). Returns null when unterminated. */
function translateClass(pattern: string, start: number): { source: string; end: number } | null {
  let i = start + 1;
  let negate = false;
  if (pattern[i] === '!' || pattern[i] === '^') {
    negate = true;
    i++;
  }
  let body = '';
  let first = true;
  while (i < pattern.length) {
    const c = pattern[i]!;
    if (c === ']' && !first) {
      // `/` never matches inside a class (FNM_PATHNAME)
      return { source: negate ? `[^/${body}]` : `[${body}]`, end: i + 1 };
    }
    first = false;
    if (c === '[' && pattern[i + 1] === ':') {
      const close = pattern.indexOf(':]', i + 2);
      if (close !== -1) {
        const name = pattern.slice(i + 2, close);
        const cls = POSIX_CLASSES[name];
        if (cls) {
          body += cls;
          i = close + 2;
          continue;
        }
      }
    }
    if (c === '\\' && i + 1 < pattern.length) {
      body += escapeRegexChar(pattern[i + 1]!);
      i += 2;
      continue;
    }
    if (c === '-' && body.length > 0 && pattern[i + 1] !== ']' && i + 1 < pattern.length) {
      body += '-';
      i++;
      continue;
    }
    body += escapeRegexChar(c);
    i++;
  }
  return null;
}

/** Translate a gitignore pattern body (no `!`, no trailing `/`, no leading `/`) to a regex source. */
function translatePattern(pattern: string): string {
  let out = '';
  let i = 0;
  const n = pattern.length;
  while (i < n) {
    const c = pattern[i]!;
    if (c === '*') {
      let j = i;
      while (pattern[j] === '*') j++;
      const run = j - i;
      const atStart = i === 0 || pattern[i - 1] === '/';
      const atEnd = j === n || pattern[j] === '/';
      if (run >= 2 && atStart && atEnd) {
        if (j === n) {
          // `**` alone or trailing `/**`: everything (inside)
          out += '.*';
          i = j;
        } else {
          // `**/` (leading or middle): zero or more folders
          out += '(?:.*/)?';
          i = j + 1;
        }
        continue;
      }
      out += '[^/]*';
      i = j;
      continue;
    }
    if (c === '?') {
      out += '[^/]';
      i++;
      continue;
    }
    if (c === '[') {
      const cls = translateClass(pattern, i);
      if (cls) {
        out += cls.source;
        i = cls.end;
        continue;
      }
      out += '\\[';
      i++;
      continue;
    }
    if (c === '\\') {
      if (i + 1 < n) {
        out += escapeRegexChar(pattern[i + 1]!);
        i += 2;
      } else {
        // A trailing lone backslash is invalid: it matches nothing in git; treat it literally.
        out += '\\\\';
        i++;
      }
      continue;
    }
    out += escapeRegexChar(c);
    i++;
  }
  return out;
}

/** Remove trailing spaces that are not escaped with a backslash. */
function trimTrailingSpaces(line: string): string {
  let end = line.length;
  while (end > 0 && line[end - 1] === ' ') {
    // Count backslashes before this space: an odd count escapes it
    let k = end - 2;
    let slashes = 0;
    while (k >= 0 && line[k] === '\\') {
      slashes++;
      k--;
    }
    if (slashes % 2 === 1) break;
    end--;
  }
  return line.slice(0, end);
}

/**
 * Parse one line of an ignore file. Returns null for blank lines, comments and
 * patterns that cannot match anything.
 */
export function parseIgnoreLine(rawLine: string, options: ParseIgnoreOptions & { line?: number } = {}): IgnoreRule | null {
  let line = rawLine.replace(/\r$/, '');
  line = trimTrailingSpaces(line);
  if (!line || line.startsWith('#')) return null;
  const pattern = line;

  let negate = false;
  if (line.startsWith('!')) {
    negate = true;
    line = line.slice(1);
  }

  let dirOnly = false;
  if (line.endsWith('/') && !line.endsWith('\\/')) {
    dirOnly = true;
    line = line.replace(/\/+$/, '');
  }
  if (!line) return null;

  let anchored = false;
  if (line.startsWith('/')) {
    anchored = true;
    line = line.replace(/^\/+/, '');
    if (!line) return null;
  }
  if (line.includes('/')) anchored = true;

  const body = translatePattern(line);
  const source = anchored ? `^${body}$` : `^(?:.*/)?${body}$`;
  let regex: RegExp;
  try {
    regex = new RegExp(source, options.nocase ? 'i' : '');
  } catch {
    return null;
  }
  return {
    pattern,
    negate,
    dirOnly,
    anchored,
    regex,
    ...(options.source !== undefined ? { source: options.source } : {}),
    ...(options.line !== undefined ? { line: options.line } : {}),
  };
}

/** Parse the content of an ignore file (gitignore syntax) into rules, in file order. */
export function parseIgnoreFile(content: string, options: ParseIgnoreOptions = {}): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  // A UTF-8 BOM would otherwise become part of the first pattern
  const lines = content.replace(/^﻿/, '').split('\n');
  lines.forEach((raw, index) => {
    const rule = parseIgnoreLine(raw, { ...options, line: index + 1 });
    if (rule) rules.push(rule);
  });
  return rules;
}

/** Normalize a relative path for matching: forward slashes, no leading `./` or `/`, no trailing `/`. */
export function normalizeRelativePath(path: string): string {
  let p = path.replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  p = p.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\/{2,}/g, '/');
  return p;
}

/** The last rule matching `path` itself (no parent-folder rule), or undefined. */
function lastMatch(rules: readonly IgnoreRule[], path: string, isDir: boolean): IgnoreRule | undefined {
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i]!;
    if (rule.dirOnly && !isDir) continue;
    if (rule.regex.test(path)) return rule;
  }
  return undefined;
}

/**
 * Decide whether a relative path is ignored by `rules` (in precedence order:
 * later rules override earlier ones). A path is ignored when one of its parent
 * folders is ignored, or when the last rule matching it is not a negation.
 */
export function matchIgnoreRules(rules: readonly IgnoreRule[], relativePath: string, isDir = false): IgnoreDecision {
  const path = normalizeRelativePath(relativePath);
  if (!path || rules.length === 0) return { ignored: false };
  const segments = path.split('/');
  for (let i = 1; i < segments.length; i++) {
    const parent = segments.slice(0, i).join('/');
    const rule = lastMatch(rules, parent, true);
    if (rule && !rule.negate) return { ignored: true, rule };
  }
  const rule = lastMatch(rules, path, isDir);
  if (rule && !rule.negate) return { ignored: true, rule };
  return rule ? { ignored: false, rule } : { ignored: false };
}

/** The rules of the ignore files in one folder: they say something about what is under it only. */
export interface IgnoreLayer {
  /** The folder, relative to the root and with forward slashes; '' for the root itself. */
  base: string;
  /** In precedence order. */
  rules: readonly IgnoreRule[];
}

/**
 * Like `matchIgnoreRules`, over the ignore files of several folders (`layers`, the root's first): as in git, the file of
 * the deepest folder that says something decides, and a path in an ignored folder stays ignored.
 */
export function matchIgnoreLayers(layers: readonly IgnoreLayer[], relativePath: string, isDir = false): IgnoreDecision {
  const path = normalizeRelativePath(relativePath);
  const segments = path ? path.split('/') : [];
  let last: IgnoreRule | undefined;
  for (let i = 1; i <= segments.length; i++) {
    const place = segments.slice(0, i).join('/');
    last = undefined;
    for (let n = layers.length - 1; n >= 0 && !last; n--) {
      const { base, rules } = layers[n]!;
      const own = base === '' ? place : place.startsWith(`${base}/`) ? place.slice(base.length + 1) : '';
      if (own) last = lastMatch(rules, own, i < segments.length || isDir);
    }
    if (last && !last.negate) return { ignored: true, rule: last };
  }
  return last ? { ignored: false, rule: last } : { ignored: false };
}

/** A reusable matcher over the rules of one or more ignore files. */
export class IgnoreMatcher {
  readonly rules: readonly IgnoreRule[];

  constructor(rules: readonly IgnoreRule[] = []) {
    this.rules = rules;
  }

  /** Build from ignore file content. */
  static fromContent(content: string, options: ParseIgnoreOptions = {}): IgnoreMatcher {
    return new IgnoreMatcher(parseIgnoreFile(content, options));
  }

  /** Add rules with higher precedence (as if appended to the file). */
  add(rules: readonly IgnoreRule[] | string, options: ParseIgnoreOptions = {}): IgnoreMatcher {
    const extra = typeof rules === 'string' ? parseIgnoreFile(rules, options) : rules;
    return new IgnoreMatcher([...this.rules, ...extra]);
  }

  test(relativePath: string, isDir = false): IgnoreDecision {
    return matchIgnoreRules(this.rules, relativePath, isDir);
  }

  ignores(relativePath: string, isDir = false): boolean {
    return this.test(relativePath, isDir).ignored;
  }
}
