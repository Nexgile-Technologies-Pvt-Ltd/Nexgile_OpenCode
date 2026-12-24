/**
 * SCP-8 on PostgreSQL through platform-api's routes: the business case of a feedback theme.
 *
 * - Writing it: empty at first, each field set and cleared, "value not measurable yet" until an amount and a way to
 *   measure it are there, two people at once (409 `version_conflict` with the case as it is), a change of nothing.
 * - Deciding: yes, no and later (with its date), only with a reason; a decided case cannot be changed (409
 *   `case_decided`), only opened again with another reason (422 `case_reason_same`); every old reason stays.
 * - Dates: "Later" waits for a decision again from its UTC day on, before and after the worker's job wrote it, once,
 *   with one notification; an archived theme or project and the kill switch wait.
 * - After the release: one question about the promised value 30 days after the theme shipped, its answer, and none for a
 *   theme that did not ship or a case that is not a yes.
 * - The list: sorted by value and by cost within a unit, by state, by theme.
 * - A spec from a yes starts with the case and has it as its first source; one from a no does not.
 * - Who may do what, another organisation, the kill switch, the audit rows without a text, and the organisation export.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { EMPTY_THEME_CASE, THEME_CASE_LIMITS, ThemeAnswer, ThemeCaseAnswer, ThemeCaseList, ThemeList, type SaveThemeCaseBody, type ThemeCaseDetail } from '@nexgile/platform-client'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import type { ExportPartContext } from '../../privacy/export-job.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { caseRemindersEnv, runDueCases } from '../case-reminders.ts'
import { dayOf } from '../cases.ts'
import { feedbackOrgPart } from '../privacy.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'second' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
let keys = 0

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)
const ok = (res: { status: number; body: unknown }, status = 200) => expect({ status: res.status, body: res.status === status ? null : res.body }).toEqual({ status, body: null })

interface Project {
  id: string
  key: string
}
interface Theme {
  id: string
  key: string
  number: number
}

async function project(): Promise<Project> {
  const key = `TC${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Theme cases ${key}`, key, description: 'SCP-8', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.second.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
  return { id, key }
}

async function newTheme(p: Project, title: string, more: Record<string, unknown> = {}): Promise<Theme> {
  const answer = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title, ...more })
  ok(answer, 201)
  return answer.body.theme
}

type Fields = Partial<Omit<SaveThemeCaseBody, 'updatedAt'>>
const put = (who: Person | null, themeId: string, body: Record<string, unknown>, orgId = A) => call(who, 'PUT', `${org(orgId)}/themes/${themeId}/case`, body)
const decide = (who: Person | null, themeId: string, body: Record<string, unknown>, orgId = A) => call(who, 'POST', `${org(orgId)}/themes/${themeId}/case/decisions`, body)
const answerResult = (who: Person | null, themeId: string, body: Record<string, unknown>) => call(who, 'POST', `${org()}/themes/${themeId}/case/result`, body)

async function save(themeId: string, fields: Fields, updatedAt: string | null = null): Promise<ThemeCaseDetail> {
  const res = await put(P.editor, themeId, { ...EMPTY_THEME_CASE, ...fields, updatedAt })
  ok(res)
  return ThemeCaseAnswer.parse(res.body).case
}

async function decided(themeId: string, seen: ThemeCaseDetail, body: { decision: string; reason: string; laterOn?: string }, who = P.editor): Promise<ThemeCaseDetail> {
  const res = await decide(who, themeId, { ...body, updatedAt: seen.updatedAt })
  ok(res, 201)
  return ThemeCaseAnswer.parse(res.body).case
}

async function themeOf(themeId: string, who = P.viewer) {
  const res = await call(who, 'GET', `${org()}/themes/${themeId}`)
  ok(res)
  return ThemeAnswer.parse(res.body).theme
}
const caseOf = async (themeId: string): Promise<ThemeCaseDetail> => (await themeOf(themeId)).case!

const refusal = (res: { status: number; body: unknown }) => {
  const e = (res.body as { error?: { code: string; details?: unknown } }).error
  return [res.status, e?.code, Array.isArray(e?.details) ? (e.details[0] as { path: string }).path : null]
}

const status = async (themeId: string, to: string) => ok(await call(P.editor, 'PATCH', `${org()}/themes/${themeId}`, { status: to }))
const remind = () => runDueCases(caseRemindersEnv(w.deps))
const told = async (themeKey: string, projectId: string): Promise<Array<{ type: string; userId: string }>> =>
  (await w.t.admin`
    select type, user_id::text as "userId" from notifications where org_id = ${A} and type like 'specs.theme_case.%' and payload->>'themeKey' = ${themeKey} and payload->>'projectId' = ${projectId}
    order by created_at, user_id`) as Array<{ type: string; userId: string }>

/** `specs.theme_cases` off or on again for organisation A. */
async function setCases(on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    'specs.theme_cases',
    (before) => {
      const { denyOrgs, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: on ? 'SCP-8 test: on again' : 'SCP-8 test: off' },
  )
  await w.deps.flags.refresh()
  await w.deps.flags.refresh()
}

