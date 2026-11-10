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
  toolCount: number
  promptCount: number
  /** The failure behind `disconnected` (the transport's own words). */
  error?: string
  /** Sessions running it now (0 when only the page started it). */
  sessionCount: number
  /** When the tool list was cached (epoch ms). */
  cachedAt?: number
}

export interface McpServersView {
  /** Enable MCP Servers (config.json `mcpEnabled`). */
  enabled: boolean
  servers: McpServerRow[]
  /** `~/.nexgile/mcp.json` */
  userConfigPath: string
  /** The project folder Edit Project MCP opens (`<folder>/.nexgile/mcp.json`). */
  projectRoot: string
  projectConfigPath: string
}

/** Outcome of a row or page action. */
export type McpServerActionResult = { ok: true } | { ok: false; error: string }
