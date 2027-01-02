/**
 * IMP-6 on PostgreSQL: two open specs that change the same, through the real routes, the co-editing service and the job
 * after a change.
 *
 * - the same rule is a conflict on both specs, with both wordings, who made the other and where it stands; each side's
 *   authors are told once; the same feature with other rules is a shared area, and becomes a conflict once;
 * - **We have agreed** quiets a pair until a wording changes, and is refused for wordings that are not there any more;
 * - finishing, canceling or deleting one spec, or taking a link away, removes the line from the other at once; opening it
 *   again brings it back, also when the two never were open together before;
 * - files of **Modules and Files**: in the project, in a repository two projects have, in one a design names, and after a
 *   repository is connected or disconnected; a design from before this was there;
 * - rights: a spec of a project the reader may not see is never named, nobody agrees for it blindly, and its Admins are
 *   asked; roles, another organisation, the kill switch;
 * - 200 open specs: saving a link only queues one job, and the job compares them all.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { FeatureRuleList, OVERLAP_LIMITS, ProjectDocumentSummary, RULE_CHANGE_VERDICTS as CLIENT_VERDICTS, Spec, SpecOverlap, SpecOverlapList, SpecRuleChange } from '@nexgile/platform-client'
import { RULE_CHANGE_VERDICTS } from '@nexgile/spec-model/spec-overlaps'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { SpecsCollabConfig } from '../../config.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { putEntries } from '../../handover/store.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../activity.ts'
import { applyServerChange, startCollab, type CollabService } from '../collab/index.ts'
import { startFeatureRules } from '../feature-rules.ts'
import { OVERLAPS_SUBSCRIBER } from '../overlaps/job.ts'
import { overlapsEnv, startOverlaps } from '../overlaps/index.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, disconnectRepository, putMember, type SpecsContext } from '../store.ts'
import { cancelWorkItem, createWorkItem, updateWorkItem } from '../work-items/service.ts'

setDefaultTimeout(60_000)

const JOB = specsActivityJobKind(OVERLAPS_SUBSCRIBER)

let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let collab: CollabService
let queue: JobQueue
let sctx: SpecsContext
let stops: Array<() => void> = []
let A = ''
const registry = new JobRegistry()
const flags = { overlaps: true }
/** Ann and Ben write in the first project, Vic only reads it; Cora writes and Dave manages in the second; Olga owns the organisation. */
const P = {} as Record<'olga' | 'ann' | 'ben' | 'vic' | 'cora' | 'dave' | 'outsider', Person>

