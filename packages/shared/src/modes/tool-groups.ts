/**
 * Mode tool groups mapped to this app's tools, for both backends (MSH-01).
 *
 * The Claude Agent SDK names its tools in PascalCase (`Read`, `Write`, `Bash`); Pi's
 * tools are lowercase (`read`, `write`, `bash`) and reach the permission pipeline
 * mapped to the same PascalCase names (`PI_TOOL_NAME_MAP`). App tools are
 * `mcp__session__<name>`; source tools are `mcp__<source>__<tool>`.
 *
 * - `read`: Read, Glob, Grep, LS / Find, NotebookRead, LSP, WebFetch, WebSearch, and the
 *   read-only MCP resource tools
 * - `edit`: Write, Edit, MultiEdit, NotebookEdit (a mode's `fileRegex` limits them)
 * - `command`: Bash and its output / kill tools, Monitor, PowerShell, dev servers
 * - `mcp`: the tools of MCP and API sources, MCP prompts, and the browser tools
 *   (the browser follows `mcp`, as in the Coding Agent)
 * - always available: the to-do list, plans, skills, sub-agents, tool search and the
 *   app's other own tools (sessions, memory, pages, …)
 *
 * A tool in none of these lists (one a newer SDK adds) runs only in a mode that has
 * every group, so a restricted mode never gains a tool nobody classified.
 *
 * Browser-safe: no Node dependencies.
 */

import { parseMcpToolName } from '../agent/tool-categories.ts';
import { COORDINATOR_MODE_SLUG, isPlanningModeSlug } from './builtin.ts';
import { getGroupName, type ModeConfig, type ToolGroup } from './types.ts';

/** What a tool is, for modes: one of the groups, always available, or not classified. */
export type ModeToolClass = Exclude<ToolGroup, 'modes'> | 'always' | 'unknown';

const READ_TOOLS = new Set([
  'read', 'glob', 'grep', 'find', 'ls', 'notebookread', 'lsp', 'webfetch', 'websearch', 'web_fetch', 'web_search',
  'listmcpresourcestool', 'readmcpresourcetool',
]);
const EDIT_TOOLS = new Set(['write', 'edit', 'multiedit', 'notebookedit', 'multi_edit', 'notebook_edit']);
const COMMAND_TOOLS = new Set(['bash', 'bashoutput', 'killshell', 'killbash', 'monitor', 'powershell', 'taskstop']);
const ALWAYS_TOOLS = new Set([
  'todowrite', 'submitplan', 'skill', 'task', 'agent', 'taskoutput', 'toolsearch', 'askuserquestion',
]);

/** App tools in a group (the other app tools are always available). */
const APP_READ_TOOLS = new Set(['source_list_resources', 'source_read_resource', 'security_scan']);
const APP_COMMAND_TOOLS = new Set(['dev_server', 'run_journeys']);
const APP_MCP_TOOLS = new Set(['source_list_prompts', 'source_get_prompt', 'browser_tool', 'browser_request_takeover', 'browser_handle_dialog', 'run_tool_script']);

/** MCP servers built into the app (their tools are the app's own). */
/** `tool_script`: Call MCP tools as code (MCP-09); its tool needs the mcp group. */
const APP_MCP_SERVERS = new Set(['session', 'workspace', 'tool_script']);

/** App tools offered only in planning modes (Plan), as in the Coding Agent. */
const PLANNING_ONLY_APP_TOOLS = new Set(['plan_exit']);

/**
 * The project tools of a Threads coordinator (THR-03): offered only in Coordinator mode, the
 * hidden mode a project's coordinator chat runs in, so no other session ever starts a thread.
 */
export const COORDINATOR_ONLY_APP_TOOLS = new Set(['start_thread', 'list_threads']);

/** The bare name of an app tool (`mcp__session__plan_exit` → `plan_exit`), or the name itself. */
function appToolName(toolName: string): string {
  const mcp = parseMcpToolName(toolName);
  if (mcp && APP_MCP_SERVERS.has(mcp.server)) return mcp.tool.replace(/^session__/, '').toLowerCase();
  return toolName.toLowerCase();
}

