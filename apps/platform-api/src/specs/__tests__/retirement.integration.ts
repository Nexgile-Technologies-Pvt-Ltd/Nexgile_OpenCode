/**
 * IMP-11 on PostgreSQL: retiring a feature, through the real routes, with a fake clock.
 *
 * - The plan: the spec that holds the work, the impact report, who is told; another reason, day, feature or approver asks again.
 * - The answer: the approver's, or that of who stands in for them; never whoever asked, unless nobody else may.
 * - The day: nothing changes before it; on it the feature is retired once: readable, marked, and left out of the tree, the
 *   lists, the limit of features, the rules, the agents' tools, an export and an import.
 * - What it still has: open specs and work items, places in the code, test cases to set to Deprecated, a work item a part.
 * - Bringing it back: where it was, with its rules, its demands and its history; also while the kill switch is off.
 * - Roles, another organisation, the kill switch, bad input. No reason, note or name is in a log line, an audit entry or an
 *   activity row.
 *
 * What a push takes away from the leftovers is in rule-evidence/__tests__/pushes.integration.ts.
 * Run by `bun run test:platform retirement.integration` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FeatureTree, RETIREMENT_PARTS, SPECS_RETIREMENT_ROUTES, SPECS_TESTS_ROUTES, type FeatureRetirement, type TestCasePage } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { MAX_FEATURES_PER_PROJECT } from '@nexgile/spec-model/features'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { writeMarkdown } from '../../../test/helpers/feature-rules.ts'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { createTestCase, type TestsEnv } from '../../testing/service.ts'
import { documentAccess } from '../authz.ts'
import { documentsLinkingInto } from '../design-docs/push-rechecks.ts'
import { rulesForDrafting } from '../feature-rules.ts'
import { moveFeature } from '../feature-tree.ts'
import { setSpecFeatures } from '../features.ts'
import { createProjectDoc } from '../project-docs.ts'
import { importTargets, loadSelection } from '../repo-sync/store.ts'
import { retirementJobEnv, runDueRetirements } from '../retirement/job.ts'
import { indexDocument } from '../search/indexer.ts'
import { archiveProject, createProject, createSpec, DEFAULT_SPECS_LIMITS, deleteSpec, putMember, removeMember, restoreProject, type SpecsContext } from '../store.ts'
import { createWorkItem } from '../work-items/service.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
type Who = 'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'outsider'
let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let sctx: SpecsContext
let tests: TestsEnv
let A = ''
const P = {} as Record<Who, Person>

/** Words that must not be in a log line, an audit entry or an activity row. */
const SECRETS = ['nobody buys', 'the shops of Graz', 'by a letter', 'we still need it', 'the shops asked', 'keeps the old till']

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'ret')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`ret-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  // the organisation's own admin may approve everywhere: here only the owner may, and who has the role on a project
  await w.t.admin`update memberships set role = 'editor' where org_id = ${A} and user_id = ${c.members.A.admin.userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  tests = { audit: w.deps.auditSink, now: () => w.clock.now }
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.feature_retirement', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
}, 120_000)

afterAll(async () => {
  const kept = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.feature_retirement.%' union all select data::text from spec_activity where verb like 'specs.feature_retirement.%'`) as Array<{ t: string }>)
    .map((r) => r.t)
    .join('\n')
  const logs = [...w.lines, ...off.lines].join('\n')
  await w?.close()
  expect(kept).toContain('asked_again')
  for (const secret of SECRETS) expect([secret, kept.includes(secret), logs.includes(secret)]).toEqual([secret, false, false])
}, 60_000)

// reads and writes are counted for each minute, creates for each hour
beforeEach(async () => {
  w.clock.now += 3_601_000
  // no day of an earlier test comes in this one
  await w.t.admin`update feature_retirements set state = 'withdrawn' where state = 'approved'`
})

// ---- helpers ----

const org = () => `/api/v1/orgs/${A}`
const as = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], who = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId })
const day = (days = 0) => new Date(w.clock.now + days * DAY).toISOString().slice(0, 10)
const RULES = ['REQ-TIL-001 The system shall open the drawer after a sale in cash.', 'REQ-TIL-002 The system shall print a receipt.']
const text = (title: string, rules: readonly string[]) => `# ${title}\n\n## Requirements\n\n${rules.map((r) => `- ${r}\n`).join('')}`

