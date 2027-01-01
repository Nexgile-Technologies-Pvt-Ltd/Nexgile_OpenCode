/**
 * USE-5 (#2469) for agents, on PostgreSQL: which entries of the company map a prompt carries and for whom, what a report of "Analyze requirements" says of them to each reader, and the tool `list_terms`.
 * Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ApiTokenScope } from '@nexgile/platform-client'
import { entryOfTerm } from '@nexgile/spec-model/terms'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { addMember, type Person, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { companyWorld, type CompanyWorld, from } from '../../../company-map/__tests__/company-world.ts'
import { SPECS_AGENT_CLIENT_ID } from '../../../mcp/client-tools.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'
import { promptTerms } from '../../terms.ts'
import { mapReadsEnv } from '../jobs.ts'
import { readDocuments } from '../reads.ts'

setDefaultTimeout(60_000)
const TEXT = '# Returns\n\n## Requirements\n\n### Requirement 1: Pay back\n\n#### Acceptance Criteria\n\n1. WHEN an active customer sends a parcel back, THE SYSTEM SHALL pay so early that returns paid on time stays above 95 %.\n'

let m: CompanyWorld
let A = ''
let P: Record<'owner' | 'editor' | 'mia' | 'guest', Person>
let project = ''
let spec: { id: string; document: string }
const at = (rest: string) => `/api/v1/orgs/${A}/${rest}`

beforeAll(async () => {
  m = await companyWorld('agents')
  A = m.c.orgA.id
  const mia = await m.w.signIn(uniqueEmail('mia'))
  await addMember(m.w, A, mia, 'editor')
  const guest = await m.w.signIn(uniqueEmail('guest', 'guests.test'))
  P = { owner: m.owner, editor: m.editor, mia, guest }
  const crm = await m.source('CRM')
  const erp = await m.source('ERP', [P.owner, P.editor, m.admin])
  await m.addApproved('object/invoice', { source: from(erp, 'sales.invoice') })
  await m.addApproved('word/active-customer', { stands_for: undefined, title: 'Active customer', description: 'A customer with a paid order in the last 90 days.', also: ['active buyer'], source: from(crm) })
  await m.addApproved('number/returns-on-time', { title: 'Returns paid on time', description: 'The share of the returns that were paid back within 14 days.', where: 'amount > 0', source: from(erp) })
  const owner = { userId: P.editor.userId, source: 'person' as const }
  project = await m.w.t.db.withOrg(A, async (tx) => {
    const ctx = { audit: m.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => m.w.clock.now }
    const made = await createProject(tx, ctx, owner, { name: 'Returns', key: 'RET', description: '', visibility: 'private' })
    await putMember(tx, ctx, owner, made.id, P.mia.userId, 'editor')
    return made.id
  }, { userId: P.editor.userId })
  const made = await m.w.call(P.editor, 'POST', at(`spec-projects/${project}/specs`), { name: 'Returns', type: 'feature' })
  spec = { id: made.body.id as string, document: (made.body.documents as Array<{ id: string; kind: string }>).find(({ kind }) => kind === 'requirements')!.id }
  await m.w.t.admin`update spec_documents set markdown = ${TEXT}, markdown_sha256 = ${new Bun.CryptoHasher('sha256').update(TEXT).digest('hex')}, size_bytes = ${Buffer.byteLength(TEXT)}, revision = revision + 1 where id = ${spec.document}`
  await readDocuments(mapReadsEnv(m.w.deps), (run) => m.w.t.db.withOrg(A, run, { name: 'test.read' }), new AbortController().signal)
  await guestRows(m.w.t.admin, { orgId: A, projectId: project, by: P.editor.userId, role: 'editor', now: m.w.clock.now, userId: P.guest.userId, email: P.guest.email })
}, 120_000)
afterAll(() => m?.w.close(), 60_000)

describe('what a prompt carries of the map', () => {
  const inPrompt = async (who: Person | null, texts = [TEXT], isOn = true) =>
    (await m.w.t.db.withOrg(A, (tx) => promptTerms(tx, { flagEnabled: () => isOn, now: () => m.w.clock.now }, { projectId: project, texts, ...(who && { userId: who.userId }) }), { ...(who && { userId: who.userId }), name: 'test.prompt' }))
      .map(({ id, meaning, worked }) => [entryOfTerm(id), meaning, worked ?? null])

  test('the entries that occur in the text, by the rights of the person for whom the agent works', async () => {
    const [active, onTime] = [['word/active-customer', 'A customer with a paid order in the last 90 days.', null], ['number/returns-on-time', 'The share of the returns that were paid back within 14 days.', 'Worked out as sum(amount) where amount > 0, over invoice, in EUR.']]
    expect((await inPrompt(P.editor)).sort()).toEqual([active, onTime].sort())
    // the number rests on the ERP
    expect(await inPrompt(P.mia)).toEqual([active])
    expect(await inPrompt(P.editor, ['Nothing of it.'])).toEqual([])
  })

  test('nothing for a guest, nothing where nobody asked, and nothing with the switch off', async () => {
    expect([await inPrompt(P.guest), await inPrompt(null), await inPrompt(P.editor, [TEXT], false)]).toEqual([[], [], []])
  })
})

describe('a report of "Analyze requirements"', () => {
  test('says what it says of an entry to those who may see the entry, and to nobody else, also not as a number', async () => {
    const id = crypto.randomUUID()
    const finding = (entry: string | null, more: object = {}) => ({ category: entry ? 'company-map' : 'ambiguity', severity: 'warning', criterionId: '1.1', message: `About ${entry}`, ...(entry && { entry }), ...more })
    const result = {
      kind: 'analyze_requirements', deterministic: { requirementCount: 1, criterionCount: 1, earsCount: 1, counts: {}, findings: [] },
      agent: { findings: [finding(null), finding('word/active-customer', { rewrite: 'x', rewriteDropped: 'not_placed' }), finding('number/returns-on-time', { rewrite: 'y', suggestionId: crypto.randomUUID() })] }, counts: { deterministic: 0, agent: 3, rewrites: 2, fixed: 1, noFix: 2 },
    }
    await m.w.t.admin`insert into agent_jobs (id, org_id, project_id, spec_id, document_id, kind, requested_by, status, base_versions, max_cost_usd, result, created_at, finished_at)
      values (${id}, ${A}, ${project}, ${spec.id}, ${spec.document}, 'analyze_requirements', ${P.editor.userId}, 'succeeded', '[]'::jsonb, 1, ${result}::jsonb, now(), now())`
    const read = async (who: Person) => { const answer = await m.w.call(who, 'GET', at(`agent-jobs/${id}`)); expect([answer.status, answer.text.slice(0, 200)]).toEqual([200, expect.any(String)]); return answer.body.job.result as typeof result }
    const entries = async (who: Person) => { const { agent, counts } = await read(who); return [agent.findings.map((one) => (one as { entry?: string }).entry ?? null), counts] }
    expect(await entries(P.editor)).toEqual([[null, 'word/active-customer', 'number/returns-on-time'], { deterministic: 0, agent: 3, rewrites: 2, fixed: 1, noFix: 2 }])
    expect(await entries(P.mia)).toEqual([[null, 'word/active-customer'], { deterministic: 0, agent: 2, rewrites: 1, fixed: 0, noFix: 2 }])
    const flag = async (isOn: boolean) => { await m.w.t.admin`update feature_flags set rules = ${{ enabled: isOn, percent: isOn ? 100 : 0 }} where key = 'cloud.company_map'`; await m.w.deps.flags.refresh() }
    await flag(false)
    try {
      expect(await entries(P.editor)).toEqual([[null], { deterministic: 0, agent: 1, rewrites: 0, fixed: 0, noFix: 1 }])
    } finally {
      await flag(true)
    }
  })
})

describe('list_terms', () => {
  const call = async (token: string, args: object) => {
    const answer = await m.w.app().fetch('http://localhost:8080/mcp', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_terms', arguments: { project: 'RET', ...args } } }),
    })
    const text = await answer.text()
    const body = JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text) as { result?: { isError?: boolean; content: Array<{ text: string }>; structuredContent?: { companyMap?: { entries: Array<{ entry: string; worked: string | null; documents: unknown[] }> } } } }
    expect([answer.status, body.result?.isError ?? false, text.slice(0, 300)]).toEqual([200, false, expect.any(String)])
    return { text: body.result!.content[0]!.text, entries: body.result!.structuredContent?.companyMap?.entries }
  }
  const agentOf = async (who: Person) => (await issueTestGrant({ db: m.w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], clientId: SPECS_AGENT_CLIENT_ID })).accessToken
  const tokenOf = async (scopes: ApiTokenScope[]) => (await m.w.t.db.withOrg(A, (tx) => insertToken(tx, {
    kind: 'personal', userId: P.editor.userId, name: scopes.join(' '), scopes, serviceRole: null, createdBy: P.editor.userId, createdAt: new Date(m.w.clock.now), expiresAt: new Date(m.w.clock.now + 86_400_000),
  }))).token

  test('tells our agent what the map says and which requirements use it, as far as the person may see it', async () => {
    const used = await call(await agentOf(P.editor), {})
    expect(used.entries!.map(({ entry, documents }) => [entry, documents])).toEqual([
      ['word/active-customer', [{ title: 'Returns, Requirements', requirements: ['1.1'] }]], ['number/returns-on-time', [{ title: 'Returns, Requirements', requirements: ['1.1'] }]],
    ])
    expect(used.text).toContain('used in Returns, Requirements (requirements 1.1)')
    expect((await call(await agentOf(P.mia), {})).entries!.map(({ entry }) => entry)).toEqual(['word/active-customer'])
    // also by what is in the way a number is worked out
    const found = await call(await agentOf(P.editor), { query: 'amount' })
    expect(found.entries!.map(({ entry, worked }) => [entry, worked])).toEqual([['number/returns-on-time', 'Worked out as sum(amount) where amount > 0, over invoice, in EUR.']])
    const hidden = await call(await agentOf(P.mia), { query: 'amount' })
    expect([hidden.entries, hidden.text.includes('number')]).toEqual([[], false])
  })

  test('another program hears of it only with the scope of the map', async () => {
    expect((await call(await tokenOf(['specs:read']), {})).entries).toBeUndefined()
    expect((await call(await tokenOf(['specs:read', 'company_map:read']), {})).entries).toHaveLength(2)
    await m.w.t.admin`update company_maps set other_tools = false where org_id = ${A}`
    expect((await call(await tokenOf(['specs:read', 'company_map:read']), {})).entries).toBeUndefined()
    // that is about other tools, and not about our own agent
    expect((await call(await agentOf(P.editor), {})).entries).toHaveLength(2)
    await m.w.t.admin`update company_maps set other_tools = true where org_id = ${A}`
    const other = (await issueTestGrant({ db: m.w.t.db, userId: P.editor.userId, scopes: ['specs:read'], resources: ['/mcp'] })).accessToken
    expect((await call(other, {})).entries).toBeUndefined()
  })
})
