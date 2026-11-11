/**
 * Tool categories and tool-name patterns.
 *
 * Shared by custom agents (`tools` allow-lists, E9-7) and hooks (Pre/Post Tool
 * Use matchers, E7-2). A pattern is one of:
 *
 * - a category: `read`, `write`, `shell`, `web`, `spec`
 * - `@mcp` (any tool of an MCP source), `@<source>` (tools of one source,
 *   e.g. `@github`), `@builtin` (any tool that is not from an MCP source)
 * - `*` (every tool)
 * - a tool name, optionally with `*` wildcards (`Bash`, `mcp__github__*`).
 *   Tool names compare case-insensitively, and Pi's lowercase names (`bash`,
 *   `read`) match their PascalCase forms.
 *
 * Browser-safe: no Node dependencies.
 */

export type ToolCategory = 'read' | 'write' | 'shell' | 'web' | 'spec';

export const TOOL_CATEGORIES: readonly ToolCategory[] = ['read', 'write', 'shell', 'web', 'spec'];

const READ_TOOLS = new Set(['read', 'glob', 'grep', 'find', 'ls', 'notebookread', 'lsp']);
const WRITE_TOOLS = new Set(['write', 'edit', 'multiedit', 'notebookedit']);
const SHELL_TOOLS = new Set(['bash', 'killshell', 'bashoutput', 'powershell', 'taskstop']);
const WEB_TOOLS = new Set(['webfetch', 'websearch', 'browser_tool', 'browser_request_takeover', 'browser_handle_dialog']);

/** MCP servers built into the app (their tools count as built-in, not `@mcp`). */
/** `tool_script`: the server of Call MCP tools as code (MCP-09, tool-script/names.ts). */
const BUILT_IN_MCP_SERVERS = new Set(['session', 'workspace', 'tool_script']);

/** `mcp__<server>__<tool>` → `{ server, tool }`, else null. */
export function parseMcpToolName(toolName: string): { server: string; tool: string } | null {
  const match = /^mcp__([^_].*?)__(.+)$/.exec(toolName);
  if (!match) return null;
  return { server: match[1]!, tool: match[2]! };
}

/** The tool's own name without an MCP/session prefix, lowercased. */
function bareName(toolName: string): string {
  const mcp = parseMcpToolName(toolName);
  const base = mcp && BUILT_IN_MCP_SERVERS.has(mcp.server) ? mcp.tool : toolName;
  return base.replace(/^session__/, '').toLowerCase();
}

/** True for tools of a user MCP source (not the app's own session tools). */
export function isMcpSourceTool(toolName: string): boolean {
  const mcp = parseMcpToolName(toolName);
  return !!mcp && !BUILT_IN_MCP_SERVERS.has(mcp.server);
}

/** Categories a tool belongs to (usually zero or one). */
export function getToolCategories(toolName: string): ToolCategory[] {
  const name = bareName(toolName);
  const categories: ToolCategory[] = [];
  if (READ_TOOLS.has(name)) categories.push('read');
  if (WRITE_TOOLS.has(name)) categories.push('write');
  if (SHELL_TOOLS.has(name)) categories.push('shell');
  if (WEB_TOOLS.has(name) || /(?:^|__)browser_/.test(name)) categories.push('web');
  // The app's spec tools (`spec_*`, `*_spec`, `*_specs_*`)
  if (!isMcpSourceTool(toolName) && /(?:^|_)specs?(?:_|$)/.test(name)) categories.push('spec');
  return categories;
}

function wildcardToRegex(pattern: string): RegExp {
  const source = pattern
    .split('*')
    .map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${source}$`, 'i');
}

/** True when `toolName` matches one pattern (see the module comment for the syntax). */
export function toolMatchesPattern(toolName: string, rawPattern: string): boolean {
  const pattern = rawPattern.trim();
  if (!pattern) return false;
  if (pattern === '*') return true;

  const lower = pattern.toLowerCase();
  if ((TOOL_CATEGORIES as readonly string[]).includes(lower)) {
    return getToolCategories(toolName).includes(lower as ToolCategory);
  }
  if (lower === '@mcp') return isMcpSourceTool(toolName);
  if (lower === '@builtin') return !isMcpSourceTool(toolName);
  if (lower.startsWith('@')) {
    const mcp = parseMcpToolName(toolName);
    const server = lower.slice(1);
    // `@github` and `@github/create_issue` (Kiro's form for one tool of a server)
    const [serverPart, toolPart] = server.split('/', 2) as [string, string | undefined];
    if (!mcp || mcp.server.toLowerCase() !== serverPart) return false;
    return toolPart ? wildcardToRegex(toolPart).test(mcp.tool) : true;
  }

  const regex = wildcardToRegex(pattern);
  if (regex.test(toolName)) return true;
  // Built-in session tools match by their bare name too (`spawn_session`)
  return regex.test(bareName(toolName));
}

/** True when `toolName` matches any of `patterns`. */
export function toolMatchesAnyPattern(toolName: string, patterns: readonly string[]): boolean {
  return patterns.some(pattern => toolMatchesPattern(toolName, pattern));
}
