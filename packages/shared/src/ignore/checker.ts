/**
 * Agent ignore checker: decides whether the agent may touch a path, from the
 * ignore files the agent honours (`.nexgileignore`, the global
 * `<config dir>/nexgileignore`, and any extra names in the `agentIgnoreFiles`
 * setting such as `.gitignore`).
 *
 * The checker is built from a plain, serializable snapshot so the Pi agent
 * subprocess can rebuild it to filter tool results. It reads no config and
 * imports nothing from the app (only `node:path` / `node:fs`); the ignore files
 * below the project root it reads itself, when it is asked about a path there.
 *
 * Path rules:
 * - Inside the project root, a path is matched relative to the project root
 *   against the global rules first and then the project files' rules (later
 *   rules win, so a project `!pattern` can re-include a globally ignored path,
 *   like git's `core.excludesFile` vs `.gitignore`).
 * - An ignore file in a folder below the project root holds for what is under
 *   that folder, and there it wins over the files above, as in git. A project
 *   folder that holds several repositories (every hosted workspace does, at
 *   `<owner>/<name>`) keeps the ignore file of each that way.
 * - Outside the project root, only the global file's UNANCHORED patterns (no
 *   `/` except a trailing one, e.g. `*.key`, `secrets/`, `.env`) apply, matched
 *   against the path's names at any depth. Project files never apply there.
 * - The app's own files are never blocked: everything under the exempt roots
 *   (the app config folder with sessions, plans, data, skills…) unless it lies
 *   inside the project root, the workspace's internal entries when the
 *   workspace folder is the project root, and the project's `.nexgile/` folder
 *   unless a pattern names `.nexgile` explicitly.
 *
 * RPO-7.2: a snapshot with `only` turns this around for one session: whatever is
 * not in its places is excluded, also where no ignore file names it (scope.ts).
 */

import { realpathSync, statSync } from '../utils/guarded-fs.ts';
import { homedir } from 'node:os';
import * as nodePath from 'node:path';
import { readIgnoreFileCached } from './files.ts';
import { matchIgnoreLayers, parseIgnoreFile, type IgnoreLayer, type IgnoreRule } from './matcher.ts';
import { scopedPlace, type AgentReadScope } from './scope.ts';

/** One ignore file's content, as captured in a snapshot. */
export interface IgnoreSourceSnapshot {
  /** Display label used in messages, e.g. `.nexgileignore` or `~/.nexgile-opencode/nexgileignore`. */
  label: string;
  /** The global (user-level) ignore file. */
  global: boolean;
  /** File content (gitignore syntax). */
  content: string;
}

/** Everything the checker needs, as plain JSON. */
export interface AgentIgnoreSnapshot {
  /** Absolute project root the patterns are relative to. */
  projectRoot: string;
  /** In precedence order: global first, then the project files in setting order. */
  sources: IgnoreSourceSnapshot[];
  /** Names of ignore files that count in the folders below the project root too. */
  below?: string[];
  /** Absolute folders/files whose content is never ignored (unless inside the project root). */
  exemptRoots: string[];
  /** Absolute paths inside the project root that are never ignored (app-internal workspace entries). */
  internalPaths: string[];
  /** Top-level names in the project root only patterns naming them can ignore (`.nexgile`). */
  protectedNames: string[];
  /** Case-insensitive matching (macOS / Windows file systems). */
  nocase: boolean;
  /** RPO-7.2: all that the session may read; absent for every other session. */
  only?: AgentReadScope;
}

export interface AgentIgnoreMatch {
  /** Path relative to the project root (or to the file system root outside it), forward slashes. */
  relativePath: string;
  /** The deciding pattern as written. */
  pattern: string;
  /** Label of the ignore file the pattern comes from. */
  source: string;
  /** RPO-7.2: excluded because the session may read other places only, not by a pattern. */
  outside?: true;
}

export interface CheckPathOptions {
  /** Folder a relative path is resolved against (defaults to the project root). */
  cwd?: string;
  /** Whether the path is a directory; when omitted the file system is asked. */
  isDir?: boolean;
}

