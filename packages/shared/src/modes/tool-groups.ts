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

import { modeAllowsBrowser } from './browser-modes.ts';
import { parseMcpToolName } from '../agent/tool-categories.ts';
import { COORDINATOR_MODE_SLUG, EXPLORE_MODE_SLUG, isPlanningModeSlug } from './builtin.ts';
import { SPEC_MODE_SLUG } from './prompts/spec-constants.ts';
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
  // The Claude program's: its other to-do list, its agents, and an answer in a set shape
  'taskcreate', 'taskget', 'tasklist', 'taskupdate', 'listagents', 'reportfindings',
]);
/**
 * Tools of the Claude program that no group has: only a mode with every group may call them (`classifyModeTool`), so the others are not to offer them.
 * A tool that comes with a new version of the program belongs here or in a group (`claude-program-tools.test.ts` asks the program).
 */
const CLAUDE_OTHER_TOOLS = ['EnterWorktree', 'ExitWorktree', 'SendMessage', 'Workflow'];

/** App tools in a group (the other app tools are always available). */
const APP_READ_TOOLS = new Set([
  'source_list_resources', 'source_read_resource', 'security_scan',
  'nxgraph_explore', 'nxgraph_callers', 'nxgraph_callees', 'nxgraph_impact', 'code_history', 'read_repository_wiki', 'database_list', 'database_describe', 'database_estimate', 'database_ask', 'database_notes', 'database_propose_note', 'database_answer', 'company_map_search', 'company_map_read', 'data_ask', 'company_map_ask', 'computer_folders', 'computer_list', 'computer_read', 'computer_search', 'fetch_large_file', 'look_at_3d_model', 'failed_checks', 'review_comments',
]);
// `computer_use` controls the person's desktop apps: only modes that may run commands get it (not Explore,
// Chat, Plan or a project's coordinator).
// `phone_tool` runs the project's own app on a phone of the cloud workspace (MCH-8): the same.
// `answer_review` writes at the Git host, as `gh` does on GitHub (#2305).
// `batch_start_workers` starts sessions that edit and run commands in worktrees: only modes that may run commands.
const APP_COMMAND_TOOLS = new Set(['computer_run', 'dev_server', 'run_journeys', 'computer_use', 'phone_tool', 'batch_start_workers', 'answer_review']);
/** A file on the person's own computer (CLI-7): only modes that may edit get it, and one that edits only some files does not. */
// `save_in_editor` writes a file of the person's editor (CLI-3).
const APP_EDIT_TOOLS = new Set(['computer_write', 'save_in_editor']);
const APP_MCP_TOOLS = new Set(['source_list_prompts', 'source_get_prompt', 'browser_tool', 'browser_request_takeover', 'browser_handle_dialog', 'run_tool_script']);

/** MCP servers built into the app (their tools are the app's own). */
/** `tool_script`: Call MCP tools as code (MCP-09); its tool needs the mcp group. */
const APP_MCP_SERVERS = new Set(['session', 'workspace', 'tool_script']);

/**
 * Always-available tools a mode's `tools` list never takes away (Coding Agent
 * `KEPT_WITHOUT_LISTING`, agentToolLists.ts), by this app's bare names and the Coding Agent's.
 */
const KEPT_WITHOUT_LISTING: ReadonlySet<string> = new Set([
  'attempt_completion', 'tool_search', 'toolsearch', 'ask_followup_question', 'ask_questions', 'askuserquestion',
  'update_todo_list', 'todowrite', 'plan_exit', 'submitplan', 'spec_checkpoint', 'suggest_next_action',
  'team_message', 'team_tasks', 'report_to_project', 'message_project', 'schedule_check_in', 'run_app',
  'request_folder', 'done_when_progress', 'report_step', 'report_incident', 'measure', 'try_it_out',
  'start_thread', 'message_thread', 'list_threads', 'resolve_thread', 'schedule_task', 'recommend_setup',
  'plan_threads', 'propose_threads', 'ask_person', 'change_instructions', 'add_folder', 'start_attempts', 'stack_threads',
  'remove_folder', 'stop_thread',
  // ART-13: every mode delivers documents and pages as artifacts, whatever tools it names
  'create_artifact', 'update_artifact', 'read_artifact', 'list_artifacts', 'delete_artifact', 'write_artifact_data',
  // ART-36: a copy into the project's Library or a folder, asked for like a file write
  'export_artifact',
  // ART-46: the rows a page keeps
  'read_rows', 'write_rows',
]);

/** App tools offered only in planning modes (Plan), as in the Coding Agent. */
const PLANNING_ONLY_APP_TOOLS = new Set(['plan_exit']);

/** App tools offered only in Spec mode, as in the Coding Agent (filter-tools-for-mode.ts). */
const SPEC_ONLY_APP_TOOLS = new Set(['spec_checkpoint']);

