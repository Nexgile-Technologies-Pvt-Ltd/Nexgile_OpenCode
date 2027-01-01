/**
 * `#[[file:path]]` and `#[[folder:path]]` references inside steering files
 * (E6-3, KR-101).
 *
 * A steering file can point at live project files instead of copying them:
 *
 *     Our API follows #[[file:api/openapi.yaml]].
 *     Components live in #[[folder:src/components]].
 *
 * When the steering file is added to the agent's context, each reference is
 * replaced by the referenced content: a file's text, or a folder's file list
 * followed by the text of its files (within limits). Paths are relative to the
 * project root; absolute paths and `~/` also work. A steering file of the
 * workspace comes with the repository, so what it names has to be inside the
 * project, or inside the checkout the project is a folder of: a place elsewhere
 * on the machine (`#[[file:~/.ssh/id_rsa]]`, a link that leads out) is named but
 * not read. The person's own and the team's steering files may name any place
 * (`anywhere`). A line anchor
 * (`#[[file:src/orders.ts#L10-L20]]`) points at lines of the file; its whole text
 * is added. References are expanded one level deep (a referenced file's own
 * references stay as written).
 *
 * RPO-1: a code link of a document can name another repository
 * (`#[[file:acme/api//src/orders.ts#L10-L20]]`, `@nexgile/spec-model/code-reference`).
 * Its files are not in this checkout, so it is shown as text with the
 * repository's name, not as a missing file. When the checkouts stand below the
 * project root by their full names (`<root>/acme/api/src/orders.ts`), or the
 * project root is a checkout of that repository (one of its Git remotes), the
 * file is there and is read like any other.
 */

import { existsSync, readFileSync, readdirSync, statSync } from '../utils/guarded-fs.ts';
import { homedir } from 'os';
import { isAbsolute, join, relative, resolve } from 'path';
import { CODE_REFERENCE_PATTERN, codeReferenceTarget } from '@nexgile/spec-model/code-reference';
import { placeOutsideProject } from '../config/project-boundary.ts';
import { isClosedInCloud } from '../agent/core/cloud-path-guard.ts';
import { readInside } from '../utils/read-inside.ts';
import type { SteeringFileReference } from './types.ts';

/** Matches `#[[file:path]]` and `#[[folder:path]]`: the form the platform's documents are read with too. */
export const STEERING_REFERENCE_PATTERN = CODE_REFERENCE_PATTERN;

export interface SteeringReferenceLimits {
  /** Bytes kept from one file. */
  maxFileBytes: number;
  /** Bytes all references in one steering file may add together. */
  maxTotalBytes: number;
  /** Files listed for one folder. */
  maxFolderEntries: number;
  /** Files whose text is included for one folder. */
  maxFolderFiles: number;
  /** Depth a folder is walked to. */
  maxFolderDepth: number;
}

export const DEFAULT_STEERING_REFERENCE_LIMITS: SteeringReferenceLimits = {
  maxFileBytes: 50_000,
  maxTotalBytes: 200_000,
  maxFolderEntries: 300,
  maxFolderFiles: 30,
  maxFolderDepth: 6,
};

/** Folders never walked into. */
const SKIPPED_DIRS = new Set(['.git', 'node_modules', '.nexgile-cache', 'dist', 'build', 'out', '.next', '__pycache__', '.venv', 'venv', 'target']);

export type SteeringReference = SteeringFileReference;

export interface ExpandSteeringOptions {
  projectRoot: string;
  limits?: Partial<SteeringReferenceLimits>;
  /**
   * Optional filter (the agent ignore files): a referenced file or folder, or a
   * file inside a referenced folder, it matches is left out. Receives the path
   * relative to the project root; paths outside the project are not checked.
   */
  isIgnored?: (relativePath: string) => boolean;
  /** Read places outside the project too: for a steering file that did not come with the repository. */
  anywhere?: boolean;
}

export interface ExpandSteeringResult {
  content: string;
  references: SteeringReference[];
  /** Characters the referenced content takes (counted against `maxTotalBytes`). */
  referencedChars: number;
}

/** Project-relative path (forward slashes), or null outside the project. */
function projectRelative(path: string, projectRoot: string): string | null {
  const rel = relative(projectRoot, path);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replace(/\\/g, '/') : null;
}

