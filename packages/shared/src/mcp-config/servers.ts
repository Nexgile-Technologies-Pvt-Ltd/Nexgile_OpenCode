/**
 * The MCP Servers page (MCP-04): what it shows for each MCP server. Browser-safe types only.
 *
 * Every MCP server is a workspace source of type `mcp` (from the user or workspace mcp.json,
 * a project folder's files, a plugin, the marketplace or Sources). A server runs inside the
 * sessions that use it (each session's MCP pool connects it when the session needs it) or,
 * after Start or Retry on the page, in the page's own connection. Its status is read from
 * those connections, its last failure and the tools it listed the last time it ran.
 */

/**
 * - `connected`: running in a session or started from the page
 * - `connecting`: starting
 * - `disconnected`: its last start failed (see `error`)
 * - `cached`: not running now; its tools are known from an earlier run and it starts when a
 *   session first needs it ("Tools cached; starts on first use")
 * - `not-started`: never ran, so its tools are unknown (Start lists them)
 * - `disabled`: switched off
 * - `pending-approval`: a project folder's server waiting for the folder's MCP review (MCP-03)
 * - `mcp-off`: Enable MCP Servers is off
 */
import type { McpToolSettings } from './tool-settings.ts'
export type McpServerStatus =
  | 'connected'
  | 'connecting'
  | 'disconnected'
  | 'cached'
  | 'not-started'
  | 'disabled'
  | 'pending-approval'
  | 'mcp-off'

/** Where a server is declared: decides the badge, Delete and what the switch writes. */
export type McpServerOrigin = 'user' | 'workspace' | 'project' | 'plugin' | 'claude-code' | 'source'

export interface McpServerRow {
  /** Source slug (the server's id in tool names, `mcp__<slug>__<tool>`). */
  slug: string
  name: string
  origin: McpServerOrigin
  /**
   * The declaring file for user, workspace and project servers (a project's path relative to
   * its folder, e.g. `.cursor/mcp.json`), the plugin's name for plugin servers.
   */
  originDetail?: string
  /** The tool a read-only project file belongs to (e.g. Cursor). */
  originTool?: string
  /** A project server's folder (its Review opens that folder's MCP review). */
  projectRoot?: string
  /** Nothing here writes the declaring file: no Delete; the switch only turns the source off. */
  readOnly: boolean
  /** Delete is offered (a plugin's or another tool's server is removed where it is declared). */
  deletable: boolean
  enabled: boolean
  status: McpServerStatus
  transport: 'stdio' | 'http' | 'sse'
  /** The host of a remote server, with the port that its address names: a cloud workspace's network rules may refuse either. */
  host?: string
  toolCount: number
  /** Tools offered to the model: `toolCount` less the ones left out of the prompt (MCP-05). */
  enabledToolCount: number
  promptCount: number
  /** The failure behind `disconnected` (the transport's own words). */
  error?: string
  /**
   * How Authenticate signs in to this server when it fails with a 401 (MCP-06): `oauth` runs
   * the source's sign-in in the browser, `token` asks for its access token. Absent for stdio
   * servers and `authType: none`, where signing in cannot help.
   */
  signIn?: McpServerSignIn
  /** Each person signs in to it with their own account (CTL-7): there is no sign-in for the workspace, and a chat connects it. */
  isOwnSignIn?: boolean
  /** Sessions running it now (0 when only the page started it). */
  sessionCount: number
  /** When the tool list was cached (epoch ms). */
  cachedAt?: number
}

export type McpServerSignIn = 'oauth' | 'token'

export interface McpServersView {
  /** Enable MCP Servers (config.json `mcpEnabled`). */
  enabled: boolean
  /** Load tools when needed, Call MCP tools as code, Enable MCP Server Creation (MCP-09). */
  toolSettings: McpToolSettings
  servers: McpServerRow[]
  /** `~/.nexgile-opencode/mcp.json` */
  userConfigPath: string
  /** The project folder Edit Project MCP opens (`<folder>/.nexgile/mcp.json`). */
  projectRoot: string
  projectConfigPath: string
  /** What is wrong in the mcp.json files read for this list ("<file>: Not valid JSON: …"); their servers are missing. A runner older than the page sends none. */
  fileErrors?: string[]
}

/**
 * More enabled MCP tools than this and the page warns "Too many tools enabled" (the Coding
 * Agent's `MAX_MCP_TOOLS_THRESHOLD`).
 */
export const MAX_MCP_TOOLS_THRESHOLD = 60

export interface EnabledMcpToolsCount {
  enabledToolCount: number
  enabledServerCount: number
}

/**
 * The tools the model is offered across the switched-on servers that run or start on first use
 * (`connected` or `cached`), as the Coding Agent's `countEnabledMcpTools` counts them.
 */
export function countEnabledMcpTools(servers: readonly McpServerRow[]): EnabledMcpToolsCount {
  let enabledServerCount = 0
  let enabledToolCount = 0
  for (const server of servers) {
    if (!server.enabled) continue
    if (server.status !== 'connected' && server.status !== 'cached') continue
    enabledServerCount++
    enabledToolCount += server.enabledToolCount
  }
  return { enabledToolCount, enabledServerCount }
}

/**
 * Whether the page shows "Too many tools enabled": over the threshold, unless Call MCP tools as
 * code (one script tool instead of the MCP tools) or Load tools when needed set to Always (the
 * tools are named, not sent) keeps them from reaching the model.
 */
export function isOverMcpToolsThreshold(count: EnabledMcpToolsCount, settings: Pick<McpToolSettings, 'toolScripting' | 'toolSearch'>): boolean {
  if (settings.toolScripting || settings.toolSearch === 'on') return false
  return count.enabledToolCount > MAX_MCP_TOOLS_THRESHOLD
}

/** Outcome of a row or page action. */
export type McpServerActionResult = { ok: true } | { ok: false; error: string }

// ============================================================
// Server detail (MCP-05): Tools, Resources and Logs tabs, Network Timeout
// ============================================================

/** What a timed-out tool call fails with (the reference's `serverError.timedOut`). */
export const MCP_TIMEOUT_MESSAGE = 'This server took too long to respond.'

/** Network Timeout choices in seconds: 15 s to 60 min, default 1 minute. */
export const MCP_TIMEOUT_OPTIONS = [15, 30, 60, 300, 600, 900, 1800, 3600] as const
export const MCP_DEFAULT_TIMEOUT_SECONDS = 60

export interface McpServerTool {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
  /** Offered to the model ("Toggle inclusion in prompt"). */
  enabledForPrompt: boolean
  /** Runs without asking (an `allow` rule for the tool). */
  alwaysAllow: boolean
}

export interface McpServerResource {
  /** A resource's `uri`, or a template's `uriTemplate`. */
  uri?: string
  uriTemplate?: string
  name?: string
  description?: string
  mimeType?: string
}

export interface McpServerLogEntry {
  timestamp: number
  level: 'debug' | 'info' | 'warn' | 'error'
  message: string
}

export interface McpServerDetail {
  slug: string
  /** The tools of the running server, else the ones it listed when it last ran. */
  tools: McpServerTool[]
  /** Resource templates then resources of the running server; null while it is not running. */
  resources: McpServerResource[] | null
  instructions?: string
  /** The server's output (stderr lines, connections, failures), newest first. */
  logs: McpServerLogEntry[]
  timeoutSeconds: number
  /**
   * Nothing here writes the declaring file (another tool's file, a plugin, Claude Code): the
   * prompt switches show the file's choice but cannot change it, and the timeout is not offered.
   */
  settingsReadOnly: boolean
}
