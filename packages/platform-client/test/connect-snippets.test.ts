/**
 * HND-04: the snippet model (`src/connect-snippets.ts`). The guide's snippet blocks are compared with this output by
 * platform-api's doc test, and the verification record with the guide's table by its own test (HND-04 M3).
 */
import { describe, expect, test } from 'bun:test'
import en from '../../shared/src/i18n/locales/en.json' with { type: 'json' }
import {
  CODING_CLIENTS,
  CONNECT_SERVER_NAME,
  CONNECT_TOKEN_ENV,
  CONNECT_VERIFICATIONS,
  CURSOR_TOKEN_ENV,
  REQUIRED_CODING_CLIENTS,
  connectSnippets,
  hasTokenForm,
  latestVerification,
  mcpUrlProblem,
  verificationProblems,
  type ConnectAuth,
  type ConnectVerification,
} from '../src/connect-snippets.ts'

const URL_ = 'https://cloud.example.com/mcp'
const AUTHS: ConnectAuth[] = ['oauth', 'token']
const strings = en as Record<string, string>

function row(over: Partial<ConnectVerification> = {}): ConnectVerification {
  return {
    client: 'claude-code',
    version: '2.1.316',
    os: 'Ubuntu 24.04',
    date: '2026-12-03',
    signIn: 'oauth',
    steps: { signIn: 'pass', toolsListed: 'pass', listWorkItems: 'pass', updateStatus: 'pass' },
    historyShows: 'MCP',
    checkedBy: 'dev6',
    notes: '',
    ...over,
  }
}