/**
 * The project tools of a Threads coordinator (THR-03): offered only in Coordinator mode, the
 * hidden mode a project's coordinator chat runs in, so no other session ever starts a thread.
 */
export const COORDINATOR_ONLY_APP_TOOLS = new Set(['start_thread', 'list_threads', 'message_thread', 'stop_thread', 'resolve_thread', 'propose_threads', 'plan_threads', 'start_attempts', 'stack_threads', 'ask_person', 'recommend_setup', 'change_instructions', 'add_folder', 'remove_folder', 'schedule_task']);

/**
 * Every app tool Coordinator mode is offered: its project tools, the code graph (it answers questions
 * about the code itself), and reading and adding to the project's memory. Its other app tools (delegation, sessions, pages, preferences, feedback…) are
 * left out like an edit or a command: the coordinator reads, routes and reports (FR-CHAT-06), and
 * hands work to threads only through the project tools.
 */
const COORDINATOR_APP_TOOLS = new Set([
  ...COORDINATOR_ONLY_APP_TOOLS, 'project_memory_append', 'memory_read',
  'nxgraph_explore', 'nxgraph_callers', 'nxgraph_callees', 'nxgraph_impact',
  // ART-13: the coordinator makes, reads, lists and updates the artifacts it owns (the project chat's)
  'create_artifact', 'update_artifact', 'read_artifact', 'list_artifacts', 'read_rows', 'write_rows',
]);

/**
 * The artifact tools that write (ART-13). Every mode has them, read-only ones included (an
 * artifact lives in the workspace data folder, never in the person's files), except the Explore
 * helper, which only reads (`read_artifact`, `list_artifacts`, `read_rows`).
 */
export const ARTIFACT_WRITE_APP_TOOLS = new Set(['create_artifact', 'update_artifact', 'delete_artifact', 'export_artifact', 'write_artifact_data', 'write_rows']);

/** Whether a tool is one of the app's own (on the app's MCP servers, `mcp__session__<name>`). */
function isAppServerTool(toolName: string): boolean {
  const mcp = parseMcpToolName(toolName);
  return !!mcp && APP_MCP_SERVERS.has(mcp.server);
}

/**
 * The app's delegation tools (MSH-07). Every mode has them except the Explore helper, which never
 * delegates (it answers one read-only question and reports).
 */
export const DELEGATION_APP_TOOLS = new Set(['new_task', 'new_parallel_tasks', 'message_task']);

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
  edit: [...APP_EDIT_TOOLS],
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
    if (APP_EDIT_TOOLS.has(name)) return 'edit';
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
  if (APP_EDIT_TOOLS.has(name)) return 'edit';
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

/**
 * The names a mode's `allowedMcpServers` may give a source's server besides its slug: its name in
 * the mcp.json that declares it (the name the Coding Agent's modes use) and its display name.
 * Node callers build it with `sources/server-names.ts` `mcpServerNamesOf`.
 */
export type McpServerNamesLookup = (slug: string) => readonly string[];

/**
 * The server name a mode's `allowedMcpServers` lists to keep this app's built-in browser tools
 * (MCP-10): the Coding Agent's browser is its `playwright` server, so a mode limited to
 * `["playwright"]` (Tester) keeps the browser and one that leaves it out does not.
 */
export const BROWSER_MCP_SERVER_NAME = 'playwright';

const normalizeServerName = (name: string) => name.trim().toLowerCase();

/** True when the mode's `allowedMcpServers` (if any) lists the server by its slug or one of its names. */
export function modeListsMcpServer(
  mode: Pick<ModeConfig, 'allowedMcpServers'>,
  slug: string,
  names: readonly string[] = [],
): boolean {
  if (!mode.allowedMcpServers) return true;
  const keys = new Set([slug, ...names].map(normalizeServerName));
  return mode.allowedMcpServers.some(allowed => keys.has(normalizeServerName(allowed)));
}

/** True when the mode may use this MCP server: the `mcp` group, and its `allowedMcpServers` (if any). */
export function isMcpServerAllowedInMode(
  mode: Pick<ModeConfig, 'groups' | 'allowedMcpServers'>,
  slug: string,
  names?: readonly string[],
): boolean {
  if (!modeGroupNames(mode).has('mcp')) return false;
  return modeListsMcpServer(mode, slug, names);
}

/** True when the mode's `allowedMcpServers` (if any) keeps the browser tools (lists `playwright`). */
export function modeAllowsBrowserTools(mode: Pick<ModeConfig, 'allowedMcpServers'>): boolean {
  return modeListsMcpServer(mode, BROWSER_MCP_SERVER_NAME);
}

/** True for this app's browser tools (`browser_tool`, `browser_request_takeover`, …). */
export function isBrowserAppTool(toolName: string): boolean {
  return appToolName(toolName).startsWith('browser_');
}

