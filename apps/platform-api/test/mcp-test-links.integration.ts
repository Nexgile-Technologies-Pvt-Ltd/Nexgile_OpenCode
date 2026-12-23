/**
 * DBR-7 on PostgreSQL: `propose_test_links` through the Specs MCP server (HTTP, the MCP client), with what `list_test_cases` and
 * `get_test_case` say of imported cases and their rules. The chat's agent goes through the cases that no rule is linked to and
 * proposes one; it waits under its person's name and counts nowhere until a person accepts it. What is not there, or was
 * declined, is refused with the reason; a Commenter's agent and a token that only reads change nothing; with the kill switch
 * `specs.test_case_rules` off the tool is not listed. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../src/modules/oauth/internal-agent.ts'
import { createSpecsFixture, type SpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { createProjectDoc } from '../src/specs/project-docs.ts'
import { decideRuleLinks, ruleLinks } from '../src/testing/rules.ts'
import { createTestCase, type TestsEnv } from '../src/testing/service.ts'
import { writeMarkdown } from './helpers/feature-rules.ts'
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
let env: TestsEnv
let document = ''
/** Words of a rule and of a reason: never in a log line, an audit entry or an activity row. */
const MARKERS = ['one gift voucher', 'the second voucher is refused']
const tokens: string[] = []

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  f = await createSpecsFixture(w.t.db)
  A = f.orgA.id
  env = { audit: w.deps.auditSink, now: () => w.clock.now }
  await ensureInternalAgentClient(w.t.db)
  await f.inA(async (tx) => {
    const doc = await createProjectDoc(tx, f.ctx, f.people.owner, f.project.id, { kind: 'feature', name: 'vouchers', title: 'Vouchers' })
    document = doc.id
    await writeMarkdown(tx, doc.id, '# Vouchers\n\n## Requirements\n\n- REQ-VCH-001 The system shall take one gift voucher for each order.\n- REQ-VCH-002 The system shall refuse an old voucher.\n')
    for (const title of ['Two vouchers', 'An old voucher', 'A blue button']) await createTestCase(tx, env, f.people.owner, f.project.id, { title, steps: [{ action: 'Pay with two', expected: 'The second is refused' }] })
    await tx.named('test.origin')`
      insert into test_case_origins (org_id, project_id, case_id, tool, tool_name, external_key, folder, refs, imported, import_id, first_imported_at, imported_at)
      select org_id, project_id, id, 'zephyr', 'Zephyr', 'SHOP-T1', '/Checkout/Vouchers', 'SHOP-14', '{}', ${Bun.randomUUIDv7()}, now(), now() from test_cases where project_id = ${f.project.id} and number = 1`
  }, f.people.owner.userId)
}, 120_000)

