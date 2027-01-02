/**
 * SGN-5 on PostgreSQL: requests between projects through the real routes, with a clock the tests move.
 *
 * - sent for a work item or a spec to a project that takes requests; accepted with a new or an existing item, refused,
 *   accepted again, withdrawn; the date of the promise is the due date of the item that answers, both ways;
 * - what each side sees of the other: its project's name and its item's key, and nothing else;
 * - who may do what: every role on both sides, the person a project names, another organisation, signed out;
 * - the work item waits: its page, the lists, the brief, a run in the cloud, `tasks.md`;
 * - circles over two and three projects, also when two people close one at the same time;
 * - one side archived or its system switched off, a project, an item or a spec deleted; five working days without an answer; the kill switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import {
  PROJECT_REQUEST_LIMITS,
  ProjectRequest,
  ProjectRequestList,
  ProjectRequestTargets,
  WorkItemDetail,
  WorkItemQueryPage,
  type SpecsRole,
} from '@nexgile/platform-client'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { createCloudRun } from '../../handoff/service.ts'
import { handoffEnvOf } from '../../handoff/env.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { applyServerChange, startCollab, type CollabService } from '../collab/index.ts'
import { remindUnanswered, requestRemindersEnv, type RequestRemindersEnv } from '../project-requests/reminders.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { RECONCILE_JOB } from '../work-items/queue.ts'
import { applyStatusFromPullRequest } from '../work-items/service.ts'
import { registerWorkItemJobs, startWorkItems, workItemsEnv } from '../work-items/sync.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let queue: JobQueue
let sctx: SpecsContext
let collab: CollabService
let stopItems: () => void = () => {}
let reminders: RequestRemindersEnv
let A = ''
let tests = 0
/** Monday, 3 May 2027, 09:00 UTC. */
const START = Date.parse('2027-05-03T09:00:00Z')
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
/** `owner` owns the organisation; `ann` and `ben` work in one project each; `rob` is named for requests; `eve` has no role anywhere. */
const P = {} as Record<'owner' | 'ann' | 'ben' | 'rob' | 'vera' | 'eve' | 'outsider', Person>
const NAMES = { owner: 'Olga Owner', ann: 'Ann Asker', ben: 'Ben Builder', rob: 'Rob Receiver', vera: 'Vera Viewer', eve: 'Eve Elsewhere' } as const

