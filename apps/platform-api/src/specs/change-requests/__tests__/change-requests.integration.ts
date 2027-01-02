/**
 * SCP-3 on PostgreSQL through platform-api's routes and SPC-02's co-editing service: the effect of a request on a
 * made-up project with two specs, five work items, a test case and a clause of a contract; writing, sending, taking
 * back, deciding by the project's rule in steps, refusing and postponing, what never changes after the decision (asked of
 * the database itself), two people at once; reopening an approved phase of a spec in a frozen version with the setting
 * on, by hand and by accepting a suggestion, with a request, with an urgent fix and without either; a request that
 * becomes done; one decided by a person from outside and what they see; the sums of the quarters, the export, places,
 * settings, the kill switch, another organisation, what an agent reads of them (`list_change_requests`, the MCP client),
 * and what reaches logs, audit and notices. Run by
 * `bun run test:platform change-requests` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OrgTx } from '@nexgile/db'
import {
  CHANGE_REQUEST_LIMITS,
  ChangeEffectNow,
  ChangePlaceList,
  ChangeRequestDetail,
  ChangeRequestList,
  DEFAULT_APPROVAL_POLICY,
  GuestChangeRequest,
  GuestChangeRequestList,
  PhaseChangeRequests,
  SpecApprovals,
  type SpecPhase,
} from '@nexgile/platform-client'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { anUrgentFix } from '../../../../test/helpers/urgent-fixes.ts'
import { changeFlag } from '../../../flags/store.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { createTestCase } from '../../../testing/service.ts'
import { approvalsEnv, startApprovals } from '../../approvals.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { setSpecFeatures } from '../../features.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { archiveProject, createProject, createSpec, DEFAULT_SPECS_LIMITS, deleteSpec, putMember, type SpecsContext } from '../../store.ts'
import { createSuggestion, suggestionsEnv } from '../../suggestions.ts'
import { createWorkItem } from '../../work-items/service.ts'
import { exportRequests } from '../export.ts'
import { changeRequestsEnv } from '../routes.ts'
import { decideRequest } from '../service.ts'
import { tableOf } from '../../../../test/helpers/spreadsheet-tables.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let service: CollabService
let stopApprovals: () => void
let A = ''
let sctx: SpecsContext
/** Roles on the project; all of them editors of the organisation. `lena` and `sam` are Editors of the project too. */
const P = {} as Record<'owner' | 'admin' | 'editor' | 'lena' | 'sam' | 'commenter' | 'viewer' | 'outsider' | 'guest' | 'otherGuest', Person>
const ROLES = { admin: 'admin', editor: 'editor', lena: 'editor', sam: 'editor', commenter: 'commenter', viewer: 'viewer' } as const

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cr')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of Object.keys(ROLES) as Array<keyof typeof ROLES>) {
    P[who] = await w.signIn(`cr-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  P.guest = await w.signIn(uniqueEmail('customer', 'client.test'))
  P.otherGuest = await w.signIn(uniqueEmail('auditor', 'audit.test'))
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
  app = w.app({ config: { port: 0, internalPort: 0 } })
  service = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  stopApprovals = startApprovals(approvalsEnv(app.deps))
  await ensureInternalAgentClient(w.t.db)
}, 120_000)
// the world's clock does not move by itself: two minutes on, so that each test's rate limits start again
beforeEach(() => {
  w.clock.now += 121_000
})
afterAll(async () => {
  stopApprovals?.()
  await service?.close()
  // no title, reason, cost or name of a customer is ever written to a log line, the audit log, the activity or a notice
  const places = {
    logs: [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n'),
    audit: JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.%'`),
    activity: JSON.stringify(await w.t.admin`select data from spec_activity`),
    notices: JSON.stringify(await w.t.admin`select payload from notifications where type like 'specs.change_request.%'`),
  }
  for (const [where, text] of Object.entries(places)) expect([where, text.includes('Zarquon')]).toEqual([where, false])
  await w?.close()
}, 60_000)

// ---- the made-up project ----

const actorOf = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inA = <T>(fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
let keys = 0
async function aProject(): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, actorOf(P.owner), { name: `Zarquon shop ${++keys}`, key: `C${keys.toString(36).toUpperCase().padStart(3, '0')}`, description: 'SCP-3', visibility: 'private' }, { builtinSkills: false })
    for (const [who, role] of Object.entries(ROLES)) await putMember(tx, sctx, actorOf(P.owner), project.id, P[who as keyof typeof ROLES].userId, role)
    return project.id
  })
}
const requirement = (n: number, title: string, criteria: string[]) => `### Requirement ${n}: ${title}\n\n**User Story:** As a buyer, I want this.\n\n#### Acceptance Criteria\n\n${criteria.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n`
const requirements = (...parts: string[]) => `# Requirements\n\n## Introduction\n\nWords.\n\n## Requirements\n\n${parts.join('\n')}`
const PAY = 'THE SYSTEM SHALL pay back within five days.'
const TELL = 'THE SYSTEM SHALL say when the money comes.'
const TEXT = requirements(requirement(1, 'Pay back', [PAY, TELL]), requirement(2, 'Keep a log', ['THE SYSTEM SHALL keep the log for ten years.']))

interface Spec {
  id: string
  slug: string
  projectId: string
  docs: Record<string, string>
}
let specs = 0
async function aSpec(projectId: string, markdown = TEXT): Promise<Spec> {
  return inA(async (tx) => {
    const made = await createSpec(tx, sctx, actorOf(P.owner), projectId, { name: `Part ${++specs}`, type: 'feature', flow: 'requirements-first', description: '', markdown: { requirements: markdown } })
    return { id: made.spec.id, slug: made.spec.slug, projectId, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
  })
}
const item = (spec: Spec, title: string, requirementIds: string[]) => inA((tx) => createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, actorOf(P.owner), spec.projectId, { title, specId: spec.id, requirementIds } as never))
async function aClause(spec: Spec, anchor: string, kind: 'contract' | 'tender' = 'contract'): Promise<string> {
  const [listId, id] = [crypto.randomUUID(), crypto.randomUUID()]
  await w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind) values (${listId}, ${A}, ${spec.projectId}, 'Main contract', ${kind})`
  await w.t.admin`insert into demands (id, org_id, list_id, edition, position, number, number_key, body, text_key, kind, heading_path, status, source)
    values (${id}, ${A}, ${listId}, 1, 0, '7.2', '7.2', 'Refunds take five days.', encode(sha256(convert_to(${id}, 'UTF8')), 'hex'), 'must', '{Service}', 'listed', 'person')`
  await w.t.admin`insert into demand_requirements (id, org_id, project_id, demand_id, document_id, anchor, anchor_text, status, source, decided_at, created_at)
    values (${crypto.randomUUID()}, ${A}, ${spec.projectId}, ${id}, ${spec.docs.requirements!}, ${anchor}, 'x', 'accepted', 'person', now(), now())`
  return id
}

const base = (projectId: string, org = A) => `/api/v1/orgs/${org}/spec-projects/${projectId}`
const row = async <T>(q: Promise<unknown>): Promise<T> => ((await q) as T[])[0]!
let releases = 0
async function freeze(projectId: string): Promise<{ id: string; name: string }> {
  const name = `Baseline ${++releases}`
  const res = await w.call(P.admin, 'POST', `${base(projectId)}/releases`, { name, kind: 'baseline', freeze: true })
  if (res.status !== 201) throw new Error(`freeze answered ${res.status} ${res.text}`)
  return { id: res.body.release.id, name }
}
async function approve(spec: Spec, phase: SpecPhase = 'requirements', who = P.owner) {
  const { n } = await row<{ n: number }>(w.t.admin`select revision::int as n from spec_documents where id = ${spec.docs[phase]!}`)
  const res = await w.call(who, 'POST', `/api/v1/orgs/${A}/specs/${spec.id}/phases/${phase}/approve`, { revision: n })
  if (res.status !== 200 || !res.body.approved) throw new Error(`approve answered ${res.status} ${res.text}`)
}
const reopen = (spec: Spec, body: Record<string, unknown>, phase: SpecPhase = 'requirements', who: Person = P.admin) => w.call(who, 'POST', `/api/v1/orgs/${A}/specs/${spec.id}/phases/${phase}/reopen`, body)
const ofPhase = async (spec: Spec, phase: SpecPhase = 'requirements', who = P.admin) => PhaseChangeRequests.parse((await w.call(who, 'GET', `/api/v1/orgs/${A}/specs/${spec.id}/phases/${phase}/change-requests`)).body)
const lockOf = async (spec: Spec, phase: SpecPhase = 'requirements') => (await row<{ lock: string }>(w.t.admin`select lock from spec_documents where id = ${spec.docs[phase]!}`)).lock
/** Everything of a project's documents and specs that a decision could have changed. */
const documentsOf = (projectId: string) =>
  w.t.admin`select d.id, d.markdown, d.revision::text as revision, d.lock, s.workflow from spec_documents d left join specs s on s.id = d.spec_id where d.project_id = ${projectId} order by d.id` as unknown as Promise<unknown[]>
const suggest = async (spec: Spec, exact: string, text: string, who = P.commenter) =>
  (await createSuggestion(suggestionsEnv(app.deps), actorOf(who), A, spec.docs.requirements!, { kind: 'replace', anchor: { quote: { exact } }, text })).id
const requireRequests = async (projectId: string, templateId: string | null = null, required = true) => {
  const res = await w.call(P.owner, 'PUT', `${base(projectId)}/change-request-settings`, { required, templateId })
  expect([res.status, res.body]).toEqual([200, { required, templateId }])
}
async function aTemplate(steps: unknown[], more: Record<string, unknown> = {}): Promise<string> {
  const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/approval-templates`, { name: `Rule ${++releases}`, policy: { ...DEFAULT_APPROVAL_POLICY, steps, ...more } })
  if (res.status !== 201) throw new Error(`template answered ${res.status} ${res.text}`)
  return res.body.id
}

// ---- requests ----

const all = (projectId: string) => `${base(projectId)}/change-requests`
const full = (spec: Spec, over: Record<string, unknown> = {}) => ({
  title: 'Zarquon refunds in two days',
  askedBy: 'Zarquon Ltd',
  why: 'Their law changed.',
  what: 'Pay back within two days.',
  places: [{ documentId: spec.docs.requirements!, anchor: '1.1', change: 'changed' }],
  effortDays: 4.5,
  cost: { amount: 3600, currency: 'EUR' },
  dateStays: true,
  ...over,
})
async function create(projectId: string, body: unknown, who = P.editor): Promise<ChangeRequestDetail> {
  const res = await w.call(who, 'POST', all(projectId), body)
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return ChangeRequestDetail.parse(res.body)
}
const at = (r: ChangeRequestDetail['request']) => `${all(r.projectId)}/${r.number}`
const act = (who: Person | null, r: ChangeRequestDetail['request'], action: string, body?: unknown) => w.call(who, 'POST', `${at(r)}/${action}`, body)
const get = async (r: ChangeRequestDetail['request'], who = P.viewer) => ChangeRequestDetail.parse((await w.call(who, 'GET', at(r))).body)
async function ok(res: Promise<{ status: number; text: string; body: any }>): Promise<ChangeRequestDetail['request']> {
  const answer = await res
  if (answer.status !== 200) throw new Error(`answered ${answer.status} ${answer.text}`)
  return ChangeRequestDetail.parse(answer.body).request
}
const send = (r: ChangeRequestDetail['request'], more: Record<string, unknown> = {}, who = P.editor) => ok(act(who, r, 'send', { version: r.version, ...more }))
const decide = (who: Person | null, r: ChangeRequestDetail['request'], decision: string, reason = 'Zarquon agreed to it') => act(who, r, 'decisions', { decision, reason, version: r.version })
const accepted = async (spec: Spec, over: Record<string, unknown> = {}) => ok(decide(P.owner, await send((await create(spec.projectId, full(spec, over))).request), 'accepted'))
const list = async (projectId: string, query = '', who = P.viewer) => ChangeRequestList.parse((await w.call(who, 'GET', `${all(projectId)}${query}`)).body)
const refusal = (res: { status: number; body: any }) => [res.status, res.body.error?.code, res.body.error?.details?.reason ?? res.body.error?.details?.missing ?? null]
const notices = async (r: ChangeRequestDetail['request'], type: 'waiting' | 'decided' | 'done_for_you') =>
  ((await w.t.admin`select user_id as "to", payload from notifications where type = ${`specs.change_request.${type}`} and payload ->> 'requestId' = ${r.id} order by created_at, id`) as Array<{ to: string; payload: Record<string, unknown> }>).map((n) => ({ to: n.to, ...n.payload }))
