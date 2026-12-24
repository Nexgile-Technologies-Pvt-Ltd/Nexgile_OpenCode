/** Types of mcp.json files and install links (#69), safe to import from the renderer. */

export type McpConfigScope = 'user' | 'workspace'

export interface McpInstallPreview {
  ok: boolean
  error?: string
  name?: string
  /** Local servers run `command args…` on this computer; remote ones connect to `url`. */
  kind?: 'local' | 'remote'
  command?: string
  args?: string[]
  /** Names only: values can be secrets. */
  envNames?: string[]
  url?: string
  transport?: 'http' | 'sse'
  headerNames?: string[]
  /** The JSON the server is written to mcp.json as. */
  json?: string
  /** Scopes whose mcp.json already has a server of this name (installing replaces it). */
  existsIn?: McpConfigScope[]
  /** Security scan of the entry (same checks as plugin installs). */
  findings?: Array<{ severity: string; message: string; excerpt?: string }>
  userPath?: string
  workspacePath?: string
}

export type McpInstallResult =
  | { ok: true; scope: McpConfigScope; path: string; replaced: boolean; sourceSlug?: string }
  | { ok: false; error: string }

/** A project folder's MCP approval state (MCP-03). */
export type ProjectMcpReviewStatus = 'none' | 'pending' | 'approved' | 'disabled'

/** One server a project file declares, as the review dialog shows it (no secret values). */
export interface ProjectMcpReviewServer {
  name: string
  /** Declaring file, relative to the folder, e.g. `.cursor/mcp.json`. */
  file: string
  /** The tool that file belongs to (Nexgile Code, Claude Code, Cursor, Kiro). */
  tool: string
  readOnly: boolean
  /** Local servers run `command args…` on this computer; remote ones connect to `url`. */
  kind: 'local' | 'remote'
  command?: string
  args?: string[]
  envNames?: string[]
  url?: string
  transport?: 'http' | 'sse'
  headerNames?: string[]
  /** The variables its `${NAME}` references read: the server is given their values once each is approved. */
  variables?: string[]
  /** Tools the file marks Always allow (inert until approved). */
  alwaysAllow?: string[]
  disabled?: boolean
  /** Its source in Sources, when synced. */
  sourceSlug?: string
}

export interface ProjectMcpReview {
  projectRoot: string
  status: ProjectMcpReviewStatus
  /** Changes whenever what the files declare changes (a new review is due). */
  hash: string
  servers: ProjectMcpReviewServer[]
  /** Problems in the files (path: message). */
  errors: string[]
  /** `.nexgile/mcp.json` of the folder (the file the app edits). */
  editablePath: string
}