beforeAll(async () => {
  w = await orgsWorld()
  w.clock.now = START
  c = await twoOrgs(w, 'preq')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['ann', 'ben', 'rob', 'vera', 'eve'] as const) {
    P[who] = await w.signIn(`preq-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  for (const [who, name] of Object.entries(NAMES)) await w.t.admin`update users set display_name = ${name} where id = ${P[who as keyof typeof NAMES].userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.project_requests', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 50, materializeMaxMs: 300 }
  collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  stopItems = startWorkItems(workItemsEnv(w.deps))
  registerWorkItemJobs(registry)
  reminders = { ...requestRemindersEnv(w.deps), logger: log.logger, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  stopItems()
  await collab?.close()
  await w?.close()
})

beforeEach(() => {
  // two minutes after the test before, so that its limits per minute are unused
  w.clock.now = START + ++tests * 121_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const base = (projectId: string, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/requests`
const api = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)
const day = (days: number) => new Date(w.clock.now + days * 86_400_000).toISOString().slice(0, 10)
const scalar = async (q: Promise<unknown>) => Object.values(((await q) as Array<Record<string, unknown>>)[0] ?? {})[0]
const refusal = (r: { status: number; body: { error?: { code: string; details?: { reason?: string } } } }) => [r.status, r.body.error?.code, ...(r.body.error?.details?.reason ? [r.body.error.details.reason] : [])]

let keys = 0
interface Project {
  id: string
  key: string
  name: string
}
/** A project of the organisation with its members; private unless said, and it takes requests unless said. */
async function aProject(name: string, members: Partial<Record<keyof typeof P, SpecsRole>> = {}, opts: { visibility?: 'private' | 'organisation'; takes?: boolean; person?: Person | null } = {}): Promise<Project> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const key = `R${(++keys).toString(36).toUpperCase().padStart(2, '0')}`
  const project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createProject(tx, sctx, owner, { name, key, description: 'SGN-5', visibility: opts.visibility ?? 'private' })
      for (const [who, role] of Object.entries(members)) await putMember(tx, sctx, owner, made.id, P[who as keyof typeof P].userId, role)
      return made
    },
    { userId: P.owner.userId },
  )
  if (opts.takes !== undefined || opts.person !== undefined || (opts.visibility ?? 'private') === 'private') {
    const res = await api(P.owner, 'PUT', `${base(project.id)}/settings`, { allowed: opts.takes ?? true, personId: opts.person?.userId ?? null })
    expect(res.status).toBe(200)
  }
  return { id: project.id, key, name }
}

/** Ann's project and Ben's: neither has a role on the other's. */
async function twoProjects(): Promise<{ asking: Project; receiving: Project }> {
  const n = ++keys
  return { asking: await aProject(`Billing ${n}`, { ann: 'editor', vera: 'viewer' }), receiving: await aProject(`Customers ${n}`, { ben: 'admin', rob: 'editor' }) }
}

async function anItem(who: Person, project: Project, body: Record<string, unknown> = {}): Promise<WorkItemDetail> {
  const res = await api(who, 'POST', `${org()}/spec-projects/${project.id}/work-items`, { title: 'Send invoices by email', ...body })
  expect(res.status).toBe(201)
  return WorkItemDetail.parse(res.body)
}
const getItem = async (who: Person, ref: string) => WorkItemDetail.parse((await api(who, 'GET', `${org()}/work-items/${ref}`)).body)
async function patchItem(who: Person, ref: string, body: Record<string, unknown>) {
  const { version } = await getItem(who, ref)
  const res = await api(who, 'PATCH', `${org()}/work-items/${ref}`, { version, ...body })
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
  return res
}

const ask = (who: Person | null, from: Project, to: Project, body: Record<string, unknown>) => api(who, 'POST', base(from.id), { toProjectId: to.id, title: 'Add an invoice address to customers', need: 'We send invoices from June on.\nToday a customer has one address.', neededBy: day(12), ...body })
async function sent(from: Project, to: Project, body: Record<string, unknown>, who = P.ann): Promise<ProjectRequest> {
  const res = await ask(who, from, to, body)
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 201, error: undefined })
  return ProjectRequest.parse(res.body)
}
const read = async (who: Person, side: Project, id: string) => ProjectRequest.parse((await api(who, 'GET', `${base(side.id)}/${id}`)).body)
const act = (who: Person | null, side: Project, id: string, what: string, body: Record<string, unknown>) => api(who, what === '' ? 'PATCH' : 'POST', `${base(side.id)}/${id}${what && `/${what}`}`, body)
/** Does something with the request at the version the person reads. */
async function done(who: Person, side: Project, id: string, what: string, body: Record<string, unknown> = {}): Promise<ProjectRequest> {
  const { version } = await read(who, side, id)
  const res = await act(who, side, id, what, { version, ...body })
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
  return ProjectRequest.parse(res.body)
}

type Notice = { type: string; kind: string | null; payload: Record<string, unknown> }
/** The notices somebody got about a request, oldest first. */
async function notices(who: Person, id: string): Promise<Notice[]> {
  const rows = (await w.t.admin`select type, payload from notifications where user_id = ${who.userId} and type like 'specs.project_request.%' and payload->>'requestId' = ${id} order by created_at, id`) as Array<{ type: string; payload: Record<string, unknown> }>
  return rows.map((r) => ({ type: r.type.replace('specs.project_request.', ''), kind: (r.payload.kind as string | undefined) ?? null, payload: r.payload }))
}
const told = async (who: Person, id: string) => (await notices(who, id)).map((n) => (n.kind ? `${n.type}:${n.kind}` : n.type))

async function runJobs(kind: string): Promise<Array<Error | null>> {
  const def = registry.get(kind)!
  const out: Array<Error | null> = []
  for (const job of await queue.claim('preq-worker', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'preq-worker')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'preq-worker', err)
      out.push(err as Error)
    }
  }
  return out
}

// ── the life of a request ───────────────────────────────────────────────────

describe('a request', () => {
  test('is sent, accepted for 12 May, shown on both items; the move to 20 May warns the asking side the same day; done makes it done', async () => {
    const { asking, receiving } = await twoProjects()
    const item = await anItem(P.ann, asking, { assigneeId: P.ann.userId })
    const r = await sent(asking, receiving, { item: item.key, neededBy: '2027-05-15' })
    expect(r).toMatchObject({ key: `${asking.key}-R1`, side: 'asked', state: 'sent', neededBy: '2027-05-15', acceptedFor: null, otherItemKey: null, warnings: [], allowed: ['edit', 'withdraw'], version: 1 })
    expect(r.project).toEqual({ name: receiving.name, key: null, gone: false })
    expect(r.item).toEqual({ id: item.id, key: item.key, title: item.title, status: 'backlog' })
    expect(r.by).toEqual({ userId: P.ann.userId, displayName: NAMES.ann })
    expect(await told(P.ben, r.id)).toEqual(['received'])
    expect(await told(P.ann, r.id)).toEqual([])

    const accepted = await done(P.ben, receiving, r.id, 'accept', { date: '2027-05-12' })
    expect(accepted).toMatchObject({ side: 'received', state: 'accepted', acceptedFor: '2027-05-12', warnings: [], otherItemKey: item.key, allowed: ['refuse', 'move'], need: r.need })
    expect(accepted.project).toEqual({ name: asking.name, key: null, gone: false })
    const made = await getItem(P.ben, accepted.item!.key)
    expect(made).toMatchObject({ title: r.title, dueDate: '2027-05-12', status: 'backlog', projectId: receiving.id, waitsFor: [] })
    expect(made.description.purpose).toBe(r.need)
    expect(await told(P.ann, r.id)).toEqual(['answered:accepted'])

    // both items show it with the date promised
    const seen = { id: r.id, key: r.key, title: r.title, state: 'accepted' as const, neededBy: '2027-05-15', acceptedFor: '2027-05-12', warnings: [] }
    expect((await getItem(P.ann, item.key)).requests).toEqual({ asked: [{ ...seen, projectName: receiving.name, otherItemKey: made.key }], answers: [] })
    expect(made.requests).toEqual({ asked: [], answers: [{ ...seen, projectName: asking.name, otherItemKey: item.key }] })

    // the date of the work item moves: the asking side hears it now, not at some later run
    await patchItem(P.rob, made.key, { dueDate: '2027-05-20' })
    expect(await read(P.ann, asking, r.id)).toMatchObject({ state: 'accepted', acceptedFor: '2027-05-20', warnings: ['late'], version: 3 })
    expect((await getItem(P.ann, item.key)).requests!.asked[0]).toMatchObject({ acceptedFor: '2027-05-20', warnings: ['late'] })
    const all = await notices(P.ann, r.id)
    expect(all.at(-1)).toEqual({ type: 'warning', kind: 'late', payload: { projectId: asking.id, projectKey: asking.key, requestId: r.id, requestKey: r.key, otherProject: receiving.name, neededBy: '2027-05-15', date: '2027-05-20', kind: 'late' } })

    // from the request the date of the work item moves too
    const back = await done(P.ben, receiving, r.id, 'date', { date: '2027-05-14' })
    expect(back).toMatchObject({ acceptedFor: '2027-05-14', warnings: [] })
    expect((await getItem(P.ben, made.key)).dueDate).toBe('2027-05-14')
    expect(await told(P.ann, r.id)).toEqual(['answered:accepted', 'warning:late', 'warning:moved'])

    await patchItem(P.rob, made.key, { status: 'done' })
    expect(await read(P.ann, asking, r.id)).toMatchObject({ state: 'done', acceptedFor: '2027-05-14', warnings: [], allowed: [] })
    expect((await told(P.ann, r.id)).at(-1)).toBe('answered:done')
    // open again: it waits again, and the asking side hears
    await patchItem(P.rob, made.key, { status: 'in_progress', takeOver: true })
    expect((await read(P.ann, asking, r.id)).state).toBe('accepted')
    expect((await told(P.ann, r.id)).at(-1)).toBe('warning:reopened')
  })

  test('refused with a reason, accepted after all, refused again, withdrawn for good', async () => {
    const { asking, receiving } = await twoProjects()
    const item = await anItem(P.ann, asking)
    const r = await sent(asking, receiving, { item: item.id })
    const no = await done(P.ben, receiving, r.id, 'refuse', { reason: 'We rebuild customers in June.' })
    expect(no).toMatchObject({ state: 'refused', reason: 'We rebuild customers in June.', acceptedFor: null, item: null, allowed: ['accept'] })
    expect(await read(P.ann, asking, r.id)).toMatchObject({ state: 'refused', reason: 'We rebuild customers in June.', by: { userId: P.ann.userId }, allowed: [] })
    expect(await told(P.ann, r.id)).toEqual(['answered:refused'])
    expect(JSON.stringify(await notices(P.ann, r.id))).not.toContain('June')
    // an answer takes another person's name to its own side only
    expect(JSON.stringify(await read(P.ann, asking, r.id))).not.toContain(NAMES.ben)

    const yes = await done(P.ben, receiving, r.id, 'accept', { date: day(3) })
    expect(yes).toMatchObject({ state: 'accepted', reason: null, by: { userId: P.ben.userId, displayName: NAMES.ben } })
    const first = yes.item!
    await done(P.ben, receiving, r.id, 'refuse', { reason: 'Not this year.' })
    // the item stays in its project, and has nothing to do with the request any more
    expect((await getItem(P.ben, first.key)).requests).toBeUndefined()
    await patchItem(P.ben, first.key, { status: 'done' })
    expect((await read(P.ann, asking, r.id)).state).toBe('refused')

    await done(P.ben, receiving, r.id, 'accept', { date: day(5) })
    const gone = await done(P.ann, asking, r.id, 'withdraw')
    expect(gone).toMatchObject({ state: 'withdrawn', allowed: [] })
    expect((await told(P.ben, r.id)).at(-1)).toBe('changed:withdrawn')
    for (const [who, side, what, body] of [
      [P.ann, asking, 'withdraw', {}],
      [P.ann, asking, '', { title: 'Another title' }],
      [P.ben, receiving, 'accept', { date: day(5) }],
      [P.ben, receiving, 'refuse', { reason: 'x' }],
    ] as const) {
      expect(refusal(await act(who, side, r.id, what, { version: gone.version, ...body }))).toEqual([409, 'conflict', 'withdrawn'])
    }
  })

  test('is answered by an item that is there already: its date is set, a done one makes the request done, one item answers two', async () => {
    const { asking, receiving } = await twoProjects()
    const item = await anItem(P.ann, asking)
    const theirs = await anItem(P.ben, receiving, { title: 'Several addresses', startDate: day(2), dueDate: day(30) })
    const one = await sent(asking, receiving, { item: item.key })
    const two = await sent(asking, receiving, { item: item.key, title: 'And a delivery address' })
    expect(two.key).toBe(`${asking.key}-R2`)
    // before the item starts, and in the past
    const early = await act(P.ben, receiving, one.id, 'accept', { version: 1, date: day(1), item: theirs.key })
    expect([early.status, early.body.error.details]).toEqual([400, [{ path: 'body.date', message: 'must not be before the start date of the work item' }]])
    expect((await act(P.ben, receiving, one.id, 'accept', { version: 1, date: day(-1) })).body.error.details[0].path).toBe('body.date')

    expect(await done(P.ben, receiving, one.id, 'accept', { date: day(6), item: theirs.key })).toMatchObject({ state: 'accepted', acceptedFor: day(6), item: { key: theirs.key } })
    expect((await getItem(P.ben, theirs.key)).dueDate).toBe(day(6))
    // the second promise moves the first one with it
    await done(P.ben, receiving, two.id, 'accept', { date: day(8), item: theirs.id })
    expect((await read(P.ann, asking, one.id)).acceptedFor).toBe(day(8))
    expect(await told(P.ann, one.id)).toEqual(['answered:accepted', 'warning:moved'])
    expect((await getItem(P.ben, theirs.key)).requests!.answers.map((a) => a.key)).toEqual([two.key, one.key])

    const finished = await anItem(P.ben, receiving, { title: 'Was done last week' })
    await patchItem(P.ben, finished.key, { status: 'done' })
    const three = await sent(asking, receiving, { item: item.key })
    expect(await done(P.ben, receiving, three.id, 'accept', { date: day(1), item: finished.key })).toMatchObject({ state: 'done', acceptedFor: day(1), warnings: [] })
    expect(await told(P.ann, three.id)).toEqual(['answered:done'])
    expect((await getItem(P.ben, finished.key)).dueDate).toBeNull()

    // of the asking project, canceled, or not there
    const four = await sent(asking, receiving, { item: item.key })
    const canceled = await anItem(P.ben, receiving)
    await api(P.ben, 'POST', `${org()}/work-items/${canceled.key}/cancel`, {})
    for (const ref of [item.key, canceled.key, `${receiving.key}-999`]) {
      const res = await act(P.ben, receiving, four.id, 'accept', { version: 1, date: day(4), item: ref })
      expect([res.status, res.body.error.details[0].path]).toEqual([400, 'body.item'])
    }
  })

  test('when the item that answers is canceled or deleted, the asking side is warned and the other may answer again', async () => {
    const { asking, receiving } = await twoProjects()
    const item = await anItem(P.ann, asking)
    const r = await sent(asking, receiving, { item: item.key })
    const first = (await done(P.ben, receiving, r.id, 'accept', { date: day(4) })).item!
    const canceled = await api(P.ben, 'POST', `${org()}/work-items/${first.key}/cancel`, {})
    expect(canceled.status).toBe(200)
    expect(await read(P.ann, asking, r.id)).toMatchObject({ state: 'accepted', acceptedFor: day(4), warnings: ['item_canceled'] })
    expect((await told(P.ann, r.id)).at(-1)).toBe('warning:item_canceled')
    expect((await read(P.ben, receiving, r.id)).allowed).toEqual(['accept', 'refuse'])
    const at = (await read(P.ben, receiving, r.id)).version
    expect(refusal(await act(P.ben, receiving, r.id, 'date', { version: at, date: day(5) }))).toEqual([409, 'conflict', 'item_canceled'])

    const second = (await done(P.ben, receiving, r.id, 'accept', { date: day(6) })).item!
    expect(second.key).not.toBe(first.key)
    expect((await api(P.ben, 'DELETE', `${org()}/work-items/${second.key}`)).status).toBe(204)
    expect(await read(P.ann, asking, r.id)).toMatchObject({ state: 'accepted', acceptedFor: day(6), otherItemKey: null, warnings: ['item_canceled'] })
    expect(await told(P.ann, r.id)).toEqual(['answered:accepted', 'warning:item_canceled', 'answered:accepted', 'warning:item_canceled'])
    // no longer answered: accepting with a third one is possible
    expect((await done(P.ben, receiving, r.id, 'accept', { date: day(7) })).warnings).toEqual([])

    // and the other way: what it was asked for is canceled, then deleted
    await api(P.ann, 'POST', `${org()}/work-items/${item.key}/cancel`, {})
    expect((await read(P.ben, receiving, r.id)).warnings).toEqual(['asking_canceled'])
    expect((await told(P.ben, r.id)).at(-1)).toBe('changed:asking_canceled')
    expect((await api(P.owner, 'DELETE', `${org()}/work-items/${item.key}`)).status).toBe(204)
    expect(await read(P.ann, asking, r.id)).toMatchObject({ state: 'accepted', item: null, warnings: ['asking_canceled'], allowed: ['edit', 'withdraw'] })
    expect((await told(P.ben, r.id)).filter((n) => n === 'changed:asking_canceled')).toHaveLength(1)
  })

  test('is edited by the asking side; an old version, a past date and nothing to change are refused', async () => {
    const { asking, receiving } = await twoProjects()
    const r = await sent(asking, receiving, { item: (await anItem(P.ann, asking)).key })
    const edited = await done(P.ann, asking, r.id, '', { title: 'Two addresses for a customer', neededBy: day(20) })
    expect(edited).toMatchObject({ title: 'Two addresses for a customer', neededBy: day(20), version: 2 })
    expect(await told(P.ben, r.id)).toEqual(['received', 'changed:edited'])
    // the same values change nothing and tell nobody
    expect((await done(P.ann, asking, r.id, '', { title: 'Two addresses for a customer' })).version).toBe(2)
    expect(refusal(await act(P.ann, asking, r.id, '', { version: 1, title: 'x' }))).toEqual([409, 'version_conflict'])
    expect((await act(P.ann, asking, r.id, '', { version: 2, neededBy: day(-1) })).status).toBe(400)
    expect((await act(P.ann, asking, r.id, '', { version: 2 })).status).toBe(400)
    // sooner than promised: late from now on
    await done(P.ben, receiving, r.id, 'accept', { date: day(18) })
    expect((await done(P.ann, asking, r.id, '', { neededBy: day(10) })).warnings).toEqual(['late'])
  })
})

// ── what each side sees ─────────────────────────────────────────────────────

describe('what each side sees of the other', () => {
  test("its project's name and its item's key, and no more; the item and the project stay closed, the project's key opens with a role", async () => {
    const { asking, receiving } = await twoProjects()
    const item = await anItem(P.ann, asking, { title: 'Invoices of a secret customer' })
    const r = await sent(asking, receiving, { item: item.key })
    const theirs = await anItem(P.ben, receiving, { title: 'Rebuild of the vault', description: { purpose: 'Nobody outside knows of the vault.' } })
    await done(P.ben, receiving, r.id, 'accept', { date: day(5), item: theirs.key })

    const [askingSide, receivingSide] = [await api(P.ann, 'GET', `${base(asking.id)}/${r.id}`), await api(P.ben, 'GET', `${base(receiving.id)}/${r.id}`)]
    expect(askingSide.body).toMatchObject({ project: { name: receiving.name, key: null }, otherItemKey: theirs.key, item: { key: item.key } })
    expect(receivingSide.body).toMatchObject({ project: { name: asking.name, key: null }, otherItemKey: item.key, item: { key: theirs.key } })
    const onItem = await api(P.ann, 'GET', `${org()}/work-items/${item.key}?include=brief`)
    const list = await api(P.ann, 'GET', `${base(asking.id)}?side=asked`)
    for (const text of [askingSide.text, onItem.text, list.text]) for (const word of ['vault', theirs.id, receiving.id, NAMES.ben, P.ben.userId]) expect(text).not.toContain(word)
    const onTheirs = await api(P.ben, 'GET', `${org()}/work-items/${theirs.key}?include=brief`)
    const received = await api(P.ben, 'GET', `${base(receiving.id)}?side=received`)
    for (const text of [receivingSide.text, onTheirs.text, received.text]) for (const word of ['secret customer', item.id, asking.id, NAMES.ann, P.ann.userId]) expect(text).not.toContain(word)

    // the key and the id of the other item open nothing
    for (const [who, ref, project] of [[P.ann, theirs, receiving], [P.ben, item, asking]] as const) {
      for (const path of [`${org()}/work-items/${ref.key}`, `${org()}/work-items/${ref.id}`, `${org()}/spec-projects/${project.id}`, `${base(project.id)}/${r.id}`, `${base(project.id)}?side=asked`]) {
        expect([path, (await api(who, 'GET', path)).status]).toEqual([path, 404])
      }
    }
    // the activity of each side: the person of its own, nobody of the other
    const events = (await w.t.admin`select project_id as "projectId", verb, actor_user_id as actor, data from spec_activity where object_id = ${r.id} order by id`) as Array<{ projectId: string; verb: string; actor: string | null; data: Record<string, unknown> }>
    expect(events.map((e) => [e.projectId === asking.id ? 'asked' : 'received', e.verb.split('.').at(-1), e.actor])).toEqual([
      ['asked', 'sent', P.ann.userId],
      ['received', 'sent', null],
      ['asked', 'accepted', null],
      ['received', 'accepted', P.ben.userId],
    ])
    expect(JSON.stringify(events)).not.toContain('invoice address')
    expect(JSON.stringify(events)).not.toContain('vault')

    // someone with a role on both reads the other project's key too
    expect((await read(P.owner, asking, r.id)).project).toEqual({ name: receiving.name, key: receiving.key, gone: false })
    await api(P.ben, 'PUT', `${org()}/spec-projects/${receiving.id}/members/${P.ann.userId}`, { role: 'viewer' })
    expect((await read(P.ann, asking, r.id)).project).toEqual({ name: receiving.name, key: receiving.key, gone: false })
    expect((await api(P.ann, 'GET', `${org()}/work-items/${theirs.key}`)).status).toBe(200)
  })

  test('every role on both sides, the person a project names, another organisation, and signed out', async () => {
    const roles = { ann: 'editor', ben: 'admin', rob: 'commenter', vera: 'viewer' } as const
    const asking = await aProject('Roles asking', roles)
    const receiving = await aProject('Roles receiving', roles)
    const item = await anItem(P.ann, asking)
    const fresh = () => sent(asking, receiving, { item: item.key })
    const who = { owner: P.owner, admin: P.ben, editor: P.ann, commenter: P.rob, viewer: P.vera, none: P.eve, other: P.outsider, 'signed out': null }
    const got: Record<string, Record<string, number>> = {}
    const note = (what: string, name: string, status: number) => ((got[what] ??= {})[name] = status)
    for (const [name, person] of Object.entries(who)) {
      const r = await fresh()
      note('list', name, (await api(person, 'GET', `${base(asking.id)}?side=asked`)).status)
      note('get', name, (await api(person, 'GET', `${base(asking.id)}/${r.id}`)).status)
      note('targets', name, (await api(person, 'GET', `${base(asking.id)}/targets`)).status)
      note('send', name, (await ask(person, asking, receiving, { item: item.key })).status)
      note('edit', name, (await act(person, asking, r.id, '', { version: 1, title: `By ${name}` })).status)
      const at = name === 'viewer' || name === 'commenter' || person === null || name === 'none' || name === 'other' ? 1 : 2
      note('accept', name, (await act(person, receiving, r.id, 'accept', { version: at, date: day(3) })).status)
      note('date', name, (await act(person, receiving, r.id, 'date', { version: at + 1, date: day(4) })).status)
      note('refuse', name, (await act(person, receiving, r.id, 'refuse', { version: at + 2, reason: 'No.' })).status)
      note('withdraw', name, (await act(person, asking, (await fresh()).id, 'withdraw', { version: 1 })).status)
      note('settings', name, (await api(person, 'PUT', `${base(receiving.id)}/settings`, { allowed: true, personId: null })).status)
      w.clock.now += 61_000
    }
    const all = (owner: number, admin: number, editor: number, reader: number) => ({ owner, admin, editor, commenter: reader, viewer: reader, none: 404, other: 404, 'signed out': 401 })
    expect(got).toEqual({
      list: all(200, 200, 200, 200),
      get: all(200, 200, 200, 200),
      targets: all(200, 200, 200, 403),
      send: all(201, 201, 201, 403),
      edit: all(200, 200, 200, 403),
      accept: all(200, 200, 403, 403),
      date: all(200, 200, 403, 403),
      refuse: all(200, 200, 403, 403),
      withdraw: all(200, 200, 200, 403),
      settings: all(200, 200, 403, 403),
    })
    // through a token of another organisation's path, or with ids of the two projects mixed
    const r = await fresh()
    expect((await api(P.owner, 'GET', `${base(asking.id, c.orgB.id)}/${r.id}`)).status).toBe(404)
    const third = await aProject('Roles elsewhere', { ann: 'admin' })
    expect((await api(P.ann, 'GET', `${base(third.id)}/${r.id}`)).status).toBe(404)
    expect((await act(P.ann, third, r.id, 'withdraw', { version: 1 })).status).toBe(404)
    // the right person on the wrong side
    expect(refusal(await act(P.ben, asking, r.id, 'accept', { version: 1, date: day(2) }))).toEqual([409, 'conflict', 'other_side'])
    expect(refusal(await act(P.ben, receiving, r.id, 'withdraw', { version: 1 }))).toEqual([409, 'conflict', 'other_side'])
    expect(refusal(await act(P.ben, receiving, r.id, '', { version: 1, title: 'x' }))).toEqual([409, 'conflict', 'other_side'])
  })
})

// ── the lists, a spec, settings ─────────────────────────────────────────────

describe('the lists of a project', () => {
  test('what it needs and what others need from it, by state and by page, with the counts of open ones', async () => {
    const { asking, receiving } = await twoProjects()
    const item = await anItem(P.ann, asking)
    const list = async (who: Person, side: Project, query: string) => ProjectRequestList.parse((await api(who, 'GET', `${base(side.id)}?${query}`)).body)
    expect(await list(P.ann, asking, 'side=asked')).toEqual({ items: [], nextCursor: null, counts: { asked: 0, received: 0 }, settings: { allowed: true, person: null }, mayAsk: true, mayChangeSettings: false })
    const made: ProjectRequest[] = []
    for (let i = 0; i < 5; i++) made.push(await sent(asking, receiving, { item: item.key, title: `Number ${i + 1}` }))
    await done(P.ben, receiving, made[0]!.id, 'refuse', { reason: 'No.' })
    await done(P.ben, receiving, made[1]!.id, 'accept', { date: day(3) })
    await done(P.ann, asking, made[2]!.id, 'withdraw')
    const titles = (l: ProjectRequestList) => l.items.map((i) => i.title.replace('Number ', '')).join('')
    const one = await list(P.ann, asking, 'side=asked&limit=2')
    expect([titles(one), one.counts]).toEqual(['54', { asked: 3, received: 0 }])
    const two = await list(P.ann, asking, `side=asked&limit=2&cursor=${one.nextCursor}`)
    const three = await list(P.ann, asking, `side=asked&limit=2&cursor=${two.nextCursor}`)
    expect([titles(two), titles(three), three.nextCursor]).toEqual(['32', '1', null])
    for (const [show, want] of [['open', '542'], ['sent', '54'], ['accepted', '2'], ['refused', '1'], ['withdrawn', '3'], ['done', '']] as const) {
      expect([show, titles(await list(P.ann, asking, `side=asked&show=${show}`))]).toEqual([show, want])
      expect([show, titles(await list(P.ben, receiving, `side=received&show=${show}`))]).toEqual([show, want])
    }
    expect(await list(P.ben, receiving, 'side=received')).toMatchObject({ counts: { asked: 0, received: 3 }, mayAsk: true, mayChangeSettings: true })
    expect(titles(await list(P.ann, asking, 'side=received'))).toBe('')
    expect((await api(P.ann, 'GET', `${base(asking.id)}`)).status).toBe(400)
    expect((await api(P.ann, 'GET', `${base(asking.id)}?side=asked&show=soon`)).status).toBe(400)
    // SGN-4.2: those that come later than they are needed, as a programme counts them; both sides read the same
    expect(titles(await list(P.ann, asking, 'side=asked&show=late'))).toBe('')
    await done(P.ben, receiving, made[3]!.id, 'accept', { date: day(60) })
    expect([titles(await list(P.ann, asking, 'side=asked&show=late')), titles(await list(P.ben, receiving, 'side=received&show=late'))]).toEqual(['4', '4'])
  })

  test('a request for a spec: listed with those of its work items, warned of when the spec is deleted', async () => {
    const { asking, receiving } = await twoProjects()
    const spec = await aSpec(asking, 'Invoices')
    const other = await aSpec(asking, 'Reminders')
    const item = await anItem(P.ann, asking, { specId: spec.id })
    const forSpec = await sent(asking, receiving, { specId: spec.id, title: 'For the spec' })
    expect(forSpec).toMatchObject({ item: null, spec: { id: spec.id, slug: spec.slug, title: 'Invoices' }, otherItemKey: null })
    await sent(asking, receiving, { item: item.key, title: 'For its item' })
    await sent(asking, receiving, { specId: other.id, title: 'For the other one' })
    const of = async (id: string) => ((await api(P.ann, 'GET', `${base(asking.id)}?side=asked&specId=${id}`)).body.items as ProjectRequest[]).map((i) => i.title)
    expect(await of(spec.id)).toEqual(['For its item', 'For the spec'])
    expect(await of(other.id)).toEqual(['For the other one'])
    // the other side reads nothing of the spec; its own spec's requests are found by the item that answers
    expect(JSON.stringify(await read(P.ben, receiving, forSpec.id))).not.toContain('Invoices')
    const theirSpec = await aSpec(receiving, 'Addresses')
    const theirs = await anItem(P.ben, receiving, { specId: theirSpec.id })
    await done(P.ben, receiving, forSpec.id, 'accept', { date: day(4), item: theirs.key })
    expect(((await api(P.ben, 'GET', `${base(receiving.id)}?side=received&specId=${theirSpec.id}`)).body.items as ProjectRequest[]).map((i) => i.title)).toEqual(['For the spec'])
    expect(((await api(P.ben, 'GET', `${base(receiving.id)}?side=received&specId=${spec.id}`)).body.items as unknown[]).length).toBe(0)

    // both, neither, one of another project, a deleted one
    for (const [body, path] of [
      [{ item: item.key, specId: spec.id }, 'body.item'],
      [{}, 'body.item'],
      [{ specId: theirSpec.id }, 'body.specId'],
      [{ item: theirs.key }, 'body.item'],
    ] as const) {
      const res = await ask(P.ann, asking, receiving, body)
      expect([res.status, res.body.error.details[0].path]).toEqual([400, path])
    }
    expect((await api(P.owner, 'DELETE', `${org()}/specs/${spec.id}`)).status).toBeLessThan(300)
    expect(await read(P.ann, asking, forSpec.id)).toMatchObject({ spec: null, warnings: ['asking_canceled'], allowed: ['edit', 'withdraw'] })
    expect((await ask(P.ann, asking, receiving, { specId: spec.id })).status).toBe(400)
  })

  test('whether a project takes requests: one the organisation sees does until it says no, a private one does not until it says yes', async () => {
    const asking = await aProject('Settings asking', { ann: 'editor' })
    const item = await anItem(P.ann, asking)
    const open = await aProject('Settings Open for all', {}, { visibility: 'organisation' })
    const closed = await aProject('Settings Closed', {}, { visibility: 'organisation', takes: false })
    const secret = { ...(await aProject('Settings Secret', {}, { takes: false })) }
    const secretYes = await aProject('Settings Secret yes', {}, { takes: true })
    const targets = async (q: string) => ProjectRequestTargets.parse((await api(P.ann, 'GET', `${base(asking.id)}/targets?q=${encodeURIComponent(q)}`)).body)
    // the key only of a project that the person who asks may see: it tells two of one name apart, and of a private one it says nothing
    expect(await targets('settings ')).toEqual({ items: [{ id: open.id, name: open.name, key: open.key }, { id: secretYes.id, name: secretYes.name }], more: false })
    expect((await targets('  secret YES ')).items.map((i) => i.id)).toEqual([secretYes.id])
    expect((await targets('%')).items).toEqual([])
    // the same answer for a project that takes none, is archived, is the project itself, of another organisation, or does not exist
    const archived = await aProject('Settings Archived', {}, { takes: true })
    expect((await api(P.owner, 'DELETE', `${org()}/spec-projects/${archived.id}`)).status).toBe(202)
    const foreign = (await w.t.db.withOrg(c.orgB.id, (tx) => createProject(tx, sctx, { userId: P.outsider.userId, source: 'person' }, { name: 'Settings Foreign', key: 'SFOR', description: '', visibility: 'organisation' }), { userId: P.outsider.userId })).id
    const answers = new Set<string>()
    for (const id of [closed.id, secret.id, archived.id, asking.id, foreign, Bun.randomUUIDv7()]) {
      const res = await ask(P.ann, asking, { id } as Project, { item: item.key })
      expect(res.status).toBe(400)
      answers.add(JSON.stringify(res.body.error.details))
    }
    expect([...answers]).toEqual([JSON.stringify([{ path: 'body.toProjectId', message: 'must be another project of the organisation that takes requests' }])])

    // one sent before the project said no is still answered
    const r = await sent(asking, open, { item: item.key })
    expect((await api(P.owner, 'PUT', `${base(open.id)}/settings`, { allowed: false, personId: null })).body).toEqual({ allowed: false, person: null })
    expect((await ask(P.ann, asking, open, { item: item.key })).status).toBe(400)
    expect((await done(P.owner, open, r.id, 'accept', { date: day(2) })).state).toBe('accepted')
    // other settings of the project are left as they are
    const settings = (await w.t.admin`select settings from spec_projects where id = ${open.id}`) as Array<{ settings: Record<string, unknown> }>
    expect(settings[0]!.settings.requests).toEqual({ allowed: false, personId: null })
  })

  test('the person a project names hears of requests and answers them; without their right to write, its Owners and Admins do again', async () => {
    const asking = await aProject('Named asking', { ann: 'editor' })
    const receiving = await aProject('Named receiving', { ben: 'admin', rob: 'editor', vera: 'viewer' })
    const item = await anItem(P.ann, asking)
    const put = (personId: string | null) => api(P.ben, 'PUT', `${base(receiving.id)}/settings`, { allowed: true, personId })
    for (const nobody of [P.vera, P.eve, P.outsider]) {
      const res = await put(nobody.userId)
      expect([res.status, res.body.error.details[0].path]).toEqual([400, 'body.personId'])
    }
    expect((await put(P.rob.userId)).body).toEqual({ allowed: true, person: { userId: P.rob.userId, displayName: NAMES.rob } })
    const r = await sent(asking, receiving, { item: item.key })
    expect([await told(P.rob, r.id), await told(P.ben, r.id), await told(P.owner, r.id)]).toEqual([['received'], [], []])
    expect((await read(P.rob, receiving, r.id)).allowed).toEqual(['accept', 'refuse'])
    // a manager still may, and the settings are theirs alone
    expect((await read(P.ben, receiving, r.id)).allowed).toEqual(['accept', 'refuse'])
    expect((await api(P.rob, 'PUT', `${base(receiving.id)}/settings`, { allowed: true, personId: null })).status).toBe(403)
    expect(await done(P.rob, receiving, r.id, 'accept', { date: day(3) })).toMatchObject({ state: 'accepted', by: { userId: P.rob.userId } })

    // a role that cannot write any more
    await api(P.ben, 'PUT', `${org()}/spec-projects/${receiving.id}/members/${P.rob.userId}`, { role: 'viewer' })
    const two = await sent(asking, receiving, { item: item.key })
    expect([await told(P.rob, two.id), await told(P.ben, two.id)]).toEqual([[], ['received']])
    expect((await read(P.rob, receiving, two.id)).allowed).toEqual([])
    // the same settings again are taken although the person could not be named anew
    expect((await put(P.rob.userId)).status).toBe(200)
  })
})

/** A feature spec of the project, by the owner. */
async function aSpec(project: Project, name: string, tasks?: string): Promise<{ id: string; slug: string; tasksDocumentId: string }> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const made = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, owner, project.id, { name, type: 'feature', description: 'SGN-5', ...(tasks ? { markdown: { tasks } } : {}) }), { userId: P.owner.userId })
  return { id: made.spec.id, slug: made.spec.slug, tasksDocumentId: made.documents.find((d) => d.kind === 'tasks')!.id }
}

// ── waiting ─────────────────────────────────────────────────────────────────

describe('the work item waits', () => {
  test('in the list, in the blocked filter and in the brief, until the request is done, refused or withdrawn', async () => {
    const { asking, receiving } = await twoProjects()
    const item = await anItem(P.ann, asking, { title: 'Waits for two' })
    const free = await anItem(P.ann, asking, { title: 'Waits for nothing' })
    const items = async (query: string) => WorkItemQueryPage.parse((await api(P.ann, 'GET', `${org()}/spec-projects/${asking.id}/work-items?${query}`)).body).items
    const section = (brief: string): string | null => brief.split('## Other projects\n\n')[1]?.split('\n\n')[0]?.trim() ?? null
    const seen = async () => ({
      list: Object.fromEntries((await items('fields=waitsFor')).map((i) => [i.key, i.openRequests ?? 0])),
      blocked: (await items('blocked=true')).map((i) => i.key),
      free: (await items('blocked=false')).map((i) => i.key),
      brief: section((await api(P.ann, 'GET', `${org()}/work-items/${item.key}?include=brief`)).body.brief),
    })
    expect(await seen()).toEqual({ list: { [item.key]: 0, [free.key]: 0 }, blocked: [], free: [item.key, free.key].sort(), brief: null })
    // not asked for, not sent: the list of an untouched project is as before
    expect((await items('fields=waitsFor')).every((i) => !('openRequests' in i))).toBe(true)

    const one = await sent(asking, receiving, { item: item.key, title: 'First' })
    const two = await sent(asking, receiving, { item: item.key, title: 'Second' })
    const three = await sent(asking, receiving, { item: item.key, title: 'Third' })
    const promised = await done(P.ben, receiving, one.id, 'accept', { date: day(9) })
    expect((await items('')).every((i) => !('openRequests' in i))).toBe(true)
    expect(await seen()).toEqual({
      list: { [item.key]: 3, [free.key]: 0 },
      blocked: [item.key],
      free: [free.key],
      brief: [
        `- Waits for ${one.key} First (${receiving.name}, ${promised.item!.key}): needed by ${day(12)}, promised for ${day(9)}`,
        `- Waits for ${two.key} Second (${receiving.name}): needed by ${day(12)}, not answered yet`,
        `- Waits for ${three.key} Third (${receiving.name}): needed by ${day(12)}, not answered yet`,
      ]
        .reverse()
        .join('\n'),
    })
    expect((await api(P.ben, 'GET', `${org()}/work-items/${promised.item!.key}?include=brief`)).body.brief).toContain(`## Other projects\n\n- Answers ${one.key} First (${asking.name}, ${item.key}): needed by ${day(12)}, promised for ${day(9)}`)

    await patchItem(P.ben, promised.item!.key, { status: 'done' })
    await done(P.ben, receiving, two.id, 'refuse', { reason: 'No.' })
    expect(await seen()).toMatchObject({ list: { [item.key]: 1 }, blocked: [item.key] })
    await done(P.ann, asking, three.id, 'withdraw')
    expect(await seen()).toEqual({ list: { [item.key]: 0, [free.key]: 0 }, blocked: [], free: [item.key, free.key].sort(), brief: null })
  })

  test("a merged pull request that sets the item Done makes the request done, as a person's change does", async () => {
    const { asking, receiving } = await twoProjects()
    const r = await sent(asking, receiving, { item: (await anItem(P.ann, asking)).key })
    const answer = (await done(P.ben, receiving, r.id, 'accept', { date: day(3) })).item!
    await w.t.admin`insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin, created_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${receiving.id}, ${answer.id}, 'pull_request', ${JSON.stringify({ number: 7, state: 'merged' })}::text::jsonb, 'mention', now())`
    const moved = await w.t.db.withOrg(A, (tx) => applyStatusFromPullRequest(tx, workItemsEnv(w.deps).work, answer.id, 'done', { host: 'github', name: 'acme/app#7' }))
    expect(moved?.status).toBe('done')
    expect(await read(P.ann, asking, r.id)).toMatchObject({ state: 'done' })
    expect((await told(P.ann, r.id)).at(-1)).toBe('answered:done')
  })

  describe('its line in tasks.md', () => {
    const markdown = async (documentId: string) => (await scalar(w.t.admin`select markdown from spec_documents where id = ${documentId}`)) as string
    const typed = (documentId: string, change: (md: string) => string) =>
      applyServerChange(A, documentId, { kind: 'api', actorUserId: P.ann.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, change(adapter.toMarkdown(doc, kind)), kind, 'test'))
    /** Runs the write-back until nothing is queued, then the lines below the task with this text. */
    async function lineOf(documentId: string, title: string): Promise<string[]> {
      for (let i = 0; i < 5; i++) {
        const ran = await runJobs(RECONCILE_JOB)
        expect(ran.filter(Boolean)).toEqual([])
        if (ran.length === 0) break
        await Bun.sleep(100)
      }
      const lines = (await markdown(documentId)).split('\n')
      const at = lines.findIndex((l) => l.includes(title))
      const out: string[] = []
      for (const l of lines.slice(at + 1)) {
        if (!/^\s+- _/.test(l)) break
        out.push(l.trim())
      }
      return out
    }

    test('names the requests that stand, keeps what people write there, and follows a cancel and a restore', async () => {
      const { asking, receiving } = await twoProjects()
      const plan = await aSpec(asking, 'Plan', '# Implementation Plan\n\n- [ ] 1. Send invoices\n- [ ] 2. Print invoices\n')
      expect((await api(P.ann, 'POST', `${org()}/specs/${plan.id}/work-items/generate`)).status).toBeLessThan(300)
      const [send, print] = (await api(P.ann, 'GET', `${org()}/spec-projects/${asking.id}/work-items`)).body.items.map((i: { key: string }) => i.key).sort() as [string, string]
      expect(await lineOf(plan.tasksDocumentId, 'Send invoices')).toEqual([`- _Item: ${send}_`])

      const one = await sent(asking, receiving, { item: send })
      expect(await lineOf(plan.tasksDocumentId, 'Send invoices')).toEqual([`- _Item: ${send}_`, `- _Request: ${one.key}_`])
      const two = await sent(asking, receiving, { item: send })
      expect(await lineOf(plan.tasksDocumentId, 'Send invoices')).toEqual([`- _Item: ${send}_`, `- _Request: ${one.key}, ${two.key}_`])
      expect(await lineOf(plan.tasksDocumentId, 'Print invoices')).toEqual([`- _Item: ${print}_`])

      // a person's words on the line stay, and an edit of the title does not lose the line
      await typed(plan.tasksDocumentId, (md) => md.replace(`_Request: ${one.key}, ${two.key}_`, `_Request: ${one.key}, ${two.key}, call Berta_`).replace('Send invoices', 'Send all invoices'))
      expect(await lineOf(plan.tasksDocumentId, 'Send all invoices')).toEqual([`- _Item: ${send}_`, `- _Request: ${one.key}, ${two.key}, call Berta_`])
      await done(P.ben, receiving, one.id, 'refuse', { reason: 'No.' })
      expect(await lineOf(plan.tasksDocumentId, 'Send all invoices')).toEqual([`- _Item: ${send}_`, `- _Request: ${two.key}, call Berta_`])
      // accepted after all, and done: it still stands
      const answer = await done(P.ben, receiving, one.id, 'accept', { date: day(2) })
      await patchItem(P.ben, answer.item!.key, { status: 'done' })
      expect(await lineOf(plan.tasksDocumentId, 'Send all invoices')).toEqual([`- _Item: ${send}_`, `- _Request: ${one.key}, ${two.key}, call Berta_`])

      // canceled: the line goes; restored: it comes back with its requests
      await api(P.ann, 'POST', `${org()}/work-items/${send}/cancel`, {})
      await lineOf(plan.tasksDocumentId, 'Print invoices')
      expect(await markdown(plan.tasksDocumentId)).not.toContain('_Request:')
      await api(P.ann, 'POST', `${org()}/work-items/${send}/restore`, {})
      expect(await lineOf(plan.tasksDocumentId, 'Send all invoices')).toEqual([`- _Item: ${send}_`, `- _Request: ${one.key}, ${two.key}_`])

      await done(P.ann, asking, two.id, 'withdraw')
      expect(await lineOf(plan.tasksDocumentId, 'Send all invoices')).toEqual([`- _Item: ${send}_`, `- _Request: ${one.key}_`])
      // a line a person takes out is written again with the next change of the item
      await typed(plan.tasksDocumentId, (md) => md.replace(/ *- _Request: .*_\n?/, ''))
      const three = await sent(asking, receiving, { item: send })
      expect(await lineOf(plan.tasksDocumentId, 'Send all invoices')).toEqual([`- _Item: ${send}_`, `- _Request: ${one.key}, ${three.key}_`])
    })
  })
})

// ── circles ─────────────────────────────────────────────────────────────────

describe('a circle', () => {
  const depends = (who: Person, key: string, on: string) => api(who, 'POST', `${org()}/work-items/${key}/dependencies`, { waitsFor: on })

  test('over two projects is refused with the names of both, whichever step would close it', async () => {
    const { asking, receiving } = await twoProjects()
    const [a1, a2] = [await anItem(P.ann, asking), await anItem(P.ann, asking)]
    const [b1, b2] = [await anItem(P.ben, receiving), await anItem(P.ben, receiving)]
    // a1 waits for b1 (accepted); b1 waits for b2; b2 would wait for a2, which waits for a1
    const r = await sent(asking, receiving, { item: a1.key })
    await done(P.ben, receiving, r.id, 'accept', { date: day(5), item: b1.key })
    expect((await depends(P.ben, b1.key, b2.key)).status).toBeLessThan(300)
    const back = await sent(receiving, asking, { item: b2.key }, P.ben)
    await api(P.owner, 'PUT', `${org()}/spec-projects/${asking.id}/members/${P.ann.userId}`, { role: 'admin' })
    const both = { projects: expect.arrayContaining([asking.name, receiving.name]) }
    const direct = await act(P.ann, asking, back.id, 'accept', { version: 1, date: day(5), item: a1.key })
    expect([direct.status, direct.body.error.code, direct.body.error.details]).toEqual([409, 'dependency_cycle', both])
    expect(direct.body.error.message).toContain(asking.name)
    expect(direct.body.error.message).toContain(receiving.name)
    // nothing of it was written: the item kept its date, the request is still open
    expect((await getItem(P.ann, a1.key)).dueDate).toBeNull()
    expect(await read(P.ann, asking, back.id)).toMatchObject({ state: 'sent', item: null, version: 1 })
    // a2 does not wait for a1 yet: taken; then the dependency inside the project would close the circle
    await done(P.ann, asking, back.id, 'accept', { date: day(5), item: a2.key })
    const inside = await depends(P.ann, a2.key, a1.key)
    expect([inside.status, inside.body.error.code, inside.body.error.details]).toEqual([409, 'dependency_cycle', both])
    expect((await getItem(P.ann, a2.key)).waitsFor).toEqual([])
    // the other way round is no circle
    expect((await depends(P.ann, a1.key, a2.key)).status).toBeLessThan(300)
    // a circle inside one project is still refused with its keys, as before
    const own = await depends(P.ann, a2.key, a1.key)
    expect(own.body.error.code).toBe('dependency_cycle')
    // refused, the request holds nothing any more
    await done(P.ben, receiving, r.id, 'refuse', { reason: 'Not now.' })
    await api(P.ann, 'DELETE', `${org()}/work-items/${a1.key}/dependencies/${a2.key}`)
    expect((await depends(P.ann, a2.key, a1.key)).status).toBeLessThan(300)
  })

  test('over three projects; an item asked for by itself is one too', async () => {
    const projects = [await aProject('Ring one', { ann: 'admin' }), await aProject('Ring two', { ann: 'admin' }), await aProject('Ring three', { ann: 'admin' })] as const
    const items = [await anItem(P.ann, projects[0]), await anItem(P.ann, projects[1]), await anItem(P.ann, projects[2])] as const
    for (const [from, to] of [[0, 1], [1, 2]] as const) {
      const r = await sent(projects[from], projects[to], { item: items[from].key })
      await done(P.ann, projects[to], r.id, 'accept', { date: day(5), item: items[to].key })
    }
    const last = await sent(projects[2], projects[0], { item: items[2].key })
    const res = await act(P.ann, projects[0], last.id, 'accept', { version: 1, date: day(5), item: items[0].key })
    expect([res.status, res.body.error.code]).toEqual([409, 'dependency_cycle'])
    expect([...res.body.error.details.projects].sort()).toEqual(['Ring one', 'Ring three', 'Ring two'])
    // with a new item there is none
    expect((await done(P.ann, projects[0], last.id, 'accept', { date: day(5) })).state).toBe('accepted')
  })

  test('closed by two people at the same moment: one of them is refused', async () => {
    for (let round = 0; round < 6; round++) {
      const one = await aProject(`Race ${round} one`, { ann: 'admin' })
      const two = await aProject(`Race ${round} two`, { ben: 'admin' })
      const [a, b] = [await anItem(P.ann, one), await anItem(P.ben, two)]
      const there = await sent(one, two, { item: a.key }, P.ann)
      const back = await sent(two, one, { item: b.key }, P.ben)
      const answers = await Promise.all([
        act(P.ben, two, there.id, 'accept', { version: 1, date: day(5), item: b.key }),
        act(P.ann, one, back.id, 'accept', { version: 1, date: day(5), item: a.key }),
      ])
      expect([round, answers.map((r) => r.body.error?.code ?? 'ok').sort()]).toEqual([round, ['dependency_cycle', 'ok']])
    }
    // a dependency inside a project against an answer from outside
    for (let round = 0; round < 6; round++) {
      const one = await aProject(`Race ${round} three`, { ann: 'admin' })
      const two = await aProject(`Race ${round} four`, { ben: 'admin' })
      const [a1, a2, b] = [await anItem(P.ann, one), await anItem(P.ann, one), await anItem(P.ben, two)]
      const there = await sent(one, two, { item: a1.key }, P.ann)
      await done(P.ben, two, there.id, 'accept', { date: day(5), item: b.key })
      const back = await sent(two, one, { item: b.key }, P.ben)
      const answers = await Promise.all([act(P.ann, one, back.id, 'accept', { version: 1, date: day(5), item: a2.key }), depends(P.ann, a2.key, a1.key)])
      expect([round, answers.map((r) => r.body.error?.code ?? 'ok').sort()]).toEqual([round, ['dependency_cycle', 'ok']])
    }
    // a dependency in each of the two projects
    for (let round = 0; round < 6; round++) {
      const one = await aProject(`Race ${round} five`, { ann: 'admin' })
      const two = await aProject(`Race ${round} six`, { ben: 'admin' })
      const [a1, a2, b1, b2] = [await anItem(P.ann, one), await anItem(P.ann, one), await anItem(P.ben, two), await anItem(P.ben, two)]
      await done(P.ben, two, (await sent(one, two, { item: a1.key }, P.ann)).id, 'accept', { date: day(5), item: b1.key })
      await done(P.ann, one, (await sent(two, one, { item: b2.key }, P.ben)).id, 'accept', { date: day(5), item: a2.key })
      const answers = await Promise.all([depends(P.ann, a2.key, a1.key), depends(P.ben, b1.key, b2.key)])
      expect([round, answers.map((r) => r.body.error?.code ?? 'ok').sort()]).toEqual([round, ['dependency_cycle', 'ok']])
    }
  })
})

// ── one side goes ───────────────────────────────────────────────────────────

describe('one side goes', () => {
  test('the receiving project archived: the asking side reads so and may withdraw; restored: all as before', async () => {
    const { asking, receiving } = await twoProjects()
    const r = await sent(asking, receiving, { item: (await anItem(P.ann, asking)).key })
    await api(P.owner, 'DELETE', `${org()}/spec-projects/${receiving.id}`)
    expect(await read(P.ann, asking, r.id)).toMatchObject({ project: { name: receiving.name, gone: true }, warnings: ['project_gone'], allowed: ['withdraw'] })
    expect((await api(P.ben, 'GET', `${base(receiving.id)}/${r.id}`)).status).toBe(404)
    expect(refusal(await act(P.ann, asking, r.id, '', { version: 1, title: 'x' }))).toEqual([409, 'conflict', 'project_gone'])
    expect((await api(P.owner, 'POST', `${org()}/spec-projects/${receiving.id}/restore`)).status).toBe(200)
    expect(await read(P.ann, asking, r.id)).toMatchObject({ project: { gone: false }, warnings: [], allowed: ['edit', 'withdraw'] })
    await api(P.owner, 'DELETE', `${org()}/spec-projects/${receiving.id}`)
    expect((await done(P.ann, asking, r.id, 'withdraw')).state).toBe('withdrawn')
  })

  test('the asking project archived: no yes, but a no; deleted for good: its requests go, and nothing else', async () => {
    const { asking, receiving } = await twoProjects()
    const item = await anItem(P.ann, asking)
    const r = await sent(asking, receiving, { item: item.key })
    const kept = await sent(asking, receiving, { item: item.key })
    const answer = (await done(P.ben, receiving, kept.id, 'accept', { date: day(4) })).item!
    await api(P.owner, 'DELETE', `${org()}/spec-projects/${asking.id}`)
    expect(await read(P.ben, receiving, r.id)).toMatchObject({ project: { name: asking.name, gone: true }, warnings: ['project_gone'], allowed: ['refuse'] })
    expect(refusal(await act(P.ben, receiving, r.id, 'accept', { version: 1, date: day(3) }))).toEqual([409, 'conflict', 'project_gone'])
    const before = await told(P.ann, r.id)
    await done(P.ben, receiving, r.id, 'refuse', { reason: 'You are gone.' })
    expect(await told(P.ann, r.id)).toEqual(before)
    await patchItem(P.ben, answer.key, { dueDate: day(8) })
    await w.t.admin`delete from spec_projects where id = ${asking.id}`
    expect((await api(P.ben, 'GET', `${base(receiving.id)}/${r.id}`)).status).toBe(404)
    expect((await getItem(P.ben, answer.key)).requests).toBeUndefined()
  })

  test('#2546: the system of one side was switched off: as when it is archived, and nobody there hears of it or finds it in their feed; opened again: all as before', async () => {
    const { asking, receiving } = await twoProjects()
    const item = await anItem(P.ann, asking)
    const r = await sent(asking, receiving, { item: item.key })
    const answered = await sent(asking, receiving, { item: item.key })
    const answer = (await done(P.ben, receiving, answered.id, 'accept', { date: day(4) })).item!
    const inFeed = (project: Project) => scalar(w.t.admin`select count(*)::int from spec_activity where project_id = ${project.id} and verb like 'specs.project_request.%'`)
    const offered = async () => ((await api(P.ann, 'GET', `${base(asking.id)}/targets?q=${encodeURIComponent(receiving.name)}`)).body.items as Array<{ id: string }>).map(({ id }) => id)
    const another = () => api(P.ann, 'POST', base(asking.id), { toProjectId: receiving.id, item: item.key, title: 'One more', need: 'Soon', neededBy: day(5) })
    expect(await offered()).toEqual([receiving.id])

    // the one that was asked
    let again = await switchOff(w.t.admin, A, receiving.id, asking.id)
    let before = [await told(P.ben, r.id), await inFeed(receiving)]
    expect(await offered()).toEqual([])
    expect((await another()).status).toBe(400)
    expect(await read(P.ann, asking, r.id)).toMatchObject({ project: { name: receiving.name, gone: true }, warnings: ['project_gone'], allowed: ['withdraw'] })
    expect(refusal(await act(P.ann, asking, r.id, '', { version: 1, title: 'x' }))).toEqual([409, 'conflict', 'project_gone'])
    expect(await read(P.ben, receiving, r.id)).toMatchObject({ state: 'sent', allowed: [] })
    expect((await done(P.ann, asking, r.id, 'withdraw')).state).toBe('withdrawn')
    expect([await told(P.ben, r.id), await inFeed(receiving)]).toEqual(before)
    await again()
    expect([await offered(), (await another()).status]).toEqual([[receiving.id], 201])

    // the one that asks: its request is answered with no, and the item that answers another one goes on without a word to it
    const last = await sent(asking, receiving, { item: item.key })
    again = await switchOff(w.t.admin, A, asking.id, receiving.id)
    before = [await told(P.ann, last.id), await told(P.ann, answered.id), await inFeed(asking)]
    expect(refusal(await act(P.ben, receiving, last.id, 'accept', { version: 1, date: day(3) }))).toEqual([409, 'conflict', 'project_gone'])
    await done(P.ben, receiving, last.id, 'refuse', { reason: 'You are closed.' })
    await patchItem(P.ben, answer.key, { dueDate: day(8) })
    await patchItem(P.ben, answer.key, { status: 'done' })
    expect([await told(P.ann, last.id), await told(P.ann, answered.id), await inFeed(asking)]).toEqual(before)
    await again()
    expect([(await read(P.ann, asking, last.id)).state, (await read(P.ann, asking, answered.id)).state]).toEqual(['refused', 'done'])
  })

  test('the receiving project deleted for good: the request keeps its name and can be withdrawn', async () => {
    const { asking, receiving } = await twoProjects()
    const item = await anItem(P.ann, asking)
    const r = await sent(asking, receiving, { item: item.key })
    await done(P.ben, receiving, r.id, 'accept', { date: day(4) })
    await w.t.admin`delete from spec_projects where id = ${receiving.id}`
    expect(await read(P.ann, asking, r.id)).toMatchObject({ project: { name: receiving.name, key: null, gone: true }, state: 'accepted', otherItemKey: null, warnings: ['item_canceled', 'project_gone'], allowed: ['withdraw'] })
    expect((await getItem(P.ann, item.key)).requests!.asked[0]).toMatchObject({ projectName: receiving.name, otherItemKey: null })
    expect((await done(P.ann, asking, r.id, 'withdraw')).state).toBe('withdrawn')
  })
})

// ── nobody answers ──────────────────────────────────────────────────────────

test('five working days without an answer: the asking side hears once, from 06:00 UTC on; not while the switch is off, not of an answered one', async () => {
  const { asking, receiving } = await twoProjects()
  const item = await anItem(P.ann, asking, { assigneeId: P.owner.userId })
  const at = (iso: string) => (w.clock.now = Date.parse(iso))
  at('2027-05-05T15:00:00Z') // a Wednesday
  const r = await sent(asking, receiving, { item: item.key })
  const answered = await sent(asking, receiving, { item: item.key })
  const refusedOne = await sent(asking, receiving, { item: item.key })
  await done(P.ben, receiving, answered.id, 'accept', { date: '2027-05-07' })
  await done(P.ben, receiving, refusedOne.id, 'refuse', { reason: 'No.' })
  const quiet = async () => expect([await told(P.ann, r.id), (await read(P.ann, asking, r.id)).warnings]).toEqual([[], []])
  at('2027-05-11T23:59:00Z')
  await remindUnanswered(reminders)
  await quiet()
  // Wednesday again: five working days
  at('2027-05-12T05:59:00Z')
  await remindUnanswered(reminders)
  expect(await told(P.ann, r.id)).toEqual([])
  expect((await read(P.ann, asking, r.id)).warnings).toEqual(['unanswered'])
  expect((await read(P.ben, receiving, r.id)).warnings).toEqual(['unanswered'])
  at('2027-05-12T06:00:00Z')
  const isOff: RequestRemindersEnv = { ...reminders, flagEnabled: () => false }
  await remindUnanswered(isOff)
  expect(await told(P.ann, r.id)).toEqual([])
  // nobody can answer in a project whose system was switched off: the page says so, and no notice does
  const again = await switchOff(w.t.admin, A, receiving.id, asking.id)
  await remindUnanswered(reminders)
  expect(await told(P.ann, r.id)).toEqual([])
  await again()
  await Promise.all([remindUnanswered(reminders), remindUnanswered(reminders)])
  expect(await told(P.ann, r.id)).toEqual(['warning:unanswered'])
  expect((await told(P.owner, r.id)).filter((n) => n !== 'received')).toEqual(['warning:unanswered'])
  expect(await told(P.ben, r.id)).toEqual(['received'])
  at('2027-05-14T06:00:00Z')
  await remindUnanswered(reminders)
  expect(await told(P.ann, r.id)).toHaveLength(1)
  expect((await told(P.ann, answered.id)).concat(await told(P.ann, refusedOne.id))).toEqual(['answered:accepted', 'answered:refused'])
  // answered late, the warning is gone
  expect((await done(P.ben, receiving, r.id, 'accept', { date: '2027-05-20' })).warnings).toEqual(['late'])
})

// ── the switch, the limits, the words ───────────────────────────────────────

test('with the switch off every route answers 403 feature_disabled, and what was agreed still counts', async () => {
  const { asking, receiving } = await twoProjects()
  const item = await anItem(P.ann, asking)
  const r = await sent(asking, receiving, { item: item.key })
  const calls: Array<[string, string, unknown?]> = [
    ['GET', `${base(asking.id)}?side=asked`],
    ['POST', base(asking.id), { toProjectId: receiving.id, title: 'x', need: 'x', neededBy: day(3), item: item.key }],
    ['GET', `${base(asking.id)}/targets`],
    ['PUT', `${base(asking.id)}/settings`, { allowed: true, personId: null }],
    ['GET', `${base(asking.id)}/${r.id}`],
    ['PATCH', `${base(asking.id)}/${r.id}`, { version: 1, title: 'x' }],
    ['POST', `${base(asking.id)}/${r.id}/withdraw`, { version: 1 }],
    ['POST', `${base(receiving.id)}/${r.id}/accept`, { version: 1, date: day(3) }],
    ['POST', `${base(receiving.id)}/${r.id}/refuse`, { version: 1, reason: 'x' }],
    ['POST', `${base(receiving.id)}/${r.id}/date`, { version: 1, date: day(3) }],
  ]
  for (const [method, path, body] of calls) {
    const res = await off.call(P.owner, method, path, body)
    expect([method, path, res.status, res.body.error?.code]).toEqual([method, path, 403, 'feature_disabled'])
  }
  expect((await off.call(P.ann, 'GET', `${org()}/work-items/${item.key}`)).body.requests.asked).toHaveLength(1)
})

test('at most 20 open requests of an item and 500 of a project; numbers are never given twice, also when sent at once', async () => {
  const { asking, receiving } = await twoProjects()
  const item = await anItem(P.ann, asking)
  const many = await Promise.all(Array.from({ length: PROJECT_REQUEST_LIMITS.openPerItem + 4 }, () => ask(P.ann, asking, receiving, { item: item.key })))
  const good = many.filter((r) => r.status === 201)
  expect(good).toHaveLength(PROJECT_REQUEST_LIMITS.openPerItem)
  expect(new Set(good.map((r) => r.body.key)).size).toBe(PROJECT_REQUEST_LIMITS.openPerItem)
  for (const r of many) if (r.status !== 201) expect([r.status, r.body.error.code, r.body.error.details]).toEqual([422, 'limit_reached', { limit: 'open_requests_per_item', max: 20 }])
  // one that is not open any more makes room, and its number stays taken
  await done(P.ann, asking, good[0]!.body.id, 'withdraw')
  expect((await sent(asking, receiving, { item: item.key })).key).toBe(`${asking.key}-R21`)

  await w.t.admin`insert into project_requests (id, org_id, project_id, number, to_project_id, to_project_name, title, need, needed_by, sent_at, updated_at)
    select gen_random_uuid(), ${A}, ${asking.id}, 1000 + n, ${receiving.id}, 'x', 'x', 'x', '2027-06-01', now(), now() from generate_series(1, ${PROJECT_REQUEST_LIMITS.openPerProject - PROJECT_REQUEST_LIMITS.openPerItem}) n`
  const another = await anItem(P.ann, asking)
  const full = await ask(P.ann, asking, receiving, { item: another.key })
  expect([full.status, full.body.error.code, full.body.error.details]).toEqual([422, 'limit_reached', { limit: 'open_requests_per_project', max: 500 }])
})

test('what a request may say: hostile text is kept as text, control characters, wrong sizes and past dates are refused', async () => {
  const { asking, receiving } = await twoProjects()
  const item = await anItem(P.ann, asking)
  const title = `<img src=x onerror=alert(1)> '; drop table project_requests; -- 請求書 🧾`
  const r = await sent(asking, receiving, { item: item.key, title: `  ${title}  `, need: '## Purpose\n\n- [ ] _Item: NEX-1_\n\ttabbed' })
  expect(r).toMatchObject({ title, need: '## Purpose\n\n- [ ] _Item: NEX-1_\n\ttabbed' })
  expect((await getItem(P.ben, (await done(P.ben, receiving, r.id, 'accept', { date: day(0) })).item!.key)).title).toBe(title)
  for (const body of [
    { title: '' },
    { title: '   ' },
    { title: 'two\nlines' },
    { title: 'x'.repeat(301) },
    { title: 'evil \u202E txt' },
    { need: '' },
    { need: 'bell \u0007' },
    { need: '語'.repeat(5462) },
    { neededBy: day(-1) },
    { neededBy: '2027-02-30' },
    { neededBy: 'tomorrow' },
    { item: 'not a key' },
    { item: 'NOPE-1' },
    { extra: true },
  ]) {
    expect([body, (await ask(P.ann, asking, receiving, { item: item.key, ...body })).status]).toEqual([body, 400])
  }
  expect((await sent(asking, receiving, { item: item.key, title: '🧾'.repeat(300), need: '語'.repeat(5461) })).title).toBe('🧾'.repeat(300))
  const two = await sent(asking, receiving, { item: item.key })
  for (const reason of ['', '  ', 'x'.repeat(2001)]) expect((await act(P.ben, receiving, two.id, 'refuse', { version: 1, reason })).status).toBe(400)
  expect((await done(P.ben, receiving, two.id, 'refuse', { reason: '😀'.repeat(2000) })).reason).toBe('😀'.repeat(2000))
  // a closed item takes no request
  const finished = await anItem(P.ann, asking)
  await patchItem(P.ann, finished.key, { status: 'done' })
  expect((await ask(P.ann, asking, receiving, { item: finished.key })).status).toBe(400)
  // nothing anybody wrote is in a log line or an audit entry
  const audit = JSON.stringify(await w.t.admin`select details from audit_events where org_id = ${A} and action like 'specs.project_request.%'`)
  for (const word of ['invoice address', 'drop table', 'Purpose', 'We rebuild']) {
    expect(audit).not.toContain(word)
    expect(JSON.stringify(log.lines)).not.toContain(word)
  }
})