const verbs = async (r: ChangeRequestDetail['request']) => ((await w.t.admin`select verb, data from spec_activity where object_id = ${r.id} order by id`) as Array<{ verb: string; data: Record<string, unknown> }>).map((a) => [a.verb.replace('specs.change_request.', ''), a.data])

describe('the effect', () => {
  test('names both specs, all five work items, the test case and the clause, with the phases to open again; nobody changed anything', async () => {
    const projectId = await aProject()
    const [refunds, checkout] = [await aSpec(projectId), await aSpec(projectId)]
    for (const [title, ids] of [['Pay', ['1.1']], ['Show the day', ['1', '1.2']], ['Batch job', ['1.1', '1.2']]] as const) await item(refunds, title, [...ids])
    for (const title of ['Ask for the reason', 'Test the refund']) await item(checkout, title, ['1.2'])
    await item(refunds, 'Keep the log', ['2.1'])
    const testCase = await inA((tx) => createTestCase(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, actorOf(P.owner), projectId, { title: 'A refund comes in time', steps: [{ action: 'Send it back', expected: 'Money' }], status: 'active', criteria: [`${refunds.slug}:1.1`] }))
    const clause = await aClause(refunds, '1.1')
    await aClause(refunds, '2.1', 'tender')
    await approve(refunds)
    const release = await freeze(projectId)
    const before = await documentsOf(projectId)
    const made = await create(projectId, full(refunds, { places: [{ documentId: refunds.docs.requirements!, anchor: '1', change: 'changed' }, { documentId: checkout.docs.requirements!, anchor: '1.2', change: 'changed' }] }))
    const now = ChangeEffectNow.parse((await w.call(P.viewer, 'GET', `${at(made.request)}/effect`)).body)
    expect(now.differs).toBe(false)
    const { effect } = now
    expect(effect.specs.map((s) => [s.slug, s.phases, s.because])).toEqual([[refunds.slug, ['requirements'], 'document'], [checkout.slug, [], 'document']])
    expect(effect.workItems.map((i) => i.title)).toEqual(['Pay', 'Show the day', 'Batch job', 'Ask for the reason', 'Test the refund'])
    expect(effect.tests.map((t) => t.id)).toEqual([testCase.id])
    expect(effect.demands.map((d) => [d.id, d.listName, d.number, d.kind])).toEqual([[clause, 'Main contract', '7.2', 'contract']])
    expect(effect.documents.map((d) => d.requirements)).toEqual([[{ change: 'changed', anchor: '1', title: 'Pay back', criteria: [], baseline: 'same' }], [{ change: 'changed', anchor: '1', title: 'Pay back', criteria: [{ id: '1.2', change: 'changed', text: 'THE SYSTEM SHALL say when the money comes.' }], baseline: 'same' }]])
    expect(effect.baseline?.name).toBe(release.name)
    expect(effect.totals).toEqual({ changed: 2, added: 0, removed: 0, specs: 2, reopened: 1, workItems: 5, tests: 1, demands: 1, clauses: 1 })
    // what it says when it is sent is kept
    const sent = await send(made.request)
    expect({ ...sent.effect, at: '' }).toEqual({ ...effect, at: '' })
    expect(sent.release).toEqual({ id: release.id, name: release.name })
    expect((await verbs(sent)).at(-1)).toEqual(['sent', { project_id: projectId, request: 'CR-1', decided_by: 'project', requirements: 2, specs: 2, work_items: 5, clauses: 1 }])
    expect(await documentsOf(projectId)).toEqual(before)
    // while it waits, the page says that something moved on; the kept effect stays
    await item(refunds, 'One more', ['1.1'])
    const later = ChangeEffectNow.parse((await w.call(P.viewer, 'GET', `${at(sent)}/effect`)).body)
    expect([later.differs, later.effect.totals.workItems, (await get(sent)).request.effect!.totals.workItems]).toEqual([true, 6, 5])
    // after the decision the kept one is all there is
    await ok(decide(P.owner, sent, 'refused'))
    expect(ChangeEffectNow.parse((await w.call(P.viewer, 'GET', `${at(sent)}/effect`)).body)).toMatchObject({ differs: false, effect: { totals: { workItems: 5 } } })
  })

  test('a clause of a list for named people is counted for everybody and named to its people alone, also in what was kept', async () => {
    const spec = await aSpec(await aProject())
    const [open, limited] = [await aClause(spec, '1.1', 'tender'), await aClause(spec, '1.1')]
    await w.t.admin`update demand_lists l set is_limited = true from demands d where d.list_id = l.id and d.id = ${limited}`
    await w.t.admin`insert into demand_list_members (org_id, list_id, user_id) select ${A}, list_id, ${P.editor.userId} from demands where id = ${limited}`
    const named = (e: { demands: ReadonlyArray<{ id: string }>; totals: { demands: number; clauses: number } }) => [e.demands.map((d) => d.id).sort(), e.totals.demands, e.totals.clauses]
    const made = await create(spec.projectId, full(spec, { places: [{ documentId: spec.docs.requirements!, anchor: '1.1', change: 'changed' }] }))
    const now = async (who: Person) => ChangeEffectNow.parse((await w.call(who, 'GET', `${at(made.request)}/effect`)).body)
    expect(named((await now(P.editor)).effect)).toEqual([[open, limited].sort(), 2, 1])
    for (const who of [P.owner, P.viewer]) expect(named((await now(who)).effect)).toEqual([[open], 2, 1])
    // the kept effect was taken by one who may open the list, and is read by others
    const sent = await send(made.request)
    expect(named(sent.effect!)).toEqual([[open, limited].sort(), 2, 1])
    for (const who of [P.owner, P.viewer]) {
      const kept = ChangeRequestDetail.parse((await w.call(who, 'GET', at(sent))).body)
      expect([named(kept.request.effect!), (await now(who)).differs]).toEqual([[[open], 2, 1], false])
    }
    // taken by one who may not, it still names the clause to those who may
    const other = await create(spec.projectId, full(spec, { places: [{ documentId: spec.docs.requirements!, anchor: '1.1', change: 'changed' }] }))
    const byOwner = await send(other.request, {}, P.owner)
    expect(named(byOwner.effect!)).toEqual([[open], 2, 1])
    expect(named(ChangeRequestDetail.parse((await w.call(P.editor, 'GET', at(byOwner))).body).request.effect!)).toEqual([[open, limited].sort(), 2, 1])
  })

  test('suggestions say it themselves: the criterion they change, a requirement they add; one that was decided meanwhile no longer counts', async () => {
    const spec = await aSpec(await aProject())
    await item(spec, 'Pay', ['1.1'])
    await item(spec, 'Say when', ['1.2'])
    const change = await suggest(spec, 'five days', 'two days')
    const { request } = await create(spec.projectId, full(spec, { places: [], suggestionIds: [change], what: null }))
    expect(request.suggestions).toEqual([{ id: change, documentId: spec.docs.requirements!, state: 'pending', before: 'five days', after: 'two days' }])
    const effect = async () => ChangeEffectNow.parse((await w.call(P.viewer, 'GET', `${at(request)}/effect`)).body).effect
    expect((await effect()).documents[0]!.requirements).toEqual([{ change: 'changed', anchor: '1', title: 'Pay back', criteria: [{ id: '1.1', change: 'changed', text: 'THE SYSTEM SHALL pay back within five days.' }], baseline: null }])
    expect((await effect()).workItems.map((i) => i.title)).toEqual(['Pay'])
    expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/suggestions/${change}/reject`, {})).status).toBe(200)
    expect((await effect()).documents).toEqual([])
    expect((await get(request)).request.suggestions[0]!.state).toBe('rejected')
    // so there is nothing left to decide about
    expect(refusal(await act(P.editor, request, 'send', { version: request.version }))).toEqual([422, 'change_request_incomplete', ['places']])
  })

  test('a feature document names the specs that change the feature; a deleted document is no part of it', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const feature = await inA(async (tx) => {
      const doc = await createProjectDoc(tx, sctx, actorOf(P.owner), projectId, { kind: 'feature', name: 'refunds', title: 'Refunds' })
      await setSpecFeatures(tx, sctx, actorOf(P.owner), spec.id, [doc.id])
      return doc.id
    })
    const gone = await aSpec(projectId)
    const { request } = await create(projectId, full(spec, { places: [{ documentId: feature, anchor: null, change: 'changed' }, { documentId: gone.docs.design!, anchor: null, change: 'changed' }] }))
    await inA((tx) => deleteSpec(tx, sctx, actorOf(P.owner), gone.id))
    const { effect } = ChangeEffectNow.parse((await w.call(P.viewer, 'GET', `${at(request)}/effect`)).body)
    expect(effect.documents.map((d) => [d.document.id, d.whole])).toEqual([[feature, true]])
    expect(effect.specs.map((s) => [s.id, s.because, s.phases])).toEqual([[spec.id, 'feature', []]])
  })
})

describe('writing one', () => {
  test('a title is enough for a draft; sending says what is missing; numbers go on per project', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const made = await create(projectId, { title: '  Less text  ' })
    expect([made.request.key, made.request.title, made.request.state, made.allowed, made.missing]).toEqual(['CR-1', 'Less text', 'draft', ['edit', 'delete', 'send'], ['askedBy', 'why', 'what', 'places', 'effort', 'date']])
    expect(refusal(await act(P.editor, made.request, 'send', { version: 1 }))).toEqual([422, 'change_request_incomplete', ['askedBy', 'why', 'what', 'places', 'effort', 'date']])
    const { title: _, ...rest } = full(spec)
    const next = await ok(w.call(P.editor, 'PATCH', at(made.request), { ...rest, version: 1 }))
    expect((await get(next)).missing).toEqual([])
    expect([next.version, next.cost, next.effortDays, next.dateStays]).toEqual([2, { amount: 3600, currency: 'EUR' }, 4.5, true])
    // a new date takes the place of "the date stays", and the other way round
    const moved = await ok(w.call(P.editor, 'PATCH', at(next), { newDate: '2027-03-31', version: 2 }))
    expect([moved.newDate, moved.dateStays]).toEqual(['2027-03-31', false])
    expect((await ok(w.call(P.editor, 'PATCH', at(next), { dateStays: true, version: 3 }))).newDate).toBeNull()
    // a new date that is over is still to be said, for a draft that waited and for a copy
    const day = (days: number) => new Date(w.clock.now + days * 86_400_000).toISOString().slice(0, 10)
    const past = await ok(w.call(P.editor, 'PATCH', at(next), { newDate: day(-2), version: 4 }))
    expect((await get(past)).missing).toEqual(['date'])
    expect(refusal(await act(P.editor, past, 'send', { version: 5 }))).toEqual([422, 'change_request_incomplete', ['date']])
    expect((await get(await ok(w.call(P.editor, 'PATCH', at(next), { newDate: day(0), version: 5 })))).missing).toEqual([])
    // the version the writer saw
    const stale = await w.call(P.lena, 'PATCH', at(next), { title: 'Mine', version: 2 })
    expect([stale.status, stale.body.error.code, stale.body.error.details]).toEqual([409, 'version_conflict', { version: 6 }])
    // a deleted number is given again only when it was the last one: nobody sent it anywhere
    expect((await create(projectId, { title: 'Second' })).request.key).toBe('CR-2')
    expect((await w.call(P.editor, 'DELETE', at(next))).status).toBe(204)
    expect((await w.call(P.editor, 'GET', at(next))).status).toBe(404)
    expect((await create(projectId, { title: 'Third' })).request.key).toBe('CR-3')
  })

  test('refuses what does not fit: a place that is not there, a document of another project, a suggestion that does not wait, a sum without a currency', async () => {
    const [projectId, other] = [await aProject(), await aProject()]
    const [spec, theirs] = [await aSpec(projectId), await aSpec(other)]
    const old = await suggest(spec, 'five days', 'six days')
    await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/suggestions/${old}/reject`, {})
    const foreign = await suggest(theirs, 'five days', 'six days')
    const doc = spec.docs.requirements!
    const cases: Array<[string, Record<string, unknown>]> = [
      ['body.places.0.anchor', { places: [{ documentId: doc, anchor: '9.9', change: 'changed' }] }],
      ['body.places.0.documentId', { places: [{ documentId: theirs.docs.requirements!, anchor: '1', change: 'changed' }] }],
      ['body.places.1.documentId', { places: [{ documentId: doc, anchor: '1', change: 'changed' }, { documentId: crypto.randomUUID(), anchor: null, change: 'removed' }] }],
      ['body.places.0.words', { places: [{ documentId: doc, anchor: null, change: 'added' }] }],
      ['body.places.0.words', { places: [{ documentId: doc, anchor: '1.1', change: 'added', words: 'x' }] }],
      ['body.suggestionIds', { suggestionIds: [old] }],
      ['body.suggestionIds', { suggestionIds: [foreign] }],
      ['body.releaseId', { releaseId: crypto.randomUUID() }],
      ['body.cost.currency', { cost: { amount: 1 } }],
      ['body.cost.amount', { cost: { amount: 1.005, currency: 'EUR' } }],
      ['body.effortDays', { effortDays: -1 }],
      ['body.newDate', { newDate: '2027-02-30', dateStays: false }],
      ['body.newDate', { newDate: '2027-03-01', dateStays: true }],
      ['body.title', { title: ' ' }],
      ['body.title', { title: 'x'.repeat(CHANGE_REQUEST_LIMITS.titleChars + 1) }],
      ['body.why', { why: 'x'.repeat(CHANGE_REQUEST_LIMITS.whyChars + 1) }],
    ]
    for (const [path, over] of cases) {
      const res = await w.call(P.editor, 'POST', all(projectId), full(spec, over))
      expect([path, res.status, res.body.error?.code, res.body.error?.details?.map((d: { path: string }) => d.path)]).toEqual([path, 400, 'validation_failed', [path]])
    }
    expect((await list(projectId)).items).toEqual([])
    // the longest words, other scripts and emoji are kept as they are; the same place twice is one
    const long = '変更🚀'.repeat(50).slice(0, 200)
    const kept = await create(projectId, full(spec, { title: long, why: 'ß'.repeat(4000), places: [{ documentId: doc, anchor: '1.1', change: 'changed' }, { documentId: doc, anchor: ' 1.1 ', change: 'changed' }] }))
    expect([kept.request.title, kept.request.why!.length, kept.request.places.length]).toEqual([long, 4000, 1])
  })

  test('the limit of a project', async () => {
    const projectId = await aProject()
    await w.t.admin`insert into change_requests (id, org_id, project_id, number, title, source, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${projectId}, n, 'Old', 'person', now(), now() from generate_series(1, ${CHANGE_REQUEST_LIMITS.perProject}) n`
    const res = await w.call(P.editor, 'POST', all(projectId), { title: 'One more' })
    expect([res.status, res.body.error.code, res.body.error.details]).toEqual([422, 'limit_reached', { limit: 'change_requests', max: CHANGE_REQUEST_LIMITS.perProject }])
    // the list goes page by page, the newest first
    const first = await list(projectId, '?limit=2')
    expect([first.items.map((r) => r.number), first.counts.draft]).toEqual([[2000, 1999], 2000])
    expect((await list(projectId, `?limit=2&cursor=${first.nextCursor}`)).items.map((r) => r.number)).toEqual([1998, 1997])
    for (const bad of ['nonsense', '0']) expect((await w.call(P.owner, 'GET', `${all(projectId)}?cursor=${bad}`)).status).toBe(400)
    expect((await list(projectId, '?state=done')).items).toEqual([])
  })
})

