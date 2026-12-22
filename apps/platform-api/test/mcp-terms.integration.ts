/**
 * DSI-4 on PostgreSQL: `list_terms` and `propose_terms` through the Specs MCP server (HTTP, the MCP client). The chat's
 * agent reads the project's terms with the organisation's and the words the documents define in more than one way; what
 * it proposes waits in the list as `proposed`, under its person's name, and nothing reads it as agreed; a word that is
 * listed is left alone; a Commenter's agent and one of another organisation change nothing; with the kill switch
 * `specs.terms` off neither tool is listed. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../src/modules/oauth/internal-agent.ts'
import { createSpecsFixture, type SpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { createSpec } from '../src/specs/store.ts'
import { createTerm, listTerms, usableTerms } from '../src/specs/terms.ts'
import { BASE, orgsWorld, type OrgsWorld, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

let w: OrgsWorld
let f: SpecsFixture
let app: WorldApp
let flags: FlagService
const flagRows = staticFlagSource()
let A = ''
const run = Date.now().toString(36)
/** A word in every term and meaning this file writes: never in a log line. */
const MARKER = `termword${run}`
const tokens: string[] = []

const term = (over: Partial<Parameters<typeof createTerm>[4]> = {}): Parameters<typeof createTerm>[4] => ({
  term: 'customer', meaning: `Who buys from us, ${MARKER}.`, allowed: [], avoid: ['client'], exceptions: ['HTTP client'], codeName: 'Customer', language: 'en', state: 'agreed', ownerUserId: null, ...over,
})

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  f = await createSpecsFixture(w.t.db)
  A = f.orgA.id
  await ensureInternalAgentClient(w.t.db)
  await f.inA(async (tx) => {
    await createTerm(tx, f.ctx, f.people.owner, null, term({ meaning: 'What the organisation says.' }))
    await createTerm(tx, f.ctx, f.people.owner, null, term({ term: 'invoice', meaning: 'What we ask to be paid.', avoid: ['bill'], exceptions: [], codeName: null }))
    await createTerm(tx, f.ctx, f.people.owner, f.project.id, term())
    const define = (name: string, account: string) =>
      createSpec(tx, f.ctx, f.people.owner, f.project.id, { name, type: 'feature', markdown: { requirements: `# Requirements Document: ${name}\n\n## Terminology\n\n- **Account**: ${account}\n- **Ledger**: Every booking in order.\n\n## Requirements\n` } })
    await define('Sales', 'A company we sell to.')
    await define('Finance', 'A place in the ledger where amounts are booked.')
  }, f.people.owner.userId)
}, 120_000)

afterAll(async () => {
  const logs = w?.lines.join('\n') ?? ''
  await flags?.stop()
  await w?.close()
  expect(logs.includes(MARKER)).toBe(false)
  expect(tokens.filter((t) => logs.includes(t))).toEqual([])
})

/** A chat of `who` in the fixture's project with an answer streaming, called through a client with its token. */
async function withTurn<T>(who: { userId: string }, fn: (c: Client) => Promise<T>, opts: { scopes?: string[]; turn?: boolean } = {}): Promise<T> {
  const chatId = Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${f.project.id}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(w.t.db, {
    userId: who.userId, orgId: A, projectId: f.project.id, scopes: opts.scopes ?? ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now),
    ...(opts.turn === false ? {} : { turn: { chatId, messageId } }),
  })
  tokens.push(issued.accessToken)
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }),
  )
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}

const call = async (c: Client, name: string, args: Record<string, unknown>) => (await c.callTool({ name, arguments: args })) as ToolResult
const codeOf = (r: ToolResult): string | null => (r.isError ? r.structuredContent.code : null)
const textOf = (r: ToolResult) => r.content.map((x) => x.text ?? '').join('\n')
const project = () => f.project.key
const rows = () => f.inA((tx) => listTerms(tx, f.project.id), f.people.owner.userId)

describe('list_terms', () => {
  test("a Viewer's agent reads the project's terms before the organisation's of the same word, and a query keeps those that hold it", async () => {
    await withTurn(f.people.viewer, async (c) => {
      const all = await call(c, 'list_terms', { project: project() })
      expect(codeOf(all)).toBeNull()
      expect(all.structuredContent.terms.map((t: { term: string; scope: string; state: string }) => [t.term, t.scope, t.state])).toEqual([['customer', 'project', 'agreed'], ['invoice', 'organisation', 'agreed']])
      expect(all.structuredContent.words).toBeUndefined()
      expect(textOf(all)).toContain('not to be used: client; right as they are: HTTP client; in the code: `Customer`')
      const some = await call(c, 'list_terms', { project: project(), query: 'BILL' })
      expect(some.structuredContent.terms.map((t: { term: string }) => t.term)).toEqual(['invoice'])
      expect((await call(c, 'list_terms', { project: project(), query: 'nothing-has-this' })).structuredContent).toMatchObject({ terms: [], omitted: 0 })
    }, { scopes: ['specs:read'] })
  })

  test('with meanings, the two meanings of "Account" in two documents stand side by side, first', async () => {
    await withTurn(f.people.viewer, async (c) => {
      const res = await call(c, 'list_terms', { project: project(), meanings: true })
      const [first, second] = res.structuredContent.words.items
      expect(first).toMatchObject({ word: 'Account', differs: true, termId: null })
      expect(first.meanings.map((m: { meaning: string; documents: Array<{ specTitle: string }> }) => [m.meaning, m.documents.map((d) => d.specTitle)]).sort()).toEqual([
        ['A company we sell to.', ['Sales']],
        ['A place in the ledger where amounts are booked.', ['Finance']],
      ])
      expect(second).toMatchObject({ word: 'Ledger', differs: false })
      expect(textOf(res)).toContain('**Account** (more than one meaning: a person decides)')
    })
  })

  test("a project the person cannot open is not found, another organisation's included", async () => {
    await withTurn(f.people.viewer, async (c) => {
      expect(codeOf(await call(c, 'list_terms', { project: 'NOPE' }))).toBe('not_found')
      expect(codeOf(await call(c, 'list_terms', { project: Bun.randomUUIDv7() }))).toBe('not_found')
    })
  })
})

