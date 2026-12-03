/**
 * HND-04 step 6: the guide `docs/specs/connect-coding-agents.md` shows the snippets `connectSnippets()` makes. Each
 * client has one section between `<!-- snippet:<client> -->` and `<!-- /snippet:<client> -->`, in the order of
 * `CODING_CLIENTS`, holding its OAuth block and then its token block (when it has one) for
 * `https://cloud.example.com/mcp`. When a snippet changes, copy the block this test expects into the guide.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CODING_CLIENTS, connectSnippets, type ConnectSnippet } from '@nexgile/platform-client/connect-snippets'

const REPO = join(import.meta.dir, '../../../../..')
const GUIDE = readFileSync(join(REPO, 'docs/specs/connect-coding-agents.md'), 'utf8')
const MCP_URL = 'https://cloud.example.com/mcp'
const FENCE: Record<ConnectSnippet['format'], string> = { json: 'json', toml: 'toml', shell: 'sh' }

/** The fenced blocks between a client's markers, with their language. */
function blocksOf(client: string): Array<{ lang: string; text: string }> | null {
  const start = GUIDE.indexOf(`<!-- snippet:${client} -->`)
  const end = GUIDE.indexOf(`<!-- /snippet:${client} -->`)
  if (start < 0 || end < start) return null
  const section = GUIDE.slice(start, end)
  return [...section.matchAll(/^```(\w*)\n([\s\S]*?)\n```$/gm)].map(m => ({ lang: m[1]!, text: m[2]! }))
}

describe('the guide shows the snippets connectSnippets() makes', () => {
  const oauth = connectSnippets({ mcpUrl: MCP_URL, auth: 'oauth' })
  const token = new Map(connectSnippets({ mcpUrl: MCP_URL, auth: 'token' }).map(s => [s.client, s]))

  test('one section per client, in the order of CODING_CLIENTS, and no other', () => {
    const marked = [...GUIDE.matchAll(/<!-- snippet:([a-z0-9-]+) -->/g)].map(m => m[1])
    expect(marked).toEqual([...CODING_CLIENTS])
    const closed = [...GUIDE.matchAll(/<!-- \/snippet:([a-z0-9-]+) -->/g)].map(m => m[1])
    expect(closed).toEqual([...CODING_CLIENTS])
  })

  for (const client of CODING_CLIENTS) {
    test(`${client}: the OAuth block, then the token block when the client has one`, () => {
      const want = [oauth.find(s => s.client === client)!, token.get(client)].filter((s): s is ConnectSnippet => s !== undefined)
      expect(blocksOf(client)).toEqual(want.map(s => ({ lang: FENCE[s.format], text: s.text.trimEnd() })))
    })
  }

  test('the guide holds no token, only the NEXGILE_TOKEN variable', () => {
    expect(GUIDE).not.toMatch(/ng[ps]_[A-Za-z0-9_-]{20,}/)
    expect(GUIDE).not.toMatch(/ngat_[A-Za-z0-9_-]{20,}/)
    expect(GUIDE).toContain('${NEXGILE_TOKEN}')
  })
})
