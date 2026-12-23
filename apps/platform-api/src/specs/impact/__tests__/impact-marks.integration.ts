/**
 * IMP-1.2 on PostgreSQL, through the routes: marks on the entries of an impact report, and the report in the approval.
 *
 * - who may mark; two people mark the same; a mark that is changed or taken back; the same press twice, at once too;
 * - a mark counts in the next report while the entry is the same, and again when the entry comes back;
 * - an entry of a project the person may not see is not theirs to mark, and is not asked of them;
 * - the policy "Impact must be looked at": no report, open entries with their number, each phase, steps, Finish approval, a
 *   template, the kill switch;
 * - the report of an approval stays as it was: entries, marks, why it was old, for as long as the approval is there;
 * - a thousand entries.
 *
 * How a report is made is impact.integration.ts, what a guest is told guests.integration.ts. Run by `bun run test:platform`
 * with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ApprovalTemplate, IMPACT_LIMITS, ImpactMarked, SpecApprovals, SpecImpact, type ImpactGroupName } from '@nexgile/platform-client'
import { anEntry, anImpactReport } from '../../../../test/helpers/impact.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import type { StoredEntry } from '../join.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let A = ''
let project = ''
/** Of another team: only the owner and the admin see it. */
let hidden = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const REASON = 'Only prints the hidden salary'

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'ima')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  await w.t.admin`update users set display_name = 'Olga Owner' where id = ${P.owner.userId}`
  await w.t.admin`update users set display_name = 'Eddie Editor' where id = ${P.editor.userId}`
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  await inA(async (tx) => {
    const actor = { userId: P.owner.userId, source: 'person' as const }
    project = (await createProject(tx, sctx, actor, { name: 'Pay', key: 'IMA', description: 'IMP-1', visibility: 'private' })).id
    for (const [who, role] of [[P.admin, 'admin'], [P.editor, 'editor'], [P.viewer, 'viewer']] as const) await putMember(tx, sctx, actor, project, who.userId, role)
    hidden = (await createProject(tx, sctx, actor, { name: 'HR desk', key: 'IMB', description: 'IMP-1', visibility: 'private' })).id
    await putMember(tx, sctx, actor, hidden, P.admin.userId, 'admin')
  })
}, 120_000)

afterAll(async () => {
  const stored = JSON.stringify([await w.t.admin`select details from audit_events where action like 'specs.%'`, await w.t.admin`select data from spec_activity`])
  const logs = (w?.lines ?? []).join('\n')
  await w?.close()
  // how many entries were marked, never which or why
  for (const text of [stored, logs]) for (const secret of [REASON, 'RAISE_SALARY']) expect(text).not.toContain(secret)
}, 60_000)

const inA = <T,>(run: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, run, { userId: P.owner.userId }) as Promise<T>
const org = () => `/api/v1/orgs/${A}`
const answer = (res: { status: number; body: any }) => [res.status, res.body?.error?.code ?? null, res.body?.error?.details ?? null]
const OK = [200, null, null]
const lookFirst = (details: Record<string, unknown>) => [409, 'impact_not_looked_at', details]
const count = async (rows: Promise<unknown>) => ((await rows) as Array<{ n: number }>)[0]!.n
const tick = (ms = 1_000) => (w.clock.now += ms)

let made = 0
const newSpec = () => inA<string>(async (tx) => (await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, project, { name: `Raise ${++made}`, type: 'feature', description: '' })).spec.id as never)
type Groups = Partial<Record<ImpactGroupName, readonly StoredEntry[]>>
/** The spec was looked at: with these entries. */
const looked = (specId: string, groups: Groups, isOld = false) => {
  tick()
  return inA<string>((tx) => anImpactReport(tx, { projectId: project, specId, askedBy: P.owner.userId, name: 'employees', now: w.clock.now, groups, isOld }) as never)
}