describe('propose_terms', () => {
  test("an Editor's agent proposes: the rows wait as proposed, a listed word of either list is left alone, a retry adds nothing", async () => {
    const before = (await rows()).length
    const args = {
      terms: [
        { term: 'parcel', meaning: `A box we send, ${MARKER}.`, avoid: ['package'] },
        { term: 'Customer', meaning: 'Another meaning.' },
        { term: 'INVOICE', meaning: 'Another meaning.' },
        { term: 'parcel', meaning: 'Twice in one call.' },
        { term: 'Vertrag', meaning: 'Was wir vereinbaren.', language: 'de' },
      ],
      requestId: `terms-${run}-1`,
    }
    await withTurn(f.people.editor, async (c) => {
      const res = await call(c, 'propose_terms', args)
      expect(codeOf(res)).toBeNull()
      expect(res.structuredContent.terms.map((t: { term: string; result: string }) => [t.term, t.result])).toEqual([['parcel', 'added'], ['Customer', 'exists'], ['INVOICE', 'exists'], ['parcel', 'exists'], ['Vertrag', 'added']])
      expect(res.structuredContent.url).toMatch(new RegExp(`/specs/${project()}/settings/terms$`))
      const again = await call(c, 'propose_terms', args)
      expect(again.structuredContent).toEqual(res.structuredContent)
    })
    const now = await rows()
    expect(now.length).toBe(before + 2)
    const parcel = now.find((r) => r.termKey === 'parcel')!
    expect(parcel).toMatchObject({ state: 'proposed', source: 'agent', projectId: f.project.id, updatedBy: f.people.editor.userId, avoid: ['package'] })
    expect(now.find((r) => r.termKey === 'customer' && r.projectId !== null)!.meaning).toContain(MARKER)
    // nothing uses it until a person agrees
    const used = await f.inA((tx) => usableTerms(tx, { flagEnabled: () => true }, f.project.id), f.people.owner.userId)
    expect(used.map((t) => t.term).sort()).toEqual(['customer', 'invoice'])
  })

  test('a word that is both right and not to be used is refused, and nothing of the call is kept', async () => {
    const before = (await rows()).length
    await withTurn(f.people.editor, async (c) => {
      expect(codeOf(await call(c, 'propose_terms', { terms: [{ term: 'depot', meaning: 'A place.' }, { term: 'shelf', meaning: 'A place.', avoid: ['Shelf'] }] }))).toBe('invalid_input')
    })
    expect((await rows()).length).toBe(before)
  })

  test("a Commenter's and a Viewer's agent, a token that reads only and a client without a turn add nothing", async () => {
    const before = (await rows()).length
    const args = { terms: [{ term: 'refused', meaning: 'Never stored.' }] }
    for (const who of [f.people.commenter, f.people.viewer]) {
      await withTurn(who, async (c) => {
        const res = await call(c, 'propose_terms', args)
        expect(codeOf(res)).toBe('forbidden')
      })
    }
    await withTurn(f.people.editor, async (c) => {
      expect((await c.listTools()).tools.map((t) => t.name)).not.toContain('propose_terms')
      expect(codeOf(await call(c, 'propose_terms', args))).not.toBeNull()
    }, { scopes: ['specs:read'] })
    await withTurn(f.people.editor, async (c) => {
      expect((await c.listTools()).tools.map((t) => t.name)).not.toContain('propose_terms')
      expect(codeOf(await call(c, 'propose_terms', args))).toBe('forbidden')
    }, { turn: false, scopes: ['specs:read'] })
    expect((await rows()).length).toBe(before)
  })
})

test('while specs.terms is off neither tool is listed, a call says so, and nothing is written', async () => {
  await withTurn(f.people.editor, async (c) => {
    const names = (await c.listTools()).tools.map((t) => t.name)
    expect(names).toContain('list_terms')
    expect(names).toContain('propose_terms')
  })
  const before = (await rows()).length
  flagRows.rows.set('specs.terms', { enabled: false })
  await flags.refresh()
  try {
    await withTurn(f.people.editor, async (c) => {
      const names = (await c.listTools()).tools.map((t) => t.name)
      expect(names).not.toContain('list_terms')
      expect(names).not.toContain('propose_terms')
      expect(names).toContain('suggest_spec_change')
      expect(codeOf(await call(c, 'list_terms', { project: project() }))).toBe('feature_disabled')
      expect(codeOf(await call(c, 'propose_terms', { terms: [{ term: 'off', meaning: 'Never stored.' }] }))).toBe('feature_disabled')
    })
  } finally {
    flagRows.rows.delete('specs.terms')
    await flags.refresh()
  }
  expect((await rows()).length).toBe(before)
})
