/**
 * SGN-8 on PostgreSQL, through the real routes: a deputy from one day to another.
 *
 * - "Dana for Kim": one approval with both names, in the answer, the history, the activity, the audit log, a release and
 *   a pull request; one vote for both, also when they press at once;
 * - the days: in several time zones, on a fake clock, checked at the moment of approval with nothing run in between;
 * - the role it needs, the deputy of a deputy, chosen projects, roles that change, people who leave;
 * - who may set one, for whom; what is refused; the audit log and the notices;
 * - requests go to both, with whom they stand in for; the project's home and open points; the kill switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DEPUTY_LIMITS, ProjectHome, SpecApprovals, SpecDeputies, SpecDeputy, SpecPhaseApprovalResult, type SpecPhase, type SpecsRole } from '@nexgile/platform-client'
import { oneAfterTheOther } from '../../../../test/helpers/at-once.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createSpecsNotifier } from '../../../notifications/producers.ts'
import { remindApprovals } from '../../approval-reminders.ts'
import { approvalsEnv, startApprovals, tellOutdatedApprovers, type ApprovalsEnv } from '../../approvals.ts'
import { openPointRemindersEnv, runDuePoints } from '../../open-points/reminders.ts'
import { specSummaries } from '../../repo-sync/store.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

setDefaultTimeout(60_000)

const HOUR = 3_600_000
const DAY = 24 * HOUR

let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let env: ApprovalsEnv
let stop: () => void
let sctx: SpecsContext
let A = ''
let project = { id: '', key: '' }
let other = { id: '', key: '' }
/** Noon in UTC of the day everything begins on; each test starts a little after it. */
let noon = 0
/**
 * `owner` and `admin` of the organisation; Pat is an Admin of the project alone. Kim is away, Dana stands in, Lea stands in
 * for Dana; Max has no part in anything. Those four are Editors, Cora a Commenter, Vic a Viewer; Eve is on no project.
 */
const P = {} as Record<'owner' | 'admin' | 'pat' | 'kim' | 'dana' | 'lea' | 'max' | 'cora' | 'vic' | 'eve' | 'outsider', Person>
const NAMES = { pat: 'Pat', kim: 'Kim', dana: 'Dana', lea: 'Lea', max: 'Max', cora: 'Cora', vic: 'Vic', eve: 'Eve' } as const
const ROLES: Array<[keyof typeof NAMES, SpecsRole]> = [['pat', 'admin'], ['kim', 'editor'], ['dana', 'editor'], ['lea', 'editor'], ['max', 'editor'], ['cora', 'commenter'], ['vic', 'viewer']]

beforeAll(async () => {
  w = await orgsWorld()
  noon = Math.ceil(w.clock.now / DAY) * DAY + 12 * HOUR
  w.clock.now = noon
  c = await twoOrgs(w, 'dep')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.outsider = c.members.B.owner
  for (const [key, name] of Object.entries(NAMES) as Array<[keyof typeof NAMES, string]>) P[key] = await newMember(name)
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
  project = await newProject('DEP')
  other = await newProject('OTH')
  env = approvalsEnv(w.deps)
  stop = startApprovals(env)
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.deputies', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
}, 120_000)

let tests = 0
beforeEach(async () => {
  // each test has its own minute, which the limits on calls count in
  w.clock.now = noon + ++tests * 61_000
  await w.t.admin`delete from person_deputies where org_id = ${A}`
  await w.t.admin`delete from notifications where org_id = ${A}`
})

afterAll(async () => {
  stop?.()
  // who stands in for whom is in no log line
  const logs = w.lines.join('\n')
  for (const t of ['Kim Example', 'Dana Example']) expect({ t, inLogs: logs.includes(t) }).toEqual({ t, inLogs: false })
  await w?.close()
})

let people = 0
async function newMember(name: string, role: 'editor' | 'admin' | 'viewer' = 'editor'): Promise<Person> {
  const person = await w.signIn(`dep-${name.toLowerCase()}-${++people}-${noon.toString(36)}@a.test`)
  await addMember(w, A, person, role)
  await w.t.admin`update users set display_name = ${`${name} Example`} where id = ${person.userId}`
  return person
}

const as = <T>(who: Person, run: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, run, { userId: who.userId })
const owner = () => ({ userId: P.owner.userId, source: 'person' as const })

async function newProject(key: string, members: Array<[Person, SpecsRole]> = ROLES.map(([who, role]) => [P[who], role])): Promise<{ id: string; key: string }> {
  const made = await as(P.owner, async (tx) => {
    const p = await createProject(tx, sctx, owner(), { name: `Billing ${key}`, key, description: 'SGN-8', visibility: 'private' })
    for (const [who, role] of members) await putMember(tx, sctx, owner(), p.id, who.userId, role)
    return p
  })
  return { id: made.id, key }
}

interface Spec {
  id: string
  docs: Record<string, string>
}
const named = (...who: Person[]) => ({ approverRoles: [] as string[], approvers: who.map((p) => p.userId) })
const step = (id: string, order: number, required: number, ...who: Person[]) => ({ id, name: id[0]!.toUpperCase() + id.slice(1), order, required, ...named(...who) })