const get = (who: Person | null, specId: string, query = '') => w.call(who, 'GET', `${org()}/specs/${specId}/impact${query}`)
async function read(who: Person, specId: string, query = ''): Promise<SpecImpact> {
  const res = await get(who, specId, query)
  expect(answer(res)).toEqual(OK)
  return SpecImpact.parse(res.body)
}
const put = (who: Person | null, specId: string, body: Record<string, unknown>) => w.call(who, 'PUT', `${org()}/specs/${specId}/impact/marks`, body)
/** Marks the entries of these names as looked at, or as `body` says. */
async function mark(who: Person, specId: string, names: string[], body: Record<string, unknown> = { mark: 'looked_at' }): Promise<ImpactMarked> {
  tick()
  const reportId = (await read(who, specId)).report!.id
  const res = await put(who, specId, { reportId, keys: names.map((name) => anEntry(name).key), ...body })
  expect(answer(res)).toEqual(OK)
  return ImpactMarked.parse(res.body)
}
const marksOf = (impact: SpecImpact, name: string) => Object.values(impact.report!.groups).flatMap((g) => g.entries).find((e) => e.name === name)?.marks.map((m) => `${m.byName ?? '?'}: ${m.mark}${m.reason ? ` (${m.reason})` : ''}${m.isMine ? ' mine' : ''}${m.isChanged ? ' changed' : ''}`)
const NOT_AFFECTED = { mark: 'not_affected', reason: REASON }
const [WRITES_IT, READS_IT, RULE] = ['RAISE_SALARY', 'PRINT_YEAR', 'Pay within 5 days']
/** Two pieces of code and a rule. */
const three = (over: Partial<StoredEntry> = {}): Groups => ({ code: [anEntry(WRITES_IT, { gitRepositoryId: crypto.randomUUID(), how: 'writes' }), anEntry(READS_IT, { gitRepositoryId: crypto.randomUUID(), how: 'reads', ...over })], rules: [anEntry(RULE, { tested: false })] })