let keys = 0
interface Project {
  id: string
  key: string
}
async function aProject(members: ReadonlyArray<readonly [Who, 'admin' | 'editor' | 'commenter' | 'viewer']> = [['admin', 'admin'], ['editor', 'editor'], ['commenter', 'commenter'], ['viewer', 'viewer']]): Promise<Project> {
  const n = ++keys
  const key = `T${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, as(P.owner), { name: `Shop ${key}`, key, description: 'IMP-11', visibility: 'private' })
    for (const [who, role] of members) await putMember(tx, sctx, as(P.owner), project.id, P[who].userId, role)
    return { id: project.id, key }
  })
}
const aFeature = (p: Project, name = 'till', title = 'Till', rules: readonly string[] = RULES, parentId?: string) =>
  inA(async (tx) => {
    const { id } = await createProjectDoc(tx, sctx, as(P.owner), p.id, { kind: 'feature', name, title })
    await writeMarkdown(tx, id, text(title, rules))
    if (parentId) await moveFeature(tx, sctx, as(P.owner), id, { parentId })
    return id
  })
const aSpec = (p: Project, name: string, features: string[], items: string[] = []) =>
  inA(async (tx) => {
    const { spec } = await createSpec(tx, sctx, as(P.owner), p.id, { name, type: 'feature', flow: 'quick' })
    await setSpecFeatures(tx, sctx, as(P.owner), spec.id, features)
    const made: string[] = []
    for (const title of items) made.push((await createWorkItem(tx, sctx as never, as(P.owner), p.id, { title, type: 'chore', specId: spec.id } as never)).id)
    return { id: spec.id, items: made }
  })

type RouteName = keyof typeof SPECS_RETIREMENT_ROUTES
async function call(who: Person | null, name: RouteName, documentId: string, body?: unknown, via: WorldApp = w, orgId = A): Promise<Answer> {
  const r = SPECS_RETIREMENT_ROUTES[name]
  const a = await via.call(who, r.method, r.path.replace(':orgId', orgId).replace(':documentId', documentId), body)
  if (a.status < 300) r.response.parse(a.body)
  return a
}
function good<T = FeatureRetirement>(a: Answer, status = 200): T {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const reasonOf = (a: Answer): [number, string] => [a.status, a.body.error?.details?.reason ?? a.body.error?.code]
const badPath = (a: Answer): [number, string] => [a.status, a.body.error?.details?.[0]?.path]

const plan = (over: Record<string, unknown> = {}) => ({ reason: 'nobody buys with it any more', retireOn: day(30), replacedById: null, touched: 'the shops of Graz', told: 'by a letter in May', approverId: P.admin.userId, ...over })
const get = async (id: string, who = P.editor) => good(await call(who, 'specs.retirement.get', id))
/** A plan of the editor; `approved`: the admin says yes. */
async function planned(id: string, over: Record<string, unknown> = {}, approved = false): Promise<FeatureRetirement> {
  const made = good(await call(P.editor, 'specs.retirement.plan', id, plan(over)), 201)
  if (!approved) return made
  return good(await call(P.admin, 'specs.retirement.decide', id, { version: made.plan!.version, decision: 'approve' }))
}
const retired = (id: string, over: Record<string, unknown> = {}) => planned(id, { retireOn: day(), ...over }, true)
/** A tool of the agents, as `who`. */
async function callAs(who: Person, name: 'read_spec_document' | 'search_specs', args: Record<string, unknown>): Promise<{ out: any; text: string }> {
  const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
  const client = new Client({ name: 'Retirement test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
  try {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: unknown; content: Array<{ text?: string }> }
    if (r.isError) throw new Error(`${name} answered ${JSON.stringify(r.structuredContent)}`)
    SPECS_MCP_TOOLS[name].output.parse(r.structuredContent)
    return { out: r.structuredContent, text: r.content.map((x) => x.text ?? '').join('\n') }
  } finally {
    await client.close()
  }
}
/** The hourly job, `days` from now. */
const run = (days = 0, batch?: number, deps = w.deps) => runDueRetirements({ ...retirementJobEnv(deps), now: () => w.clock.now + days * DAY }, batch ? { batch } : {})
const tree = async (p: Project, who = P.viewer) => FeatureTree.parse(good(await w.call(who, 'GET', `${org()}/spec-projects/${p.id}/features/tree`)))
const names = (t: FeatureTree) => t.items.map((f) => f.title)
const documents = async (p: Project, query = '') => (good<{ items: Array<{ name: string; retiredAt?: string }> }>(await w.call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/documents?kind=feature${query}`))).items
const notices = async (id: string) =>
  ((await w.t.admin`select user_id as "userId", payload from notifications where org_id = ${A} and type = 'specs.feature_retirement.changed' and payload ->> 'documentId' = ${id} order by id`) as Array<{ userId: string; payload: { what: string; standsInFor?: string | null } }>).map(
    (r) => [Object.entries(P).find(([, p]) => p.userId === r.userId)?.[0], r.payload.what, ...(r.payload.standsInFor ? [r.payload.standsInFor] : [])],
  )
const activity = async (id: string) => ((await w.t.admin`select verb, data from spec_activity where org_id = ${A} and object_id = ${id} and verb like 'specs.feature_retirement.%' order by id`) as Array<{ verb: string; data: { change?: string } }>).map((r) => r.data.change ?? r.verb.split('.').at(-1))
const rules = async (id: string) => good<{ items: Array<{ ref: string | null; state: string; retired?: { reason: string | null } | null }> }>(await w.call(P.viewer, 'GET', `${org()}/documents/${id}/rules`)).items
/** As the co-editing service asks before it takes a change of the text. */
const mayEdit = async (id: string, who = P.editor) => (await inA((tx) => documentAccess(tx, as(who), id), who)) === 'write'

// ---- the plan ----