let specs = 0
/** A spec that Kim alone approves, unless `policy` says otherwise. */
async function newSpec(policy: Record<string, unknown> = { ...named(P.kim), required: 1 }, of = project): Promise<Spec> {
  const spec = await as(P.owner, async (tx) => {
    const made = await createSpec(tx, sctx, owner(), of.id, { name: `Deputy spec ${++specs}`, type: 'feature', flow: 'requirements-first', description: 'SGN-8' })
    return { id: made.spec.id, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
  })
  expect((await w.call(P.owner, 'PATCH', path(spec, '/approval-policy'), policy)).status).toBe(200)
  return spec
}

const path = (spec: Spec, rest: string) => `/api/v1/orgs/${A}/specs/${spec.id}${rest}`
const scalar = async <T = number>(q: Promise<unknown>) => ((await q) as Array<{ n: T }>)[0]?.n as T
const revisionOf = (spec: Spec, phase: SpecPhase) => scalar<number>(w.t.admin`select revision::int as n from spec_documents where id = ${spec.docs[phase]!}`)

async function approve(who: Person | null, spec: Spec, opts: { stepId?: string; app?: WorldApp } = {}) {
  const res = await (opts.app ?? w).call(who, 'POST', path(spec, '/phases/requirements/approve'), { revision: await revisionOf(spec, 'requirements'), ...(opts.stepId ? { stepId: opts.stepId } : {}) })
  if (res.status === 200) SpecPhaseApprovalResult.parse(res.body)
  return res
}
const withdraw = (who: Person, spec: Spec) => w.call(who, 'POST', path(spec, '/phases/requirements/approvals/withdraw'))
const requestReview = (who: Person, spec: Spec, ...of: Person[]) => w.call(who, 'POST', path(spec, '/phases/requirements/review-requests'), { userIds: of.map((p) => p.userId) })
async function view(who: Person, spec: Spec, app: Pick<WorldApp, 'call'> = w): Promise<SpecApprovals> {
  const res = await app.call(who, 'GET', path(spec, '/approvals'))
  expect(res.status).toBe(200)
  return SpecApprovals.parse(res.body)
}
const phaseOf = async (who: Person, spec: Spec, app?: WorldApp) => (await view(who, spec, app)).phases[0]!
/** Every approval of the spec's requirements, oldest first: `Dana for Kim`, `Kim (withdrawn)`. */
async function given(spec: Spec): Promise<string[]> {
  const rows = (await w.t.admin`
    select split_part(u.display_name, ' ', 1) || case when a.as_deputy then ' for ' || coalesce(split_part(f.display_name, ' ', 1), 'nobody') else '' end || case when a.withdrawn_at is null then '' else ' (' || a.withdraw_reason || ')' end as n
    from spec_phase_approvals a left join users u on u.id = a.user_id left join users f on f.id = a.for_user_id where a.spec_id = ${spec.id} order by a.created_at, a.id`) as Array<{ n: string }>
  return rows.map((r) => r.n)
}

const dayOf = (offset: number) => new Date(Math.floor(noon / DAY + offset) * DAY).toISOString().slice(0, 10)
const listPath = (query = '') => `/api/v1/orgs/${A}/spec-deputies${query}`
const body = (more: Record<string, unknown> = {}) => ({ deputyUserId: P.dana.userId, from: dayOf(0), until: dayOf(20), timeZone: 'UTC', projectIds: null, ...more })
/** Dana stands in for Kim, from today for three weeks. */
async function stand(more: Record<string, unknown> = {}, who: Person = P.kim): Promise<SpecDeputy> {
  const res = await w.call(who, 'POST', listPath(), body(more))
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return SpecDeputy.parse(res.body)
}
const listOf = async (who: Person, query = '') => SpecDeputies.parse((await w.call(who, 'GET', listPath(query))).body).items
const told = async (who: Person, type: string) => ((await w.t.admin`select payload from notifications where user_id = ${who.userId} and type = ${type} order by created_at, id`) as Array<{ payload: Record<string, unknown> }>).map((r) => r.payload)

describe('Dana for Kim', () => {
  test('an approval of the deputy fulfils the step, and says both wherever it is named', async () => {
    const spec = await newSpec()
    expect((await approve(P.dana, spec)).status).toBe(403)
    expect(await phaseOf(P.dana, spec)).toMatchObject({ mayApprove: false })
    await stand()

    const before = await phaseOf(P.dana, spec)
    expect(before).toMatchObject({ mayApprove: true, approvedByMe: false, standsInFor: { userId: P.kim.userId, displayName: 'Kim Example', until: dayOf(20) } })
    expect((await phaseOf(P.kim, spec)).standsInFor).toBeUndefined()
    const res = await approve(P.dana, spec)
    expect(res.body).toMatchObject({ approved: true, count: 1, required: 1, approval: { userId: P.dana.userId, displayName: 'Dana Example', standingInFor: { userId: P.kim.userId, displayName: 'Kim Example' } } })

    const seen = await view(P.max, spec)
    expect(seen.phases[0]).toMatchObject({ state: 'approved', approvals: [{ displayName: 'Dana Example', standingInFor: { displayName: 'Kim Example' } }] })
    expect(seen.history.approvals[0]).toMatchObject({ displayName: 'Dana Example', standingInFor: { displayName: 'Kim Example' } })
    // the text of the spec's pull request
    const summary = await as(P.owner, (tx) => specSummaries(tx, [spec.id]))
    expect(summary.get(spec.id)!.approvals).toEqual([{ phase: 'requirements', by: ['Dana Example for Kim Example'] }])
    // ids in the activity and the audit log
    const [activity] = (await w.t.admin`select actor_user_id::text as actor, data from spec_activity where spec_id = ${spec.id} and verb = 'specs.phase.approval_added'`) as Array<{ actor: string; data: Record<string, unknown> }>
    expect(activity).toMatchObject({ actor: P.dana.userId, data: { forUserId: P.kim.userId } })
    const [audit] = (await w.t.admin`select actor_id::text as actor, details from audit_events where action = 'specs.phase.approval_added' and details ->> 'specId' = ${spec.id}`) as Array<{ actor: string; details: Record<string, unknown> }>
    expect(audit).toMatchObject({ actor: P.dana.userId, details: { forUserId: P.kim.userId } })
  })

  test('a release keeps both names, on its page, against the project now, and in its export', async () => {
    const spec = await newSpec()
    await stand()
    const release = `/api/v1/orgs/${A}/spec-releases`
    const frozen = async (name: string): Promise<string> => {
      const made = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${project.id}/releases`, { name, kind: 'baseline', scope: { type: 'specs', specIds: [spec.id] }, freeze: true })
      expect([made.status, made.body?.error ?? null]).toEqual([201, null])
      return made.body.release.id as string
    }
    const [before, both] = [await frozen(`Before ${specs}`), { name: 'Dana Example', standingInFor: { userId: P.kim.userId, displayName: 'Kim Example' } }]
    await approve(P.dana, spec)
    const compared = await w.call(P.owner, 'GET', `${release}/${before}/compare`)
    expect([compared.status, compared.body.approvals]).toEqual([200, [expect.objectContaining({ change: 'gained', ...both })]])
    const after = await frozen(`After ${specs}`)
    expect((await w.call(P.owner, 'GET', `${release}/${after}/contents`)).body.approvals).toEqual([expect.objectContaining(both)])
  })

  test('it is one vote, whoever comes first, and the second reads whose approval stands', async () => {
    const two = { ...named(P.kim, P.max), required: 2 }
    const spec = await newSpec(two)
    await stand()
    expect((await approve(P.dana, spec)).body).toMatchObject({ approved: false, count: 1 })
    expect(await phaseOf(P.kim, spec)).toMatchObject({ mayApprove: false, approvedByMe: true, approvedForMe: { userId: P.dana.userId, displayName: 'Dana Example' } })
    const kim = await approve(P.kim, spec)
    expect([kim.status, kim.body.error]).toEqual([409, expect.objectContaining({ code: 'already_approved', message: 'Dana Example approved this phase for you. Withdraw that approval to give your own.', details: expect.objectContaining({ forYou: true, name: 'Dana Example' }) })])
    // Kim takes it back and approves himself; now Dana has nothing left to give for him
    expect((await withdraw(P.kim, spec)).body).toMatchObject({ count: 0 })
    expect((await approve(P.kim, spec)).body).toMatchObject({ approved: false, count: 1 })
    const dana = await approve(P.dana, spec)
    expect([dana.status, dana.body.error]).toEqual([409, expect.objectContaining({ code: 'already_approved', message: 'Kim Example, for whom you stand in, has an approval of this phase already.', details: expect.objectContaining({ standsInFor: true, name: 'Kim Example' }) })])
    expect(await phaseOf(P.dana, spec)).toMatchObject({ mayApprove: false, approvedByMe: false })
    expect((await approve(P.max, spec)).body).toMatchObject({ approved: true, count: 2 })
    expect(await given(spec)).toEqual(['Dana for Kim (withdrawn)', 'Kim', 'Max'])
  })

  test('a deputy with an approval of their own in the step does not count twice', async () => {
    const spec = await newSpec({ steps: [step('legal', 1, 2, P.kim, P.dana, P.max)] })
    await stand()
    // their own right comes first
    expect((await approve(P.dana, spec)).body).toMatchObject({ approved: false, count: 1 })
    const again = await approve(P.dana, spec)
    expect([again.status, again.body.error.code]).toEqual([409, 'already_approved'])
    expect(await given(spec)).toEqual(['Dana'])
    expect((await approve(P.kim, spec)).body).toMatchObject({ approved: true, count: 2 })
  })

  test('nobody is told what they did themselves, nor of an approval that a deputy gave as their own', async () => {
    const spec = await newSpec({ ...named(P.kim, P.dana), required: 2 })
    await stand()
    expect((await approve(P.dana, spec)).status).toBe(200)
    expect((await approve(P.kim, spec)).status).toBe(200)
    expect(await given(spec)).toEqual(['Dana', 'Kim'])
    for (const who of [P.kim, P.dana]) expect(await told(who, 'specs.phase.done_for_you')).toEqual([])
  })

  test('both at once: one of the two counts, twenty times', async () => {
    await stand()
    for (let i = 0; i < 20; i++) {
      const spec = await newSpec({ ...named(P.kim, P.max), required: 2 })
      const both = await Promise.all([approve(P.kim, spec), approve(P.dana, spec)])
      expect(both.map((r) => r.status).sort()).toEqual([200, 409])
      expect((await given(spec)).length).toBe(1)
    }
  })

  test('in steps: the turn of both is taken, in one step only unless the policy allows more', async () => {
    const steps = [step('legal', 1, 1, P.kim), step('business', 2, 1, P.dana), step('board', 3, 1, P.max)]
    const once = await newSpec({ steps: [step('legal', 1, 1, P.kim), step('business', 2, 1, P.dana, P.lea), step('board', 3, 1, P.max)] })
    await stand()
    expect((await phaseOf(P.dana, once)).steps!.map((s) => [s.id, s.mine, s.mayApprove, s.standsInFor?.displayName])).toEqual([['legal', true, true, 'Kim Example'], ['business', true, false, undefined], ['board', false, false, undefined]])
    expect((await approve(P.dana, once)).body).toMatchObject({ approval: { step: { id: 'legal' }, standingInFor: { displayName: 'Kim Example' } }, count: 1 })
    expect((await approve(P.dana, once)).body.error.code).toBe('already_approved')
    expect((await approve(P.lea, once)).body).toMatchObject({ count: 2 })
    // where one person may count in several, the next step is Dana's own
    const several = await newSpec({ steps, allowSamePerson: true })
    expect((await approve(P.dana, several)).body.approval.standingInFor).toMatchObject({ displayName: 'Kim Example' })
    expect((await approve(P.dana, several)).body.approval).toMatchObject({ step: { id: 'business' } })
    expect(await given(several)).toEqual(['Dana for Kim', 'Dana'])
  })

  test('Dana withdraws, sends back, finishes and reopens as Kim could, and it says for whom', async () => {
    const spec = await newSpec({ steps: [step('legal', 1, 1, P.kim), step('board', 2, 1, P.max)] })
    await stand()
    expect((await approve(P.dana, spec)).status).toBe(200)
    expect((await withdraw(P.dana, spec)).body).toMatchObject({ count: 0 })
    const back = await w.call(P.dana, 'POST', path(spec, '/phases/requirements/send-back'), { reason: 'The price is missing.' })
    expect([back.status, back.body.sendBack]).toEqual([200, expect.objectContaining({ sentByName: 'Dana Example', standingInFor: { userId: P.kim.userId, displayName: 'Kim Example' } })])
    await approve(P.dana, spec)
    expect((await approve(P.max, spec)).body).toMatchObject({ approved: true })
    expect(await phaseOf(P.dana, spec)).toMatchObject({ mayReopen: true })
    const reopened = await w.call(P.dana, 'POST', path(spec, '/phases/requirements/reopen'), { reason: 'The price changed.' })
    expect([reopened.status, reopened.body.reopen]).toEqual([200, expect.objectContaining({ reopenedByName: 'Dana Example', standingInFor: { userId: P.kim.userId, displayName: 'Kim Example' } })])
    expect((await view(P.owner, spec)).history.reopens[0]).toMatchObject({ standingInFor: { displayName: 'Kim Example' } })
    // and Kim, who is away, is told each time what was done in his name, once: not also as one of those who had approved
    expect((await told(P.kim, 'specs.phase.done_for_you')).map((p) => [p.act, p.stepName, p.actorName, p.documentKind])).toEqual([
      ['approved', 'Legal', 'Dana Example', 'requirements'],
      ['sent_back', 'Legal', 'Dana Example', 'requirements'],
      ['approved', 'Legal', 'Dana Example', 'requirements'],
      ['reopened', '', 'Dana Example', 'requirements'],
    ])
    for (const type of ['specs.phase.sent_back', 'specs.phase.reopened']) expect({ type, told: await told(P.kim, type) }).toEqual({ type, told: [] })
    expect((await told(P.max, 'specs.phase.reopened')).length).toBe(1)
    const [mails] = (await w.t.admin`select count(*)::int as n from email_outbox where org_id = ${A} and user_id = ${P.kim.userId} and template = 'specs.phase.done_for_you'`) as [{ n: number }]
    expect(mails.n).toBeGreaterThanOrEqual(1)
    // Lea stands in for nobody
    expect((await w.call(P.lea, 'POST', path(spec, '/phases/requirements/send-back'), { reason: 'No.' })).status).toBe(403)

    const lowered = await newSpec({ ...named(P.kim, P.max), required: 2 })
    await approve(P.dana, lowered)
    expect((await w.call(P.owner, 'PATCH', path(lowered, '/approval-policy'), { required: 1 })).status).toBe(200)
    expect(await phaseOf(P.dana, lowered)).toMatchObject({ mayFinish: true })
    expect((await w.call(P.dana, 'POST', path(lowered, '/phases/requirements/finish'))).body).toMatchObject({ approved: true })
  })
})

describe('the days', () => {
  test('begin and end where Kim is, with nothing run in between', async () => {
    // [Kim's time zone, the first moment that counts, the last one], for tomorrow alone, from noon today
    const zones = [
      ['UTC', 12 * HOUR, 36 * HOUR],
      ['Europe/Berlin', null, null],
      ['Pacific/Kiritimati', -2 * HOUR, 22 * HOUR],
      ['Pacific/Pago_Pago', 23 * HOUR, 47 * HOUR],
      ['Asia/Kathmandu', 12 * HOUR - 5.75 * HOUR, 36 * HOUR - 5.75 * HOUR],
    ] as const
    for (const [timeZone, starts, ends] of zones) {
      w.clock.now = noon
      await w.t.admin`delete from person_deputies where org_id = ${A}`
      const spec = await newSpec({ ...named(P.kim, P.max), required: 2 })
      const set = await stand({ from: dayOf(1), until: dayOf(1), timeZone })
      const row = ((await w.t.admin`select starts_at as "startsAt", ends_at as "endsAt" from person_deputies where id = ${set.id}`) as Array<{ startsAt: Date; endsAt: Date }>)[0]!
      const first = starts === null ? row.startsAt.getTime() : noon + starts
      const last = ends === null ? row.endsAt.getTime() : noon + ends
      expect([timeZone, row.startsAt.getTime() - noon, row.endsAt.getTime() - noon]).toEqual([timeZone, first - noon, last - noon])
      const at = async (moment: number) => {
        w.clock.now = moment
        const status = (await approve(P.dana, spec)).status
        if (status === 200) await withdraw(P.dana, spec)
        return status
      }
      expect([timeZone, await at(first - 1), await at(first), await at(last - 1), await at(last)]).toEqual([timeZone, 403, 200, 200, 403])
      // the page says the same as the refusal, and the row is still there: its end moved nothing
      expect(await phaseOf(P.dana, spec)).toMatchObject({ mayApprove: false })
      expect(await scalar<number>(w.t.admin`select count(*)::int as n from person_deputies where id = ${set.id}`)).toBe(1)
      expect(await listOf(P.kim)).toEqual([])
    }
  })

  test('what Dana approved stays after the last day; she takes it back no more, Kim can', async () => {
    const spec = await newSpec({ ...named(P.kim, P.max), required: 2 })
    await stand({ until: dayOf(0) })
    await approve(P.dana, spec)
    w.clock.now = noon + 12 * HOUR
    expect(await phaseOf(P.max, spec)).toMatchObject({ approvals: [{ displayName: 'Dana Example', standingInFor: { displayName: 'Kim Example' } }] })
    expect(await phaseOf(P.dana, spec)).toMatchObject({ approvedByMe: false, mayApprove: false })
    expect((await withdraw(P.dana, spec)).status).toBe(403)
    // a change of the project's members asks again who may approve
    await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${project.id}/members/${P.vic.userId}`, { role: 'viewer' })
    expect(await given(spec)).toEqual(['Dana for Kim'])
    expect((await withdraw(P.kim, spec)).body).toMatchObject({ count: 0 })
  })
})

describe('whose deputy, and with which role', () => {
  test('the deputy of a deputy does not count', async () => {
    const spec = await newSpec()
    await stand()
    await stand({ deputyUserId: P.lea.userId }, P.dana)
    expect((await approve(P.lea, spec)).status).toBe(403)
    expect((await approve(P.dana, spec)).status).toBe(200)
  })

  test('only in the chosen projects', async () => {
    const [here, there] = [await newSpec(), await newSpec(undefined, other)]
    const set = await stand({ projectIds: [project.id] })
    expect([set.projects?.map((p) => p.key), set.otherProjects]).toEqual([['DEP'], 0])
    expect((await approve(P.dana, there)).status).toBe(403)
    expect((await approve(P.dana, here)).status).toBe(200)
  })

  test('a role that goes down takes the right, and what was given with it', async () => {
    const spec = await newSpec({ ...named(P.kim, P.max), required: 2 })
    await stand()
    await approve(P.dana, spec)
    const role = (to: SpecsRole, who = P.dana) => w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${project.id}/members/${who.userId}`, { role: to })
    expect((await role('commenter')).status).toBeLessThan(300)
    expect(await given(spec)).toEqual(['Dana for Kim (approver_removed)'])
    expect((await approve(P.dana, spec)).status).toBe(403)
    await role('editor')
    expect((await approve(P.dana, spec)).status).toBe(200)
    // and Kim's own role is what Dana's rests on
    await role('commenter', P.kim)
    expect(await given(spec)).toEqual(['Dana for Kim (approver_removed)', 'Dana for Kim (approver_removed)'])
    expect((await approve(P.dana, spec)).status).toBe(403)
    await role('editor', P.kim)
  })

  test('a changed policy keeps what Dana gave while Kim is still named, else it goes', async () => {
    const spec = await newSpec({ ...named(P.kim, P.max), required: 2 })
    await stand()
    await approve(P.dana, spec)
    const kept = await w.call(P.owner, 'PATCH', path(spec, '/approval-policy'), { steps: [step('legal', 1, 1, P.kim), step('board', 2, 1, P.max)] })
    expect([kept.status, kept.body.dropped]).toEqual([200, undefined])
    expect((await phaseOf(P.owner, spec)).steps!.map((s) => `${s.id} ${s.state}`)).toEqual(['legal done', 'board open'])
    const gone = await w.call(P.owner, 'PATCH', path(spec, '/approval-policy'), { steps: [step('legal', 1, 1, P.lea), step('board', 2, 1, P.max)] })
    expect(gone.body.dropped).toEqual([expect.objectContaining({ displayName: 'Dana Example', standingInFor: { userId: P.kim.userId, displayName: 'Kim Example' } })])
  })

  test('where Kim approves by role, the deputy needs the lowest role the rule takes', async () => {
    const spec = await newSpec({ approverRoles: ['admin'], approvers: [], required: 1 })
    // Pat is the project's Admin; Dana an Editor there
    const refused = await w.call(P.pat, 'POST', listPath(), body({ projectIds: [project.id] }))
    // the specs above name Editors, and Pat is in none of them
    expect([refused.status, refused.body.error]).toEqual([422, expect.objectContaining({ code: 'deputy_role_missing', details: { missing: [{ project: { id: project.id, key: 'DEP', name: 'Billing DEP' }, needs: 'admin', has: 'editor' }] } })])
    // the organisation's owner has the role, and approves for Pat where the rule asks for an Admin alone
    await stand({ deputyUserId: P.owner.userId, projectIds: [project.id] }, P.pat)
    expect((await approve(P.owner, spec)).body.approval).toMatchObject({ standingInFor: { displayName: 'Pat Example' } })
  })

  test('somebody who leaves stands in for nobody, and nobody for them', async () => {
    const [gone, stays] = [await newMember('Gone'), await newMember('Stays')]
    const here = await newProject(`L${(++people).toString(36).toUpperCase()}`.slice(0, 6), [[gone, 'editor'], [stays, 'editor'], [P.max, 'editor']])
    const spec = await newSpec({ ...named(gone, P.max), required: 2 }, here)
    await stand({ deputyUserId: stays.userId }, gone)
    await stand({ deputyUserId: gone.userId }, stays)
    await approve(stays, spec)
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/members/${gone.userId}`)).status).toBeLessThan(300)
    expect(await given(spec)).toEqual(['Stays for Gone (approver_removed)'])
    // who stays hears of both: that nobody stands in for them any more, and that they stand in for nobody
    const both = (await told(stays, 'specs.deputy.changed')).filter((p) => p.kind === 'left').map((p) => [p.you, p.personName, p.deputyName, p.actorName, p.until])
    expect(both.sort()).toEqual([['deputy', 'Gone Example', 'Stays Example', null, dayOf(20)], ['person', 'Stays Example', 'Gone Example', null, dayOf(20)]])
    expect((await told(gone, 'specs.deputy.changed')).filter((p) => p.kind === 'left')).toEqual([])
    const ended = await w.t.admin`select actor_id::text as actor, target_id as person, details->>'deputy_user_id' as deputy from audit_events where action = 'member.deputy_ended' and org_id = ${A} and target_id in (${gone.userId}, ${stays.userId})`
    expect([...ended].map((r) => ({ ...r })).sort((x, y) => (x.person < y.person ? -1 : 1))).toEqual(
      [{ actor: P.owner.userId, person: gone.userId, deputy: stays.userId }, { actor: P.owner.userId, person: stays.userId, deputy: gone.userId }].sort((x, y) => (x.person < y.person ? -1 : 1)),
    )
    expect(await scalar<number>(w.t.admin`select count(*)::int as n from person_deputies where org_id = ${A}`)).toBe(0)
  })
})

