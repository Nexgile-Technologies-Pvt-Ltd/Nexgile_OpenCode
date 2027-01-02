/**
 * LNK-1 through HTTP on PostgreSQL: everything connected to one thing (`GET …/spec-projects/:projectId/connections?of=&depth=`),
 * for every kind of thing. One spec of a shop hangs together from the meeting in which a criterion was decided to the pull
 * request and the test; the tests ask from each end of it, as each person, with what is gone, moved, closed or broken.
 *
 * The permission matrix of the route is in api.integration.ts (its MATRIX), its tenant isolation in test/isolation-fixtures.ts, its
 * place among a guest's routes in authz/guest-project-routes.ts. Which edge means what, and how groups are cut, is unit tested
 * in connections/__tests__. The MCP tool `get_connections` is asked here too: it says what the route says. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Db } from '@nexgile/db'
import { CONNECTIONS_MAX_NODES, Connections, type ConnectionGroup } from '@nexgile/platform-client'
import { guestRows } from '../../../test/helpers/guests.ts'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { BASE, type Person, uniqueEmail, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { answerOf } from '../connections/answer.ts'
import { walkConnections } from '../connections/reader.ts'
import { connectionsWorld, CRITERIA, edge, edgesOf, expectSound, isOpen, nodeOf, refsOf, requirements, type ConnectionsWorld, type Item, type Project, type Spec } from '../connections/__tests__/world.ts'

setDefaultTimeout(60_000)

let x: ConnectionsWorld
let P: ConnectionsWorld['P']

beforeAll(async () => {
  x = await connectionsWorld('conx')
  P = x.P
}, 120_000)
afterAll(async () => {
  await x?.close()
}, 60_000)
// Creates are 30 an hour for each person: every test starts in a new hour
beforeEach(() => {
  x.w.clock.now += 3_601_000
})

/** The shop: Checkout is changed by the spec Returns, whose 1.1 was decided in a meeting, and 1.2 in minutes that only the owner may open. */
async function aShop(o: { guest?: boolean } = {}) {
  const p = await x.project(o)
  const checkout = await x.document(p, { kind: 'feature', name: 'checkout', title: 'Checkout' })
  const billing = await x.document(p, { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' })
  await x.write(checkout.id, '# Checkout\n\n## Requirements\n\n- REQ-CHK-001: The system shall take returns for 14 days.\n\nSee [billing](../steering/design-billing.md) and [cart.ts](../../src/cart.ts#L10-L20).\n')
  const rule = await x.rule(p, checkout.id, 'REQ-CHK-001', 'The system shall take returns for 14 days.')
  const returns = await x.spec(p, 'Returns', { features: [checkout.id], design: '# Design: Returns\n\nA table.\n' })
  const meeting = await x.file(p.id, 'Meeting of 3 March.md', 'Ann: we take everything back within 14 days.', { path: ['Decisions'] })
  const minutes = await x.file(p.id, 'Board minutes.md', 'Gifts go back to the giver, says the board.', { only: [P.owner] })
  await x.source(returns.requirements, '1.1', { kind: 'knowledge', fileId: meeting, quote: 'we take everything back within 14 days' })
  await x.source(returns.requirements, '1.2', { kind: 'knowledge', fileId: minutes, quote: 'Gifts go back to the giver' }, P.owner)
  const theme = await x.theme(p, 'Returns are hard')
  await x.feedback(p, 'I cannot send it back', { theme: theme.id })
  await x.ok(P.editor, 'POST', '/feedback-links', { fromKind: 'theme', fromId: theme.id, toKind: 'spec', toId: returns.id })
  const accept = await x.item(p, 'Accept returns', { specId: returns.id, requirementIds: ['1.1'] })
  const giver = await x.item(p, 'Ask the giver', { specId: returns.id, requirementIds: ['1.2'] })
  await x.pullRequest(p, accept, 219)
  const day14 = await x.test(p, 'A return on day 14', [`${returns.slug}:1.1`])
  await x.result(p, day14.id, 'pass')
  const names = {
    checkout: `feature:${checkout.id}`,
    rule: `requirement:${checkout.id}/REQ-CHK-001`,
    billing: `design:${billing.id}`,
    returns: `spec:${returns.id}`,
    '1': `requirement:${returns.requirements}/1`,
    '1.1': `criterion:${returns.requirements}/1.1`,
    '1.2': `criterion:${returns.requirements}/1.2`,
    design: `design:${returns.design}`,
    meeting: `knowledge:${meeting}`,
    minutes: `knowledge:${minutes}`,
    theme: `theme:${theme.id}`,
    accept: `work_item:${accept.id}`,
    giver: `work_item:${giver.id}`,
    pr: 'pull_request:github/octo/shop#219',
    day14: `test:${day14.id}`,
    cart: 'code:/src/cart.ts',
  }
  return { p, checkout, billing, rule, returns, meeting, minutes, theme, accept, giver, day14, names }
}
type Shop = Awaited<ReturnType<typeof aShop>>

/** The answer about one thing, sound, as the lines `<from> <meaning> <to>`. */
async function lines(p: Project, of: string, depth: number, names: Record<string, string>, who?: Person): Promise<string[]> {
  const a = await x.connections(p, of, depth, who)
  expectSound(a)
  return edgesOf(a, names)
}
const refusal = (res: { status: number; body: any }) => ({ status: res.status, code: res.body?.error?.code })
const states = (groups: readonly ConnectionGroup[], kind: string) => groups.find((g) => g.kind === kind)?.states

describe('one page of each kind', () => {
  let s: Shop
  beforeAll(async () => {
    s = await aShop()
  })
  const ask = (of: string, depth: number) => lines(s.p, s.names[of as keyof Shop['names']], depth, s.names)

  test('a criterion with depth 3: from the line of the meeting to the pull request and the test', async () => {
    const a = await x.connections(s.p, s.names['1.1'], 3)
    expectSound(a)
    expect(edgesOf(a, s.names)).toEqual([
      '1.1 asked_by theme',
      '1.1 built_by accept',
      '1.1 decided_in meeting',
      '1.1 designed_in design',
      '1.1 proved_by day14',
      'accept built_by pr',
      'design built_by accept',
    ])
    // what each of them says
    expect(edge(a, s.names['1.1'], 'decided_in', s.names.meeting)!.quote).toBe('we take everything back within 14 days')
    expect(nodeOf(a, s.names['1.1'])).toEqual({ ref: s.names['1.1'], kind: 'criterion', key: '1.1', title: CRITERIA.a, state: 'proved', fact: { code: 'tests', total: 1, done: 1 }, place: { documentId: s.returns.requirements, documentKind: 'requirements', spec: s.returns.slug, page: 'Returns', anchor: '1.1' } })
    expect(nodeOf(a, s.names.meeting)).toEqual({ ref: s.names.meeting, kind: 'knowledge', key: null, title: 'Meeting of 3 March.md', state: 'here', fact: { code: 'heading', text: 'Decisions' }, place: {} })
    expect(nodeOf(a, s.names.theme)).toMatchObject({ key: 'THM-1', title: 'Returns are hard', state: 'open', fact: { code: 'people', count: 1 } })
    expect(nodeOf(a, s.names.design)).toMatchObject({ title: 'Design', state: 'open', place: { documentKind: 'design', spec: s.returns.slug, page: 'Returns' } })
    expect(nodeOf(a, s.names.accept)).toMatchObject({ key: s.accept.key, title: 'Accept returns', state: 'backlog', fact: null })
    expect(nodeOf(a, s.names.pr)).toEqual({ ref: s.names.pr, kind: 'pull_request', key: '#219', title: 'Accept returns #219', state: 'merged', fact: null, place: { url: 'https://github.com/Octo/Shop/pull/219', repository: 'Octo/Shop' } })
    expect(nodeOf(a, s.names.day14)).toMatchObject({ key: 'TC-1', title: 'A return on day 14', state: 'proved', fact: { code: 'result', result: 'pass' } })
    expect([a.missing, a.closed]).toEqual([[], []])
    // the counts say what is there
    expect(a.groups.map((g) => [g.kind, g.count, g.shown])).toEqual([['knowledge', 1, 1], ['theme', 1, 1], ['design', 1, 1], ['work_item', 1, 1], ['pull_request', 1, 1], ['test', 1, 1]])
    expect(states(a.groups, 'test')).toEqual({ proved: 1 })
    // the nearest first
    expect(a.nodes.at(-1)!.ref).toBe(s.names.pr)
  })

  const SPEC = ['returns asked_by theme', 'returns built_by accept', 'returns built_by giver', 'returns decided_in hidden:1', 'returns decided_in meeting', 'returns designed_in design', 'returns proved_by day14']
  const WORK = ['design built_by accept', 'design built_by giver']
  const FROM_CRITERION = ['1.1 built_by accept', '1.1 designed_in design', '1.1 proved_by day14', 'design built_by accept']
  const KINDS: Record<string, [string[], string[]]> = {
    '1.1': [['1.1 asked_by theme', '1.1 built_by accept', '1.1 decided_in meeting', '1.1 designed_in design', '1.1 proved_by day14', 'design built_by accept'], ['accept built_by pr']],
    '1': [['1 asked_by theme', '1 built_by accept', '1 built_by giver', '1 decided_in hidden:1', '1 decided_in meeting', '1 designed_in design', '1 proved_by day14', ...WORK], ['accept built_by pr']],
    returns: [[...SPEC, ...WORK, 'checkout changed_by returns'], ['accept built_by pr']],
    checkout: [['checkout built_by cart', 'checkout changed_by returns', 'checkout designed_in billing'], ['returns asked_by theme', 'returns built_by accept', 'returns built_by giver', 'returns designed_in design', 'returns proved_by day14', ...WORK, 'accept built_by pr']],
    rule: [['rule designed_in billing'], []],
    billing: [['checkout designed_in billing'], []],
    design: [['returns designed_in design', ...WORK], ['returns asked_by theme', 'returns decided_in hidden:1', 'returns decided_in meeting', 'checkout changed_by returns', 'accept built_by pr']],
    meeting: [['1.1 decided_in meeting'], [...FROM_CRITERION, 'accept built_by pr']],
    theme: [['returns asked_by theme', 'theme asked_by feedback'], ['returns built_by accept', 'returns built_by giver', 'returns designed_in design', 'returns proved_by day14', ...WORK, 'accept built_by pr']],
    accept: [['1.1 built_by accept', 'accept built_by pr', 'returns built_by accept'], ['1.1 decided_in meeting']],
    pr: [['accept built_by pr'], ['1.1 built_by accept', '1.1 decided_in meeting', 'returns built_by accept']],
    day14: [['1.1 proved_by day14'], ['1.1 decided_in meeting']],
  }
  for (const [of, [near, far]] of Object.entries(KINDS)) {
    test(`${of}: one step away, and three`, async () => {
      const plain = (all: string[]) => all.map((l) => l.replace(/feedback:.*$/, 'feedback')).sort()
      expect(plain(await ask(of, 1))).toEqual([...near].sort())
      expect(plain(await ask(of, 3))).toEqual([...near, ...far].sort())
    })
  }

  test('the pull request itself says its title and state, however its repository is written', async () => {
    const a = await x.connections(s.p, 'pull_request:github/OCTO/shop#219')
    expect(a.of).toBe(s.names.pr)
    expect(nodeOf(a, s.names.pr)).toMatchObject({ key: '#219', title: 'Accept returns #219', state: 'merged', place: { url: 'https://github.com/Octo/Shop/pull/219', repository: 'Octo/Shop' } })
  })

  test('without a depth it is one step; `document:` stands for whichever page the document is; a number is read as people write it', async () => {
    const bare = Connections.parse((await x.w.call(P.viewer, 'GET', x.path(s.p, s.names.checkout))).body)
    expect(bare).toEqual(await x.connections(s.p, s.names.checkout, 1))
    expect(await x.connections(s.p, `document:${s.checkout.id}`)).toEqual(bare)
    expect((await x.connections(s.p, `document:${s.returns.requirements}`)).of).toBe(s.names.returns)
    expect((await x.connections(s.p, `document:${s.returns.tasks}`)).of).toBe(s.names.returns)
    expect((await x.connections(s.p, `document:${s.returns.design}`)).of).toBe(s.names.design)
    expect((await x.connections(s.p, `criterion:${s.returns.requirements}/Requirement 1.1`)).of).toBe(s.names['1.1'])
    expect((await x.connections(s.p, `requirement:${s.checkout.id}/req-chk-001`)).of).toBe(s.names.rule)
  })
})

describe('every link that a page has', () => {
  /** The refs of what today's tabs of a document show: Links, Linked from, Sources, Connected, and the rules that a spec changes. */
  async function tabsOf(documentId: string, o: { feature?: boolean; specId?: string } = {}): Promise<string[]> {
    const get = (path: string) => x.ok(P.viewer, 'GET', path)
    const refs = new Set<string>()
    const ofDocument = (d: { documentId?: string; id?: string; kind: string; specId?: string | null }): string => {
      const id = (d.documentId ?? d.id)!
      return d.kind === 'feature' ? `feature:${id}` : ['design', 'system_design', 'contract'].includes(d.kind) ? `design:${id}` : ['requirements', 'bugfix', 'tasks'].includes(d.kind) ? `spec:${d.specId}` : `page:${id}`
    }
    const kinds = new Map(((await x.w.t.admin`select id, kind, name, project_id as "projectId", spec_id as "specId" from spec_documents`) as Array<{ id: string; kind: string; name: string | null; projectId: string; specId: string | null }>).map((d) => [d.id, d]))
    for (const l of (await get(`/documents/${documentId}/links`)).items) {
      if (l.kind === 'document') refs.add(ofDocument(kinds.get(l.targetDocumentId)!))
      else if (l.kind === 'code') refs.add(`code:${l.repository ?? ''}/${l.targetPath}`)
      // the address of a feature or of a theme is that thing
      else if (/\/features\/checkout$/.test(l.href)) refs.add(`feature:${[...kinds.values()].find((d) => d.kind === 'feature' && d.name === 'checkout' && d.projectId === kinds.get(documentId)!.projectId)!.id}`)
      else if (!/\/themes\/THM-\d+$/.test(l.href)) refs.add(`source:${l.id}`)
    }
    for (const b of (await get(`/documents/${documentId}/backlinks`)).items) refs.add(ofDocument(b))
    for (const r of (await get(`/documents/${documentId}/sources`)).items) refs.add(!r.readable ? 'hidden' : r.kind === 'knowledge' && r.fileId ? `knowledge:${r.fileId}` : r.kind === 'work_item' ? 'work_item' : `source:${r.id}`)
    if (o.specId) for (const c of (await get(`/specs/${o.specId}/rule-changes`)).items) refs.add(`feature:${c.feature.id}`)
    if (o.feature) {
      const c = await get(`/documents/${documentId}/connected`)
      for (const s of c.specs) refs.add(`spec:${s.id}`)
      for (const d of [...c.designs, ...c.systemDesigns]) refs.add(`design:${d.documentId ?? d.id}`)
      for (const i of c.workItems) refs.add(`work_item:${i.id}`)
      for (const t of c.testCases ?? []) refs.add(`test:${t.id}`)
      for (const t of c.themes ?? []) refs.add(`theme:${t.id}`)
      for (const l of c.codeLinks) refs.add(`code:/${l.targetPath}`)
    }
    return [...refs].sort()
  }

  test('ten pages: all that is on the five tabs of today is in the answer, each thing once', async () => {
    const pages: Array<{ p: Project; of: string; documentId: string; specId?: string; feature?: boolean }> = []
    for (let i = 0; i < 2; i++) {
      x.w.clock.now += 3_601_000
      const s = await aShop()
      const other = await x.document(s.p, { kind: 'feature', name: 'search', title: 'Search' })
      await x.write(other.id, `# Search\n\nSee [docs](https://docs.shop.test/search) and [billing](../steering/design-billing.md) and [THM-${s.theme.number}](https://app.nexgile.test/o/${x.c.orgA.slug}/specs/${s.p.key}/feedback/themes/THM-${s.theme.number}).\n`)
      await x.write(s.billing.id, `# Billing\n\nFor [Checkout](https://app.nexgile.test/o/${x.c.orgA.slug}/specs/${s.p.key}/features/checkout). Code: [pay.ts](../../src/pay.ts), [pay.ts](../../src/pay.ts#L3).\n`)
      await x.source(s.returns.requirements, '2.1', { kind: 'web', url: 'https://law.shop.test/returns', title: 'The law', quote: 'Money goes back the way it came.' })
      await x.source(s.returns.requirements, '#introduction', { kind: 'statement', statement: 'We promise this on every receipt.' })
      await x.source(s.checkout.id, 'REQ-CHK-001', { kind: 'work_item', workItemId: s.accept.id })
      await x.changes(s.p, s.returns, '1.1', s.rule)
      pages.push(
        { p: s.p, of: s.names.checkout, documentId: s.checkout.id, feature: true },
        { p: s.p, of: `feature:${other.id}`, documentId: other.id, feature: true },
        { p: s.p, of: s.names.billing, documentId: s.billing.id },
        { p: s.p, of: s.names.returns, documentId: s.returns.requirements, specId: s.returns.id },
        { p: s.p, of: s.names.design, documentId: s.returns.design },
      )
    }
    expect(pages.length).toBe(10)
    let seen = 0
    for (const { p, of, documentId, ...o } of pages) {
      const a = await x.connections(p, of, o.feature ? 3 : 1)
      expectSound(a)
      const refs = refsOf(a)
      const tabs = await tabsOf(documentId, o)
      const missing = tabs.filter((r) => (r === 'hidden' ? !a.nodes.some((n) => 'hidden' in n) : r === 'work_item' ? !refs.some((n) => n.startsWith('work_item:')) : !refs.includes(r)))
      expect({ of, missing }).toEqual({ of, missing: [] })
      seen += tabs.length
    }
    expect(seen).toBeGreaterThanOrEqual(40)
  })
})

describe('the other links', () => {
  test('a rule and the criterion that changes it, the code it rests on, the tests that check it', async () => {
    const s = await aShop()
    await x.changes(s.p, s.returns, '1.1', s.rule)
    const later = await x.rule(s.p, s.checkout.id, 'REQ-CHK-002', 'Later.', 1)
    await x.changes(s.p, s.returns, '1.2', later, 'proposed')
    await x.evidence(s.p, s.checkout.id, 'REQ-CHK-001', { path: 'src/returns.ts', from: 3, to: 7, state: 'checked' })
    await x.evidence(s.p, s.checkout.id, 'REQ-CHK-001', { path: 'src/returns.ts', from: 20, to: 22, state: 'changed' })
    const own = await x.test(s.p, 'The rule itself', [])
    await x.w.t.admin`insert into test_case_rules (id, org_id, project_id, case_id, rule_id, status, source, created_at, decided_at) values (${Bun.randomUUIDv7()}, ${x.A}, ${s.p.id}, ${own.id}, ${s.rule}, 'accepted', 'person', now(), now())`
    await x.result(s.p, own.id, 'fail')
    const names = { ...s.names, code: 'code:octo/shop/src/returns.ts', own: `test:${own.id}` }

    const rule = await x.connections(s.p, s.names.rule, 3)
    expectSound(rule)
    expect(edgesOf(rule, names)).toEqual([
      '1.1 built_by accept', '1.1 designed_in design', '1.1 proved_by day14', 'accept built_by pr', 'design built_by accept',
      'rule built_by code', 'rule changed_by 1.1', 'rule designed_in billing', 'rule proved_by own',
    ])
    expect(nodeOf(rule, names.code)).toMatchObject({ title: 'returns.ts', state: 'changed', fact: { code: 'places', count: 2 }, place: { repository: 'octo/shop', path: 'src/returns.ts' } })
    // its own test failed
    expect(nodeOf(rule, s.names.rule)).toMatchObject({ kind: 'requirement', key: 'REQ-CHK-001', title: 'The system shall take returns for 14 days.', state: 'failed', fact: { code: 'tests', total: 1, done: 0 } })
    // lines that were named for words that the rule no longer has show nothing of what it says now, unless the code itself changed
    const paths = ['src/one.ts', 'src/two.ts', 'src/three.ts']
    const [one, two, three, before, now] = [...paths, 'b'.repeat(64), 'c'.repeat(64)] as [string, string, string, string, string]
    await x.w.t.admin`update feature_rules set text_key = ${now} where id = ${s.rule}`
    for (const [path, from, state, wording] of [[one, 1, 'checked', before], [one, 5, 'checked', now], [two, 1, 'checked', now], [three, 1, 'changed', before]] as const) {
      await x.evidence(s.p, s.checkout.id, 'REQ-CHK-001', { path, from, to: from + 1, state, wording })
    }
    for (const of of [s.names.rule, s.names.checkout]) {
      const answer = await x.connections(s.p, of)
      expect(paths.map((path) => nodeOf(answer, `code:octo/shop/${path}`).state)).toEqual(['earlier', 'ok', 'changed'])
    }

    // from the other end, and a change that nobody accepted is none
    expect(await lines(s.p, s.names['1.1'], 1, names)).toContain('rule changed_by 1.1')
    expect((await lines(s.p, s.names['1.2'], 1, names)).filter((l) => l.includes('changed_by'))).toEqual([])
    // of the whole page they say which rule they are about
    const page = await x.connections(s.p, s.names.checkout)
    expect(edge(page, s.names.checkout, 'built_by', names.code)!.places).toEqual(['REQ-CHK-001'])
    expect(edge(page, s.names.checkout, 'proved_by', names.own)!.places).toEqual(['REQ-CHK-001'])
  })

  test('contradictions: an open point between two texts, and two specs that want something else; none once somebody decided', async () => {
    const s = await aShop()
    const swaps = await x.spec(s.p, 'Swaps')
    const [a, b] = [s.returns.id, swaps.id].sort()
    await x.w.t.admin`insert into spec_overlaps (id, org_id, spec_a, spec_b, level) values (${Bun.randomUUIDv7()}, ${x.A}, ${a!}, ${b!}, 'conflict')`
    const point = Bun.randomUUIDv7()
    await x.w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source) values (${point}, ${x.A}, ${s.p.id}, 1, 'contradiction', 'open', '14 or 30 days', 'person')`
    await x.w.t.admin`insert into open_point_sides (id, org_id, project_id, point_id, position, kind, document_id) values (${Bun.randomUUIDv7()}, ${x.A}, ${s.p.id}, ${point}, 1, 'document', ${s.returns.requirements})`
    for (const [i, file] of [s.meeting, s.minutes].entries()) {
      await x.w.t.admin`insert into open_point_sides (id, org_id, project_id, point_id, position, kind, file_id, quote, quote_sha256) values (${Bun.randomUUIDv7()}, ${x.A}, ${s.p.id}, ${point}, ${i + 2}, 'knowledge', ${file}, ${'Thirty days'}, ${'0'.repeat(64)})`
    }
    const against = async (of: string, who?: Person) => (await lines(s.p, of, 1, { ...s.names, swaps: `spec:${swaps.id}` }, who)).filter((l) => l.includes('contradicts')).map((l) => l.split(' contradicts ').sort().join(' and '))
    expect((await against(s.names.returns, P.owner)).sort()).toEqual(['meeting and returns', 'minutes and returns', 'returns and swaps'])
    // that there is something against it is said, not what
    expect((await against(s.names.returns)).sort()).toEqual(['hidden:2 and returns', 'meeting and returns', 'returns and swaps'])
    expect(JSON.stringify(await x.connections(s.p, s.names.returns))).not.toContain('Board')
    expect(await against(`spec:${swaps.id}`)).toEqual(['returns and swaps'])
    expect((await against(s.names.meeting)).sort()).toEqual(['hidden:1 and meeting', 'meeting and returns'])
    // it is no step on the way to something else
    expect((await lines(s.p, s.names['1.1'], 3, s.names)).filter((l) => l.includes('contradicts'))).toEqual([])

    await x.w.t.admin`update open_points set state = 'decided', decided_at = now(), decision = '14' where id = ${point}`
    await x.w.t.admin`update spec_overlaps set agreed_at = now(), agreed_how = 'Together', agreed_key = ${'0'.repeat(64)} where spec_a = ${a!}`
    expect(await against(s.names.returns, P.owner)).toEqual([])
  })

  test('a page of the project: its links both ways, what it mentions, its web addresses, and the items it was put on', async () => {
    const p = await x.project()
    const wiki = await x.document(p, { kind: 'product', name: 'handbook', title: 'Handbook' })
    const billing = await x.document(p, { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' })
    const checkout = await x.document(p, { kind: 'feature', name: 'checkout', title: 'Checkout' })
    const item = await x.item(p, 'Write it down')
    const theme = await x.theme(p, 'Hard to find')
    const voice = await x.feedback(p, 'Where is it?')
    const file = await x.file(p.id, 'Notes.md', 'Words.')
    const at = (path: string) => `https://app.nexgile.test/o/${x.c.orgA.slug}/specs/${p.key}/${path}`
    await x.write(wiki.id, `# Handbook\n\n[billing](../steering/design-billing.md), [Checkout](${at('features/checkout')}), [${item.key}](${at(`items/${item.key}`)}), [THM-${theme.number}](${at(`feedback/themes/THM-${theme.number}`)}), [FB-1](${at('feedback/FB-1')}), [the law](https://law.shop.test/returns), <mailto:ann@people.test>, [pay.ts](../../src/pay.ts).\n`)
    await x.w.t.admin`insert into knowledge_links (id, org_id, file_id, target_type, target_id) values (${Bun.randomUUIDv7()}, ${x.A}, ${file}, 'document', ${wiki.id})`
    await x.w.t.admin`insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id, heading, heading_text) values (${Bun.randomUUIDv7()}, ${x.A}, ${p.id}, ${item.id}, 'document', ${billing.id}, 'the-table', 'The table')`
    const names = { wiki: `page:${wiki.id}`, billing: `design:${billing.id}`, checkout: `feature:${checkout.id}`, item: `work_item:${item.id}`, theme: `theme:${theme.id}`, voice: `feedback:${voice}`, file: `knowledge:${file}`, pay: 'code:/src/pay.ts' }
    const a = await x.connections(p, names.wiki)
    expectSound(a)
    const law = a.nodes.filter(isOpen).find((n) => n.kind === 'source')!
    expect(law).toMatchObject({ source: 'web', title: 'https://law.shop.test/returns', state: null, place: { url: 'https://law.shop.test/returns' } })
    expect(edgesOf(a, { ...names, law: law.ref })).toEqual(['wiki asked_by theme', 'wiki asked_by voice', 'wiki refers_to billing', 'wiki refers_to checkout', 'wiki refers_to file', 'wiki refers_to item', 'wiki refers_to law', 'wiki refers_to pay'])
    // from the other ends
    expect(await lines(p, names.checkout, 1, names)).toEqual(['wiki refers_to checkout'])
    expect(await lines(p, names.file, 1, names)).toEqual(['wiki refers_to file'])
    expect(await lines(p, names.theme, 1, names)).toEqual(['wiki asked_by theme'])
    expect(await lines(p, names.item, 1, names)).toEqual(['billing built_by item', 'wiki refers_to item'])
    const design = await x.connections(p, names.billing)
    expect(edgesOf(design, names)).toEqual(['billing built_by item', 'wiki refers_to billing'])
    expect(edge(design, names.billing, 'built_by', names.item)!.places).toEqual(['#the-table'])
    // what a page only names is an end
    expect(await lines(p, names.wiki, 3, { ...names, law: law.ref })).toEqual(edgesOf(a, { ...names, law: law.ref }))
  })

  test('a page that names a phase and an open point by their addresses: each has its name, and not in the address of another organisation', async () => {
    const p = await x.project()
    const page = await x.document(p, { kind: 'product', name: 'one-page', title: 'One page' })
    const phase = Bun.randomUUIDv7()
    await x.w.t.admin`insert into spec_project_phases (id, org_id, project_id, name, position) values (${phase}, ${x.A}, ${p.id}, 'Payments', 0)`
    await x.w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source) values (${Bun.randomUUIDv7()}, ${x.A}, ${p.id}, 3, 'assumption', 'open', 'Which bank?', 'person')`
    const at = (path: string, org: string = x.c.orgA.slug, key = p.key) => `https://app.nexgile.test/o/${org}/specs/${key}/${path}`
    const links = [at(`items/roadmap#phase-${phase}`), at('open-points/OP-3'), at('open-points/OP-3', 'somebody-else'), at('open-points/OP-3', undefined, 'OTHER'), at('open-points/OP-39'), at(`items/roadmap#phase-${Bun.randomUUIDv7()}`)]
    await x.write(page.id, `# One page\n\n${links.map((href, i) => `[Link ${i}](${href})`).join(', ')}\n`)
    const a = await x.connections(p, `page:${page.id}`)
    expectSound(a)
    const named = new Map(a.nodes.filter(isOpen).filter((n) => n.kind === 'source').map((n) => [n.place.url, n.title]))
    expect(links.map((href) => named.get(href))).toEqual(['Payments', 'OP-3 Which bank?', ...links.slice(2)])
  })

  test('an item that rests on a feature is the work on the rules that it names, and on none that it leaves out', async () => {
    const p = await x.project()
    const [due, other] = [await x.document(p, { kind: 'feature', name: 'due', title: 'Reminders' }), await x.document(p, { kind: 'feature', name: 'other', title: 'Others' })]
    const rules = ['REQ-DUE-002', 'REQ-DUE-003', 'REQ-DUE-0021']
    const texts = (which: string) => `# ${which}\n\n## Requirements\n\n${rules.map((ref) => `- ${ref}: The system shall do ${ref.slice(-3)}.`).join('\n')}\n`
    for (const [i, ref] of rules.entries()) for (const feature of [due, other]) await x.rule(p, feature.id, ref, `The system shall do ${ref.slice(-3)}.`, i)
    await x.write(due.id, texts('Reminders'))
    await x.write(other.id, texts('Others'))
    const first = await x.item(p, 'Wait longer', { description: { purpose: 'Reminders, REQ-DUE-002: after 21 days.', acceptance: ['No letter on day 21'], outOfScope: 'The second reminder (REQ-DUE-003)' } })
    const second = await x.item(p, 'The fee', { description: { acceptance: ['The fee of req-due-003 is 5.00'] } })
    const third = await x.item(p, 'No rule by its number')
    for (const item of [first, second, third, first]) {
      const heading = item === first ? 'requirements' : null
      await x.w.t.admin`insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id, heading, heading_text) values (${Bun.randomUUIDv7()}, ${x.A}, ${p.id}, ${item.id}, 'document', ${due.id}, ${heading}, ${heading}) on conflict do nothing`
    }
    await x.pullRequest(p, first, 7)
    const names = { two: `requirement:${due.id}/REQ-DUE-002`, three: `requirement:${due.id}/REQ-DUE-003`, long: `requirement:${due.id}/REQ-DUE-0021`, elsewhere: `requirement:${other.id}/REQ-DUE-002`, due: `feature:${due.id}`, first: `work_item:${first.id}`, second: `work_item:${second.id}`, third: `work_item:${third.id}`, pr: 'pull_request:github/octo/shop#7' }
    expect(await lines(p, names.two, 3, names)).toEqual(['first built_by pr', 'two built_by first'])
    expect(await lines(p, names.three, 3, names)).toEqual(['three built_by second'])
    expect(await lines(p, names.long, 3, names)).toEqual([])
    expect(await lines(p, names.elsewhere, 3, names)).toEqual([])
    // from the other ends
    expect(await lines(p, names.first, 1, names)).toEqual(['first built_by pr', 'first refers_to due', 'two built_by first'])
    expect(await lines(p, names.third, 1, names)).toEqual(['third refers_to due'])
  })

  test('a number in Chinese, Japanese and Korean, where no space stands between it and the words: the item and the design name the rule', async () => {
    const p = await x.project()
    const due = await x.document(p, { kind: 'feature', name: 'due', title: 'Reminders' })
    for (const [i, ref] of ['REQ-DUE-002', 'REQ-DUE-0021'].entries()) await x.rule(p, due.id, ref, `The system shall do ${ref.slice(-3)}.`, i)
    await x.write(due.id, '# Reminders\n\n## Requirements\n\n- REQ-DUE-002: The system shall do 002.\n- REQ-DUE-0021: The system shall do 021.\n')
    const names: Record<string, string> = { two: `requirement:${due.id}/REQ-DUE-002`, long: `requirement:${due.id}/REQ-DUE-0021` }
    for (const [language, words] of [['chinese', '根据REQ-DUE-002发送提醒'], ['japanese', 'これはREQ-DUE-002に従う'], ['korean', 'REQ-DUE-002를 따른다']] as const) {
      const item = await x.item(p, language, { description: { purpose: words } })
      await x.w.t.admin`insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id) values (${Bun.randomUUIDv7()}, ${x.A}, ${p.id}, ${item.id}, 'document', ${due.id})`
      names[language] = `work_item:${item.id}`
    }
    const design = await x.document(p, { kind: 'system_design', name: 'design-due', title: 'Due', scope: 'service' })
    await x.w.t.admin`update spec_documents set design_scope = 'feature', design_feature_id = ${due.id} where id = ${design.id}`
    await x.write(design.id, '# Due\n\n根据REQ-DUE-002至REQ-DUE-004发送提醒。\n')
    names.design = `design:${design.id}`
    expect(await lines(p, names.two!, 1, names)).toEqual(['two built_by chinese', 'two built_by japanese', 'two built_by korean', 'two designed_in design'])
    expect(await lines(p, names.long!, 1, names)).toEqual([])
  })

  test('QAL-2: an item without a spec is the work on the rules of a feature whose numbers it has among its requirements', async () => {
    const p = await x.project()
    const due = await x.document(p, { kind: 'feature', name: 'due', title: 'Reminders' })
    for (const [i, ref] of ['REQ-DUE-002', 'REQ-DUE-003'].entries()) await x.rule(p, due.id, ref, `The system shall do ${ref.slice(-3)}.`, i)
    await x.write(due.id, '# Reminders\n\n## Requirements\n\n- REQ-DUE-002: The system shall do 002.\n- REQ-DUE-003: The system shall do 003.\n')
    const spec = await x.spec(p, 'Returns', { features: [due.id] })
    const wish = await x.item(p, 'Remind by post', { requirementIds: ['REQ-DUE-002'] })
    const typed = await x.item(p, 'Typed by hand', { requirementIds: ['reminders:req-due-002', 'REQ-DUE-009', '1.1'] })
    const ofSpec = await x.item(p, 'Of the spec', { specId: spec.id, requirementIds: ['REQ-DUE-003'] })
    const names = { two: `requirement:${due.id}/REQ-DUE-002`, three: `requirement:${due.id}/REQ-DUE-003`, wish: `work_item:${wish.id}`, typed: `work_item:${typed.id}`, ofSpec: `work_item:${ofSpec.id}` }
    expect(await lines(p, names.two, 1, names)).toEqual(['two built_by typed', 'two built_by wish'])
    expect((await lines(p, names.three, 1, names)).filter((line) => line.includes('ofSpec'))).toEqual([])
    expect(await lines(p, names.wish, 1, names)).toEqual(['two built_by wish'])
    expect(await lines(p, names.typed, 1, names)).toEqual(['two built_by typed'])
    // the rule is gone: nothing says that it is built
    await x.w.t.admin`update feature_rules set gone_at = now() where document_id = ${due.id} and ref = 'REQ-DUE-002'`
    expect(await lines(p, names.wish, 1, names)).toEqual([])
  })

  test('QAL-2: a feature in the Context of an item without a spec says of which rule a number is that two features have', async () => {
    const p = await x.project()
    const due = await x.document(p, { kind: 'feature', name: 'due', title: 'Reminders' })
    const lapse = await x.document(p, { kind: 'feature', name: 'lapse', title: 'Lapse' })
    for (const [doc, only] of [[due, 'REQ-DUE-003'], [lapse, 'REQ-DUE-004']] as const) {
      for (const [i, ref] of ['REQ-DUE-002', only].entries()) await x.rule(p, doc.id, ref, `The system shall do ${ref}, ${i}.`, i)
      await x.write(doc.id, `# Rules\n\n## Requirements\n\n- REQ-DUE-002: The system shall do it.\n- ${only}: The system shall say it.\n`)
    }
    const numbers = ['REQ-DUE-002', 'REQ-DUE-003']
    const about = await x.ok(P.editor, 'POST', `/spec-projects/${p.id}/work-items`, { title: 'About lapse', contextDocumentId: lapse.id, requirementIds: numbers })
    const bare = await x.item(p, 'Numbers only', { requirementIds: numbers })
    const names = {
      dueTwo: `requirement:${due.id}/REQ-DUE-002`, dueThree: `requirement:${due.id}/REQ-DUE-003`, lapseTwo: `requirement:${lapse.id}/REQ-DUE-002`,
      about: `work_item:${about.id}`, bare: `work_item:${bare.id}`, lapse: `feature:${lapse.id}`,
    }
    const built = async (of: string) => (await lines(p, of, 1, names)).filter((line) => line.includes('built_by'))
    expect(await built(names.lapseTwo)).toEqual(['lapseTwo built_by about', 'lapseTwo built_by bare'])
    expect(await built(names.dueTwo)).toEqual(['dueTwo built_by bare'])
    // a number that only the other feature has
    expect(await built(names.dueThree)).toEqual(['dueThree built_by about', 'dueThree built_by bare'])
    expect(await built(names.about)).toEqual(['dueThree built_by about', 'lapseTwo built_by about'])
    expect(await built(names.bare)).toEqual(['dueThree built_by bare', 'dueTwo built_by bare', 'lapseTwo built_by bare'])
  })

  test('each kind of source of one criterion', async () => {
    const s = await aShop()
    const said = await x.ok(P.editor, 'POST', `/documents/${s.returns.requirements}/comment-threads`, { anchor: { type: 'document' }, body: 'Fourteen days, please.' })
    const [chat] = await x.w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id, title) values (gen_random_uuid(), ${x.A}, ${s.p.id}, ${P.editor.userId}, 'Mine') returning id`
    const [note] = await x.w.t.admin`insert into spec_agent_chat_attachments (id, org_id, chat_id, user_id, name, content_type, size_bytes, sha256, status, text)
      values (gen_random_uuid(), ${x.A}, ${chat.id}, ${P.editor.userId}, 'Call.docx', 'text/plain', 10, ${'0'.repeat(64)}, 'ready', ${'We pay back within a week.\n'}) returning id`
    const comment = await x.source(s.returns.requirements, '2.1', { kind: 'comment', commentId: said.comments[0].id })
    const mine = await x.source(s.returns.requirements, '2.1', { kind: 'attachment', attachmentId: note.id, quote: 'We pay back within a week' })
    const web = await x.source(s.returns.requirements, '2.1', { kind: 'web', url: 'https://law.shop.test/returns', title: 'The law', quote: 'Money goes back the way it came.' })
    const words = await x.source(s.returns.requirements, '2.1', { kind: 'statement', statement: 'The same card, always.' })
    await x.source(s.returns.requirements, '2.1', { kind: 'work_item', workItemId: s.giver.id })
    const of = `criterion:${s.returns.requirements}/2.1`
    const a = await x.connections(s.p, of, 1, P.editor)
    expectSound(a)
    expect(nodeOf(a, `source:${comment.id}`)).toMatchObject({ source: 'comment', title: 'Fourteen days, please.', fact: { code: 'said', name: expect.any(String) } })
    expect(nodeOf(a, `source:${mine.id}`)).toMatchObject({ source: 'attachment', title: 'Call.docx' })
    expect(nodeOf(a, `source:${web.id}`)).toMatchObject({ source: 'web', title: 'The law', place: { url: 'https://law.shop.test/returns' } })
    expect(edge(a, of, 'decided_in', `source:${web.id}`)!.quote).toBe('Money goes back the way it came.')
    expect(nodeOf(a, `source:${words.id}`)).toMatchObject({ source: 'statement', title: 'The same card, always.' })
    expect(edge(a, of, 'decided_in', s.names.giver)).toBeDefined()
    // the file of somebody's own chat is theirs only
    const others = await x.connections(s.p, of, 1, P.viewer)
    expect(others.nodes.filter((n) => 'hidden' in n)).toEqual([{ ref: 'hidden:1', kind: 'source', hidden: true }])
    expect([others.nodes.length, others.edges.length]).toEqual([a.nodes.length, a.edges.length])
    expect(JSON.stringify(others)).not.toContain(mine.id)
    expect(JSON.stringify(others)).not.toContain('Call.docx')
  })
})

describe('who asks', () => {
  let s: Shop
  beforeAll(async () => {
    s = await aShop({ guest: true })
  })

  test('every role reads the same, and a guest of the project what its viewer reads', async () => {
    for (const of of Object.values(s.names)) {
      if (of === s.names.minutes || of === s.names.cart) continue
      const viewer = await x.connections(s.p, of, 3)
      for (const who of [P.commenter, P.editor, P.guest]) expect(await x.connections(s.p, of, 3, who)).toEqual(viewer)
    }
  })

  test('a guest does not read what was found in the code: a rule that rests on it has a thing they cannot open, and a link in the text stays', async () => {
    await x.evidence(s.p, s.checkout.id, 'REQ-CHK-001', { path: 'src/returns.ts', from: 3, to: 7, state: 'checked' })
    const [viewer, guest] = [await x.connections(s.p, s.names.checkout, 2), await x.connections(s.p, s.names.checkout, 2, P.guest)]
    const code = 'code:octo/shop/src/returns.ts'
    expect(nodeOf(viewer, code)).toMatchObject({ title: 'returns.ts' })
    expectSound(guest)
    expect(guest.nodes.filter((n) => 'hidden' in n)).toContainEqual(expect.objectContaining({ kind: 'code', hidden: true }))
    expect([guest.nodes.length, guest.edges.length]).toEqual([viewer.nodes.length, viewer.edges.length])
    expect(JSON.stringify(guest)).not.toContain('returns.ts')
    // what somebody wrote into the document is in the document they read
    expect(nodeOf(guest, s.names.cart)).toEqual(nodeOf(viewer, s.names.cart))
  })

  test('the line of the meeting, from the requirement and from the file: the passage that its page opens at', async () => {
    const [source] = (await x.ok(P.viewer, 'GET', `/documents/${s.returns.requirements}/sources`)).items.filter((one: { anchor: string }) => one.anchor === '1.1')
    const from = edge(await x.connections(s.p, s.names['1.1']), s.names['1.1'], 'decided_in', s.names.meeting)!
    const words = [{ passage: source.id, quote: 'we take everything back within 14 days' }]
    const back = edge(await x.connections(s.p, s.names.meeting), s.names['1.1'], 'decided_in', s.names.meeting)!
    // no meeting's transcript: nobody says who said it, and when
    expect([from.quote, from.words]).toEqual(['we take everything back within 14 days', words])
    expect([back.quote, back.words]).toEqual([from.quote, words])
    // the page of the file finds it
    const text = await x.ok(P.viewer, 'GET', `/knowledge/${s.meeting}/text?passage=${source.id}`)
    expect(JSON.stringify(text)).toContain('we take everything back within 14 days')
    // nothing of it for who may not open the file, and none where no words are
    const viewer = await x.connections(s.p, s.names['1.2'], 1)
    expect(viewer.edges.filter((e) => e.words !== undefined)).toEqual([])
    expect((await x.connections(s.p, s.names['1.1'], 3)).edges.filter((e) => e.words !== undefined)).toHaveLength(1)
  })

  test('LNK-3: a line of a transcript has the person and the minute, from the requirement and from the file, whatever the speakers are called today', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Parcels')
    const say = (start: number, speaker: string | null, text: string) => ({ start, end: start + 3, speaker, text })
    const [late, soon, other] = ['A member has a whole month for it.', 'Everybody else has fourteen days.', 'Nobody asked for more than that.']
    const talk = [say(750, 'Speaker 1', 'How long may a customer keep a parcel?'), say(756, 'Speaker 2', soon), say(1210, 'Speaker 1', late), say(3700, null, other)]
    const file = await x.meeting(p.id, 'Weekly.vtt', talk)
    const source = (at: string, quote: string) => x.source(spec.requirements, at, { kind: 'knowledge', fileId: file, quote })
    await source('1.1', late)
    await source('1.1', soon)
    await source('1.2', other)
    const at = (n: string) => `criterion:${spec.requirements}/${n}`
    const wordsOf = async (from: string, n: string) => edge(await x.connections(p, from), at(n), 'decided_in', `knowledge:${file}`)!.words!.map(({ quote, speaker, second }) => [quote, speaker, second])
    // two sentences of one meeting, in the order they were said
    const said = (a: string, b: string) => [[soon, b, 756], [late, a, 1210]]
    for (const from of [at('1.1'), `knowledge:${file}`]) expect(await wordsOf(from, '1.1')).toEqual(said('Speaker 1', 'Speaker 2'))
    expect(await wordsOf(at('1.2'), '1.2')).toEqual([[other, null, 3700]])
    // named with the whole line of the text, the name and the time are not said twice
    await source('2.1', `**Speaker 2** (00:12:36): ${soon}`)
    expect(await wordsOf(at('2.1'), '2.1')).toEqual([[soon, 'Speaker 2', 756]])
    // one minute stands in the box, of two none
    expect(nodeOf(await x.connections(p, at('1.2')), `knowledge:${file}`).fact).toEqual({ code: 'minute', second: 3700 })
    expect(nodeOf(await x.connections(p, at('1.1')), `knowledge:${file}`).fact).toBeNull()
    expect(edge(await x.connections(p, at('1.1')), at('1.1'), 'decided_in', `knowledge:${file}`)!.quote).toBe(soon)

    // somebody names the speakers: the file has a new version, and the sources were made with the old names
    const chunk = await x.w.t.admin`select ordinal, heading_path[1] as heading, text from knowledge_chunks where file_id = ${file}`
    for (const c of chunk) {
      const named = (text: string) => text.replaceAll('Speaker 1', 'Schmidt, Anna').replaceAll('Speaker 2', 'Ben')
      await x.w.t.admin`update knowledge_chunks set heading_path = array[${named(c.heading)}], text = ${named(c.text)} where file_id = ${file} and ordinal = ${c.ordinal}`
    }
    expect(await wordsOf(at('1.1'), '1.1')).toEqual(said('Schmidt, Anna', 'Ben'))
    // KNW-4: a project that keeps no names says the minute alone, here and in the list of sources
    const paths = async () => (await x.ok(x.P.owner, 'GET', `/documents/${spec.requirements}/sources`)).items.filter((one: { anchor: string }) => one.anchor === '1.1').map((one: { headingPath: string[] }) => one.headingPath)
    expect((await paths()).flat().sort()).toEqual(['00:12:30 Speaker 1, Speaker 2', '00:20:10 Speaker 1'])
    await x.w.t.admin`update spec_projects set speaker_names = false where id = ${p.id}`
    for (const from of [at('1.1'), `knowledge:${file}`]) expect(await wordsOf(from, '1.1')).toEqual([[soon, null, 756], [late, null, 1210]])
    expect((await paths()).flat().sort()).toEqual(['00:12:30', '00:20:10'])
    await x.w.t.admin`update spec_projects set speaker_names = true where id = ${p.id}`
    // the words are not in its text any more: the minute they had stays, with nobody who is made up
    await x.w.t.admin`delete from knowledge_chunks where file_id = ${file}`
    expect(await wordsOf(at('1.1'), '1.1')).toEqual([[soon, null, 750], [late, 'Speaker 1', 1210]])

    // the same words in a document that has a time in its heading are no meeting's
    const agenda = await x.meeting(p.id, 'Agenda.md', talk, 'text/markdown')
    await x.source(spec.requirements, '1.2', { kind: 'knowledge', fileId: agenda, quote: soon })
    const plain = await x.connections(p, at('1.2'))
    expect(edge(plain, at('1.2'), 'decided_in', `knowledge:${agenda}`)!.words).toEqual([{ passage: expect.any(String), quote: soon }])
    expect(nodeOf(plain, `knowledge:${agenda}`).fact).toEqual({ code: 'heading', text: '00:12:30 Speaker 1, Speaker 2' })
  })

  test('LNK-3: a file that its source withdrew says so, and its words stay', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Parcels')
    const file = await x.file(p.id, 'Minutes.md', 'We take it back within 14 days.')
    await x.source(spec.requirements, '1.1', { kind: 'knowledge', fileId: file, quote: 'We take it back within 14 days' })
    const of = `criterion:${spec.requirements}/1.1`
    const read = async () => {
      const a = await x.connections(p, of, 3)
      return [nodeOf(a, `knowledge:${file}`).state, edge(a, of, 'decided_in', `knowledge:${file}`)!.quote, states(a.groups, 'knowledge')]
    }
    expect(await read()).toEqual(['here', 'We take it back within 14 days', { here: 1 }])
    await x.w.t.admin`update knowledge_files set source_state = 'withdrawn', withdrawn_at = now() where id = ${file}`
    expect(await read()).toEqual(['withdrawn', 'We take it back within 14 days', { withdrawn: 1 }])
  })

  test('LNK-3: ten criteria, ten whole lines: the words with the person and the minute, the work, the change, the code and the test', async () => {
    const p = await x.project()
    const numbers = Array.from({ length: 10 }, (_, i) => i + 1)
    const spec = await x.spec(p, 'Ten rules', { requirements: `# Requirements\n\n## Requirements\n\n### Requirement 1: Ten rules\n\n**User Story:** As a customer, I want ten rules, so that I know them.\n\n#### Acceptance Criteria\n\n${numbers.map((n) => `${n}. WHEN a customer asks for rule ${n} THE SYSTEM SHALL show rule ${n}.`).join('\n')}\n` })
    const words = (n: number) => `Rule number ${n} has to be shown to every customer.`
    const file = await x.meeting(p.id, 'Workshop.vtt', numbers.map((n) => ({ start: n * 100, end: n * 100 + 5, speaker: n % 2 ? 'Anna' : 'Ben', text: words(n) })))
    for (const n of numbers) {
      x.w.clock.now += 600_000
      await x.source(spec.requirements, `1.${n}`, { kind: 'knowledge', fileId: file, quote: words(n) })
      await x.pullRequest(p, await x.item(p, `Show rule ${n}`, { specId: spec.id, requirementIds: [`1.${n}`] }), 300 + n)
      await x.evidence(p, spec.requirements, `1.${n}`, { path: `src/rules/rule-${n}.ts`, from: n, to: n + 5, state: 'checked' })
      const test = await x.test(p, `Rule ${n} is shown`, [`${spec.slug}:1.${n}`])
      await x.result(p, test.id, 'pass')
    }
    const chains = await Promise.all(numbers.map(async (n) => {
      const of = `criterion:${spec.requirements}/1.${n}`
      const a = await x.connections(p, of, 3)
      expectSound(a)
      const one = (kind: string) => a.nodes.filter(isOpen).filter((node) => node.kind === kind).map((node) => node.title)
      return { words: edge(a, of, 'decided_in', `knowledge:${file}`)?.words?.map((w) => [w.quote, w.speaker, w.second]), work: one('work_item'), change: one('pull_request'), code: one('code'), test: one('test'), state: nodeOf(a, of).state }
    }))
    expect(chains).toEqual(numbers.map((n) => ({ words: [[words(n), n % 2 ? 'Anna' : 'Ben', n * 100]], work: [`Show rule ${n}`], change: [`Accept returns #${300 + n}`], code: [`rule-${n}.ts`], test: [`Rule ${n} is shown`], state: 'proved' })))
  })

  test('a source that is not for them is hidden, with the rest unchanged; nothing of the two answers says what it is', async () => {
    for (const depth of [1, 3]) {
      const [owner, viewer] = [await x.connections(s.p, s.names.returns, depth, P.owner), await x.connections(s.p, s.names.returns, depth, P.viewer)]
      expect(nodeOf(owner, s.names.minutes)).toMatchObject({ title: 'Board minutes.md' })
      expect(edge(owner, s.names.returns, 'decided_in', s.names.minutes)!.quote).toBe('Gifts go back to the giver')
      const hidden = viewer.nodes.filter((n) => 'hidden' in n)
      expect(hidden).toEqual([{ ref: 'hidden:1', kind: 'knowledge', hidden: true }])
      // the same things in the same numbers, and the edge without words or place
      expect(viewer.nodes.filter(isOpen)).toEqual(owner.nodes.filter(isOpen).filter((n) => n.ref !== s.names.minutes))
      expect(viewer.edges.length).toBe(owner.edges.length)
      expect(viewer.edges.filter((e) => e.to !== 'hidden:1')).toEqual(owner.edges.filter((e) => e.to !== s.names.minutes))
      expect(viewer.groups.map((g) => [g.kind, g.count, g.shown])).toEqual(owner.groups.map((g) => [g.kind, g.count, g.shown]))
      const text = JSON.stringify(viewer)
      for (const secret of [s.minutes, 'Board', 'giver, says', 'Gifts go back']) expect(text).not.toContain(secret)
    }
    // asked for itself, it is as if it were not there
    expect(refusal(await x.w.call(P.viewer, 'GET', x.path(s.p, s.names.minutes)))).toEqual({ status: 404, code: 'not_found' })
    expect(await lines(s.p, s.names.minutes, 1, s.names, P.owner)).toEqual(['1.2 decided_in minutes'])
  })

  test('two hidden links to one file look like two things', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Gifts')
    const secret = await x.file(p.id, 'Board minutes.md', 'Gifts go back to the giver, says the board.', { only: [P.owner] })
    for (const at of ['1.1', '1.2']) await x.source(spec.requirements, at, { kind: 'knowledge', fileId: secret, quote: 'Gifts go back to the giver' }, P.owner)
    const [owner, viewer] = [await x.connections(p, `spec:${spec.id}`, 1, P.owner), await x.connections(p, `spec:${spec.id}`)]
    expect(owner.groups.find((g) => g.kind === 'knowledge')!.count).toBe(1)
    expect(edge(owner, `spec:${spec.id}`, 'decided_in', `knowledge:${secret}`)!.places).toEqual(['1.1', '1.2'])
    expect(viewer.nodes.filter((n) => 'hidden' in n).map((n) => n.ref)).toEqual(['hidden:1', 'hidden:2'])
  })

  test('without a role, from another organisation or signed out nothing is said, for each kind of thing', async () => {
    const other = await x.project()
    for (const of of [...Object.values(s.names), `document:${s.checkout.id}`]) {
      const path = x.path(s.p, of, 3)
      expect(refusal(await x.w.call(P.stranger, 'GET', path))).toEqual({ status: 404, code: 'not_found' })
      expect(refusal(await x.w.call(P.outsider, 'GET', path))).toEqual({ status: 404, code: 'not_found' })
      expect((await x.w.call(null, 'GET', path)).status).toBe(401)
      // through the outsider's own organisation, and through another project that the viewer may read
      expect((await x.w.call(P.outsider, 'GET', path.replace(x.A, x.c.orgB.id))).status).toBe(404)
      if (of !== s.names.cart) expect(refusal(await x.w.call(P.viewer, 'GET', x.path(other, of, 3)))).toEqual({ status: 404, code: 'not_found' })
    }
  })

  test('a token reads what its scopes leave: feedback is closed, and files are hidden', async () => {
    P.owner = await x.w.signIn(P.owner.email)
    const token = async (scopes: string[]) => (await x.ok(P.owner, 'POST', '/me/api-tokens', { name: crypto.randomUUID(), scopes, expiresInDays: 7 })).token as string
    const by = async (scopes: string[], of: string = s.names.returns) => x.w.call(null, 'GET', x.path(s.p, of, 1), undefined, { authorization: `Bearer ${await token(scopes)}` })
    const first = await by(['specs:read'])
    expect({ status: first.status, error: first.body.error }).toEqual({ status: 200, error: undefined })
    const narrow = Connections.parse(first.body)
    expectSound(narrow)
    expect(narrow.closed).toEqual(['feedback'])
    expect(edgesOf(narrow, s.names)).toEqual(['checkout changed_by returns', 'design built_by accept', 'design built_by giver', 'returns built_by accept', 'returns built_by giver', 'returns decided_in hidden:1', 'returns decided_in hidden:2', 'returns designed_in design', 'returns proved_by day14'])
    const wide = Connections.parse((await by(['specs:read', 'knowledge:read'])).body)
    expect(nodeOf(wide, s.names.meeting).title).toBe('Meeting of 3 March.md')
    expect((await by(['specs:read'], s.names.meeting)).status).toBe(404)
    expect((await by(['specs:read'], s.names.theme)).status).toBe(404)
    expect((await by(['org:read'])).status).toBe(403)
  })

  test('a switch that is off closes its part', async () => {
    try {
      await x.flag('specs.tests', false)
      const a = await x.connections(s.p, s.names['1.1'], 3)
      expectSound(a)
      expect(a.closed).toEqual(['tests'])
      // nothing is said about proof
      expect(nodeOf(a, s.names['1.1'])).toMatchObject({ state: null, fact: null })
      expect(a.nodes.some((n) => n.kind === 'test')).toBe(false)
      expect((await x.w.call(P.viewer, 'GET', x.path(s.p, s.names.day14))).status).toBe(404)
      await x.flag('specs.tests', true)
      await x.flag('specs.requirement_sources', false)
      const b = await x.connections(s.p, s.names['1.1'], 3)
      expect(b.closed).toEqual(['sources'])
      expect(b.nodes.some((n) => n.kind === 'knowledge')).toBe(false)
    } finally {
      await x.flag('specs.tests', true)
      await x.flag('specs.requirement_sources', true)
    }
  })
})