/** The names in the answers (signing in writes the provider's). */
async function names(): Promise<void> {
  await w.t.admin`update users set display_name = 'Ana Editor' where id = ${P.editor.userId}`
  await w.t.admin`update users set display_name = 'Bo Second' where id = ${P.second.userId}`
}

/** The clock moves to `at`, and the people whose sessions ended on the way sign in again. */
async function moveTo(at: number): Promise<void> {
  w.clock.now = at
  for (const who of ['editor', 'second', 'viewer', 'outsider'] as const) P[who] = await w.signIn(P[who].email)
  await names()
}
const later = (ms: number) => moveTo(w.clock.now + ms)

const FULL: Fields = {
  problem: 'Checkout spins for a minute on a phone 🛒.\n\nPeople pay twice.',
  audience: 'Everyone who pays on a phone',
  value: 'Fewer support calls and double payments',
  measure: 'Support calls about double payments, per month',
  risks: 'The payment provider may be the slow part',
  doNothing: 'Support answers the same call every day',
  people: { amount: 1200, basis: 'given', from: 'FB-1' },
  valueAmount: { amount: 40.5, unit: 'hours a month', basis: 'guess', from: null },
  cost: { size: 'M' },
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tca')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.second = await w.signIn(uniqueEmail('tca-second'))
  await addMember(w, A, P.second, 'editor')
  await names()
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})

afterAll(async () => {
  await w?.close()
})