/** The path functions the checker uses: `node:path` for this platform, or `path.win32` / `path.posix` (tests). */
export type IgnorePathApi = Pick<typeof nodePath, 'isAbsolute' | 'relative' | 'resolve' | 'sep'>;

/**
 * Drop the Windows extended-length / device prefixes (`\\\\?\\C:\\…`, `\\\\.\\C:\\…`,
 * `\\\\?\\UNC\\server\\share`), so `\\\\?\\C:\\project\\secret` is checked as
 * `C:\\project\\secret` and cannot slip past the project root comparison.
 */
function stripWin32DevicePrefix(path: string, pathApi: IgnorePathApi): string {
  if (pathApi.sep !== '\\') return path;
  const m = /^[\\/]{2}[?.][\\/](UNC[\\/])?/i.exec(path);
  if (!m) return path;
  return (m[1] ? '\\\\' : '') + path.slice(m[0].length);
}

/** Expand `~`, strip a leading `@` (Pi strips it too) and resolve against `cwd`. */
export function resolveToolPath(path: string, cwd: string, pathApi: IgnorePathApi = nodePath): string {
  const { isAbsolute, resolve } = pathApi;
  let p = stripWin32DevicePrefix(path.trim(), pathApi);
  if (p.startsWith('@')) p = p.slice(1);
  if (p === '~') p = homedir();
  else if (p.startsWith('~/') || p.startsWith('~\\')) p = resolve(homedir(), p.slice(2));
  return isAbsolute(p) ? resolve(p) : resolve(stripWin32DevicePrefix(cwd, pathApi), p);
}

function isInside(child: string, parent: string, nocase: boolean, sep: string): boolean {
  const c = nocase ? child.toLowerCase() : child;
  const p = nocase ? parent.toLowerCase() : parent;
  if (c === p) return true;
  const prefix = p.endsWith(sep) ? p : p + sep;
  return c.startsWith(prefix);
}

function toPosix(path: string, sep: string): string {
  return path.split(sep).join('/');
}

function statIsDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

const ruleCache = new Map<string, IgnoreRule[]>();
/** How many files' rules are kept parsed. */
const RULE_CACHE_MAX = 256;
/** How long a folder is known to have the ignore files it had: a search's result names the same folders thousands of times. */
const FOLDER_KNOWN_MS = 1_000;

function parseCached(source: IgnoreSourceSnapshot, nocase: boolean): IgnoreRule[] {
  const key = `${nocase ? 'i' : 's'}\u0000${source.label}\u0000${source.content}`;
  let rules = ruleCache.get(key);
  if (!rules) {
    rules = parseIgnoreFile(source.content, { source: source.label, nocase });
    if (ruleCache.size > RULE_CACHE_MAX) ruleCache.clear();
    ruleCache.set(key, rules);
  }
  return rules;
}

export interface AgentIgnoreCheckerOptions {
  /** Path functions; defaults to `node:path`. Tests pass `path.win32` to check Windows paths on any OS. */
  pathApi?: IgnorePathApi;
  /**
   * Windows: the long form of a path that has 8.3 short names (`C:\PROGRA~1\…` ->
   * `C:\Program Files\…`). Defaults to asking the file system (`realpath.native`, which
   * expands short names) for the longest part of the path that exists. Tests pass a stand-in.
   */
  longPath?: (path: string) => string;
}

/** A path segment that looks like an 8.3 short name (`PROGRA~1`, `SECRET~2.TXT`). */
const SHORT_NAME_SEGMENT = /(?:^|[\\/])[^\\/~]{1,8}~\d+(?:\.[^\\/]{0,3})?(?=[\\/]|$)/;

/** Whether `path` (Windows) has a segment that may be an 8.3 short name. */
export function hasShortNameSegment(path: string): boolean {
  return SHORT_NAME_SEGMENT.test(path);
}

/**
 * The long form of a Windows path, from the file system: the longest existing ancestor through
 * `realpath.native` (which expands 8.3 short names), plus the rest as written. Unchanged when
 * nothing of it exists or this is not Windows.
 */