/** App tools that reach one MCP server, named by their `sourceSlug` input (resources and prompts). */
export const SOURCE_SLUG_APP_TOOLS: ReadonlySet<string> = new Set([
  'source_list_resources', 'source_read_resource', 'source_list_prompts', 'source_get_prompt',
]);

/** The MCP server an app tool call reaches through its `sourceSlug` input, if it is one of those. */
export function sourceSlugOfAppToolCall(toolName: string, input: Record<string, unknown>): string | null {
  if (!SOURCE_SLUG_APP_TOOLS.has(appToolName(toolName))) return null;
  const slug = input.sourceSlug;
  return typeof slug === 'string' && slug.trim() ? slug.trim() : null;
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
  memory: ['memory_read', 'project_memory_append'],
  skill: ['Skill'],
};

/** This app's names for a Coding Agent tool name (`execute_command` → Bash, PowerShell), if it is one. */
export function codingAgentToolAliases(name: string): readonly string[] | undefined {
  return CODING_AGENT_TOOL_NAMES[name.trim().toLowerCase()];
}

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
    if (aliases?.some(alias => alias.toLowerCase() === target || (appName !== undefined && alias.toLowerCase() === appName))) return true;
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
export function isToolOfferedInMode(mode: ModeConfig, toolName: string, serverNames?: McpServerNamesLookup): boolean {
  if (mode.disallowedTools && toolInModeList(toolName, mode.disallowedTools)) return false;
  if (PLANNING_ONLY_APP_TOOLS.has(appToolName(toolName))) return isPlanningModeSlug(mode.slug);
  if (SPEC_ONLY_APP_TOOLS.has(appToolName(toolName))) return mode.slug === SPEC_MODE_SLUG;
  if (COORDINATOR_ONLY_APP_TOOLS.has(appToolName(toolName))) return mode.slug === COORDINATOR_MODE_SLUG;
  if (DELEGATION_APP_TOOLS.has(appToolName(toolName)) && mode.slug === EXPLORE_MODE_SLUG) return false;
  if (ARTIFACT_WRITE_APP_TOOLS.has(appToolName(toolName)) && mode.slug === EXPLORE_MODE_SLUG) return false;
  // Coordinator mode: only the app tools it is meant to have, whatever group they are in.
  if (mode.slug === COORDINATOR_MODE_SLUG && isAppServerTool(toolName) && !COORDINATOR_APP_TOOLS.has(appToolName(toolName))) return false;
  const cls = classifyModeTool(toolName);
  if (cls === 'always') {
    // A mode that names its tools keeps an always-available tool only when it names it, except
    // finishing, asking the person, the to-do list, plans and the project tools (Coding Agent
    // `agentAllowsTool` and `KEPT_WITHOUT_LISTING`): delegation and mode switches go unless named.
    if (mode.tools && !KEPT_WITHOUT_LISTING.has(appToolName(toolName))) return toolInModeList(toolName, mode.tools);
    return true;
  }
  const groups = modeGroupNames(mode);
  const allowed = cls === 'unknown' ? modeHasEveryGroup(mode) : groups.has(cls);
  if (!allowed) return false;
  if (cls === 'mcp') {
    // A mode limited to some MCP servers (`allowedMcpServers`, MCP-10) is offered only their
    // tools, and the browser only when it lists `playwright`
    const slug = sourceSlugOfTool(toolName);
    if (slug && !isMcpServerAllowedInMode(mode, slug, serverNames?.(slug))) return false;
    // and no browser in the modes that neither test nor build UI (Coding Agent `BROWSERLESS_MODES`)
    if (!slug && isBrowserAppTool(toolName) && (!modeAllowsBrowserTools(mode) || !modeAllowsBrowser(mode.slug))) return false;
  }
  if (mode.tools && !toolInModeList(toolName, mode.tools)) return false;
  return true;
}

/**
 * Claude built-ins (and app tools) a mode leaves out: added to the query's `disallowedTools`.
 * `sessionToolNames`: every app tool the session has (session-tools-core's names), so a mode that
 * leaves out more of them than the groups do (Coordinator) is not offered those either.
 */
export function claudeDisallowedToolsForMode(mode: ModeConfig, sessionToolNames: Iterable<string> = []): string[] {
  const names = [...new Set([
    ...Object.values(CLAUDE_GROUP_TOOLS).flat(),
    ...[...Object.values(APP_GROUP_TOOLS).flat(), ...PLANNING_ONLY_APP_TOOLS, ...SPEC_ONLY_APP_TOOLS, ...COORDINATOR_ONLY_APP_TOOLS, ...DELEGATION_APP_TOOLS, ...ARTIFACT_WRITE_APP_TOOLS, ...sessionToolNames].map(name => `mcp__session__${name}`),
    'Task', 'Agent', 'TodoWrite', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'ListAgents', 'ReportFindings', ...CLAUDE_OTHER_TOOLS,
  ])];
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