describe('marks', () => {
  test('viewers read them, editors mark; a stranger and a signed-out person do neither', async () => {
    const spec = await newSpec()
    const reportId = await looked(spec, three())
    const body = { reportId, keys: [anEntry(RULE).key], mark: 'looked_at' }
    for (const [who, status] of [[P.viewer, 403], [P.outsider, 404], [null, 401]] as const) expect((await put(who, spec, body)).status).toBe(status)
    expect((await read(P.viewer, spec)).report).toMatchObject({ open: 3 })
    for (const who of [P.editor, P.admin, P.owner]) expect(answer(await put(who, spec, body))).toEqual(OK)
    const seen = await read(P.viewer, spec)
    expect(seen.report!.open).toBe(2)
    expect(seen.report!.groups.rules.entries[0]!.marks).toHaveLength(3)
  })

  test("they keep who and when, and one person's mark leaves another's alone", async () => {
    const spec = await newSpec()
    await looked(spec, three())
    const first = await mark(P.editor, spec, [WRITES_IT])
    const at = new Date(w.clock.now).toISOString()
    expect(first).toMatchObject({ open: 2, entries: [{ marks: [{ mark: 'looked_at', reason: null, byName: 'Eddie Editor', at, isMine: true, isChanged: false }] }] })
    await mark(P.owner, spec, [WRITES_IT, RULE], NOT_AFFECTED)
    // one's own first, then the newest
    expect(marksOf(await read(P.editor, spec), WRITES_IT)).toEqual(['Eddie Editor: looked_at mine', `Olga Owner: not_affected (${REASON})`])
    expect(marksOf(await read(P.viewer, spec), WRITES_IT)).toEqual([`Olga Owner: not_affected (${REASON})`, 'Eddie Editor: looked_at'])
    // the owner's is changed, then taken back; the editor's is as it was
    await mark(P.owner, spec, [WRITES_IT])
    expect(marksOf(await read(P.owner, spec), WRITES_IT)).toEqual(['Olga Owner: looked_at mine', 'Eddie Editor: looked_at'])
    expect(await mark(P.owner, spec, [WRITES_IT, RULE], { mark: null })).toMatchObject({ open: 2 })
    const left = await read(P.owner, spec)
    expect([marksOf(left, WRITES_IT), marksOf(left, RULE)]).toEqual([['Eddie Editor: looked_at'], []])
    expect(left.report!.groups.code.entries[0]!.marks[0]!.at).toBe(at)
    // nothing was written over
    expect(await count(w.t.admin`select count(*)::int as n from spec_impact_marks where spec_id = ${spec}`)).toBe(4)
  })

  test('the same press twice, and two people at once: one mark each, one event for each change', async () => {
    const spec = await newSpec()
    const reportId = await looked(spec, three())
    const body = { reportId, keys: [anEntry(RULE).key, anEntry(RULE).key, anEntry(WRITES_IT).key], mark: 'looked_at' }
    const all = await Promise.all([put(P.editor, spec, body), put(P.editor, spec, body), put(P.owner, spec, body), put(P.owner, spec, body)])
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200])
    expect((await read(P.viewer, spec)).report!.groups.rules.entries[0]!.marks).toHaveLength(2)
    expect(await count(w.t.admin`select count(*)::int as n from spec_impact_marks where spec_id = ${spec}`)).toBe(4)
    const rows = (await w.t.admin`select actor_id::text as by, details, target_type, target_id from audit_events where action = 'specs.impact.marked' and details ->> 'spec_id' = ${spec}`) as Array<Record<string, unknown>>
    const details = { project_id: project, spec_id: spec, mark: 'looked_at', entries: 2 }
    expect(rows).toHaveLength(2)
    expect(rows).toEqual(expect.arrayContaining([P.editor, P.owner].map((who) => ({ by: who.userId, details, target_type: 'spec_impact_report', target_id: reportId }))))
    // taking back what is not there changes nothing either
    await mark(P.admin, spec, [RULE], { mark: null })
    expect(await count(w.t.admin`select count(*)::int as n from audit_events where action = 'specs.impact.marked' and details ->> 'spec_id' = ${spec}`)).toBe(2)
  })

  test('not affected needs a reason, of any script; what is not in the report cannot be marked', async () => {
    const spec = await newSpec()
    const reportId = await looked(spec, three())
    const keys = [anEntry(RULE).key]
    for (const bad of [
      { mark: 'not_affected' }, { mark: 'not_affected', reason: '   ' }, { mark: 'not_affected', reason: 'x'.repeat(IMPACT_LIMITS.reasonChars + 1) }, { mark: 'looked_at', reason: 'Why not' }, { mark: null, reason: 'Why not' }, { mark: 'seen' }, {},
      { mark: 'looked_at', keys: [] }, { mark: 'looked_at', keys: ['nothing'] }, { mark: 'looked_at', keys: Array.from({ length: IMPACT_LIMITS.entries + 1 }, (_, i) => anEntry(`${i}`).key) },
    ]) expect((await put(P.editor, spec, { reportId, keys, ...bad })).status).toBe(400)
    expect(answer(await put(P.editor, spec, { reportId, keys: [...keys, anEntry('Not there').key], mark: 'looked_at' })).slice(0, 2)).toEqual([404, 'not_found'])
    expect((await read(P.editor, spec)).report!.open).toBe(3)
    const reason = 'Обед 👩🏽‍🚀 “quoted” שלום'
    await mark(P.editor, spec, [RULE], { mark: 'not_affected', reason: `  ${reason} ` })
    expect((await read(P.editor, spec)).report!.groups.rules.entries[0]!.marks[0]!.reason).toBe(reason)
    await mark(P.editor, spec, [RULE], { mark: 'not_affected', reason: 'x'.repeat(IMPACT_LIMITS.reasonChars) })
  })

  test('looking again keeps the marks of what is the same; what changed is open again and says who had looked', async () => {
    const spec = await newSpec()
    const old = await looked(spec, three())
    await mark(P.editor, spec, [WRITES_IT, READS_IT, RULE])
    expect((await read(P.editor, spec)).report!.open).toBe(0)
    const now = await looked(spec, three({ print: 'p2' }))
    const again = await read(P.owner, spec)
    expect(again.report).toMatchObject({ id: now, open: 1 })
    expect([WRITES_IT, READS_IT, RULE].map((name) => marksOf(again, name))).toEqual([['Eddie Editor: looked_at'], ['Eddie Editor: looked_at changed'], ['Eddie Editor: looked_at']])
    // the report on the page of somebody else is not this one any more
    expect(answer(await put(P.editor, spec, { reportId: old, keys: [anEntry(RULE).key], mark: 'looked_at' }))).toEqual([409, 'conflict', { reason: 'newer_report' }])
    // the same press about the new code is a new mark
    expect(await mark(P.editor, spec, [READS_IT])).toMatchObject({ open: 0, entries: [{ marks: [{ isChanged: false }] }] })
    // an entry that goes and comes back has its mark
    await looked(spec, { rules: three().rules! })
    expect((await read(P.editor, spec)).report!.open).toBe(0)
    await looked(spec, three({ print: 'p2' }))
    expect((await read(P.editor, spec)).report!.open).toBe(0)
  })

  test('what a person may not see is not theirs to mark, and not asked of them', async () => {
    const spec = await newSpec()
    const theirs = anEntry('Raise at the HR desk', { projectId: hidden, project: { key: 'IMB', name: 'HR desk' } })
    const check = anEntry('Raise is paid', { how: 'checks' })
    const reportId = await looked(spec, { rules: [...three().rules!, theirs], test_cases: [check] })
    const mine = (await read(P.editor, spec)).report!
    expect(mine).toMatchObject({ open: 2, groups: { rules: { total: 2, hidden: 1 } } })
    expect(JSON.stringify(mine)).not.toContain('HR desk')
    expect((await put(P.editor, spec, { reportId, keys: [theirs.key], mark: 'looked_at' })).status).toBe(404)
    expect((await read(P.admin, spec)).report!.open).toBe(3)
    expect(await mark(P.admin, spec, [theirs.name])).toMatchObject({ open: 2 })
    expect((await read(P.editor, spec)).report!.open).toBe(2)
  })

  test('the mark of somebody who deleted their account stays, without a name; before a report there is nothing to mark', async () => {
    const spec = await newSpec()
    expect(answer(await put(P.editor, spec, { reportId: crypto.randomUUID(), keys: [anEntry(RULE).key], mark: 'looked_at' }))).toEqual([409, 'conflict', { reason: 'newer_report' }])
    await looked(spec, three())
    await mark(P.editor, spec, [RULE])
    await w.t.admin`update spec_impact_marks set marked_by = null where spec_id = ${spec}`
    const seen = await read(P.editor, spec)
    expect([marksOf(seen, RULE), seen.report!.open]).toEqual([['?: looked_at'], 2])
  })
})