describe('an agent asks with get_connections', () => {
  let s: Shop
  let app: WorldApp
  let client: Client
  const connect = async (who: Person) => {
    const { accessToken } = await issueTestGrant({ db: x.w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(x.w.clock.now) })
    const c = new Client({ name: 'agent', version: '1' })
    await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
    return c
  }
  const ask = async (c: Client, args: Record<string, unknown>) => {
    const res = (await c.callTool({ name: 'get_connections', arguments: { project: s.p.key, ...args } })) as { isError?: boolean; structuredContent: Record<string, unknown>; content: Array<{ text?: string }> }
    return { code: res.isError ? res.structuredContent.code : null, answer: res.structuredContent, text: res.content.map((t) => t.text ?? '').join('\n') }
  }
  beforeAll(async () => {
    app = x.w.app()
    s = await aShop()
  })
  beforeEach(async () => {
    // an hour later the token of the last test is over
    client = await connect(P.editor)
  })
  afterEach(() => client?.close())

  test('of every kind of thing, one step and three: the answer that the person gets in the app, thing by thing', async () => {
    for (const of of Object.values(s.names).filter((ref) => !/^code:/.test(ref) && ref !== s.names.minutes)) {
      for (const depth of [1, 3]) {
        const { project, ...answer } = (await ask(client, { of, depth })).answer
        expect(project).toEqual({ id: s.p.id, key: s.p.key, name: `Shop ${s.p.key}` })
        expect(answer).toEqual(await x.connections(s.p, of, depth, P.editor))
      }
    }
  })

  test('a work item, a test and a theme by the key that people say, for the tool and the route', async () => {
    const tc = Number((await x.ok(P.viewer, 'GET', `/test-cases/${s.day14.id}`)).testCase.number)
    for (const [of, ref] of [[`work_item:${s.accept.key}`, s.names.accept], [`work_item:${s.accept.key.toLowerCase()}`, s.names.accept], [`test:TC-${tc}`, s.names.day14], [`theme:THM-${s.theme.number}`, s.names.theme]] as const) {
      expect((await ask(client, { of })).answer.of).toBe(ref)
      expect(await x.connections(s.p, of)).toEqual(await x.connections(s.p, ref))
    }
    // the same number in a project with another key, and numbers nobody gave
    for (const of of [`work_item:ZZ-${s.accept.number}`, 'work_item:' + s.p.key + '-999999', 'test:TC-999', 'theme:THM-999']) {
      expect((await x.w.call(P.viewer, 'GET', x.path(s.p, of))).status).toBe(404)
      expect((await ask(client, { of })).code).toBe('not_found')
    }
  })

  test('the text alone says what hangs together and how, each thing once in full', async () => {
    const { text } = await ask(client, { of: s.names['1.1'], depth: 3 })
    const lines = text.split('\n')
    expect(lines[0]).toStartWith(`criterion 1.1 "${CRITERIA.a.slice(0, 40)}`)
    expect(lines[0]).toMatch(/: \d+ things are connected \(.*1 pull request.*\)\.$/)
    expect(text).toContain('was decided in knowledge "Meeting of 3 March.md"')
    expect(text).toContain('"we take everything back within 14 days"')
    expect(text).toContain(`is built by work item ${s.accept.key} "Accept returns"`)
    expect(text).toMatch(/is proved by test TC-\d+ "A return on day 14" \(proved; last result pass on \d{4}-\d\d-\d\d; test:/)
    expect(text.split(s.names['1.1']).length).toBe(2)
    // nothing connected is said, and not left to be guessed
    const alone = await x.item(s.p, 'Alone')
    expect((await ask(client, { of: `work_item:${alone.id}` })).text).toBe(`work item ${alone.key} "Alone" (backlog; work_item:${alone.id}): nothing is connected.`)
  })

  test('what the person may not open has no name, in the answer and in its text', async () => {
    const { answer, text } = await ask(client, { of: s.names['1.2'] })
    expect((answer.nodes as Array<Record<string, unknown>>).filter((n) => n.hidden)).toEqual([{ ref: 'hidden:1', kind: 'knowledge', hidden: true }])
    expect(text).toContain('was decided in something of the kind knowledge that you cannot open')
    expect(JSON.stringify(answer) + text).not.toMatch(/Board minutes|Gifts go back/)
    expect((await ask(client, { of: s.names.minutes })).code).toBe('not_found')
  })

  test('a file that a label keeps from the model is only counted for the agent, and the person goes on seeing it', async () => {
    const label = Bun.randomUUIDv7()
    await x.w.t.admin`insert into knowledge_labels (id, org_id, name, origin, rule) values (${label}, ${x.A}, 'Not for AI', 'microsoft', 'search_only')`
    await x.w.t.admin`update knowledge_files set source_label_ids = array[${label}::uuid] where id = ${s.meeting}`
    try {
      const { answer, text } = await ask(client, { of: s.names['1.1'], depth: 3 })
      expect(answer.keptByLabel).toBe(1)
      expect(text).toContain('1 file is not available to the agent because of its label. Say so in your answer.')
      expect((answer.nodes as Array<{ kind: string }>).filter((n) => n.kind === 'knowledge')).toEqual([])
      expect(JSON.stringify(answer) + text).not.toMatch(/Meeting of 3 March|take everything back/)
      expect((await ask(client, { of: s.names.meeting })).code).toBe('kept_by_label')
      expect(nodeOf(await x.connections(s.p, s.names['1.1'], 1, P.editor), s.names.meeting).title).toBe('Meeting of 3 March.md')
    } finally {
      await x.w.t.admin`update knowledge_files set source_label_ids = '{}' where id = ${s.meeting}`
      await x.w.t.admin`delete from knowledge_labels where id = ${label}`
    }
  })

  test('without a role, from another organisation, and as a guest nothing is said; what cannot be asked is refused in one sentence', async () => {
    const guest = await x.w.signIn(uniqueEmail('conx-reader', 'client.test'))
    await guestRows(x.w.t.admin, { orgId: x.A, projectId: s.p.id, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'viewer', now: x.w.clock.now })
    for (const [who, code] of [[P.stranger, 'not_found'], [P.outsider, 'not_found'], [guest, 'forbidden']] as const) {
      const other = await connect(who)
      const got = await ask(other, { of: s.names['1.1'] })
      expect([who.email, got.code]).toEqual([who.email, code])
      expect(got.text).not.toContain('Returns')
      await other.close()
    }
    for (const [args, code] of [
      [{ of: 'nothing' }, 'invalid_input'],
      [{ of: '' }, 'invalid_input'],
      [{ of: 'criterion:1.1' }, 'invalid_input'],
      [{ of: 'x'.repeat(601) }, 'invalid_input'],
      [{ of: s.names['1.1'], depth: 4 }, 'invalid_input'],
      [{ of: s.names['1.1'], people: true }, 'invalid_input'],
      [{ of: `page:${crypto.randomUUID()}` }, 'not_found'],
      [{ of: s.names['1.1'], project: 'NOPE' }, 'not_found'],
    ] as const) {
      const got = await ask(client, args)
      expect([args, got.code]).toEqual([args, code])
      expect(got.text.split('\n')).toHaveLength(1)
    }
  })
})

describe('odd cases', () => {
  test('nothing connected: the thing alone, with empty lists', async () => {
    const p = await x.project()
    const lone = await x.document(p, { kind: 'feature', name: 'lone', title: 'Lone' })
    const item = await x.item(p, 'Alone')
    const theme = await x.theme(p, 'Nobody else')
    const file = await x.file(p.id, 'Unread.md', 'Words.')
    const tc = await x.test(p, 'Of nothing', [], 'draft')
    for (const of of [`feature:${lone.id}`, `work_item:${item.id}`, `theme:${theme.id}`, `knowledge:${file}`, `test:${tc.id}`]) for (const depth of [1, 3]) {
      const a = await x.connections(p, of, depth)
      expect([a.of, a.nodes.length, a.edges, a.groups, a.missing, a.closed]).toEqual([of, 1, [], [], [], []])
    }
    // a file of the organisation too, which no project has
    const orgwide = await x.file(null, 'Company rules.md', 'Every refund is paid within 5 working days.')
    expect((await x.connections(p, `knowledge:${orgwide}`)).nodes.length).toBe(1)
  })

  test('a circle: a design links to the requirements and they link to it; each thing is there once', async () => {
    const p = await x.project()
    const billing = await x.document(p, { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' })
    const ledger = await x.document(p, { kind: 'system_design', name: 'ledger', title: 'Ledger', scope: 'service' })
    const spec = await x.spec(p, 'Payments')
    await x.write(billing.id, `# Billing\n\nFor [Payments](../specs/${spec.slug}/requirements.md) and [ledger](design-ledger.md) and [itself](design-billing.md).\n`)
    await x.write(ledger.id, '# Ledger\n\nOf [billing](design-billing.md).\n')
    await x.write(spec.requirements, `${requirements()}\nBuilt on [billing](../../steering/design-billing.md).\n`)
    const names = { billing: `design:${billing.id}`, ledger: `design:${ledger.id}`, spec: `spec:${spec.id}`, design: `design:${spec.design}` }
    for (const depth of [1, 2, 3]) {
      expect(await lines(p, names.billing, depth, names)).toEqual(['billing refers_to ledger', 'ledger refers_to billing', 'spec designed_in billing'])
      expect(await lines(p, names.spec, depth, names)).toEqual(['spec designed_in billing', 'spec designed_in design'])
    }
    // from one criterion of it the page's designs, and not what the page says elsewhere
    expect(await lines(p, `criterion:${spec.requirements}/1.1`, 3, { ...names, '1.1': `criterion:${spec.requirements}/1.1` })).toEqual(['1.1 designed_in billing', '1.1 designed_in design'])
  })

  test('what was deleted leaves the answer, and a chain ends there', async () => {
    const s = await aShop()
    const ask = (of = s.names.returns, depth = 3) => lines(s.p, of, depth, s.names)
    const before = await ask()
    const without = (...gone: string[]) => before.filter((l) => !gone.some((g) => l.split(' ').includes(g)))
    await x.w.t.admin`update test_cases set deleted_at = now() where id = ${s.day14.id}`
    expect(await ask()).toEqual(without('day14'))
    expect(nodeOf(await x.connections(s.p, s.names['1.1']), s.names['1.1']).state).toBe('no_test')
    await x.w.t.admin`update work_item_links set unlinked_at = now() where item_id = ${s.accept.id}`
    expect(await ask()).toEqual(without('day14', 'pr'))
    expect((await x.w.call(P.viewer, 'GET', x.path(s.p, s.names.pr))).status).toBe(404)
    await x.ok(P.owner, 'DELETE', `/work-items/${s.accept.id}`)
    expect(await ask()).toEqual(without('day14', 'pr', 'accept'))
    await x.w.t.admin`update spec_documents set deleted_at = now() where id = ${s.checkout.id}`
    expect(await ask()).toEqual(without('day14', 'pr', 'accept', 'checkout'))
    // the spec itself: its places and pages are gone with it
    await x.w.t.admin`update specs set deleted_at = now() where id = ${s.returns.id}`
    for (const of of [s.names.returns, s.names['1.1'], s.names.design, `document:${s.returns.requirements}`]) expect((await x.w.call(P.viewer, 'GET', x.path(s.p, of))).status).toBe(404)
    expect(await ask(s.names.meeting)).toEqual([])
    expect(await ask(s.names.theme, 1)).toEqual([expect.stringContaining('theme asked_by feedback:')])
  })

  test('a retired feature is still named, as retired; a deleted file keeps its name; a moved one is hidden from who may not read there', async () => {
    const s = await aShop()
    await x.source(s.returns.requirements, '1.2', { kind: 'knowledge', fileId: s.meeting, quote: 'we take everything back' })
    await x.w.t.admin`update spec_documents set retired_at = now() where id = ${s.checkout.id}`
    expect(nodeOf(await x.connections(s.p, s.names.returns), s.names.checkout)).toMatchObject({ title: 'Checkout', state: 'retired' })
    // the file moves to a project that the viewer has no role on
    const elsewhere = await x.w.t.db.withOrg(x.A, async (tx) => (await tx.sql`select id from spec_projects where id <> ${s.p.id} order by created_at limit 1`)[0].id as string, { userId: P.owner.userId })
    await x.w.t.admin`delete from spec_project_members where project_id = ${elsewhere} and user_id = ${P.viewer.userId}`
    await x.w.t.admin`update knowledge_files set project_id = ${elsewhere}, name = 'Moved.md' where id = ${s.meeting}`
    const moved = await x.connections(s.p, s.names['1.1'])
    expect(moved.nodes.filter((n) => 'hidden' in n)).toEqual([{ ref: 'hidden:1', kind: 'knowledge', hidden: true }])
    expect(nodeOf(await x.connections(s.p, s.names['1.1'], 1, P.owner), s.names.meeting).title).toBe('Moved.md')
    // and is deleted: it is one thing as before, whatever of it the criteria quote, and another file that is gone is another one
    await x.w.t.admin`update requirement_sources set label = 'Minutes.md', file_id = null where file_id = ${s.minutes}`
    await x.w.t.admin`update requirement_sources set label = 'Meeting of 3 March.md', file_id = null where file_id = ${s.meeting}`
    const gone = (await x.connections(s.p, s.names['1.1'])).nodes.filter(isOpen).find((n) => n.kind === 'knowledge')!
    expect(gone).toMatchObject({ title: 'Meeting of 3 March.md', state: 'deleted' })
    const ofSpec = await x.connections(s.p, s.names.returns)
    const files = ofSpec.nodes.filter(isOpen).filter((n) => n.kind === 'knowledge' && n.state === 'deleted')
    expect(files.map((n) => n.title).sort()).toEqual(['Meeting of 3 March.md', 'Minutes.md'])
    const places = (title: string) => ofSpec.edges.filter((e) => [e.from, e.to].includes(files.find((n) => n.title === title)!.ref)).flatMap((e) => e.places ?? [])
    expect(places('Meeting of 3 March.md')).toEqual(['1.1', '1.2'])
  })

  test('a file in the bin for 30 days: it is deleted at once and nothing that a person may not open; brought back, it is there again', async () => {
    const s = await aShop()
    const linked = await x.file(s.p.id, 'Letter of the carrier.md', 'The carrier pays for a lost parcel.')
    const secret = await x.file(s.p.id, 'Price of the carrier.md', 'Four euros a parcel.', { only: [P.owner] })
    for (const id of [linked, secret]) await x.w.t.db.withOrg(x.A, (tx) => tx.sql`insert into knowledge_links (id, org_id, file_id, target_type, target_id) values (${Bun.randomUUIDv7()}, ${x.A}, ${id}, 'work_item', ${s.accept.id})`, { userId: P.owner.userId })
    const ofFile = async (ref: string, who = P.viewer) => (await x.connections(s.p, ref, 1, who)).nodes.filter((n) => 'hidden' in n || n.kind === 'knowledge').map((n) => ('hidden' in n ? 'hidden' : `${n.title}: ${n.state}`))
    expect(await ofFile(s.names['1.1'])).toEqual(['Meeting of 3 March.md: here'])
    // a page that names both in its text
    const page = await x.document(s.p, { kind: 'product', name: 'carriers', title: 'Carriers' })
    const at = (id: string) => `https://app.nexgile.test/o/${x.c.orgA.slug}/specs/${s.p.key}/knowledge?file=${id}`
    await x.write(page.id, `# Carriers\n\nSee [the letter](${at(linked)}) and [the price](${at(secret)}).\n`)
    const ofBoth = async () => [(await ofFile(`page:${page.id}`)).sort(), await ofFile(s.names.accept), (await ofFile(s.names.accept, P.owner)).sort()]
    const bothHere = [['Letter of the carrier.md: here', 'hidden'], ['Letter of the carrier.md: here'], ['Letter of the carrier.md: here', 'Price of the carrier.md: here']]
    expect(await ofBoth()).toEqual(bothHere)

    const bin = `/knowledge-places/${s.p.id}/tree/deletions`
    const gone: string[] = []
    for (const id of [s.meeting, linked]) gone.push((await x.ok(P.owner, 'POST', bin, { item: { fileId: id }, counts: { pages: 0, files: 1, folders: 0 } })).deletion.id)
    await x.w.t.admin`update knowledge_files set status = 'deleted' where id = ${secret}`
    expect(await ofFile(s.names['1.1'])).toEqual(['Meeting of 3 March.md: deleted'])
    // what is only linked or named leaves the map, as it will after the 30 days
    expect(await ofBoth()).toEqual([[], [], []])
    // the name of a file for other people is told to nobody: its source took it away
    await x.w.t.admin`update knowledge_files set status = 'deleted', name = 'deleted:' || id where id = ${s.minutes}`
    expect(await ofFile(s.names['1.2'])).toEqual(['hidden'])

    await x.w.t.admin`update knowledge_files set status = 'ready' where id = ${secret}`
    for (const id of gone) await x.ok(P.owner, 'POST', `${bin}/${id}/restore`, {})
    expect(await ofFile(s.names['1.1'])).toEqual(['Meeting of 3 March.md: here'])
    expect(await ofBoth()).toEqual(bothHere)
  })

  test('a criterion that left the text: asked for itself it is not there, and what hung on it says so on its page', async () => {
    const s = await aShop()
    await x.source(s.returns.requirements, '2.1', { kind: 'work_item', workItemId: s.accept.id })
    await x.write(s.returns.requirements, requirements([CRITERIA.a], [CRITERIA.c]))
    expect((await x.w.call(P.viewer, 'GET', x.path(s.p, s.names['1.2']))).status).toBe(404)
    // the item was made for 1.2, which is no criterion now: it leads to the spec
    const a = await x.connections(s.p, s.names.giver, 3)
    expectSound(a)
    expect(edgesOf(a, s.names)).toContain('returns built_by giver')
    expect(a.nodes.some((n) => n.ref === s.names['1.2'])).toBe(false)
    expect(edge(a, s.names.returns, 'built_by', s.names.giver)!.places).toEqual(['1.2'])
  })

  test('the same request twice, and four people at one moment: the same answer, and nothing is written', async () => {
    const s = await aShop()
    const count = async () => ((await x.w.t.admin`select (select count(*) from audit_events) + (select count(*) from spec_activity) as n`) as Array<{ n: string }>)[0]!.n
    const before = await count()
    const first = await x.connections(s.p, s.names.returns, 3)
    const all = await Promise.all([P.viewer, P.viewer, P.commenter, P.editor].map((who) => x.connections(s.p, s.names.returns, 3, who)))
    for (const a of all) expect(a).toEqual(first)
    expect(await count()).toBe(before)
  })

  test('a request that names nothing, or too much, is refused with one sentence', async () => {
    const s = await aShop()
    const of = s.names.returns
    const bad: Array<[string, string]> = [
      ['no thing', `${x.org}/spec-projects/${s.p.id}/connections`],
      ['an empty one', x.path(s.p, '')],
      ['a kind that is none', x.path(s.p, `meeting:${s.meeting}`)],
      ['no kind', x.path(s.p, s.returns.id)],
      ['an id that is none', x.path(s.p, 'spec:42')],
      ['a place without a number', x.path(s.p, `criterion:${s.returns.requirements}`)],
      ['a pull request without a number', x.path(s.p, 'pull_request:github/octo/shop')],
      ['code, which is only an end', x.path(s.p, s.names.cart)],
      ['a hidden thing', x.path(s.p, 'hidden:1')],
      ['601 characters', x.path(s.p, `spec:${'a'.repeat(596)}`)],
      ['depth 0', x.path(s.p, of, 0)],
      ['depth 4', x.path(s.p, of, 4)],
      ['depth many', `${x.path(s.p, of)}&depth=many`],
      ['a group that is none', x.path(s.p, of, 1, '&group=meeting')],
      ['an offset below 0', x.path(s.p, of, 1, '&group=test&offset=-1')],
      ['a word it does not know', x.path(s.p, of, 1, '&all=true')],
      ['a project that is none', `${x.org}/spec-projects/shop/connections?of=${of}`],
    ]
    for (const [what, path] of bad) {
      const res = await x.w.call(P.viewer, 'GET', path)
      expect({ what, ...refusal(res) }).toEqual({ what, status: 400, code: 'validation_failed' })
      expect(res.body.error.message.length).toBeGreaterThan(10)
      expect(res.body.error.details.length).toBeGreaterThan(0)
    }
    // quotes and percent signs are only letters
    for (const odd of [`pull_request:github/octo/shop'%#1`, `criterion:${s.returns.requirements}/1.1' or 1=1`, `requirement:${s.returns.requirements}/%`, `spec:${crypto.randomUUID()}`]) expect(refusal(await x.w.call(P.viewer, 'GET', x.path(s.p, odd)))).toEqual({ status: 404, code: 'not_found' })
    // a heading is a place of a page, and nothing that is built or tested
    expect((await x.w.call(P.viewer, 'GET', x.path(s.p, `requirement:${s.returns.requirements}/#introduction`))).status).toBe(404)
  })
})

describe('proof', () => {
  test('a criterion is proved, was proved, failed, not run or without a test; a requirement is as good as its weakest criterion', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Returns', { requirements: requirements([CRITERIA.a, CRITERIA.b]) })
    const at = async (place: string) => {
      const kind = place.includes('.') ? 'criterion' : 'requirement'
      const node = nodeOf(await x.connections(p, `${kind}:${spec.requirements}/${place}`), `${kind}:${spec.requirements}/${place}`)
      return [node.state, node.fact && 'total' in node.fact ? `${node.fact.done} of ${node.fact.total}` : null]
    }
    expect(await at('1.1')).toEqual(['no_test', null])
    const one = await x.test(p, 'One', [`${spec.slug}:1.1`], 'draft')
    // a draft proves nothing yet, and is named, so that nobody asks for one more
    expect(await at('1.1')).toEqual(['no_test', '0 of 0'])
    const drafted = await x.connections(p, `criterion:${spec.requirements}/1.1`)
    expect(nodeOf(drafted, `criterion:${spec.requirements}/1.1`).fact).toEqual({ code: 'tests', total: 0, done: 0, drafts: 1 })
    expect(nodeOf(drafted, `test:${one.id}`)).toMatchObject({ state: 'draft', fact: null })
    await x.ok(P.editor, 'PATCH', `/test-cases/${one.id}`, { version: 1, status: 'active' })
    expect(await at('1.1')).toEqual(['not_run', '0 of 1'])
    const t0 = x.w.clock.now
    await x.result(p, one.id, 'pass', t0)
    expect(await at('1.1')).toEqual(['proved', '1 of 1'])
    expect(await at('1')).toEqual(['no_test', '1 of 1'])
    // a result that says nothing changes nothing, nor does a run on the old system
    await x.result(p, one.id, 'skipped', t0 + 1000)
    await x.result(p, one.id, 'fail', t0 + 2000, 'old')
    expect(await at('1.1')).toEqual(['proved', '1 of 1'])
    await x.result(p, one.id, 'blocked', t0 + 3000)
    expect(await at('1.1')).toEqual(['not_run', '0 of 1'])
    await x.result(p, one.id, 'fail', t0 + 4000)
    expect(await at('1.1')).toEqual(['failed', '0 of 1'])
    // a second test that passes does not repair the first
    const two = await x.test(p, 'Two', [`${spec.slug}:1.1`, `${spec.slug}:1.2`])
    await x.result(p, two.id, 'pass', t0)
    expect(await at('1.1')).toEqual(['failed', '1 of 2'])
    expect(await at('1.2')).toEqual(['proved', '1 of 1'])
    expect(await at('1')).toEqual(['failed', '1 of 2'])
    await x.result(p, one.id, 'pass', t0 + 5000)
    expect(await at('1')).toEqual(['proved', '2 of 2'])
    expect(await at('2')).toEqual(['no_test', null])

    // other steps since
    const now = (await x.ok(P.editor, 'GET', `/test-cases/${two.id}`)).testCase
    await x.ok(P.editor, 'PATCH', `/test-cases/${two.id}`, { version: now.version, steps: [{ action: 'Something else', expected: 'It works' }] })
    expect(await at('1.2')).toEqual(['was_proved', '1 of 1'])
    // the other test still proves 1.1
    expect(await at('1.1')).toEqual(['proved', '2 of 2'])
    expect(await at('1')).toEqual(['was_proved', '2 of 2'])
    // other words since
    await x.write(spec.requirements, requirements(['WHEN a buyer asks within 30 days THE SYSTEM SHALL accept the return.', CRITERIA.b]))
    expect(await at('1.1')).toEqual(['was_proved', '2 of 2'])
    const a = await x.connections(p, `criterion:${spec.requirements}/1.1`)
    expect(nodeOf(a, `test:${one.id}`)).toMatchObject({ state: 'was_proved', fact: { code: 'result', result: 'pass' } })
  })
})

describe('something cannot be read', () => {
  test('the tests cannot be read: everything else is given, and the answer names what is missing', async () => {
    const s = await aShop()
    const whole = await x.connections(s.p, s.names['1.1'], 3)
    await x.w.t.admin`alter table test_case_criteria rename to test_case_criteria_away`
    try {
      const a = await x.connections(s.p, s.names['1.1'], 3)
      expectSound(a)
      expect([a.missing, a.closed]).toEqual([['tests'], []])
      // of the proof nothing is said, which is not the same as "no test"
      expect(nodeOf(a, s.names['1.1'])).toMatchObject({ state: null, fact: null })
      expect(a.nodes.filter((n) => n.ref !== a.of)).toEqual(whole.nodes.filter((n) => n.ref !== a.of && n.kind !== 'test'))
      expect(edgesOf(a)).toEqual(edgesOf(whole).filter((l) => !l.includes('proved_by')))
      expect(x.w.lines.some((l) => l.includes('specs.connections.part_failed') && l.includes('"tests"'))).toBe(true)
    } finally {
      await x.w.t.admin`alter table test_case_criteria_away rename to test_case_criteria`
    }
    expect(await x.connections(s.p, s.names['1.1'], 3)).toEqual(whole)
  })

  test('each part on its own: the others are there', async () => {
    const s = await aShop()
    const whole = await x.connections(s.p, s.names.returns, 3)
    for (const [table, missing, kinds] of [
      ['requirement_sources', ['sources', 'code'], ['knowledge']],
      ['feedback_links', ['feedback'], ['theme']],
      ['work_item_links', ['work'], ['work_item', 'pull_request']],
      ['knowledge_reader_lists', ['sources'], ['knowledge']],
    ] as const) {
      await x.w.t.admin.unsafe(`alter table ${table} rename to ${table}_away`)
      try {
        const a = await x.connections(s.p, s.names.returns, 3)
        expectSound(a)
        expect({ table, missing: a.missing }).toEqual({ table, missing: [...missing] })
        for (const n of whole.nodes) if (!(kinds as readonly string[]).includes(n.kind)) expect(a.nodes.some((m) => m.ref === n.ref)).toBe(true)
      } finally {
        await x.w.t.admin.unsafe(`alter table ${table}_away rename to ${table}`)
      }
    }
  })
})

describe('many connections', () => {
  /** `n` items, tests and themes of one spec, as rows. */
  async function aBigSpec(n: { items: number; tests: number; themes: number }): Promise<{ p: Project; spec: Spec }> {
    const p = await x.project()
    const spec = await x.spec(p, 'Big', { requirements: requirements(Array.from({ length: 50 }, (_, i) => `WHEN case ${i + 1} comes THE SYSTEM SHALL do it.`)) })
    await x.w.t.admin`insert into work_items (id, org_id, project_id, number, title, status, spec_id, requirement_ids) select gen_random_uuid(), ${x.A}, ${p.id}, g, 'Item ' || g, case when g % 3 = 0 then 'done' else 'backlog' end, ${spec.id}, array['1.' || (g % 50 + 1)] from generate_series(1, ${n.items}::int) g`
    await x.w.t.admin`with c as (insert into test_cases (id, org_id, project_id, number, title, steps, status) select gen_random_uuid(), ${x.A}, ${p.id}, g, 'Case ' || g, '[{"action":"a","expected":"b"}]', 'active' from generate_series(1, ${n.tests}::int) g returning id, number)
      insert into test_case_criteria (org_id, case_id, spec_id, criterion_id) select ${x.A}, id, ${spec.id}, '1.' || (number % 50 + 1) from c`
    await x.w.t.admin`with r as (insert into test_runs (id, org_id, project_id, name, status, started_at) values (${Bun.randomUUIDv7()}, ${x.A}, ${p.id}, 'Run', 'in_progress', now()) returning id)
      insert into test_executions (id, org_id, project_id, run_id, case_id, case_number, case_version, case_title, case_steps, result, finished_at) select gen_random_uuid(), ${x.A}, ${p.id}, r.id, c.id, c.number, 1, c.title, c.steps, case when c.number % 10 = 0 then 'fail' else 'pass' end, now() from r cross join test_cases c where c.project_id = ${p.id}`
    await x.w.t.admin`with h as (insert into feedback_themes (id, org_id, project_id, number, title, status) select gen_random_uuid(), ${x.A}, ${p.id}, g, 'Theme ' || g, 'open' from generate_series(1, ${n.themes}::int) g returning id)
      insert into feedback_links (id, org_id, project_id, from_kind, from_id, to_kind, to_id) select gen_random_uuid(), ${x.A}, ${p.id}, 'theme', id, 'spec', ${spec.id} from h`
    await x.w.t.admin`analyze work_items, test_cases, test_case_criteria, test_executions, test_runs, feedback_themes, feedback_links`
    return { p, spec }
  }

  test('5,000 connections: at most 200 of them, all counted, and each group page by page', async () => {
    const { p, spec } = await aBigSpec({ items: 2_500, tests: 2_400, themes: 100 })
    const a = await x.connections(p, `spec:${spec.id}`)
    expectSound(a)
    expect(a.nodes.length).toBe(CONNECTIONS_MAX_NODES + 1)
    // small kinds are whole, the big ones share what is left
    expect(a.groups.map((g) => [g.kind, g.count, g.shown])).toEqual([['theme', 100, 66], ['design', 1, 1], ['work_item', 2_500, 67], ['test', 2_400, 66]])
    expect(states(a.groups, 'work_item')).toEqual({ backlog: 1_667, done: 833 })
    expect(states(a.groups, 'test')).toEqual({ failed: 240, proved: 2_160 })

    const seen = new Set<string>()
    let pages = 0
    for (let offset = 0; ; pages++) {
      const page = await x.connections(p, `spec:${spec.id}`, 1, P.viewer, `&group=test&offset=${offset}`)
      expectSound(page)
      expect(page.nodes.length).toBeLessThanOrEqual(CONNECTIONS_MAX_NODES + 1)
      const tests = page.nodes.filter((n) => n.kind === 'test')
      expect(page.groups.find((g) => g.kind === 'test')!.shown).toBe(tests.length)
      if (tests.length === 0) break
      for (const t of tests) expect(seen.has(t.ref)).toBe(false)
      for (const t of tests) seen.add(t.ref)
      offset += tests.length
      expect(pages).toBeLessThan(20)
    }
    expect([seen.size, pages]).toEqual([2_400, 12])
    // a chain three steps long keeps to the limit too, and so does a group of it
    const far = await x.connections(p, `spec:${spec.id}`, 3)
    expectSound(far)
    expect(far.nodes.length).toBe(CONNECTIONS_MAX_NODES + 1)
  })

  test('the question for the links is planned once for a connection to the database, and not for each answer', async () => {
    const { p, spec } = await aBigSpec({ items: 5, tests: 5, themes: 2 })
    const reader = { userId: P.viewer.userId, sources: true, tests: true, feedback: true, knowledge: true }
    const plans = await x.w.t.db.withOrg(
      x.A,
      async (tx) => {
        const planned = async () => ((await tx.sql`select coalesce(sum(generic_plans), 0)::int as kept, coalesce(sum(custom_plans), 0)::int as anew from pg_prepared_statements where statement like '%own as materialized%' and statement not like '%pg_prepared%'`) as Array<{ kept: number; anew: number }>)[0]!
        const before = await planned()
        const answers = []
        for (let i = 0; i < 3; i++) answers.push(refsOf(answerOf(await walkConnections(tx, reader, p.id, { kind: 'spec', id: spec.id }, { depth: 2 }), {})))
        expect(answers[0]!.length).toBeGreaterThan(10)
        expect(answers.slice(1)).toEqual([answers[0]!, answers[0]!])
        const now = await planned()
        return { kept: now.kept - before.kept, anew: now.anew - before.anew }
      },
      { userId: P.viewer.userId },
    )
    expect(plans).toEqual({ kept: 6, anew: 0 })
    // it holds for that transaction only
    const after = await x.w.t.db.withOrg(x.A, async (tx) => (await tx.sql`select current_setting('plan_cache_mode') as mode`) as Array<{ mode: string }>, { userId: P.viewer.userId })
    expect(after).toEqual([{ mode: 'auto' }])
  })

  test('200 connections: p95 under 250 ms, with six queries at most', async () => {
    const { p, spec } = await aBigSpec({ items: 100, tests: 80, themes: 18 })
    const file = await x.file(p.id, 'Meeting.md', 'Ann: we take everything back within 14 days.')
    await x.source(spec.requirements, '1.1', { kind: 'knowledge', fileId: file, quote: 'we take everything back within 14 days' })
    const of = `spec:${spec.id}`
    // each statement of the reader, by its name
    const names: string[] = []
    const counting: Db = Object.create(x.w.t.db, {
      withOrg: {
        value: ((org, fn, opts) =>
          x.w.t.db.withOrg(org, (tx) => fn(opts?.name === 'specs.connections.get' ? new Proxy(tx, { get: (t, k) => (k === 'named' ? (name: string) => (names.push(name), t.named(name)) : Reflect.get(t, k, t)) }) : tx), opts)) as Db['withOrg'],
      },
    })
    const app = x.w.app({ deps: { db: counting } })
    for (const depth of [1, 2, 3]) for (const thing of [of, `criterion:${spec.requirements}/1.1`, `knowledge:${file}`]) {
      names.length = 0
      const res = await app.call(P.viewer, 'GET', x.path(p, thing, depth))
      expect(res.status).toBe(200)
      expect(names.length).toBeGreaterThanOrEqual(3)
      expect({ thing, depth, names: names.length > 6 ? [...names] : [] }).toEqual({ thing, depth, names: [] })
    }
    const took: number[] = []
    for (let i = 0; i < 45; i++) {
      const start = performance.now()
      const a = await x.connections(p, of, 3)
      if (i >= 5) took.push(performance.now() - start)
      if (i === 0) expect(a.nodes.length).toBeGreaterThanOrEqual(CONNECTIONS_MAX_NODES)
    }
    const p95 = took.sort((a, b) => a - b)[Math.ceil(took.length * 0.95) - 1]!
    console.log(`connections of a page with 200: p95 ${p95.toFixed(0)} ms, median ${took[Math.floor(took.length / 2)]!.toFixed(0)} ms`)
    expect(p95).toBeLessThan(250)
  })
})