describe('setting one', () => {
  test('at most twenty of one person, current and coming; one that is over does not count', async () => {
    for (let n = 0; n < DEPUTY_LIMITS.perPerson; n += 1) await stand({ from: dayOf(n), until: dayOf(n) })
    const over = await w.call(P.kim, 'POST', listPath(), body({ from: dayOf(30), until: dayOf(30) }))
    expect([over.status, over.body.error]).toMatchObject([422, { code: 'limit_reached', details: { limit: 'deputies_per_person', max: DEPUTY_LIMITS.perPerson } }])
    // somebody else has their own twenty, and changing one of the twenty is not another one
    await stand({ from: dayOf(30), until: dayOf(30), deputyUserId: P.kim.userId }, P.dana)
    const last = (await listOf(P.kim)).at(-1)!
    expect((await w.call(P.kim, 'PATCH', `${listPath()}/${(await listOf(P.kim)).find((d) => d.from === dayOf(19))!.id}`, { until: dayOf(21) })).status).toBe(200)
    expect(last.person.displayName).toBe('Dana Example')
    w.clock.now += DAY
    await stand({ from: dayOf(40), until: dayOf(40) })
  })

  test('for oneself: what it says, in the list of both, and nobody else sees it', async () => {
    const set = await stand({ from: dayOf(2), until: dayOf(16), timeZone: 'Asia/Kolkata' })
    expect(set).toEqual({
      id: set.id,
      person: { userId: P.kim.userId, displayName: 'Kim Example' },
      deputy: { userId: P.dana.userId, displayName: 'Dana Example' },
      from: dayOf(2),
      until: dayOf(16),
      timeZone: 'Asia/Kolkata',
      state: 'later',
      projects: null,
      otherProjects: 0,
      missing: [],
      setBy: null,
      mayChange: true,
      mayEnd: true,
    })
    expect(await listOf(P.kim)).toEqual([set])
    expect(await listOf(P.dana)).toEqual([{ ...set, mayChange: false }])
    expect(await listOf(P.max)).toEqual([])
    for (const who of [P.owner, P.admin]) expect((await listOf(who)).map((d) => [d.id, d.mayChange])).toEqual([[set.id, true]])
    // the project's Admin sees it with the project, and changes only what is of their projects alone
    expect(await listOf(P.pat)).toEqual([])
    expect((await listOf(P.pat, `?projectId=${project.id}`)).map((d) => [d.id, d.mayChange, d.mayEnd])).toEqual([[set.id, false, false]])
    expect(await told(P.dana, 'specs.deputy.changed')).toEqual([{ kind: 'set', you: 'deputy', personName: 'Kim Example', deputyName: 'Dana Example', actorName: 'Kim Example', from: dayOf(2), until: dayOf(16) }])
    expect(await told(P.kim, 'specs.deputy.changed')).toEqual([])
  })

  test('for somebody who is ill: it is in the audit log, and they are told', async () => {
    const set = await stand({ userId: P.kim.userId }, P.owner)
    expect(set.setBy).toMatchObject({ userId: P.owner.userId })
    const audit = async () => [...((await w.t.admin`select actor_id::text as actor, action, target_type as type, target_id as target, details from audit_events where action like 'member.deputy%' and org_id = ${A} order by occurred_at desc, id desc limit 1`) as unknown[])]
    expect(await audit()).toEqual([{ actor: P.owner.userId, action: 'member.deputy_set', type: 'user', target: P.kim.userId, details: { deputy_user_id: P.dana.userId, from: dayOf(0), until: dayOf(20), projects: null } }])
    expect((await told(P.kim, 'specs.deputy.changed')).map((p) => [p.kind, p.you, p.deputyName])).toEqual([['set', 'person', 'Dana Example']])
    expect((await told(P.dana, 'specs.deputy.changed')).map((p) => [p.kind, p.you, p.personName])).toEqual([['set', 'deputy', 'Kim Example']])
    // Kim is back earlier than thought: they change what the owner set, then end it
    w.clock.now += 1000
    const changed = await w.call(P.kim, 'PATCH', listPath(`/${set.id}`), { until: dayOf(3) })
    expect([changed.status, changed.body]).toEqual([200, expect.objectContaining({ until: dayOf(3), setBy: null })])
    expect(await audit()).toMatchObject([{ actor: P.kim.userId, action: 'member.deputy_changed', details: { until: dayOf(3) } }])
    w.clock.now += 1000
    expect((await w.call(P.kim, 'DELETE', listPath(`/${set.id}`))).status).toBe(204)
    expect(await audit()).toMatchObject([{ actor: P.kim.userId, action: 'member.deputy_ended' }])
    expect((await told(P.dana, 'specs.deputy.changed')).map((p) => p.kind)).toEqual(['set', 'changed', 'ended'])
    expect(await listOf(P.kim)).toEqual([])
    expect((await w.call(P.kim, 'DELETE', listPath(`/${set.id}`))).status).toBe(404)
  })

  test("a project's Admin sets it for its people, there alone; an Editor for nobody", async () => {
    const set = await stand({ userId: P.kim.userId, projectIds: [project.id] }, P.pat)
    expect(await listOf(P.pat, `?projectId=${project.id}`)).toEqual([set])
    expect((await w.call(P.owner, 'GET', listPath(`?projectId=${crypto.randomUUID()}`))).status).toBe(404)
    const statuses = async (who: Person | null, more: Record<string, unknown>) => (await w.call(who, 'POST', listPath(), body({ deputyUserId: P.lea.userId, userId: P.kim.userId, ...more }))).status
    expect(await statuses(P.pat, {})).toBe(403)
    expect(await statuses(P.pat, { projectIds: [project.id, other.id] })).toBe(201) // Pat is an Admin of both
    expect(await statuses(P.pat, { userId: P.eve.userId, projectIds: [project.id] })).toBe(403) // Eve is on neither
    for (const who of [P.dana, P.max, P.cora, P.vic, P.eve]) expect(await statuses(who, { projectIds: [project.id] })).toBe(403)
    expect(await statuses(P.outsider, {})).toBe(404)
    expect(await statuses(null, {})).toBe(401)
    // nor do they change or end one, and to who has no part in it, it is not there
    for (const [who, status] of [[P.max, 404], [P.eve, 404], [P.outsider, 404], [P.dana, 403]] as const) {
      expect((await w.call(who, 'PATCH', listPath(`/${set.id}`), { until: dayOf(4) })).status).toBe(status)
    }
    for (const [who, status] of [[P.max, 404], [P.outsider, 404], [null, 401], [P.dana, 204]] as const) expect((await w.call(who, 'DELETE', listPath(`/${set.id}`))).status).toBe(status)
    // Dana said no: Kim is told
    expect((await told(P.kim, 'specs.deputy.changed')).map((p) => [p.kind, p.you, p.actorName]).at(-1)).toEqual(['ended', 'person', 'Dana Example'])
  })

  test('the role: a chosen project where it is too low is refused with its name, in all projects it is named', async () => {
    const refused = await w.call(P.kim, 'POST', listPath(), body({ deputyUserId: P.cora.userId, projectIds: [project.id, other.id] }))
    expect(refused.status).toBe(422)
    expect(refused.body.error).toMatchObject({ code: 'deputy_role_missing', details: { missing: [{ project: { key: 'DEP' }, needs: 'editor', has: 'commenter' }, { project: { key: 'OTH' }, needs: 'editor', has: 'commenter' }] } })
    const eve = await w.call(P.kim, 'POST', listPath(), body({ deputyUserId: P.eve.userId }))
    expect([eve.status, eve.body.error.details.missing.map((m: { has: unknown }) => m.has)]).toEqual([422, expect.arrayContaining([null])])
    // Nia is an Editor of one of two projects where Kim approves
    const nia = await newMember('Nia')
    const more = await newProject(`N${(++people).toString(36).toUpperCase()}`.slice(0, 6), [[P.kim, 'editor'], [nia, 'editor']])
    await newSpec(undefined, more)
    const set = await stand({ deputyUserId: nia.userId })
    expect(set.missing.map((m) => [m.project.key, m.needs, m.has])).toContainEqual(['DEP', 'editor', null])
    expect(set.missing.some((m) => m.project.id === more.id)).toBe(false)
  })

  test('what does not hold is refused, and nothing is written', async () => {
    const stranger = c.members.B.editor.userId
    const cases: Array<[Record<string, unknown>, number, string | null]> = [
      [{ deputyUserId: P.kim.userId }, 400, 'deputyUserId'],
      [{ deputyUserId: stranger }, 422, null],
      [{ deputyUserId: crypto.randomUUID() }, 422, null],
      [{ until: dayOf(-1), from: dayOf(-3) }, 400, 'until'],
      [{ until: dayOf(1), from: dayOf(3) }, 400, 'body.until'],
      [{ from: dayOf(0), until: dayOf(366) }, 400, 'until'],
      [{ from: dayOf(367), until: dayOf(368) }, 400, 'from'],
      [{ from: '2027-02-30' }, 400, 'body.from'],
      [{ timeZone: 'Mars/Olympus' }, 400, 'body.timeZone'],
      [{ projectIds: [] }, 400, 'body.projectIds'],
      [{ projectIds: [project.id, project.id] }, 400, 'body.projectIds'],
      [{ projectIds: [crypto.randomUUID()] }, 400, 'projectIds'],
    ]
    for (const [more, status, field] of cases) {
      const res = await w.call(P.kim, 'POST', listPath(), body(more))
      expect([JSON.stringify(more), res.status, field === null ? null : res.body.error.details[0].path]).toEqual([JSON.stringify(more), status, field])
    }
    expect(await listOf(P.owner)).toEqual([])
    // the last day may be today, and 366 days are a year with a day
    expect((await stand({ until: dayOf(0) })).state).toBe('now')
    expect((await stand({ from: dayOf(366), until: dayOf(366 + 365) })).state).toBe('later')
  })

  test('the same person twice on the same days is refused; two deputies, or other projects, are not', async () => {
    await stand({ projectIds: [project.id] })
    const again = async (more: Record<string, unknown>) => (await w.call(P.kim, 'POST', listPath(), body(more))).status
    expect([await again({}), await again({ projectIds: [project.id, other.id] }), await again({ from: dayOf(20), until: dayOf(30), projectIds: [project.id] })]).toEqual([409, 409, 409])
    expect([await again({ projectIds: [other.id] }), await again({ from: dayOf(21), until: dayOf(30) }), await again({ deputyUserId: P.lea.userId })]).toEqual([201, 201, 201])
    // twenty of one person, and no more
    for (let i = 4; i < 20; i++) expect(await again({ deputyUserId: P.max.userId, from: dayOf(i), until: dayOf(i) })).toBe(201)
    expect(await again({ deputyUserId: P.max.userId, from: dayOf(25), until: dayOf(25) })).toBe(422)
  })

  test('another deputy in the place of the first: each is told', async () => {
    const set = await stand()
    const changed = await w.call(P.kim, 'PATCH', listPath(`/${set.id}`), { deputyUserId: P.lea.userId, projectIds: [project.id] })
    expect([changed.status, changed.body.deputy.displayName, changed.body.projects.length]).toEqual([200, 'Lea Example', 1])
    expect((await told(P.dana, 'specs.deputy.changed')).map((p) => p.kind)).toEqual(['set', 'ended'])
    expect((await told(P.lea, 'specs.deputy.changed')).map((p) => p.kind)).toEqual(['set'])
    expect((await w.call(P.kim, 'PATCH', listPath(`/${set.id}`), {})).status).toBe(400)
    // changing it asks everything again
    expect((await w.call(P.kim, 'PATCH', listPath(`/${set.id}`), { deputyUserId: P.cora.userId })).status).toBe(422)
    expect((await w.call(P.kim, 'PATCH', listPath(`/${set.id}`), { until: dayOf(-1) })).status).toBe(400)
  })
})

