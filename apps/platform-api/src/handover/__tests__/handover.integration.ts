/**
 * SGN-9 on PostgreSQL: what a person looks after, passed on before and after they leave, through the real routes.
 *
 * - the list of a made-up person with something of every kind, with its counts; what it never names;
 * - all of it to one person, to several, to nobody; what stays where it is, and why; two hundred things in one action;
 * - automations and connections wait for the new person's yes;
 * - leaving in every way: removed by an admin (with and without passing on), by themselves, by the system (as single
 *   sign-on does), with their account; the owners are told once;
 * - who may do what; two at once; the kill switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { HANDOVER_KINDS, HandoverPeople, HandoverRequests, HandoverThings, PassOnResult, type HandoverKind, type SpecsRole } from '@nexgile/platform-client'
import { oneAfterTheOther } from '../../../test/helpers/at-once.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { startAutomationAccessPauses } from '../../automations/access.ts'
import { automationsEnvOf } from '../../automations/routes.ts'
import { approvalsEnv, startApprovals } from '../../specs/approvals.ts'
import { startProjectMembers } from '../../specs/members.ts'
import { adminRestoreUser } from '../../admin/restore.ts'
import { registerSavedViewHooks } from '../../specs/work-items/views.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { OrgStore } from '../../modules/orgs/store.ts'
import { stepsFor, type DeletionStepContext } from '../../privacy/deletion-job.ts'
import { readByOnly } from '../../../test/helpers/knowledge-file.ts'
import { registerStudioRegistryLeavers } from '../../studio/registry/leavers.ts'
import { registerHandoverJobs, startHandover } from '../index.ts'
import { HANDOVER_LEFT_JOB } from '../service.ts'
import { aChangeRequest, aDeputy, aSpec, aVersion, aWorkItem, everything, followsTicket, type Everything } from './world.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let A = ''
let off: WorldApp
let queue: JobQueue
const registry = new JobRegistry()
const stops: Array<() => void> = []
/** `owner` and `admin` of the organisation; `dana` edits, `vic` only reads, `kim` has something of everything. */
const P = {} as Record<'owner' | 'admin' | 'dana' | 'pat' | 'vic' | 'eve' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'hand')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.outsider = c.members.B.owner
  for (const who of ['dana', 'pat', 'vic', 'eve'] as const) P[who] = await newMember(who)
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  // as main.ts starts them, passing on last: it runs before them all the same
  registerSavedViewHooks()
  stops.push(startApprovals(approvalsEnv(w.deps)), startProjectMembers(() => approvalsEnv(w.deps).events), startAutomationAccessPauses({ db: w.t.db, logger: w.deps.logger, env: () => automationsEnvOf(w.deps) }), startHandover(w.deps, w.deps.logger))
  registerHandoverJobs(registry, () => w.deps)
  queue = createJobQueue(w.t.db)
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.handover', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
}, 120_000)

afterAll(async () => {
  for (const stop of stops) stop()
  await w?.close()
})

/** Runs the waiting notices of departures, as the worker does. */
async function tellOwners(): Promise<void> {
  await w.t.admin`update jobs set run_at = now() where kind = ${HANDOVER_LEFT_JOB} and status = 'queued'`
  for (const job of await queue.claim('hand-test', [HANDOVER_LEFT_JOB], 100, 600)) {
    const ctx = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: 1, maxAttempts: 5, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) } as JobContext
    await registry.get(HANDOVER_LEFT_JOB)!.handler(job.payload, ctx)
    await queue.complete(job.id, 'hand-test')
  }
}