function isExcluded(path: string, projectRoot: string, isIgnored?: (rel: string) => boolean): boolean {
  if (!isIgnored) return false;
  const rel = projectRelative(path, projectRoot);
  if (!rel) return false;
  try {
    return isIgnored(rel);
  } catch {
    return false;
  }
}

/** List the references in a steering file without reading them. */
export function findSteeringReferences(content: string, projectRoot: string, options: Pick<ExpandSteeringOptions, 'isIgnored' | 'anywhere'> = {}): SteeringReference[] {
  const refs: SteeringReference[] = [];
  const root = resolve(projectRoot);
  const isOutside = options.anywhere ? isClosedInCloud : placeOutsideProject(root);
  for (const match of content.matchAll(STEERING_REFERENCE_PATTERN)) {
    const { ref } = locate(match[1] as 'file' | 'folder', match[2]!.trim(), root);
    const left = !ref.found ? {} : isOutside(ref.path) ? { outside: true } : isExcluded(ref.path, root, options.isIgnored) ? { ignored: true } : {};
    refs.push({ ...ref, ...left });
  }
  return refs;
}

/**
 * Where a reference points: a path of this checkout, or (RPO-1) a path of the repository it names, `inRepository`
 * the path with its lines as written.
 */
function locate(kind: 'file' | 'folder', target: string, projectRoot: string): { ref: SteeringReference; inRepository?: string } {
  const named = codeReferenceTarget(target);
  if (named.repository === null) {
    const path = resolveReferencePath(named.path, projectRoot);
    return { ref: { kind, target, path, found: kindExists(kind, path) } };
  }
  for (const path of [resolve(projectRoot, named.repository, `./${named.path}`), ...(isCheckoutOf(projectRoot, named.repository) ? [resolve(projectRoot, `./${named.path}`)] : [])]) {
    if (kindExists(kind, path)) return { ref: { kind, target, path, found: true } };
  }
  return { ref: { kind, target, path: named.path, found: false, repository: named.repository }, inRepository: `${named.path}${named.anchor}` };
}

/** Whether a Git remote of the project root is `repository`: its address ends with the full name, in any letter case. */
function isCheckoutOf(projectRoot: string, repository: string): boolean {
  let config: string;
  try {
    config = readFileSync(join(projectRoot, '.git', 'config'), 'utf-8');
  } catch {
    // no checkout, or a worktree, whose `.git` is a file
    return false;
  }
  const name = repository.toLowerCase();
  return config
    .split(/^[ \t]*\[/m)
    .filter((section) => section.startsWith('remote "'))
    .some((section) =>
      [...section.matchAll(/^[ \t]*url[ \t]*=[ \t]*(\S+)/gm)].some(([, url]) => {
        const address = url!.toLowerCase().replace(/\/+$/, '').replace(/\.git$/, '');
        return address.endsWith(`/${name}`) || address.endsWith(`:${name}`);
      }),
    );
}

export function resolveReferencePath(target: string, projectRoot: string): string {
  let p = target.trim();
  if (p === '~' || p.startsWith('~/')) p = homedir() + p.slice(1);
  return isAbsolute(p) ? p : resolve(projectRoot, p);
}

function kindExists(kind: 'file' | 'folder', path: string): boolean {
  try {
    if (!existsSync(path)) return false;
    const stat = statSync(path);
    return kind === 'file' ? stat.isFile() : stat.isDirectory();
  } catch {
    return false;
  }
}

function displayPath(path: string, projectRoot: string): string {
  const rel = relative(projectRoot, path);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replace(/\\/g, '/') : path.replace(/\\/g, '/');
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Text of a file, or null for binary/unreadable files, and for one of a folder that is a link out of the project. */
function readText(path: string, isOutside: (place: string) => boolean): string | null {
  const text = readInside(path, isOutside, Infinity);
  return text === null || text.slice(0, 8000).includes('\0') ? null : text;
}

class Budget {
  constructor(public remaining: number) {}
  /** Take up to `max` bytes of `text`; returns the kept text and whether it was cut. */
  take(text: string, max: number): { text: string; truncated: boolean } | null {
    if (this.remaining <= 0) return null;
    const room = Math.min(max, this.remaining);
    const kept = text.length > room ? text.slice(0, room) : text;
    this.remaining -= kept.length;
    return { text: kept, truncated: kept.length < text.length };
  }
}

function renderFile(path: string, projectRoot: string, limits: SteeringReferenceLimits, budget: Budget, isOutside: (place: string) => boolean): string {
  const shown = displayPath(path, projectRoot);
  const text = readText(path, isOutside);
  if (text === null) return `<referenced_file path="${escapeAttr(shown)}" binary="true" />`;
  const taken = budget.take(text, limits.maxFileBytes);
  if (!taken) return `<referenced_file path="${escapeAttr(shown)}" omitted="size limit reached" />`;
  const attrs = taken.truncated ? ' truncated="true"' : '';
  return `<referenced_file path="${escapeAttr(shown)}"${attrs}>\n${taken.text.replace(/\n$/, '')}\n</referenced_file>`;
}

/** Files under a folder, breadth-first and sorted, within the limits. */
function walkFolder(root: string, projectRoot: string, limits: SteeringReferenceLimits, isIgnored?: (rel: string) => boolean): { files: string[]; truncated: boolean } {
  const files: string[] = [];
  let truncated = false;
  let level: string[] = [root];
  for (let depth = 0; depth <= limits.maxFolderDepth && level.length > 0; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      let entries: import('fs').Dirent[];
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const full = join(dir, entry.name);
        if (isExcluded(full, projectRoot, isIgnored)) continue;
        if (entry.isDirectory()) {
          if (!SKIPPED_DIRS.has(entry.name)) next.push(full);
        } else if (entry.isFile()) {
          if (files.length >= limits.maxFolderEntries) {
            truncated = true;
            break;
          }
          files.push(full);
        }
      }
    }
    level = next;
  }
  return { files, truncated };
}