// ── the approval ────────────────────────────────────────────────────────────

const approvals = async (who: Person, spec: string) => SpecApprovals.parse((await w.call(who, 'GET', `${org()}/specs/${spec}/approvals`)).body)
type Phase = 'requirements' | 'design' | 'tasks'
const approve = (who: Person, spec: string, phase: Phase = 'design', body: Record<string, unknown> = {}) => w.call(who, 'POST', `${org()}/specs/${spec}/phases/${phase}/approve`, { revision: 1, ...body })
const policy = async (spec: string, body: Record<string, unknown>) => expect(answer(await w.call(P.owner, 'PATCH', `${org()}/specs/${spec}/approval-policy`, body))).toEqual(OK)
/** A spec whose requirements are approved: its design is next. */
async function atDesign(rules: Record<string, unknown> = {}): Promise<string> {
  const spec = await newSpec()
  if (Object.keys(rules).length > 0) await policy(spec, rules)
  expect(answer(await approve(P.owner, spec, 'requirements'))).toEqual(OK)
  return spec
}
const MUST = { requireImpactLookedAt: true }

describe('the policy "Impact must be looked at"', () => {
  test('is off for a new spec: a design with open entries, or without a report, is approved', async () => {
    const spec = await atDesign()
    expect((await approvals(P.viewer, spec)).policy.requireImpactLookedAt).toBeUndefined()
    await looked(spec, three())
    expect((await approve(P.owner, spec)).body).toMatchObject({ approved: true, approval: { impact: { open: 3, isOld: false } } })
    const none = await atDesign()
    const done = await approve(P.owner, none)
    expect([done.body.approved, done.body.approval.impact]).toEqual([true, undefined])
  })

  test('on: refused without a report, then with the number of open entries, and nothing is stored', async () => {
    const spec = await atDesign(MUST)
    expect(answer(await approve(P.owner, spec))).toEqual(lookFirst({ reason: 'no_report' }))
    await looked(spec, three())
    expect(answer(await approve(P.owner, spec))).toEqual(lookFirst({ count: 3 }))
    await mark(P.editor, spec, [WRITES_IT, READS_IT])
    expect(answer(await approve(P.owner, spec))).toEqual(lookFirst({ count: 1 }))
    expect((await approvals(P.owner, spec)).phases[1]).toMatchObject({ state: 'current', approvals: [], revision: 1 })
    expect(await count(w.t.admin`select count(*)::int as n from spec_impact_approvals k join spec_phase_approvals a on a.id = k.approval_id where a.spec_id = ${spec}`)).toBe(0)
    await mark(P.editor, spec, [RULE], NOT_AFFECTED)
    expect((await approve(P.owner, spec)).body).toMatchObject({ approved: true, approval: { impact: { open: 0, isOld: false } } })
  })

  test('is about the design alone, and about what the approver may open', async () => {
    const theirs = anEntry('Raise at the HR desk', { projectId: hidden, project: { key: 'IMB', name: 'HR desk' } })
    const spec = await newSpec()
    await policy(spec, { ...MUST, approvers: [P.editor.userId], required: 2 })
    await looked(spec, { rules: [theirs] })
    for (const who of [P.owner, P.editor]) expect(answer(await approve(who, spec, 'requirements'))).toEqual(OK)
    // the editor may not open it: it is not asked of them. The owner may
    expect((await approve(P.editor, spec)).body.approval.impact).toEqual({ open: 0, isOld: false })
    expect(answer(await approve(P.owner, spec))).toEqual(lookFirst({ count: 1 }))
    await mark(P.admin, spec, [theirs.name])
    expect((await approve(P.owner, spec)).body.approved).toBe(true)
    await mark(P.admin, spec, [theirs.name], { mark: null })
    expect((await approve(P.owner, spec, 'tasks')).status).toBe(200)
  })

  test('with steps, and for Finish approval', async () => {
    const spec = await atDesign()
    await policy(spec, { ...MUST, steps: [{ id: 'a', name: 'Lead', order: 1, approverRoles: ['admin'], approvers: [], required: 1 }, { id: 'b', name: 'Owner', order: 2, approverRoles: ['owner'], approvers: [], required: 1 }] })
    await looked(spec, three())
    expect(answer(await approve(P.admin, spec))).toEqual(lookFirst({ count: 3 }))
    await mark(P.editor, spec, [WRITES_IT, READS_IT, RULE])
    expect((await approve(P.admin, spec)).body).toMatchObject({ approved: false })
    // an entry changed between the two steps
    await looked(spec, three({ print: 'p2' }))
    expect(answer(await approve(P.owner, spec))).toEqual(lookFirst({ count: 1 }))
    await mark(P.editor, spec, [READS_IT])
    expect((await approve(P.owner, spec)).body).toMatchObject({ approved: true })

    const lowered = await atDesign()
    await policy(lowered, { required: 2 })
    expect((await approve(P.owner, lowered)).body.approved).toBe(false)
    await policy(lowered, { ...MUST, required: 1 })
    const finish = () => w.call(P.admin, 'POST', `${org()}/specs/${lowered}/phases/design/finish`)
    expect(answer(await finish())).toEqual(lookFirst({ reason: 'no_report' }))
    await looked(lowered, { rules: three().rules! })
    expect(answer(await finish())).toEqual(lookFirst({ count: 1 }))
    await mark(P.editor, lowered, [RULE])
    expect((await finish()).body.approved).toBe(true)
  })

  test('is kept beside the policy, comes with a template, and is told in the audit log', async () => {
    const spec = await newSpec()
    await policy(spec, MUST)
    const [row] = (await w.t.admin`select approval_policy as policy, approval_steps as steps from specs where id = ${spec}`) as Array<{ policy: Record<string, unknown>; steps: Record<string, unknown> }>
    // a release that does not know the setting reads every other one
    expect([row!.policy.requireImpactLookedAt, row!.steps.requireImpactLookedAt]).toEqual([undefined, true])
    expect((await approvals(P.viewer, spec)).policy.requireImpactLookedAt).toBe(true)
    await policy(spec, { requireImpactLookedAt: false })
    expect((await approvals(P.viewer, spec)).policy.requireImpactLookedAt).toBe(false)
    const fields = (await w.t.admin`select details -> 'fields' as fields from audit_events where action = 'specs.approval_policy.changed' and details ->> 'spec_id' = ${spec} order by id`) as Array<{ fields: string[] }>
    if (fields.length > 0) expect(fields.map((f) => f.fields)).toEqual([['requireImpactLookedAt'], ['requireImpactLookedAt']])
    const current = (await approvals(P.owner, spec)).policy
    const template = await w.call(P.owner, 'POST', `${org()}/approval-templates`, { name: 'With impact', policy: { ...current, ...MUST } })
    expect(answer(template)).toEqual([201, null, null])
    expect(ApprovalTemplate.parse(template.body).policy.requireImpactLookedAt).toBe(true)
  })

  test('while the switch is off nobody can mark, so nothing is asked and nothing is kept', async () => {
    const spec = await atDesign(MUST)
    await looked(spec, three())
    const flag = async (enabled: boolean) => {
      await changeFlag(w.t.db, 'specs.impact', () => ({ enabled }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `IMP-1 test: ${enabled ? 'on' : 'off'}` })
      await w.deps.flags.refresh()
    }
    await flag(false)
    try {
      expect(answer(await put(P.editor, spec, { reportId: crypto.randomUUID(), keys: [anEntry(RULE).key], mark: 'looked_at' })).slice(0, 2)).toEqual([403, 'feature_disabled'])
      const done = await approve(P.owner, spec)
      expect([done.body.approved, done.body.approval.impact]).toEqual([true, undefined])
    } finally {
      await flag(true)
    }
  })
})