const collabConfig = (base: SpecsCollabConfig): SpecsCollabConfig => ({ ...base, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'ovl')
  A = c.orgA.id
  P.olga = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['ann', 'ben', 'vic', 'cora', 'dave'] as const) {
    P[who] = await w.signIn(`ovl-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxSpecsPerProject: 1000, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.overlaps', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
  const api = w.app()
  collab = await startCollab({ db: w.t.db, config: collabConfig(api.config.specsCollab), logger: w.deps.logger, authenticator: api.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
  stops = [startFeatureRules({ db: w.t.db, logger: w.deps.logger, now: () => w.clock.now, enabled: () => true }), startOverlaps({ ...overlapsEnv(w.deps), enabled: () => flags.overlaps })]
  registerSpecsActivityJobs(registry)
  queue = createJobQueue(w.t.db)
}, 120_000)

afterAll(async () => {
  for (const stop of stops) stop()
  await collab?.close()
  // neither the words of a rule or an agreement nor a file's name is in a log line, an audit event or an activity row
  const kept = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.overlap.%' union all select data::text from spec_activity where verb like 'specs.overlap.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  // the line of each route that the service has comes before anybody writes, and may hold words like these in what it says of the route
  const logs = (w?.lines ?? []).filter((line) => !line.includes('"event":"route_bound"')).join('\n')
  await w?.close()
  expect(kept.length).toBeGreaterThan(0)
  for (const secret of ['14 days', '30 days', 'Ben gives way', 'src/refunds.ts']) {
    expect(kept).not.toContain(secret)
    expect(logs).not.toContain(secret)
  }
}, 60_000)

beforeEach(() => {
  flags.overlaps = true
  w.clock.now += 3_601_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const wctx = () => ({ audit: w.deps.auditSink, now: () => w.clock.now })
let n = 0

type Role = 'admin' | 'editor' | 'viewer'
const FIRST: Array<[Person, Role]> = []
const firstTeam = () => (FIRST.length > 0 ? FIRST : (FIRST.push([P.ann, 'editor'], [P.ben, 'editor'], [P.vic, 'viewer']), FIRST))
const secondTeam = (): Array<[Person, Role]> => [[P.dave, 'admin'], [P.cora, 'editor']]

async function aProject(team = firstTeam()): Promise<string> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, person(P.olga), { name: `Shop ${++n}`, key: `OV${n.toString(36).toUpperCase().padStart(3, '0')}`, description: 'IMP-6', visibility: 'private' })
      for (const [who, role] of team) await putMember(tx, sctx, person(P.olga), project.id, who.userId, role)
      return project.id
    },
    { userId: P.olga.userId },
  )
}

const FEATURE = ['# Refunds', '', '## Requirements', '', '- REQ-REF-001 The system shall pay a refund within 5 days.', '- REQ-REF-002 The system shall send a receipt for each refund.', '- REQ-REF-003 The system shall pay refunds by cheque.', ''].join('\n')
const REQUIREMENTS = (...criteria: string[]) =>
  ['# Requirements Document: Refunds', '', '## Requirements', '', '### Requirement 1: Refund', '', '**User Story:** As a buyer, I want my money back, so that I can shop elsewhere.', '', '#### Acceptance Criteria', '', ...criteria.map((t, i) => `${i + 1}. ${t}`), ''].join('\n')
const DAYS = (days: number) => `WHEN a refund is approved THEN the system SHALL pay it to the card within ${days} days.`
const RECEIPT = 'WHEN a refund is paid THEN the system SHALL send a receipt by email.'
const DESIGN = (...files: string[]) => ['# Design Document: Refunds', '', '## Modules and Files', '', ...files.map((f) => `- ${f}`), ''].join('\n')

const write = (documentId: string, markdown: string, who: Person) => applyServerChange(A, documentId, { kind: 'api', actorUserId: who.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))

async function aFeature(projectId: string, name = 'refunds'): Promise<string> {
  const res = await w.call(P.ann, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'feature', name, title: 'Refunds' })
  expect(res.status).toBe(201)
  const { id } = ProjectDocumentSummary.parse(res.body)
  await write(id, FEATURE, P.ann)
  return id
}

interface Made {
  id: string
  slug: string
  title: string
  projectId: string
  documents: Record<string, string>
}

async function aSpec(who: Person, projectId: string, name: string, opts: { features?: string[]; criteria?: string[]; files?: string[]; flow?: string } = {}): Promise<Made> {
  const res = await w.call(who, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name, type: 'feature', features: opts.features ?? [], flow: opts.flow ?? 'quick' })
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  const spec = Spec.parse(res.body)
  const rows = (await w.t.admin`select kind, id from spec_documents where spec_id = ${spec.id}`) as Array<{ kind: string; id: string }>
  const documents = Object.fromEntries(rows.map((r) => [r.kind, r.id]))
  if (opts.criteria) await write(documents.requirements!, REQUIREMENTS(...opts.criteria), who)
  if (opts.files) await write(documents.design!, DESIGN(...opts.files), who)
  return { id: spec.id, slug: spec.slug, title: spec.title, projectId, documents }
}

const REFS = ['REQ-REF-001', 'REQ-REF-002', 'REQ-REF-003'] as const
async function link(who: Person, spec: Made, featureId: string, ref: (typeof REFS)[number], body: Record<string, unknown> = {}): Promise<SpecRuleChange> {
  const list = FeatureRuleList.parse((await w.call(who, 'GET', `${org()}/documents/${featureId}/rules`)).body)
  const res = await w.call(who, 'POST', `${org()}/specs/${spec.id}/rule-changes`, { criterionId: '1.1', ruleId: list.items.find((r) => r.ref === ref)!.id, action: 'change', ...body })
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return SpecRuleChange.parse(res.body)
}

/** Runs the jobs that the changes until now queued; how many there were. */
async function look(): Promise<number> {
  await w.t.admin`update jobs set run_at = now() where kind = ${JOB} and status in ('queued', 'failed')`
  const def = registry.get(JOB)!
  let count = 0
  for (;;) {
    const jobs = await queue.claim('ovl-test', [JOB], 100, 60)
    if (jobs.length === 0) return count
    for (const job of jobs) {
      count++
      const ctx: JobContext = { jobId: job.id, kind: JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'ovl-test')
    }
  }
}

async function overlaps(who: Person, spec: Pick<Made, 'id'>): Promise<SpecOverlapList> {
  const res = await w.call(who, 'GET', `${org()}/specs/${spec.id}/overlaps`)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return SpecOverlapList.parse(res.body)
}
const only = async (who: Person, spec: Pick<Made, 'id'>): Promise<SpecOverlap> => {
  const { items, total } = await overlaps(who, spec)
  expect(total).toBe(1)
  return items[0]!
}
const agreeCall = (who: Person | null, spec: Pick<Made, 'id'>, overlapId: string, body: { how: string; key: string } | null, app: WorldApp | OrgsWorld = w) =>
  app.call(who, body ? 'PUT' : 'DELETE', `${org()}/specs/${spec.id}/overlaps/${overlapId}/agreement`, body ?? undefined)
async function agree(who: Person, spec: Pick<Made, 'id'>, how = 'Ben gives way'): Promise<SpecOverlap> {
  w.clock.now += 1_000
  const { id, key } = await only(who, spec)
  const res = await agreeCall(who, spec, id, { how, key })
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return SpecOverlap.parse(res.body)
}

/** The notices about the spec a person got, as `type:others`, oldest first. */
async function told(who: Person, spec: Pick<Made, 'slug' | 'projectId'>): Promise<string[]> {
  const rows = (await w.t.admin`
    select type, payload from notifications where user_id = ${who.userId} and type like 'specs.overlap.%' and payload->>'specSlug' = ${spec.slug} and payload->>'projectId' = ${spec.projectId} order by created_at, id`) as Array<{ type: string; payload: { others?: number; personName?: string } }>
  return rows.map((r) => `${r.type.replace('specs.overlap.', '')}${r.payload.others ? `:${r.payload.others}` : ''}`)
}

const anItem = (spec: Made, status: 'backlog' | 'in_progress' | 'done' = 'backlog', who = P.ann) =>
  w.t.db.withOrg(A, async (tx) => (await createWorkItem(tx, wctx(), person(who), spec.projectId, { title: `Item ${++n}`, specId: spec.id, status })).id, { userId: who.userId })
const setStatus = (id: string, status: 'done' | 'in_progress') => w.t.db.withOrg(A, (tx) => updateWorkItem(tx, wctx(), person(P.ann), id, { status }), { userId: P.ann.userId })

async function aRepository(fullName: string): Promise<string> {
  const [installation, id, i] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), ++n]
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', ${String(860_000 + i)}, ${`ovl-${i}`}, 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${P.olga.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${id}, ${A}, ${installation}, 'github', ${String(960_000 + i)}, ${fullName}, 'main', true, ${`https://github.test/${fullName}`}, ${`https://github.test/${fullName}.git`}, ${now}, ${now})`
  return id
}
const connect = (projectId: string, gitRepositoryId: string) =>
  w.t.db.withOrg(A, async (tx) => (await connectRepository(tx, sctx, person(P.olga), projectId, { gitRepositoryId })).id, { userId: P.olga.userId })

/** Ann's and Ben's specs of one feature, each with a criterion about the refund's days. */
async function twoSpecs(): Promise<{ projectId: string; feature: string; ann: Made; ben: Made }> {
  const projectId = await aProject()
  const feature = await aFeature(projectId)
  const ann = await aSpec(P.ann, projectId, 'Fast refunds', { features: [feature], criteria: [DAYS(14), RECEIPT] })
  const ben = await aSpec(P.ben, projectId, 'Slow refunds', { features: [feature], criteria: [DAYS(30), RECEIPT] })
  return { projectId, feature, ann, ben }
}

// ── the same rule, feature, wording ─────────────────────────────────────────

test('the verdicts of the answer are the ones the comparison gives', () => {
  expect([...CLIENT_VERDICTS]).toEqual([...RULE_CHANGE_VERDICTS])
})

describe('two open specs', () => {
  test('a link of each to one rule is a conflict on both, with both wordings, and tells each author once', async () => {
    const { feature, ann, ben } = await twoSpecs()
    await link(P.ann, ann, feature, 'REQ-REF-001')
    await look()
    expect((await only(P.ann, ann)).level).toBe('area')
    await link(P.ben, ben, feature, 'REQ-REF-001')
    await look()
    const mine = await only(P.ann, ann)
    expect(mine).toMatchObject({
      level: 'conflict',
      other: { id: ben.id, slug: ben.slug, title: 'Slow refunds', project: null, createdBy: P.ben.userId, phase: 'quick' },
      rules: [{ ref: 'REQ-REF-001', verdict: 'contradict', mine: [{ criterionId: '1.1', action: 'change', wording: DAYS(14) }], theirs: [{ criterionId: '1.1', action: 'change', wording: DAYS(30) }] }],
      counts: { rules: 1, features: 1, files: 0 },
      agreement: null,
    })
    const theirs = await only(P.ben, ben)
    expect(theirs).toMatchObject({ id: mine.id, key: mine.key, other: { id: ann.id }, rules: [{ mine: [{ wording: DAYS(30) }], theirs: [{ wording: DAYS(14) }] }] })
    // the area was told when Ben named the feature, the conflict when he linked the rule
    expect(await told(P.ann, ann)).toEqual(['area:1', 'conflict:1'])
    expect(await told(P.ben, ben)).toEqual(['area:1', 'conflict:1'])
    // nothing new: nobody hears of the pair again
    await write(ann.documents.requirements!, REQUIREMENTS(DAYS(10), RECEIPT), P.ann)
    await link(P.ben, ben, feature, 'REQ-REF-002', { criterionId: '1.2' })
    expect(await look()).toBeGreaterThan(0)
    expect(await told(P.ann, ann)).toEqual(['area:1', 'conflict:1'])
    expect((await only(P.ann, ann)).rules[0]!.mine[0]!.wording).toBe(DAYS(10))
  })

  test('one person with both specs hears of the pair once', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const first = await aSpec(P.ann, projectId, 'First', { features: [feature] })
    const second = await aSpec(P.ann, projectId, 'Second', { features: [feature] })
    await look()
    expect([...(await told(P.ann, first)), ...(await told(P.ann, second))]).toEqual(['area:1'])
  })

  test('whom a spec was passed on to hears of the pair, and who passed it on does not', async () => {
    const projectId = await aProject([...firstTeam(), [P.cora, 'editor']])
    const feature = await aFeature(projectId)
    const ann = await aSpec(P.ann, projectId, 'Passed on', { features: [feature] })
    await w.t.db.withOrg(A, (tx) => putEntries(tx, { kind: 'spec', state: 'kept', from: P.ann.userId, fromName: 'Ann', owner: P.cora.userId, changedBy: P.olga.userId, at: new Date(w.clock.now), things: [{ id: ann.id, title: ann.title, ref: null, projectId }] }), { userId: P.olga.userId })
    const ben = await aSpec(P.ben, projectId, 'Same feature', { features: [feature] })
    await look()
    expect([await told(P.cora, ann), await told(P.ann, ann), await told(P.ben, ben)]).toEqual([['area:1'], [], ['area:1']])
  })

  test('the same feature with other rules is a shared area, no conflict', async () => {
    const { feature, ann, ben } = await twoSpecs()
    await link(P.ann, ann, feature, 'REQ-REF-001')
    await link(P.ben, ben, feature, 'REQ-REF-002', { criterionId: '1.2' })
    await look()
    expect(await only(P.vic, ann)).toMatchObject({ level: 'area', rules: [], features: [{ name: 'refunds', title: 'Refunds' }], counts: { rules: 0, features: 1, files: 0 } })
    expect(await told(P.ann, ann)).toEqual(['area:1'])
    expect((await w.t.admin`select count(*)::int as n from email_outbox where template = 'specs.overlap.area'`)[0]).toEqual({ n: 0 })
  })

  test('one that says the same agrees, one that removes the rule contradicts, a proposal of the agent counts for nothing', async () => {
    const { feature, ann, ben } = await twoSpecs()
    await write(ben.documents.requirements!, REQUIREMENTS(DAYS(14).toLowerCase(), 'WHEN a buyer asks THEN the system SHALL pay by card.'), P.ben)
    await link(P.ann, ann, feature, 'REQ-REF-001')
    const change = await link(P.ben, ben, feature, 'REQ-REF-001')
    await look()
    expect((await only(P.ann, ann)).rules[0]!.verdict).toBe('agree')
    const res = await w.call(P.ben, 'PATCH', `${org()}/specs/${ben.id}/rule-changes/${change.id}`, { action: 'remove', reason: 'No refunds any more' })
    expect(res.status).toBe(200)
    expect((await only(P.ann, ann)).rules[0]!.verdict).toBe('contradict')
    await w.t.admin`update spec_rule_changes set status = 'proposed' where id = ${change.id}`
    expect((await only(P.ann, ann)).level).toBe('area')
  })

  test('taking the link away, or the feature, leaves the list at once', async () => {
    const { feature, ann, ben } = await twoSpecs()
    await link(P.ann, ann, feature, 'REQ-REF-001')
    const change = await link(P.ben, ben, feature, 'REQ-REF-001')
    await look()
    expect((await only(P.ann, ann)).level).toBe('conflict')
    expect((await w.call(P.ben, 'DELETE', `${org()}/specs/${ben.id}/rule-changes/${change.id}`)).status).toBe(204)
    expect((await only(P.ann, ann)).level).toBe('area')
    await w.t.admin`delete from spec_feature_links where spec_id = ${ben.id}`
    expect(await overlaps(P.ann, ann)).toMatchObject({ items: [], total: 0 })
  })

  test('two changes at once make one pair and one notice for each author', async () => {
    const { feature, ann, ben } = await twoSpecs()
    await link(P.ann, ann, feature, 'REQ-REF-001')
    await link(P.ben, ben, feature, 'REQ-REF-001')
    const def = registry.get(JOB)!
    await w.t.admin`update jobs set run_at = now() where kind = ${JOB} and status = 'queued'`
    const jobs = await queue.claim('ovl-both', [JOB], 100, 60)
    expect(jobs.length).toBeGreaterThan(2)
    await Promise.all(
      jobs.map(async (job) => {
        await def.handler(job.payload, { jobId: job.id, kind: JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) })
        await queue.complete(job.id, 'ovl-both')
      }),
    )
    expect((await w.t.admin`select count(*)::int as n from spec_overlaps where spec_a in (${ann.id}, ${ben.id})`)[0]).toEqual({ n: 1 })
    expect([...(await told(P.ann, ann)), ...(await told(P.ben, ben))]).toEqual(['conflict:1', 'conflict:1'])
  })
})