describe('sending and deciding', () => {
  test('Standard: one Owner or Admin accepts it; whose turn it is, who is told, and a second click', async () => {
    const spec = await aSpec(await aProject())
    const made = await create(spec.projectId, full(spec))
    // the form says who would decide: the Admins and Owners of the project, those of the organisation among them
    expect(made.deciders!.steps).toEqual([{ name: null, required: 1, people: expect.any(Array), more: 0 }])
    expect(made.deciders!.steps[0]!.people).toHaveLength(3)
    const sent = await send(made.request)
    expect([sent.state, sent.steps, sent.verdicts, sent.sentBy!.id]).toEqual(['in_review', [{ id: 'default', name: null, state: 'open', count: 0, required: 1 }], [], P.editor.userId])
    expect([(await get(sent, P.admin)).allowed, (await get(sent, P.editor)).allowed, (await get(sent, P.viewer)).allowed]).toEqual([['take_back', 'decide'], ['take_back'], []])
    expect([(await list(spec.projectId, '', P.admin)).items[0]!.myTurn, (await list(spec.projectId, '', P.editor)).items[0]!.myTurn]).toEqual([true, false])
    expect((await notices(sent, 'waiting')).map((n) => n.to).sort()).toEqual([P.owner.userId, P.admin.userId, c.members.A.admin.userId].sort())
    // it cannot be changed or deleted while people decide
    expect(refusal(await w.call(P.editor, 'PATCH', at(sent), { title: 'Other', version: sent.version }))).toEqual([409, 'conflict', 'not_draft'])
    expect(refusal(await w.call(P.editor, 'DELETE', at(sent)))).toEqual([409, 'conflict', 'not_draft'])
    expect(refusal(await act(P.editor, sent, 'send', { version: sent.version }))).toEqual([409, 'conflict', 'not_draft'])
    // no reason, a wrong decision, an Editor, an agent, a token without the scope
    expect((await decide(P.owner, sent, 'accepted', ' ')).status).toBe(400)
    expect((await decide(P.owner, sent, 'maybe')).status).toBe(400)
    expect(refusal(await decide(P.editor, sent, 'accepted'))[1]).toBe('forbidden')
    for (const source of ['agent', 'automation', 'api', 'mcp'] as const) {
      const attempt = inA((tx) => decideRequest(tx, changeRequestsEnv(app.deps), { userId: P.owner.userId, source, ...(source === 'api' || source === 'mcp' ? { scopes: ['specs:write'] } : {}) }, spec.projectId, sent.number, { decision: 'accepted', reason: 'x', version: sent.version }))
      await expect(attempt).rejects.toMatchObject({ code: 'forbidden' })
    }
    // two clicks at once: one decision
    const both = await Promise.all([decide(P.owner, sent, 'accepted'), decide(P.admin, sent, 'refused')])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(refusal(both.find((r) => r.status === 409)!)).toEqual([409, 'conflict', 'already_decided'])
    const [{ n }] = (await w.t.admin`select count(*)::int as n from change_request_decisions where request_id = ${sent.id}`) as [{ n: number }]
    expect(n).toBe(1)
    const decided = (await get(sent)).request
    expect((await notices(sent, 'decided')).map((x) => [x.to, (x as { decision?: string }).decision])).toEqual([[P.editor.userId, decided.decision!]])
  })

  test('refusing changes nothing in any document, and nothing of the request can change after it, not even in the database', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    await approve(spec)
    const change = await suggest(spec, 'five days', 'two days')
    const before = await documentsOf(projectId)
    const sent = await send((await create(projectId, full(spec, { suggestionIds: [change] }))).request)
    const refused = await ok(decide(P.owner, sent, 'refused', 'Zarquon: too late'))
    expect([refused.state, refused.decision, refused.verdicts.map((v) => [v.decision, v.reason, v.by.id])]).toEqual(['decided', 'refused', [['refused', 'Zarquon: too late', P.owner.userId]]])
    expect(await documentsOf(projectId)).toEqual(before)
    expect((await row<{ status: string }>(w.t.admin`select status from spec_suggestions where id = ${change}`)).status).toBe('pending')
    // every way of the API
    for (const res of [
      await w.call(P.owner, 'PATCH', at(refused), { title: 'Other', version: refused.version }),
      await w.call(P.owner, 'DELETE', at(refused)),
      await act(P.owner, refused, 'send', { version: refused.version }),
      await act(P.owner, refused, 'take-back', { version: refused.version }),
      await decide(P.owner, refused, 'accepted'),
    ]) expect(refusal(res)).toEqual([409, 'conflict', 'already_decided'])
    expect(refusal(await act(P.owner, refused, 'done'))).toEqual([409, 'conflict', 'not_accepted'])
    // and past it: the words, the effect, the decision, what a person said
    const sql = w.t.admin
    const attempts: Array<[string, () => Promise<unknown>]> = [
      ['title', async () => sql`update change_requests set title = 'Other' where id = ${sent.id}`],
      ['effect', async () => sql`update change_requests set effect = '{}'::jsonb where id = ${sent.id}`],
      ['decision', async () => sql`update change_requests set decision = 'accepted' where id = ${sent.id}`],
      ['state', async () => sql`update change_requests set state = 'in_review', decision = null, decided_at = null where id = ${sent.id}`],
      ['sender', async () => sql`update change_requests set sent_by = ${P.viewer.userId} where id = ${sent.id}`],
      ['row', async () => sql`delete from change_requests where id = ${sent.id}`],
      ['reason', async () => sql`update change_request_decisions set reason = 'Other' where request_id = ${sent.id}`],
      ['verdict', async () => sql`delete from change_request_decisions where request_id = ${sent.id}`],
      ['another verdict', async () => sql`insert into change_request_decisions (id, org_id, project_id, request_id, step_id, decision, reason, source, created_at) values (${crypto.randomUUID()}, ${A}, ${projectId}, ${sent.id}, 'default', 'accepted', 'x', 'person', now())`],
    ]
    for (const [what, attempt] of attempts) {
      const failed = await attempt().then(() => null, (e: { message: string }) => e.message)
      expect([what, failed]).toEqual([what, expect.stringContaining('change request')])
    }
    expect((await get(refused)).request).toEqual({ ...refused, verdicts: refused.verdicts })
    // the kept effect cannot be asked anew
    expect(ChangeEffectNow.parse((await w.call(P.viewer, 'GET', `${at(refused)}/effect`)).body).effect).toEqual(refused.effect!)
  })

  test('taken back, it is a draft again without its decisions; sent again, its effect is the one of now', async () => {
    const spec = await aSpec(await aProject())
    const template = await aTemplate([{ id: 'legal', name: 'Legal', order: 1, required: 1, approverRoles: [], approvers: [P.lena.userId] }, { id: 'money', name: 'Money', order: 2, required: 1, approverRoles: [], approvers: [P.sam.userId] }])
    await requireRequests(spec.projectId, template)
    const sent = await send((await create(spec.projectId, full(spec))).request)
    await ok(decide(P.lena, sent, 'accepted'))
    const back = await ok(act(P.editor, sent, 'take-back', { version: sent.version }))
    expect([back.state, back.effect, back.steps, back.verdicts, back.sentAt]).toEqual(['draft', null, [], [], null])
    // a decision that was on its way
    expect(refusal(await decide(P.sam, sent, 'accepted'))).toEqual([409, 'conflict', 'not_sent'])
    await item(spec, 'Pay', ['1.1'])
    const again = await send(back)
    expect([again.effect!.totals.workItems, again.steps.map((s) => s.state)]).toEqual([1, ['open', 'waiting']])
  })

  test('the project’s template decides, one step after the other; one refusal ends it; the rule is the one it was sent with', async () => {
    const spec = await aSpec(await aProject())
    const step = (id: string, name: string, order: number, ...people: Person[]) => ({ id, name, order, required: people.length, approverRoles: [], approvers: people.map((p) => p.userId) })
    const template = await aTemplate([step('legal', 'Legal', 1, P.lena), step('money', 'Money', 2, P.sam, P.admin)])
    await requireRequests(spec.projectId, template)
    expect((await list(spec.projectId)).settings).toEqual({ required: true, templateId: template, templateName: expect.stringContaining('Rule') })
    const sent = await send((await create(spec.projectId, full(spec))).request)
    expect((await notices(sent, 'waiting')).map((n) => n.to)).toEqual([P.lena.userId])
    const early = await decide(P.sam, sent, 'accepted')
    expect([early.status, early.body.error.code, early.body.error.details]).toEqual([409, 'step_not_open', { waitingFor: ['Legal'] }])
    const one = await ok(decide(P.lena, sent, 'accepted'))
    expect([one.state, one.steps.map((s) => `${s.name} ${s.state} ${s.count}/${s.required}`)]).toEqual(['in_review', ['Legal done 1/1', 'Money open 0/2']])
    expect(refusal(await decide(P.lena, sent, 'accepted'))).toEqual([409, 'conflict', 'already_given'])
    expect(new Set((await notices(sent, 'waiting')).map((n) => n.to))).toEqual(new Set([P.lena.userId, P.sam.userId, P.admin.userId]))
    // the template goes: the request keeps its rule, the project's next one goes by Standard
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/approval-templates/${template}`)).status).toBe(204)
    expect((await list(spec.projectId)).settings).toEqual({ required: true, templateId: null, templateName: null })
    expect((await ok(decide(P.sam, sent, 'accepted'))).state).toBe('in_review')
    const other = await send((await create(spec.projectId, full(spec))).request)
    expect(other.steps.map((s) => s.id)).toEqual(['default'])
    const done = await ok(decide(P.admin, sent, 'accepted'))
    expect([done.state, done.decision, done.verdicts.map((v) => v.stepName)]).toEqual(['decided', 'accepted', ['Legal', 'Money', 'Money']])
    // the Owner of the project is in no step of it
    const postponed = await ok(decide(P.owner, other, 'postponed', 'After the launch'))
    expect([postponed.state, postponed.decision]).toEqual(['decided', 'postponed'])
    expect((await verbs(sent)).map(([v]) => v)).toEqual(['created', 'sent', 'approval_given', 'approval_given', 'decided'])
  })

  test('a rule that nobody could fulfil is refused before it is sent', async () => {
    const spec = await aSpec(await aProject())
    const template = await aTemplate([{ id: 'legal', name: 'Legal', order: 1, required: 2, approverRoles: [], approvers: [P.lena.userId, c.members.A.viewer.userId] }])
    await requireRequests(spec.projectId, template)
    const { request } = await create(spec.projectId, full(spec))
    const res = await act(P.editor, request, 'send', { version: request.version })
    expect([res.status, res.body.error.code, res.body.error.details]).toEqual([422, 'not_enough_approvers', { approvers: 1, required: 2, step: 'Legal', stepId: 'legal' }])
    expect((await get(request)).request.state).toBe('draft')
  })

  test('a copy of a decided one is a new draft with what still holds', async () => {
    const spec = await aSpec(await aProject())
    const [waits, gone] = [await suggest(spec, 'five days', 'two days'), await suggest(spec, 'ten years', 'nine years')]
    const sent = await send((await create(spec.projectId, full(spec, { suggestionIds: [waits, gone] }))).request)
    expect(refusal(await act(P.editor, sent, 'copies'))).toEqual([409, 'conflict', 'not_decided'])
    await ok(decide(P.owner, sent, 'postponed'))
    await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/suggestions/${gone}/reject`, {})
    const copied = await act(P.lena, sent, 'copies')
    expect(copied.status).toBe(201)
    const { request } = ChangeRequestDetail.parse(copied.body)
    expect([request.key, request.state, request.title, request.copiedFrom, request.suggestions.map((s) => s.id), request.release, request.createdBy.id]).toEqual(['CR-2', 'draft', sent.title, { number: 1, key: 'CR-1' }, [waits], null, P.lena.userId])
    expect([request.effortDays, request.cost, request.dateStays, request.places]).toEqual([sent.effortDays, sent.cost, true, sent.places])
  })
})

