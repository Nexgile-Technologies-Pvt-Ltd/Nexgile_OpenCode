/**
 * RPO-7.2: the tool calls of a session that is kept to some places (`setSessionReadScope`): an answer that works on one
 * area of a long recovery run. Run from the shared pre-tool-use pipeline, so both backends get it.
 *
 * Such a session has the tools that this file knows and can judge: the file and search tools, the code graph and the
 * history of lines (which leave out what is outside by the same places), its to-do list, sub-agents (whose calls come
 * through here too) and its one MCP source. Every other tool is refused, a new one too: a terminal, the web, a sub-task
 * with a session of its own or a second model with files attached would reach further.
 *
 * Read and Ls may name a place, and Ls also a folder on the way to one. A search must be inside a place: a result that
 * is cut to a length first and to the places after it could say "nothing found" where there is something.
 */
import * as nodePath from 'node:path';
import { proxyToolName } from '../../mcp/proxy-tool-name.ts';
import { resolveToolPath } from '../../ignore/checker.ts';
import { describeReadScope, scopedPlace, type AgentReadScope, type ScopedPlace } from '../../ignore/scope.ts';
import { isDirectory } from '../../utils/paths.ts';
import { toolTargetPaths } from './ignore-guard.ts';

export interface SessionReadScope extends AgentReadScope {
  /** The slug of the MCP source whose tools it may use; null without one. */
  source: string | null;
}

const LIST_TOOLS = new Set(['Read', 'Ls', 'LS']);
const SEARCH_TOOLS = new Set(['Glob', 'Grep', 'Find']);
/** Tools that touch no file: loading a tool's definition, the task list, and sub-agents of the same session. */
const OWN_TOOLS = new Set(['ToolSearch', 'TodoWrite', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'TaskStop', 'Agent', 'Task']);
/** They get the places themselves (server-core's code graph and code history). */
const CODE_TOOLS = new Set(['nxgraph_explore', 'nxgraph_callers', 'nxgraph_callees', 'nxgraph_impact', 'code_history']);
const SESSION_PREFIX = 'mcp__session__';

function mayUse(toolName: string, scope: SessionReadScope): boolean {
  if (LIST_TOOLS.has(toolName) || SEARCH_TOOLS.has(toolName) || OWN_TOOLS.has(toolName)) return true;
  if (CODE_TOOLS.has(toolName.startsWith(SESSION_PREFIX) ? toolName.slice(SESSION_PREFIX.length) : toolName)) return true;
  return scope.source !== null && toolName.startsWith(proxyToolName(scope.source, ''));
}

function placeOf(scope: AgentReadScope, path: string, cwd: string): ScopedPlace {
  const abs = resolveToolPath(path, cwd, nodePath);
  return scopedPlace(scope, abs, { isDir: () => isDirectory(abs), nocase: process.platform === 'darwin' || process.platform === 'win32' });
}

/** Whether a search looked into a folder of which only its own files may be read: a line of its result must then name its file. */
export function searchedOwnFiles(scope: AgentReadScope, input: Record<string, unknown>, cwd: string): boolean {
  return placeOf(scope, typeof input.path === 'string' && input.path.trim() ? input.path : cwd, cwd) === 'files';
}

/** Why the session may not make this call (its paths expanded already), or null. `cwd` is the folder a relative path starts at. */
export function readScopeRefusal(toolName: string, input: Record<string, unknown>, scope: SessionReadScope, cwd: string): string | null {
  if (!mayUse(toolName, scope)) return `${toolName} is not available here. Use Read, Glob and Grep. ${describeReadScope(scope)}`;
  const search = SEARCH_TOOLS.has(toolName);
  if (!search && !LIST_TOOLS.has(toolName)) return null;
  const targets = toolTargetPaths(toolName, input, cwd);
  // a search or a listing without a path looks into the session's folder
  if (targets.length === 0) targets.push({ path: cwd, cwd });
  // the folder part of a glob decides, not the folder the glob starts at
  const last = targets.at(-1)!;
  for (const target of search ? [last] : targets) {
    const place = placeOf(scope, target.path, target.cwd);
    if (place === 'outside') return `Blocked: ${toolName} on \`${target.path}\` is outside the places this work may read. ${describeReadScope(scope)} Another part of the work covers the rest: do not try to reach it another way.`;
    if (search && place === 'above') return `Blocked: ${toolName} on \`${target.path}\` looks further than this work may read. Search inside one of its places, with \`path\` set to it. ${describeReadScope(scope)}`;
  }
  return null;
}
