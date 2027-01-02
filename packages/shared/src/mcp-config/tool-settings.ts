/**
 * MCP tool settings (MCP-09), on the MCP Servers page under Enable MCP Servers:
 *
 * - **Load tools when needed** (`mcpToolSearch`: `auto` | `on` | `off`, default `auto`):
 *   MCP servers' tools are left out of each request and the model loads the ones it needs with a
 *   search tool. Claude uses the CLI's own tool search (`ENABLE_TOOL_SEARCH`), Pi its
 *   `tool_search` tool with the MCP tools registered `deferred`. Auto does this only when the
 *   tools would take more than a tenth of the model's context, and leaves the tools of a server
 *   the session is for alone (`alwaysLoad`, the Specs agent's source) up to a quarter of it.
 * - **Call MCP tools as code** (`mcpToolScripting`, default off): the model gets one
 *   `run_tool_script` tool instead of the MCP tools, and calls them from a script
 *   (agent/tool-script/).
 * - **Enable MCP Server Creation** (`mcpServerCreation`, default off): the system prompt
 *   carries instructions for building a new MCP server (prompts/mcp-server-creation.ts).
 *
 * All three live in config.json, read on hot paths (every turn, every prompt build), so the
 * value is cached until config.json's modification time changes. The setter lives in
 * config/storage/preferences.ts (`setMcpToolSettings`), so this module does not import the
 * config store.
 */

import { readFileSync, statSync } from '../utils/guarded-fs.ts'
import { join } from 'node:path'
import { resolveConfigDir } from '../config/paths.ts'

export type McpToolSearchMode = 'auto' | 'on' | 'off'

export const MCP_TOOL_SEARCH_MODES: readonly McpToolSearchMode[] = ['auto', 'on', 'off']

export interface McpToolSettings {
  /** Load tools when needed: Auto, Always (`on`) or Never (`off`). */
  toolSearch: McpToolSearchMode
  /** Call MCP tools as code. */
  toolScripting: boolean
  /** Enable MCP Server Creation. */
  serverCreation: boolean
}

export const DEFAULT_MCP_TOOL_SETTINGS: Readonly<McpToolSettings> = Object.freeze({
  toolSearch: 'auto',
  toolScripting: false,
  serverCreation: false,
})

/** Auto turns tool search on when the MCP tools would take more than this share of the context. */
export const MCP_TOOL_SEARCH_AUTO_SHARE = 0.1

export function isMcpToolSearchMode(value: unknown): value is McpToolSearchMode {
  return typeof value === 'string' && (MCP_TOOL_SEARCH_MODES as readonly string[]).includes(value)
}

/** The settings in a config.json object (unknown or invalid values fall back to the defaults). */
export function mcpToolSettingsOf(raw: unknown): McpToolSettings {
  const config = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  return {
    toolSearch: isMcpToolSearchMode(config.mcpToolSearch) ? config.mcpToolSearch : DEFAULT_MCP_TOOL_SETTINGS.toolSearch,
    toolScripting: config.mcpToolScripting === true,
    serverCreation: config.mcpServerCreation === true,
  }
}

let cache: { path: string; mtimeMs: number; size: number; settings: McpToolSettings } | null = null

/** The MCP tool settings from config.json. */
export function getMcpToolSettings(configDir: string = resolveConfigDir()): McpToolSettings {
  const path = join(configDir, 'config.json')
  let stat: { mtimeMs: number; size: number }
  try {
    stat = statSync(path)
  } catch {
    return { ...DEFAULT_MCP_TOOL_SETTINGS }
  }
  if (cache && cache.path === path && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return { ...cache.settings }
  let settings: McpToolSettings = { ...DEFAULT_MCP_TOOL_SETTINGS }
  try {
    settings = mcpToolSettingsOf(JSON.parse(readFileSync(path, 'utf-8')))
  } catch {
    // A config.json being written or broken keeps the defaults
  }
  cache = { path, mtimeMs: stat.mtimeMs, size: stat.size, settings }
  return { ...settings }
}

/** Forget the cached value (after this process wrote config.json within the same mtime tick). */
export function resetMcpToolSettingsCache(): void {
  cache = null
}

/**
 * The same share for a server whose tools the session is for (`McpServerSettings.alwaysLoad`): Auto keeps them declared
 * until they would leave the model too little room.
 */
export const MCP_ALWAYS_LOAD_SHARE = 0.25

/** Rough token count of tool definitions (characters / 4), as the Auto threshold measures them. */
export function estimateToolDefinitionTokens(tools: ReadonlyArray<{ name: string; description?: string; inputSchema?: unknown }>): number {
  let chars = 0
  for (const tool of tools) {
    chars += tool.name.length + (tool.description?.length ?? 0) + JSON.stringify(tool.inputSchema ?? {}).length
  }
  return Math.ceil(chars / 4)
}

/**
 * Whether tool search defers the MCP tools: always with `on`, never with `off`, and with `auto`
 * when their definitions would take more than a tenth of the context window (unknown window:
 * 200,000 tokens); `share` is another share than a tenth.
 */
export function shouldDeferMcpTools(
  mode: McpToolSearchMode,
  toolTokens: number,
  contextWindow: number | undefined,
  share: number = MCP_TOOL_SEARCH_AUTO_SHARE,
): boolean {
  if (mode === 'on') return toolTokens > 0
  if (mode === 'off') return false
  const window = contextWindow && contextWindow > 0 ? contextWindow : 200_000
  return toolTokens > window * share
}

/**
 * Nexgile's own tools (about 32,000 tokens in a Code chat) may take up to this share of the model's window. Above it, a
 * model with a small window (one of the person's own server, often 32,000 to 64,000 tokens) had no room left for an
 * answer (#1258): it gets `SMALL_WINDOW_TOOLS` declared and finds the others with `tool_search`. This is not a setting:
 * "Load tools when needed" is about the tools of MCP servers.
 */
export const OWN_TOOLS_WINDOW_SHARE = 1 / 3

/** What the engine keeps free for an answer in a window that is not small: a chat is shortened before it reaches this. */
const KEPT_FOR_AN_ANSWER = 16_384

/** The two fields that the engine adds to each tool, `_displayName` and `_intent` (`craft-metadata-schema.ts` there). */
const TOKENS_OF_ADDED_FIELDS = 54

/**
 * Whether a model finds Nexgile's own tools with `tool_search` but the few it needs most. The share counts of what a chat
 * can use: with 100,000 tokens, the tools and the instructions took 50,000 and the next shortening came with almost every
 * long file that the agent read (#2305).
 */
export const shouldDeferOwnTools = (tools: Parameters<typeof estimateToolDefinitionTokens>[0], contextWindow: number | undefined): boolean =>
  shouldDeferMcpTools('auto', estimateToolDefinitionTokens(tools) + tools.length * TOKENS_OF_ADDED_FIELDS, contextWindow && contextWindow >= SMALL_CONTEXT_WINDOW ? contextWindow - KEPT_FOR_AN_ANSWER : contextWindow, OWN_TOOLS_WINDOW_SHARE)

/** Below this window the instructions leave out what is about tools that are not declared, and `tool_search` loads less. */
export const SMALL_CONTEXT_WINDOW = 65_536

/** The own tools that a chat cannot go on without: a plan to agree on, a question, the end, the mode, a thread's report. */
export const SMALL_WINDOW_TOOLS: ReadonlySet<string> = new Set([
  'SubmitPlan', 'plan_exit', 'switch_mode', 'ask_followup_question', 'attempt_completion', 'report_to_project',
])