let people = 0
async function newMember(name: string, role: 'editor' | 'admin' | 'viewer' = 'editor'): Promise<Person> {
  const person = await w.signIn(`hand-${name}-${++people}-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, person, role)
  await w.t.admin`update users set display_name = ${`${name[0]!.toUpperCase()}${name.slice(1)} Example`} where id = ${person.userId}`
  return person
}

let keys = 0
async function aProject(members: Array<[Person, SpecsRole]> = []): Promise<{ id: string; key: string; name: string }> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const key = `H${(++keys).toString(36).toUpperCase().padStart(2, '0')}`
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: `Billing ${key}`, key, description: 'SGN-9', visibility: 'private' })
      for (const [who, role] of members) await putMember(tx, sctx, owner, p.id, who.userId, role)
      return p
    },
    { userId: P.owner.userId },
  )
  return { id: made.id, key, name: `Billing ${key}` }
}

const org = `/api/v1/orgs`
const orgHand = (from: string) => `${org}/${A}/handover/${from}`
const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)

/** Kim, with one of everything in a project of the owner's, and Dana beside them. */
async function kimWithEverything(): Promise<{ kim: Person; project: { id: string; key: string; name: string }; all: Everything }> {
  const kim = await newMember('kim')
  const project = await aProject([[kim, 'editor'], [P.dana, 'editor'], [P.vic, 'viewer'], [P.pat, 'admin']])
  const all = await everything(w.t.admin, { orgId: A, projectId: project.id, person: kim, other: P.dana })
  const automation = await call(kim, 'POST', `${org}/${A}/spec-projects/${project.id}/automations`, { name: 'Every morning', trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' }, action: { type: 'agent_job', kind: 'refine', target: 'steering-tech', instruction: 'Tidy' } })
  expect({ status: automation.status, error: automation.body.error }).toEqual({ status: 201, error: undefined })
  all.automation = [automation.body.automation.id]
  return { kim, project, all }
}

const countsOf = (things: HandoverThings) => Object.fromEntries(things.groups.map((g) => [g.kind, g.count]))
const expected = (all: Everything) => Object.fromEntries(HANDOVER_KINDS.flatMap((k) => (all[k] ? [[k, all[k]!.length]] : [])))

const projectHand = (projectId: string, from = '') => `${org}/${A}/spec-projects/${projectId}/handover${from ? `/${from}` : ''}`
const thingsOf = async (who: Person, from: string, query = ''): Promise<HandoverThings> => {
  const res = await call(who, 'GET', `${orgHand(from)}${query}`)
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
  return HandoverThings.parse(res.body)
}
const pass = async (who: Person, path: string, body: Record<string, unknown>): Promise<PassOnResult> => {
  const res = await call(who, 'POST', path, body)
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
  return PassOnResult.parse(res.body)
}
const everyKindTo = (to: Person | null, kinds: readonly HandoverKind[] = HANDOVER_KINDS) => kinds.map((kind) => ({ kind, to: to?.userId ?? null }))
const refusal = (r: { status: number; body: { error?: { code: string } } }) => [r.status, r.body.error?.code]
const people_ = async (who: Person, path: string) => HandoverPeople.parse((await call(who, 'GET', path)).body).items
const sizeOf = (all: Everything, kinds: readonly HandoverKind[] = HANDOVER_KINDS) => kinds.reduce((n, k) => n + (all[k]?.length ?? 0), 0)
const notices = async (person: Person, type: string) =>
  (await w.t.admin`select payload, actor_id as "actorId" from notifications where org_id = ${A} and user_id = ${person.userId} and type = ${type} order by created_at, id`) as Array<{ payload: Record<string, unknown>; actorId: string | null }>
const audited = async (action: string, where: string) =>
  ((await w.t.admin`select actor_id as "actorId", details from audit_events where org_id = ${A} and action = ${action} order by occurred_at, id`) as Array<{ actorId: string; details: Record<string, any> }>).filter((r) => JSON.stringify(r.details).includes(where))
const column = async (q: Promise<unknown>): Promise<unknown[]> => ((await q) as Array<Record<string, unknown>>).map((r) => Object.values(r)[0])
/** Everything of `all` that still names `userId`, by a look at each table. */
async function stillNaming(userId: string, all: Everything): Promise<string[]> {
  const ids = (kind: HandoverKind) => `{${(all[kind] ?? []).map((i) => i.split(':').at(-1)).join(',')}}`
  const sql = w.t.admin
  const found: string[] = []
  const look = async (kind: HandoverKind, q: Promise<unknown>) => {
    if ((await column(q)).some((v) => v === userId || (Array.isArray(v) && v.includes(userId)) || (typeof v === 'string' && v.includes(userId)))) found.push(kind)
  }
  await look('work_item', sql`select assignee_user_id::text from work_items where id = any(${ids('work_item')}::uuid[])`)
  await look('open_point', sql`select owner_user_id::text from open_points where id = any(${ids('open_point')}::uuid[])`)
  await look('assumption', sql`select owner_user_id::text from open_points where id = any(${ids('assumption')}::uuid[])`)
  await look('approval_step', sql`select approval_policy::text || coalesce(approval_steps::text, '') from specs where id = any(${ids('approval_step')}::uuid[])`)
  await look('change_request', sql`select policy::text from change_requests where id = any(${ids('change_request')}::uuid[])`)
  await look('review_request', sql`select requested_of::text from spec_review_requests where spec_id = any(${`{${(all.review_request ?? []).map((i) => i.split(':')[0]).join(',')}}`}::uuid[]) and closed_at is null`)
  await look('demand', sql`select owner_user_id::text from demand_answers where demand_id = any(${ids('demand')}::uuid[])`)
  await look('term', sql`select owner_user_id::text from spec_terms where id = any(${ids('term')}::uuid[])`)
  await look('knowledge_file', sql`select owner_user_id::text from knowledge_files where id = any(${ids('knowledge_file')}::uuid[])`)
  await look('theme', sql`select assignee_id::text from feedback_themes where id = any(${ids('theme')}::uuid[])`)
  await look('bug', sql`select assignee_id::text from test_bugs where id = any(${ids('bug')}::uuid[])`)
  await look('test_case', sql`select default_assignee_id::text from test_cases where id = any(${ids('test_case')}::uuid[])`)
  await look('test_run', sql`select owner_id::text from test_runs where id = any(${ids('test_run')}::uuid[])`)
  await look('test_to_run', sql`select tester_id::text from test_executions where id = any(${ids('test_to_run')}::uuid[])`)
  await look('urgent_fix', sql`select owner_user_id::text from urgent_fixes where id = any(${ids('urgent_fix')}::uuid[])`)
  await look('difference', sql`select responsible_user_id::text from drift_differences where id = any(${ids('difference')}::uuid[])`)
  await look('parity_check', sql`select second_id::text from parity_items where id = any(${ids('parity_check')}::uuid[])`)
  await look('cutover_step', sql`select owner_id::text from cutover_steps where id = any(${ids('cutover_step')}::uuid[])`)
  await look('closing_point', sql`select owner_id::text from parity_closing_points where id = any(${ids('closing_point')}::uuid[])`)
  await look('feature_retirement', sql`select approver_id::text from feature_retirements where id = any(${ids('feature_retirement')}::uuid[])`)
  await look('merge_row', sql`select owner_id::text from product_merge_rows where id = any(${ids('merge_row')}::uuid[])`)
  await look('rule_check', sql`select expert_user_id::text from rule_checks where id = any(${ids('rule_check')}::uuid[])`)
  await look('security_contact', sql`select user_id::text from spec_security_contacts where project_id = any(${ids('security_contact')}::uuid[])`)
  await look('request_contact', sql`select settings #>> '{requests,personId}' from spec_projects where id = any(${ids('request_contact')}::uuid[])`)
  await look('saved_view', sql`select owner_user_id::text from spec_saved_views where id = any(${ids('saved_view')}::uuid[])`)
  await look('automation', sql`select run_as_user_id::text from automations where id = any(${ids('automation')}::uuid[])`)
  await look('approval_template', sql`select policy::text || coalesce(steps::text, '') from approval_policy_templates where id = any(${ids('approval_template')}::uuid[])`)
  await look('standard', sql`select owner_id::text from design_standards where id = any(${ids('standard')}::uuid[])`)
  await look('standard_rule', sql`select owner_id::text from design_standard_rules where id = any(${ids('standard_rule')}::uuid[])`)
  await look('studio_agent', sql`select owner_id::text from studio_registry_notes where project_id::text || ':' || agent = any(${`{${(all.studio_agent ?? []).join(',')}}`}::text[])`)
  await look('studio_outside_agent', sql`select owner_id::text from studio_registry_outside where id = any(${ids('studio_outside_agent')}::uuid[])`)
  await look('studio_skill', sql`select owner_id::text from studio_texts where id = any(${ids('studio_skill')}::uuid[])`)
  await look('studio_decision_table', sql`select owner_id::text from studio_decision_tables where id = any(${ids('studio_decision_table')}::uuid[])`)
  await look('studio_test_set', sql`select owner_id::text from studio_test_sets where id = any(${ids('studio_test_set')}::uuid[])`)
  await look('deputy', sql`select deputy_user_id::text from person_deputies where id = any(${ids('deputy')}::uuid[])`)
  await look('code_finding', sql`select assignee_id::text from security_findings where id = any(${ids('code_finding')}::uuid[])`)
  await look('company_source', sql`select owner_id::text from company_sources where id = any(${ids('company_source')}::uuid[])`)
  await look('workspace', sql`select owner_user_id::text from workspaces where id = any(${ids('workspace')}::uuid[])`)
  return found
}

describe('the list', () => {
  test('a person with something of every kind: each kind with its count, the ids, titles and projects', async () => {
    const { kim, project, all } = await kimWithEverything()
    expect(Object.keys(all).sort()).toEqual([...HANDOVER_KINDS].sort())
    const things = await thingsOf(P.owner, kim.userId)
    expect(things.person).toEqual({ userId: kim.userId, name: 'Kim Example', member: true })
    expect(countsOf(things)).toEqual(expected(all))
    for (const g of things.groups) expect([g.kind, g.items.map((i) => i.id).sort()]).toEqual([g.kind, [...all[g.kind]!].sort()])
    // the order of the kinds, whatever there is of them
    expect(things.groups.map((g) => g.kind)).toEqual([...HANDOVER_KINDS])
    const item = things.groups.find((g) => g.kind === 'work_item')!.items[0]!
    expect([item.title, item.ref, item.project, item.asked]).toEqual(['Send the invoice', expect.stringMatching(new RegExp(`^${project.key}-\\d+$`)), project, null])
    // a second look at what was dropped says no more than that there is one
    expect(things.groups.find((g) => g.kind === 'parity_check')!.items[0]!.title).toBeNull()
    // the same for a project's Admin, in their project alone
    const inProject = HandoverThings.parse((await call(P.pat, 'GET', projectHand(project.id, kim.userId))).body)
    const elsewhere: HandoverKind[] = ['project', 'code_finding', 'company_source', 'approval_template', 'standard', 'standard_rule', 'studio_agent', 'studio_outside_agent', 'studio_skill', 'studio_decision_table', 'studio_test_set', 'connection', 'workspace', 'deputy']
    expect(countsOf(inProject)).toEqual({ ...Object.fromEntries(Object.entries(expected(all)).filter(([k]) => !elsewhere.includes(k as HandoverKind))), term: 1, knowledge_file: 1 })
  })

  test('never names a private chat, a view of their own or a finding, and says how many there are when there are many', async () => {
    const { kim, project } = await kimWithEverything()
    await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id, title) values (${Bun.randomUUIDv7()}, ${A}, ${project.id}, ${kim.userId}, 'Am I being let go?')`
    for (let i = 0; i < 25; i++) await aWorkItem(w.t.admin, { orgId: A, projectId: project.id, assignee: kim.userId, title: `Item ${i}` })
    for (const path of [orgHand(kim.userId), projectHand(project.id, kim.userId)]) {
      const res = await call(P.owner, 'GET', path)
      expect(res.text).not.toContain('Am I being let go?')
      expect(res.text).not.toContain('My secret list')
      expect(res.text).not.toContain('chat')
      const items = HandoverThings.parse(res.body).groups.find((g) => g.kind === 'work_item')!
      expect([items.count, items.items.length]).toEqual([27, 20])
    }
  })

  test('a spec nobody wrote in is with who made it; the first who writes has it from then on', async () => {
    const maker = await newMember('mo')
    const project = await aProject([[maker, 'editor'], [P.dana, 'editor']])
    const sql = w.t.admin
    const at = { orgId: A, projectId: project.id }
    const spec = await aSpec(sql, at)
    // three documents of a new spec, made at once
    for (let i = 0; i < 3; i++) await aVersion(sql, { ...at, documentId: spec.documentId, authors: [], createdBy: maker.userId })
    const old = await aSpec(sql, at)
    await aVersion(sql, { ...at, documentId: old.documentId, authors: [], createdBy: maker.userId, at: new Date(Date.now() - 400 * 86_400_000) })
    const specsOf = async (userId: string) => ((await thingsOf(P.owner, userId)).groups.find((g) => g.kind === 'spec')?.items ?? []).map((i) => i.id)
    expect(await specsOf(maker.userId)).toEqual([spec.id])
    await aVersion(sql, { ...at, documentId: spec.documentId, authors: [P.dana.userId] })
    expect(await specsOf(maker.userId)).toEqual([])
    expect(await specsOf(P.dana.userId)).toContain(spec.id)
  })

  test('somebody with nothing has an empty list; somebody the organisation does not know has none', async () => {
    const nobody = await newMember('nora')
    expect((await thingsOf(P.admin, nobody.userId)).groups).toEqual([])
    expect(refusal(await call(P.owner, 'GET', orgHand(Bun.randomUUIDv7())))).toEqual([404, 'not_found'])
    expect(refusal(await call(P.owner, 'GET', orgHand(P.outsider.userId)))).toEqual([404, 'not_found'])
    // passing on what they do not have does nothing, and says no more than that
    for (const stranger of [Bun.randomUUIDv7(), P.outsider.userId]) {
      expect(await pass(P.owner, orgHand(stranger), { groups: [{ kind: 'work_item', to: P.admin.userId }] })).toEqual({ passed: 0, asked: 0, nobody: 0, stayed: [], more: false, removed: false })
      expect(refusal(await call(P.owner, 'POST', orgHand(stranger), { groups: [], remove: true }))).toEqual([404, 'not_found'])
    }
    expect(refusal(await call(P.owner, 'GET', orgHand('somebody')))).toEqual([400, 'validation_failed'])
  })

  test('what is of an archived project is nobody\'s work', async () => {
    const { kim, project } = await kimWithEverything()
    await w.t.admin`update spec_projects set archived_at = now() where id = ${project.id}`
    expect(countsOf(await thingsOf(P.owner, kim.userId))).toEqual({ project: 1, term: 1, knowledge_file: 1, code_finding: 1, company_source: 1, approval_template: 1, standard: 1, standard_rule: 1, studio_agent: 1, studio_outside_agent: 1, studio_skill: 1, studio_decision_table: 1, studio_test_set: 1, connection: 3, workspace: 1, deputy: 1 })
  })
})

describe('who may', () => {
  test('the organisation\'s owners and admins everywhere, a project\'s Owners and Admins in theirs, everybody in it sees that something waits', async () => {
    const { kim, project } = await kimWithEverything()
    const paths = { org: orgHand(kim.userId), orgPeople: `${org}/${A}/handover`, project: projectHand(project.id, kim.userId), projectPeople: projectHand(project.id) }
    const seen = async (who: Person | null) => Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([name, path]) => [name, (await call(who, 'GET', path)).status])))
    expect(await seen(P.owner)).toEqual({ org: 200, orgPeople: 200, project: 200, projectPeople: 200 })
    expect(await seen(P.admin)).toEqual({ org: 200, orgPeople: 200, project: 200, projectPeople: 200 })
    expect(await seen(P.pat)).toEqual({ org: 403, orgPeople: 403, project: 200, projectPeople: 200 })
    expect(await seen(P.dana)).toEqual({ org: 403, orgPeople: 403, project: 403, projectPeople: 200 })
    expect(await seen(P.vic)).toEqual({ org: 403, orgPeople: 403, project: 403, projectPeople: 200 })
    expect(await seen(P.eve)).toEqual({ org: 403, orgPeople: 403, project: 404, projectPeople: 404 })
    expect(await seen(P.outsider)).toEqual({ org: 404, orgPeople: 404, project: 404, projectPeople: 404 })
    expect(await seen(null)).toEqual({ org: 401, orgPeople: 401, project: 401, projectPeople: 401 })
    const body = { groups: [{ kind: 'work_item', to: P.dana.userId }] }
    const tried = async (who: Person | null) => [(await call(who, 'POST', paths.org, body)).status, (await call(who, 'POST', paths.project, body)).status]
    expect([await tried(P.dana), await tried(P.vic), await tried(P.eve), await tried(P.outsider), await tried(null)]).toEqual([[403, 403], [403, 403], [403, 404], [404, 404], [401, 401]])
    expect((await call(P.pat, 'POST', paths.org, body)).status).toBe(403)
    expect(countsOf(await thingsOf(P.owner, kim.userId)).work_item).toBe(2)
  })

  test('what an owner of the organisation looks after, only an owner passes on, until they left', async () => {
    const { kim, project } = await kimWithEverything()
    await w.t.admin`update memberships set role = 'owner' where org_id = ${A} and user_id = ${kim.userId}`
    const body = { groups: [{ kind: 'work_item', to: P.dana.userId }] }
    for (const more of [{}, { remove: true }]) {
      const res = await call(P.admin, 'POST', orgHand(kim.userId), { ...body, ...more })
      expect([...refusal(res), res.body.error.details]).toEqual([403, 'forbidden', { reason: 'owner_protected' }])
    }
    expect(countsOf(await thingsOf(P.admin, kim.userId)).work_item).toBe(2)
    // in a project its Admins say who does the work, whoever has it now
    expect((await pass(P.pat, projectHand(project.id, kim.userId), { groups: [{ kind: 'demand', to: P.dana.userId }] })).passed).toBe(1)
    await call(P.owner, 'DELETE', `${org}/${A}/members/${kim.userId}`)
    expect((await pass(P.admin, orgHand(kim.userId), body)).passed).toBe(2)
  })

  test('to a member of the organisation other than themselves; a kind once', async () => {
    const { kim } = await kimWithEverything()
    const post = (body: Record<string, unknown>) => call(P.owner, 'POST', orgHand(kim.userId), body)
    for (const to of [kim.userId, P.outsider.userId, Bun.randomUUIDv7()]) {
      const res = await post({ groups: [{ kind: 'work_item', to }] })
      expect([...refusal(res), res.body.error.details[0].path]).toEqual([400, 'validation_failed', 'body.groups.0.to'])
    }
    expect(refusal(await post({ groups: [{ kind: 'work_item', to: P.dana.userId }, { kind: 'work_item', to: null }] }))).toEqual([400, 'validation_failed'])
    expect(refusal(await post({ groups: [{ kind: 'chat', to: P.dana.userId }] }))).toEqual([400, 'validation_failed'])
    expect(refusal(await post({ groups: [], left: true, remove: true }))).toEqual([400, 'validation_failed'])
    expect(countsOf(await thingsOf(P.owner, kim.userId)).work_item).toBe(2)
  })
})

describe('a contract for named people (SCP-2)', () => {
  test('its clauses go by the name of the list to who is not one of them, and to its people alone', async () => {
    const { kim, project } = await kimWithEverything()
    const [clause] = await w.t.admin`select demand_id as id from demand_answers where project_id = ${project.id} and owner_user_id = ${kim.userId}`
    const [list] = await w.t.admin`select l.id, l.name from demand_lists l join demands d on d.list_id = l.id where d.id = ${clause.id}`
    const shown = async (who: Person) => (await thingsOf(who, kim.userId)).groups.find((g) => g.kind === 'demand')!.items.map((t) => [t.title, t.ref])
    const before = await shown(P.owner)
    expect(before[0]![0]).toBe('It prints.')
    await w.t.admin`update demand_lists set is_limited = true where id = ${list.id}`
    await w.t.admin`insert into demand_list_members (org_id, list_id, user_id) select ${A}, ${list.id}, unnest(${`{${kim.userId},${P.dana.userId}}`}::uuid[])`
    expect(await shown(P.owner)).toEqual([[list.name, null]])
    const to = async (person: Person) => pass(P.owner, orgHand(kim.userId), { groups: [{ kind: 'demand', to: person.userId }] })
    expect(await to(P.pat)).toMatchObject({ passed: 0, stayed: [{ kind: 'demand', count: 1, reason: 'refused' }] })
    expect(await shown(P.owner)).toHaveLength(1)
    expect(await to(P.dana)).toMatchObject({ passed: 1, stayed: [] })
    expect((await w.t.admin`select owner_user_id::text as id from demand_answers where demand_id = ${clause.id}`)[0]).toEqual({ id: P.dana.userId })
  })
})

describe('passing on', () => {
  test('everything to one person: each thing is theirs, the automation and the connections wait for their yes', async () => {
    const { kim, project, all } = await kimWithEverything()
    const alex = await newMember('alex', 'admin')
    const done = await pass(P.owner, orgHand(kim.userId), { groups: everyKindTo(alex) })
    // a workspace holds Kim's own chats: it stays while they are here
    expect(done).toEqual({ passed: sizeOf(all) - 5, asked: 4, nobody: 0, stayed: [{ kind: 'workspace', count: 1, reason: 'still_member', project: null }], more: false, removed: false })
    expect(await stillNaming(kim.userId, all)).toEqual(['automation', 'workspace'])
    // as pages show it: Kim's list has what waits, with who was asked
    const kims = await thingsOf(P.owner, kim.userId)
    expect(countsOf(kims)).toEqual({ automation: 1, connection: 3, workspace: 1 })
    expect(kims.groups.slice(0, 2).flatMap((g) => g.items.map((i) => i.asked))).toEqual(Array(4).fill({ userId: alex.userId, name: 'Alex Example' }))
    // and everything else is in Alex's: a spec by who looks after it now, not by who wrote it
    const theirs = expected(all)
    for (const k of ['automation', 'connection', 'workspace', 'project'] as const) delete theirs[k]
    expect(countsOf(await thingsOf(P.owner, alex.userId))).toEqual(theirs)
    // Kim still is an Owner of the project that has two now
    const owners = await column(w.t.admin`select user_id::text from spec_project_members where project_id = ${all.project![0]!} and role = 'owner'`)
    expect(owners.sort()).toEqual([kim.userId, alex.userId].sort())
    // the other names in a policy stay
    const [policy] = (await w.t.admin`select approval_steps as steps, approval_policy as policy from specs where id = ${all.approval_step![0]!}`) as Array<{ steps: any; policy: any }>
    expect(policy!.steps.steps.map((s: { approvers: string[] }) => s.approvers)).toEqual([[alex.userId, P.dana.userId], [P.dana.userId]])

    // one row of the action in the audit log, one entry in each project's activity, one notice of each sort
    const rows = await audited('member.work_passed_on', kim.userId)
    expect(rows.length).toBe(1)
    expect(rows[0]!.actorId).toBe(P.owner.userId)
    expect(rows[0]!.details).toMatchObject({ from_user_id: kim.userId, removed: false, projects: 2 })
    expect(rows[0]!.details.groups).toContainEqual({ kind: 'work_item', to_user_id: alex.userId, outcome: 'passed', count: 2 })
    expect(rows[0]!.details.groups).toContainEqual({ kind: 'connection', to_user_id: alex.userId, outcome: 'asked', count: 3 })
    const activity = await column(w.t.admin`select data from spec_activity where project_id = ${project.id} and verb = 'specs.handover.passed_on'`)
    expect(activity.length).toBe(1)
    expect((await notices(alex, 'handover.passed_on')).map((n) => n.payload)).toEqual([
      { kind: 'passed', projectId: null, projectKey: null, personName: 'Kim Example', actorName: expect.any(String), count: done.passed },
      { kind: 'asked', projectId: null, projectKey: null, personName: 'Kim Example', actorName: expect.any(String), count: 3 },
    ])
    expect(await notices(kim, 'handover.passed_on')).toEqual([])
    // the work item's own history says who had it
    const history = await column(w.t.admin`select old #>> '{}' || ':' || (new #>> '{}') from work_item_events where item_id = ${all.work_item![0]!} and field = 'assignee'`)
    expect(history).toEqual([`${kim.userId}:${alex.userId}`])
  })

  test('each kind to somebody else, within one project, by its Admin', async () => {
    const { kim, project, all } = await kimWithEverything()
    const path = projectHand(project.id, kim.userId)
    const done = await pass(P.pat, path, {
      groups: [{ kind: 'work_item', to: P.dana.userId }, { kind: 'open_point', to: P.vic.userId }, { kind: 'term', to: P.pat.userId }, { kind: 'automation', to: P.pat.userId }],
    })
    expect(done).toEqual({ passed: 5, asked: 0, nobody: 0, stayed: [], more: false, removed: false })
    expect((await stillNaming(kim.userId, all)).includes('term')).toBe(true)
    expect(await column(w.t.admin`select owner_user_id::text from spec_terms where id = any(${`{${all.term!.join(',')}}`}::uuid[]) order by project_id nulls last`)).toEqual([P.pat.userId, kim.userId])
    // who names themselves agrees by it
    expect(await column(w.t.admin`select run_as_user_id::text || ':' || coalesce(paused_reason, 'on') from automations where id = ${all.automation![0]!}`)).toEqual([`${P.pat.userId}:on`])
    // no row of the organisation's log for a project's action, and its counts by person in the project's
    expect(await audited('member.work_passed_on', kim.userId)).toEqual([])
    const [entry] = await audited('specs.handover.passed_on', kim.userId)
    expect(entry!.details.groups).toEqual([
      { kind: 'work_item', to_user_id: P.dana.userId, outcome: 'passed', count: 2 },
      { kind: 'open_point', to_user_id: P.vic.userId, outcome: 'passed', count: 1 },
      { kind: 'term', to_user_id: P.pat.userId, outcome: 'passed', count: 1 },
      { kind: 'automation', to_user_id: P.pat.userId, outcome: 'passed', count: 1 },
    ])
    expect((await notices(P.dana, 'handover.passed_on')).at(-1)!.payload).toEqual({ kind: 'passed', projectId: project.id, projectKey: project.key, personName: 'Kim Example', actorName: 'Pat Example', count: 2 })
  })

  test('a work item whose person Jira sets stays with its ticket, whoever is to have it, and before and after they leave', async () => {
    const kim = await newMember('kim', 'editor')
    const project = await aProject([[kim, 'editor']])
    const [free, bound] = [await aWorkItem(w.t.admin, { orgId: A, projectId: project.id, assignee: kim.userId }), await aWorkItem(w.t.admin, { orgId: A, projectId: project.id, assignee: kim.userId })]
    await followsTicket(w.t.admin, { orgId: A, projectId: project.id, itemId: free, owners: { assignee: 'none' } })
    await followsTicket(w.t.admin, { orgId: A, projectId: project.id, itemId: bound, owners: { assignee: 'jira' } })
    const assignees = async () => column(w.t.admin`select coalesce(assignee_user_id::text, 'nobody') from work_items where id = any(${`{${free},${bound}}`}::uuid[]) order by id = ${free}::uuid desc`)
    const stays = [{ kind: 'work_item', reason: 'set_in_tracker', count: 1, project: { id: project.id, key: project.key, name: project.name } }]
    expect(await pass(P.owner, orgHand(kim.userId), { groups: [{ kind: 'work_item', to: null }] })).toMatchObject({ passed: 0, nobody: 1, stayed: stays })
    expect(await assignees()).toEqual(['nobody', kim.userId])
    expect(await pass(P.owner, orgHand(kim.userId), { groups: [{ kind: 'work_item', to: P.owner.userId }] })).toMatchObject({ passed: 0, stayed: stays })
    // it waits on the home page until its ticket names somebody
    await pass(P.owner, orgHand(kim.userId), { groups: [], remove: true })
    expect(await pass(P.owner, orgHand(kim.userId), { groups: [{ kind: 'work_item', to: P.owner.userId }], left: true })).toMatchObject({ passed: 1, stayed: stays })
    expect(await assignees()).toEqual([P.owner.userId, kim.userId])
    expect((await thingsOf(P.owner, kim.userId)).groups.map((g) => [g.kind, g.count])).toEqual([['work_item', 1]])
  })

  test('a rule to check goes to somebody who may suggest and has room for it, and waits once for who was asked about it already', async () => {
    const { kim, project } = await kimWithEverything()
    const con = await newMember('con')
    await w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role) values (${A}, ${project.id}, ${con.userId}, 'commenter')`
    const give = (to: Person | null, from = kim.userId) => pass(P.pat, projectHand(project.id, from), { groups: everyKindTo(to, ['rule_check']) })
    const waiting = async () => (await w.t.admin`select expert_user_id::text as who, sent_by::text as by, state from rule_checks where project_id = ${project.id} order by id`) as Array<{ who: string | null; by: string; state: string }>
    expect((await give(P.vic)).stayed).toEqual([{ kind: 'rule_check', reason: 'role_too_low', count: 1, project }])
    // Dana has as many as one person may
    const full = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${full}, ${A}, ${project.id}, 'feature', 'full', 'Full', '', ${'0'.repeat(64)}, 0)`
    await w.t.admin`insert into feature_rules (id, org_id, project_id, document_id, text, text_key, section, position) select gen_random_uuid(), ${A}, ${project.id}, ${full}, 'Rule ' || i, ${'1'.repeat(64)}, 'requirements', i from generate_series(1, 2000) i`
    await w.t.admin`insert into rule_checks (id, org_id, project_id, document_id, rule_id, expert_user_id, wording, wording_key, evidence_key, sent_at) select gen_random_uuid(), org_id, project_id, document_id, id, ${P.dana.userId}, text, text_key, ${'0'.repeat(32)}, now() from feature_rules where document_id = ${full}`
    expect((await give(P.dana)).stayed).toEqual([{ kind: 'rule_check', reason: 'refused', count: 1, project }])
    await w.t.admin`delete from spec_documents where id = ${full}`
    expect(await waiting()).toEqual([{ who: kim.userId, by: P.dana.userId, state: 'waiting' }])

    expect(await give(con)).toEqual({ passed: 1, asked: 0, nobody: 0, stayed: [], more: false, removed: false })
    expect(await waiting()).toEqual([{ who: con.userId, by: P.pat.userId, state: 'waiting' }])
    // who has it already is not asked twice
    await w.t.admin`insert into rule_checks (id, org_id, project_id, document_id, rule_id, expert_user_id, wording, wording_key, evidence_key, sent_by, sent_at) select ${Bun.randomUUIDv7()}, org_id, project_id, document_id, rule_id, ${kim.userId}, wording, wording_key, evidence_key, ${P.owner.userId}, sent_at from rule_checks where project_id = ${project.id}`
    expect((await give(con)).passed).toBe(1)
    expect(await waiting()).toEqual([{ who: con.userId, by: P.pat.userId, state: 'waiting' }])
    // for nobody it waits on the home page until somebody has it
    expect((await give(null, con.userId)).nobody).toBe(1)
    expect((await waiting()).map((c) => c.who)).toEqual([null])
    expect((await people_(P.vic, projectHand(project.id))).map((p) => [p.name, p.count])).toEqual([['Con Example', 1]])
    expect((await pass(P.pat, `${projectHand(project.id, con.userId)}`, { left: true, groups: everyKindTo(P.dana, ['rule_check']) })).passed).toBe(1)
    expect((await waiting()).map((c) => c.who)).toEqual([P.dana.userId])
    expect(await people_(P.vic, projectHand(project.id))).toEqual([])
  })

  test('features, points and rules to check are passed on while somebody sends rules and reads their pages: both are done', async () => {
    const { kim, project } = await kimWithEverything()
    const done = await oneAfterTheOther(
      w,
      (theirs) => theirs`select pg_advisory_xact_lock(hashtextextended(${`specs.rule_checks:${A}`}, 0))`,
      () => pass(P.pat, projectHand(project.id, kim.userId), { groups: everyKindTo(P.dana, ['feature', 'open_point', 'rule_check']) }),
      async (theirs) => {
        await theirs`select 1 from spec_documents where project_id = ${project.id} order by id for no key update`
        await theirs`select 1 from open_points where project_id = ${project.id} order by id for no key update`
      },
    )
    expect([done.passed, done.stayed]).toEqual([3, []])
  })

  test('what the new person may not look after stays, with the reason', async () => {
    const { kim, project, all } = await kimWithEverything()
    const reasons = async (to: Person) => {
      const { stayed } = await pass(P.owner, orgHand(kim.userId), { groups: everyKindTo(to) })
      return Object.fromEntries(stayed.map((s) => [s.kind, `${s.count} ${s.reason}`]))
    }
    // no role on the project
    const eve = await reasons(P.eve)
    expect(eve).toMatchObject({ spec: '1 no_role', work_item: '2 no_role', approval_step: '2 no_role', automation: '1 no_role', term: '1 no_role', connection: '3 not_org_admin', studio_test_set: '1 not_org_admin', workspace: '1 still_member' })
    expect(Object.keys(eve).sort()).toEqual(HANDOVER_KINDS.filter((k) => !['project', 'code_finding', 'company_source', 'approval_template', 'standard', 'standard_rule', 'studio_agent', 'studio_outside_agent', 'studio_skill', 'studio_decision_table', 'deputy'].includes(k)).sort())
    // Viewer there, and view-only in the organisation
    const reader = await newMember('rita', 'viewer')
    const kim2 = await kimWithEverything()
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, kim2.project.id, reader.userId, 'viewer'), { userId: P.owner.userId })
    const { stayed } = await pass(P.owner, orgHand(kim2.kim.userId), { groups: everyKindTo(reader) })
    const rita = Object.fromEntries(stayed.map((s) => [s.kind, s.reason]))
    expect(rita).toMatchObject({ project: 'org_viewer', spec: 'role_too_low', feature: 'role_too_low', work_item: 'role_too_low', approval_step: 'role_too_low', review_request: 'may_not_approve', connection: 'not_org_admin', approval_template: 'org_viewer', company_source: 'org_viewer' })
    expect(stayed.find((s) => s.kind === 'work_item')!.project).toEqual(kim2.project)
    // nothing of what stayed changed
    expect(await stillNaming(kim.userId, all)).toContain('work_item')
    expect((await call(P.pat, 'GET', projectHand(project.id, kim.userId))).status).toBe(200)
  })

  test('a knowledge file that few people may open: only one of them gives it on, and only to one of them', async () => {
    const { kim, project, all } = await kimWithEverything()
    const file = all.knowledge_file![0]!
    await readByOnly(w.t.admin, { orgId: A, projectId: project.id, fileId: file, people: [kim.userId, P.admin.userId, P.dana.userId] })
    const files = async (who: Person) => (await thingsOf(who, kim.userId)).groups.find((g) => g.kind === 'knowledge_file')
    expect([(await files(P.admin))!.count, (await files(P.owner))!.count]).toEqual([2, 1])
    const give = (who: Person, to: Person) => pass(who, projectHand(project.id, kim.userId), { groups: [{ kind: 'knowledge_file', to: to.userId }] })
    expect((await give(P.owner, P.dana)).passed).toBe(0)
    expect(await give(P.admin, P.owner)).toMatchObject({ passed: 0, stayed: [{ kind: 'knowledge_file', count: 1, reason: 'refused' }] })
    expect((await give(P.admin, P.dana)).passed).toBe(1)
    expect((await w.t.admin`select owner_user_id::text as id from knowledge_files where id = ${file}`)[0]).toEqual({ id: P.dana.userId })
  })

  test('a project\'s Admin makes nobody its Owner', async () => {
    const { kim, all } = await kimWithEverything()
    const own = all.project![0]!
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: kim.userId, source: 'person' }, own, P.pat.userId, 'admin'), { userId: kim.userId })
    const done = await pass(P.pat, projectHand(own, kim.userId), { groups: [{ kind: 'project', to: P.pat.userId }] })
    expect(done.stayed).toEqual([{ kind: 'project', count: 1, reason: 'owners_only', project: expect.objectContaining({ id: own }) }])
    // its Owner does
    expect((await pass(kim, projectHand(own, kim.userId), { groups: [{ kind: 'project', to: P.pat.userId }] })).passed).toBe(1)
  })

  test('a project whose other Owner may only view in the organisation still needs somebody', async () => {
    const { kim, all } = await kimWithEverything()
    const own = all.project![0]!
    const reader = await newMember('vera', 'viewer')
    const projects = async () => (await thingsOf(P.owner, kim.userId)).groups.find((g) => g.kind === 'project')?.count ?? 0
    const before = await projects()
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: kim.userId, source: 'person' }, own, reader.userId, 'owner'), { userId: kim.userId })
    expect(await projects()).toBe(before)
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: kim.userId, source: 'person' }, own, P.dana.userId, 'owner'), { userId: kim.userId })
    expect(await projects()).toBe(before - 1)
  })

  test('to nobody: what can be without somebody waits on the home page, the rest stays with them', async () => {
    const { kim, project, all } = await kimWithEverything()
    const done = await pass(P.owner, orgHand(kim.userId), { groups: everyKindTo(null) })
    const needs: HandoverKind[] = ['project', 'approval_step', 'change_request', 'review_request', 'automation', 'deputy', 'approval_template', 'workspace']
    expect(done.stayed.map((s) => [s.kind, s.reason])).toEqual(HANDOVER_KINDS.filter((k) => needs.includes(k)).map((k) => [k, 'needs_somebody']))
    expect(done.nobody).toBe(sizeOf(all) - sizeOf(all, needs))
    expect((await stillNaming(kim.userId, all)).sort()).toEqual([...needs].filter((k) => k !== 'project').sort())
    expect(Object.keys(countsOf(await thingsOf(P.owner, kim.userId))).sort()).toEqual([...needs].sort())
    // everybody in the project sees how much waits, and since when; whoever may takes it
    const [waiting] = await people_(P.vic, projectHand(project.id))
    expect(waiting).toEqual({ userId: kim.userId, name: 'Kim Example', count: done.nobody - 14, since: expect.any(String) })
    const left = await thingsOf(P.owner, kim.userId, '?left=true')
    expect(left.person).toEqual({ userId: kim.userId, name: 'Kim Example', member: true })
    expect(left.groups.every((g) => g.nobody)).toBe(true)
    expect((await pass(P.pat, projectHand(project.id, kim.userId), { left: true, groups: [{ kind: 'work_item', to: P.dana.userId }, { kind: 'spec', to: P.dana.userId }] })).passed).toBe(3)
    expect((await people_(P.vic, projectHand(project.id)))[0]!.count).toBe(waiting!.count - 3)
    // taken on its own page: it waits no more
    await w.t.admin`update test_bugs set assignee_id = ${P.dana.userId} where id = ${all.bug![0]!}`
    expect((await people_(P.vic, projectHand(project.id)))[0]!.count).toBe(waiting!.count - 4)
  })

  test('two hundred things are one action: one row in the log, one in the activity, one notice', async () => {
    const kim = await newMember('kim')
    const project = await aProject([[kim, 'editor'], [P.dana, 'editor']])
    for (let i = 0; i < 200; i++) await aWorkItem(w.t.admin, { orgId: A, projectId: project.id, assignee: kim.userId, title: `Item ${i}` })
    const before = (await notices(P.dana, 'handover.passed_on')).length
    const started = performance.now()
    const done = await pass(P.owner, orgHand(kim.userId), { groups: [{ kind: 'work_item', to: P.dana.userId }] })
    const took = performance.now() - started
    expect([done.passed, done.more]).toEqual([200, false])
    expect(took).toBeLessThan(5_000)
    expect((await audited('member.work_passed_on', kim.userId)).map((r) => r.details.groups)).toEqual([[{ kind: 'work_item', to_user_id: P.dana.userId, outcome: 'passed', count: 200 }]])
    expect(await column(w.t.admin`select verb from spec_activity where project_id = ${project.id} and verb not in ('specs.project.created', 'specs.member.added')`)).toEqual(['specs.handover.passed_on'])
    expect((await notices(P.dana, 'handover.passed_on')).length).toBe(before + 1)
    expect((await column(w.t.admin`select count(*)::int from work_item_events where project_id = ${project.id} and field = 'assignee'`))[0]).toBe(200)
  })

  test('the last thing of somebody who left: the new person still reads whose it was', async () => {
    const kim = await newMember('kim')
    const project = await aProject([[kim, 'editor'], [P.dana, 'editor']])
    await aWorkItem(w.t.admin, { orgId: A, projectId: project.id, assignee: kim.userId, title: 'The only one' })
    expect((await call(P.admin, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)
    expect((await pass(P.owner, orgHand(kim.userId), { left: true, groups: [{ kind: 'work_item', to: P.dana.userId }] })).passed).toBe(1)
    expect((await notices(P.dana, 'handover.passed_on')).at(-1)!.payload).toEqual({ kind: 'passed', projectId: project.id, projectKey: project.key, personName: 'Kim Example', actorName: expect.any(String), count: 1 })
  })

  test('two at once, and the same twice: each thing goes once', async () => {
    const { kim, project, all } = await kimWithEverything()
    const body = (to: Person) => ({ groups: [{ kind: 'work_item' as const, to: to.userId }, { kind: 'bug' as const, to: to.userId }] })
    const [a, b] = await Promise.all([pass(P.owner, orgHand(kim.userId), body(P.dana)), pass(P.admin, orgHand(kim.userId), body(P.pat))])
    expect([a.passed, b.passed].sort()).toEqual([0, 3])
    const holders = await column(w.t.admin`select distinct assignee_user_id::text from work_items where id = any(${`{${all.work_item!.join(',')}}`}::uuid[])`)
    expect(holders).toEqual([a.passed === 3 ? P.dana.userId : P.pat.userId])
    expect((await pass(P.pat, projectHand(project.id, kim.userId), body(P.dana))).passed).toBe(0)
  })
})