describe('reopening after a frozen version', () => {
  test('without the setting a reason is enough; with it a request is needed, and the sentence leads to the form', async () => {
    const spec = await aSpec(await aProject())
    await approve(spec)
    const release = await freeze(spec.projectId)
    expect(await ofPhase(spec)).toEqual({ required: false, release: null, requests: [], waiting: [], urgentFixes: [], mayCreate: true })
    expect((await reopen(spec, { reason: 'We forgot something' })).status).toBe(200)
    await approve(spec)
    await requireRequests(spec.projectId)
    expect(await ofPhase(spec)).toMatchObject({ required: true, release: release.name, requests: [], mayCreate: true })
    const refused = await reopen(spec, { reason: 'We forgot something' })
    expect([refused.status, refused.body.error]).toEqual([409, expect.objectContaining({ code: 'change_request_required', message: `The spec is in the frozen version ${release.name}: reopening an approved phase needs an accepted change request. Write one, and reopen the phase with it once it is accepted.`, details: { reason: 'none', release: release.name } })])
    expect(await lockOf(spec)).toBe('approved')
    // a spec that came after the frozen version is not agreed yet
    const newer = await aSpec(spec.projectId)
    await approve(newer)
    expect((await reopen(newer, { reason: 'New anyway' })).status).toBe(200)
    // neither a draft, nor one that waits, nor a refused one, nor one of another spec, nor a number nobody gave
    const draft = (await create(spec.projectId, full(spec))).request
    const waits = await send((await create(spec.projectId, full(spec))).request)
    const no = await ok(decide(P.owner, await send((await create(spec.projectId, full(spec))).request), 'refused'))
    const other = await accepted(newer)
    // the dialog names the one that waits, for the phases it touches: nobody writes a second one
    const waiting = [{ number: waits.number, key: waits.key, title: waits.title }]
    expect(await ofPhase(spec)).toMatchObject({ requests: [], waiting })
    expect((await ofPhase(newer)).waiting).toEqual([])
    for (const number of [draft.number, waits.number, no.number, other.number, 999]) {
      const res = await reopen(spec, { changeRequest: number })
      expect([number, ...refusal(res)]).toEqual([number, 409, 'change_request_required', 'not_this_phase'])
    }
    expect(await lockOf(spec)).toBe('approved')
  })

  test('with the accepted request the phase opens and says so; approved again, the request is done', async () => {
    const spec = await aSpec(await aProject())
    await approve(spec)
    await approve(spec, 'design')
    await freeze(spec.projectId)
    await requireRequests(spec.projectId)
    const yes = await accepted(spec)
    expect(yes.effect!.specs[0]!.phases).toEqual(['requirements', 'design'])
    expect((await ofPhase(spec)).requests).toEqual([{ number: yes.number, key: yes.key, title: yes.title }])
    expect((await ofPhase(spec, 'design')).requests).toHaveLength(1)
    // the request opens it; no right comes with it
    expect(refusal(await reopen(spec, { changeRequest: yes.number }, 'requirements', P.editor))[0]).toBe(403)
    expect((await reopen(spec, { changeRequest: yes.number })).status).toBe(200)
    expect([await lockOf(spec), await lockOf(spec, 'design')]).toEqual(['none', 'none'])
    const history = SpecApprovals.parse((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/specs/${spec.id}/approvals`)).body).history.reopens
    expect(history).toMatchObject([{ phase: 'requirements', cause: 'person', changeRequest: { number: yes.number, key: yes.key, title: yes.title } }])
    expect(await row<Record<string, unknown>>(w.t.admin`select data -> 'changeRequest' as key from spec_activity where spec_id = ${spec.id} and verb = 'specs.phase.reopened'`)).toEqual({ key: yes.key })
    expect((await get(yes)).request.reopens).toMatchObject([{ specId: spec.id, phase: 'requirements', approvedAgain: false }])
    await approve(spec)
    // the Design is still open
    expect((await get(yes)).request.state).toBe('decided')
    await approve(spec, 'design')
    const done = (await get(yes)).request
    expect([done.state, done.decision, done.doneBy, done.reopens[0]!.approvedAgain]).toEqual(['done', 'accepted', { id: null, name: null }, true])
    expect((await verbs(yes)).at(-1)).toEqual(['done', { project_id: spec.projectId, request: yes.key, how: 'approved' }])
    // one request, one round: the next reopen needs its own
    expect(refusal(await reopen(spec, { changeRequest: yes.number }))).toEqual([409, 'change_request_required', 'not_this_phase'])
  })

  test('a request for the design does not open the requirements; two specs are done together', async () => {
    const projectId = await aProject()
    const [one, two] = [await aSpec(projectId), await aSpec(projectId)]
    for (const s of [one, two]) {
      await approve(s)
      await approve(s, 'design')
    }
    await freeze(projectId)
    await requireRequests(projectId)
    const yes = await accepted(one, { places: [{ documentId: one.docs.design!, anchor: null, change: 'changed' }, { documentId: two.docs.design!, anchor: null, change: 'changed' }] })
    expect(refusal(await reopen(one, { changeRequest: yes.number }))).toEqual([409, 'change_request_required', 'not_this_phase'])
    expect((await reopen(one, { changeRequest: yes.number, reason: 'As agreed' }, 'design')).status).toBe(200)
    await approve(one, 'design')
    expect((await get(yes)).request.state).toBe('decided')
    expect((await reopen(two, { changeRequest: yes.number }, 'design')).status).toBe(200)
    await approve(two, 'design')
    expect((await get(yes)).request.state).toBe('done')
  })

  test('accepting a suggestion on an approved document needs the request that names it; rejecting one opens nothing', async () => {
    const spec = await aSpec(await aProject())
    await approve(spec)
    const [change, silly] = [await suggest(spec, 'five days', 'two days'), await suggest(spec, 'ten years', 'nine years')]
    const { name } = await freeze(spec.projectId)
    await requireRequests(spec.projectId)
    const accept = (id: string) => w.call(P.admin, 'POST', `/api/v1/orgs/${A}/suggestions/${id}/accept`, {})
    /** Every pending one of the document at once. */
    const decideAll = (decision: string) => w.call(P.admin, 'POST', `/api/v1/orgs/${A}/documents/${spec.docs.requirements}/suggestions/decide`, { decision })
    expect((await decideAll('accept')).body.error.code).toBe('change_request_required')
    expect((await accept(change)).body.error).toMatchObject({ code: 'change_request_required', details: { reason: 'none', release: name } })
    expect((await w.call(P.admin, 'POST', `/api/v1/orgs/${A}/suggestions/${silly}/reject`, {})).status).toBe(200)
    expect([await lockOf(spec), (await row<{ status: string }>(w.t.admin`select status from spec_suggestions where id = ${silly}`)).status]).toEqual(['approved', 'rejected'])
    const yes = await accepted(spec, { suggestionIds: [change], places: [] })
    const second = await suggest(spec, 'when the money comes', 'on which day the money comes')
    expect((await accept(second)).body.error.code).toBe('change_request_required')
    // both at once: the request names one of them only
    expect((await decideAll('accept')).body.error.code).toBe('change_request_required')
    expect((await w.call(P.admin, 'POST', `/api/v1/orgs/${A}/suggestions/${second}/reject`, {})).status).toBe(200)
    expect(await lockOf(spec)).toBe('approved')
    expect((await decideAll('accept')).status).toBe(200)
    expect(await lockOf(spec)).toBe('none')
    const { history } = SpecApprovals.parse((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/specs/${spec.id}/approvals`)).body)
    expect(history.reopens).toMatchObject([{ cause: 'suggestion', changeRequest: { key: yes.key } }])
    expect((await row<{ markdown: string }>(w.t.admin`select status as markdown from spec_suggestions where id = ${change}`)).markdown).toBe('accepted')
  })

  test('an urgent fix is never stopped: it opens the phase, is named there and stands beside the requests', async () => {
    const spec = await aSpec(await aProject())
    await approve(spec)
    await freeze(spec.projectId)
    await requireRequests(spec.projectId)
    const fix = (text: string, state: 'open' | 'done' = 'open') => inA((tx) => anUrgentFix(tx, { projectId: spec.projectId, ownerId: P.editor.userId, text, now: w.clock.now, merged: true, state }))
    const [open, closed] = [await fix('Payments work again'), await fix('An old one', 'done')]
    expect((await ofPhase(spec)).urgentFixes).toEqual([{ id: open, text: 'Payments work again' }])
    expect(refusal(await reopen(spec, { urgentFixId: closed }))).toEqual([409, 'change_request_required', 'not_open'])
    expect((await reopen(spec, { urgentFixId: open })).status).toBe(200)
    expect(SpecApprovals.parse((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/specs/${spec.id}/approvals`)).body).history.reopens).toMatchObject([{ urgentFix: { id: open, text: 'Payments work again' } }])
    const page = await list(spec.projectId)
    expect(page.urgentFixes.map((f) => [f.text, f.state])).toEqual([['An old one', 'done'], ['Payments work again', 'open']])
    expect(page.quarters).toMatchObject([{ requests: 0, urgentFixes: 2 }])
    // a body names one of the two, or gives a reason
    for (const body of [{}, { changeRequest: 1, urgentFixId: open }]) expect((await reopen(spec, body)).status).toBe(400)
  })

  test('an Admin or an Owner says that one is done that reopened nothing', async () => {
    const spec = await aSpec(await aProject())
    const yes = await accepted(spec)
    expect([(await get(yes, P.admin)).allowed, (await get(yes, P.editor)).allowed]).toEqual([['finish', 'copy'], ['copy']])
    expect(refusal(await act(P.editor, yes, 'done'))[0]).toBe(403)
    const done = await ok(act(P.admin, yes, 'done'))
    expect([done.state, done.doneBy!.id]).toEqual(['done', P.admin.userId])
    expect(refusal(await act(P.admin, yes, 'done'))).toEqual([409, 'conflict', 'not_accepted'])
  })
})

describe('somebody stands in for one who decides', () => {
  const DAY = 86_400_000
  const step = (id: string, name: string, order: number, required: number, ...people: Person[]) => ({ id, name, order, required, approverRoles: [], approvers: people.map((p) => p.userId) })
  /** `deputy` stands in for `person` from `from` until `to` (days from now), in all projects or in one. */
  const standsIn = (deputy: Person, person: Person, { from = -1, to = 2, projectId = null }: { from?: number; to?: number; projectId?: string | null } = {}) => {
    const at = (days: number) => new Date(w.clock.now + days * DAY)
    return w.t.admin`insert into person_deputies (id, org_id, user_id, deputy_user_id, starts_on, ends_on, time_zone, starts_at, ends_at, project_ids, set_by)
      values (${crypto.randomUUID()}, ${A}, ${person.userId}, ${deputy.userId}, '2027-01-01', '2027-01-09', 'UTC', ${at(from)}, ${at(to)}, ${projectId ? `{${projectId}}` : null}::uuid[], ${person.userId})`
  }
  const sentWith = async (steps: unknown[]) => {
    const spec = await aSpec(await aProject())
    await requireRequests(spec.projectId, await aTemplate(steps))
    return send((await create(spec.projectId, full(spec))).request)
  }
  const nameOf = async (who: Person) => (await row<{ name: string }>(w.t.admin`select display_name as name from users where id = ${who.userId}`)).name
  const told = async (r: ChangeRequestDetail['request']) => new Set((await notices(r, 'waiting')).map((n) => [n.to, (n as { standsInFor?: string | null }).standsInFor ?? null].join(' ')))
  const setDeputies = async (on: boolean) => {
    await changeFlag(w.t.db, 'specs.deputies', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-3 test' })
    await w.deps.flags.refresh()
    await app.deps.flags.refresh()
  }
  beforeEach(async () => {
    await w.t.admin`delete from person_deputies where org_id = ${A}`
  })

  test('both are told, one of them decides, both names stay, and one vote is one vote', async () => {
    await standsIn(P.sam, P.lena)
    // whoever stands in for the deputy stands in for nobody else
    await standsIn(P.editor, P.sam)
    const sent = await sentWith([step('legal', 'Legal', 1, 1, P.lena), step('money', 'Money', 2, 1, P.admin)])
    expect(await told(sent)).toEqual(new Set([`${P.lena.userId} `, `${P.sam.userId} ${await nameOf(P.lena)}`]))
    expect((await list(sent.projectId, '', P.sam)).items[0]!.myTurn).toBe(true)
    expect((await list(sent.projectId, '', P.editor)).items[0]!.myTurn).toBe(false)
    expect((await get(sent, P.lena)).standsInFor).toBeUndefined()
    const seen = await get(sent, P.sam)
    expect([seen.allowed.includes('decide'), seen.request.myTurn, seen.standsInFor]).toEqual([true, true, { userId: P.lena.userId, displayName: await nameOf(P.lena), until: '2027-01-09' }])
    expect(refusal(await decide(P.editor, sent, 'accepted'))[1]).toBe('forbidden')
    const one = await ok(decide(P.sam, sent, 'accepted'))
    expect(one.verdicts).toMatchObject([{ stepName: 'Legal', by: { id: P.sam.userId, name: await nameOf(P.sam) }, standingInFor: { userId: P.lena.userId, displayName: await nameOf(P.lena) } }])
    expect(one.steps.map((s) => s.state)).toEqual(['done', 'open'])
    for (const who of [P.sam, P.lena]) expect([who === P.sam, ...refusal(await decide(who, sent, 'refused'))]).toEqual([who === P.sam, 409, 'conflict', 'already_given'])
    expect((await decide(P.lena, sent, 'refused')).body.error.message).toBe('Your deputy has given their decision on this request for you.')
    // Lena is away: she is told what was decided in her name, although it is not decided yet
    expect(await notices(sent, 'done_for_you')).toMatchObject([{ to: P.lena.userId, actorName: await nameOf(P.sam), decision: 'accepted' }])
    const done = await ok(decide(P.admin, sent, 'accepted'))
    expect([done.state, 'standingInFor' in done.verdicts[1]!]).toEqual(['decided', false])
    expect(await notices(sent, 'done_for_you')).toHaveLength(1)
    expect((await verbs(sent)).slice(-2)).toEqual([
      ['approval_given', { project_id: sent.projectId, request: sent.key, decision: 'accepted', outside: false, forUserId: P.lena.userId }],
      ['decided', { project_id: sent.projectId, request: sent.key, decision: 'accepted', outside: false }],
    ])
    expect((await w.call(P.viewer, 'GET', `${base(sent.projectId)}/change-requests.csv`)).text).toContain(`${await nameOf(P.sam)} for ${await nameOf(P.lena)}; ${await nameOf(P.admin)}`)
    // the decision for somebody is kept as every other one
    await expect(w.t.admin`update change_request_decisions set for_user_id = ${P.editor.userId} where request_id = ${sent.id} and as_deputy`.execute()).rejects.toThrow('does not change')
    await expect(w.t.admin`update change_request_decisions set as_deputy = false, for_user_id = null where request_id = ${sent.id} and as_deputy`.execute()).rejects.toThrow('does not change')
  })

  test('the person decided first: their deputy has nothing left to give; a refusal by a deputy ends it', async () => {
    await standsIn(P.sam, P.lena)
    const steps = [step('legal', 'Legal', 1, 2, P.lena, P.admin)]
    const first = await sentWith(steps)
    await ok(decide(P.lena, first, 'accepted'))
    const late = await decide(P.sam, first, 'accepted')
    expect([...refusal(late), late.body.error.message]).toEqual([409, 'conflict', 'already_given', 'The person you stand in for has given their decision on this request.'])
    // the other way round their turn is taken too, although the step has a place left
    const second = await sentWith(steps)
    await ok(decide(P.sam, second, 'accepted'))
    expect([refusal(await decide(P.lena, second, 'accepted'))[2], (await get(second, P.lena)).allowed.includes('decide')]).toEqual(['already_given', false])
    expect((await ok(decide(P.admin, second, 'accepted'))).state).toBe('decided')
    const third = await sentWith(steps)
    const refused = await ok(decide(P.sam, third, 'refused', 'Not now'))
    expect(await notices(third, 'done_for_you')).toMatchObject([{ to: P.lena.userId, decision: 'refused' }])
    expect(await notices(first, 'done_for_you')).toEqual([])
    expect([refused.state, refused.decision, refused.verdicts[0]!.standingInFor!.userId]).toEqual(['decided', 'refused', P.lena.userId])
  })

  test('the own right comes first, and nobody fills two places of a step', async () => {
    await standsIn(P.sam, P.lena)
    const sent = await sentWith([step('legal', 'Legal', 1, 2, P.lena, P.sam)])
    // asked themselves, so not for somebody else too
    expect(await told(sent)).toEqual(new Set([`${P.lena.userId} `, `${P.sam.userId} `]))
    expect((await get(sent, P.sam)).standsInFor).toBeUndefined()
    const one = await ok(decide(P.sam, sent, 'accepted'))
    expect('standingInFor' in one.verdicts[0]!).toBe(false)
    expect(refusal(await decide(P.sam, sent, 'accepted'))).toEqual([409, 'conflict', 'already_given'])
    expect((await ok(decide(P.lena, sent, 'accepted'))).state).toBe('decided')
  })

  test('of two open steps the deputy counts where the others can still fill the rest', async () => {
    await standsIn(P.sam, P.lena)
    const sent = await sentWith([step('any', 'Any', 1, 1, P.lena, P.admin), step('law', 'Law', 1, 1, P.lena)])
    expect((await ok(decide(P.sam, sent, 'accepted'))).verdicts.map((v) => v.stepName)).toEqual(['Law'])
    expect((await ok(decide(P.admin, sent, 'accepted'))).state).toBe('decided')
  })

  test('only while it holds, in the projects it is for, with the role the step takes, and while it is switched on', async () => {
    const steps = [step('legal', 'Legal', 1, 1, P.lena)]
    const no = async (r: ChangeRequestDetail['request'], who: Person) => {
      expect([refusal(await decide(who, r, 'accepted'))[1], (await get(r, who)).allowed.includes('decide'), await told(r)]).toEqual(['forbidden', false, new Set([`${P.lena.userId} `])])
    }
    await standsIn(P.sam, P.lena, { from: 1, to: 3 })
    await standsIn(P.sam, P.lena, { from: -3, to: 0 })
    await standsIn(P.sam, P.lena, { projectId: await aProject() })
    await standsIn(P.viewer, P.lena)
    await standsIn(P.commenter, P.lena)
    const sent = await sentWith(steps)
    for (const who of [P.sam, P.viewer, P.commenter]) await no(sent, who)
    await standsIn(P.sam, P.lena, { projectId: sent.projectId })
    await setDeputies(false)
    try {
      await no(sent, P.sam)
      expect((await list(sent.projectId, '', P.sam)).items[0]!.myTurn).toBe(false)
    } finally {
      await setDeputies(true)
    }
    expect((await ok(decide(P.sam, sent, 'accepted'))).decision).toBe('accepted')
  })

  test('who decides requests alone can have a deputy with the role that takes', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const day = (days: number) => new Date(w.clock.now + days * DAY).toISOString().slice(0, 10)
    const set = (user: Person, deputy: Person) =>
      w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-deputies`, { userId: user.userId, deputyUserId: deputy.userId, from: day(0), until: day(3), timeZone: 'UTC', projectIds: [projectId] })
    // an Admin approves by their role, so only an Admin stands in for them, until a rule names them
    expect([(await set(P.admin, P.sam)).body.error?.code, (await set(P.admin, P.sam)).body.error?.details.missing[0].needs]).toEqual(['deputy_role_missing', 'admin'])
    await requireRequests(projectId, await aTemplate([step('sponsor', 'Sponsor', 1, 1, P.admin)]))
    const { request } = await create(projectId, full(spec))
    expect((await set(P.admin, P.sam)).status).toBe(201)
    await ok(decide(P.sam, await send(request), 'accepted'))
    // the project goes back to Standard while a request still waits with the named rule
    const waits = await send((await create(projectId, full(spec))).request)
    await requireRequests(projectId, null)
    await w.t.admin`delete from person_deputies where org_id = ${A}`
    expect((await set(P.admin, P.sam)).status).toBe(201)
    await ok(decide(P.sam, waits, 'postponed'))
    await w.t.admin`delete from person_deputies where org_id = ${A}`
    expect((await set(P.admin, P.sam)).body.error?.code).toBe('deputy_role_missing')
  })

  test('an Admin of the project is needed for an Admin; two at once, once', async () => {
    await standsIn(P.admin, P.owner)
    await standsIn(P.lena, P.owner)
    const spec = await aSpec(await aProject())
    const sent = await send((await create(spec.projectId, full(spec))).request)
    // Standard: one Owner or Admin, the organisation's too. The Admin is asked themselves, and Lena is an Editor here
    expect(await told(sent)).toEqual(new Set([`${P.owner.userId} `, `${P.admin.userId} `, `${c.members.A.admin.userId} `]))
    expect(refusal(await decide(P.lena, sent, 'accepted'))[1]).toBe('forbidden')
    await standsIn(P.sam, P.lena)
    const other = await sentWith([step('legal', 'Legal', 1, 2, P.lena, P.admin)])
    const both = await Promise.all([decide(P.lena, other, 'accepted'), decide(P.sam, other, 'accepted')])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect((await get(other)).request.verdicts).toHaveLength(1)
  })

  test('taken back, all of it goes; the account of the person goes, and it stays a decision for somebody', async () => {
    const leaver = await w.signIn(uniqueEmail('cr-away', 'a.test'))
    await addMember(w, A, leaver, 'editor')
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    await inA((tx) => putMember(tx, sctx, actorOf(P.owner), projectId, leaver.userId, 'editor'))
    await standsIn(P.sam, leaver)
    await requireRequests(projectId, await aTemplate([step('legal', 'Legal', 1, 1, leaver), step('money', 'Money', 2, 1, P.admin)]))
    const sent = await send((await create(projectId, full(spec))).request)
    await ok(decide(P.sam, sent, 'accepted'))
    const draft = await ok(act(P.editor, sent, 'take-back', { version: sent.version }))
    expect([draft.state, draft.verdicts]).toEqual(['draft', []])
    const again = await send(draft)
    await ok(decide(P.sam, again, 'accepted'))
    await ok(decide(P.admin, again, 'accepted'))
    await w.t.admin`delete from spec_activity where actor_user_id = ${leaver.userId}`
    await w.t.admin`delete from users where id = ${leaver.userId}`
    expect((await get(again)).request.verdicts[0]).toMatchObject({ by: { id: P.sam.userId }, standingInFor: { userId: null, displayName: null } })
    expect((await w.call(P.viewer, 'GET', `${base(projectId)}/change-requests.csv`)).text).toContain(`${await nameOf(P.sam)} for Someone`)
  })
})

describe('a person from outside who decides', () => {
  const guestPath = `/guest/change-requests`
  const asGuest = (who: Person | null, path = '', method = 'GET', body?: unknown) => w.call(who, method, `/api/v1/orgs/${A}${guestPath}${path}`, body)
  const give = (spec: Spec, who: Person, role: 'approver' | 'commenter' = 'approver') =>
    guestRows(w.t.admin, { orgId: A, projectId: spec.projectId, documentId: spec.docs.requirements!, by: P.owner.userId, userId: who.userId, email: who.email, role, now: w.clock.now })

  test('sees the request, its cost and the documents they were given; decides once; a member and another guest see nothing', async () => {
    const projectId = await aProject()
    const [spec, hidden] = [await aSpec(projectId), await aSpec(projectId)]
    await item(spec, 'Pay', ['1.1'])
    const { grantId } = await give(spec, P.guest)
    const other = await give(spec, P.otherGuest, 'commenter')
    const { request, deciders } = await create(projectId, full(spec, { places: [{ documentId: spec.docs.requirements!, anchor: '1.1', change: 'changed', words: '14 days' }, { documentId: hidden.docs.requirements!, anchor: '2', change: 'removed', words: 'not theirs to read' }] }))
    // a Commenter approves nothing, so they cannot decide either
    expect(deciders!.outside).toEqual([{ id: P.guest.userId, name: expect.any(String), domain: 'client.test' }])
    for (const outsideUserId of [P.otherGuest.userId, P.viewer.userId, crypto.randomUUID()]) expect((await act(P.editor, request, 'send', { version: request.version, outsideUserId })).status).toBe(400)
    expect(GuestChangeRequestList.parse((await asGuest(P.guest)).body)).toEqual({ items: [] })
    const sent = await send(request, { outsideUserId: P.guest.userId })
    expect(sent.outside).toEqual({ id: P.guest.userId, name: expect.any(String), domain: 'client.test' })
    // nobody inside decides it now, and the Owner sees who does
    expect(refusal(await decide(P.owner, sent, 'accepted'))[1]).toBe('forbidden')
    expect(await notices(sent, 'waiting')).toMatchObject([{ to: P.guest.userId, documentId: spec.docs.requirements }])
    const { items } = GuestChangeRequestList.parse((await asGuest(P.guest)).body)
    expect(items).toMatchObject([{ id: sent.id, key: sent.key, state: 'in_review' }])
    const seen = GuestChangeRequest.parse((await asGuest(P.guest, `/${sent.id}`)).body)
    expect([seen.cost, seen.effortDays, seen.hiddenDocuments, seen.verdict]).toEqual([{ amount: 3600, currency: 'EUR' }, 4.5, 1, null])
    expect(seen.documents.map((d) => d.document.id)).toEqual([spec.docs.requirements!])
    expect([seen.places, seen.hiddenChanges]).toEqual([[{ documentId: spec.docs.requirements!, anchor: '1.1', change: 'changed', words: '14 days' }], 1])
    expect(JSON.stringify(seen)).not.toContain('not theirs to read')
    expect(JSON.stringify(seen)).not.toContain(hidden.slug)
    expect(JSON.stringify(seen)).not.toContain(P.owner.userId)
    for (const who of [P.otherGuest, P.owner, P.editor, P.outsider]) expect([(await asGuest(who, `/${sent.id}`)).status, (await asGuest(who, `/${sent.id}/decisions`, 'POST', { decision: 'accepted', reason: 'x', version: sent.version })).status]).toEqual([404, 404])
    expect((await asGuest(null)).status).toBe(401)
    expect(GuestChangeRequestList.parse((await asGuest(P.otherGuest)).body)).toEqual({ items: [] })
    // the page of the members stays closed to them
    expect((await w.call(P.guest, 'GET', at(sent))).status).toBe(404)
    // the kill switch of guests
    expect((await asGuest(P.guest, `/${sent.id}/decisions`, 'POST', { decision: 'accepted', reason: ' ', version: sent.version })).status).toBe(400)
    const twice = await Promise.all([1, 2].map(() => asGuest(P.guest, `/${sent.id}/decisions`, 'POST', { decision: 'accepted', reason: 'We pay for it', version: sent.version })))
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409])
    expect(GuestChangeRequest.parse(twice.find((r) => r.status === 200)!.body)).toMatchObject({ state: 'decided', decision: 'accepted', verdict: { decision: 'accepted', reason: 'We pay for it' } })
    expect((await get(sent)).request.verdicts).toMatchObject([{ decision: 'accepted', guestDomain: 'client.test', by: { id: P.guest.userId, name: expect.any(String) } }])
    expect((await notices(sent, 'decided')).map((n) => n.to)).toEqual([P.editor.userId])
    expect((await verbs(sent)).at(-1)).toEqual(['decided', { project_id: projectId, request: sent.key, decision: 'accepted', outside: true }])
    // their access ends: nothing of it is left for them, and what they decided stays
    await w.t.admin`update org_guest_grants set ended_at = now() where id in (${grantId}, ${other.grantId})`
    expect((await asGuest(P.guest, `/${sent.id}`)).status).toBe(404)
    expect((await get(sent)).request.verdicts[0]).toMatchObject({ guestDomain: 'client.test', by: { name: expect.any(String) } })
  })

  test('RPL-9: in a project whose system was switched off nobody decides, neither somebody from outside nor the Owner; opened again it waits for them as before', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    await give(spec, P.guest)
    await give(spec, P.otherGuest, 'commenter')
    const [theirs, ours] = [await send((await create(projectId, full(spec))).request, { outsideUserId: P.guest.userId }), await send((await create(projectId, full(spec))).request)]
    const open = await switchOff(w.t.admin, A, projectId)
    const ask = () => asGuest(P.guest, `/${theirs.id}/decisions`, 'POST', { decision: 'accepted', reason: 'We pay for it', version: theirs.version })
    // it is still read, and says that there is nothing to press
    expect(GuestChangeRequestList.parse((await asGuest(P.guest)).body).items).toMatchObject([{ id: theirs.id, state: 'in_review', readOnly: true }])
    expect(GuestChangeRequest.parse((await asGuest(P.guest, `/${theirs.id}`)).body)).toMatchObject({ state: 'in_review', verdict: null, readOnly: true })
    expect(await ask()).toMatchObject({ status: 403, body: { error: { code: 'forbidden', details: { reason: 'project_read_only' } } } })
    // who decides nothing there learns nothing of it, as before
    expect([GuestChangeRequestList.parse((await asGuest(P.otherGuest)).body).items, (await asGuest(P.otherGuest, `/${theirs.id}`)).status]).toEqual([[], 404])
    expect((await decide(P.owner, ours, 'accepted')).status).toBe(403)
    expect([(await get(theirs)).request.state, (await get(ours)).request.state]).toEqual(['in_review', 'in_review'])
    await open()
    expect(GuestChangeRequest.parse((await asGuest(P.guest, `/${theirs.id}`)).body)).not.toHaveProperty('readOnly')
    expect((await ask()).status).toBe(200)
    // what they decided is still theirs to read when the system is switched off again
    await switchOff(w.t.admin, A, projectId)
    expect(GuestChangeRequest.parse((await asGuest(P.guest, `/${theirs.id}`)).body)).toMatchObject({ state: 'decided', verdict: { reason: 'We pay for it' }, readOnly: true })
  })

  test('reads what a request of suggestions alone changes, on the documents they were given; without any of those it needs words', async () => {
    const projectId = await aProject()
    const [spec, hidden] = [await aSpec(projectId), await aSpec(projectId)]
    const guest = await w.signIn(uniqueEmail('dana', 'client.test'))
    await give(spec, guest)
    const [theirs, other] = [await suggest(spec, 'five days', 'two days'), await suggest(hidden, 'five days', 'seven weeks')]
    const ask = async (suggestionIds: string[], what: string | null) => (await create(projectId, full(spec, { places: [], suggestionIds, what }))).request
    const alone = await ask([other], null)
    expect(await act(P.editor, alone, 'send', { version: alone.version, outsideUserId: guest.userId })).toMatchObject({ status: 422, body: { error: { code: 'change_request_incomplete', details: { missing: ['what'] } } } })
    // the project's own people open the document
    await send(alone)
    const read = async (sent: { id: string }) => GuestChangeRequest.parse((await asGuest(guest, `/${sent.id}`)).body)
    const both = await read(await send(await ask([theirs, other], null), { outsideUserId: guest.userId }))
    expect([both.what, both.suggestions, both.hiddenChanges]).toEqual([null, [{ id: theirs, documentId: spec.docs.requirements!, state: 'pending', before: 'five days', after: 'two days' }], 1])
    expect(JSON.stringify(both)).not.toContain('seven weeks')
    const inWords = await read(await send(await ask([other], 'Pay back later.'), { outsideUserId: guest.userId }))
    expect([inWords.what, inWords.suggestions, inWords.hiddenChanges]).toEqual(['Pay back later.', [], 1])
    // their access ends before they decided: the page says that nobody can any more, and an Editor takes it back
    const waiting = await send(await ask([other], 'Pay back at once.'), { outsideUserId: guest.userId })
    expect((await get(waiting)).stuck).toBeUndefined()
    await w.t.admin`update org_guest_grants set ended_at = now() where project_id = ${projectId}`
    expect(await get(waiting, P.editor)).toMatchObject({ stuck: [{ name: null, people: 0, required: 1 }], allowed: ['take_back'] })
  })
})

