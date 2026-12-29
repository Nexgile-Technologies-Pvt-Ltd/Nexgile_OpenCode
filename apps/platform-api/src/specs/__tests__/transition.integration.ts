/**
 * RPL-3 on PostgreSQL: the transition steps of a parity plan through the real routes.
 *
 * - What a step says and what holds in it: the three mistakes of the story (two owners, changes that are not copied back,
 *   no way back) are found in the table the API answers, and gone once they are corrected.
 * - The order of steps, two people at once, dates that move later steps only after a yes.
 * - Kinds of record, the spec made from a step's rules for copying, features that go away on the old side.
 * - Roles, another organisation, another plan, the kill switch, the limits, bad input, and what the agent reads
 *   (`list_parity` with `steps`).
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SPECS_TRANSITION_ROUTES, TRANSITION_LIMITS, type Transition } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { transitionFindings } from '@nexgile/spec-model/transition'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { createProjectDoc, deleteProjectDoc } from '../project-docs.ts'
import { asSteps } from '../parity/transition/agent.ts'
import { transitionOf } from '../parity/transition/service.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'admin' | 'editor' | 'second' | 'viewer' | 'newOnly' | 'outsider'

let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let sctx: SpecsContext
let A = ''
const P = {} as Record<Who, Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tra')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'second', 'viewer', 'newOnly'] as const) {
    P[who] = await w.signIn(`tra-${who.toLowerCase()}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.transition', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
}, 120_000)

/** Words that must never be in a log line, an audit entry or an activity row. */
const SECRETS = ['Kärntner Kassa', 'Rechnungsadresse', 'read only step', 'The old number stays', 'the pilot shop', 'switch the proxy back', 'Old shop to new shop']

afterAll(async () => {
  const kept = ((await w.t.admin`select details::text as t from audit_events where action = 'specs.transition.changed' union all select data::text from spec_activity where verb = 'specs.transition.changed'`) as Array<{ t: string }>)
    .map((r) => r.t)
    .join('\n')
  const logs = [...(w?.lines ?? []), ...(off?.lines ?? [])].join('\n')
  await w?.close()
  expect(kept.length).toBeGreaterThan(0)
  for (const secret of SECRETS) {
    expect(kept).not.toContain(secret)
    expect(logs).not.toContain(secret)
  }
}, 60_000)

// reads and writes are counted for each minute
beforeEach(() => {
  w.clock.now += 61_000
})

// ---- helpers ----

const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], orgId = A, who = P.owner) => w.t.db.withOrg(orgId, fn, { userId: who.userId })
const today = (days = 0) => new Date(w.clock.now + days * 86_400_000).toISOString().slice(0, 10)

type RouteName = keyof typeof SPECS_TRANSITION_ROUTES
type Params = { orgId?: string; projectId: string; planId: string; stepId?: string; recordId?: string }
/** Calls the route and holds a good answer against its schema. */
async function call(who: Person | null, name: RouteName, params: Params, body?: unknown, via: WorldApp = w): Promise<Answer> {
  const r = SPECS_TRANSITION_ROUTES[name]
  const path = r.path.replace(/:(\w+)/g, (_, k: string) => (k === 'orgId' ? (params.orgId ?? A) : (params as unknown as Record<string, string>)[k]!))
  const a = await via.call(who, r.method, path, body)
  if (a.status < 300) r.response.parse(a.body)
  return a
}
const good = (a: Answer, status = 200): Transition => {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as Transition
}
const reasonOf = (a: Answer): [number, string] => [a.status, a.body.error?.details?.reason ?? a.body.error?.code]

let keys = 0
async function aProject(name: string, roles: Partial<Record<Who, 'admin' | 'editor' | 'viewer'>>): Promise<string> {
  const n = ++keys
  return inOrg(async (tx) => {
    const project = await createProject(tx, sctx, person(P.owner), { name, key: `T${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + (Math.floor(n / 26) % 26))}`, description: 'RPL-3', visibility: 'private' })
    for (const [who, role] of Object.entries(roles)) await putMember(tx, sctx, person(P.owner), project.id, P[who as Who].userId, role)
    return project.id
  })
}
let names = 0
const aFeature = (projectId: string, title: string) => inOrg(async (tx) => (await createProjectDoc(tx, sctx, person(P.owner), projectId, { kind: 'feature', name: `feature-${++names}`, title, titleOnly: true })).id)