describe('a plan', () => {
  test('makes the spec that holds the work, asks for its impact report and tells the approver; until the answer nothing changes', async () => {
    const p = await aProject()
    const [till, card] = [await aFeature(p), await aFeature(p, 'card', 'Card reader', ['REQ-CRD-001 The system shall take cards.'])]
    const before = await get(till)
    expect([before.plan, before.mayPlan, before.mayDecide, before.mayBringBack, before.today]).toEqual([null, true, false, false, day()])
    // whoever plans cannot choose themselves, and the editor may not approve anyway
    expect(before.approvers.map((a) => a.userId).sort()).toEqual([P.admin.userId, P.owner.userId].sort())

    const made = good(await call(P.editor, 'specs.retirement.plan', till, plan({ replacedById: card })), 201)
    expect(made.plan).toMatchObject({ state: 'waiting', version: 1, reason: 'nobody buys with it any more', retireOn: day(30), replacedBy: { id: card, title: 'Card reader' }, touched: 'the shops of Graz', told: 'by a letter in May', decidedBy: null, retiredAt: null })
    expect([made.plan!.approver.userId, made.plan!.askedBy.userId]).toEqual([P.admin.userId, P.editor.userId])
    expect(made.plan!.parts).toEqual(RETIREMENT_PARTS.map((part) => ({ part, item: null })))
    expect(made.plan!.spec!.title).toBe('Retire Till')
    // the spec changes the feature, and it is not one of the open specs to decide about
    const [spec] = (await w.t.admin`select s.workflow ->> 'flow' as flow, (select array_agg(l.document_id::text) from spec_feature_links l where l.spec_id = s.id) as features from specs s where s.id = ${made.plan!.spec!.id}`) as Array<{ flow: string; features: string[] }>
    expect([spec!.flow, [...spec!.features]]).toEqual(['quick', [till]])
    expect(made.specs).toEqual([])
    const reports = (await w.t.admin`select count(*)::int as n from spec_impact_reports where spec_id = ${made.plan!.spec!.id}`) as Array<{ n: number }>
    expect(reports[0]!.n).toBe(1)
    expect(await notices(till)).toEqual([['admin', 'asked']])
    expect(await activity(till)).toEqual(['planned'])

    const [t, listed] = [await tree(p), await documents(p)]
    expect([names(t).sort(), t.retired ?? [], t.items.map((f) => f.retireOn ?? null)]).toEqual([['Card reader', 'Till'], [], [null, null]])
    expect(listed.map((d) => d.name).sort()).toEqual(['card', 'till'])
    expect(await mayEdit(till)).toBe(true)
    expect(reasonOf(await call(P.editor, 'specs.retirement.plan', till, plan()))).toEqual([409, 'retirement_planned'])
  })

  test('that is approved marks the feature, and another reason, day, feature or approver asks again', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    const yes = await planned(till, {}, true)
    expect([yes.plan!.state, yes.plan!.decidedBy!.userId, yes.plan!.version]).toEqual(['approved', P.admin.userId, 2])
    expect((await tree(p)).items[0]).toMatchObject({ title: 'Till', retireOn: day(30) })
    expect(await mayEdit(till)).toBe(true)
    // who is touched and how they are told asks nobody again
    const told = good(await call(P.editor, 'specs.retirement.change', till, { version: 2, touched: 'the shops of Graz and Wien' }))
    expect([told.plan!.state, told.plan!.touched]).toEqual(['approved', 'the shops of Graz and Wien'])
    const later = good(await call(P.owner, 'specs.retirement.change', till, { version: 3, retireOn: day(60) }))
    expect([later.plan!.state, later.plan!.retireOn, later.plan!.decidedBy, later.plan!.askedBy.userId]).toEqual(['waiting', day(60), null, P.owner.userId])
    expect((await tree(p)).items[0]!.retireOn).toBeUndefined()
    // the same values change nothing about the answer
    good(await call(P.admin, 'specs.retirement.decide', till, { version: 4, decision: 'approve' }))
    expect(good(await call(P.editor, 'specs.retirement.change', till, { version: 5, retireOn: day(60), told: 'by a letter in June' })).plan!.state).toBe('approved')
    expect(reasonOf(await call(P.editor, 'specs.retirement.change', till, { version: 5, told: 'late' }))).toEqual([409, 'retirement_changed'])
    expect(await activity(till)).toEqual(['planned', 'approved', 'changed', 'asked_again', 'approved', 'changed'])
    expect(await notices(till)).toEqual([['admin', 'asked'], ['editor', 'approved'], ['admin', 'asked'], ['owner', 'approved']])
  })

  test('that was refused or withdrawn leaves the feature as it is, stays as its history, and its spec is taken up again', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    const first = await planned(till)
    expect(badPath(await call(P.admin, 'specs.retirement.decide', till, { version: 1, decision: 'refuse' }))).toEqual([400, 'body.note'])
    const no = good(await call(P.admin, 'specs.retirement.decide', till, { version: 1, decision: 'refuse', note: 'we still need it for cash' }))
    expect([no.plan, no.mayPlan, no.earlier.map((e) => [e.state, e.decisionNote, e.decidedBy!.userId])]).toEqual([null, true, [['refused', 'we still need it for cash', P.admin.userId]]])
    expect(await notices(till)).toEqual([['admin', 'asked'], ['editor', 'refused']])
    // the same spec holds the work of the next plan
    const second = await planned(till, {}, true)
    expect(second.plan!.spec!.id).toBe(first.plan!.spec!.id)
    const gone = good(await call(P.editor, 'specs.retirement.withdraw', till, { version: second.plan!.version }))
    expect([gone.plan, gone.earlier.map((e) => e.state)]).toEqual([null, ['withdrawn', 'refused']])
    expect(await run(40)).toEqual({ retired: 0, failed: 0 })
    expect(names(await tree(p))).toEqual(['Till'])
    // a deleted spec is made again
    await inA((tx) => deleteSpec(tx, sctx, as(P.owner), first.plan!.spec!.id))
    const third = await planned(till)
    expect(third.plan!.spec!.id).not.toBe(first.plan!.spec!.id)
  })

  test('says no to what does not fit', async () => {
    const [p, other] = [await aProject(), await aProject()]
    const [till, elsewhere] = [await aFeature(p), await aFeature(other)]
    const ask = (over: Record<string, unknown>) => call(P.editor, 'specs.retirement.plan', till, plan(over))
    expect(badPath(await ask({ retireOn: day(-1) }))).toEqual([400, 'body.retireOn'])
    expect(badPath(await ask({ retireOn: day(3_700) }))).toEqual([400, 'body.retireOn'])
    expect(badPath(await ask({ retireOn: '2027-02-30' }))).toEqual([400, 'body.retireOn'])
    expect(badPath(await ask({ reason: '   ' }))).toEqual([400, 'body.reason'])
    expect(badPath(await ask({ replacedById: till }))).toEqual([400, 'body.replacedById'])
    expect(badPath(await ask({ replacedById: elsewhere }))).toEqual([400, 'body.replacedById'])
    expect(badPath(await ask({ approverId: P.viewer.userId }))).toEqual([400, 'body.approverId'])
    expect(badPath(await ask({ approverId: P.stranger.userId }))).toEqual([400, 'body.approverId'])
    const steering = await inA((tx) => createProjectDoc(tx, sctx, as(P.owner), p.id, { kind: 'steering', name: 'tech', title: 'Technology' }))
    expect(reasonOf(await call(P.editor, 'specs.retirement.plan', steering.id, plan()))).toEqual([409, 'not_feature'])
    expect(reasonOf(await call(P.editor, 'specs.retirement.get', steering.id))).toEqual([409, 'not_feature'])
    expect(await activity(till)).toEqual([])
    expect((await get(till)).specs).toEqual([])
  })
})

// ---- the answer ----