describe('connectSnippets', () => {
  test('every client has an OAuth snippet, required clients first, and the token form where its docs show one', () => {
    const oauth = connectSnippets({ mcpUrl: URL_, auth: 'oauth' })
    expect(oauth.map((s) => s.client)).toEqual([...CODING_CLIENTS])
    expect(oauth.slice(0, REQUIRED_CODING_CLIENTS.length).map((s) => s.client)).toEqual([...REQUIRED_CODING_CLIENTS])
    expect(oauth.filter((s) => s.required).map((s) => s.client)).toEqual([...REQUIRED_CODING_CLIENTS])
    const token = connectSnippets({ mcpUrl: URL_, auth: 'token' })
    expect(token.map((s) => s.client)).toEqual(CODING_CLIENTS.filter(hasTokenForm))
    // every required client has a token form
    for (const client of REQUIRED_CODING_CLIENTS) expect(hasTokenForm(client)).toBe(true)
  })

  test('the URL and the server name are filled in', () => {
    for (const auth of AUTHS) {
      for (const s of connectSnippets({ mcpUrl: URL_, auth })) {
        expect(s.text).toContain(URL_)
        expect(s.text).toContain(CONNECT_SERVER_NAME)
        expect(s.signIn).toBe(auth)
      }
      for (const s of connectSnippets({ mcpUrl: 'http://localhost:5180/mcp', serverName: 'acme-specs', auth })) {
        expect(s.text).toContain('http://localhost:5180/mcp')
        expect(s.text).toContain('acme-specs')
        expect(s.text).not.toContain(CONNECT_SERVER_NAME)
      }
    }
  })

  test("no snippet holds a token; every token form reads its variable (NEXGILE_TOKEN, Cursor's NEXGILE_MCP_AUTH) from the environment and the OAuth forms read none", () => {
    for (const auth of AUTHS) {
      for (const s of connectSnippets({ mcpUrl: URL_, auth })) {
        expect(s.text).not.toMatch(/\b(ngp|ngs|ngat)_[A-Za-z0-9]/)
        expect(s.text).not.toMatch(/Bearer [A-Za-z0-9]/)
        if (auth === 'token') {
          expect(s.tokenEnv).toBe(s.client === 'cursor' ? CURSOR_TOKEN_ENV : CONNECT_TOKEN_ENV)
          expect(s.text).toContain(s.tokenEnv ?? 'no tokenEnv')
        } else {
          expect(s.text).not.toMatch(/Authorization|bearer|NEXGILE_TOKEN|NEXGILE_MCP_AUTH/i)
          expect(s).not.toHaveProperty('tokenEnv')
        }
      }
    }
  })

  test('JSON snippets parse as JSON and TOML snippets with Bun’s TOML parser, to the same URL', () => {
    for (const auth of AUTHS) {
      for (const s of connectSnippets({ mcpUrl: URL_, auth })) {
        if (s.format === 'json') {
          const parsed = JSON.parse(s.text) as Record<string, Record<string, Record<string, unknown>>>
          const servers = parsed.mcpServers ?? parsed.context_servers
          expect(Object.keys(servers!)).toEqual([CONNECT_SERVER_NAME])
          const entry = servers![CONNECT_SERVER_NAME]!
          expect(entry.url ?? entry.serverUrl).toBe(URL_)
        } else if (s.format === 'toml') {
          const parsed = Bun.TOML.parse(s.text) as { mcp_servers: Record<string, Record<string, string>> }
          const entry = parsed.mcp_servers[CONNECT_SERVER_NAME]!
          expect(entry.url).toBe(URL_)
          if (auth === 'token') expect(entry.bearer_token_env_var).toBe(CONNECT_TOKEN_ENV)
          else expect(entry.oauth_resource).toBe(URL_)
        } else {
          expect(s.format).toBe('shell')
          expect(s.text.split(' ').slice(-2)).toEqual([CONNECT_SERVER_NAME, URL_])
        }
      }
    }
  })

  test('every client has steps, each an en.json string, ending with the test prompt', () => {
    for (const auth of AUTHS) {
      for (const s of connectSnippets({ mcpUrl: URL_, auth })) {
        expect(s.steps.length).toBeGreaterThan(1)
        for (const key of s.steps) {
          expect(key.startsWith('specs.connectAgent.steps.')).toBe(true)
          expect(strings[key]).toBeString()
        }
        expect(s.steps.at(-1)).toBe('specs.connectAgent.steps.testPrompt')
        // Cursor's own step says why its variable has another name
        if (auth === 'token') expect(s.steps[0]).toBe(s.client === 'cursor' ? 'specs.connectAgent.steps.cursor.exportToken' : 'specs.connectAgent.steps.exportToken')
        if (auth === 'token') expect(strings[s.steps[0]!]).toContain('{{env}}')
        // a step that names the file has a file to name
        const usesPath = s.steps.some((key) => strings[key]!.includes('{{path}}'))
        if (usesPath) expect(s.placement.path).toBeString()
        expect(s.docsUrl).toMatch(/^https:\/\//)
      }
    }
  })

  test('a URL that cannot go in a snippet is refused, and so is a bad server name', () => {
    expect(mcpUrlProblem(URL_)).toBeNull()
    expect(mcpUrlProblem('http://localhost:5180/mcp')).toBeNull()
    expect(mcpUrlProblem('cloud.example.com/mcp')).toBe('not a URL')
    expect(mcpUrlProblem('ftp://cloud.example.com/mcp')).toBe('not http(s)')
    expect(mcpUrlProblem('https://ana:secret@cloud.example.com/mcp')).toBe('holds credentials')
    expect(mcpUrlProblem('https://cloud.example.com/')).toBe('does not end in /mcp')
    expect(mcpUrlProblem('https://cloud.example.com/mcp?x=1')).toBe('does not end in /mcp')
    expect(mcpUrlProblem('https://CLOUD.example.com/mcp')).toBe('not in its normal form')
    expect(() => connectSnippets({ mcpUrl: 'https://cloud.example.com/api', auth: 'oauth' })).toThrow('does not end in /mcp')
    expect(() => connectSnippets({ mcpUrl: URL_, serverName: 'Nexgile Specs', auth: 'oauth' })).toThrow('server name')
    expect(() => connectSnippets({ mcpUrl: URL_, serverName: 'x"; rm -rf ~', auth: 'oauth' })).toThrow('server name')
  })
})

describe('verification record', () => {
  test('the record in the package is whole', () => {
    expect(verificationProblems(CONNECT_VERIFICATIONS)).toEqual([])
  })

  test('a row with a wrong field is reported', () => {
    expect(verificationProblems([row(), { ...row({ client: 'emacs' as never, date: '3 Dec' }), extra: 1 }])).toEqual([
      'row 2: unknown field extra',
      'row 2: unknown client "emacs"',
      'row 2: date is not YYYY-MM-DD',
    ])
    expect(verificationProblems([row({ steps: { signIn: 'ok' } as never, checkedBy: ' ' })])).toEqual([
      'row 1: checkedBy is empty',
      'row 1: steps.signIn is not pass, fail or not tried',
      'row 1: steps.toolsListed is not pass, fail or not tried',
      'row 1: steps.listWorkItems is not pass, fail or not tried',
      'row 1: steps.updateStatus is not pass, fail or not tried',
    ])
  })

  test('a client is proposed until a row passes every step; verified names its newest passing row of the last 90 days', () => {
    const failed = row({ steps: { signIn: 'pass', toolsListed: 'pass', listWorkItems: 'pass', updateStatus: 'not tried' } })
    const older = row({ version: '2.1.300', date: '2026-10-01' })
    const newer = row({ version: '2.1.316', date: '2026-12-03', os: 'macOS 15' })
    const token = row({ signIn: 'token', date: '2026-12-04' })
    expect(latestVerification('claude-code', undefined, [failed])).toBeNull()
    expect(latestVerification('claude-code', undefined, [older, newer, token])).toEqual(token)
    expect(latestVerification('claude-code', 'oauth', [older, newer, token])).toEqual(newer)
    expect(latestVerification('cursor', undefined, [older, newer])).toBeNull()

    const at = (today: string, rows: ConnectVerification[], auth: ConnectAuth = 'oauth') => connectSnippets({ mcpUrl: URL_, auth, today, rows }).find((s) => s.client === 'claude-code')!
    expect(at('2026-12-05', [failed])).toMatchObject({ proposed: true })
    expect(at('2026-12-05', [failed]).verified).toBeUndefined()
    expect(at('2026-12-05', [older, newer])).toMatchObject({ proposed: false, verified: { version: '2.1.316', os: 'macOS 15', date: '2026-12-03' } })
    // only a token row: the OAuth snippet is no longer proposed but not verified with OAuth
    expect(at('2026-12-05', [token])).toMatchObject({ proposed: false })
    expect(at('2026-12-05', [token]).verified).toBeUndefined()
    expect(at('2026-12-05', [token], 'token').verified).toEqual({ version: '2.1.316', os: 'Ubuntu 24.04', date: '2026-12-04' })
    // 90 days on it still counts, 91 days on it reads "Not verified yet" again
    expect(at('2027-03-03', [newer]).verified?.date).toBe('2026-12-03')
    expect(at('2027-03-04', [newer]).verified).toBeUndefined()
    expect(at('2027-03-04', [newer]).proposed).toBe(false)
  })
})