describe('writing a case', () => {
  test('a theme has none at first; an Editor starts one, fills it and clears a field; its value is measurable only with an amount and a way to measure it; a change of nothing writes nothing', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Slow checkout')
    const fresh = await themeOf(theme.id)
    expect({ case: fresh.case, caseState: fresh.caseState, casesOn: fresh.casesOn }).toEqual({ case: null, caseState: null, casesOn: true })

    const started = await save(theme.id, {})
    expect(started).toMatchObject({ ...EMPTY_THEME_CASE, state: 'idea', valueMeasurable: false, decision: null, decisions: [], result: null, resultDue: false })

    const full = await save(theme.id, { ...FULL, state: 'working' }, started.updatedAt)
    expect(full).toMatchObject({ ...FULL, state: 'working', valueMeasurable: true })
    expect((await themeOf(theme.id)).caseState).toBe('working')
    expect(await caseOf(theme.id)).toEqual(full)

    // an amount without a way to measure it, and a way without an amount
    const unmeasured = await save(theme.id, { ...FULL, measure: '  ', state: 'working' }, full.updatedAt)
    expect([unmeasured.measure, unmeasured.valueMeasurable]).toEqual([null, false])
    const noAmount = await save(theme.id, { ...FULL, valueAmount: null, cost: { amount: 12, unit: 'days', basis: 'guess', from: null }, state: 'to_decide' }, unmeasured.updatedAt)
    expect([noAmount.valueMeasurable, noAmount.cost, noAmount.state]).toEqual([false, { amount: 12, unit: 'days', basis: 'guess', from: null }, 'to_decide'])

    const again = await save(theme.id, { ...FULL, valueAmount: null, cost: { amount: 12, unit: 'days', basis: 'guess', from: null }, state: 'to_decide' }, noAmount.updatedAt)
    expect(again.updatedAt).toBe(noAmount.updatedAt)

    const rows = (await auditRows(w.t.admin, A, 'feedback.case_saved')).filter((r) => r.target_id === theme.id)
    expect(rows.map((r) => r.details)).toEqual([
      { project_id: p.id, number: theme.number, fields: ['state'], state: 'idea' },
      { project_id: p.id, number: theme.number, fields: [...Object.keys(EMPTY_THEME_CASE), 'state'], state: 'working' },
      { project_id: p.id, number: theme.number, fields: ['measure'], state: 'working' },
      { project_id: p.id, number: theme.number, fields: ['measure', 'valueAmount', 'cost', 'state'], state: 'to_decide' },
    ])
    expect(JSON.stringify(rows)).not.toContain('Checkout spins')
  })

  test('the limits: the longest texts and numbers are kept, one more character, a wrong number or a decided state is refused and changes nothing', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Limits')
    const long = { problem: '🛒'.repeat(THEME_CASE_LIMITS.textChars), audience: 'ю'.repeat(THEME_CASE_LIMITS.shortTextChars), valueAmount: { amount: THEME_CASE_LIMITS.amount, unit: 'x'.repeat(THEME_CASE_LIMITS.unitChars), basis: 'given' as const, from: 'y'.repeat(THEME_CASE_LIMITS.fromChars) } }
    const kept = await save(theme.id, long)
    expect(kept).toMatchObject(long)
    const bad: Array<[Record<string, unknown>, string]> = [
      [{ problem: 'a'.repeat(THEME_CASE_LIMITS.textChars + 1) }, 'body.problem'],
      [{ audience: 'a'.repeat(THEME_CASE_LIMITS.shortTextChars + 1) }, 'body.audience'],
      [{ people: { amount: 1.5, basis: 'guess', from: null } }, 'body.people.amount'],
      [{ people: { amount: -1, basis: 'guess', from: null } }, 'body.people.amount'],
      [{ people: { amount: 3, from: null } }, 'body.people.basis'],
      [{ valueAmount: { amount: 1, unit: '', basis: 'guess', from: null } }, 'body.valueAmount.unit'],
      [{ valueAmount: { amount: THEME_CASE_LIMITS.amount + 1, unit: 'EUR', basis: 'guess', from: null } }, 'body.valueAmount.amount'],
      [{ cost: { size: 'XL' } }, 'body.cost'],
      [{ state: 'yes' }, 'body.state'],
      [{ problem: 'a\u0000b' }, 'body.problem'],
      [{ surprise: 1 }, 'body'],
    ]
    for (const [body, path] of bad) {
      const [code, error, at] = refusal(await put(P.editor, theme.id, { ...EMPTY_THEME_CASE, ...body, updatedAt: kept.updatedAt }))
      expect({ body: Object.keys(body)[0], code, error, at: String(at).startsWith(path) ? path : at }).toEqual({ body: Object.keys(body)[0], code: 400, error: 'validation_failed', at: path })
    }
    expect(await caseOf(theme.id)).toEqual(kept)
  })

  test('two people at once: the second gets 409 with the case as it is, also when both start one; a removed case can be started again', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Two people')
    const both = await Promise.all([put(P.editor, theme.id, { ...EMPTY_THEME_CASE, problem: 'Ana', updatedAt: null }), put(P.second, theme.id, { ...EMPTY_THEME_CASE, problem: 'Bo', updatedAt: null })])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    const now = await caseOf(theme.id)
    const lost = both.find((r) => r.status === 409)!
    expect(lost.body.error).toMatchObject({ code: 'version_conflict', details: { current: now } })

    const next = await save(theme.id, { problem: 'Both' }, now.updatedAt)
    expect(refusal(await put(P.second, theme.id, { ...EMPTY_THEME_CASE, problem: 'Late', updatedAt: now.updatedAt }))).toEqual([409, 'version_conflict', null])
    expect(refusal(await decide(P.second, theme.id, { decision: 'yes', reason: 'Late', updatedAt: now.updatedAt }))).toEqual([409, 'version_conflict', null])
    expect((await caseOf(theme.id)).problem).toBe('Both')

    ok(await call(P.editor, 'DELETE', `${org()}/themes/${theme.id}/case`), 204)
    expect((await themeOf(theme.id)).case).toBeNull()
    expect((await call(P.editor, 'DELETE', `${org()}/themes/${theme.id}/case`)).status).toBe(404)
    // the version of the case that is gone is no version of the theme without one
    expect(refusal(await put(P.editor, theme.id, { ...EMPTY_THEME_CASE, updatedAt: next.updatedAt }))).toEqual([409, 'version_conflict', null])
    await save(theme.id, { problem: 'Again' })
  })
})

