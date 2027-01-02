/**
 * What an agent file tool changed (MSH-12): PostFileCreate, PostFileSave and
 * PostFileDelete fire once per file the agent's own file tools changed, never
 * for a file the user saved in an editor or a command wrote (that is
 * FileChanged's job).
 *
 * The files a call names are looked at just before it runs and again just
 * after: a file that appeared is a create, one that is gone a delete, and one
 * whose modification time, size or (up to 1 MB) contents changed a save. A
 * file the call left untouched fires nothing. At most 32 files per call, and
 * only files inside the project root.
 */

import { createHash } from 'node:crypto';
import { readFileSync, statSync } from '../utils/guarded-fs.ts';
import { isAbsolute, resolve, sep } from 'node:path';
import { canonicalToolName } from './matcher.ts';

/** The agent's file-writing tools, in the Claude spelling (Pi's are mapped by canonicalToolName). */
export const AGENT_FILE_TOOLS: ReadonlySet<string> = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
export const FILE_EVENTS_MAX_PER_CALL = 32;
const HASH_MAX_BYTES = 1_048_576;

export function isAgentFileTool(toolName: string): boolean {
  return AGENT_FILE_TOOLS.has(canonicalToolName(toolName));
}

function pathArgs(input: Record<string, unknown> | undefined): string[] {
  if (!input) return [];
  const out: string[] = [];
  for (const key of ['file_path', 'path', 'notebook_path', 'filePath']) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) out.push(value.trim());
  }
  const paths = input.paths;
  if (Array.isArray(paths)) for (const p of paths) if (typeof p === 'string' && p.trim()) out.push(p.trim());
  return out;
}

/** The files a tool call names (absolute), for `matcher.paths` on the tool events. */
export function toolFilePaths(input: Record<string, unknown> | undefined, cwd: string): string[] {
  return [...new Set(pathArgs(input).map(p => (isAbsolute(p) ? p : resolve(cwd, p))))];
}

function isInside(root: string, path: string): boolean {
  const r = resolve(root);
  const p = resolve(path);
  return p === r || p.startsWith(r.endsWith(sep) ? r : r + sep);
}

export interface FileState {
  exists: boolean;
  mtimeMs: number;
  size: number;
  hash?: string;
}

export function readFileState(path: string): FileState {
  try {
    const stats = statSync(path);
    if (!stats.isFile()) return { exists: false, mtimeMs: 0, size: 0 };
    let hash: string | undefined;
    if (stats.size <= HASH_MAX_BYTES) {
      try {
        hash = createHash('sha256').update(readFileSync(path)).digest('hex');
      } catch {
        hash = undefined;
      }
    }
    return { exists: true, mtimeMs: stats.mtimeMs, size: stats.size, ...(hash ? { hash } : {}) };
  } catch {
    return { exists: false, mtimeMs: 0, size: 0 };
  }
}

/** The files of an agent file-tool call inside the project root, with their state now. */
export function captureAgentFileStates(
  toolName: string,
  input: Record<string, unknown> | undefined,
  cwd: string,
  projectRoot: string,
): Map<string, FileState> | null {
  if (!isAgentFileTool(toolName)) return null;
  const files = toolFilePaths(input, cwd).filter(p => isInside(projectRoot, p)).slice(0, FILE_EVENTS_MAX_PER_CALL);
  if (files.length === 0) return null;
  return new Map(files.map(file => [file, readFileState(file)]));
}

export type AgentFileChange = 'create' | 'save' | 'delete';

/** Compare the states before a call with the files now. */
export function diffAgentFileStates(before: ReadonlyMap<string, FileState>): Array<{ path: string; change: AgentFileChange }> {
  const changes: Array<{ path: string; change: AgentFileChange }> = [];
  for (const [path, prev] of before) {
    const now = readFileState(path);
    if (!prev.exists && now.exists) changes.push({ path, change: 'create' });
    else if (prev.exists && !now.exists) changes.push({ path, change: 'delete' });
    else if (prev.exists && now.exists) {
      const changed = prev.mtimeMs !== now.mtimeMs || prev.size !== now.size || (prev.hash !== undefined && now.hash !== undefined && prev.hash !== now.hash);
      if (changed) changes.push({ path, change: 'save' });
    }
  }
  return changes;
}

export const FILE_CHANGE_EVENTS = {
  create: 'PostFileCreate',
  save: 'PostFileSave',
  delete: 'PostFileDelete',
} as const;
