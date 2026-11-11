/**
 * Hook matchers: which events a hook fires for.
 *
 * - File triggers (fileCreate / fileSave / fileDelete): the matcher is one or
 *   more file globs, relative to the project root (`src/**\/*.ts`, `*.md`).
 * - Tool triggers (preToolUse / postToolUse): the matcher is one or more of
 *   - a category: `read`, `write`, `shell`, `web`, `spec`, or `*` (any tool);
 *   - `@mcp` (any MCP tool) or `@mcp.<server>` (tools of one MCP server/source);
 *   - otherwise a regular expression tested against the tool name (both the
 *     raw name and its Claude-style spelling, e.g. Pi's `bash` is also `Bash`).
 * - Other triggers ignore the matcher.
 *
 * A hook without a matcher matches every event of its trigger.
 */

import { isAbsolute, relative } from 'node:path';
import { matchesAnyGlob, normalizeGlobPath } from '../utils/glob-match.ts';
import { PI_TOOL_NAME_MAP } from '../agent/backend/pi/constants.ts';
import { mcpToolActionName, mcpToolNameWords } from '../agent/mcp-tool-names.ts';
import { hookMatcherList } from './schema.ts';
import {
  isFileHookTrigger,
  isTaskHookTrigger,
  isToolHookTrigger,
  type HookDefinition,
  type HookMatchContext,
  type HookToolCategory,
} from './types.ts';

type ConcreteToolCategory = Exclude<HookToolCategory, '*'>;

/**
 * Built-in tools per category, in the Claude Agent SDK's spelling (Read, Bash, …).
 * Pi's lowercase names (read, bash, web_fetch, …) are mapped to these through
 * PI_TOOL_NAME_MAP before lookup.
 */
export const CATEGORY_TOOLS: Record<Exclude<ConcreteToolCategory, 'spec'>, ReadonlySet<string>> = {
  read: new Set(['Read', 'Glob', 'Grep', 'LS', 'Ls', 'Find', 'NotebookRead']),
  write: new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']),
  shell: new Set(['Bash', 'BashOutput', 'KillShell', 'KillBash', 'PowerShell']),
  web: new Set(['WebFetch', 'WebSearch']),
};

/** Session-scoped tools carry these prefixes (Claude: `mcp__session__x`, Pi: `session__x`). */
const SESSION_TOOL_PREFIX = /^(mcp__session__|session__)/;

/** Claude-style spelling of a tool name (Pi's `bash` → `Bash`; others unchanged). */
export function canonicalToolName(toolName: string): string {
  return PI_TOOL_NAME_MAP[toolName] ?? toolName;
}

/** `mcp__<server>__<tool>` → `<server>` (null for non-MCP and session tools). */
export function mcpServerOfTool(toolName: string): string | null {
  if (!toolName.startsWith('mcp__') || SESSION_TOOL_PREFIX.test(toolName)) return null;
  const rest = toolName.slice('mcp__'.length);
  const separator = rest.indexOf('__');
  return separator === -1 ? null : rest.slice(0, separator);
}

/** The categories a tool belongs to (empty for tools outside every category). */
export function getToolCategories(toolName: string): ConcreteToolCategory[] {
  const name = canonicalToolName(toolName);
  const categories: ConcreteToolCategory[] = [];
  for (const [category, tools] of Object.entries(CATEGORY_TOOLS) as Array<[ConcreteToolCategory, ReadonlySet<string>]>) {
    if (tools.has(name)) categories.push(category);
  }
  // Spec tools: session tools (or any tool) whose own name has a "spec" word (spec_update_task, update_spec, …)
  const words = mcpToolNameWords(mcpToolActionName(name.replace(SESSION_TOOL_PREFIX, '')));
  if (words.includes('spec') || words.includes('specs')) categories.push('spec');
  return categories;
}

/** Whether one tool matcher entry matches a tool name. */
export function matchesToolMatcher(entry: string, toolName: string): boolean {
  const pattern = entry.trim();
  if (!pattern) return false;
  if (pattern === '*') return true;
  if (pattern === '@mcp') return mcpServerOfTool(toolName) !== null;
  if (pattern.startsWith('@mcp.')) {
    const server = pattern.slice('@mcp.'.length);
    return mcpServerOfTool(toolName) === server;
  }
  if (pattern === 'read' || pattern === 'write' || pattern === 'shell' || pattern === 'web' || pattern === 'spec') {
    return getToolCategories(toolName).includes(pattern);
  }
  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch {
    return false;
  }
  const canonical = canonicalToolName(toolName);
  return regex.test(toolName) || (canonical !== toolName && regex.test(canonical));
}

/** A file path as matched against globs: relative to the project root, forward slashes. */
export function hookRelativePath(filePath: string, projectRoot?: string): string {
  let path = filePath;
  if (projectRoot && isAbsolute(filePath)) {
    const rel = relative(projectRoot, filePath);
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) path = rel;
  }
  return normalizeGlobPath(path);
}

/**
 * Whether a hook's matcher matches the event. Does not look at the trigger or
 * `enabled` (see findHooksForTrigger for that).
 */
export function matchesHookMatcher(hook: Pick<HookDefinition, 'trigger' | 'matcher'>, context: HookMatchContext): boolean {
  const entries = hookMatcherList(hook.matcher);
  if (entries.length === 0) return true;

  if (isFileHookTrigger(hook.trigger)) {
    if (!context.filePath) return false;
    const path = hookRelativePath(context.filePath, context.projectRoot);
    return matchesAnyGlob(path, entries);
  }

  if (isToolHookTrigger(hook.trigger)) {
    if (!context.toolName) return false;
    return entries.some(entry => matchesToolMatcher(entry, context.toolName!));
  }

  if (isTaskHookTrigger(hook.trigger)) {
    if (!context.specName) return false;
    return matchesAnyGlob(context.specName, entries);
  }

  // Other triggers have nothing to match against.
  return true;
}