describe('who answers', () => {
  test('the approver, and nobody who asked for it themselves', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    expect(reasonOf(await call(P.owner, 'specs.retirement.plan', till, plan({ approverId: P.owner.userId })))).toEqual([409, 'retirement_own'])
    good(await call(P.owner, 'specs.retirement.plan', till, plan({ approverId: P.admin.userId })), 201)
    const yes = { version: 1, decision: 'approve' }
    for (const who of ['owner', 'editor', 'commenter', 'viewer'] as const) expect([who, (await call(P[who], 'specs.retirement.decide', till, yes)).status, (await get(till, P[who])).mayDecide]).toEqual([who, 403, false])
    expect((await get(till, P.admin)).mayDecide).toBe(true)
    // an approver who asks again for something else asked for it themselves
    good(await call(P.admin, 'specs.retirement.change', till, { version: 1, retireOn: day(5), approverId: P.owner.userId }))
    expect(reasonOf(await call(P.admin, 'specs.retirement.decide', till, { ...yes, version: 2 }))).toEqual([403, 'forbidden'])
    good(await call(P.owner, 'specs.retirement.decide', till, { ...yes, version: 2 }))
    expect(reasonOf(await call(P.owner, 'specs.retirement.decide', till, { ...yes, version: 3 }))).toEqual([409, 'retirement_state'])
  })

  test('an approver who may not approve any more answers nothing, and is named anew', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    await planned(till)
    await inA((tx) => putMember(tx, sctx, as(P.owner), p.id, P.admin.userId, 'editor'))
    expect((await call(P.admin, 'specs.retirement.decide', till, { version: 1, decision: 'approve' })).status).toBe(403)
    expect(badPath(await call(P.editor, 'specs.retirement.change', till, { version: 1, retireOn: day(9) }))).toEqual([400, 'body.approverId'])
    good(await call(P.editor, 'specs.retirement.change', till, { version: 1, approverId: P.owner.userId }))
    expect(good(await call(P.owner, 'specs.retirement.decide', till, { version: 2, decision: 'approve' })).plan!.state).toBe('approved')
  })

  test('whoever is the only one who may approve answers their own plan', async () => {
    const p = await aProject([['editor', 'editor']])
    const till = await aFeature(p)
    expect((await get(till, P.owner)).approvers.map((a) => a.userId)).toEqual([P.owner.userId])
    good(await call(P.owner, 'specs.retirement.plan', till, plan({ approverId: P.owner.userId })), 201)
    expect(await notices(till)).toEqual([])
    expect((await get(till, P.owner)).mayDecide).toBe(true)
    expect(good(await call(P.owner, 'specs.retirement.decide', till, { version: 1, decision: 'approve' })).plan!.state).toBe('approved')
  })

  test('somebody who stands in for the approver, while they do', async () => {
    const p = await aProject([['admin', 'admin'], ['editor', 'editor'], ['stranger', 'admin']])
    const till = await aFeature(p)
    const from = new Date(w.clock.now - DAY)
    const to = new Date(w.clock.now + 3 * DAY)
    await w.t.admin`insert into person_deputies (id, org_id, user_id, deputy_user_id, starts_on, ends_on, time_zone, starts_at, ends_at, project_ids, set_by)
      values (${crypto.randomUUID()}, ${A}, ${P.admin.userId}, ${P.stranger.userId}, '2027-01-01', '2027-01-09', 'UTC', ${from}, ${to}, null, ${P.admin.userId})`
    try {
      await planned(till)
      const admin = (await w.t.admin`select display_name as name from users where id = ${P.admin.userId}`)[0].name as string
      expect((await notices(till)).sort()).toEqual([['admin', 'asked'], ['stranger', 'asked', admin]])
      const seen = await get(till, P.stranger)
      expect([seen.mayDecide, seen.standsInFor]).toEqual([true, admin])
      const done = good(await call(P.stranger, 'specs.retirement.decide', till, { version: 1, decision: 'approve' }))
      expect(done.plan!.decidedBy!.userId).toBe(P.stranger.userId)
      const [row] = (await w.t.admin`select decided_for as "for" from feature_retirements where document_id = ${till}`) as Array<{ for: string }>
      expect(row!.for).toBe(P.admin.userId)
      // but not for a plan that they asked for themselves
      const card = await aFeature(p, 'card', 'Card reader', ['REQ-CRD-001 The system shall take cards.'])
      good(await call(P.stranger, 'specs.retirement.plan', card, plan()), 201)
      expect((await get(card, P.stranger)).mayDecide).toBe(false)
      expect(reasonOf(await call(P.stranger, 'specs.retirement.decide', card, { version: 1, decision: 'approve' }))).toEqual([409, 'retirement_own'])
    } finally {
      await w.t.admin`delete from person_deputies where org_id = ${A}`
    }
  })
})

// ---- the day ----

describe('the day', () => {
  test('comes once: before it nothing changes, on it the feature is retired, and both are told', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    const child = await aFeature(p, 'drawer', 'Drawer', ['REQ-DRW-001 The system shall lock the drawer.'], till)
    await planned(till, { retireOn: day(2) }, true)
    // the day begins at midnight UTC
    const toMidnight = (Date.parse(`${day(2)}T00:00:00.000Z`) - w.clock.now) / DAY
    expect(await run(toMidnight - 1_000 / DAY)).toEqual({ retired: 0, failed: 0 })
    expect(names(await tree(p)).sort()).toEqual(['Drawer', 'Till'])
    expect(await run(toMidnight + 1_000 / DAY)).toEqual({ retired: 1, failed: 0 })
    expect(await run(toMidnight + 1)).toEqual({ retired: 0, failed: 0 })
    const now = await get(till)
    expect([now.plan!.state, now.plan!.retiredAt?.slice(0, 10), now.mayPlan, now.mayBringBack]).toEqual(['retired', day(2), true, true])
    expect((await notices(till)).sort()).toEqual([['admin', 'asked'], ['admin', 'retired'], ['editor', 'approved'], ['editor', 'retired']])
    expect(await activity(till)).toEqual(['planned', 'approved', 'retired'])
    const t = await tree(p)
    expect(t.items.map((f) => [f.id, f.parentId])).toEqual([[child, null]])
    expect(t.retired).toEqual([expect.objectContaining({ id: till, name: 'till', title: 'Till', replacedBy: null })])
    const [entry] = (await w.t.admin`select actor_user_id as actor, source from spec_activity where object_id = ${till} and verb = 'specs.feature_retirement.retired'`) as Array<{ actor: string | null; source: string }>
    expect(entry).toEqual({ actor: null, source: 'system' })
  })

  test('is today when it is approved on it or later', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    await planned(till, { retireOn: day(1) })
    w.clock.now += 2 * DAY
    // nobody answered: it is not retired
    expect(await run()).toEqual({ retired: 0, failed: 0 })
    const done = good(await call(P.admin, 'specs.retirement.decide', till, { version: 1, decision: 'approve' }))
    expect(done.plan!.state).toBe('retired')
    expect(await notices(till)).toEqual([['admin', 'asked'], ['editor', 'retired']])
    for (const [name, body] of [['specs.retirement.change', { retireOn: day(9) }], ['specs.retirement.withdraw', {}]] as const)
      expect([name, (await call(P.owner, name, till, { version: done.plan!.version, ...body })).status]).toEqual([name, 403])
  })

  test('one that fails keeps no other waiting; an archived project waits until it is restored', async () => {
    const [p, archived] = [await aProject(), await aProject()]
    const ids = [await aFeature(p, 'a', 'A'), await aFeature(p, 'b', 'B'), await aFeature(p, 'c', 'C')]
    const asleep = await aFeature(archived)
    for (const id of [...ids, asleep]) await planned(id, { retireOn: day(1) }, true)
    await inA((tx) => archiveProject(tx, sctx, as(P.owner), archived.id))
    await w.t.admin.unsafe(`create function tests_refuse() returns trigger language plpgsql as $$ begin if new.id = '${ids[1]}' and new.retired_at is not null then raise exception 'refused by the test'; end if; return new; end $$`)
    await w.t.admin.unsafe('create trigger tests_refuse before update on spec_documents for each row execute function tests_refuse()')
    try {
      expect(await run(2, 2)).toEqual({ retired: 2, failed: 1 })
    } finally {
      await w.t.admin.unsafe('drop trigger tests_refuse on spec_documents')
      await w.t.admin.unsafe('drop function tests_refuse()')
    }
    expect(names(await tree(p))).toEqual(['B'])
    expect(await run(2, 2)).toEqual({ retired: 1, failed: 0 })
    await inA((tx) => restoreProject(tx, sctx, as(P.owner), archived.id))
    expect(await run(2)).toEqual({ retired: 1, failed: 0 })
  })

  test('a project whose system was switched off before the day: its feature stays as it is until the project is open again', async () => {
    const p = await aProject()
    const id = await aFeature(p, 'a', 'A')
    await planned(id, { retireOn: day(1) }, true)
    const open = await switchOff(w.t.admin, A, p.id)
    expect(await run(2)).toEqual({ retired: 0, failed: 0 })
    expect(names(await tree(p))).toEqual(['A'])
    await open()
    expect(await run(2)).toEqual({ retired: 1, failed: 0 })
  })
})