describe('deciding', () => {
  test('a decision keeps the person, the time and the reason; it changes only with a new reason, and the old ones stay', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Decide me')
    expect(refusal(await decide(P.editor, theme.id, { decision: 'yes', reason: 'x', updatedAt: new Date(w.clock.now).toISOString() }))).toEqual([409, 'version_conflict', null])
    const open = await save(theme.id, { ...FULL, state: 'to_decide' })
    for (const [body, path] of [
      [{ decision: 'yes' }, 'body.reason'],
      [{ decision: 'yes', reason: '   ' }, 'body.reason'],
      [{ decision: 'yes', reason: 'a'.repeat(THEME_CASE_LIMITS.reasonChars + 1) }, 'body.reason'],
      [{ decision: 'maybe', reason: 'x' }, 'body.decision'],
      [{ decision: 'reopened', reason: 'x' }, 'body.decision'],
      [{ decision: 'yes', reason: 'x', laterOn: '2030-01-01' }, 'body.laterOn'],
    ] as const) {
      expect(refusal(await decide(P.editor, theme.id, { ...body, updatedAt: open.updatedAt }))).toEqual([400, 'validation_failed', path])
    }

    const yes = await decided(theme.id, open, { decision: 'yes', reason: '  Support asks for it every week  ' })
    expect(yes).toMatchObject({ ...FULL, state: 'yes', laterOn: null, decision: { decision: 'yes', reason: 'Support asks for it every week', decidedBy: P.editor.userId, decidedByName: 'Ana Editor', decidedAt: new Date(w.clock.now).toISOString() } })

    // decided: not changed, not removed
    expect(refusal(await put(P.editor, theme.id, { ...EMPTY_THEME_CASE, updatedAt: yes.updatedAt }))).toEqual([409, 'case_decided', null])
    expect(refusal(await call(P.editor, 'DELETE', `${org()}/themes/${theme.id}/case`))).toEqual([409, 'case_decided', null])
    // the same words are no new reason, in any case and spacing
    expect(refusal(await decide(P.second, theme.id, { decision: 'no', reason: 'support asks  for it every WEEK', updatedAt: yes.updatedAt }))).toEqual([422, 'case_reason_same', null])
    expect(await caseOf(theme.id)).toEqual(yes)

    w.clock.now += 60_000
    const reopened = await decided(theme.id, yes, { decision: 'reopened', reason: 'The provider raised its price' }, P.second)
    expect([reopened.state, reopened.decision, reopened.decisions.length]).toEqual(['to_decide', null, 2])
    const changed = await save(theme.id, { ...FULL, cost: { size: 'L' }, state: 'to_decide' }, reopened.updatedAt)
    w.clock.now += 60_000
    const no = await decided(theme.id, changed, { decision: 'no', reason: 'Too much for what it gives' })
    expect(no.decisions.map((d) => [d.decision, d.reason, d.decidedByName])).toEqual([
      ['no', 'Too much for what it gives', 'Ana Editor'],
      ['reopened', 'The provider raised its price', 'Bo Second'],
      ['yes', 'Support asks for it every week', 'Ana Editor'],
    ])
    // from one decision to another without opening it first, with a new reason
    const straight = await decided(theme.id, no, { decision: 'yes', reason: 'The provider took it back' })
    expect([straight.state, straight.decisions.length]).toEqual(['yes', 4])

    const rows = (await auditRows(w.t.admin, A, 'feedback.case_decided')).filter((r) => r.target_id === theme.id)
    expect(rows.map((r) => [r.details.decision, r.details.from, r.actor_id])).toEqual([
      ['yes', 'to_decide', P.editor.userId],
      ['reopened', 'yes', P.second.userId],
      ['no', 'to_decide', P.editor.userId],
      ['yes', 'no', P.editor.userId],
    ])
    expect(JSON.stringify(rows)).not.toContain('provider')
  })

  test('two decisions at once: one counts, the other gets 409', async () => {
    const p = await project()
    const theme = await newTheme(p, 'At once')
    const open = await save(theme.id, { problem: 'x', state: 'to_decide' })
    const both = await Promise.all([decide(P.editor, theme.id, { decision: 'yes', reason: 'For', updatedAt: open.updatedAt }), decide(P.second, theme.id, { decision: 'no', reason: 'Against', updatedAt: open.updatedAt })])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    expect((await caseOf(theme.id)).decisions.length).toBe(1)
  })

  test('the history has an end: the last place is kept for a return', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Many')
    let now = await save(theme.id, { state: 'to_decide' })
    const at = new Date(w.clock.now - DAY)
    await w.t.admin`
      insert into feedback_theme_decisions (id, org_id, project_id, theme_id, decision, reason, decided_by, decided_at)
      select gen_random_uuid(), ${A}, ${p.id}, ${theme.id}, 'yes', 'Reason ' || i, ${P.editor.userId}, ${at} from generate_series(1, ${THEME_CASE_LIMITS.decisions - 2}) i`
    now = await decided(theme.id, now, { decision: 'yes', reason: 'The last one' })
    expect(now.decisions.length).toBe(THEME_CASE_LIMITS.decisions - 1)
    const more = await decide(P.editor, theme.id, { decision: 'no', reason: 'One too many', updatedAt: now.updatedAt })
    expect([more.status, more.body.error.code, more.body.error.details.limit]).toEqual([more.status, 'limit_reached', 'decisions_per_theme_case'])
  })
})