export function windowsLongPath(path: string): string {
  if (process.platform !== 'win32') return path;
  const rest: string[] = [];
  let current = path;
  for (let i = 0; i < 128; i++) {
    try {
      const real = realpathSync.native(current);
      return rest.length > 0 ? nodePath.win32.join(real, ...rest.reverse()) : real;
    } catch {
      const parent = nodePath.win32.dirname(current);
      if (parent === current) return path;
      rest.push(nodePath.win32.basename(current));
      current = parent;
    }
  }
  return path;
}

export class AgentIgnoreChecker {
  readonly snapshot: AgentIgnoreSnapshot;
  readonly projectRoot: string;
  private readonly pathApi: IgnorePathApi;
  private readonly exemptRoots: readonly string[];
  private readonly internalPaths: readonly string[];
  /** Windows only: expands 8.3 short names; null elsewhere. */
  private readonly longPath: ((path: string) => string) | null;
  /** The project root as given, plus its long form when it was given with short names. */
  private readonly projectRoots: readonly string[];
  /** All rules in precedence order (global first). */
  readonly rules: readonly IgnoreRule[];
  /** Global unanchored rules: the only ones that apply outside the project root. */
  private readonly outsideRules: readonly IgnoreRule[];
  private readonly globalLabels: Set<string>;
  /** The rules of the folders below the project root that were asked about. */
  private readonly folders = new Map<string, { until: number; rules: readonly IgnoreRule[] }>();

  constructor(snapshot: AgentIgnoreSnapshot, options: AgentIgnoreCheckerOptions = {}) {
    this.snapshot = snapshot;
    this.pathApi = options.pathApi ?? nodePath;
    this.projectRoot = resolveToolPath(snapshot.projectRoot, '', this.pathApi);
    this.longPath = this.pathApi.sep === '\\' ? options.longPath ?? windowsLongPath : null;
    this.projectRoots = [this.projectRoot, ...this.longForms(this.projectRoot)];
    // Exempt folders in both forms as well: a path is also checked in its long form, and a
    // workspace under a short-named folder (TEMP is often `C:\Users\ADMINI~1\…`) must stay
    // exempt then too, or its sessions/ fall under the project's patterns.
    const withLongForms = (path: string) => {
      const resolved = resolveToolPath(path, '', this.pathApi);
      return [resolved, ...this.longForms(resolved)];
    };
    this.exemptRoots = snapshot.exemptRoots.flatMap(withLongForms);
    this.internalPaths = snapshot.internalPaths.flatMap(withLongForms);
    const rules: IgnoreRule[] = [];
    this.globalLabels = new Set();
    for (const source of snapshot.sources) {
      if (source.global) this.globalLabels.add(source.label);
      rules.push(...parseCached(source, snapshot.nocase));
    }
    this.rules = rules;
    this.outsideRules = rules.filter((rule) => !rule.anchored && rule.source !== undefined && this.globalLabels.has(rule.source));
  }

  /**
   * True when there may be something to enforce: at least one pattern, the places a session is kept to, or folders
   * below the project root that may have an ignore file of their own.
   */
  get hasRules(): boolean {
    return this.snapshot.only !== undefined || this.rules.some((rule) => !rule.negate) || (this.snapshot.below?.length ?? 0) > 0;
  }

  /**
   * The match that excludes `path` from the agent, or null when the agent may
   * use it. `path` may be absolute, `~`-relative or relative to `options.cwd`.
   */
  check(path: string, options: CheckPathOptions = {}): AgentIgnoreMatch | null {
    if (!this.hasRules || typeof path !== 'string' || !path.trim()) return null;
    const abs = resolveToolPath(path, options.cwd ?? this.projectRoot, this.pathApi);
    let dir: boolean | undefined = options.isDir;
    const isDir = () => (dir ??= statIsDir(abs));
    const { only, nocase } = this.snapshot;
    if (only && scopedPlace(only, abs, { isDir, nocase, pathApi: this.pathApi }) === 'outside') return { relativePath: path.trim(), pattern: '', source: 'the places this work may read', outside: true };
    // Windows 8.3 short names (`C:\PROJEC~1\SECRET~1\key.txt`): the path is checked as
    // written and in its long form, against the root as given and in its long form. Any match
    // excludes it, so a short name can't hide a path from a pattern.
    // A name can begin with the `@` that `resolveToolPath` takes off: no tool takes it off any more
    const withSign = path.trim().startsWith('@') ? [resolveToolPath(`./${path.trim()}`, options.cwd ?? this.projectRoot, this.pathApi)] : [];
    for (const candidate of [abs, ...withSign, ...this.longForms(abs)]) {
      for (const root of this.projectRoots) {
        const match = this.checkAbsolute(candidate, root, isDir);
        if (match) return match;
      }
    }
    return null;
  }