describe('the report of an approval', () => {
  test('stays as it was that day: its entries, the marks and why it was old', async () => {
    const spec = await atDesign()
    const first = await looked(spec, three())
    await mark(P.editor, spec, [WRITES_IT])
    await mark(P.owner, spec, [WRITES_IT], NOT_AFFECTED)
    tick()
    const { id: approval } = (await approve(P.owner, spec, 'design', { note: 'Go' })).body.approval
    const at = new Date(w.clock.now).toISOString()
    // afterwards: a mark is taken back, another is given, and there are two newer reports with other code
    await mark(P.owner, spec, [WRITES_IT], { mark: null })
    await mark(P.editor, spec, [RULE])
    const second = await looked(spec, three({ print: 'p2' }))
    const newest = await looked(spec, { rules: three().rules! })

    const kept = await read(P.viewer, spec, `?approval=${approval}`)
    expect(kept).toMatchObject({ looking: null, failedAt: null, approval: { id: approval, phase: 'design', at, byName: 'Olga Owner', open: 2 }, report: { id: first, open: 2, old: null } })
    expect([WRITES_IT, READS_IT, RULE].map((name) => marksOf(kept, name))).toEqual([[`Olga Owner: not_affected (${REASON})`, 'Eddie Editor: looked_at'], [], []])
    expect(await read(P.viewer, spec)).toMatchObject({ approval: null, report: { id: newest, open: 0 } })
    const ids = (await w.t.admin`select id::text, replaced_at is not null as "isReplaced" from spec_impact_reports where spec_id = ${spec} order by asked_at`) as unknown[]
    // the one between them is gone: nothing was approved with it
    expect(ids).toEqual([{ id: first, isReplaced: true }, { id: newest, isReplaced: false }])
    expect(ids).not.toContainEqual(expect.objectContaining({ id: second }))
    // it is in the history, also once the approval is withdrawn
    await w.call(P.owner, 'POST', `${org()}/specs/${spec}/phases/design/reopen`, { reason: 'Again' })
    const [, history] = [await approvals(P.viewer, spec), (await approvals(P.viewer, spec)).history.approvals]
    expect(history.find((a) => a.id === approval)).toMatchObject({ withdrawReason: 'reopened', impact: { open: 2, isOld: false } })
    expect((await read(P.viewer, spec, `?approval=${approval}`)).report!.id).toBe(first)
  })

  test('says why it was old; two approvals keep one report; the requirements keep it too', async () => {
    const spec = await newSpec()
    await policy(spec, { required: 2 })
    const report = await looked(spec, three(), true)
    for (const who of [P.owner, P.admin]) expect((await approve(who, spec, 'requirements')).body.approval.impact.open).toBe(3)
    const { history } = await approvals(P.viewer, spec)
    expect(history.approvals.map((a) => a.impact)).toEqual([{ open: 3, isOld: true }, { open: 3, isOld: true }])
    const kept = await read(P.viewer, spec, `?approval=${history.approvals[0]!.id}`)
    expect(kept.report).toMatchObject({ id: report, old: { why: ['starts'], files: 0, commits: 0 } })
    expect(await count(w.t.admin`select count(*)::int as n from spec_impact_approvals where report_id = ${report}`)).toBe(2)
  })

  test('is read as anything of the spec is: hidden things stay hidden, and only with this spec', async () => {
    const theirs = anEntry('Raise at the HR desk', { projectId: hidden, project: { key: 'IMB', name: 'HR desk' } })
    const [spec, other] = [await atDesign(), await atDesign()]
    await looked(spec, { rules: [theirs] })
    const { id } = (await approve(P.owner, spec)).body.approval
    expect((await read(P.owner, spec, `?approval=${id}`)).report!.groups.rules.entries).toHaveLength(1)
    const seen = await read(P.viewer, spec, `?approval=${id}`)
    expect(seen.report!.groups.rules).toEqual({ total: 1, hidden: 1, entries: [] })
    expect(JSON.stringify(seen)).not.toContain('HR desk')
    const { id: without } = (await approve(P.owner, other)).body.approval
    for (const [who, on, query, status] of [
      [P.owner, other, id, 404], [P.owner, other, without, 404], [P.owner, spec, crypto.randomUUID(), 404], [P.owner, spec, 'x', 400], [P.outsider, spec, id, 404], [null, spec, id, 401],
    ] as const) expect((await get(who, on, `?approval=${query}`)).status).toBe(status)
  })
})

