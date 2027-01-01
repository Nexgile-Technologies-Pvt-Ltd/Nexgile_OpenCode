/**
 * HND-04, the stand-in for the Cursor and VS Code rows moved to #580 (Aryan's 9 Dec rule): both clients' snippets from
 * `connectSnippets()` follow each client's documented configuration format, as read on 2026-12-10.
 *
 * Cursor (https://cursor.com/docs/mcp, which redirects to https://docs.grok.com/build/agents-window/mcp):
 * - a project's servers are in `.cursor/mcp.json`, under a top-level `mcpServers`;
 * - a remote (Streamable HTTP or SSE) server has `url` and optional `headers` (and `auth` for a static OAuth client);
 *   `type` is listed for STDIO servers only;
 * - interpolation works in `command`, `args`, `env`, `url` and `headers`, with `${env:NAME}`, `${userHome}`,
 *   `${workspaceFolder}`, `${workspaceFolderBasename}`, `${pathSeparator}` and `${/}`;
 * - known issue (staff reply of 2026-12-04, forum topic 179948): a NAME ending in `_TOKEN`, `_KEY` or `_SECRET` is not
 *   passed, and the placeholder is sent as it is.
 *
 * VS Code with GitHub Copilot (https://code.visualstudio.com/docs/agents/reference/mcp-configuration):
 * - the portable files, recommended for new Copilot setups, are the workspace-root `.mcp.json` and the user's
 *   `mcp-config.json`, both with a top-level `mcpServers`;
 * - an HTTP server has `type: "http"` (or `"sse"`), `url` and optional `headers`;
 * - a variable is `${NAME}` (or `${NAME:-default}` for a non-secret default) and "HTTP servers can use them in header
 *   values"; `${input:…}` and `${env:NAME}` belong to the editor's own `.vscode/mcp.json` and are not supported in the
 *   portable files; the nested `oauth` object is the editor format's too (portable files use a flat `oauthClientId`).
 *
 * Neither snippet may hold a token: the token form reads one from the environment.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { connectSnippets, CONNECT_TOKEN_ENV, CURSOR_TOKEN_ENV, type ConnectAuth, type ConnectSnippet } from '../src/connect-snippets.ts'

const MCP_URL = 'https://cloud.example.com/mcp'

const snippetOf = (client: ConnectSnippet['client'], auth: ConnectAuth): ConnectSnippet => {
  const found = connectSnippets({ mcpUrl: MCP_URL, auth }).find(s => s.client === client)
  if (!found) throw new Error(`no ${auth} snippet for ${client}`)
  return found
}

/** The one server entry of a snippet's `mcpServers`, after checking the file has nothing else at the top. */
function serverOf(snippet: ConnectSnippet): Record<string, unknown> {
  expect(snippet.format).toBe('json')
  const file = JSON.parse(snippet.text) as Record<string, unknown>
  expect(Object.keys(file)).toEqual(['mcpServers'])
  const servers = file.mcpServers as Record<string, Record<string, unknown>>
  expect(Object.keys(servers)).toEqual(['nexgile-specs'])
  return servers['nexgile-specs']!
}

/** Every `${…}` placeholder in the entry's string values. */
function placeholders(entry: Record<string, unknown>): string[] {
  return [...JSON.stringify(entry).matchAll(/\$\{([^}]*)\}/g)].map(m => m[1]!)
}

