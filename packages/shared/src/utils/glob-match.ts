/**
 * Small, dependency-free glob matching shared by steering (`fileMatch`), hooks
 * (file triggers), ignore files and spec tooling.
 *
 * Supported syntax (gitignore / VS Code style):
 * - `*`   any run of characters except `/`
 * - `**`  any run of characters including `/` (whole path segments when used as `**​/` or `/**`)
 * - `?`   one character except `/`
 * - `[abc]`, `[a-z]`, `[!abc]` character classes
 * - `{a,b,c}` alternation (may nest)
 *
 * Paths are compared with forward slashes; callers pass paths relative to the
 * root the pattern is written against. A pattern without a `/` matches the
 * basename at any depth (like `.gitignore` and Kiro's `fileMatchPattern`).
 */

const regexCache = new Map<string, RegExp>();

/** Normalize a path for matching: forward slashes, no leading `./`. */
export function normalizeGlobPath(path: string): string {
  let p = path.replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  return p;
}

function escapeRegex(ch: string): string {
  return /[.+^$()|\\{}[\]*?]/.test(ch) ? `\\${ch}` : ch;
}

/** Translate one glob pattern into a regex source (no anchors). */
function translate(pattern: string): string {
  let out = '';
  let i = 0;
  const n = pattern.length;
  while (i < n) {
    const c = pattern[i]!;
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        // `**`
        const prevIsSep = i === 0 || pattern[i - 1] === '/';
        const next = pattern[i + 2];
        if (prevIsSep && next === '/') {
          // `**/` matches zero or more whole segments
          out += '(?:[^/]*(?:/|$))*';
          i += 3;
          continue;
        }
        if (prevIsSep && next === undefined) {
          // trailing `/**` (or a bare `**`): everything below
          out += '.*';
          i += 2;
          continue;
        }
        out += '.*';
        i += 2;
        continue;
      }
      out += '[^/]*';
      i += 1;
      continue;
    }
    if (c === '?') {
      out += '[^/]';
      i += 1;
      continue;
    }
    if (c === '[') {
      const close = pattern.indexOf(']', i + 2);
      if (close === -1) {
        out += '\\[';
        i += 1;
        continue;
      }
      let body = pattern.slice(i + 1, close);
      if (body.startsWith('!') || body.startsWith('^')) body = `^${body.slice(1)}`;
      out += `[${body.replace(/\\/g, '\\\\')}]`;
      i = close + 1;
      continue;
    }
    if (c === '{') {
      // Find the matching close brace (supports nesting)
      let depth = 0;
      let j = i;
      for (; j < n; j++) {
        if (pattern[j] === '{') depth++;
        else if (pattern[j] === '}') {
          depth--;
          if (depth === 0) break;
        }
      }
      if (j >= n) {
        out += '\\{';
        i += 1;
        continue;
      }
      const inner = pattern.slice(i + 1, j);
      // Split on top-level commas
      const parts: string[] = [];
      let d = 0;
      let start = 0;
      for (let k = 0; k < inner.length; k++) {
        if (inner[k] === '{') d++;
        else if (inner[k] === '}') d--;
        else if (inner[k] === ',' && d === 0) {
          parts.push(inner.slice(start, k));
          start = k + 1;
        }
      }
      parts.push(inner.slice(start));
      out += `(?:${parts.map(translate).join('|')})`;
      i = j + 1;
      continue;
    }
    if (c === '\\' && i + 1 < n) {
      out += escapeRegex(pattern[i + 1]!);
      i += 2;
      continue;
    }
    out += escapeRegex(c);
    i += 1;
  }
  return out;
}

/**
 * Compile a glob into an anchored RegExp. A pattern with no `/` (other than a
 * trailing one) is matched against any path segment suffix, i.e. `*.ts`
 * matches `src/a.ts`. A leading `/` anchors the pattern at the root.
 */
export function globToRegExp(pattern: string, options: { nocase?: boolean } = {}): RegExp {
  const key = `${options.nocase ? 'i' : ''}:${pattern}`;
  const cached = regexCache.get(key);
  if (cached) return cached;

  let p = normalizeGlobPath(pattern.trim());
  let anchored = false;
  if (p.startsWith('/')) {
    anchored = true;
    p = p.slice(1);
  }
  if (p.endsWith('/')) p = p.slice(0, -1);
  const hasSlash = p.includes('/');
  const body = translate(p);
  const source = anchored || hasSlash ? `^${body}$` : `^(?:.*/)?${body}$`;
  const re = new RegExp(source, options.nocase ? 'i' : '');
  regexCache.set(key, re);
  return re;
}

/** True when `path` (relative, any separator) matches `pattern`. */
export function matchesGlob(path: string, pattern: string, options: { nocase?: boolean } = {}): boolean {
  if (!pattern.trim()) return false;
  return globToRegExp(pattern, options).test(normalizeGlobPath(path));
}

/** True when `path` matches any of `patterns`. */
export function matchesAnyGlob(path: string, patterns: readonly string[], options: { nocase?: boolean } = {}): boolean {
  return patterns.some((pattern) => matchesGlob(path, pattern, options));
}