interface Plan {
  projectId: string
  planId: string
  old: string
  /** The item of a feature of the old system, by its name. */
  item: Record<string, string>
  /** Its document. */
  doc: Record<string, string>
}
/** A plan of a private project; everyone but `newOnly` has a role on the old one too, and the outsider on none. */
async function aPlan(features: readonly string[] = ['Checkout', 'Account', 'Stock']): Promise<Plan> {
  const old = await aProject('Kärntner Kassa', { admin: 'admin', editor: 'editor', second: 'editor', viewer: 'viewer' })
  const projectId = await aProject('New shop', { admin: 'admin', editor: 'editor', second: 'editor', viewer: 'viewer', newOnly: 'editor' })
  const doc: Record<string, string> = {}
  for (const f of features) doc[f] = await aFeature(old, f)
  await aFeature(projectId, 'Basket')
  const made = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/parity`, { name: 'Old shop to new shop', old: { projectId: old } })
  if (made.status !== 201) throw new Error(made.text.slice(0, 400))
  const at = { projectId, planId: made.body.id as string }
  const t = good(await call(P.editor, 'specs.transition.get', at))
  return { ...at, old, doc, item: Object.fromEntries(t.features.map((f) => [f.name, f.itemId])) }
}
const table = async (p: Plan, who = P.editor) => good(await call(who, 'specs.transition.get', p))
const addStep = async (p: Plan, body: Record<string, unknown>, who = P.editor) => good(await call(who, 'specs.transition.addStep', p, body), 201)
const addRecord = async (p: Plan, name: string, features: string[] = []) => good(await call(P.editor, 'specs.transition.addRecord', p, { name, features: features.map((f) => p.item[f]!) }), 201).records.find((r) => r.name === name)!
const set = (p: Plan, stepId: string, body: unknown, who = P.editor) => call(who, 'specs.transition.set', { ...p, stepId }, body)
/** What does not fit together, with names for ids. */
function problems(t: Transition): string[] {
  const of = new Map([...t.steps, ...t.records].map((x) => [x.id, x.name] as const))
  const f = new Map(t.features.map((x) => [x.itemId, x.name]))
  return transitionFindings(asSteps(t.steps), t.records, new Set(f.keys())).map((x) => [of.get(x.step), x.kind, 'record' in x ? of.get(x.record) : '', 'feature' in x ? `${f.get(x.feature)} in ${x.system}` : ''].filter(Boolean).join(' | '))
}
/** Three steps a month apart, each with a way back. */
async function threeSteps(p: Plan): Promise<Transition> {
  let t!: Transition
  for (const [n, name] of ['Catalogue', 'Orders', 'The end'].entries()) t = await addStep(p, { name, plannedOn: `2027-0${n + 1}-01`, wayBack: 'switch the proxy back' })
  return t
}

describe('the steps', () => {
  test('the three mistakes of the story are found, and gone once they are corrected', async () => {
    const p = await aPlan()
    await addStep(p, { name: 'The read only step', plannedOn: '2027-01-10' })
    let t = await addStep(p, { name: 'Checkout moves', plannedOn: '2027-02-10', wayBack: 'switch the proxy back' })
    const [one, two] = t.steps
    const address = await addRecord(p, 'Rechnungsadresse', ['Account', 'Checkout'])
    const order = await addRecord(p, 'Order', ['Checkout'])
    // a step without a way back; a kind of record with two owners; a feature that moved while the old system owns its records
    good(await set(p, one!.id, { records: { ids: [order.id], rule: { owner: 'both', share: 'none' } } }))
    good(await set(p, two!.id, { records: { ids: [order.id], rule: { owner: 'new', share: 'reads' } } }))
    t = good(await set(p, two!.id, { features: { items: [p.item.Checkout], use: 'new' } }))
    expect(problems(t)).toEqual(['The read only step | no_way_back', 'The read only step | two_owners | Order', 'Checkout moves | no_copy_back | Rechnungsadresse | Checkout in new'])

    good(await call(P.editor, 'specs.transition.updateStep', { ...p, stepId: one!.id }, { version: t.steps[0]!.version, wayBack: 'Delete the copies.' }))
    good(await set(p, one!.id, { records: { ids: [order.id], rule: null } }))
    t = good(await set(p, two!.id, { records: { ids: [address.id], rule: { owner: 'old', share: 'copies_back', delay: 'one minute', conflict: 'The old number stays' } } }))
    expect(problems(t)).toEqual([])
    expect(t.steps.map((s) => [s.name, s.features, s.records.map((r) => [r.recordId, r.owner, r.share])])).toEqual([
      ['The read only step', [], []],
      ['Checkout moves', [{ itemId: p.item.Checkout!, use: 'new', groups: null }], expect.arrayContaining([[order.id, 'new', 'reads'], [address.id, 'old', 'copies_back']])],
    ])
    // the same answer to the next person who opens it
    expect(await table(p, P.second)).toEqual(t)
  })

  test('steps are put in their order, and moved; a step someone changed meanwhile is refused', async () => {
    const p = await aPlan()
    expect(await table(p)).toMatchObject({ enabled: true, mayEdit: true, mayMakeSpec: true, steps: [], records: [], features: ['Checkout', 'Account', 'Stock'].map((name) => ({ name, depth: 1, state: 'open', gone: false })), featuresLeftOut: 0 })
    let t = await addStep(p, { name: 'Two' })
    t = await addStep(p, { name: 'One', after: null })
    t = await addStep(p, { name: 'Three' })
    t = await addStep(p, { name: 'Two and a half', after: t.steps[1]!.id, entry: 'Line one\nLine two', exit: 'Nobody waits' })
    expect(t.steps.map((s) => s.name)).toEqual(['One', 'Two', 'Two and a half', 'Three'])
    expect(t.steps[2]).toMatchObject({ entry: 'Line one\nLine two', exit: 'Nobody waits', wayBack: null, plannedOn: null, doneOn: null, spec: null })
    const change = (n: number, body: Record<string, unknown>, who = P.editor) => call(who, 'specs.transition.updateStep', { ...p, stepId: t.steps[n]!.id }, { version: t.steps[n]!.version, ...body })
    t = good(await change(3, { after: null }))
    expect(t.steps.map((s) => s.name)).toEqual(['Three', 'One', 'Two', 'Two and a half'])
    t = good(await change(0, { after: t.steps[3]!.id, name: 'Last' }))
    expect(t.steps.map((s) => s.name)).toEqual(['One', 'Two', 'Two and a half', 'Last'])
    // after itself, and after a step of nobody
    expect((await change(0, { after: t.steps[0]!.id })).status).toBe(400)
    expect((await change(0, { after: crypto.randomUUID() })).status).toBe(400)
    // two people at once: one is refused with the version there is now
    const both = await Promise.all([change(1, { name: 'Mine' }), change(1, { name: 'Yours' }, P.second)])
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    const refused = both.find((a) => a.status === 409)!
    expect([refused.body.error.code, refused.body.error.details.version]).toEqual(['version_conflict', t.steps[1]!.version + 1])
    t = good(await call(P.editor, 'specs.transition.deleteStep', { ...p, stepId: t.steps[1]!.id }))
    expect(t.steps.map((s) => s.name)).toEqual(['One', 'Two and a half', 'Last'])
    expect((await call(P.editor, 'specs.transition.deleteStep', { ...p, stepId: crypto.randomUUID() })).status).toBe(404)
  })

  test('a planned date moves the later ones only after a yes, and never one that is over', async () => {
    const p = await aPlan()
    let t = await threeSteps(p)
    t = await addStep(p, { name: 'No date' })
    const dates = async () => (await table(p)).steps.map((s) => s.plannedOn)
    const change = async (n: number, body: Record<string, unknown>) => call(P.editor, 'specs.transition.updateStep', { ...p, stepId: t.steps[n]!.id }, { version: (await table(p)).steps[n]!.version, ...body })
    const asked = await change(0, { plannedOn: '2027-01-15' })
    expect(reasonOf(asked)).toEqual([409, 'transition_later_steps'])
    expect(asked.body.error.details).toMatchObject({ steps: 2, days: 14 })
    expect(await dates()).toEqual(['2027-01-01', '2027-02-01', '2027-03-01', null])
    good(await change(0, { plannedOn: '2027-01-15', later: 'move' }))
    expect(await dates()).toEqual(['2027-01-15', '2027-02-15', '2027-03-15', null])
    good(await change(1, { plannedOn: '2027-02-01', later: 'keep' }))
    expect(await dates()).toEqual(['2027-01-15', '2027-02-01', '2027-03-15', null])
    // an earlier day, over the end of a month
    good(await change(0, { plannedOn: '2026-12-31', later: 'move' }))
    expect(await dates()).toEqual(['2026-12-31', '2027-01-17', '2027-02-28', null])
    // nothing to ask: the same day, no day any more, a first day, and the last dated step
    good(await change(0, { plannedOn: '2026-12-31', name: 'Same day' }))
    good(await change(0, { plannedOn: null }))
    good(await change(0, { plannedOn: '2026-12-30' }))
    good(await change(2, { plannedOn: '2027-03-01' }))
    // a step that is over stays where it was
    good(await change(1, { doneOn: today() }))
    const again = await change(0, { plannedOn: '2027-01-02' })
    expect(again.body.error.details).toMatchObject({ steps: 1, days: 3 })
    good(await change(0, { plannedOn: '2027-01-02', later: 'move' }))
    expect(await dates()).toEqual(['2027-01-02', '2027-01-17', '2027-03-04', null])
    // no day in the future is a real one, and nothing leaves the calendar
    expect((await change(0, { doneOn: today(3) })).status).toBe(400)
    good(await change(0, { doneOn: today() }))
    expect((await change(1, { plannedOn: '2099-12-31', later: 'move' })).status).toBe(400)
    for (const plannedOn of ['1999-12-31', '2100-01-01', '2027-02-30', 'tomorrow', 7]) expect([plannedOn, (await change(0, { plannedOn, later: 'keep' })).status]).toEqual([plannedOn, 400])
    expect(await dates()).toEqual(['2027-01-02', '2027-01-17', '2027-03-04', null])
  })

  test('two people say who owns the same kind of record: the second is told, whatever else changed in the step', async () => {
    const p = await aPlan()
    const step = (await addStep(p, { name: 'One' })).steps[0]!
    const [order, address] = [await addRecord(p, 'Order'), await addRecord(p, 'Address')]
    const own = (id: string, rule: object | null, was: object | null, who = P.editor) => set(p, step.id, { records: { ids: [id], rule, was } }, who)
    const first = { owner: 'new', share: 'copies_back', delay: 'an hour', conflict: 'the shop wins' }
    expect((await own(order.id, first, null)).status).toBe(200)
    expect((await own(address.id, { owner: 'old', share: 'none' }, null, P.second)).status).toBe(200)
    expect(reasonOf(await own(order.id, { owner: 'both', share: 'none' }, null, P.second))).toEqual([409, 'version_conflict'])
    expect(reasonOf(await own(order.id, null, { ...first, delay: 'a day' }, P.second))).toEqual([409, 'version_conflict'])
    expect((await table(p)).steps[0]!.records.find((r) => r.recordId === order.id)).toMatchObject(first)
    expect((await own(order.id, null, first, P.second)).status).toBe(200)
    expect(reasonOf(await own(order.id, first, first))).toEqual([409, 'version_conflict'])
  })

  test('two people fill different cells of one step at once, and both are kept; what is no feature of the plan is refused', async () => {
    const p = await aPlan()
    const other = await aPlan(['Elsewhere'])
    const step = (await addStep(p, { name: 'One' })).steps[0]!
    const order = await addRecord(p, 'Order')
    const all = await Promise.all([
      set(p, step.id, { features: { items: [p.item.Checkout], use: 'new' } }),
      set(p, step.id, { features: { items: [p.item.Account], use: 'both', groups: 'the pilot shop' } }, P.second),
      set(p, step.id, { records: { ids: [order.id], rule: { owner: 'new', share: 'copies', delay: 'an hour' } } }),
    ])
    expect(all.map((a) => a.status)).toEqual([200, 200, 200])
    let t = await table(p)
    expect(t.steps[0]!.features).toHaveLength(2)
    expect(t.steps[0]!.features).toContainEqual({ itemId: p.item.Account!, use: 'both', groups: 'the pilot shop' })
    expect(t.steps[0]!.records).toEqual([{ recordId: order.id, owner: 'new', share: 'copies', delay: 'an hour', conflict: null }])
    // several at once, and taking it back
    t = good(await set(p, step.id, { features: { items: [p.item.Stock, p.item.Account], use: 'off' } }))
    expect(t.steps[0]!.features.filter((f) => f.use === 'off')).toHaveLength(2)
    t = good(await set(p, step.id, { features: { items: Object.values(p.item), use: null }, records: { ids: [order.id], rule: null } }))
    expect([t.steps[0]!.features, t.steps[0]!.records]).toEqual([[], []])
    const [added] = (await w.t.admin`select id from parity_items where plan_id = ${p.planId} and level = 'feature' and old_name is null`) as Array<{ id: string }>
    for (const body of [
      { features: { items: [other.item.Elsewhere], use: 'new' } },
      { features: { items: [added!.id], use: 'new' } }, // on the new side only
      { features: { items: [p.item.Stock, crypto.randomUUID()], use: 'new' } },
      { features: { items: [p.item.Stock, p.item.Stock], use: 'new' } },
      { features: { items: [], use: 'new' } },
      { features: { items: [p.item.Stock], use: 'both' } }, // for whom?
      { features: { items: [p.item.Stock], use: 'new', groups: 'the pilot shop' } },
      { features: { items: [p.item.Stock], use: 'elsewhere' } },
      { records: { ids: [crypto.randomUUID()], rule: null } },
      { records: { ids: [order.id], rule: { owner: 'both', share: 'copies' } } },
      { records: { ids: [order.id], rule: { owner: 'old', share: 'copies', delay: 'x'.repeat(TRANSITION_LIMITS.delayChars + 1) } } },
      {},
    ])
      expect([JSON.stringify(body).slice(0, 90), (await set(p, step.id, body)).status]).toEqual([JSON.stringify(body).slice(0, 90), 400])
    expect((await table(p)).steps[0]!.features).toEqual([])
  })
})

describe('kinds of record', () => {
  test('are named once, changed, and leave every step with them', async () => {
    const p = await aPlan()
    const t = await threeSteps(p)
    const order = await addRecord(p, 'Order', ['Checkout'])
    const add = (name: unknown, features?: unknown) => call(P.editor, 'specs.transition.addRecord', p, { name, ...(features ? { features } : {}) })
    for (const name of ['Order', ' ORDER ']) expect([name, ...reasonOf(await add(name))]).toEqual([name, 409, 'transition_record_exists'])
    for (const name of ['', '  ', 'a\nb', 'x'.repeat(201), 'turned \u202e round', 7]) expect([name, (await add(name)).status]).toEqual([name, 400])
    // letters that one lower case makes the same and another does not
    for (const name of ['x'.repeat(200), '住所 😀', 'İ', 'i', '<b>Bold</b> | [x](y)']) expect([name, (await add(name)).status]).toEqual([name, 201])
    expect((await add('Invoice', [crypto.randomUUID()])).status).toBe(400)
    good(await set(p, t.steps[0]!.id, { records: { ids: [order.id], rule: { owner: 'new', share: 'reads' } } }))
    good(await set(p, t.steps[2]!.id, { records: { ids: [order.id], rule: { owner: 'new', share: 'none' } } }))
    const at = { ...p, recordId: order.id }
    const changed = good(await call(P.editor, 'specs.transition.updateRecord', at, { version: order.version, name: 'Purchase', features: [p.item.Stock, p.item.Account] }))
    expect(changed.records.find((r) => r.id === order.id)).toMatchObject({ name: 'Purchase', version: 2, features: [p.item.Stock, p.item.Account] })
    expect(reasonOf(await call(P.second, 'specs.transition.updateRecord', at, { version: order.version, name: 'Mine' }))[1]).toBe('version_conflict')
    expect(reasonOf(await call(P.editor, 'specs.transition.updateRecord', at, { version: 2, name: 'I' }))[1]).toBe('transition_record_exists')
    const gone = good(await call(P.editor, 'specs.transition.deleteRecord', at))
    expect([gone.records.some((r) => r.id === order.id), gone.steps.flatMap((s) => s.records)]).toEqual([false, []])
    expect((await call(P.editor, 'specs.transition.deleteRecord', at)).status).toBe(404)
  })
})

describe('the spec from a step', () => {
  const requirements = async (specId: string) => ((await w.t.admin`select v.markdown from spec_documents d join spec_document_versions v on v.document_id = d.id where d.spec_id = ${specId} and d.kind = 'requirements' order by v.created_at desc limit 1`) as Array<{ markdown: string }>)[0]!.markdown

  test('has one requirement for each kind of record that is copied, also when an earlier step said so; one spec for a step', async () => {
    const p = await aPlan()
    const t = await threeSteps(p)
    const [one, two, three] = t.steps
    const make = (stepId: string, who = P.editor) => call(who, 'specs.transition.makeSpec', { ...p, stepId }, {})
    expect(reasonOf(await make(one!.id))).toEqual([409, 'transition_no_copies'])
    const address = await addRecord(p, 'Rechnungsadresse **neu**', ['Account'])
    const order = await addRecord(p, 'Order')
    const stock = await addRecord(p, 'Stock level')
    good(await set(p, one!.id, { records: { ids: [address.id], rule: { owner: 'old', share: 'both_ways', delay: 'one minute', conflict: 'The old number stays' } } }))
    good(await set(p, two!.id, { records: { ids: [order.id], rule: { owner: 'new', share: 'copies' } } }))
    good(await set(p, two!.id, { records: { ids: [stock.id], rule: { owner: 'new', share: 'reads' } } }))
    // pressed twice: one spec
    const both = await Promise.all([make(two!.id), make(two!.id, P.second)])
    expect(both.map((a) => a.status)).toEqual([201, 201])
    const made = (await table(p)).steps[1]!.spec!
    expect(made).toMatchObject({ name: 'Copy rules: Orders', slug: expect.any(String) })
    expect(both.map((a) => (a.body as Transition).steps[1]!.spec!.id)).toEqual([made.id, made.id])
    const text = await requirements(made.id)
    expect(text).toContain('### Requirement 1: Rechnungsadresse \\*\\*neu\\*\\*')
    expect(text).toContain('created, changed or deleted in the old system THEN THE system SHALL make the same change in the new system. How late a copy may be: one minute.')
    expect(text).toContain('created, changed or deleted in the new system THEN THE system SHALL make the same change in the old system. How late a copy may be: one minute.')
    expect(text).toContain('apply this rule: The old number stays.')
    expect(text).toContain('### Requirement 2: Order')
    expect(text).toContain('How late a copy may be is not decided yet.')
    expect(text).not.toContain('Stock level')
    // the same name again, for the step after it, and a new one once the spec was deleted
    good(await call(P.editor, 'specs.transition.updateStep', { ...p, stepId: three!.id }, { version: (await table(p)).steps[2]!.version, name: 'Orders' }))
    expect(good(await make(three!.id), 201).steps[2]!.spec!.name).toBe('Copy rules: Orders (step 3)')
    await w.t.admin`update specs set deleted_at = now() where id = ${made.id}`
    expect((await table(p)).steps[1]!.spec).toBeNull()
    expect(good(await make(two!.id), 201).steps[1]!.spec!.id).not.toBe(made.id)
  })
})

describe('the old side changes', () => {
  test('a feature that went away stays in the table while a step or a record names it', async () => {
    const p = await aPlan()
    const step = (await addStep(p, { name: 'One' })).steps[0]!
    good(await set(p, step.id, { features: { items: [p.item.Stock], use: 'new' } }))
    for (const f of ['Stock', 'Account']) await inOrg((tx) => deleteProjectDoc(tx, sctx, person(P.owner), p.doc[f]!))
    await aFeature(p.old, 'Late one')
    const t = await table(p)
    expect(t.features.map((f) => [f.name, f.gone])).toEqual(expect.arrayContaining([['Checkout', false], ['Stock', true], ['Late one', false]]))
    expect(t.features).toHaveLength(3)
    // taken back, it is gone from the table too
    expect(good(await set(p, step.id, { features: { items: [p.item.Stock], use: null } })).features.map((f) => f.name).sort()).toEqual(['Checkout', 'Late one'])
  })

  test('a deleted plan takes its steps with it, and the table of 300 features is one short answer', async () => {
    const p = await aPlan()
    const t = await threeSteps(p)
    await addRecord(p, 'Order')
    await w.t.admin`
      insert into parity_items (id, org_id, project_id, plan_id, level, position, depth, old_name, state, created_at, updated_at)
      select gen_random_uuid(), org_id, project_id, plan_id, 'feature', 100 + n, 1, 'Made up ' || n, 'open', now(), now() from parity_items, generate_series(1, ${TRANSITION_LIMITS.featuresListed}) n where id = ${p.item.Stock!}`
    const started = performance.now()
    const big = await inOrg((tx) => transitionOf(tx, { id: p.planId, projectId: p.projectId }, { enabled: true, mayEdit: true, mayMakeSpec: true, places: { enabled: true, named: true } }))
    expect(performance.now() - started).toBeLessThan(1_000)
    expect([big.features.length, big.featuresLeftOut, big.steps.length]).toEqual([TRANSITION_LIMITS.featuresListed, 3, t.steps.length])
    const deleted = await w.call(P.admin, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${p.projectId}/parity/${p.planId}`)
    expect(deleted.status).toBe(204)
    expect((await call(P.editor, 'specs.transition.get', p)).status).toBe(404)
    expect(((await w.t.admin`select (select count(*) from parity_steps where plan_id = ${p.planId})::int + (select count(*) from parity_records where plan_id = ${p.planId})::int as n`) as Array<{ n: number }>)[0]!.n).toBe(0)
  })
})