// ── We have agreed ──────────────────────────────────────────────────────────

describe('We have agreed', () => {
  test('quiets the pair for both until a wording changes, then tells once, and again after the next agreement', async () => {
    const { feature, ann, ben } = await twoSpecs()
    await link(P.ann, ann, feature, 'REQ-REF-001')
    await link(P.ben, ben, feature, 'REQ-REF-001')
    await look()
    const agreed = await agree(P.ann, ann, '  Ben gives way  ')
    expect(agreed.agreement).toMatchObject({ how: 'Ben gives way', by: P.ann.userId, current: true })
    expect((await only(P.ben, ben)).agreement).toMatchObject({ how: 'Ben gives way', current: true })
    const before = { ann: await told(P.ann, ann), ben: await told(P.ben, ben) }
    // another criterion, spaces and capitals are no other wording
    await write(ben.documents.requirements!, REQUIREMENTS(DAYS(30).replace('SHALL', 'shall').replace(' pay ', '  pay '), RECEIPT, 'WHEN a buyer asks THEN the system SHALL answer.'), P.ben)
    await look()
    expect((await only(P.ann, ann)).agreement!.current).toBe(true)
    expect({ ann: await told(P.ann, ann), ben: await told(P.ben, ben) }).toEqual(before)

    await write(ben.documents.requirements!, REQUIREMENTS(DAYS(21), RECEIPT), P.ben)
    await look()
    expect((await only(P.ann, ann)).agreement).toMatchObject({ how: 'Ben gives way', current: false })
    expect(await told(P.ann, ann)).toEqual([...before.ann, 'reworded:1'])
    await write(ben.documents.requirements!, REQUIREMENTS(DAYS(22), RECEIPT), P.ben)
    await look()
    expect(await told(P.ann, ann)).toEqual([...before.ann, 'reworded:1'])

    await agree(P.ben, ben, 'Ann gives way')
    await write(ben.documents.requirements!, REQUIREMENTS(DAYS(23), RECEIPT), P.ben)
    await look()
    expect(await told(P.ann, ann)).toEqual([...before.ann, 'reworded:1', 'reworded:1'])
    // back to the words that were agreed on: quiet again
    await write(ben.documents.requirements!, REQUIREMENTS(DAYS(22), RECEIPT), P.ben)
    await look()
    expect((await only(P.ann, ann)).agreement!.current).toBe(true)
  })

  test('is refused for wordings that changed meanwhile, can be changed and taken back, and is recorded with ids only', async () => {
    const { feature, ann, ben } = await twoSpecs()
    await link(P.ann, ann, feature, 'REQ-REF-001')
    await link(P.ben, ben, feature, 'REQ-REF-001')
    await look()
    const seen = await only(P.ann, ann)
    await write(ben.documents.requirements!, REQUIREMENTS(DAYS(28), RECEIPT), P.ben)
    const stale = await agreeCall(P.ann, ann, seen.id, { how: 'Ben gives way', key: seen.key })
    expect([stale.status, stale.body.error.code, stale.body.error.details.reason]).toEqual([409, 'conflict', 'wording_changed'])
    await agree(P.ann, ann)
    const changed = await agree(P.ben, ben, 'Ann goes first')
    expect(changed.agreement).toMatchObject({ how: 'Ann goes first', by: P.ben.userId })
    const back = await agreeCall(P.ann, ann, seen.id, null)
    expect([back.status, SpecOverlap.parse(back.body).agreement]).toEqual([200, null])
    const rows = (await w.t.admin`select verb, data from spec_activity where object_id = ${seen.id} order by id`) as Array<{ verb: string; data: Record<string, string> }>
    expect(rows.map((r) => r.verb)).toEqual(['specs.overlap.agreed', 'specs.overlap.agreed', 'specs.overlap.agreement_withdrawn'])
    expect(rows[0]!.data).toEqual({ project_id: ann.projectId, spec_id: ann.id, other_spec_id: ben.id })
    for (const how of ['', '   ', 'x'.repeat(OVERLAP_LIMITS.howChars + 1)]) expect((await agreeCall(P.ann, ann, seen.id, { how, key: seen.key })).status).toBe(400)
  })

  test('of a shared area holds when more is shared, and ends with the first shared rule', async () => {
    const { feature, ann, ben } = await twoSpecs()
    await look()
    await agree(P.ann, ann, 'Ann goes first')
    await write(ann.documents.design!, DESIGN('`src/refunds.ts`'), P.ann)
    await write(ben.documents.design!, DESIGN('`src/refunds.ts`'), P.ben)
    await look()
    expect(await only(P.ann, ann)).toMatchObject({ level: 'area', files: ['src/refunds.ts'], agreement: { current: true } })
    const before = await told(P.ann, ann)
    await link(P.ann, ann, feature, 'REQ-REF-001')
    await link(P.ben, ben, feature, 'REQ-REF-001')
    await look()
    expect((await only(P.ann, ann)).agreement!.current).toBe(false)
    expect(await told(P.ann, ann)).toEqual([...before, 'conflict:1'])
  })
})