  /** The long form of a Windows path with short-name segments, when it differs. */
  private longForms(path: string): string[] {
    if (!this.longPath || !hasShortNameSegment(path)) return [];
    try {
      const long = resolveToolPath(this.longPath(path), '', this.pathApi);
      return long && long !== path ? [long] : [];
    } catch {
      return [];
    }
  }

  private checkAbsolute(abs: string, projectRoot: string, isDir: () => boolean): AgentIgnoreMatch | null {
    const nocase = this.snapshot.nocase;
    const { relative, sep } = this.pathApi;
    const inside = (child: string, parent: string) => isInside(child, parent, nocase, sep);

    if (inside(abs, projectRoot)) {
      // `relative` compares case-insensitively on Windows only; the prefix check above already
      // matched, so on a case-insensitive file system take the rest of the path as written.
      const rel = toPosix(nocase ? abs.slice(projectRoot.length).replace(/^[\\/]+/, '') : relative(projectRoot, abs), sep);
      if (!rel) return null; // the project root itself
      if (this.internalPaths.some((internal) => inside(abs, internal))) return null;
      return this.decide([{ base: '', rules: this.rulesFor(this.rules, rel) }, ...this.layersAbove(projectRoot, rel)], rel, isDir());
    }

    if (this.exemptRoots.some((root) => inside(abs, root))) return null;
    if (this.outsideRules.length === 0) return null;
    // Outside the project only unanchored global patterns apply, at any depth.
    const rel = toPosix(abs, sep).replace(/^[A-Za-z]:/, '').replace(/^\/+/, '');
    return this.decide([{ base: '', rules: this.outsideRules }], rel, isDir());
  }

  /** The rules of a folder that can say something about `rel` in it: of a protected folder only those that name it. */
  private rulesFor(rules: readonly IgnoreRule[], rel: string): readonly IgnoreRule[] {
    const first = rel.split('/')[0]!;
    const { nocase, protectedNames } = this.snapshot;
    const name = protectedNames.find((n) => (nocase ? n.toLowerCase() === first.toLowerCase() : n === first));
    return name ? rules.filter((rule) => rule.pattern.includes(name)) : rules;
  }

  /** The ignore files in the folders between the project root and `rel`, the outermost first. */
  private layersAbove(projectRoot: string, rel: string): IgnoreLayer[] {
    if (!this.snapshot.below?.length) return [];
    const segments = rel.split('/');
    const layers: IgnoreLayer[] = [];
    for (let i = 1; i < segments.length; i++) {
      const base = segments.slice(0, i).join('/');
      const rules = this.rulesIn(projectRoot, base);
      if (rules.length > 0) layers.push({ base, rules: this.rulesFor(rules, segments.slice(i).join('/')) });
    }
    return layers;
  }

  private rulesIn(projectRoot: string, base: string): readonly IgnoreRule[] {
    const folder = this.pathApi.resolve(projectRoot, base);
    const now = Date.now();
    const known = this.folders.get(folder);
    if (known && known.until > now) return known.rules;
    const rules = this.snapshot.below!.flatMap((name) => {
      const content = readIgnoreFileCached(this.pathApi.resolve(folder, name));
      return content === null ? [] : parseCached({ label: `${base}/${name}`, global: false, content }, this.snapshot.nocase);
    });
    if (this.folders.size > 5_000) this.folders.clear();
    this.folders.set(folder, { until: now + FOLDER_KNOWN_MS, rules });
    return rules;
  }

  isIgnored(path: string, options: CheckPathOptions = {}): boolean {
    return this.check(path, options) !== null;
  }

  private decide(layers: readonly IgnoreLayer[], rel: string, isDir: boolean): AgentIgnoreMatch | null {
    const decision = matchIgnoreLayers(layers, rel, isDir);
    if (!decision.ignored || !decision.rule) return null;
    return { relativePath: rel, pattern: decision.rule.pattern, source: decision.rule.source ?? 'ignore file' };
  }