describe('two changes at once', () => {
  test('a deputy is changed while one of the two leaves: the change waits for the person, and does not have the entry that goes with them', async () => {
    for (const leaves of ['person', 'deputy'] as const) {
      const [person, deputy] = [await newMember('Ina'), await newMember('Jon')]
      const set = await stand({ deputyUserId: deputy.userId }, person)
      const gone = leaves === 'person' ? person : deputy
      const changed = await oneAfterTheOther(
        w,
        (tx) => tx`select 1 from memberships where org_id = ${A} and user_id = ${gone.userId} for update`,
        () => w.call(P.owner, 'PATCH', listPath(`/${set.id}`), { until: dayOf(5) }),
        async (tx) => {
          await tx`delete from person_deputies where id = ${set.id}`
          await tx`delete from memberships where org_id = ${A} and user_id = ${gone.userId}`
        },
      )
      expect([leaves, changed.status]).toEqual([leaves, 404])
    }
  })

  test('the entries that are over go when somebody sets a new one, also while somebody has one of them', async () => {
    const [person, deputy] = [await newMember('Ola'), await newMember('Pia')]
    const over = [await stand({ deputyUserId: deputy.userId }, person), await stand({ deputyUserId: person.userId }, deputy)]
    await w.t.admin`update person_deputies set starts_at = ${new Date(noon - 20 * DAY)}, ends_at = ${new Date(noon - 10 * DAY)} where id in (${over[0]!.id}, ${over[1]!.id})`
    await w.t.admin.begin(async (tx) => {
      await tx`select 1 from person_deputies where id = ${over[0]!.id} for update`
      await stand()
    })
    const left = async () => ((await w.t.admin`select id from person_deputies where id in (${over[0]!.id}, ${over[1]!.id})`) as Array<{ id: string }>).map((r) => r.id)
    expect(await left()).toEqual([over[0]!.id])
    await stand({ deputyUserId: P.lea.userId }, P.dana)
    expect(await left()).toEqual([])
  })
})