// ── where the specs stand ───────────────────────────────────────────────────

describe('a spec that is not open', () => {
  test('finished, canceled or deleted leaves the other at once, and is back when it is opened again', async () => {
    const { feature, ann, ben } = await twoSpecs()
    await link(P.ann, ann, feature, 'REQ-REF-001')
    await link(P.ben, ben, feature, 'REQ-REF-001')
    const item = await anItem(ben, 'in_progress')
    await look()
    expect((await only(P.ann, ann)).level).toBe('conflict')
    await setStatus(item, 'done')
    expect((await overlaps(P.ann, ann)).total).toBe(0)
    // the finished one has nothing to settle either
    expect((await overlaps(P.ben, ben)).total).toBe(0)
    await setStatus(item, 'in_progress')
    expect((await overlaps(P.ann, ann)).total).toBe(1)
    await w.t.db.withOrg(A, (tx) => cancelWorkItem(tx, wctx(), person(P.ann), item), { userId: P.ann.userId })
    expect((await overlaps(P.ann, ann)).total).toBe(0)
    await anItem(ben)
    expect((await overlaps(P.ann, ann)).total).toBe(1)
    expect((await w.call(P.olga, 'DELETE', `${org()}/specs/${ben.id}`)).status).toBe(204)
    expect((await overlaps(P.ann, ann)).total).toBe(0)
    await look()
    expect(await told(P.ann, ann)).toEqual(['conflict:1'])
  })

  test('is not looked for, and is found when its work starts again', async () => {
    const { feature, ann, ben } = await twoSpecs()
    await link(P.ben, ben, feature, 'REQ-REF-001')
    const item = await anItem(ben, 'done')
    await link(P.ann, ann, feature, 'REQ-REF-001')
    await look()
    expect((await w.t.admin`select count(*)::int as n from spec_overlaps where ${ann.id} in (spec_a, spec_b)`)[0]).toEqual({ n: 0 })
    await setStatus(item, 'in_progress')
    await look()
    expect((await only(P.ben, ben)).level).toBe('conflict')
  })

  test('of an archived project is left out', async () => {
    const [one, two] = [await aProject(), await aProject([...firstTeam()])]
    const git = await aRepository(`ovl/archived-${n}`)
    await connect(one, git)
    await connect(two, git)
    const ann = await aSpec(P.ann, one, 'Refund job', { files: ['`src/refunds.ts`'] })
    await aSpec(P.ben, two, 'Refund mail', { files: ['`src/refunds.ts`'] })
    await look()
    expect((await overlaps(P.ann, ann)).total).toBe(1)
    await w.t.admin`update spec_projects set archived_at = now() where id = ${two}`
    expect((await overlaps(P.ann, ann)).total).toBe(0)
  })

  test('#2546: of a project whose system was switched off is left out, and nobody hears of it there, until it is opened again', async () => {
    const [one, two] = [await aProject(), await aProject([...firstTeam()])]
    const git = await aRepository(`ovl/switched-off-${n}`)
    await connect(one, git)
    await connect(two, git)
    const ben = await aSpec(P.ben, two, 'Refund mail', { files: ['`src/refunds.ts`'] })
    const was = await aSpec(P.ann, one, 'Refund list', { files: ['`src/refunds.ts`'] })
    await look()
    const pair = await only(P.ann, was)
    const heard = await told(P.ben, ben)
    const activity = async () => (await w.t.admin`select count(*)::int as n from spec_activity where project_id = ${two}`)[0]
    const before = await activity()
    const open = await switchOff(w.t.admin, A, two)
    try {
      const ann = await aSpec(P.ann, one, 'Refund job', { files: ['`src/refunds.ts`'] })
      await look()
      // the two in the project that goes on, and no word of the one that rests
      expect((await overlaps(P.ann, ann)).items.map((o) => o.other?.id)).toEqual([was.id])
      expect([await told(P.ben, ben), await activity()]).toEqual([heard, before])
      expect((await overlaps(P.ben, ben)).total).toBe(0)
      // nor does an agreement of somebody who may see both reach it
      expect((await agreeCall(P.olga, was, pair.id, { how: 'Ben gives way', key: pair.key })).status).toBe(404)
      expect(await activity()).toEqual(before)
    } finally {
      await open()
    }
    expect((await overlaps(P.ben, ben)).total).toBe(1)
  })
})