describe('rights, the switch and the limits', () => {
  /** Every route with a body it takes. */
  const every = (t: Transition, p: Plan): Array<[RouteName, Params, unknown?]> => {
    const at = { projectId: p.projectId, planId: p.planId }
    const step = { ...at, stepId: t.steps[0]!.id }
    const record = { ...at, recordId: t.records[0]!.id }
    return [
      ['specs.transition.get', at],
      ['specs.transition.addStep', at, { name: 'Mine' }],
      ['specs.transition.updateStep', step, { version: t.steps[0]!.version, name: 'Mine' }],
      ['specs.transition.set', step, { features: { items: [t.features[0]!.itemId], use: 'new' } }],
      ['specs.transition.makeSpec', step, {}],
      ['specs.transition.addRecord', at, { name: 'Mine' }],
      ['specs.transition.updateRecord', record, { version: t.records[0]!.version, name: 'Mine' }],
      ['specs.transition.deleteRecord', record],
      ['specs.transition.deleteStep', step],
    ]
  }

  test('roles, the other organisation, signed out, and another plan', async () => {
    const p = await aPlan()
    await threeSteps(p)
    await addRecord(p, 'Order', ['Checkout'])
    const t = await table(p)
    const routes = every(t, p)
    expect(routes.map(([name]) => name).sort()).toEqual((Object.keys(SPECS_TRANSITION_ROUTES) as RouteName[]).sort())
    for (const [name, params, body] of routes) {
      expect([name, (await call(null, name, params, body)).status]).toEqual([name, 401])
      expect([name, (await call(P.outsider, name, params, body)).status]).toEqual([name, 404])
      expect([name, (await call(P.outsider, name, { ...params, orgId: c.orgB.id }, body)).status]).toEqual([name, 404])
      expect([name, (await call(c.members.A.viewer, name, params, body)).status]).toEqual([name, 404]) // no role on this private project
      expect([name, (await call(P.viewer, name, params, body)).status]).toEqual([name, name === 'specs.transition.get' ? 200 : 403])
      expect([name, (await call(P.editor, name, { ...params, projectId: p.old }, body)).status]).toEqual([name, 404])
    }
    expect(await table(p, P.viewer)).toMatchObject({ mayEdit: false, mayMakeSpec: false })
    // a step and a record of another plan are not there
    const other = await aPlan(['Elsewhere'])
    const [theirs, order] = [(await addStep(other, { name: 'Theirs' })).steps[0]!, await addRecord(other, 'Theirs')]
    for (const [name, params, body] of routes) {
      if ('stepId' in params) expect([name, (await call(P.editor, name, { ...params, stepId: theirs.id }, body)).status]).toEqual([name, 404])
      if ('recordId' in params) expect([name, (await call(P.editor, name, { ...params, recordId: order.id }, body)).status]).toEqual([name, 404])
    }
    expect((await table(other)).steps).toHaveLength(1)
    // someone without a role on the old project works with the names the plan shows
    const his = await table(p, P.newOnly)
    expect(his.features.map((f) => f.name)).toContain('Checkout')
    expect(his.mayEdit).toBe(true)
    good(await set(p, t.steps[0]!.id, { features: { items: [p.item.Checkout], use: 'new' } }, P.newOnly))
  })

  test('while the switch is off the table is read, and nothing changes', async () => {
    const p = await aPlan()
    await threeSteps(p)
    await addRecord(p, 'Order')
    const t = await table(p)
    for (const [name, params, body] of every(t, p)) {
      const a = await call(P.owner, name, params, body, off)
      if (name === 'specs.transition.get') expect(a.body).toMatchObject({ enabled: false, mayEdit: false, mayMakeSpec: false, steps: [{ name: 'Catalogue' }, {}, {}] })
      else expect([name, ...reasonOf(a)]).toEqual([name, 403, 'feature_disabled'])
    }
    expect(await table(p)).toEqual(t)
    // an archived project neither
    await w.t.admin`update spec_projects set archived_at = now() where id = ${p.projectId}`
    expect((await call(P.owner, 'specs.transition.addStep', p, { name: 'Late' })).status).toBeGreaterThanOrEqual(400)
  })

  test('a plan has at most so many steps and kinds of record, also when two add the last at once', async () => {
    const p = await aPlan()
    const first = (await addStep(p, { name: 'First' })).steps[0]!
    const order = await addRecord(p, 'Order')
    await w.t.admin`insert into parity_steps (id, org_id, project_id, plan_id, position, name) select gen_random_uuid(), org_id, project_id, plan_id, n, 'Step ' || n from parity_steps, generate_series(1, ${TRANSITION_LIMITS.steps - 2}) n where id = ${first.id}`
    await w.t.admin`insert into parity_records (id, org_id, project_id, plan_id, position, name) select gen_random_uuid(), org_id, project_id, plan_id, n, 'Kind ' || n from parity_records, generate_series(1, ${TRANSITION_LIMITS.records - 2}) n where id = ${order.id}`
    const steps = await Promise.all([call(P.editor, 'specs.transition.addStep', p, { name: 'Last' }), call(P.second, 'specs.transition.addStep', p, { name: 'Last' })])
    expect(steps.map((a) => a.status).sort()).toEqual([201, 422])
    expect(steps.find((a) => a.status === 422)!.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'transition_steps' } })
    const records = await Promise.all([call(P.editor, 'specs.transition.addRecord', p, { name: 'Last' }), call(P.second, 'specs.transition.addRecord', p, { name: 'Very last' })])
    expect(records.map((a) => a.status).sort()).toEqual([201, 422])
    expect(records.find((a) => a.status === 422)!.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'transition_records' } })
  })

  test('bad names and texts are refused, the longest and other scripts are taken', async () => {
    const p = await aPlan()
    const add = (body: Record<string, unknown>) => call(P.editor, 'specs.transition.addStep', p, body)
    for (const body of [{ name: '' }, { name: '   ' }, { name: 'a\nb' }, { name: 'x'.repeat(201) }, { name: 'turned \u202e round' }, {}, { name: 'x', entry: 'x'.repeat(2_001) }, { name: 'x', exit: '' }, { name: 'x', wayBack: 'bell \u0007' }, { name: 'x', after: 'first' }, { name: 'x', colour: 'red' }])
      expect([JSON.stringify(body).slice(0, 60), (await add(body)).status]).toEqual([JSON.stringify(body).slice(0, 60), 400])
    const long = { name: '😀'.repeat(100), entry: 'ü'.repeat(2_000), exit: '- [x] **not** a list\n<script>alert(1)</script>', wayBack: '日本語' }
    expect(good(await add(long), 201).steps[0]).toMatchObject(long)
    // the widest cells a step can hold
    const [step] = (await table(p)).steps
    const kind = await addRecord(p, 'Wide')
    good(await set(p, step!.id, { features: { items: Object.values(p.item), use: 'both', groups: '"'.repeat(TRANSITION_LIMITS.groupsChars) }, records: { ids: [kind.id], rule: { owner: 'old', share: 'both_ways', delay: 'ü'.repeat(200), conflict: '\n"'.repeat(499) + 'x' } } }))
  })
})