describe('requests go to both', () => {
  test('a review request, once each, and the deputy reads for whom', async () => {
    const spec = await newSpec({ ...named(P.kim, P.lea), required: 1 })
    await stand()
    expect((await view(P.owner, spec)).approvers.map((a) => [a.displayName, a.deputies?.map((d) => `${d.displayName} until ${d.until}`)])).toEqual([['Kim Example', [`Dana Example until ${dayOf(20)}`]], ['Lea Example', undefined]])
    expect((await requestReview(P.max, spec, P.kim)).status).toBe(201)
    expect((await told(P.kim, 'specs.review.requested')).map((p) => p.standsInFor)).toEqual([undefined])
    expect((await told(P.dana, 'specs.review.requested')).map((p) => p.standsInFor)).toEqual(['Kim Example'])
    // the project's home asks Dana too, and says why
    const home = async (who: Person) => ProjectHome.parse((await w.call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${project.id}/home`)).body).needsAttention.approvals.items.filter((i) => i.specId === spec.id)
    expect((await home(P.kim)).map((i) => i.standsInFor)).toEqual([undefined])
    expect((await home(P.dana)).map((i) => i.standsInFor)).toEqual([{ userId: P.kim.userId, displayName: 'Kim Example' }])
    expect(await home(P.lea)).toEqual([])
    // the emails are written with the same line
    const [mail] = (await w.t.admin`select count(*)::int as n from email_outbox where org_id = ${A} and user_id = ${P.dana.userId} and template = 'specs.review.requested'`) as [{ n: number }]
    expect(mail.n).toBeGreaterThanOrEqual(1)
  })

  test('who is asked themselves, asked, or could not act for them, is not told as a deputy', async () => {
    const spec = await newSpec({ ...named(P.kim, P.dana), required: 1 })
    await stand()
    await stand({ deputyUserId: P.max.userId })
    await requestReview(P.max, spec, P.kim, P.dana)
    expect((await told(P.dana, 'specs.review.requested')).map((p) => p.standsInFor)).toEqual([undefined])
    expect(await told(P.max, 'specs.review.requested')).toEqual([])
    // not while Dana's role is too low, and not before the first day
    await w.t.admin`delete from person_deputies where org_id = ${A}`
    await stand({ from: dayOf(1) })
    const later = await newSpec()
    await requestReview(P.max, later, P.kim)
    expect((await told(P.dana, 'specs.review.requested')).length).toBe(1)
  })

  test('a step that opens, its reminder, and a text that changed', async () => {
    const spec = await newSpec({ steps: [step('legal', 1, 1, P.lea), step('board', 2, 1, P.kim)], remindAfterDays: 1 })
    await stand()
    await approve(P.lea, spec)
    for (const [who, why] of [[P.kim, undefined], [P.dana, 'Kim Example']] as const) expect((await told(who, 'specs.phase.step_opened')).map((p) => p.standsInFor)).toEqual([why])
    w.clock.now += 25 * HOUR
    await remindApprovals(env)
    for (const [who, why] of [[P.kim, undefined], [P.dana, 'Kim Example']] as const) expect((await told(who, 'specs.phase.step_reminder')).map((p) => p.standsInFor)).toEqual([why])

    // Dana approved in the first step for Kim, then the text changed: both hear that it is asked again
    const first = await newSpec({ steps: [step('legal', 1, 1, P.kim), step('board', 2, 1, P.lea)] })
    await approve(P.dana, first)
    await w.t.admin`update spec_document_versions v set markdown_sha256 = ${'c'.repeat(64)} from spec_phase_approvals a where a.spec_id = ${first.id} and v.id = a.version_id`
    expect(await tellOutdatedApprovers(env, { orgId: A, documentId: first.docs.requirements!, specId: first.id })).toBe(1)
    for (const [who, why] of [[P.kim, undefined], [P.dana, 'Kim Example']] as const) expect((await told(who, 'specs.phase.approval_outdated')).map((p) => p.standsInFor)).toEqual([why])
    // Kim gives it again himself: what Dana gave for the earlier text is out of the way
    expect(await phaseOf(P.kim, first)).toMatchObject({ mayApprove: true })
    expect((await approve(P.kim, first)).body).toMatchObject({ count: 1 })
    expect(await given(first)).toEqual(['Dana for Kim (text_changed)', 'Kim'])
  })

  test('an open point given to Kim, its date, and the list of my points', async () => {
    await stand()
    const points = `/api/v1/orgs/${A}/spec-projects/${project.id}/open-points`
    const made = await w.call(P.owner, 'POST', points, { title: 'Which day counts?', sides: ['The day it was sent.', 'The day it arrived.'].map((statement) => ({ target: { kind: 'statement', statement } })), ownerId: P.kim.userId, dueOn: dayOf(1) })
    expect([made.status, made.body?.error ?? null]).toEqual([201, null])
    for (const [who, why] of [[P.kim, undefined], [P.dana, 'Kim Example']] as const) expect((await told(who, 'specs.open_point.assigned')).map((p) => p.standsInFor)).toEqual([why])
    await runDuePoints({ ...openPointRemindersEnv(w.deps), notifier: createSpecsNotifier(w.deps.notifier) })
    for (const [who, why] of [[P.kim, undefined], [P.dana, 'Kim Example']] as const) expect((await told(who, 'specs.open_point.due')).map((p) => p.standsInFor)).toEqual([why])
    const mine = async (who: Person) => (await w.call(who, 'GET', `${points}?owner=me`)).body.items.length
    expect([await mine(P.kim), await mine(P.dana), await mine(P.lea)]).toEqual([1, 1, 0])
  })
})

describe('the kill switch', () => {
  test('while it is off every route answers feature_disabled, nobody stands in, and what was given stays', async () => {
    const spec = await newSpec({ ...named(P.kim, P.max), required: 2 })
    const set = await stand()
    await approve(P.dana, spec)
    for (const [method, at, payload] of [['GET', '', undefined], ['POST', '', body()], ['PATCH', `/${set.id}`, { until: dayOf(2) }], ['DELETE', `/${set.id}`, undefined]] as const) {
      const res = await off.call(P.kim, method, listPath(at), payload)
      expect([method, res.status, res.body.error.code]).toEqual([method, 403, 'feature_disabled'])
    }
    const second = await newSpec()
    expect((await approve(P.dana, second, { app: off })).status).toBe(403)
    expect(await phaseOf(P.dana, second, off)).toMatchObject({ mayApprove: false })
    expect((await phaseOf(P.max, spec, off)).approvals).toEqual([expect.objectContaining({ standingInFor: { userId: P.kim.userId, displayName: 'Kim Example' } })])
  })
})