describe('a yes first', () => {
  test('an automation is paused until the new person takes it over, and runs as them then', async () => {
    const { kim, all } = await kimWithEverything()
    const automation = `${org}/${A}/automations/${all.automation![0]!}`
    expect((await pass(P.owner, orgHand(kim.userId), { groups: [{ kind: 'automation', to: P.dana.userId }] })).asked).toBe(1)
    const waiting = (await call(P.dana, 'GET', automation)).body.automation
    expect([waiting.state, waiting.pausedReason, waiting.runAs.userId, waiting.pendingRunAs.userId, waiting.nextRunAt]).toEqual(['paused', 'run_as_left', kim.userId, P.dana.userId, null])
    expect((await call(P.owner, 'POST', `${automation}/run-now`)).body.run.skippedReason).toBe('automation_paused')
    // nobody says yes for them
    expect((await call(P.pat, 'POST', `${automation}/run-as/accept`)).status).toBeGreaterThanOrEqual(400)
    expect((await call(P.dana, 'POST', `${automation}/run-as/accept`)).status).toBe(200)
    const running = (await call(P.dana, 'GET', automation)).body.automation
    expect([running.state, running.pausedReason, running.runAs.userId, running.pendingRunAs]).toEqual(['active', null, P.dana.userId, null])
    expect(running.nextRunAt).not.toBeNull()
    expect(countsOf(await thingsOf(P.owner, kim.userId)).automation).toBeUndefined()
  })

  test('a connection is with the one who had it until the new person says yes; a no goes back, and the asker hears of it', async () => {
    const { kim, all } = await kimWithEverything()
    const alex = await newMember('alex', 'admin')
    const mine = async (who: Person) => HandoverRequests.parse((await call(who, 'GET', `${org}/${A}/handover-requests`)).body).items
    const answer = (who: Person, id: string, accept: boolean) => call(who, 'POST', `${org}/${A}/handover-requests/${id}`, { accept })
    await pass(P.owner, orgHand(kim.userId), { groups: [{ kind: 'connection', to: alex.userId }] })
    const asked = await mine(alex)
    expect(asked.map((r) => [r.kind, r.from, r.by!.userId])).toEqual(Array(3).fill(['connection', { userId: kim.userId, name: 'Kim Example' }, P.owner.userId]))
    expect(asked.map((r) => r.title)).toContain('Our key')
    // what each leads to: names alone do not say it
    expect(asked.map((r) => r.ref).sort()).toEqual(['ai', 'git:github', 'knowledge:confluence_cloud'])
    // only they answer, and see it
    expect(await mine(P.dana)).toEqual([])
    expect(refusal(await answer(P.admin, asked[0]!.id, true))).toEqual([404, 'not_found'])
    expect(refusal(await answer(P.outsider, asked[0]!.id, true))).toEqual([404, 'not_found'])
    expect([(await answer(alex, asked[0]!.id, true)).status, (await answer(alex, asked[1]!.id, false)).status]).toEqual([204, 204])
    expect(refusal(await answer(alex, asked[1]!.id, true))).toEqual([404, 'not_found'])
    expect([countsOf(await thingsOf(P.owner, alex.userId)), countsOf(await thingsOf(P.owner, kim.userId)).connection]).toEqual([{ connection: 1 }, 2])
    expect((await notices(P.owner, 'handover.passed_on')).at(-1)!.payload).toEqual({ kind: 'declined', projectId: null, projectKey: null, personName: 'Kim Example', actorName: 'Alex Example', count: 1, connectionName: asked[1]!.title })
    expect((await audited('member.handover_answered', kim.userId)).map((r) => r.details.accepted)).toEqual([true, false])
    // no admin any more: a yes would be worth nothing
    await w.t.admin`update memberships set role = 'editor' where org_id = ${A} and user_id = ${alex.userId}`
    const late = await answer(alex, asked[2]!.id, true)
    expect([...refusal(late), late.body.error.details.reason]).toEqual([409, 'conflict', 'not_org_admin'])
    // an admin who takes them says yes by it
    expect((await pass(P.admin, orgHand(kim.userId), { groups: [{ kind: 'connection', to: P.admin.userId }] }))).toMatchObject({ passed: 2, asked: 0 })
    expect(all.connection!.length).toBe(3)
  })

  test('who was asked leaves: it is with the one who had it, or nobody\'s when they left too', async () => {
    const { kim } = await kimWithEverything()
    const alex = await newMember('alex', 'admin')
    const bo = await newMember('bo', 'admin')
    const ask = (to: Person, left = false) => pass(P.owner, orgHand(kim.userId), { left, groups: [{ kind: 'connection', to: to.userId }] })
    await ask(alex)
    expect((await call(P.owner, 'DELETE', `${org}/${A}/members/${alex.userId}`)).status).toBe(204)
    expect((await thingsOf(P.owner, kim.userId)).groups.find((g) => g.kind === 'connection')!.items.map((i) => i.asked)).toEqual([null, null, null])
    await ask(bo)
    // Kim leaves meanwhile: Bo still can say yes
    expect((await call(P.owner, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)
    const left = (await thingsOf(P.owner, kim.userId)).groups.find((g) => g.kind === 'connection')!
    expect(left.items.map((i) => i.asked?.userId)).toEqual([bo.userId, bo.userId, bo.userId])
    const [request] = HandoverRequests.parse((await call(bo, 'GET', `${org}/${A}/handover-requests`)).body).items
    expect((await call(bo, 'POST', `${org}/${A}/handover-requests/${request!.id}`, { accept: true })).status).toBe(204)
    expect((await call(P.owner, 'DELETE', `${org}/${A}/members/${bo.userId}`)).status).toBe(204)
    expect(countsOf(await thingsOf(P.owner, kim.userId)).connection).toBe(2)
    expect(countsOf(await thingsOf(P.owner, bo.userId))).toEqual({ connection: 1 })
  })
})

/** What waits in a project after everything in it was left: everything but what is of the organisation. */
const orgWide = new Set<HandoverKind>(['code_finding', 'company_source', 'approval_template', 'standard', 'standard_rule', 'studio_agent', 'studio_outside_agent', 'studio_skill', 'studio_decision_table', 'studio_test_set', 'connection', 'workspace', 'deputy'])
const ownProject: HandoverKind = 'project'
/** That nobody answers for these, Studio tells by itself, those who see them (LIB-1). */
const TOLD_IN_STUDIO: HandoverKind[] = ['studio_agent', 'studio_outside_agent']
const ofProject = HANDOVER_KINDS.filter((k) => !orgWide.has(k) && k !== ownProject)
const inProject = (all: Everything) => sizeOf(all, ofProject) - 2 // one of the two terms and of the two files is the organisation's

describe('somebody is taken off one project', () => {
  const member = (project: { id: string }, who: Person) => `${org}/${A}/spec-projects/${project.id}/members/${who.userId}`
  const waitsIn = async (project: { id: string }) => (await people_(P.vic, projectHand(project.id)))[0]?.count ?? 0
  const thingsIn = async (project: { id: string }, who: Person, query = ''): Promise<HandoverThings> => {
    const res = await call(P.pat, 'GET', `${projectHand(project.id, who.userId)}${query}`)
    expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
    return HandoverThings.parse(res.body)
  }
  const ofIt = (all: Everything) => ({ ...Object.fromEntries(ofProject.flatMap((k) => (all[k] ? [[k, all[k]!.length]] : []))), term: 1, knowledge_file: 1 })

  test('without a word: what they looked after there waits, its Owners and Admins are told, and it is passed on whole; the rest stays theirs', async () => {
    const { kim, project, all } = await kimWithEverything()
    const other = await aProject([[kim, 'editor']])
    const elsewhere = await aWorkItem(w.t.admin, { orgId: A, projectId: other.id, assignee: kim.userId })
    await tellOwners()
    const dana = (await notices(P.dana, 'handover.left')).length
    expect((await call(P.pat, 'DELETE', member(project, kim))).status).toBe(204)
    const things = await thingsIn(project, kim)
    expect(things.person).toEqual({ userId: kim.userId, name: 'Kim Example', member: false })
    expect(countsOf(things)).toEqual(ofIt(all))
    expect(await waitsIn(project)).toBe(inProject(all))

    await tellOwners()
    await tellOwners()
    expect((await notices(P.pat, 'handover.left')).at(-1)!.payload).toEqual({ projectId: project.id, projectKey: project.key, personName: 'Kim Example', count: inProject(all) })
    expect((await notices(P.dana, 'handover.left')).length).toBe(dana)

    // nothing waits for them there: no policy and no request names them, no open item is theirs
    const naming = await stillNaming(kim.userId, all)
    for (const kind of ['approval_step', 'review_request', 'work_item'] as const) expect(naming).not.toContain(kind)
    // what is of the organisation, and of another project, is theirs as before
    const theirs = await thingsOf(P.owner, kim.userId)
    expect(theirs.person.member).toBe(true)
    expect(countsOf(theirs)).toMatchObject({ workspace: 1, connection: 3, standard: all.standard!.length })
    expect(await column(w.t.admin`select assignee_user_id::text from work_items where id = ${elsewhere}`)).toEqual([kim.userId])
    expect(await people_(P.owner, projectHand(other.id))).toEqual([])

    const done = await pass(P.pat, projectHand(project.id, kim.userId), { groups: everyKindTo(P.owner, ofProject) })
    expect([done.passed + done.asked, done.stayed, done.removed]).toEqual([inProject(all), [], false])
    // the automation waits for the owner's yes
    expect(await waitsIn(project)).toBe(1)
  })

  test('with passing on, in one action: who takes what is decided at once, and nobody is told of it', async () => {
    const { kim, project, all } = await kimWithEverything()
    await tellOwners()
    const before = (await notices(P.pat, 'handover.left')).length
    const nobody: HandoverKind[] = ['bug', 'approval_step']
    const done = await pass(P.pat, projectHand(project.id, kim.userId), { groups: ofProject.map((kind) => ({ kind, to: nobody.includes(kind) ? null : P.owner.userId })), remove: true })
    expect(done).toEqual({ passed: inProject(all) - sizeOf(all, nobody) - 1, asked: 1, nobody: sizeOf(all, nobody), stayed: [], more: false, removed: true })
    expect((await call(kim, 'GET', `${org}/${A}/spec-projects/${project.id}`)).status).toBe(404)
    expect(countsOf(await thingsIn(project, kim))).toEqual({ approval_step: all.approval_step!.length, bug: 1, automation: 1 })
    expect(await column(w.t.admin`select count(*)::int from memberships where org_id = ${A} and user_id = ${kim.userId}`)).toEqual([1])
    await tellOwners()
    expect((await notices(P.pat, 'handover.left')).length).toBe(before)
    // a second press finds nobody to remove
    expect(refusal(await call(P.pat, 'POST', projectHand(project.id, kim.userId), { groups: [], remove: true }))).toEqual([404, 'not_found'])
  })

  test('nothing to give on; the last Owner; who may not: removed or not at all', async () => {
    const [nora, kim] = [await newMember('nora'), await newMember('kim')]
    const project = await aProject([[nora, 'viewer'], [kim, 'owner'], [P.pat, 'admin']])
    expect(await pass(P.owner, projectHand(project.id, nora.userId), { groups: [], remove: true })).toEqual({ passed: 0, asked: 0, nobody: 0, stayed: [], more: false, removed: true })
    expect(await column(w.t.admin`select count(*)::int from handover_things where project_id = ${project.id}`)).toEqual([0])
    // an Admin removes no Owner, and nothing of what was to be passed on is
    const item = await aWorkItem(w.t.admin, { orgId: A, projectId: project.id, assignee: kim.userId })
    const give = { groups: [{ kind: 'work_item', to: P.pat.userId }], remove: true }
    const refused = await call(P.pat, 'POST', projectHand(project.id, kim.userId), give)
    expect(refused.status).toBe(403)
    // the last Owner stays, whoever asks
    await w.t.admin`delete from spec_project_members where project_id = ${project.id} and user_id = ${P.owner.userId}`
    expect(refusal(await call(P.owner, 'POST', projectHand(project.id, kim.userId), give))).toEqual([409, 'last_owner'])
    expect(refusal(await call(P.owner, 'DELETE', member(project, kim)))).toEqual([409, 'last_owner'])
    expect(await column(w.t.admin`select assignee_user_id::text from work_items where id = ${item}`)).toEqual([kim.userId])
    expect(await column(w.t.admin`select count(*)::int from handover_things where project_id = ${project.id}`)).toEqual([0])
    // somebody of another organisation, and a member without the right
    expect((await call(P.outsider, 'POST', projectHand(project.id, kim.userId), give)).status).toBe(404)
    expect((await call(nora, 'POST', projectHand(project.id, kim.userId), give)).status).toBe(404)
  })

  test('what the organisation still lets them do there stays with them', async () => {
    const { kim, project, all } = await kimWithEverything()
    // an admin of the organisation has every project
    await w.t.admin`update memberships set role = 'admin' where org_id = ${A} and user_id = ${kim.userId}`
    expect((await call(P.owner, 'DELETE', member(project, kim))).status).toBe(204)
    expect(await waitsIn(project)).toBe(0)
    expect(await stillNaming(kim.userId, all)).toEqual(expect.arrayContaining(['work_item', 'approval_step', 'review_request', 'automation']))
    // a project open to all: they can still look at it, so what only needs that is theirs
    await call(P.owner, 'PUT', member(project, kim), { role: 'editor', was: null })
    await w.t.admin`update memberships set role = 'editor' where org_id = ${A} and user_id = ${kim.userId}`
    await w.t.admin`update spec_projects set visibility = 'organisation' where id = ${project.id}`
    expect((await call(P.owner, 'DELETE', member(project, kim))).status).toBe(204)
    const waits = countsOf(await thingsIn(project, kim, '?left=true'))
    expect<unknown>([waits.work_item, waits.bug, waits.approval_step, waits.open_point, waits.automation]).toEqual([2, 1, all.approval_step!.length, undefined, undefined])
    expect((await thingsIn(project, kim)).person.member).toBe(true)
  })

  test('back on it: what still names them is theirs again, what was taken from them waits', async () => {
    const { kim, project, all } = await kimWithEverything()
    await call(P.pat, 'DELETE', member(project, kim))
    expect((await call(P.pat, 'PUT', member(project, kim), { role: 'editor', was: null })).status).toBe(200)
    const waits = countsOf(await thingsIn(project, kim, '?left=true'))
    expect<unknown>([waits.open_point, waits.bug, waits.term]).toEqual([undefined, undefined, undefined])
    expect<unknown>([waits.work_item, waits.approval_step, waits.spec]).toEqual([all.work_item!.length, all.approval_step!.length, 1])
    // and they can take it themselves, from whoever may pass it on
    const back = await pass(P.pat, projectHand(project.id, kim.userId), { left: true, groups: everyKindTo(kim, ['work_item', 'approval_step', 'spec']) })
    expect([back.passed, back.stayed]).toEqual([sizeOf(all, ['work_item', 'approval_step', 'spec']), []])
  })

  test('a lower role: what it does not let them look after waits, and is theirs again with the old one', async () => {
    const { kim, project, all } = await kimWithEverything()
    expect((await call(P.pat, 'PUT', member(project, kim), { role: 'viewer', was: 'editor' })).status).toBe(200)
    const waits = countsOf(await thingsIn(project, kim, '?left=true'))
    expect<unknown>([waits.work_item, waits.bug, waits.approval_step, waits.open_point, waits.term, waits.automation]).toEqual([2, 1, all.approval_step!.length, undefined, undefined, undefined])
    expect((await thingsIn(project, kim)).person.member).toBe(true)
    expect(await waitsIn(project)).toBeGreaterThan(0)
    expect((await call(P.pat, 'PUT', member(project, kim), { role: 'editor', was: 'viewer' })).status).toBe(200)
    const again = countsOf(await thingsIn(project, kim, '?left=true'))
    expect<unknown>([again.work_item, again.bug, again.approval_step]).toEqual([undefined, undefined, undefined])
  })

  test('then out of the organisation: everything waits once, by project and by the organisation', async () => {
    const { kim, project, all } = await kimWithEverything()
    await call(P.pat, 'DELETE', member(project, kim))
    expect((await call(P.owner, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)
    expect(countsOf(await thingsOf(P.owner, kim.userId))).toEqual(expected(all))
    expect(await waitsIn(project)).toBe(inProject(all))
  })

  test.each([['all in one moment', 0, 0, 0], ['who passes on came first', 0, 15, 30], ['who gets it all came first', 15, 0, 30]] as const)('two at once: removed once, each thing goes once (%s)', async (_order, pat, owner, removes) => {
    const { kim, project, all } = await kimWithEverything()
    const body = { groups: everyKindTo(P.owner, ofProject), remove: true }
    const wait = (ms: number, f: () => ReturnType<typeof call>) => new Promise((r) => setTimeout(r, ms)).then(f)
    const answers = await Promise.all([wait(pat, () => call(P.pat, 'POST', projectHand(project.id, kim.userId), body)), wait(owner, () => call(P.owner, 'POST', projectHand(project.id, kim.userId), body)), wait(removes, () => call(P.owner, 'DELETE', member(project, kim)))])
    expect(answers.filter((a) => a.status < 300).length).toBe(1)
    for (const a of answers) if (a.status >= 300) expect(refusal(a)).toEqual([404, 'not_found'])
    expect(await column(w.t.admin`select count(*)::int from spec_activity where project_id = ${project.id} and verb = 'specs.member.removed'`)).toEqual([1])
    const [open] = (await w.t.admin`select count(*)::int as n from handover_things where project_id = ${project.id} and state <> 'kept'`) as [{ n: number }]
    // who was first: Pat passes all on but the automation, which waits for the Owner's yes; the Owner took it, which is that yes; or all of it left
    const first = answers.findIndex((a) => a.status < 300)
    expect({ first, open: open.n }).toEqual({ first, open: [1, 0, inProject(all)][first]! })
  })

  test('the kill switch: they are removed as before, and nothing is written down', async () => {
    const { kim, project } = await kimWithEverything()
    expect(refusal(await off.call(P.pat, 'POST', projectHand(project.id, kim.userId), { groups: [], remove: true }))).toEqual([403, 'feature_disabled'])
    expect((await off.call(P.pat, 'DELETE', member(project, kim))).status).toBe(204)
    expect(await column(w.t.admin`select count(*)::int from handover_things where project_id = ${project.id}`)).toEqual([0])
  })
})

describe('somebody leaves', () => {
  async function left(kim: Person, all: Everything): Promise<HandoverThings> {
    const things = await thingsOf(P.owner, kim.userId)
    expect(things.person).toEqual({ userId: kim.userId, name: 'Kim Example', member: false })
    expect(countsOf(things)).toEqual(expected(all))
    return things
  }

  test('removed by an admin, without a word: everything waits, by its Owners and on the home page, and is passed on whole', async () => {
    const { kim, project, all } = await kimWithEverything()
    await tellOwners()
    const before = { owner: (await notices(P.owner, 'handover.left')).length, dana: (await notices(P.dana, 'handover.left')).length }
    expect((await call(P.admin, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)
    // the approvals and the request forgot them, the list did not
    await left(kim, all)
    expect(await stillNaming(kim.userId, all)).not.toContain('approval_step')
    const [waiting] = await people_(P.vic, projectHand(project.id))
    expect(waiting).toEqual({ userId: kim.userId, name: 'Kim Example', count: inProject(all), since: expect.any(String) })

    await tellOwners()
    await tellOwners()
    // Olga owns the project and the organisation: one notice for each, and one for Kim's own project, which has nobody else
    const told = (await notices(P.owner, 'handover.left')).slice(before.owner).map((n) => n.payload)
    expect(told.length).toBe(3)
    expect(told).toContainEqual({ projectId: project.id, projectKey: project.key, personName: 'Kim Example', count: inProject(all) })
    expect(told).toContainEqual({ projectId: null, projectKey: null, personName: 'Kim Example', count: sizeOf(all) - inProject(all) - 1 - sizeOf(all, TOLD_IN_STUDIO) })
    expect((await notices(P.pat, 'handover.left')).at(-1)!.payload).toEqual({ projectId: project.id, projectKey: project.key, personName: 'Kim Example', count: inProject(all) })
    expect((await notices(P.dana, 'handover.left')).length).toBe(before.dana)

    // everything to one person, the workspace too now
    const alex = await newMember('alex', 'admin')
    const done = await pass(P.owner, orgHand(kim.userId), { groups: everyKindTo(alex) })
    expect(done).toEqual({ passed: sizeOf(all) - 4, asked: 4, nobody: 0, stayed: [], more: false, removed: false })
    expect(await stillNaming(kim.userId, all)).toEqual(['automation'])
    expect(countsOf(await thingsOf(P.owner, kim.userId))).toEqual({ automation: 1, connection: 3 })
    // the step they stood in has the new person, beside the other
    const [spec] = (await w.t.admin`select approval_steps as steps from specs where id = ${all.approval_step![0]!}`) as Array<{ steps: any }>
    expect(spec!.steps.steps.map((s: { approvers: string[] }) => [...s.approvers].sort())).toEqual([[alex.userId, P.dana.userId].sort(), [P.dana.userId]])
    expect(await column(w.t.admin`select requested_of::text from spec_review_requests where spec_id = ${all.review_request![0]!.split(':')[0]!} and closed_at is null`)).toEqual([`{${alex.userId}}`])
    expect(await column(w.t.admin`select user_id::text from workspace_access where workspace_id = ${all.workspace![0]!} and role = 'owner'`)).toEqual([alex.userId])
    expect((await call(P.pat, 'GET', projectHand(project.id))).body.items[0].count).toBe(1)
  })

  test('removed with passing on, in one action: the rest waits on the home page, and nobody is told of what was decided', async () => {
    const { kim, project, all } = await kimWithEverything()
    const alex = await newMember('alex', 'admin')
    const before = (await notices(P.pat, 'handover.left')).length
    const nobody: HandoverKind[] = ['bug', 'automation', 'approval_step']
    const groups = HANDOVER_KINDS.map((kind) => ({ kind, to: nobody.includes(kind) ? null : alex.userId }))
    const done = await pass(P.owner, orgHand(kim.userId), { groups, remove: true })
    expect(done).toEqual({ passed: sizeOf(all) - sizeOf(all, nobody) - 3, asked: 3, nobody: sizeOf(all, nobody), stayed: [], more: false, removed: true })
    expect(await column(w.t.admin`select count(*)::int from memberships where org_id = ${A} and user_id = ${kim.userId}`)).toEqual([0])
    expect(countsOf(await thingsOf(P.owner, kim.userId))).toEqual({ approval_step: 2, bug: 1, automation: 1, connection: 3 })
    expect((await people_(P.vic, projectHand(project.id)))[0]!.count).toBe(4)
    expect((await audited('member.work_passed_on', kim.userId)).map((r) => r.details.removed)).toEqual([true])
    await tellOwners()
    expect((await notices(P.pat, 'handover.left')).length).toBe(before)
  })

  test('with nothing to give on, and as the last owner: removed or not at all', async () => {
    const nora = await newMember('nora')
    expect(await pass(P.owner, orgHand(nora.userId), { groups: [], remove: true })).toEqual({ passed: 0, asked: 0, nobody: 0, stayed: [], more: false, removed: true })
    expect(refusal(await call(P.owner, 'POST', orgHand(nora.userId), { groups: [], remove: true }))).toEqual([404, 'not_found'])
    // an admin removes no owner: nothing of what was to be passed on is
    const { kim, all } = await kimWithEverything()
    await w.t.admin`update memberships set role = 'owner' where org_id = ${A} and user_id = ${kim.userId}`
    expect(refusal(await call(P.admin, 'POST', orgHand(kim.userId), { groups: [{ kind: 'work_item', to: P.dana.userId }], remove: true }))).toEqual([403, 'forbidden'])
    expect(await stillNaming(kim.userId, all)).toContain('work_item')
  })

  test('by themselves', async () => {
    const { kim, project, all } = await kimWithEverything()
    expect((await call(kim, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)
    await left(kim, all)
    await tellOwners()
    expect((await notices(P.pat, 'handover.left')).at(-1)!.payload).toEqual({ projectId: project.id, projectKey: project.key, personName: 'Kim Example', count: inProject(all) })
  })

  test('by the system, as single sign-on does when the company\'s directory drops them: the same task', async () => {
    const { kim, project, all } = await kimWithEverything()
    const store = new OrgStore(w.t.db, () => w.clock.now, w.deps.config.orgs, w.deps.auditSink)
    const system = { userId: kim.userId, requestId: null, ip: null, userAgent: null, auditActor: { type: 'system' as const, id: 'sso' } }
    await w.t.db.withOrg(A, (tx) => store.removeMember(tx, system, 'editor', kim.userId))
    await left(kim, all)
    await tellOwners()
    expect((await notices(P.pat, 'handover.left')).at(-1)!.payload).toEqual({ projectId: project.id, projectKey: project.key, personName: 'Kim Example', count: inProject(all) })
  })

  test('with their account: it is left by an account that is gone, without the name', async () => {
    const { kim, project, all } = await kimWithEverything()
    const request = { id: Bun.randomUUIDv7(), subjectType: 'user', subjectId: kim.userId, subjectOrgId: null, steps: {} }
    const ctx = { request, deps: { ...w.deps, db: w.t.db, config: w.deps.config }, log: w.deps.logger, now: new Date(w.clock.now) } as unknown as DeletionStepContext
    const steps = Object.fromEntries(stepsFor('user').map((s) => [s.name, s.run]))
    await steps.memberships!(ctx)
    await steps.authors!(ctx)
    await w.t.admin`delete from workspaces where owner_user_id = ${kim.userId}`
    await w.t.admin`delete from users where id = ${kim.userId}`
    const people = await people_(P.owner, `${org}/${A}/handover`)
    const gone = people.find((p) => p.userId === null)!
    // the deletion gave Kim's own project to the organisation's owner
    expect([gone.name, gone.count]).toEqual([null, sizeOf(all) - 2])
    expect(await column(w.t.admin`select count(*)::int from handover_things where org_id = ${A} and from_user_id is null and from_name is not null`)).toEqual([0])
    expect(refusal(await call(P.owner, 'GET', orgHand(kim.userId)))).toEqual([404, 'not_found'])
    const done = await pass(P.pat, projectHand(project.id, 'deleted'), { groups: everyKindTo(P.owner) })
    expect([done.passed, done.asked, done.stayed]).toEqual([inProject(all) - 1, 1, []])
  })

  test('with their account, from the moment it is deleted: a week before the membership ends everything waits, and its people are told once', async () => {
    const { kim, project, all } = await kimWithEverything()
    const own = await aProject([[kim, 'owner']])
    await tellOwners()
    const before = (await notices(P.pat, 'handover.left')).length
    expect((await call(kim, 'DELETE', '/api/v1/me')).status).toBe(202)
    expect(await column(w.t.admin`select count(*)::int from memberships where org_id = ${A} and user_id = ${kim.userId}`)).toEqual([1])

    const things = await thingsOf(P.owner, kim.userId)
    expect(things.person).toEqual({ userId: kim.userId, name: 'Kim Example', member: false })
    expect(countsOf(things)).toEqual(expected(all))
    expect((await people_(P.vic, projectHand(project.id)))[0]).toMatchObject({ userId: kim.userId, name: 'Kim Example', count: inProject(all) })
    await tellOwners()
    expect((await notices(P.pat, 'handover.left')).slice(before).map((n) => n.payload)).toEqual([{ projectId: project.id, projectKey: project.key, personName: 'Kim Example', count: inProject(all) }])

    // the lists say so, and nobody can give them anything any more
    const inOrg = (await call(P.dana, 'GET', `${org}/${A}/members?q=kim&limit=100`)).body.items as Array<{ userId: string; accountDeleted?: boolean }>
    expect(inOrg.filter((m) => m.accountDeleted).map((m) => m.userId)).toContain(kim.userId)
    const onProject = (await call(P.vic, 'GET', `${org}/${A}/spec-projects/${project.id}/members`)).body.items as Array<{ userId: string; accountDeleted?: boolean }>
    expect(onProject.filter((m) => m.accountDeleted).map((m) => m.userId)).toEqual([kim.userId])
    const item = await call(P.vic, 'GET', `${org}/${A}/work-items/${all.work_item![0]!}`)
    expect(item.body.item ?? item.body).toMatchObject({ assigneeId: kim.userId, assigneeFormer: true })
    expect(refusal(await call(P.pat, 'POST', projectHand(project.id, P.dana.userId), { groups: [{ kind: 'work_item', to: kim.userId }] }))[0]).not.toBe(200)
    expect(refusal(await call(P.owner, 'PUT', `${org}/${A}/spec-projects/${project.id}/members/${kim.userId}`, { role: 'admin', was: 'editor' }))).toEqual([422, 'not_org_member'])
    // an Owner who cannot come is none: the other one stays
    expect(refusal(await call(P.owner, 'DELETE', `${org}/${A}/spec-projects/${own.id}/members/${P.owner.userId}`))).toEqual([409, 'last_owner'])

    // part of it is taken; seven days later the membership ends, and nobody is told again
    const [bugs] = [sizeOf(all, ['bug'])]
    await pass(P.pat, projectHand(project.id, kim.userId), { groups: [{ kind: 'bug', to: P.dana.userId }] })
    const request = { id: Bun.randomUUIDv7(), subjectType: 'user', subjectId: kim.userId, subjectOrgId: null, steps: {} }
    const ctx = { request, deps: { ...w.deps, db: w.t.db, config: w.deps.config }, log: w.deps.logger, now: new Date(w.clock.now + 7 * 86_400_000) } as unknown as DeletionStepContext
    await Object.fromEntries(stepsFor('user').map((s) => [s.name, s.run])).memberships!(ctx)
    await tellOwners()
    expect((await notices(P.pat, 'handover.left')).length).toBe(before + 1)
    expect((await people_(P.vic, projectHand(project.id)))[0]).toMatchObject({ userId: kim.userId, count: inProject(all) - bugs })
  })

  test('with a deleted account they can be removed at once, from a project and from the organisation, with passing on and without', async () => {
    const { kim, project, all } = await kimWithEverything()
    expect((await call(kim, 'DELETE', '/api/v1/me')).status).toBe(202)
    const waiting = countsOf(await thingsOf(P.owner, kim.userId))
    const off = await pass(P.pat, projectHand(project.id, kim.userId), { groups: [{ kind: 'work_item', to: P.dana.userId }, { kind: 'bug', to: null }], remove: true })
    expect([off.removed, off.passed, off.stayed]).toEqual([true, all.work_item!.length, []])
    expect((await call(P.pat, 'GET', `${org}/${A}/spec-projects/${project.id}/members`)).body.items.map((m: { userId: string }) => m.userId)).not.toContain(kim.userId)
    const { work_item: _taken, ...rest } = waiting
    expect(countsOf(await thingsOf(P.owner, kim.userId))).toEqual(rest)
    // an owner decides about an owner here too, and the workspace goes with the removal
    await w.t.admin`update memberships set role = 'owner' where org_id = ${A} and user_id = ${kim.userId}`
    expect(refusal(await call(P.admin, 'POST', orgHand(kim.userId), { groups: [], remove: true }))).toEqual([403, 'forbidden'])
    const out = await pass(P.owner, orgHand(kim.userId), { groups: [{ kind: 'workspace', to: P.owner.userId }], remove: true })
    expect([out.removed, out.passed]).toEqual([true, 1])
    const { workspace: _given, ...waits } = rest
    expect(countsOf(await thingsOf(P.owner, kim.userId))).toEqual(waits)
    expect(refusal(await call(P.owner, 'POST', orgHand(kim.userId), { groups: [], remove: true }))).toEqual([404, 'not_found'])

    // somebody who looked after nothing: an empty list, and gone
    const nora = await newMember('nora')
    expect((await call(nora, 'DELETE', '/api/v1/me')).status).toBe(202)
    expect((await thingsOf(P.owner, nora.userId)).groups).toEqual([])
    expect((await call(P.owner, 'DELETE', `${org}/${A}/members/${nora.userId}`)).status).toBe(204)
    expect(refusal(await call(P.owner, 'GET', orgHand(nora.userId)))).toEqual([404, 'not_found'])
  })

  test('support brings the account back: what nobody took is theirs again, and what was taken stays taken', async () => {
    const { kim, project, all } = await kimWithEverything()
    await tellOwners()
    expect((await call(kim, 'DELETE', '/api/v1/me')).status).toBe(202)
    await pass(P.pat, projectHand(project.id, kim.userId), { groups: [{ kind: 'work_item', to: P.dana.userId }] })
    const [{ email }] = (await w.t.admin`select primary_email::text as email from users where id = ${kim.userId}`) as [{ email: string }]
    expect((await adminRestoreUser({ ...w.deps, db: w.t.db } as never, email, { reason: 'SUP-1', operator: 'ops@nexgile.test' })).kind).toBe('restored')
    const { work_item: taken, ...rest } = expected(all)
    expect(taken).toBeGreaterThan(0)
    const back = await thingsOf(P.owner, kim.userId)
    expect(back.person.member).toBe(true)
    expect(countsOf(back)).toEqual(rest)
    expect(await people_(P.vic, projectHand(project.id))).toEqual([])
    // the notice that was not sent yet names nothing any more
    const before = (await notices(P.pat, 'handover.left')).length
    await tellOwners()
    expect((await notices(P.pat, 'handover.left')).length).toBe(before)
  })

  test('back again: what they left stays left, and what still names them is theirs with their role on the project', async () => {
    const { kim, project, all } = await kimWithEverything()
    await call(P.owner, 'DELETE', `${org}/${A}/members/${kim.userId}`)
    await addMember(w, A, kim, 'editor')
    // in the organisation and not on the project: they can open none of it yet
    expect(countsOf(await thingsOf(P.owner, kim.userId, '?left=true')).work_item).toBe(2)
    expect((await call(P.owner, 'PUT', `${org}/${A}/spec-projects/${project.id}/members/${kim.userId}`, { role: 'editor', was: null })).status).toBe(200)
    expect((await thingsOf(P.owner, kim.userId)).person.member).toBe(true)
    const again = countsOf(await thingsOf(P.owner, kim.userId))
    expect(again.work_item).toBe(2)
    expect(again.spec).toBeUndefined()
    const waits = countsOf(await thingsOf(P.owner, kim.userId, '?left=true'))
    expect<unknown>([waits.spec, waits.approval_step, waits.work_item]).toEqual([1, all.approval_step!.length, undefined])
  })

  test('their roles on the projects end too, so an invitation later starts without them; the last Owner is one until the project is passed on', async () => {
    const kim = await newMember('kim')
    const [editing, owning] = [await aProject([[kim, 'editor']]), await aProject([[kim, 'owner']])]
    const alone = await aProject([[kim, 'owner']])
    await w.t.admin`delete from spec_project_members where project_id = ${alone.id} and user_id = ${P.owner.userId}`
    const roles = async () => (await w.t.admin`select project_id::text as id, role from spec_project_members where user_id = ${kim.userId} order by project_id`).map((r: { id: string; role: string }) => [r.id, r.role])
    expect(await roles()).toEqual([[editing.id, 'editor'], [owning.id, 'owner'], [alone.id, 'owner']])
    expect((await call(P.admin, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)
    expect(await roles()).toEqual([[alone.id, 'owner']])
    expect(await column(w.t.admin`select object_id::text from spec_activity where project_id = ${editing.id} and verb = 'specs.member.removed'`)).toEqual([kim.userId])

    await addMember(w, A, kim, 'editor')
    expect((await call(kim, 'GET', `${org}/${A}/spec-projects/${editing.id}`)).status).toBe(404)
    expect((await call(kim, 'GET', `${org}/${A}/spec-projects/${owning.id}`)).status).toBe(404)
    expect((await call(P.admin, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)

    expect((await pass(P.owner, orgHand(kim.userId), { left: true, groups: [{ kind: 'project', to: P.dana.userId }] })).passed).toBe(1)
    expect(await roles()).toEqual([])
    expect(await column(w.t.admin`select user_id::text from spec_project_members where project_id = ${alone.id}`)).toEqual([P.dana.userId])
  })

  test('what was open to them by name closes with their membership: somebody invited again a month later does not see it in silence', async () => {
    const [kim, alex, nora] = [await newMember('kim'), await newMember('alex'), await newMember('nora')]
    const project = await aProject([[nora, 'editor'], [P.pat, 'admin']])
    const doc = (await aSpec(w.t.admin, { orgId: A, projectId: project.id })).documentId
    // a document shared with both, a security finding and a contract kept to named people, Kim among them
    for (const who of [kim, alex]) expect((await call(P.owner, 'PUT', `${org}/${A}/documents/${doc}/shares/${who.userId}`, { role: 'commenter' })).status).toBe(200)
    expect((await call(kim, 'GET', `${org}/${A}/shared-documents/${doc}`)).status).toBe(200)
    const [finding, list] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const at = new Date(w.clock.now)
    await w.t.admin`insert into restricted_findings (id, org_id, project_id, title, description, kind, severity, evidence, last_reported_at, created_at, updated_at)
      values (${finding}, ${A}, ${project.id}, 'Refunds are not checked', 'Anybody can refund.', 'access_check', 'high', ${JSON.stringify([{ repository: null, path: 'src/refund.ts', startLine: 1, endLine: 2, place: null }])}::text::jsonb, ${at}, ${at}, ${at})`
    await w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited) values (${list}, ${A}, ${project.id}, 'Contract', 'contract', true)`
    for (const who of [kim, nora]) {
      await w.t.admin`insert into restricted_finding_people (org_id, finding_id, user_id, via, created_at) values (${A}, ${finding}, ${who.userId}, 'added', ${at})`
      await w.t.admin`insert into demand_list_members (org_id, list_id, user_id) values (${A}, ${list}, ${who.userId})`
    }
    const open = async (who: Person) => {
      const [r] = await w.t.admin`select (select count(*)::int from spec_document_shares where org_id = ${A} and user_id = ${who.userId}) as shares,
        (select count(*)::int from restricted_finding_people where org_id = ${A} and user_id = ${who.userId}) as findings, (select count(*)::int from demand_list_members where org_id = ${A} and user_id = ${who.userId}) as lists`
      return [r.shares, r.findings, r.lists]
    }
    expect([await open(kim), await open(nora), await open(alex)]).toEqual([[1, 1, 1], [0, 1, 1], [1, 0, 0]])

    // the Owner who removes Kim is on neither list
    expect((await call(P.owner, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)
    expect([await open(kim), await open(nora), await open(alex)]).toEqual([[0, 0, 0], [0, 1, 1], [1, 0, 0]])
    // written down as if each was taken back, by whoever removed them; a project's activity says nothing of the finding
    const audited = await w.t.admin`select action, actor_id::text as by, details from audit_events where org_id = ${A} and action = any(${'{specs.document.unshared,specs.finding.person_removed,specs.demand_list.people_changed}'}::text[]) and details::text like ${`%${project.id}%`} order by action`
    expect(audited).toEqual([
      { action: 'specs.demand_list.people_changed', by: P.owner.userId, details: expect.objectContaining({ project_id: project.id, is_limited: true, people: 1, added: 0, removed: 1 }) },
      { action: 'specs.document.unshared', by: P.owner.userId, details: expect.objectContaining({ document_id: doc, role: 'commenter' }) },
      { action: 'specs.finding.person_removed', by: P.owner.userId, details: expect.objectContaining({ findingId: finding, userId: kim.userId }) },
    ])
    const verbs = await column(w.t.admin`select verb from spec_activity where project_id = ${project.id} and data::text not like '%role_changed%' order by verb`)
    expect(verbs.filter((v) => String(v).includes('finding'))).toEqual([])
    expect(verbs).toEqual(expect.arrayContaining(['specs.document.unshared', 'specs.demand_list.people_changed']))

    // back a month later: nothing of it is open again, and it can be shared anew
    await addMember(w, A, kim, 'editor')
    expect((await call(kim, 'GET', `${org}/${A}/shared-documents`)).body.items).toEqual([])
    for (const path of [`shared-documents/${doc}`, `documents/${doc}`, `security-findings/${finding}`]) expect((await call(kim, 'GET', `${org}/${A}/${path}`)).status).toBe(404)
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, project.id, kim.userId, 'editor'), { userId: P.owner.userId })
    expect((await call(kim, 'GET', `${org}/${A}/security-findings/${finding}`)).status).toBe(404)
    expect((await call(nora, 'GET', `${org}/${A}/security-findings/${finding}`)).status).toBe(200)
  })

  test('a change request that waits for them goes on with somebody else: the new person decides in it, and what was decided stays', async () => {
    const [kim, alex, vera] = [await newMember('kim'), await newMember('alex'), await newMember('vera', 'viewer')]
    const project = await aProject([[kim, 'editor'], [alex, 'editor'], [P.dana, 'editor'], [vera, 'viewer'], [P.pat, 'admin']])
    const step = (id: string, approvers: Person[], required = 1, order = 1) => ({ id, name: id, order, approvers: approvers.map((p) => p.userId), approverRoles: [], required })
    const request = (...steps: Array<ReturnType<typeof step>>) => aChangeRequest(w.t.admin, { orgId: A, projectId: project.id, rule: JSON.stringify({ steps, allowSamePerson: false }), title: 'Pay by invoice' })
    const one = await request(step('team', [P.dana]), step('business', [kim], 1, 2))
    const both = await request(step('team', [P.dana, kim], 2))
    const at = async (id: string) => `${org}/${A}/spec-projects/${project.id}/change-requests/${(await column(w.t.admin`select number from change_requests where id = ${id}`))[0]}`
    const decide = async (who: Person, id: string) => call(who, 'POST', `${await at(id)}/decisions`, { decision: 'accepted', reason: 'It pays off.', version: 1 })
    expect((await decide(P.dana, one)).body).toMatchObject({ request: { state: 'in_review' } })
    expect((await call(P.admin, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)

    const waits = async () => (await thingsOf(P.owner, kim.userId)).groups.map((g) => [g.kind, g.items.map((i) => i.id).sort()])
    expect(await waits()).toEqual([['change_request', [one, both].sort()]])
    expect((await people_(vera, projectHand(project.id))).map((p) => [p.name, p.count])).toEqual([['Kim Example', 2]])
    const give = (to: Person) => pass(P.pat, projectHand(project.id, kim.userId), { groups: [{ kind: 'change_request', to: to.userId }] })
    expect((await give(vera)).stayed).toEqual([{ kind: 'change_request', count: 2, reason: 'role_too_low', project }])
    // its page says that nobody can decide it any more
    const stuck = async (id: string) => (await call(P.pat, 'GET', await at(id))).body.stuck
    expect([await stuck(one), await stuck(both)]).toEqual([[{ name: 'business', people: 0, required: 1 }], [{ name: 'team', people: 1, required: 2 }]])
    // Dana gave their word in another step of the first, and is one of the two in the second: they cannot be both
    expect(await give(P.dana)).toMatchObject({ passed: 0, stayed: [{ kind: 'change_request', count: 2, reason: 'refused', project }] })
    expect(await waits()).toEqual([['change_request', [one, both].sort()]])
    expect((await give(alex)).passed).toBe(2)
    expect([await stuck(one), await stuck(both)]).toEqual([undefined, undefined])
    expect((await decide(alex, one)).body.request).toMatchObject({ state: 'decided', decision: 'accepted' })
    expect((await call(alex, 'GET', await at(both))).body.request).toMatchObject({ myTurn: true, state: 'in_review' })
    expect((await decide(alex, both)).status).toBe(200)
    expect((await decide(P.dana, both)).body.request).toMatchObject({ state: 'decided', decision: 'accepted' })
    expect(refusal(await call(P.owner, 'GET', orgHand(kim.userId)))).toEqual([404, 'not_found'])
  })

  test('who stood in for somebody away: that one hears of it at once, and somebody else has the rest of the days', async () => {
    const [kim, nia, vera] = [await newMember('kim'), await newMember('nia'), await newMember('vera', 'viewer')]
    const project = await aProject([[kim, 'editor'], [nia, 'editor'], [P.dana, 'editor'], [vera, 'viewer']])
    const row = await aDeputy(w.t.admin, { orgId: A, away: nia.userId, deputy: kim.userId, days: [-2, 9], projectIds: [project.id] })
    const standsIn = async (who: Person) => w.t.admin`select user_id::text as away, starts_on::text as from, ends_on::text as until, project_ids::text[] as projects from person_deputies where org_id = ${A} and deputy_user_id = ${who.userId}` as Promise<any[]>
    const [was] = await standsIn(kim)
    expect((await call(P.admin, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)
    expect(await standsIn(kim)).toEqual([])
    const told = async (who: Person) => (await notices(who, 'specs.deputy.changed')).map((n) => n.payload)
    expect(await told(nia)).toEqual([{ kind: 'left', you: 'person', personName: 'Nia Example', deputyName: 'Kim Example', actorName: null, from: was.from, until: was.until }])
    expect((await audited('member.deputy_ended', kim.userId)).map((r) => [r.actorId, r.details])).toEqual([[P.admin.userId, { deputy_user_id: kim.userId, from: was.from, until: was.until, projects: 1 }]])

    // the organisation's owners read whom, and until when; it is of no project
    const things = await thingsOf(P.owner, kim.userId)
    expect(things.groups).toEqual([{ kind: 'deputy', count: 1, nobody: true, items: [{ id: row, title: 'Nia Example', ref: was.until, project: null, asked: null }] }])
    expect(await people_(P.dana, projectHand(project.id))).toEqual([])
    // it needs somebody who can do there what Nia can, and is not Nia
    const giveTo = (to: Person | null) => pass(P.owner, orgHand(kim.userId), { groups: [{ kind: 'deputy', to: to?.userId ?? null }] })
    const none = { passed: 0, asked: 0, nobody: 0, more: false, removed: false }
    expect(await giveTo(vera)).toEqual({ ...none, stayed: [{ kind: 'deputy', count: 1, reason: 'role_too_low', project: null }] })
    expect(await giveTo(nia)).toEqual({ ...none, stayed: [{ kind: 'deputy', count: 1, reason: 'refused', project: null }] })
    expect(await giveTo(P.dana)).toEqual({ ...none, passed: 1, stayed: [] })
    expect((await standsIn(P.dana)).filter((d) => d.away === nia.userId)).toEqual([was])
    expect((await told(nia)).slice(1)).toEqual([expect.objectContaining({ kind: 'set', you: 'person', deputyName: 'Dana Example', from: was.from, until: was.until })])
    expect(refusal(await call(P.owner, 'GET', orgHand(kim.userId)))).toEqual([404, 'not_found'])
  })

  test('who stood in waits no more when somebody else does on those days, the days are over, or who was away left too; back again gives no right', async () => {
    const leaves = async (days?: readonly [number, number]) => {
      const [kim, nia] = [await newMember('kim'), await newMember('nia')]
      await aDeputy(w.t.admin, { orgId: A, away: nia.userId, deputy: kim.userId, days })
      expect((await call(P.admin, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)
      expect(countsOf(await thingsOf(P.owner, kim.userId))).toEqual({ deputy: 1 })
      return { kim, nia, waits: async () => (await call(P.owner, 'GET', orgHand(kim.userId))).body.groups?.length ?? 0 }
    }
    const covered = await leaves([0, 5])
    await aDeputy(w.t.admin, { orgId: A, away: covered.nia.userId, deputy: P.dana.userId, days: [0, 4] })
    expect(await covered.waits()).toBe(1) // the last day has nobody
    await aDeputy(w.t.admin, { orgId: A, away: covered.nia.userId, deputy: P.pat.userId, days: [0, 7] })
    expect(await covered.waits()).toBe(0)

    const over = await leaves()
    await w.t.admin`update handover_things set detail = detail || '{"until": "2026-01-02"}' where org_id = ${A} and from_user_id = ${over.kim.userId}`
    expect(await over.waits()).toBe(0)

    const both = await leaves()
    expect((await call(P.admin, 'DELETE', `${org}/${A}/members/${both.nia.userId}`)).status).toBe(204)
    expect(await both.waits()).toBe(0)

    const back = await leaves()
    await addMember(w, A, back.kim, 'editor')
    expect(await column(w.t.admin`select count(*)::int from person_deputies where org_id = ${A} and ${back.kim.userId}::uuid in (user_id, deputy_user_id)`)).toEqual([0])
    expect((await thingsOf(P.owner, back.kim.userId, '?left=true')).groups.map((g) => [g.kind, g.count])).toEqual([['deputy', 1]])
    expect((await pass(P.owner, orgHand(back.kim.userId), { left: true, groups: [{ kind: 'deputy', to: P.dana.userId }] })).passed).toBe(1)
  })

  test('what was closed or taken since waits no more, and its row goes with the next action', async () => {
    const { kim, project, all } = await kimWithEverything()
    await call(P.owner, 'DELETE', `${org}/${A}/members/${kim.userId}`)
    await w.t.admin`update work_items set status = 'done' where id = ${all.work_item![0]!}`
    await w.t.admin`update specs set finished_at = now(), finish_count = 1 where id = ${all.spec![0]!}`
    await w.t.admin`update test_runs set owner_id = ${P.dana.userId} where id = ${all.test_run![0]!}`
    // somebody looked at who approves
    expect((await call(P.pat, 'PATCH', `${org}/${A}/specs/${all.approval_step![1]!}/approval-policy`, { approvers: [P.dana.userId] })).status).toBe(200)
    const counts = countsOf(await thingsOf(P.owner, kim.userId))
    expect<unknown>([counts.work_item, counts.spec, counts.test_run, counts.approval_step]).toEqual([1, undefined, undefined, 1])
    await pass(P.pat, projectHand(project.id, kim.userId), { groups: everyKindTo(P.dana, ['work_item', 'spec', 'test_run']) })
    expect(await column(w.t.admin`select kind from handover_things where org_id = ${A} and project_id = ${project.id} and kind in ('work_item', 'spec', 'test_run')`)).toEqual([])
  })

  test('the kill switch: no lists, and somebody leaves as before', async () => {
    const { kim, project } = await kimWithEverything()
    for (const [method, path] of [['GET', `${org}/${A}/handover`], ['GET', orgHand(kim.userId)], ['POST', orgHand(kim.userId)], ['GET', projectHand(project.id)], ['GET', projectHand(project.id, kim.userId)], ['POST', projectHand(project.id, kim.userId)], ['GET', `${org}/${A}/handover-requests`]] as const) {
      const res = await off.call(P.owner, method, path, method === 'POST' ? { groups: [] } : undefined)
      expect([path, ...refusal(res)]).toEqual([path, 403, 'feature_disabled'])
    }
    // the hook asks the switch itself
    stops.pop()!()
    const stop = startHandover(off.deps, off.deps.logger)
    try {
      expect((await call(P.owner, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)
      expect(await column(w.t.admin`select count(*)::int from handover_things where org_id = ${A} and from_user_id = ${kim.userId}`)).toEqual([0])
    } finally {
      stop()
      stops.push(startHandover(w.deps, w.deps.logger))
    }
  })
})

describe('what somebody answers for in Studio', () => {
  /** A private project (ORG-1): only these people get in, and no Owner or Admin of the organisation does without a reason. */
  async function privateProject(title: string, people: ReadonlyArray<[Person, 'manage' | 'change' | 'release']>): Promise<string> {
    const project = Bun.randomUUIDv7()
    await w.t.admin`insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes, access) values (${project}, ${A}, ${title}, 1, 0, 0, 0, 'people')`
    for (const [who, may] of people) await w.t.admin`insert into studio_project_people (id, org_id, project_id, user_id, may, how) values (${Bun.randomUUIDv7()}, ${A}, ${project}, ${who.userId}, ${may}, 'added')`
    return project
  }
  const noted = async (project: string, agent: string) =>
    (await w.t.admin`select owner_id::text as owner, owner_role as role, revision, changed_by::text as by from studio_registry_notes where project_id = ${project} and agent = ${agent}`)[0] as { owner: string | null; role: string | null; revision: number; by: string | null }
  const itemsOf = (things: HandoverThings) => things.groups.flatMap((g) => g.items.map((i) => [g.kind, i.title, i.ref]))

  async function kimInPrivate() {
    const [kim, lee] = [await newMember('kim', 'admin'), await newMember('lee', 'admin')]
    const project = await privateProject('Salaries', [[kim, 'manage'], [lee, 'manage']])
    const set = Bun.randomUUIDv7()
    await w.t.admin`insert into studio_registry_notes (org_id, project_id, agent, owner_id, tags, changed_at) values (${A}, ${project}, 'pay-clerk', ${kim.userId}, '{payroll}', now())`
    await w.t.admin`insert into studio_test_sets (id, org_id, project_id, title, tests_kind, tests_id, owner_id, secret) values (${set}, ${A}, ${project}, 'Overtime', 'rule', 'overtime', ${kim.userId}, ${'s'.repeat(64)})`
    return { kim, lee, project, set }
  }

  test('a project that is shut to whoever takes them out: nothing of it is lost, and it goes only to somebody who can do it there', async () => {
    const { kim, lee, project, set } = await kimInPrivate()
    const all = [['studio_agent', 'pay-clerk', 'Salaries'], ['studio_test_set', 'Overtime', 'Salaries']]
    expect((await call(P.owner, 'GET', `${org}/${A}/studio/projects/${project}`)).status).toBe(404)
    expect(itemsOf(await thingsOf(P.owner, kim.userId))).toEqual(all)

    expect((await call(P.owner, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)
    expect(itemsOf(await thingsOf(P.owner, kim.userId))).toEqual(all)

    // whoever answers for an agent is any member, as in the list of agents; who says who was right has to get in
    const tests = (to: Person) => pass(P.owner, orgHand(kim.userId), { groups: [{ kind: 'studio_test_set', to: to.userId }] })
    expect(await tests(P.admin)).toMatchObject({ passed: 0, stayed: [{ kind: 'studio_test_set', reason: 'no_role', count: 1, project: null }] })
    expect(await tests(lee)).toMatchObject({ passed: 1, stayed: [] })
    expect(await column(w.t.admin`select owner_id::text from studio_test_sets where id = ${set}`)).toEqual([lee.userId])
    expect(await pass(P.owner, orgHand(kim.userId), { groups: [{ kind: 'studio_agent', to: P.dana.userId }] })).toMatchObject({ passed: 1, stayed: [] })
    expect(await noted(project, 'pay-clerk')).toMatchObject({ owner: P.dana.userId, by: P.owner.userId })
    expect(await column(w.t.admin`select tags::text from studio_registry_notes where project_id = ${project}`)).toEqual(['{payroll}'])
    // with nothing left, they are nobody the organisation knows
    expect(refusal(await call(P.owner, 'GET', orgHand(kim.userId)))).toEqual([404, 'not_found'])
  })

  test('the list of agents goes on from it: a change made on an older one is refused, and a role that answers now is somebody', async () => {
    const { kim, project } = await kimInPrivate()
    await w.t.admin`insert into studio_registry_notes (org_id, project_id, agent, owner_id, changed_at) values (${A}, ${project}, 'tax-clerk', ${kim.userId}, now())`
    const was = await noted(project, 'pay-clerk')
    expect(await pass(P.owner, orgHand(kim.userId), { groups: [{ kind: 'studio_agent', to: null }] })).toMatchObject({ nobody: 2, stayed: [] })
    expect(await noted(project, 'pay-clerk')).toEqual({ owner: null, role: null, revision: was.revision + 1, by: P.owner.userId })
    expect(itemsOf(await thingsOf(P.owner, kim.userId, '?left=true'))).toEqual([['studio_agent', 'pay-clerk', 'Salaries'], ['studio_agent', 'tax-clerk', 'Salaries']])
    await w.t.admin`update studio_registry_notes set owner_role = 'payroll-lead' where project_id = ${project} and agent = 'tax-clerk'`
    expect(itemsOf(await thingsOf(P.owner, kim.userId, '?left=true'))).toEqual([['studio_agent', 'pay-clerk', 'Salaries']])
    expect(await pass(P.owner, orgHand(kim.userId), { left: true, groups: [{ kind: 'studio_agent', to: P.dana.userId }] })).toMatchObject({ passed: 1 })
    expect(await noted(project, 'tax-clerk')).toMatchObject({ owner: null, role: 'payroll-lead' })
    expect(await noted(project, 'pay-clerk')).toMatchObject({ owner: P.dana.userId, role: null })
  })

  test('that nobody answers for an agent is told once, by Studio; the rest by what they left', async () => {
    const stop = registerStudioRegistryLeavers({ notifier: w.deps.notifier, enabled: () => true })
    try {
      const { kim, project } = await kimInPrivate()
      await w.t.admin`insert into studio_texts (id, org_id, name, version, owner_id) values (${Bun.randomUUIDv7()}, ${A}, ${`pay-words-${kim.userId.slice(-6)}`}, 1, ${kim.userId})`
      await tellOwners()
      const before = [(await notices(P.owner, 'handover.left')).length, (await notices(P.owner, 'studio.agents.nobody')).length]
      expect((await call(P.owner, 'DELETE', `${org}/${A}/members/${kim.userId}`)).status).toBe(204)
      await tellOwners()
      expect(await noted(project, 'pay-clerk')).toMatchObject({ owner: null })
      const told = (await notices(P.owner, 'handover.left')).slice(before[0]).map((n) => n.payload)
      // the skill and the tests
      expect(told).toEqual([{ projectId: null, projectKey: null, personName: 'Kim Example', count: 2 }])
      expect((await notices(P.owner, 'studio.agents.nobody')).length).toBeLessThanOrEqual(before[1]! + 1)
      expect(countsOf(await thingsOf(P.owner, kim.userId))).toEqual({ studio_agent: 1, studio_skill: 1, studio_test_set: 1 })
    } finally {
      stop()
    }
  })
})