describe('dates', () => {
  test('"Later" needs a day from tomorrow on, within five years', async () => {
    const p = await project()
    const theme = await newTheme(p, 'When')
    const open = await save(theme.id, { state: 'to_decide' })
    const at = (days: number) => dayOf(w.clock.now + days * DAY)
    for (const laterOn of [undefined, null, at(0), at(-1), at(THEME_CASE_LIMITS.laterDays + 1), '2027-02-30', 'soon']) {
      expect([laterOn, ...refusal(await decide(P.editor, theme.id, { decision: 'later', reason: 'Not now', ...(laterOn === undefined ? {} : { laterOn }), updatedAt: open.updatedAt }))]).toEqual([laterOn, 400, 'validation_failed', 'body.laterOn'])
    }
    const waiting = await decided(theme.id, open, { decision: 'later', reason: 'Not now', laterOn: at(1) })
    expect([waiting.state, waiting.laterOn, waiting.decision?.laterOn]).toEqual(['later', at(1), at(1)])
  })

  test('on its day a "Later" waits for a decision again; the job writes it once and tells who decided and the assignee', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Comes back')
    ok(await call(P.editor, 'PATCH', `${org()}/themes/${theme.id}`, { assigneeId: P.second.userId }))
    const open = await save(theme.id, { ...FULL, state: 'to_decide' })
    const day = dayOf(w.clock.now + 30 * DAY)
    await decided(theme.id, open, { decision: 'later', reason: 'After the summer', laterOn: day })

    // the last moment of the day before
    await moveTo(Date.parse(`${day}T00:00:00Z`) - 1)
    await remind()
    expect((await caseOf(theme.id)).state).toBe('later')
    expect(await told(theme.key, p.id)).toEqual([])

    w.clock.now += 1
    // read before the job ran
    const back = await caseOf(theme.id)
    expect([back.state, back.laterOn, back.decision, back.decisions.length]).toEqual(['to_decide', null, null, 1])
    expect((await remind()).failed).toBe(0)
    const written = await caseOf(theme.id)
    expect(written).toMatchObject({ ...FULL, state: 'to_decide', laterOn: null })
    expect(written.decisions.map((d) => [d.decision, d.reason, d.laterOn, d.decidedBy])).toEqual([
      ['returned', null, null, null],
      ['later', 'After the summer', day, P.editor.userId],
    ])
    const people = [P.editor.userId, P.second.userId].sort()
    expect((await told(theme.key, p.id)).map((t) => [t.type, t.userId]).sort()).toEqual(people.map((id) => ['specs.theme_case.returned', id]))
    await remind()
    expect((await told(theme.key, p.id)).length).toBe(2)
    const rows = (await auditRows(w.t.admin, A, 'feedback.case_returned')).filter((r) => r.target_id === theme.id)
    expect(rows.map((r) => [r.actor_type, r.actor_id, r.details])).toEqual([['system', null, { project_id: p.id, number: theme.number }]])
    // decided again, with a reason that is not the last one's
    expect(refusal(await decide(P.editor, theme.id, { decision: 'no', reason: 'After the summer', updatedAt: written.updatedAt }))).toEqual([422, 'case_reason_same', null])
    expect((await decided(theme.id, written, { decision: 'no', reason: 'Nobody asked again' })).state).toBe('no')
  })

  test('a person who acts on the day before the job ran gets the return written too, and nobody is told', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Before the job')
    const waiting = await decided(theme.id, await save(theme.id, { state: 'to_decide' }), { decision: 'later', reason: 'Wait', laterOn: dayOf(w.clock.now + 2 * DAY) })
    await later(3 * DAY)
    const saved = await save(theme.id, { problem: 'New words', state: 'working' }, waiting.updatedAt)
    expect([saved.state, saved.problem, saved.decisions.map((d) => d.decision)]).toEqual(['working', 'New words', ['returned', 'later']])
    await remind()
    expect(await told(theme.key, p.id)).toEqual([])
  })

  test('an archived theme, an archived project and the kill switch wait; the case comes back with the first run after', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Waits')
    await decided(theme.id, await save(theme.id, { state: 'to_decide' }), { decision: 'later', reason: 'Wait', laterOn: dayOf(w.clock.now + 2 * DAY) })
    await status(theme.id, 'archived')
    await later(3 * DAY)
    await remind()
    expect((await caseOf(theme.id)).decisions.length).toBe(1)
    await status(theme.id, 'open')
    await w.t.admin`update spec_projects set archived_at = now() where id = ${p.id}`
    await remind()
    expect(await told(theme.key, p.id)).toEqual([])
    await w.t.admin`update spec_projects set archived_at = null where id = ${p.id}`
    await setCases(false)
    try {
      await remind()
      expect(await told(theme.key, p.id)).toEqual([])
    } finally {
      await setCases(true)
    }
    await remind()
    expect((await caseOf(theme.id)).decisions.map((d) => d.decision)).toEqual(['returned', 'later'])
    expect((await told(theme.key, p.id)).map((t) => t.userId)).toEqual([P.editor.userId])
  })

  test('more cases than one read finds: all come back', async () => {
    const p = await project()
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      const theme = await newTheme(p, `Batch ${i}`)
      ids.push(theme.id)
      await decided(theme.id, await save(theme.id, { state: 'to_decide' }), { decision: 'later', reason: 'Wait', laterOn: dayOf(w.clock.now + DAY) })
    }
    await later(2 * DAY)
    const done = await runDueCases(caseRemindersEnv(w.deps), { batch: 2 })
    expect(done.returned).toBeGreaterThanOrEqual(5)
    for (const id of ids) expect((await caseOf(id)).decisions.length).toBe(2)
  })
})