// ── files ───────────────────────────────────────────────────────────────────

describe('files of Modules and Files', () => {
  test('the same path in one project is a shared area; a sentence elsewhere in the design is not', async () => {
    const projectId = await aProject()
    const ann = await aSpec(P.ann, projectId, 'Refund job', { files: ['`src/refunds.ts`: the job', '`src/a.ts`'] })
    const ben = await aSpec(P.ben, projectId, 'Refund mail', { files: ['[the job](../../src/refunds.ts)', '`src/b.ts`'] })
    const carl = await aSpec(P.ben, projectId, 'Refund page')
    await write(carl.documents.design!, '# Design Document: Page\n\n## Overview\n\nSee `src/refunds.ts`.\n\n## Modules and Files\n\n- `src/page.ts`\n', P.ben)
    await look()
    expect(await only(P.ann, ann)).toMatchObject({ level: 'area', other: { id: ben.id }, files: ['src/refunds.ts'], counts: { rules: 0, features: 0, files: 1 } })
    await write(ben.documents.design!, DESIGN('`src/b.ts`'), P.ben)
    await look()
    expect((await overlaps(P.ann, ann)).total).toBe(0)
  })

  test('across projects only in one repository, also by its name, and again when it is connected or disconnected', async () => {
    const [one, two] = [await aProject(), await aProject()]
    const name = `ovl/shop-${n}`
    const git = await aRepository(name)
    const ann = await aSpec(P.ann, one, 'Refund job', { files: ['`src/refunds.ts`'] })
    const ben = await aSpec(P.ben, two, 'Refund mail', { files: [`#[[file:${name.toUpperCase()}//src/refunds.ts]]`] })
    await look()
    // the same path, but nobody knows that it is the same file
    expect((await overlaps(P.ann, ann)).total).toBe(0)
    await connect(one, git)
    await look()
    expect((await overlaps(P.ann, ann)).total).toBe(0)
    const connection = await connect(two, git)
    await look()
    expect(await only(P.ann, ann)).toMatchObject({ level: 'area', other: { id: ben.id, project: { name: expect.any(String) } }, files: ['src/refunds.ts'] })
    // a second repository with the same path is another file
    const other = await aSpec(P.ben, two, 'Refund app', { files: ['`src/refunds.ts`'] })
    await look()
    expect((await overlaps(P.ann, ann)).total).toBe(2)
    await w.t.db.withOrg(A, (tx) => disconnectRepository(tx, sctx, person(P.olga), two, connection), { userId: P.olga.userId })
    await look()
    expect((await overlaps(P.ann, ann)).total).toBe(0)
    await connect(two, await aRepository(`ovl/app-${n}`))
    await look()
    expect((await overlaps(P.ann, ann)).total).toBe(0)
    expect((await overlaps(P.ben, other)).total).toBe(0)
  })

  test('designs from before are read with the next change of a spec of their project', async () => {
    const projectId = await aProject()
    flags.overlaps = false
    const ann = await aSpec(P.ann, projectId, 'Refund job', { files: ['`src/refunds.ts`'] })
    const ben = await aSpec(P.ben, projectId, 'Refund mail', { files: ['`src/refunds.ts`'] })
    await look()
    expect((await w.t.admin`select count(*)::int as n from spec_design_files where project_id = ${projectId}`)[0]).toEqual({ n: 0 })
    flags.overlaps = true
    await write(ben.documents.requirements!, REQUIREMENTS(DAYS(3)), P.ben)
    await look()
    expect(await only(P.ann, ann)).toMatchObject({ other: { id: ben.id }, files: ['src/refunds.ts'] })
  })
})