/** Every Claude built-in a group gives, by group: the names to leave out of a mode without it. */
export const CLAUDE_GROUP_TOOLS: Readonly<Record<Exclude<ToolGroup, 'modes'>, readonly string[]>> = {
  read: ['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'LSP', 'WebFetch', 'WebSearch', 'ListMcpResourcesTool', 'ReadMcpResourceTool'],
  edit: ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'],
  command: ['Bash', 'BashOutput', 'KillShell', 'KillBash', 'Monitor', 'PowerShell', 'TaskStop'],
  mcp: [],
};

/** Pi's own tools (pi-agent-server), by group. Pi's MCP and app tools come as proxy tools. */
export const PI_GROUP_TOOLS: Readonly<Record<Exclude<ToolGroup, 'modes'>, readonly string[]>> = {
  read: ['read', 'grep', 'find', 'ls', 'web_search', 'web_fetch'],
  edit: ['write', 'edit'],
  command: ['bash'],
  mcp: [],
};

/** The app tools a group gives (`mcp__session__<name>`), by group. */
export const APP_GROUP_TOOLS: Readonly<Record<Exclude<ToolGroup, 'modes'>, readonly string[]>> = {
  read: [...APP_READ_TOOLS],
  edit: [],
  command: [...APP_COMMAND_TOOLS],
  mcp: [...APP_MCP_TOOLS],
};

/** Which group a tool belongs to (Claude or Pi name, app or source tool). */
export function classifyModeTool(toolName: string): ModeToolClass {
  const mcp = parseMcpToolName(toolName);
  if (mcp) {
    if (!APP_MCP_SERVERS.has(mcp.server)) return 'mcp';
    const name = mcp.tool.replace(/^session__/, '').toLowerCase();
    if (APP_READ_TOOLS.has(name)) return 'read';
    if (APP_COMMAND_TOOLS.has(name)) return 'command';
    if (APP_MCP_TOOLS.has(name) || name.startsWith('browser_')) return 'mcp';
    return 'always';
  }
  // API sources' tools (`api_<source>`)
  if (toolName.startsWith('api_')) return 'mcp';
  const name = toolName.toLowerCase();
  if (READ_TOOLS.has(name)) return 'read';
  if (EDIT_TOOLS.has(name)) return 'edit';
  if (COMMAND_TOOLS.has(name)) return 'command';
  if (APP_COMMAND_TOOLS.has(name)) return 'command';
  if (APP_MCP_TOOLS.has(name) || name.startsWith('browser_')) return 'mcp';
  if (APP_READ_TOOLS.has(name)) return 'read';
  if (ALWAYS_TOOLS.has(name)) return 'always';
  return 'unknown';
}

/** The groups a mode has (without options). */
export function modeGroupNames(mode: Pick<ModeConfig, 'groups'>): Set<ToolGroup> {
  return new Set(mode.groups.map(getGroupName));
}

/** True when the mode has every group a tool can need (read, edit, command, mcp). */
export function modeHasEveryGroup(mode: Pick<ModeConfig, 'groups'>): boolean {
  const groups = modeGroupNames(mode);
  return groups.has('read') && groups.has('edit') && groups.has('command') && groups.has('mcp');
}

/** The MCP server (source slug) a tool belongs to, when it is a source tool. */
export function sourceSlugOfTool(toolName: string): string | null {
  const mcp = parseMcpToolName(toolName);
  if (mcp && !APP_MCP_SERVERS.has(mcp.server)) return mcp.server;
  if (toolName.startsWith('api_')) return toolName.slice('api_'.length) || null;
  return null;
}

/** True when the mode may use this MCP server (its `allowedMcpServers`, if any). */
export function isMcpServerAllowedInMode(mode: Pick<ModeConfig, 'groups' | 'allowedMcpServers'>, slug: string): boolean {
  if (!modeGroupNames(mode).has('mcp')) return false;
  if (!mode.allowedMcpServers) return true;
  return mode.allowedMcpServers.some(allowed => allowed.toLowerCase() === slug.toLowerCase());
}

/**
 * Coding Agent tool names (as a mode's `tools` / `disallowedTools` may name them) to
 * this app's names, so a mode file written for the Coding Agent means the same here.
 */
const CODING_AGENT_TOOL_NAMES: Readonly<Record<string, readonly string[]>> = {
  read_file: ['Read', 'NotebookRead'],
  search_files: ['Grep'],
  list_files: ['Glob', 'LS', 'Find', 'Ls'],
  codebase_search: ['Grep'],
  web_search: ['WebSearch'],
  web_fetch: ['WebFetch'],
  write_to_file: ['Write'],
  apply_diff: ['Edit', 'MultiEdit'],
  edit: ['Edit', 'MultiEdit'],
  edit_file: ['Edit', 'MultiEdit'],
  search_replace: ['Edit'],
  apply_patch: ['Edit', 'MultiEdit'],
  notebook_edit: ['NotebookEdit'],
  notebook_read: ['NotebookRead'],
  lsp_symbol: ['LSP'],
  ask_questions: ['AskUserQuestion'],
  execute_command: ['Bash', 'PowerShell'],
  read_command_output: ['BashOutput'],
  kill_process: ['KillShell', 'KillBash'],
  monitor: ['Monitor'],
  update_todo_list: ['TodoWrite'],
  ask_followup_question: ['AskUserQuestion'],
  new_task: ['Task', 'Agent'],
  skill: ['Skill'],
};

function normalizeToolKey(name: string): string {
  return name.trim().toLowerCase();
}

/** True when `toolName` is one of `names` (this app's names, Coding Agent names, or `mcp--server--tool`). */
export function toolInModeList(toolName: string, names: readonly string[]): boolean {
  const target = normalizeToolKey(toolName);
  const mcp = parseMcpToolName(toolName);
  // App tools are named by their bare name in mode files (`switch_mode`, `plan_exit`)
  const appName = mcp && APP_MCP_SERVERS.has(mcp.server) ? appToolName(toolName) : undefined;
  return names.some((raw) => {
    const name = normalizeToolKey(raw);
    if (name === target || (appName !== undefined && name === appName)) return true;
    const aliases = CODING_AGENT_TOOL_NAMES[name];
    if (aliases?.some(alias => alias.toLowerCase() === target)) return true;
    // "mcp--server" / "mcp--server--tool" (Coding Agent) and "mcp__server" (all of a server)
    const parts = name.startsWith('mcp--') ? name.slice(5).split('--') : name.startsWith('mcp__') ? name.slice(5).split('__') : null;
    if (parts && mcp) {
      if (parts[0] !== mcp.server.toLowerCase()) return false;
      return parts.length === 1 || parts[1] === mcp.tool.toLowerCase();
    }
    return false;
  });
}

/**
 * Whether the mode offers a tool at all (ignoring file restrictions, which depend on
 * the call's input). The same rule decides which tools the model is offered and which
 * calls the permission pipeline refuses.
 */
export function isToolOfferedInMode(mode: ModeConfig, toolName: string): boolean {
  if (mode.disallowedTools && toolInModeList(toolName, mode.disallowedTools)) return false;
  if (PLANNING_ONLY_APP_TOOLS.has(appToolName(toolName))) return isPlanningModeSlug(mode.slug);
  if (COORDINATOR_ONLY_APP_TOOLS.has(appToolName(toolName))) return mode.slug === COORDINATOR_MODE_SLUG;
  const cls = classifyModeTool(toolName);
  if (cls === 'always') {
    // Delegation is kept only when named, if the mode names its tools
    if (mode.tools && (toolName === 'Task' || toolName === 'Agent')) return toolInModeList(toolName, mode.tools);
    return true;
  }
  const groups = modeGroupNames(mode);
  const allowed = cls === 'unknown' ? modeHasEveryGroup(mode) : groups.has(cls);
  if (!allowed) return false;
  if (cls === 'mcp') {
    const slug = sourceSlugOfTool(toolName);
    if (slug && !isMcpServerAllowedInMode(mode, slug)) return false;
  }
  if (mode.tools && !toolInModeList(toolName, mode.tools)) return false;
  return true;
}

/** Claude built-ins (and app tools) a mode leaves out: added to the query's `disallowedTools`. */
export function claudeDisallowedToolsForMode(mode: ModeConfig): string[] {
  const names = [
    ...Object.values(CLAUDE_GROUP_TOOLS).flat(),
    ...[...Object.values(APP_GROUP_TOOLS).flat(), ...PLANNING_ONLY_APP_TOOLS, ...COORDINATOR_ONLY_APP_TOOLS].map(name => `mcp__session__${name}`),
    'Task', 'Agent',
  ];
  return names.filter(name => !isToolOfferedInMode(mode, name));
}

/** Pi's own tools a mode leaves out (lowercase Pi names). */
export function piDisabledToolsForMode(mode: ModeConfig): string[] {
  const pascal: Record<string, string> = {
    read: 'Read', grep: 'Grep', find: 'Find', ls: 'LS', web_search: 'WebSearch', web_fetch: 'WebFetch',
    write: 'Write', edit: 'Edit', bash: 'Bash',
  };
  return Object.values(PI_GROUP_TOOLS).flat().filter(name => !isToolOfferedInMode(mode, pascal[name] ?? name));
}