// ---- what the product does today ----

describe('a retired feature', () => {
  test('can be read and is marked, is no part of the product, and its text stays as it was', async () => {
    const p = await aProject()
    const [till, card] = [await aFeature(p), await aFeature(p, 'card', 'Card reader', ['REQ-CRD-001 The system shall take cards.'])]
    const before = await rules(till)
    expect(before.map((r) => r.state)).toEqual(['live', 'live'])
    const done = await retired(till, { replacedById: card })
    expect(await documents(p)).toEqual([expect.objectContaining({ name: 'card' })])
    expect((await documents(p, '&retired=include')).map((d) => [d.name, d.retiredAt?.slice(0, 10) ?? null]).sort()).toEqual([['card', null], ['till', day()]])
    expect((await tree(p)).retired).toEqual([{ id: till, name: 'till', title: 'Till', retiredAt: expect.any(String), replacedBy: 'Card reader' }])
    const read = await w.call(P.viewer, 'GET', `${org()}/documents/${till}`)
    expect([read.status, read.body.lock]).toEqual([200, 'approved'])
    expect([await mayEdit(till), await mayEdit(till, P.owner)]).toEqual([false, false])
    expect((await w.call(P.editor, 'PATCH', `${org()}/documents/${till}`, { title: 'Till 2' })).status).toBe(403)
    const now = await rules(till)
    expect(now.map((r) => [r.ref, r.state, r.retired?.reason ?? null])).toEqual([['REQ-TIL-001', 'retired', 'nobody buys with it any more'], ['REQ-TIL-002', 'retired', 'nobody buys with it any more']])
    // nothing drafts from its rules, exports it, or makes it anew from its file
    await inA(async (tx) => {
      expect((await rulesForDrafting(tx, done.plan!.spec!.id, new Date(w.clock.now), 100, { certainty: false }))).toEqual([])
      expect((await loadSelection(tx, p.id, { specIds: [], projectDocuments: true })).projectDocs.flatMap((d) => (d.kind === 'feature' ? [d.name] : []))).toEqual(['card'])
      const targets = await importTargets(tx, p.id, [])
      expect([targets.projectDocs.flatMap((d) => (d.kind === 'feature' ? [d.name] : [])), [...targets.reservedFeatureNames]]).toEqual([['card'], ['till']])
    })
    // its name is still taken
    expect((await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/documents`, { kind: 'feature', name: 'till', title: 'Till' })).status).toBe(409)
    // a new spec cannot change it, one that did keeps it
    const refused = await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/specs`, { name: 'Faster till', type: 'feature', features: [till] })
    expect([refused.status, refused.body.error.message, refused.body.error.details]).toEqual([409, 'The feature "Till" is retired, so no spec can change it. Bring it back first.', { reason: 'feature_retired' }])
  })

  test('says so to an agent that reads it or finds it', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    await inA((tx) => indexDocument(tx, till))
    const read = async (offset?: number) => callAs(P.viewer, 'read_spec_document', { document: till, ...(offset ? { offset } : {}) })
    const search = async () => callAs(P.viewer, 'search_specs', { query: 'drawer', project: p.key, type: 'document' })
    const before = [await read(), await search()]
    expect([before[0]!.out.retirement, before[1]!.out.results.map((r: { retirement?: unknown }) => r.retirement)]).toEqual([undefined, [undefined]])

    const waits = await planned(till, { retireOn: day(3) })
    expect((await read()).out.retirement).toBeUndefined()
    const approved = good(await call(P.admin, 'specs.retirement.decide', till, { version: waits.plan!.version, decision: 'approve' }))
    const soon = await read()
    expect([soon.out.retirement, soon.text.split('\n')[0]]).toEqual([{ state: 'approved', on: day(3) }, `_(Approved to be retired on ${day(3)}. Until that day the feature holds.)_`])
    expect((await search()).text).toContain(`will be retired on ${day(3)}`)

    good(await call(P.editor, 'specs.retirement.change', till, { version: approved.plan!.version, retireOn: day() }))
    good(await call(P.admin, 'specs.retirement.decide', till, { version: approved.plan!.version + 1, decision: 'approve' }))
    const gone = await read()
    expect([gone.out.retirement, gone.text.split('\n')[0]]).toEqual([{ state: 'retired', on: day() }, `_(Retired on ${day()}: the product no longer has this feature since then. The text says what it was.)_`])
    // the document's own text is what it was, and a later page does not say it again
    expect(gone.out.markdown).toBe(before[0]!.out.markdown)
    expect((await read(5)).out.retirement).toBeUndefined()
    const found = await search()
    expect(found.out.results.map((r: { retirement?: unknown }) => r.retirement)).toEqual([{ state: 'retired', on: day() }])
    expect(found.text).toContain(`retired on ${day()}: the product no longer has it`)
  })

  test('does not count towards the limit of features, and comes back only when there is room', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    await w.t.admin`
      insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, revision, lock, position, created_at, updated_at)
      select gen_random_uuid(), org_id, project_id, kind, 'more-' || n, 'More ' || n, markdown, markdown_sha256, size_bytes, 1, 'none', position || lpad(n::text, 4, '0') || 'v', created_at, updated_at
      from spec_documents, generate_series(1, ${MAX_FEATURES_PER_PROJECT - 1}) n where id = ${till}`
    const another = () => w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/documents`, { kind: 'feature', name: 'one-more', title: 'One more' })
    expect(reasonOf(await another())).toEqual([422, 'limit_reached'])
    const done = await retired(till)
    expect((await another()).status).toBe(201)
    const back = await call(P.editor, 'specs.retirement.bringBack', till, { version: done.plan!.version, reason: 'the shops asked for it' })
    expect(reasonOf(back)).toEqual([422, 'limit_reached'])
    expect((await get(till)).plan!.state).toBe('retired')
    await w.t.admin`update spec_documents set deleted_at = now() where project_id = ${p.id} and name = 'more-1'`
    good(await call(P.editor, 'specs.retirement.bringBack', till, { version: done.plan!.version, reason: 'the shops asked for it' }))
    expect((await tree(p)).items.length).toBe(MAX_FEATURES_PER_PROJECT)
  })
})

// ---- what it still has ----

describe('what the feature still has', () => {
  test('its open specs and work items wait for a decision each, before and after the day', async () => {
    const p = await aProject()
    const [till, card] = [await aFeature(p), await aFeature(p, 'card', 'Card reader', [])]
    const faster = await aSpec(p, 'Faster till', [till], ['Measure it', 'Make it fast'])
    await aSpec(p, 'Cards', [card], ['Take cards'])
    const done = await aSpec(p, 'Old work', [till])
    await w.t.admin`update specs set finished_at = now(), finish_count = 1 where id = ${done.id}`
    await w.t.admin`update work_items set status = 'done' where id = ${faster.items[0]!}`
    // also before anybody plans
    const before = await get(till, P.viewer)
    expect(before.specs.map((s) => [s.title, s.answer, s.items.map((i) => i.title)])).toEqual([['Faster till', null, ['Make it fast']]])
    expect(before.counts.specs).toBe(1)
    expect(reasonOf(await call(P.editor, 'specs.retirement.decideWork', till, { kind: 'spec', id: faster.id, decision: 'stops' }))).toEqual([409, 'retirement_state'])

    await planned(till)
    const decide = (kind: 'spec' | 'work_item', id: string, decision: string | null, note?: string) => call(P.editor, 'specs.retirement.decideWork', till, { kind, id, decision, ...(note ? { note } : {}) })
    const said = good(await decide('spec', faster.id, 'stops', 'keeps the old till alive'))
    expect(said.specs[0]!.answer).toMatchObject({ decision: 'stops', note: 'keeps the old till alive', by: { userId: P.editor.userId } })
    const item = faster.items[1]!
    expect(good(await decide('work_item', item, 'goes_on')).specs[0]!.items[0]!.answer!.decision).toBe('goes_on')
    expect(good(await decide('work_item', item, null)).specs[0]!.items[0]!.answer).toBeNull()
    // nothing is closed by it
    const [status] = (await w.t.admin`select status from work_items where id = ${item}`) as Array<{ status: string }>
    expect(status!.status).not.toBe('canceled')
    // finished work, another feature's, and the plan's own spec are not to be decided about
    const plansOwn = (await get(till)).plan!.spec!.id
    for (const [kind, id] of [['spec', done.id], ['work_item', faster.items[0]!], ['spec', plansOwn], ['spec', crypto.randomUUID()]] as const) expect((await decide(kind, id, 'stops')).status).toBe(404)

    good(await call(P.admin, 'specs.retirement.change', till, { version: 1, retireOn: day(), approverId: P.owner.userId }))
    good(await call(P.owner, 'specs.retirement.decide', till, { version: 2, decision: 'approve' }))
    expect(good(await decide('spec', faster.id, 'goes_on')).specs[0]!.answer!.decision).toBe('goes_on')
    expect((await call(P.commenter, 'specs.retirement.decideWork', till, { kind: 'spec', id: faster.id, decision: 'stops' })).status).toBe(403)
  })

  test('two people answer for the same spec: the second is told, and may answer again', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    const spec = await aSpec(p, 'Faster till', [till], ['Measure it'])
    await planned(till)
    const say = (who: Person, decision: string | null, note: string | null, expectedUpdatedAt: string | null, of: [string, string] = ['spec', spec.id]) =>
      call(who, 'specs.retirement.decideWork', till, { kind: of[0], id: of[1], decision, note, expectedUpdatedAt })
    const first = good(await say(P.editor, 'stops', 'keeps the old till alive', null)).specs[0]!.answer!
    expect(reasonOf(await say(P.admin, 'goes_on', 'it is nearly done', null))).toEqual([409, 'version_conflict'])
    expect((await get(till)).specs[0]!.answer).toEqual(first)
    // an answer about its item is another one
    expect((await say(P.admin, 'goes_on', null, null, ['work_item', spec.items[0]!])).status).toBe(200)
    w.clock.now += 1_000
    expect(good(await say(P.admin, 'goes_on', 'it is nearly done', first.at)).specs[0]!.answer).toMatchObject({ decision: 'goes_on', note: 'it is nearly done', by: { userId: P.admin.userId } })
    expect(reasonOf(await say(P.editor, null, null, first.at))).toEqual([409, 'version_conflict'])
  })

  test('a work item is decided about while somebody deletes it: neither waits for the other', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    const item = (await aSpec(p, 'Faster till', [till], ['Measure it'])).items[0]!
    await planned(till)
    const decide = () => call(P.editor, 'specs.retirement.decideWork', till, { kind: 'work_item', id: item, decision: 'stops' })
    good(await decide())
    let sent: ReturnType<typeof decide> | undefined
    await w.t.admin.begin(async (theirs) => {
      await theirs`select 1 from work_items where id = ${item} for update`
      sent = decide()
      expect(await answeredOrWaiting(w, sent)).toBe('waiting')
      await theirs`set local lock_timeout = '2s'`
      // with what was decided about it
      await theirs`delete from work_items where id = ${item}`
    })
    expect((await sent!).status).toBe(404)
  })

  test('a work item for each part, once, below the spec of the plan', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    await planned(till)
    const make = (parts: string[]) => call(P.editor, 'specs.retirement.makeItems', till, { parts })
    const first = good(await make(['code', 'tests']))
    const titles = () => first.plan!.parts.filter((x) => x.item).map((x) => [x.part, x.item!.title])
    expect(titles()).toEqual([['code', expect.stringContaining('Till')], ['tests', expect.stringContaining('Till')]])
    const all = good(await make([...RETIREMENT_PARTS]))
    expect(all.plan!.parts.every((x) => x.item)).toBe(true)
    expect(all.plan!.parts[0]!.item!.id).toBe(first.plan!.parts[0]!.item!.id)
    const rows = (await w.t.admin`select spec_id as "specId", type from work_items where project_id = ${p.id}`) as Array<{ specId: string; type: string }>
    expect(rows.length).toBe(RETIREMENT_PARTS.length)
    expect(new Set(rows.map((r) => `${r.specId} ${r.type}`))).toEqual(new Set([`${all.plan!.spec!.id} chore`]))
    // the same again makes nothing; a deleted one can be made again
    good(await make(['code']))
    await w.t.admin`delete from work_items where id = ${all.plan!.parts[0]!.item!.id}`
    const again = good(await make(['code']))
    expect(again.plan!.parts[0]!.item!.id).not.toBe(all.plan!.parts[0]!.item!.id)
    expect(badPath(await make([]))).toEqual([400, 'body.parts'])
  })

  test('test cases that check only it are no longer missing a rule, and are proposed for Deprecated', async () => {
    const p = await aProject()
    const [till, card] = [await aFeature(p), await aFeature(p, 'card', 'Card reader', ['REQ-CRD-001 The system shall take cards.'])]
    const ids = await inA(async (tx) => {
      const out: string[] = []
      for (const title of ['Open the drawer', 'Pay both ways', 'Take a card', 'No rule at all']) out.push((await createTestCase(tx, tests, as(P.owner), p.id, { title, steps: [{ action: 'Pay', expected: 'It is paid' }] })).id)
      return out
    })
    const ruleOf = async (q: string) => (good<{ items: Array<{ id: string }> }>(await w.call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/test-cases/rules?q=${q}`))).items[0]?.id
    const [drawer, cards] = [(await ruleOf('REQ-TIL-001'))!, (await ruleOf('REQ-CRD-001'))!]
    const link = async (n: number, rule: string) => good(await w.call(P.editor, 'PUT', `${org()}/test-cases/${ids[n]}/rules/${rule}`))
    await link(0, drawer)
    await link(1, drawer)
    await link(1, cards)
    await link(2, cards)
    const without = async () => (good<{ counts: { withoutRule: number } }>(await w.call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/test-cases/rule-links`))).counts.withoutRule
    expect(await without()).toBe(1)
    expect((await get(till)).testCases!.map((x) => x.title)).toEqual(['Open the drawer'])

    const done = await retired(till)
    expect([done.testCases!.map((x) => x.title), done.counts.testCases, done.mayDeprecate]).toEqual([['Open the drawer'], 1, true])
    expect((await get(till, P.viewer)).mayDeprecate).toBe(false)
    // still the one without any rule: the cases of the retired feature are not among those to link
    expect(await without()).toBe(1)
    expect(await ruleOf('REQ-TIL-001')).toBeUndefined()
    // a person takes the proposal with the route the test cases have
    const listed = SPECS_TESTS_ROUTES['specs.testCases.list'].response.parse(good(await w.call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/test-cases`))) as TestCasePage
    expect(listed.items.length).toBe(4)
    good(await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-cases/bulk`, { ids: done.testCases!.map((x) => x.id), status: 'deprecated' }))
    const after = await get(till)
    expect([after.testCases, after.counts.testCases, after.mayDeprecate]).toEqual([[], 0, false])
    const [kept] = (await w.t.admin`select status from test_cases where id = ${ids[1]!}`) as Array<{ status: string }>
    expect(kept!.status).not.toBe('deprecated')
  })

  test('places in the code are listed until the repository does not have them any more, and are looked at after the day too', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    const connection = Bun.randomUUIDv7()
    const installation = Bun.randomUUIDv7()
    const repository = Bun.randomUUIDv7()
    const at = new Date(w.clock.now)
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installation}, ${A}, 'github', ${`${Date.now()}`}, 'octo-org', 'organization', 'all', ${{}}::jsonb, ${P.owner.userId}, ${at}, ${at})`
    await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repository}, ${A}, ${installation}, 'github', ${`${Date.now()}`}, 'octo-org/shop', 'main', true, 'https://github.test/octo-org/shop', 'https://github.test/octo-org/shop.git', ${at})`
    await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_by, created_at, updated_at) values (${connection}, ${A}, ${p.id}, ${repository}, ${P.owner.userId}, ${at}, ${at})`
    const link = (path: string, status: string, position: number) => w.t.admin`
      insert into spec_document_links (id, org_id, project_id, document_id, kind, href, target_path, line_from, line_to, link_repository, link_repository_id, status, position)
      values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, ${till}, 'code', ${path}, ${path}, 3, 9, 'octo-org/shop', ${connection}, ${status}, ${position})`
    await link('src/till.ts', 'ok', 1)
    await link('src/drawer.ts', 'unchecked', 2)
    await link('src/gone.ts', 'missing', 3)
    const done = await retired(till)
    expect(done.code).toEqual([
      { repository: 'octo-org/shop', path: 'src/till.ts', lineFrom: 3, lineTo: 9, rule: null, checked: true },
      { repository: 'octo-org/shop', path: 'src/drawer.ts', lineFrom: 3, lineTo: 9, rule: null, checked: false },
    ])
    // a push to the repository looks at the links of the retired feature again
    expect(await inA((tx) => documentsLinkingInto(tx, p.id, connection))).toContain(till)
    await w.t.admin`update spec_document_links set status = 'missing' where document_id = ${till}`
    const after = await get(till)
    expect([after.code, after.counts.code]).toEqual([[], 0])
  })
})