describe('after the release', () => {
  test('30 days after the theme shipped the person who said yes and the assignee are asked once; the answer is kept and can be corrected', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Shipped')
    ok(await call(P.editor, 'PATCH', `${org()}/themes/${theme.id}`, { assigneeId: P.second.userId }))
    await decided(theme.id, await save(theme.id, { ...FULL, state: 'to_decide' }), { decision: 'yes', reason: 'Worth it' })
    expect(refusal(await answerResult(P.editor, theme.id, { result: 'yes' }))).toEqual([409, 'case_not_shipped', null])
    await status(theme.id, 'shipped')
    expect((await caseOf(theme.id)).resultDue).toBe(true)
    await later(THEME_CASE_LIMITS.resultAfterDays * DAY - 1000)
    await remind()
    expect(await told(theme.key, p.id)).toEqual([])
    w.clock.now += 2000
    await remind()
    await remind()
    await later(90 * DAY)
    await remind()
    expect((await told(theme.key, p.id)).map((t) => [t.type, t.userId]).sort()).toEqual([P.editor.userId, P.second.userId].sort().map((id) => ['specs.theme_case.value_check', id]))

    expect(refusal(await answerResult(P.editor, theme.id, { result: 'perhaps' }))).toEqual([400, 'validation_failed', 'body.result'])
    ok(await answerResult(P.second, theme.id, { result: 'yes' }))
    const corrected = await answerResult(P.editor, theme.id, { result: 'partly', note: 'Half of the calls are gone' })
    ok(corrected)
    expect(ThemeCaseAnswer.parse(corrected.body).case).toMatchObject({ state: 'yes', resultDue: false, result: { result: 'partly', note: 'Half of the calls are gone', by: P.editor.userId, byName: 'Ana Editor' } })
    const rows = (await auditRows(w.t.admin, A, 'feedback.case_result')).filter((r) => r.target_id === theme.id)
    expect(rows.map((r) => r.details.result)).toEqual(['yes', 'partly'])
    expect(JSON.stringify(rows)).not.toContain('Half')
  })

  test('nobody is asked about a theme that is open again, or a case that is not a yes', async () => {
    const p = await project()
    const back = await newTheme(p, 'Not shipped after all')
    await decided(back.id, await save(back.id, { state: 'to_decide' }), { decision: 'yes', reason: 'Worth it' })
    await status(back.id, 'shipped')
    await status(back.id, 'planned')
    const refused = await newTheme(p, 'A no')
    await decided(refused.id, await save(refused.id, { state: 'to_decide' }), { decision: 'no', reason: 'No' })
    await status(refused.id, 'shipped')
    // a case written after its theme shipped, and answered before anybody was asked
    const after = await newTheme(p, 'Case after shipping')
    await status(after.id, 'shipped')
    await decided(after.id, await save(after.id, { state: 'to_decide' }), { decision: 'yes', reason: 'It was' })
    ok(await answerResult(P.editor, after.id, { result: 'yes' }))
    await later((THEME_CASE_LIMITS.resultAfterDays + 1) * DAY)
    await remind()
    for (const t of [back, refused, after]) expect(await told(t.key, p.id)).toEqual([])
    expect((await caseOf(refused.id)).resultDue).toBe(false)
  })
})