describe('the whole list', () => {
  test('sums of each quarter, by currency; the export with the urgent fixes and no formula', async () => {
    const projectId = await aProject()
    // a year that is to come: what is made now comes before it in the list, whenever this runs
    const next = new Date().getUTCFullYear() + 1
    const spec = await aSpec(projectId)
    /** Sent and decided as if in another quarter: the kept day of a sent request is what the sums go by. */
    const sentOn = async (iso: string, over: Record<string, unknown>, decision: string, reason?: string) => {
      const sent = await send((await create(projectId, full(spec, over))).request)
      await w.t.admin`update change_requests set sent_at = ${new Date(iso)} where id = ${sent.id}`
      return ok(decide(P.owner, sent, decision, reason))
    }
    await sentOn(`${next}-01-10T10:00:00Z`, {}, 'accepted')
    await sentOn(`${next}-01-11T10:00:00Z`, { cost: { amount: 100.5, currency: 'CHF' }, effortDays: 0.5 }, 'accepted')
    await sentOn(`${next}-03-31T23:59:00Z`, { title: '=HYPERLINK("http://x.test")', effortDays: 10, cost: null }, 'postponed', 'Line one\nline "two"')
    await sentOn(`${next}-04-01T00:30:00Z`, {}, 'refused')
    await create(projectId, full(spec))
    await inA((tx) => anUrgentFix(tx, { projectId, ownerId: P.editor.userId, text: 'Payments work again', now: Date.parse(`${next}-04-02T10:00:00Z`) }))
    const page = await list(projectId)
    expect(page.quarters).toEqual([
      { quarter: `${next}-Q2`, requests: 1, effortDays: 4.5, accepted: 0, acceptedEffortDays: 0, refused: 1, postponed: 0, acceptedCost: [], urgentFixes: 1 },
      { quarter: `${next}-Q1`, requests: 3, effortDays: 15, accepted: 2, acceptedEffortDays: 5, refused: 0, postponed: 1, acceptedCost: [{ amount: 100.5, currency: 'CHF' }, { amount: 3600, currency: 'EUR' }], urgentFixes: 0 },
    ])
    expect(page.counts).toEqual({ draft: 1, in_review: 0, decided: 4, done: 0 })
    const res = await w.call(P.viewer, 'GET', `${base(projectId)}/change-requests.csv`)
    expect([res.status, res.headers.get('content-type'), res.headers.get('content-disposition')]).toEqual([200, 'text/csv; charset=utf-8', expect.stringContaining('-change-requests.csv')])
    const lines = res.text.replace(/^\ufeff/, '').split('\r\n')
    expect(lines[0]).toStartWith('Request,Quarter,Title,State,Asked by')
    expect(lines).toHaveLength(8)
    // the oldest first: the draft was made before the days the others were sent on
    expect(lines[1]).toBe('CR-5,,Zarquon refunds in two days,Draft,Zarquon Ltd,Their law changed.,Pay back within two days.,,4.5,3600,EUR,No change,,,,,,,,,,,')
    expect(lines[2]).toStartWith(`CR-1,${next}-Q1,Zarquon refunds in two days,Accepted,Zarquon Ltd,`)
    expect(lines[4]).toContain(`"'=HYPERLINK(""http://x.test"")",Postponed`)
    expect(lines[4]).toContain('"Line one\nline ""two"""')
    expect(lines[6]).toStartWith(`Urgent fix,${next}-Q2,Payments work again,Open,`)
    // for a German Excel: semicolons, and 4,5 days, which it would take for the 4th of May as 4.5; for a Swiss one 4.5, a number as in the file with commas
    const saved = async (separator: string) => (await w.call(P.viewer, 'GET', `${base(projectId)}/change-requests.csv?separator=${separator}`)).text
    const [german, swiss] = [tableOf(await saved('semicolon'), ';'), tableOf(await saved('semicolon_point'), ';')]
    expect(swiss).toEqual(tableOf(res.text, ','))
    expect([german[1]![8], german[4]![8], swiss[1]![8]]).toEqual(['4,5', '10', '4.5'])
    expect(german.map((r) => r.map((cell) => cell.replace(/^(\d+),(\d+)$/, '$1.$2')))).toEqual(swiss)
    expect((await w.call(P.viewer, 'GET', `${base(projectId)}/change-requests.csv?separator=;`)).status).toBe(400)
    expect(await row<Record<string, unknown>>(w.t.admin`select data -> 'rows' as rows from spec_activity where project_id = ${projectId} and verb = 'specs.change_request.exported' limit 1`)).toEqual({ rows: 6 })
  })

  test('where a file does not hold all urgent fixes, all requests are in it, then the newest fixes, and its first row says how many are missing', async () => {
    const projectId = await aProject()
    for (let i = 0; i < 2; i++) await create(projectId, { title: `Request ${i}` })
    await inA(async (tx) => {
      for (let i = 1; i <= 5; i++) await anUrgentFix(tx, { projectId, ownerId: P.editor.userId, text: `Fix ${i}`, now: w.clock.now + i * 60_000 })
    })
    const file = async (maxRows?: number) => {
      const { csv, rows } = await inA((tx) => exportRequests(tx, projectId, maxRows === undefined ? {} : { maxRows }))
      return { rows, lines: tableOf(csv, ',').slice(1) }
    }
    const titles = (of: Awaited<ReturnType<typeof file>>) => of.lines.map((l) => l[2])
    const all = ['Request 0', 'Request 1', 'Fix 1', 'Fix 2', 'Fix 3', 'Fix 4', 'Fix 5']
    for (const max of [undefined, 8, 7]) expect(titles(await file(max))).toEqual(all)
    const cut = await file(5)
    expect(titles(cut)).toEqual(['2 older urgent fixes are not in this file. The page “Urgent fixes” has a file for each quarter.', 'Request 0', 'Request 1', 'Fix 3', 'Fix 4', 'Fix 5'])
    expect([cut.rows, cut.lines[0]![0], cut.lines[0]!.slice(3).every((cell) => cell === ''), cut.lines.every((l) => l.length === cut.lines[0]!.length)]).toEqual([5, 'Urgent fix', true, true])
    // as many requests as rows: none of the fixes has a place, and the row still says so
    expect(titles(await file(2))).toEqual(['5 older urgent fixes are not in this file. The page “Urgent fixes” has a file for each quarter.', 'Request 0', 'Request 1'])
  })

  test('QAL: by words, in any order, of all that a request says, or by its key; with a state, page by page', async () => {
    const [projectId, other] = [await aProject(), await aProject()]
    const made = [
      await create(projectId, { title: 'Quince export in one file', askedBy: 'The medlar office', why: 'Their auditor asked.', what: 'One file for each month.' }),
      await create(projectId, { title: 'Import at 100% load', askedBy: 'Zarquon Ltd', why: 'The quince season starts.' }),
      await create(projectId, { title: 'File names with the month' }),
      await create(projectId, { title: 'A title alone' }),
    ].map((r) => r.request)
    await create(other, { title: 'Quince of another project' })
    const find = async (q: string, more = '') => (await list(projectId, `?${new URLSearchParams({ q })}${more}`)).items.map((r) => made.findIndex((one) => one.id === r.id))
    expect([await find('quince'), await find('MONTH  file'), await find('medlar'), await find('auditor month'), await find('zarquon quince')]).toEqual([[1, 0], [2, 0], [0], [0], [1]])
    expect([await find('100%'), await find('10_%'), await find('_'), await find('quince\0')]).toEqual([[1], [], [], [1, 0]])
    expect([await find('CR-3'), await find('cr-3'), await find('#3'), await find('3'), await find('CR-9')]).toEqual([[2], [2], [2], [2], []])
    // the counts are of what was found; the quarters and the urgent fixes are the project's
    const found = await list(projectId, '?q=quince&limit=1')
    expect(found.counts).toEqual({ draft: 2, in_review: 0, decided: 0, done: 0 })
    expect((await list(projectId, `?q=quince&limit=1&cursor=${found.nextCursor}`)).items.map((r) => r.number)).toEqual([1])
    expect([await find('quince', '&state=draft'), await find('quince', '&state=decided')]).toEqual([[1, 0], []])
    expect((await list(projectId, '?q=%20')).items).toHaveLength(4)
    expect((await w.call(P.viewer, 'GET', `${all(projectId)}?q=${'x'.repeat(201)}`)).status).toBe(400)
    expect((await w.call(P.outsider, 'GET', `${all(projectId)}?q=quince`)).status).toBe(404)
  })

  test('places: requirements and documents by their words, with the suggestions that wait', async () => {
    const [projectId, other] = [await aProject(), await aProject()]
    const spec = await aSpec(projectId)
    await aSpec(other)
    await suggest(spec, 'five days', 'two days')
    const search = async (q: string) => ChangePlaceList.parse((await w.call(P.viewer, 'GET', `${base(projectId)}/change-request-places?q=${encodeURIComponent(q)}`)).body)
    expect((await search('five DAYS')).requirements.map((r) => [r.documentId, r.anchor])).toEqual([[spec.docs.requirements!, '1.1']])
    // by the names the page shows them with
    const name = (await search('five DAYS')).requirements[0]!.title
    expect((await search(`${name}: Requirements, Criterion 1.1`)).requirements.map((r) => r.anchor)).toEqual(['1.1'])
    expect((await search(`${name}: Design`)).documents.map((d) => d.document.kind)).toEqual(['design'])
    const { documents } = await search(spec.slug.replace('-', ' '))
    expect(documents.map((d) => [d.document.id, d.suggestions])).toEqual([[spec.docs.requirements!, 1], [spec.docs.design!, 0], [spec.docs.tasks!, 0]])
    expect(await search('100%_nothing')).toEqual({ requirements: [], documents: [], isMore: false })
    // one document by its id, which a form opened about a phase names; never another project's
    const alone = async (projectOf: string) => (await w.call(P.viewer, 'GET', `${base(projectOf)}/change-request-places?documentId=${spec.docs.requirements}`)).body as ChangePlaceList
    expect(await alone(projectId)).toEqual({ requirements: [], documents: [{ document: documents[0]!.document, suggestions: 1 }], isMore: false })
    expect((await alone(other)).documents).toEqual([])
  })

  test('settings: a template of this organisation only; no change writes nothing', async () => {
    const projectId = await aProject()
    const put = (body: unknown, who = P.owner) => w.call(who, 'PUT', `${base(projectId)}/change-request-settings`, body)
    expect(refusal(await put({ required: true, templateId: crypto.randomUUID() }))[1]).toBe('validation_failed')
    await requireRequests(projectId)
    await requireRequests(projectId)
    const changes = (await w.t.admin`select data from spec_activity where project_id = ${projectId} and verb = 'specs.change_request.settings_changed'`) as Array<{ data: unknown }>
    expect(changes.map((x) => x.data)).toEqual([{ project_id: projectId, fields: ['required'], required: true, template_id: null }])
    // the other settings of the project are as they were
    expect(await row<Record<string, unknown>>(w.t.admin`select settings -> 'changeRequests' as mine from spec_projects where id = ${projectId}`)).toEqual({ mine: { required: true, templateId: null } })
  })
})