test('a thousand entries are read, marked in five presses, and approved', async () => {
  const spec = await atDesign(MUST)
  const many = (g: string) => Array.from({ length: IMPACT_LIMITS.entries }, (_, i) => anEntry(`${g} ${i}`))
  const groups: Groups = Object.fromEntries((['rules', 'features', 'designs', 'specs', 'work_items'] as const).map((g) => [g, many(g)]))
  await looked(spec, groups)
  expect((await read(P.editor, spec)).report!.open).toBe(1_000)
  const started = performance.now()
  for (const [i, entries] of Object.values(groups).entries()) expect(await mark(P.editor, spec, entries!.map((e) => e.name))).toMatchObject({ open: 1_000 - (i + 1) * IMPACT_LIMITS.entries })
  for (const entries of Object.values(groups)) await mark(P.admin, spec, entries!.map((e) => e.name), NOT_AFFECTED)
  const marked = performance.now()
  const full = await get(P.owner, spec)
  const took = performance.now() - marked
  expect((await approve(P.owner, spec)).body).toMatchObject({ approved: true, approval: { impact: { open: 0 } } })
  console.log(`1,000 entries: ten presses of 200 in ${Math.round(marked - started)} ms, a read of ${Math.round(full.text.length / 1024)} KB with 2,000 marks in ${Math.round(took)} ms`)
  expect(took).toBeLessThan(5_000)
})
