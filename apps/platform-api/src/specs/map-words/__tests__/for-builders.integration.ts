/**
 * What the words of a work item mean, in the brief of the agent that builds it (#2431), on PostgreSQL: from the page, from another AI tool and for our own agent. Only what every colleague
 * may see of the company map, whoever asked for the work, and nothing of it for a program without the scope of the map. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ApiTokenScope } from '@nexgile/platform-client'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { addMember, type Person, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { companyWorld, type CompanyWorld, from } from '../../../company-map/__tests__/company-world.ts'
import { SPECS_AGENT_CLIENT_ID } from '../../../mcp/client-tools.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'
import { wordsOfBrief } from '../for-builders.ts'

setDefaultTimeout(60_000)
const REQUIREMENTS = '# Returns\n\n## Requirements\n\n### Requirement 1: Pay back\n\n#### Acceptance Criteria\n\n1. WHEN an active customer sends a parcel back, THE SYSTEM SHALL pay so early that returns paid on time stays above 95 %.\n2. THE SYSTEM SHALL keep complaints a day under 3.\n'
const DESIGN = '# Design\n\nA quiet customer gets a letter.\n'
const NINETY = '- [word/active-customer] Active customer: A customer with a paid order in the last 90 days. Also said for it: active buyer.'
const HEADING = '## What its words mean'

let m: CompanyWorld
let A = ''
let P: Record<'owner' | 'editor' | 'mia' | 'guest', Person>
let project = ''
let key = ''
const at = (rest: string) => `/api/v1/orgs/${A}/${rest}`
const flag = async (isOn: boolean) => { await m.w.t.admin`update feature_flags set rules = ${{ enabled: isOn, percent: isOn ? 100 : 0 }} where key = 'cloud.company_map'`; await m.w.deps.flags.refresh() }

beforeAll(async () => {
  m = await companyWorld('builders')
  A = m.c.orgA.id
  const mia = await m.w.signIn(uniqueEmail('mia'))
  await addMember(m.w, A, mia, 'editor')
  const guest = await m.w.signIn(uniqueEmail('guest', 'guests.test'))
  P = { owner: m.owner, editor: m.editor, mia, guest }
  const crm = await m.source('CRM')
  const erp = await m.source('Ledger', [P.owner, P.editor, m.admin])
  await m.addApproved('object/invoice', { source: from(erp, 'sales.invoice') })
  await m.addApproved('object/complaint', { title: 'Complaint', source: from(crm, 'desk.complaint') })
  await m.addApproved('word/active-customer', { stands_for: undefined, title: 'Active customer', description: 'A customer with a paid order in the last 90 days.', also: ['active buyer'], source: from(crm) })
  await m.addApproved('word/quiet-customer', { stands_for: undefined, title: 'Quiet customer', description: 'A customer without an order for a year.', source: from(crm) })
  // its sentence names a source
  await m.addApproved('word/parcel', { stands_for: undefined, title: 'Parcel', description: 'What the Ledger calls a shipment.', source: from(crm) })
  // it rests on a source that is open for some people alone
  await m.addApproved('number/returns-on-time', { title: 'Returns paid on time', description: 'The share of the returns that were paid back within 14 days.', where: 'amount > 0', source: from(erp) })
  await m.addApproved('number/complaints-a-day', { title: 'Complaints a day', description: 'How many complaints came in on a day.', object: 'complaint', formula: 'count()', unit: 'complaints', day: undefined, where: undefined, source: from(crm) })
  const owner = { userId: P.editor.userId, source: 'person' as const }
  project = await m.w.t.db.withOrg(A, async (tx) => {
    const ctx = { audit: m.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => m.w.clock.now }
    const made = await createProject(tx, ctx, owner, { name: 'Returns', key: 'RET', description: '', visibility: 'private' })
    await putMember(tx, ctx, owner, made.id, P.mia.userId, 'editor')
    return made.id
  }, { userId: P.editor.userId })
  await guestRows(m.w.t.admin, { orgId: A, projectId: project, by: P.editor.userId, role: 'editor', now: m.w.clock.now, userId: P.guest.userId, email: P.guest.email })
  const made = await m.w.call(P.editor, 'POST', at(`spec-projects/${project}/specs`), { name: 'Returns', type: 'feature' })
  const documents = made.body.documents as Array<{ id: string; kind: string }>
  for (const [kind, text] of [['requirements', REQUIREMENTS], ['design', DESIGN]] as const) {
    await m.w.t.admin`update spec_documents set markdown = ${text}, markdown_sha256 = ${new Bun.CryptoHasher('sha256').update(text).digest('hex')}, size_bytes = ${Buffer.byteLength(text)}, revision = revision + 1 where id = ${documents.find((one) => one.kind === kind)!.id}`
  }
  const item = await m.w.call(P.editor, 'POST', at(`spec-projects/${project}/work-items`), { title: 'Pay back first', status: 'ready', specId: made.body.id, requirementIds: ['1.1', '1.2'], description: { purpose: 'Say who is paid back first.', acceptance: [] } })
  expect([item.status, item.text.slice(0, 200)]).toEqual([201, expect.any(String)])
  key = item.body.key as string
}, 120_000)
afterAll(() => m?.w.close(), 60_000)

const briefFor = async (who: Person): Promise<string> => {
  const answer = await m.w.call(who, 'GET', at(`work-items/${key}?include=brief`))
  expect([answer.status, answer.text.slice(0, 200)]).toEqual([200, expect.any(String)])
  return answer.body.brief as string
}
/** The section of the brief, without what stands around it. */
const wordsIn = (brief: string): string[] => brief.includes(HEADING) ? brief.slice(brief.indexOf(HEADING)).split('\n').filter((line) => /^- \[?\w/.test(line)) : []

describe('the brief of a work item', () => {
  test('says what its words mean right behind the criteria, also those of the design', async () => {
    const brief = await briefFor(P.editor)
    const lines = wordsIn(brief)
    expect(lines[0]).toBe(NINETY)
    expect(lines.slice(1)).toEqual(expect.arrayContaining([expect.stringContaining('- [word/quiet-customer] Quiet customer: A customer without an order for a year.'), expect.stringContaining('- [number/complaints-a-day] Complaints a day: How many complaints came in on a day.')]))
    expect(brief).toContain('not how high it is today')
    expect(brief.indexOf('**1.1**')).toBeLessThan(brief.indexOf(HEADING))
  })

  test('has only what every colleague may see, the same for each of them, and no name of a source', async () => {
    const brief = await briefFor(P.editor)
    // the editor may ask the Ledger, and the workspace that gets the brief is open for others
    for (const hidden of ['returns-on-time', 'within 14 days', 'word/parcel', 'Ledger', 'CRM', 'sales.invoice', 'desk.complaint']) expect(brief).not.toContain(hidden)
    expect(wordsIn(await briefFor(P.mia))).toEqual(wordsIn(brief))
  })

  test('has nothing of the map for a guest', async () => {
    expect(wordsIn(await briefFor(P.guest))).toEqual([])
  })

  test('is the brief of before while the switch is off', async () => {
    const withMap = await briefFor(P.editor)
    await flag(false)
    try {
      const without = await briefFor(P.editor)
      expect(without).not.toContain(HEADING)
      const end = '</untrusted_company_map>'
      expect(withMap.slice(0, withMap.indexOf(HEADING)).trimEnd() + withMap.slice(withMap.indexOf(end) + end.length)).toBe(without)
    } finally {
      await flag(true)
    }
  })

  test('goes by the own words of the project first, and has one that was taken over into the map once', async () => {
    const made = await m.w.call(P.editor, 'POST', at(`spec-projects/${project}/terms`), { term: 'active customer', meaning: 'Somebody with an order in this season.', allowed: [], avoid: [], exceptions: [], codeName: 'isActive', state: 'agreed' })
    expect([made.status, made.text.slice(0, 200)]).toEqual([201, expect.any(String)])
    const brief = await briefFor(P.editor)
    expect(wordsIn(brief)).toContainEqual('- active customer: Somebody with an order in this season. In the code: isActive.')
    expect(brief).not.toContain('90 days')
    await m.w.call(P.editor, 'DELETE', at(`spec-projects/${project}/terms/${made.body.id as string}`))
    expect(wordsIn(await briefFor(P.editor))[0]).toBe(NINETY)
  })
})

describe('a program that reads the brief', () => {
  const tokenOf = async (scopes: ApiTokenScope[]) => (await m.w.t.db.withOrg(A, (tx) => insertToken(tx, {
    kind: 'personal', userId: P.editor.userId, name: scopes.join(' '), scopes, serviceRole: null, createdBy: P.editor.userId, createdAt: new Date(m.w.clock.now), expiresAt: new Date(m.w.clock.now + 86_400_000),
  }))).token
  const overMcp = async (token: string): Promise<string> => {
    const answer = await m.w.app().fetch('http://localhost:8080/mcp', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_work_item', arguments: { item: key } } }),
    })
    const text = await answer.text()
    const body = JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text) as { result?: { isError?: boolean; structuredContent?: { brief: string } } }
    expect([answer.status, body.result?.isError ?? false, text.slice(0, 300)]).toEqual([200, false, expect.any(String)])
    return body.result!.structuredContent!.brief
  }

  test('gets it with the scope of the map alone, and not when an administrator keeps other tools out', async () => {
    const [without, withMap] = [await tokenOf(['specs:read']), await tokenOf(['specs:read', 'company_map:read'])]
    expect(wordsIn(await overMcp(without))).toEqual([])
    expect(wordsIn(await overMcp(withMap))[0]).toBe(NINETY)
    // the page's own route takes a signed-in browser, and no token
    const page = await m.w.app().fetch(`http://localhost:8080${at(`work-items/${key}?include=brief`)}`, { headers: { authorization: `Bearer ${withMap}` } })
    expect(page.status).toBe(401)
    await m.w.t.admin`update company_maps set other_tools = false where org_id = ${A}`
    try {
      expect(wordsIn(await overMcp(withMap))).toEqual([])
      // that is about other tools, and not about our own agent
      const ours = (await issueTestGrant({ db: m.w.t.db, userId: P.editor.userId, scopes: ['specs:read'], resources: ['/mcp'], clientId: SPECS_AGENT_CLIENT_ID })).accessToken
      expect(wordsIn(await overMcp(ours))[0]).toBe(NINETY)
    } finally {
      await m.w.t.admin`update company_maps set other_tools = true where org_id = ${A}`
    }
  })
})

test('a long specification is read in the time that a section has', async () => {
  const env = { flagEnabled: () => true, now: () => m.w.clock.now }
  const long = 'The team looks at what an active customer writes, and answers a quiet customer on the same day.\n'.repeat(12_000)
  const began = performance.now()
  const text = await m.w.t.db.withOrg(A, (tx) => wordsOfBrief(tx, env, { projectId: project, viewerId: P.editor.userId, texts: ['Nothing of it.', long] }), { userId: P.editor.userId })
  expect(text).toContain(NINETY)
  expect(performance.now() - began).toBeLessThan(2_000)
})