  /**
   * The ignore files and their patterns, for telling the model what to avoid.
   * Comment and blank lines are left out; at most `maxPatterns` in total.
   * `folders`: folders below the project root whose ignore files are told too.
   */
  describe(maxPatterns = 60, folders: readonly string[] = []): Array<{ label: string; patterns: string[] }> {
    const out: Array<{ label: string; patterns: string[] }> = [];
    let count = 0;
    const files = [
      ...this.snapshot.sources.map((source) => ({ label: source.label, rules: parseCached(source, this.snapshot.nocase) })),
      ...folders.flatMap((folder) => [...Map.groupBy(this.rulesIn(this.projectRoot, folder), (rule) => rule.source!)].map(([label, rules]) => ({ label, rules }))),
    ];
    for (const source of files) {
      const patterns = source.rules.map((rule) => rule.pattern);
      if (patterns.length === 0) continue;
      const room = Math.max(0, maxPatterns - count);
      out.push({ label: source.label, patterns: patterns.slice(0, room) });
      count += Math.min(patterns.length, room);
      if (count >= maxPatterns) break;
    }
    return out;
  }
}

/** An empty checker (no rules): every path is allowed. */
export function emptyAgentIgnoreChecker(projectRoot: string): AgentIgnoreChecker {
  return new AgentIgnoreChecker({
    projectRoot,
    sources: [],
    exemptRoots: [],
    internalPaths: [],
    protectedNames: [],
    nocase: false,
  });
}

/** The block message for a tool that touched an ignored path. */
export function formatIgnoreBlockReason(match: AgentIgnoreMatch, toolName?: string): string {
  const what = toolName ? `${toolName} on \`${match.relativePath}\`` : `\`${match.relativePath}\``;
  if (match.outside) return `Blocked: ${what} is outside the places this work may read. Do not try to reach it another way; continue without it.`;
  return [
    `Blocked: ${what} is excluded by ${match.source} (pattern \`${match.pattern}\`).`,
    'Files matched by the agent ignore files must not be read, searched, listed or changed. Do not try to access them another way; continue without them or ask the user.',
  ].join('\n');
}

// ============================================================
// Result filtering (search / list tool output)
// ============================================================

/**
 * Remove lines that point at ignored paths from a search or listing output.
 *
 * `kind`:
 * - `paths`: one path per line (Glob / find results, absolute or relative to `baseDir`),
 *   a trailing `/` marks a directory.
 * - `entries`: names inside `baseDir` (ls), a trailing `/` marks a directory.
 * - `grep`: `path:line: text` / `path-line- text` lines (Pi grep), `path:line:text`
 *   or `path:count` (ripgrep), paths relative to `baseDir` or absolute.
 *
 * Lines that do not look like a path (notices, blank lines) are kept, unless
 * `strict` (RPO-7.2: a grep line whose file is not known may be another area's).
 * Returns the filtered text and how many lines were removed.
 */
export function filterIgnoredOutput(
  checker: AgentIgnoreChecker,
  text: string,
  kind: 'paths' | 'entries' | 'grep',
  baseDir: string,
  strict = false,
): { text: string; removed: number } {
  if (!checker.hasRules || !text) return { text, removed: 0 };
  let removed = 0;
  const kept: string[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('[')) {
      kept.push(line);
      continue;
    }
    let candidate: string | null = trimmed;
    if (kind === 'grep') {
      const m = /^(.+?)(?::(\d+)(?::|$)|-(\d+)-)/.exec(trimmed);
      candidate = m ? m[1]! : null;
    }
    if (candidate === null || candidate === '--') {
      if (strict && trimmed !== '--') removed++;
      else kept.push(line);
      continue;
    }
    const isDir = candidate.endsWith('/');
    const clean = isDir ? candidate.slice(0, -1) : candidate;
    if (clean && checker.isIgnored(clean, { cwd: baseDir, ...(isDir ? { isDir: true } : {}) })) {
      removed++;
      continue;
    }
    kept.push(line);
  }
  return { text: kept.join('\n'), removed };
}