// ── rights ──────────────────────────────────────────────────────────────────

describe('rights', () => {
  test("a spec of a project the reader may not see is never named; its Admins are asked, and only who sees both agrees", async () => {
    const [one, two] = [await aProject(), await aProject(secondTeam())]
    const git = await aRepository(`ovl/rights-${n}`)
    await connect(one, git)
    await connect(two, git)
    const ann = await aSpec(P.ann, one, 'Refund job', { files: ['`src/refunds.ts`'] })
    const cora = await aSpec(P.cora, two, 'Secret takeover', { files: ['`src/refunds.ts`'] })
    await look()
    const blind = await only(P.ann, ann)
    expect(blind).toMatchObject({ level: 'area', other: null, files: ['src/refunds.ts'], agreement: null })
    const raw = JSON.stringify((await w.call(P.ann, 'GET', `${org()}/specs/${ann.id}/overlaps`)).body)
    for (const hidden of ['Secret takeover', cora.id, cora.slug, two]) expect(raw).not.toContain(hidden)
    // Dave manages the project that Ann may not see: he is asked to get in touch with her; Olga manages the first one
    expect(await told(P.dave, cora)).toEqual(['asked'])
    const [asked] = (await w.t.admin`select payload from notifications where user_id = ${P.dave.userId} and type = 'specs.overlap.asked' and payload->>'projectId' = ${two}`) as Array<{ payload: Record<string, unknown> }>
    expect(Object.keys(asked!.payload).sort()).toEqual(['personName', 'projectId', 'projectKey', 'specSlug'])
    expect(await told(P.olga, ann)).toEqual(['asked'])
    expect(await told(P.ann, ann)).toEqual(['area:1'])

    const res = await agreeCall(P.ann, ann, blind.id, { how: 'We talked', key: blind.key })
    expect([res.status, res.body.error.code]).toEqual([403, 'forbidden'])
    // the organisation's Owner sees both, and says what was agreed; Ann reads that it was, not how
    const both = await only(P.olga, ann)
    expect(both.other).toMatchObject({ id: cora.id, title: 'Secret takeover' })
    await agree(P.olga, ann, 'Cora moves the file')
    expect((await only(P.ann, ann)).agreement).toEqual({ at: expect.any(String), by: null, byName: null, how: null, current: true })
    expect(await only(P.olga, cora)).toMatchObject({ agreement: { how: 'Cora moves the file' } })
    expect((await w.t.admin`select count(*)::int as n from spec_activity where object_id = ${blind.id} and verb = 'specs.overlap.agreed'`)[0]).toEqual({ n: 2 })
  })

  test('a Viewer reads and agrees to nothing; someone without the project, another organisation and nobody get no word', async () => {
    const { ann, ben } = await twoSpecs()
    await look()
    const pair = await only(P.vic, ann)
    const body = { how: 'x', key: pair.key }
    expect((await agreeCall(P.vic, ann, pair.id, body)).status).toBe(403)
    expect((await agreeCall(P.vic, ann, pair.id, null)).status).toBe(403)
    for (const who of [P.cora, P.outsider]) {
      expect((await w.call(who, 'GET', `${org()}/specs/${ann.id}/overlaps`)).status).toBe(404)
      expect((await agreeCall(who, ann, pair.id, body)).status).toBe(404)
    }
    expect((await w.call(null, 'GET', `${org()}/specs/${ann.id}/overlaps`)).status).toBe(401)
    // a pair of other specs, and one that is not there
    const elsewhere = await aSpec(P.ann, ann.projectId, 'Alone')
    expect((await agreeCall(P.ann, elsewhere, pair.id, body)).status).toBe(404)
    expect((await agreeCall(P.ann, ben, Bun.randomUUIDv7(), body)).status).toBe(404)
  })

  test('while the switch is off the routes answer 403 and nothing is looked for', async () => {
    const { feature, ann, ben } = await twoSpecs()
    flags.overlaps = false
    await link(P.ann, ann, feature, 'REQ-REF-001')
    await link(P.ben, ben, feature, 'REQ-REF-001')
    await look()
    expect((await w.t.admin`select count(*)::int as n from spec_overlaps where ${ann.id} in (spec_a, spec_b)`)[0]).toEqual({ n: 0 })
    for (const res of [await off.call(P.ann, 'GET', `${org()}/specs/${ann.id}/overlaps`), await agreeCall(P.ann, ann, Bun.randomUUIDv7(), { how: 'x', key: 'a'.repeat(64) }, off)]) {
      expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    }
  })
})