describe('list_change_requests: what an agent reads', () => {
  interface ToolResult {
    isError?: boolean
    // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields it is about
    structuredContent?: any
    content: Array<{ type: string; text?: string }>
  }
  /** What the tool answers in a chat of `who` in the project, and whether the chat lists it at all. */
  async function read(who: Person, projectId: string, args: Record<string, unknown> = {}) {
    const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
    await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
    const { accessToken } = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
    const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
    try {
      const listed = (await client.listTools()).tools.some((t) => t.name === 'list_change_requests')
      const res = (await client.callTool({ name: 'list_change_requests', arguments: { project: projectId, ...args } })) as ToolResult
      return { listed, answer: res.structuredContent, code: res.isError ? (res.structuredContent.code as string) : null, text: res.content.map((x) => x.text ?? '').join('\n') }
    } finally {
      await client.close()
    }
  }

  test('the newest first with their states, one state alone, in pages; a project without any says so', async () => {
    const projectId = await aProject()
    expect(await read(P.viewer, projectId)).toMatchObject({ listed: true, code: null, answer: { requests: [], total: 0, nextCursor: null }, text: expect.stringContaining('has no change request') })
    const spec = await aSpec(projectId)
    const draft = (await create(projectId, { title: 'Later perhaps' })).request
    const waits = await send((await create(projectId, full(spec))).request)
    const no = await ok(decide(P.owner, await send((await create(projectId, full(spec))).request), 'refused', 'Too dear'))
    const { answer, text } = await read(P.viewer, projectId)
    expect(answer.requests.map((r: Record<string, unknown>) => [r.key, r.state, r.decision])).toEqual([[no.key, 'decided', 'refused'], [waits.key, 'in_review', null], [draft.key, 'draft', null]])
    expect([answer.total, answer.nextCursor, answer.detail]).toEqual([3, null, undefined])
    expect(answer.requests[1]).toMatchObject({ askedBy: 'Zarquon Ltd', effortDays: 4.5, cost: { amount: 3600, currency: 'EUR' }, dateStays: true, url: expect.stringMatching(new RegExp(`/changes/${waits.key}$`)) })
    expect(text).toContain('waits for a decision')
    expect((await read(P.viewer, projectId, { state: 'in_review' })).answer).toMatchObject({ total: 1, requests: [{ key: waits.key }] })
    expect((await read(P.viewer, projectId, { state: 'done' })).text).toContain('no change request in the state done')
    for (let i = 0; i < 18; i++) await create(projectId, { title: `One more ${i}` })
    const first = (await read(P.viewer, projectId)).answer
    expect([first.requests.length, first.total]).toEqual([20, 21])
    const second = (await read(P.viewer, projectId, { cursor: first.nextCursor })).answer
    expect([second.requests.map((r: { key: string }) => r.key), second.nextCursor]).toEqual([[draft.key], null])
    expect((await read(P.viewer, projectId, { cursor: 'not one' })).code).toBe('invalid_input')
  })

  test('one request as a whole: the words, the criterion as it was when it was sent, the decision with its reason, and what a person has to open first', async () => {
    const spec = await aSpec(await aProject())
    for (const phase of ['requirements', 'design'] as const) await approve(spec, phase)
    const release = await freeze(spec.projectId)
    const waits = await send((await create(spec.projectId, full(spec, { risk: 'Weekends are not in there.' }))).request)
    const open = await read(P.viewer, spec.projectId, { request: waits.key })
    expect(open.answer.detail).toMatchObject({
      why: 'Their law changed.',
      what: 'Pay back within two days.',
      risk: 'Weekends are not in there.',
      frozenVersion: release.name,
      changes: [{ change: 'changed', documentId: spec.docs.requirements!, spec: spec.slug, place: '1.1', text: PAY }],
      decisions: [],
      phases: [{ spec: spec.slug, phase: 'requirements', state: 'approved' }, { spec: spec.slug, phase: 'design', state: 'approved' }],
    })
    for (const words of ['Nobody has accepted this request', PAY, 'a person has to reopen it first']) expect(open.text).toContain(words)

    const yes = await ok(decide(P.owner, waits, 'accepted', 'Agreed on the phone'))
    const agreed = await read(P.viewer, spec.projectId, { request: yes.key })
    expect(agreed.answer.detail.decisions).toMatchObject([{ decision: 'accepted', reason: 'Agreed on the phone' }])
    expect(agreed.text).not.toContain('Nobody has accepted')

    // reopening the requirements for it opens the design with them; each is said to be approved again on its own
    const phases = async () => (await read(P.viewer, spec.projectId, { request: yes.key })).answer.detail.phases.map((p: { state: string }) => p.state)
    expect((await reopen(spec, { changeRequest: yes.number })).status).toBe(200)
    expect(await phases()).toEqual(['open', 'open'])
    await approve(spec)
    expect(await phases()).toEqual(['approved_again', 'open'])
    await approve(spec, 'design')
    expect(await phases()).toEqual(['approved_again', 'approved_again'])
    expect((await read(P.viewer, spec.projectId, { request: yes.key })).answer.requests).toMatchObject([{ state: 'done', decision: 'accepted' }])
  })

  test('refused: a number nobody gave, a person without a role in the project, and the kill switch, which also takes it off the list', async () => {
    const spec = await aSpec(await aProject())
    const { request } = await create(spec.projectId, full(spec))
    expect((await read(P.viewer, spec.projectId, { request: 'CR-999' })).code).toBe('not_found')
    expect((await read(P.viewer, spec.projectId, { request: '12' })).code).toBe('invalid_input')
    const stranger = await read(c.members.A.viewer, spec.projectId, { request: request.key })
    expect([stranger.code, stranger.text.includes('refunds')]).toEqual(['not_found', false])
    const turn = async (on: boolean) => {
      await changeFlag(w.t.db, 'specs.change_requests', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-3 test' })
      await app.deps.flags.refresh()
    }
    await turn(false)
    try {
      expect(await read(P.viewer, spec.projectId)).toMatchObject({ listed: false, code: 'feature_disabled' })
    } finally {
      await turn(true)
    }
    expect(await read(P.viewer, spec.projectId)).toMatchObject({ listed: true, code: null })
  })
})

describe('switched off, deleted, and another organisation', () => {
  test('the kill switch: nothing new, reading and the export go on, and reopening asks for nothing', async () => {
    const spec = await aSpec(await aProject())
    await approve(spec)
    await freeze(spec.projectId)
    await requireRequests(spec.projectId)
    const sent = await send((await create(spec.projectId, full(spec))).request)
    const turn = async (on: boolean) => {
      await changeFlag(w.t.db, 'specs.change_requests', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-3 test' })
      await w.deps.flags.refresh()
      await app.deps.flags.refresh()
    }
    await turn(false)
    try {
      for (const res of [await w.call(P.editor, 'POST', all(spec.projectId), { title: 'x' }), await decide(P.owner, sent, 'accepted'), await act(P.editor, sent, 'take-back', { version: sent.version })]) expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
      expect((await get(sent, P.owner)).allowed).toEqual([])
      expect([(await list(spec.projectId, '', P.owner)).mayCreate, (await w.call(P.viewer, 'GET', `${base(spec.projectId)}/change-requests.csv`)).status]).toEqual([false, 200])
      expect(await ofPhase(spec)).toEqual({ required: false, release: null, requests: [], waiting: [], urgentFixes: [], mayCreate: false })
      expect((await reopen(spec, { reason: 'Without a request' })).status).toBe(200)
    } finally {
      await turn(true)
    }
    expect((await ok(decide(P.owner, sent, 'accepted'))).decision).toBe('accepted')
  })

  test('a person’s account, the frozen version and the original go: the request keeps its words; a deleted project takes everything', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const release = await freeze(projectId)
    const leaver = await w.signIn(uniqueEmail('cr-leaver', 'a.test'))
    await addMember(w, A, leaver, 'editor')
    await inA((tx) => putMember(tx, sctx, actorOf(P.owner), projectId, leaver.userId, 'admin'))
    const yes = await ok(decide(leaver, await send((await create(projectId, full(spec), leaver)).request, {}, leaver), 'accepted'))
    await w.t.admin`delete from spec_activity where actor_user_id = ${leaver.userId}`
    await w.t.admin`delete from users where id = ${leaver.userId}`
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/spec-releases/${release.id}`, { reason: 'Wrong day' })).status).toBe(200)
    const kept = (await get(yes)).request
    expect([kept.createdBy, kept.sentBy, kept.verdicts[0]!.by, kept.verdicts[0]!.reason, kept.release, kept.title]).toEqual([{ id: null, name: null }, { id: null, name: null }, { id: null, name: null }, 'Zarquon agreed to it', { id: null, name: release.name }, yes.title])
    await w.t.admin`delete from spec_projects where id = ${projectId}`
    expect(await w.t.admin`select 1 from change_requests where project_id = ${projectId}`).toHaveLength(0)
  })

  test('another organisation, a person without a role and an archived project: 404', async () => {
    const spec = await aSpec(await aProject())
    const { request } = await create(spec.projectId, full(spec))
    const B = c.orgB.id
    for (const path of [at(request), at(request).replace(A, B), all(spec.projectId).replace(A, B), `${at(request)}/effect`]) expect([path, (await w.call(P.outsider, 'GET', path)).status]).toEqual([path, 404])
    expect((await w.call(null, 'GET', at(request))).status).toBe(401)
    expect((await w.call(c.members.A.viewer, 'GET', at(request))).status).toBe(404)
    await inA((tx) => archiveProject(tx, sctx, actorOf(P.owner), spec.projectId))
    expect([(await w.call(P.owner, 'GET', at(request))).status, (await w.call(P.owner, 'POST', all(spec.projectId), { title: 'x' })).status]).toEqual([404, 404])
  })
})