function renderFolder(path: string, projectRoot: string, limits: SteeringReferenceLimits, budget: Budget, isOutside: (place: string) => boolean, isIgnored?: (rel: string) => boolean): string {
  const shown = displayPath(path, projectRoot);
  const { files, truncated } = walkFolder(path, projectRoot, limits, isIgnored);
  const lines: string[] = [`<referenced_folder path="${escapeAttr(shown)}">`];
  lines.push(`Files (${files.length}${truncated ? '+, list cut' : ''}):`);
  for (const file of files) lines.push(`- ${relative(path, file).replace(/\\/g, '/')}`);
  let included = 0;
  for (const file of files) {
    if (included >= limits.maxFolderFiles || budget.remaining <= 0) break;
    if (readText(file, isOutside) === null) continue;
    lines.push(renderFile(file, projectRoot, limits, budget, isOutside));
    included++;
  }
  if (included < files.length) {
    lines.push(`(${files.length - included} file(s) listed but not included; read them with the Read tool when needed)`);
  }
  lines.push('</referenced_folder>');
  return lines.join('\n');
}

/** Replace every `#[[file:…]]` / `#[[folder:…]]` in `content` with what it points at. */
export function expandSteeringReferences(content: string, options: ExpandSteeringOptions): ExpandSteeringResult {
  const limits = { ...DEFAULT_STEERING_REFERENCE_LIMITS, ...options.limits };
  const budget = new Budget(limits.maxTotalBytes);
  const references: SteeringReference[] = [];
  const projectRoot = resolve(options.projectRoot);
  const isOutside = options.anywhere ? isClosedInCloud : placeOutsideProject(projectRoot);

  const expanded = content.replace(STEERING_REFERENCE_PATTERN, (_whole, kind: 'file' | 'folder', rawTarget: string) => {
    const { ref, inRepository } = locate(kind, rawTarget.trim(), projectRoot);
    const { target, path, found } = ref;
    if (found && isOutside(path)) {
      references.push({ ...ref, outside: true });
      return `[${kind} outside the project, not read: ${target}]`;
    }
    if (found && isExcluded(path, projectRoot, options.isIgnored)) {
      references.push({ ...ref, ignored: true });
      return `[${kind} excluded by the agent ignore files: ${target}]`;
    }
    references.push(ref);
    if (inRepository !== undefined) {
      return `[${kind} in the repository ${ref.repository}: ${inRepository}]`;
    }
    if (!found) {
      return `[${kind} not found: ${target}]`;
    }
    return kind === 'file'
      ? renderFile(path, projectRoot, limits, budget, isOutside)
      : renderFolder(path, projectRoot, limits, budget, isOutside, options.isIgnored);
  });

  return { content: expanded, references, referencedChars: limits.maxTotalBytes - Math.max(0, budget.remaining) };
}
