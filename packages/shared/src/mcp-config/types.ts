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