afterAll(async () => {
  const kept = w ? ((await w.t.admin`select details::text as t from audit_events where org_id = ${A} union all select data::text from spec_activity where org_id = ${A}`) as Array<{ t: string }>).map((r) => r.t).join('\n') : ''
  const logs = w?.lines.join('\n') ?? ''
  await flags?.stop()
  await w?.close()
  for (const marker of MARKERS) expect([marker, kept.includes(marker), logs.includes(marker)]).toEqual([marker, false, false])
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
const waits = () => f.inA((tx) => ruleLinks(tx, f.project.id, null, new Date(w.clock.now)), f.people.owner.userId)
const aLink = (over: Record<string, unknown> = {}) => ({ case: 'TC-1', document, rule: 'REQ-VCH-001', reason: 'In step 1 the second voucher is refused.', ...over })

describe('propose_test_links', () => {
  test('the agent finds the cases without a rule with what they were in the old tool, and proposes; a person decides', async () => {
    await withTurn(f.people.editor, async (c) => {
      const project = f.project.key
      const open = await call(c, 'list_test_cases', { project, noRule: true })
      expect(open.structuredContent.cases.map((t: { key: string; origin: unknown }) => [t.key, t.origin])).toEqual([
        ['TC-1', { tool: 'Zephyr', key: 'SHOP-T1', folder: '/Checkout/Vouchers', refs: 'SHOP-14' }],
        ['TC-2', null],
        ['TC-3', null],
      ])
      expect(textOf(open)).toContain('**TC-1** Two vouchers (draft, 1 step): Zephyr SHOP-T1, folder /Checkout/Vouchers, linked there to SHOP-14')

      const res = await call(c, 'propose_test_links', { links: [aLink(), aLink({ case: 'TC-2', rule: 'The system shall refuse an old voucher.' })] })
      expect(codeOf(res)).toBeNull()
      expect(res.structuredContent).toEqual({ proposed: 2, exists: 0, refused: [], waiting: 2, url: expect.stringMatching(new RegExp(`/specs/${project}/tests/links$`)) })
      expect((await call(c, 'list_test_cases', { project, noRule: true })).structuredContent.cases.map((t: { key: string }) => t.key)).toEqual(['TC-3'])
      const one = await call(c, 'get_test_case', { project, case: 'TC-1' })
      expect(one.structuredContent.case).toMatchObject({ rules: [{ ref: 'REQ-VCH-001', document, status: 'proposed' }], origin: { key: 'SHOP-T1' } })
      expect(textOf(one)).toContain('- REQ-VCH-001: The system shall take one gift voucher for each order. (waits for a person)')
      expect(textOf(one)).toContain('Imported from Zephyr SHOP-T1')

      const again = await call(c, 'propose_test_links', { links: [aLink()] })
      expect(again.structuredContent).toMatchObject({ proposed: 0, exists: 1, waiting: 2 })
    })
    const { items } = await waits()
    expect(items.map((l) => [l.case.number, l.rule.ref, l.status, l.reason])).toEqual([[1, 'REQ-VCH-001', 'proposed', 'In step 1 the second voucher is refused.'], [2, 'REQ-VCH-002', 'proposed', 'In step 1 the second voucher is refused.']])
    const [row] = (await w.t.admin`select source, created_by, decided_by from test_case_rules where id = ${items[0]!.id}`) as Array<Record<string, unknown>>
    expect(row).toEqual({ source: 'agent', created_by: f.people.editor.userId, decided_by: null })
    await f.inA((tx) => decideRuleLinks(tx, env, f.people.editor, f.project.id, 'decline', [items[0]!.id]), f.people.editor.userId)
  })

  test('what is not there or was declined is refused with the reason, and the rest is proposed', async () => {
    await withTurn(f.people.editor, async (c) => {
      const res = await call(c, 'propose_test_links', { links: [aLink(), aLink({ case: 'TC-99' }), aLink({ document: Bun.randomUUIDv7() }), aLink({ rule: 'REQ-VCH-009' }), aLink({ case: 'TC-3', rule: 'REQ-VCH-002' })] })
      expect(res.structuredContent).toMatchObject({ proposed: 1, refused: [{ link: 1, why: 'declined' }, { link: 2, why: 'case_not_found' }, { link: 3, why: 'not_a_feature' }, { link: 4, why: 'rule_not_found' }] })
      expect(textOf(res)).toContain('- Link 1 is refused: a person said before that the case does not check this rule')
      for (const links of [[], Array.from({ length: 51 }, () => aLink()), [aLink({ case: '1' })], [aLink({ reason: '' })], [aLink({ reason: 'x'.repeat(501) })], [aLink({ status: 'accepted' })]]) {
        expect((await call(c, 'propose_test_links', { links })).isError).toBe(true)
      }
    })
  })

  test("a Commenter's agent, a token that only reads and a chat without an answer propose nothing", async () => {
    const before = (await waits()).total
    await withTurn(f.people.commenter, async (c) => expect(codeOf(await call(c, 'propose_test_links', { links: [aLink({ case: 'TC-3' })] }))).toBe('forbidden'))
    await withTurn(f.people.editor, async (c) => expect((await call(c, 'propose_test_links', { links: [aLink({ case: 'TC-3' })] })).isError).toBe(true), { scopes: ['specs:read'] })
    await withTurn(f.people.editor, async (c) => {
      expect((await c.listTools()).tools.map((t) => t.name)).not.toContain('propose_test_links')
      expect((await call(c, 'propose_test_links', { links: [aLink({ case: 'TC-3' })] })).isError).toBe(true)
    }, { turn: false, scopes: ['specs:read'] })
    expect((await waits()).total).toBe(before)
  })

  test('while the switch is off the tool is not listed and says so, and a case names no rules', async () => {
    const names = () => withTurn(f.people.editor, async (c) => (await c.listTools()).tools.map((t) => t.name))
    expect(await names()).toContain('propose_test_links')
    flagRows.rows.set('specs.test_case_rules', { enabled: false })
    await flags.refresh()
    try {
      expect(await names()).not.toContain('propose_test_links')
      await withTurn(f.people.editor, async (c) => {
        expect(codeOf(await call(c, 'propose_test_links', { links: [aLink({ case: 'TC-3' })] }))).toBe('feature_disabled')
        expect((await call(c, 'get_test_case', { project: f.project.key, case: 'TC-2' })).structuredContent.case.rules).toEqual([])
      })
    } finally {
      flagRows.rows.delete('specs.test_case_rules')
      await flags.refresh()
    }
    expect(await names()).toContain('propose_test_links')
  })
})
