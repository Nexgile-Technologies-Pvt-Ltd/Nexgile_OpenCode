/**
 * SOU-3 on PostgreSQL, through the real MCP endpoint with an answer of the agent: whoever suggests another value for one sentence hears where else
 * the old one stands, so that the same answer brings the new one there.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readAllRules } from '../../../../test/helpers/skills-read.ts'
import { addMember, BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { valueWorld, type Page, type Scene, type World } from './world.ts'

setDefaultTimeout(120_000)

let x: World
let supplier: Person
beforeAll(async () => {
  x = await valueWorld('value-agent')
  supplier = await x.w.signIn(`value-agent-supplier-${Date.now().toString(36)}@a.test`)
  await addMember(x.w, x.A, supplier, 'editor')
}, 120_000)
afterAll(async () => x?.close(), 60_000)
beforeEach(async () => x.reset())

const RULE = 'The system shall ask a second person to approve an invoice over 5,000 euros.'
const page = (rule: string) => `# About\n\nWhat it does.\n\n## Behaviour and rules\n\n- ${rule}\n`

interface Set {
  s: Scene
  approval: Page
  payment: Page
  imports: Page
}
async function set(): Promise<Set> {
  const s = await x.scene()
  const approval = await x.page(s, 'feature', 'Approval', page(`REQ-APR-001: ${RULE}`))
  const payment = await x.page(s, 'feature', 'Payment', page('REQ-PAY-009: Over five thousand euros a payment waits for a day.'))
  const imports = await x.page(s, 'feature', 'Import', page('REQ-IMP-001: At most 5,000 rows are read from one file.'))
  await x.testCase(s, { title: 'One person is enough', steps: [{ action: 'Approve an invoice of 4,999.99 euros.', expected: 'It is approved.' }] })
  await x.item(s, { title: 'Limit of 5 000 euros in the settings' })
  return { s, approval, payment, imports }
}
/** What the tool answers in one answer of the agent, for this person. */
async function suggest(s: Scene, who: Person, documentId: string, exact: string, text: string, over: object = {}): Promise<string> {
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await x.w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${x.A}, ${s.projectId}, ${who.userId})`
  await x.w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${x.A}, ${chatId}, 'agent', 'streaming', 0.5)`
  await readAllRules(x.w.t.db, x.A, s.projectId, { chatId, messageId })
  const { accessToken } = await issueInternalAgentToken(x.w.t.db, { userId: who.userId, orgId: x.A, projectId: s.projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(x.w.clock.now), turn: { chatId, messageId } })
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => x.app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
  try {
    const res = (await client.callTool({ name: 'suggest_spec_change', arguments: { document: documentId, kind: 'replace', quote: { exact }, text, note: 'The meeting decided it', ...over } })) as { isError?: boolean; content: Array<{ text: string }> }
    const said = res.content.map((c) => c.text).join('\n')
    expect([res.isError ?? false, res.isError ? said : null]).toEqual([false, null])
    expect(said).toStartWith('Suggested')
    return said
  } finally {
    await client.close()
  }
}
const NEW = RULE.replace('5,000', '10,000')

describe('an agent that changes a value', () => {
  test('hears of every other place with its sentence, and of one less with each that it suggests', async () => {
    const { s, approval, payment, imports } = await set()
    const said = await suggest(s, x.P.editor, approval.id, RULE, NEW)
    expect(said).toContain('You changed 5,000 euros to 10,000 euros, and 4 other places still have the old value.')
    const lines = said.split('\n').filter((l) => l.startsWith('- '))
    expect(lines).toEqual([
      `- document ${imports.id}, Feature "Import", REQ-IMP-001, under "Behaviour and rules": "At most 5,000 rows are read from one file."`,
      `- document ${payment.id}, Feature "Payment", REQ-PAY-009, under "Behaviour and rules": "Over five thousand euros a payment waits for a day."`,
      expect.stringMatching(/^- Test case TC-\d+ One person is enough, step 1, what to do: "Approve an invoice of 4,999\.99 euros\."$/),
      expect.stringMatching(/^- Work item \S+ Limit of 5 000 euros in the settings: "Limit of 5 000 euros in the settings"$/),
    ])
    expect(said.indexOf('This tool cannot change these')).toBeGreaterThan(said.indexOf(payment.id))
    // nothing was written into another page, and nothing is asked of anybody
    expect([await x.markdownOf(payment.id).then((t) => t.includes('five thousand')), await x.list(s)]).toEqual([true, []])

    const next = await suggest(s, x.P.editor, payment.id, 'Over five thousand euros a payment waits for a day.', 'Over ten thousand euros a payment waits for a day.')
    expect(next).toContain('and 3 other places still have the old value')
    expect(next).not.toContain(approval.id)
  })

  test('says nothing where no value changed, where the old one stands nowhere else, and with the switch off', async () => {
    const { s, approval, payment } = await set()
    expect(await suggest(s, x.P.editor, approval.id, RULE, RULE.replace('ask', 'let'))).not.toContain('You changed')
    expect(await suggest(s, x.P.editor, payment.id, 'waits for a day', 'waits for 36 hours')).not.toContain('You changed')
    x.on['specs.full_depth'] = false
    const other = await set()
    expect(await suggest(other.s, x.P.editor, other.approval.id, RULE, NEW)).not.toContain('You changed')
  })

  test('a page that the person may not open is neither named nor counted; finished work and tests that are off are left out', async () => {
    const { s, approval, payment } = await set()
    const res = await x.app.call(x.P.owner, 'PUT', `${x.org()}/spec-projects/${s.projectId}/area-members/${supplier.userId}`, { role: 'editor', documentIds: [approval.id, payment.id] })
    expect(res.status).toBe(200)
    const theirs = await suggest(s, supplier, approval.id, RULE, NEW)
    expect(theirs).toContain(payment.id)
    expect(theirs).not.toMatch(/Import|INV|settings/)
    x.on['specs.tests'] = false
    await x.w.t.admin`update work_items set status = 'done' where project_id = ${s.projectId}`
    const said = await suggest(s, x.P.second, approval.id, 'approve an invoice over 5,000 euros', 'approve an invoice over 12,000 euros')
    expect(said).toContain('2 other places still have')
    expect(said).not.toMatch(/TC-|Work item/)
  })
})