// ---- bringing it back ----

describe('bringing it back', () => {
  test('puts it where it was with its rules, and keeps the plan as its history', async () => {
    const p = await aProject()
    const shop = await aFeature(p, 'shop', 'Shop', ['REQ-SHO-001 The system shall sell.'])
    const till = await aFeature(p, 'till', 'Till', RULES, shop)
    const done = await retired(till)
    const back = (body: Record<string, unknown>, who = P.editor) => call(who, 'specs.retirement.bringBack', till, body)
    expect(badPath(await back({ version: done.plan!.version }))).toEqual([400, 'body.reason'])
    expect(reasonOf(await back({ version: 1, reason: 'x' }))).toEqual([409, 'retirement_changed'])
    expect((await back({ version: done.plan!.version, reason: 'x' }, P.commenter)).status).toBe(403)
    const now = good(await back({ version: done.plan!.version, reason: 'the shops asked for it' }))
    expect([now.plan, now.mayPlan]).toEqual([null, true])
    expect(now.earlier).toEqual([
      expect.objectContaining({ state: 'brought_back', reason: 'nobody buys with it any more', backReason: 'the shops asked for it', backBy: expect.objectContaining({ userId: P.editor.userId }), retiredAt: expect.any(String), decidedBy: expect.objectContaining({ userId: P.admin.userId }) }),
    ])
    const t = await tree(p)
    expect([t.items.find((f) => f.id === till)!.parentId, t.retired ?? []]).toEqual([shop, []])
    expect((await rules(till)).map((r) => r.state)).toEqual(['live', 'live'])
    expect(await mayEdit(till)).toBe(true)
    expect(await activity(till)).toEqual(['planned', 'approved', 'retired', 'brought_back'])
    expect(reasonOf(await back({ version: 1, reason: 'x' }))).toEqual([409, 'retirement_changed'])
    // and it can be retired again: with a spec of its own
    const again = await retired(till)
    expect([again.plan!.state, again.plan!.spec!.title, again.earlier.length]).toEqual(['retired', 'Retire Till 2', 1])
  })

  test('puts it at the top when its parent is gone', async () => {
    const p = await aProject()
    const shop = await aFeature(p, 'shop', 'Shop', [])
    const till = await aFeature(p, 'till', 'Till', RULES, shop)
    const done = await retired(till)
    await retired(shop)
    good(await call(P.editor, 'specs.retirement.bringBack', till, { version: done.plan!.version, reason: 'the shops asked for it' }))
    expect((await tree(p)).items.map((f) => [f.title, f.parentId])).toEqual([['Till', null]])
  })

  test('opens and closes the demands its rules answer', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    const list = crypto.randomUUID()
    const demand = crypto.randomUUID()
    await w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind) values (${list}, ${A}, ${p.id}, 'The tender', 'tender')`
    await w.t.admin`insert into demands (id, org_id, list_id, edition, position, number, number_key, body, text_key, kind, heading_path, status, source)
      values (${demand}, ${A}, ${list}, 1, 0, '1.1', '1.1', 'The till must open its drawer.', ${'a'.repeat(64)}, 'must', '{Demands}', 'listed', 'person')`
    const path = `${org()}/spec-projects/${p.id}/demand-lists/${list}/demands/${demand}`
    good(await w.call(P.editor, 'POST', `${path}/requirements`, { documentId: till, anchor: 'REQ-TIL-001' }))
    good(await w.call(P.editor, 'PATCH', path, { revision: 0, state: 'met' }))
    const state = async () => ((await w.t.admin`select state from demand_answers where demand_id = ${demand}`) as Array<{ state: string }>)[0]!.state
    expect(await state()).toBe('met')
    const done = await retired(till)
    expect(await state()).toBe('open')
    good(await call(P.editor, 'specs.retirement.bringBack', till, { version: done.plan!.version, reason: 'the shops asked for it' }))
    expect(await state()).toBe('met')
  })
})

// ---- the kill switch, roles, another organisation ----

describe('while it is turned off', () => {
  test('nothing is planned, answered or retired; what is retired can be read and brought back', async () => {
    const p = await aProject()
    const [till, card] = [await aFeature(p), await aFeature(p, 'card', 'Card reader', [])]
    const done = await retired(till)
    await planned(card, { retireOn: day(1) }, true)
    const seen = good(await call(P.editor, 'specs.retirement.get', till, undefined, off))
    expect([seen.enabled, seen.mayPlan, seen.mayBringBack, seen.plan!.state]).toEqual([false, false, true, 'retired'])
    expect(reasonOf(await call(P.editor, 'specs.retirement.plan', card, plan(), off))).toEqual([403, 'feature_disabled'])
    expect(reasonOf(await call(P.editor, 'specs.retirement.makeItems', till, { parts: ['code'] }, off))).toEqual([403, 'feature_disabled'])
    expect(await run(2, undefined, off.deps)).toEqual({ retired: 0, failed: 0 })
    good(await call(P.editor, 'specs.retirement.bringBack', till, { version: done.plan!.version, reason: 'the shops asked for it' }, off))
    expect(await run(2)).toEqual({ retired: 1, failed: 0 })
  })
})

describe('roles', () => {
  test('each route as each role, somebody without a role, another organisation and nobody', async () => {
    const p = await aProject()
    const till = await aFeature(p)
    const at = { version: 1 }
    const waiting: Array<[RouteName, unknown]> = [
      ['specs.retirement.get', undefined],
      ['specs.retirement.plan', plan()],
      ['specs.retirement.change', { ...at, told: 'by mail' }],
      ['specs.retirement.withdraw', { version: 99 }],
      ['specs.retirement.makeItems', { parts: ['code'] }],
      ['specs.retirement.decideWork', { kind: 'spec', id: crypto.randomUUID(), decision: 'stops' }],
      ['specs.retirement.bringBack', { version: 99, reason: 'x' }],
    ]
    await planned(till)
    const edits = [200, 409, 200, 409, 200, 404, 409]
    const reads = [200, 403, 403, 403, 403, 403, 403]
    const want: Record<Who | 'nobody', number[]> = { owner: edits, admin: edits, editor: edits, commenter: reads, viewer: reads, stranger: waiting.map(() => 404), outsider: waiting.map(() => 404), nobody: waiting.map(() => 401) }
    for (const [who, statuses] of Object.entries(want)) {
      const got: number[] = []
      for (const [name, body] of waiting) {
        // every caller changes the plan as it is then
        const version = ((await w.t.admin`select version from feature_retirements where document_id = ${till}`) as Array<{ version: number }>)[0]!.version
        got.push((await call(who === 'nobody' ? null : P[who as Who], name, till, name === 'specs.retirement.change' ? { ...(body as object), version, told: `by mail ${who}` } : body)).status)
      }
      expect([who, got]).toEqual([who, statuses])
    }
    // under the other organisation's own address
    expect((await call(P.outsider, 'specs.retirement.get', till, undefined, w, c.orgB.id)).status).toBe(404)
    // somebody who left the project
    await inA((tx) => removeMember(tx, sctx, as(P.owner), p.id, P.editor.userId))
    expect((await call(P.editor, 'specs.retirement.get', till)).status).toBe(404)
    await inA((tx) => putMember(tx, sctx, as(P.owner), p.id, P.editor.userId, 'editor'))
  })
})