describe('list_parity with steps', () => {
  async function tool(who: Person, args: Record<string, unknown>): Promise<{ out: any; text: string; error: boolean }> {
    const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = new Client({ name: 'Transition test', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
    try {
      const r = (await client.callTool({ name: 'list_parity', arguments: args })) as { isError?: boolean; structuredContent?: any; content: Array<{ text?: string }> }
      if (!r.isError) SPECS_MCP_TOOLS.list_parity.output.parse(r.structuredContent)
      return { out: r.structuredContent, text: r.content.map((x) => x.text ?? '').join('\n'), error: r.isError === true }
    } finally {
      await client.close()
    }
  }

  test('"Who owns the address after step 2?" is one line that names the step and its date', async () => {
    const p = await aPlan()
    expect((await tool(P.viewer, { project: p.projectId, steps: true })).text).toContain('no transition steps yet')
    const t = await threeSteps(p)
    const address = await addRecord(p, 'Rechnungsadresse', ['Account', 'Checkout'])
    good(await set(p, t.steps[1]!.id, { records: { ids: [address.id], rule: { owner: 'new', share: 'copies', delay: 'one minute' } }, features: { items: [p.item.Account, p.item.Checkout], use: 'new' } }))
    good(await call(P.editor, 'specs.transition.updateStep', { ...p, stepId: t.steps[0]!.id }, { version: t.steps[0]!.version, doneOn: today() }))
    const read = await tool(P.newOnly, { project: p.projectId, steps: true })
    expect(read.out).toMatchObject({
      plan: p.planId,
      items: [],
      total: 3,
      nextCursor: null,
      transition: {
        steps: [{ step: 1, name: 'Catalogue', doneOn: today(), today: true }, { step: 2, name: 'Orders', plannedOn: '2027-02-01', today: false, wayBack: 'switch the proxy back' }, { step: 3 }],
        records: [{ name: 'Rechnungsadresse', changedBy: ['Account', 'Checkout'], holds: [{ step: 0, owner: 'old', share: 'none' }, { step: 2, owner: 'new', share: 'copies', delay: 'one minute' }] }],
        problems: [],
      },
    })
    expect(read.out.transition.features.map((f: { name: string; holds: unknown[] }) => [f.name, f.holds])).toEqual([
      ['Checkout', [{ step: 0, use: 'old', groups: null }, { step: 2, use: 'new', groups: null }]],
      ['Account', [{ step: 0, use: 'old', groups: null }, { step: 2, use: 'new', groups: null }]],
    ])
    expect(read.text).toContain('Today: step 1 "Catalogue".')
    expect(read.text).toContain('- Rechnungsadresse (changed by Account, Checkout): from the start (holds today): the old system owns it; the new system has nothing of it. from step 2 "Orders" (planned for 2027-02-01): the new system owns it; the old system gets copies (delay: one minute).')
    expect(read.text).toContain(`/parity?plan=${p.planId}&view=steps`)
    // only what the words name
    const one = await tool(P.viewer, { project: p.projectId, steps: true, query: 'rechnungsADRESSE' })
    expect([one.out.total, one.out.transition.records.length, one.out.transition.features.length]).toEqual([1, 1, 0])
    // the steps are not mixed with the items
    expect((await tool(P.viewer, { project: p.projectId })).out.transition).toBeNull()
    for (const args of [{ level: 'rule' }, { show: 'open' }, { feature: p.item.Stock }, { cursor: 'x' }]) expect([args, (await tool(P.viewer, { project: p.projectId, steps: true, ...args })).error]).toEqual([args, true])
    expect((await tool(P.outsider, { project: p.projectId, steps: true })).error).toBe(true)
  })
})