const LOOKS_LIKE_A_TOKEN = /ng[ps]_[A-Za-z0-9_-]{10,}|ngat_[A-Za-z0-9_-]{10,}|Bearer (?!\$\{)/

describe("Cursor's documented format", () => {
  const CURSOR_FIELDS = ['url', 'headers', 'auth']
  const CURSOR_VARIABLES = /^(env:[A-Za-z_][A-Za-z0-9_]*|userHome|workspaceFolder|workspaceFolderBasename|pathSeparator|\/)$/

  for (const auth of ['oauth', 'token'] as const) {
    test(`${auth}: .cursor/mcp.json in the project, mcpServers with a remote server's url (and headers), no type`, () => {
      const snippet = snippetOf('cursor', auth)
      expect(snippet.placement).toEqual({ scope: 'project', path: '.cursor/mcp.json' })
      const entry = serverOf(snippet)
      expect(Object.keys(entry).every(k => CURSOR_FIELDS.includes(k))).toBe(true)
      expect(entry.url).toBe(MCP_URL)
      expect(entry).not.toHaveProperty('type')
      expect(snippet.text).not.toMatch(LOOKS_LIKE_A_TOKEN)
      for (const p of placeholders(entry)) expect(p).toMatch(CURSOR_VARIABLES)
    })
  }

  test('oauth: nothing but the url; Cursor signs in itself', () => {
    expect(serverOf(snippetOf('cursor', 'oauth'))).toEqual({ url: MCP_URL })
  })

  test("token: Authorization reads ${env:NAME}, and NAME does not end in _TOKEN, _KEY or _SECRET (Cursor's known issue)", () => {
    const snippet = snippetOf('cursor', 'token')
    const entry = serverOf(snippet)
    expect(entry.headers).toEqual({ Authorization: `Bearer \${env:${CURSOR_TOKEN_ENV}}` })
    expect(snippet.tokenEnv).toBe(CURSOR_TOKEN_ENV)
    expect(CURSOR_TOKEN_ENV).toMatch(/^[A-Z][A-Z0-9_]*$/)
    expect(CURSOR_TOKEN_ENV).not.toMatch(/_(TOKEN|KEY|SECRET)$/i)
    // the steps name the same variable, with Cursor's own reason
    expect(snippet.steps[0]).toBe('specs.connectAgent.steps.cursor.exportToken')
  })
})

describe("VS Code's documented format (the portable .mcp.json)", () => {
  const PORTABLE_HTTP_FIELDS = ['type', 'url', 'headers', 'tools', 'oauthClientId']

  for (const auth of ['oauth', 'token'] as const) {
    test(`${auth}: .mcp.json at the workspace root, mcpServers, type "http" and the url`, () => {
      const snippet = snippetOf('vscode-copilot', auth)
      expect(snippet.placement).toEqual({ scope: 'project', path: '.mcp.json' })
      const entry = serverOf(snippet)
      expect(Object.keys(entry).every(k => PORTABLE_HTTP_FIELDS.includes(k))).toBe(true)
      expect(entry.type).toBe('http')
      expect(entry.url).toBe(MCP_URL)
      // the editor format's nested oauth object and its ${input:…} / ${env:…} variables are not portable
      expect(entry).not.toHaveProperty('oauth')
      for (const p of placeholders(entry)) expect(p).toMatch(/^[A-Za-z_][A-Za-z0-9_]*$/)
      expect(snippet.text).not.toMatch(LOOKS_LIKE_A_TOKEN)
    })
  }

  test('oauth: type and url only; VS Code signs in itself', () => {
    expect(serverOf(snippetOf('vscode-copilot', 'oauth'))).toEqual({ type: 'http', url: MCP_URL })
  })

  test('token: Authorization reads the braced ${NAME} form in a header value', () => {
    const snippet = snippetOf('vscode-copilot', 'token')
    expect(serverOf(snippet).headers).toEqual({ Authorization: `Bearer \${${CONNECT_TOKEN_ENV}}` })
    expect(snippet.tokenEnv).toBe(CONNECT_TOKEN_ENV)
  })
})

describe('the guide for the company map (USE-8)', () => {
  const guide = readFileSync(join(import.meta.dir, '../../../docs/cloud/company-map-from-other-tools.md'), 'utf8')
  const lines = new Map([...guide.matchAll(/^\| ([^|]+) \| `([^`]+)` \| ([^|]+) \|$/gm)].map(([, tool, line, where]) => [tool!, { line: line!, where: where! }]))

  test('has one line for each tool, and each says what the page Connect a coding agent says', () => {
    for (const { displayName, format, text, client } of connectSnippets({ mcpUrl: 'https://app.example.com/mcp', auth: 'oauth' })) {
      const line = lines.get(displayName)?.line
      // its command writes the same two values into the file of the snippet
      if (client === 'codex-cli') expect(line).toBe('codex mcp add nexgile-specs --url https://app.example.com/mcp')
      else expect([displayName, line]).toEqual([displayName, format === 'json' ? JSON.stringify(JSON.parse(text)) : text])
    }
  })
})