// ── many ────────────────────────────────────────────────────────────────────

test('200 open specs: saving a link queues one job and takes no longer; the job compares them all', async () => {
  const projectId = await aProject()
  const feature = await aFeature(projectId)
  const ids = await w.t.db.withOrg(
    A,
    async (tx) => {
      const out: string[] = []
      for (let i = 0; i < 200; i++) out.push((await createSpec(tx, sctx, person(P.ben), projectId, { name: `Refunds ${i}`, type: 'feature', flow: 'quick', features: [feature] } as Parameters<typeof createSpec>[4])).spec.id)
      return out
    },
    { userId: P.ben.userId },
  )
  await w.t.admin`delete from jobs where kind = ${JOB}`
  const rule = FeatureRuleList.parse((await w.call(P.ann, 'GET', `${org()}/documents/${feature}/rules`)).body).items.find((r) => r.ref === 'REQ-REF-001')
  await w.t.admin`
    insert into spec_rule_changes (id, org_id, project_id, rule_id, spec_id, criterion_id, criterion_text, action, status, source, created_by, created_at)
    select gen_random_uuid(), ${A}, ${projectId}, ${rule!.id}, s, '1.1', ${DAYS(30)}, 'change', 'active', 'person', ${P.ben.userId}, now() from unnest(${`{${ids.join(',')}}`}::uuid[]) s`
  const ann = await aSpec(P.ann, projectId, 'Fast refunds', { features: [feature], criteria: [DAYS(14)] })
  await look()

  const started = performance.now()
  await link(P.ann, ann, feature, 'REQ-REF-001')
  const saving = performance.now() - started
  const queued = (await w.t.admin`select count(*)::int as n from jobs where kind = ${JOB} and status = 'queued'`) as Array<{ n: number }>
  expect(queued[0]!.n).toBe(1)
  // the comparison is not part of saving: nothing says "conflict" before the job ran, but for what is worked out when read
  const at = performance.now()
  await look()
  const looking = performance.now() - at
  const list = await overlaps(P.ann, ann)
  expect(list.total).toBe(200)
  expect(list.items).toHaveLength(OVERLAP_LIMITS.listed)
  expect(list.items.every((o) => o.level === 'conflict' && o.rules[0]!.verdict === 'contradict')).toBe(true)
  // one notice for each pair on Ben's side, one for all of them on Ann's side
  expect((await told(P.ann, ann)).filter((t) => t.startsWith('conflict'))).toEqual(['conflict:200'])
  expect((await w.t.admin`select count(*)::int as n from notifications where user_id = ${P.ben.userId} and type = 'specs.overlap.conflict' and payload->>'projectId' = ${projectId}`)[0]).toEqual({ n: 200 })
  console.log(`[IMP-6] 200 open specs: saving a link ${saving.toFixed(0)} ms, the job ${looking.toFixed(0)} ms`)
  expect(saving).toBeLessThan(2_000)
  expect(looking).toBeLessThan(30_000)
})