describe('the list', () => {
  test('sorted by value and by cost within a unit, by state and by theme; themes without a case are not in it', async () => {
    const p = await project()
    const make = async (title: string, value: [number, string] | null, cost: Fields['cost']) => {
      const t = await newTheme(p, title)
      await save(t.id, { valueAmount: value ? { amount: value[0], unit: value[1], basis: 'guess', from: null } : null, cost: cost ?? null })
      return t
    }
    const a = await make('A', [10, 'hours'], { size: 'L' })
    const b = await make('B', [5000, 'EUR'], { amount: 3, unit: 'days', basis: 'guess', from: null })
    const d = await make('D', [90, 'Hours '], { size: 'S' })
    const e = await make('E', null, null)
    await newTheme(p, 'No case')
    const list = async (query = '', who = P.viewer) => {
      const res = await call(who, 'GET', `${org()}/spec-projects/${p.id}/theme-cases${query}`)
      ok(res)
      return ThemeCaseList.parse(res.body).items.map((i) => i.theme.key)
    }
    expect(await list()).toEqual([d.key, a.key, b.key, e.key])
    expect(await list('?sort=cost')).toEqual([d.key, a.key, b.key, e.key])
    expect(await list('?sort=number')).toEqual([a.key, b.key, d.key, e.key])
    expect(await list(`?themes=${e.number},${a.number},999999999`)).toEqual([a.key, e.key])
    expect(await list('?state=later')).toEqual([])
    await decided(b.id, await caseOf(b.id), { decision: 'later', reason: 'Wait', laterOn: dayOf(w.clock.now + 2 * DAY) })
    expect(await list('?state=later')).toEqual([b.key])
    await later(2 * DAY)
    expect([await list('?state=later'), await list('?state=to_decide')]).toEqual([[], [b.key]])
    for (const bad of ['?themes=1,,2', '?themes=x', '?sort=best', '?state=perhaps']) expect((await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/theme-cases${bad}`)).status).toBe(400)

    const themes = await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/themes`)
    expect(new Map(ThemeList.parse(themes.body).items.map((t) => [t.title, t.caseState]))).toEqual(new Map([['A', 'idea'], ['B', 'to_decide'], ['D', 'idea'], ['E', 'idea'], ['No case', null]]))
  })
})

describe('a spec from a case', () => {
  const introduction = async (specId: string): Promise<{ id: string; markdown: string }> =>
    ((await w.t.admin`select id::text, markdown from spec_documents where spec_id = ${specId} and kind = 'requirements'`) as Array<{ id: string; markdown: string }>)[0]!
  const sources = async (documentId: string) =>
    (await w.t.admin`select kind, anchor, quote as statement from requirement_sources where document_id = ${documentId}`) as Array<{ kind: string; anchor: string; statement: string | null }>

  test('after a yes the spec starts with the case, which is its first source; after a no, and without a case, it starts with the description', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Faster checkout', { description: 'From the support team.' })
    await decided(theme.id, await save(theme.id, { ...FULL, problem: '# Not a heading\nCheckout spins.', state: 'to_decide' }), { decision: 'yes', reason: 'Support asks for it every week' })
    const made = await call(P.editor, 'POST', `${org()}/themes/${theme.id}/specs`, {})
    ok(made, 201)
    const doc = await introduction(made.body.spec.id)
    for (const words of ['From the support team.', `This is the business case of feedback theme ${theme.key}, decided on ${dayOf(w.clock.now)}.`, 'Not a heading', 'How many: 1200 (given by FB-1).', 'Expected: 40.5 hours a month (a guess).', '**Rough cost:** Medium (M)', '**If we do nothing:** Support answers']) {
      expect(doc.markdown).toContain(words)
    }
    expect(doc.markdown).not.toContain('# Not a heading')
    const [first, ...others] = await sources(doc.id)
    expect(others).toEqual([])
    expect(first).toMatchObject({ kind: 'statement', statement: `Business case of ${theme.key}, decided yes: Support asks for it every week Problem: # Not a heading Checkout spins.` })

    for (const decision of ['no', null] as const) {
      const other = await newTheme(p, `Other ${decision}`, { description: 'Only this.' })
      if (decision) await decided(other.id, await save(other.id, { ...FULL, state: 'to_decide' }), { decision, reason: 'Too dear' })
      const spec = await call(P.editor, 'POST', `${org()}/themes/${other.id}/specs`, {})
      ok(spec, 201)
      const plain = await introduction(spec.body.spec.id)
      expect(plain.markdown).toContain('Only this.')
      expect(plain.markdown).not.toContain('business case')
      expect(await sources(plain.id)).toEqual([])
    }
  })
})

describe('who may, and the switch', () => {
  test('a Viewer reads and changes nothing; another organisation and a signed-out person see nothing', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Rights')
    const now = await save(theme.id, { ...FULL, state: 'to_decide' })
    const body = { ...EMPTY_THEME_CASE, updatedAt: now.updatedAt }
    const choice = { decision: 'yes', reason: 'Mine', updatedAt: now.updatedAt }
    for (const [who, statuses] of [
      [P.viewer, [403, 403, 403, 403, 200]],
      [P.outsider, [404, 404, 404, 404, 404]],
      [null, [401, 401, 401, 401, 401]],
    ] as const) {
      const got = [
        await put(who, theme.id, body),
        await decide(who, theme.id, choice),
        await answerResult(who, theme.id, { result: 'yes' }),
        await call(who, 'DELETE', `${org()}/themes/${theme.id}/case`),
        await call(who, 'GET', `${org()}/spec-projects/${p.id}/theme-cases`),
      ]
      expect(got.map((r) => r.status)).toEqual([...statuses])
    }
    // their own organisation with this one's theme
    expect((await put(P.outsider, theme.id, body, B)).status).toBe(404)
    expect((await decide(P.outsider, theme.id, choice, B)).status).toBe(404)
    expect(await caseOf(theme.id)).toEqual(now)
  })

  test('switched off: a case can be read, and nothing writes one; a spec of a yes starts as before the cases', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Off', { description: 'Plain.' })
    const yes = await decided(theme.id, await save(theme.id, { ...FULL, state: 'to_decide' }), { decision: 'yes', reason: 'Yes' })
    await setCases(false)
    try {
      const seen = await themeOf(theme.id)
      expect([seen.casesOn, seen.case?.state, seen.caseState]).toEqual([false, 'yes', 'yes'])
      for (const res of [
        await put(P.editor, theme.id, { ...EMPTY_THEME_CASE, updatedAt: yes.updatedAt }),
        await decide(P.editor, theme.id, { decision: 'no', reason: 'No', updatedAt: yes.updatedAt }),
        await answerResult(P.editor, theme.id, { result: 'yes' }),
        await call(P.editor, 'DELETE', `${org()}/themes/${theme.id}/case`),
      ])
        expect(refusal(res).slice(0, 2)).toEqual([403, 'feature_disabled'])
      const spec = await call(P.editor, 'POST', `${org()}/themes/${theme.id}/specs`, {})
      ok(spec, 201)
      const [doc] = (await w.t.admin`select markdown from spec_documents where spec_id = ${spec.body.spec.id} and kind = 'requirements'`) as Array<{ markdown: string }>
      expect(doc!.markdown).not.toContain('business case')
    } finally {
      await setCases(true)
    }
    expect(await caseOf(theme.id)).toEqual(yes)
  })

  test('the organisation export holds the cases with their decisions; a deleted theme takes its case with it', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Exported')
    await decided(theme.id, await save(theme.id, { ...FULL, state: 'to_decide' }), { decision: 'no', reason: 'Not worth it' })
    const files = new Map<string, unknown>()
    await feedbackOrgPart({
      exportId: Bun.randomUUIDv7(),
      kind: 'org',
      orgId: A,
      userId: P.owner.userId,
      db: w.t.db,
      archive: { addJson: (path: string, v: unknown) => files.set(path, v), addRedactedJson: (path: string, v: unknown) => files.set(path, v), addText: (path: string, v: string) => files.set(path, v), addStream: () => undefined },
      count: () => undefined,
      note: () => undefined,
      log: log.logger,
      signal: new AbortController().signal,
      now: new Date(w.clock.now),
      deps: {},
    } as unknown as ExportPartContext)
    const cases = files.get(`specs/${p.key}/theme-cases.json`) as Array<Record<string, unknown>>
    expect(cases.length).toBe(1)
    expect(JSON.stringify(cases)).toContain('Not worth it')
    expect(JSON.stringify(cases)).toContain('Checkout spins')
    await w.t.admin`delete from feedback_themes where id = ${theme.id}`
    const [left] = (await w.t.admin`select (select count(*)::int from feedback_theme_cases where theme_id = ${theme.id}) + (select count(*)::int from feedback_theme_decisions where theme_id = ${theme.id}) as n`) as Array<{ n: number }>
    expect(left!.n).toBe(0)
  })
})
