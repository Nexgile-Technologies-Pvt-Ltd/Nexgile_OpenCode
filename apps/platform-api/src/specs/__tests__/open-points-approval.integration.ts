/**
 * REG-1.3 on PostgreSQL, through the routes: an open point keeps the spec it concerns from being approved while the
 * approval policy says so. On (every new spec), off, a spec from before the setting, a template from before it, a point
 * of another spec, a proposed or settled point, a point decided or added between reading and approving, each phase, steps
 * and Finish approval, and the kill switch. What a guest is told is guests.integration.ts. Run by `bun run test:platform`
 * with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { APPROVAL_LIMITS, ApprovalTemplate, DEFAULT_APPROVAL_POLICY, OpenPointDetail, SpecApprovals, type OpenPoint } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let A = ''
let projectId = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const TITLE = 'Which limit holds for the hidden refund?'

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'opa')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  await inA(async (tx) => {
    const actor = { userId: P.owner.userId, source: 'person' as const }
    projectId = (await createProject(tx, sctx, actor, { name: 'Approvals', key: 'OPA', description: 'REG-1.3', visibility: 'private' })).id
    for (const [who, role] of [[P.admin, 'admin'], [P.editor, 'editor'], [P.viewer, 'viewer']] as const) await putMember(tx, sctx, actor, projectId, who.userId, role)
  })
}, 120_000)

afterAll(async () => {
  // a refusal says how many points there are, never what they are about
  const kept = [(w?.lines ?? []).join('\n'), JSON.stringify(await w.t.admin`select details from audit_events`)].join('\n')
  expect(kept.includes(TITLE)).toBe(false)
  await w?.close()
}, 60_000)

const inA = <T,>(run: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, run, { userId: P.owner.userId }) as Promise<T>
const org = () => `/api/v1/orgs/${A}`
const answer = (res: { status: number; body: any }) => [res.status, res.body?.error?.code ?? null, res.body?.error?.details ?? null]
const OK = [200, null, null]
const blocked = (count: number) => [409, 'open_points', { count }]

let made = 0
interface Made {
  id: string
  docs: Record<string, string>
}
async function newSpec(name = `Refund ${++made}`): Promise<Made> {
  return inA<Made>(async (tx) => {
    const spec = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { name, type: 'feature', description: '' })
    return { id: spec.spec.id, docs: Object.fromEntries(spec.documents.map((d) => [d.kind, d.id])) } as never
  })
}
async function read(who: Person, spec: Made): Promise<SpecApprovals> {
  const res = await w.call(who, 'GET', `${org()}/specs/${spec.id}/approvals`)
  expect(res.status).toBe(200)
  return SpecApprovals.parse(res.body)
}
type Phase = 'requirements' | 'design' | 'tasks'
const approve = (who: Person, spec: Made, phase: Phase = 'requirements', body: Record<string, unknown> = {}) => w.call(who, 'POST', `${org()}/specs/${spec.id}/phases/${phase}/approve`, { revision: 1, ...body })
const policy = async (spec: Made, body: Record<string, unknown>) => {
  const res = await w.call(P.owner, 'PATCH', `${org()}/specs/${spec.id}/approval-policy`, body)
  expect(answer(res)).toEqual(OK)
}
const points = () => `${org()}/spec-projects/${projectId}/open-points`
async function point(links: Array<Record<string, unknown>>, title = TITLE): Promise<OpenPoint> {
  const said = (n: number) => ({ target: { kind: 'statement', statement: `The limit is ${++made} for ${n}` } })
  const res = await w.call(P.editor, 'POST', points(), { title, sides: [said(1), said(2)], links })
  expect(answer(res)).toEqual([201, null, null])
  return OpenPointDetail.parse(res.body).point
}
async function decide(p: OpenPoint, body: Record<string, unknown> = {}): Promise<OpenPoint> {
  const res = await w.call(P.editor, 'POST', `${points()}/${p.number}/decisions`, { outcome: 'decided', decision: 'The first', reason: 'It is newer', updatedAt: p.updatedAt, ...body })
  expect(answer(res)).toEqual(OK)
  return OpenPointDetail.parse(res.body).point
}
const listed = (a: SpecApprovals) => [a.openPoints?.count, a.openPoints?.items.map((p) => p.number)]

describe('a new spec: open points block its approval', () => {
  test('a point about the spec and one about a line of its requirements: refused with their number and nothing stored; both decided: approved', async () => {
    const spec = await newSpec()
    expect((await read(P.owner, spec)).policy).toEqual(DEFAULT_APPROVAL_POLICY)
    expect(listed(await read(P.owner, spec))).toEqual([0, []])
    const [whole, place] = [await point([{ specId: spec.id }]), await point([{ documentId: spec.docs.requirements }])]
    const seen = await read(P.viewer, spec)
    expect(listed(seen)).toEqual([2, [place.number, whole.number]])
    expect(seen.openPoints!.items[0]!.title).toBe(TITLE)
    expect(answer(await approve(P.owner, spec))).toEqual(blocked(2))
    expect((await read(P.owner, spec)).phases[0]).toMatchObject({ state: 'current', approvals: [], revision: 1 })
    await decide(whole)
    expect(answer(await approve(P.owner, spec))).toEqual(blocked(1))
    await decide(place)
    expect(listed(await read(P.owner, spec))).toEqual([0, []])
    const done = await approve(P.owner, spec)
    expect([answer(done), done.body.approved]).toEqual([OK, true])
  })

  test('decided between opening the dialog and approving: approved; added or opened again between them: refused', async () => {
    const spec = await newSpec()
    const first = await point([{ specId: spec.id }])
    expect(listed(await read(P.admin, spec))[0]).toBe(1)
    const settled = await decide(first)
    expect((await approve(P.admin, spec)).body.approved).toBe(true)

    expect(listed(await read(P.admin, spec))[0]).toBe(0)
    await decide(settled, { outcome: 'reopened', decision: undefined })
    // the next phase too: the point is about the spec
    expect(answer(await approve(P.admin, spec, 'design'))).toEqual(blocked(1))
    const again = OpenPointDetail.parse((await w.call(P.editor, 'GET', `${points()}/${first.number}`)).body).point
    await decide(again)
    const late = await point([{ specId: spec.id }])
    expect(answer(await approve(P.admin, spec, 'design'))).toEqual(blocked(1))
    await decide(late, { outcome: 'dismissed', decision: undefined })
    expect((await approve(P.admin, spec, 'design')).body.approved).toBe(true)
  })

  test('a point of another spec, one about nothing in particular and one that an agent proposed do not block', async () => {
    const [spec, other] = [await newSpec(), await newSpec()]
    await point([{ specId: other.id }])
    await point([{ documentId: other.docs.design }])
    await point([])
    const proposed = await point([{ specId: spec.id }])
    await w.t.admin`update open_points set state = 'proposed', source = 'agent' where id = ${proposed.id}`
    expect(listed(await read(P.owner, spec))).toEqual([0, []])
    expect((await approve(P.owner, spec)).body.approved).toBe(true)
    expect(answer(await approve(P.owner, other))).toEqual(blocked(2))
  })

  test('a deleted document takes its point along; more points than are named are counted', async () => {
    const spec = await newSpec()
    for (let i = 0; i < APPROVAL_LIMITS.openPointsListed + 2; i++) await point([{ specId: spec.id }], `Point ${i} of many`)
    const seen = await read(P.owner, spec)
    expect([seen.openPoints!.count, seen.openPoints!.items.length]).toEqual([APPROVAL_LIMITS.openPointsListed + 2, APPROVAL_LIMITS.openPointsListed])
    expect(answer(await approve(P.owner, spec))).toEqual(blocked(APPROVAL_LIMITS.openPointsListed + 2))
    const second = await newSpec()
    await point([{ documentId: second.docs.design }])
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${second.docs.design!}`
    expect((await approve(P.owner, second)).body.approved).toBe(true)
  })

  test('who may not approve gets their own refusal; another organisation sees nothing', async () => {
    const spec = await newSpec()
    await point([{ specId: spec.id }])
    expect((await approve(P.editor, spec)).status).toBe(403)
    expect((await approve(P.outsider, spec)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `${org()}/specs/${spec.id}/approvals`)).status).toBe(404)
  })
})

describe('the setting', () => {
  test('off: the points are still named and do not block; on again: they do; another change leaves it as it is', async () => {
    const spec = await newSpec()
    await point([{ specId: spec.id }])
    await policy(spec, { blockOnOpenPoints: false })
    await policy(spec, { blockOnOpenComments: true })
    const seen = await read(P.owner, spec)
    expect([seen.policy.blockOnOpenPoints, listed(seen)[0]]).toEqual([false, 1])
    expect((await approve(P.owner, spec)).body.approved).toBe(true)
    await policy(spec, { blockOnOpenPoints: true })
    expect(answer(await approve(P.owner, spec, 'design'))).toEqual(blocked(1))
    // an Editor does not change it, and the activity says which field changed
    expect((await w.call(P.editor, 'PATCH', `${org()}/specs/${spec.id}/approval-policy`, { blockOnOpenPoints: false })).status).toBe(403)
    const [last] = (await w.t.admin`select data from spec_activity where spec_id = ${spec.id} and verb = 'specs.approval_policy.changed' order by id desc limit 1`) as Array<{ data: { fields: string[] } }>
    expect(last!.data.fields).toEqual(['blockOnOpenPoints'])
  })

  test('a spec from before the setting keeps its behaviour until someone turns it on', async () => {
    const spec = await newSpec()
    await w.t.admin`update specs set approval_steps = null where id = ${spec.id}`
    await point([{ specId: spec.id }])
    const before = await read(P.owner, spec)
    expect(before.policy).not.toHaveProperty('blockOnOpenPoints')
    await policy(spec, { required: 1 })
    expect((await read(P.owner, spec)).policy).not.toHaveProperty('blockOnOpenPoints')
    expect((await approve(P.owner, spec)).body.approved).toBe(true)
    await policy(spec, { blockOnOpenPoints: true })
    expect(answer(await approve(P.owner, spec, 'design'))).toEqual(blocked(1))
  })

  test('a template from before the setting starts specs with it on, one that says off with it off', async () => {
    const create = await w.call(P.owner, 'POST', `${org()}/approval-templates`, { name: 'Two people', policy: { ...DEFAULT_APPROVAL_POLICY, required: 2 } })
    expect(answer(create)).toEqual([201, null, null])
    const template = ApprovalTemplate.parse(create.body)
    await w.t.admin`update approval_policy_templates set steps = null where id = ${template.id}`
    expect(answer(await w.call(P.owner, 'PUT', `${org()}/spec-projects/${projectId}/approval-default`, { templateId: template.id }))).toEqual(OK)
    expect((await read(P.owner, await newSpec())).policy).toMatchObject({ required: 2, blockOnOpenPoints: true })
    // its name alone changes: what it says of open points is what it did
    expect((await w.call(P.owner, 'PATCH', `${org()}/approval-templates/${template.id}`, { name: 'Two of us' })).body.policy.blockOnOpenPoints).toBe(true)
    const off = await w.call(P.owner, 'PATCH', `${org()}/approval-templates/${template.id}`, { policy: { ...DEFAULT_APPROVAL_POLICY, blockOnOpenPoints: false } })
    expect(off.body.policy.blockOnOpenPoints).toBe(false)
    const spec = await newSpec()
    expect((await read(P.owner, spec)).policy.blockOnOpenPoints).toBe(false)
    await point([{ specId: spec.id }])
    expect((await approve(P.owner, spec)).body.approved).toBe(true)
    expect(answer(await w.call(P.owner, 'PUT', `${org()}/spec-projects/${projectId}/approval-default`, { templateId: null }))).toEqual(OK)
  })

  test('steps, and Finish approval after a lowered number: refused as Approve is', async () => {
    const step = (id: string, order: number, who: Person) => ({ id, name: id, order, required: 1, approverRoles: [], approvers: [who.userId] })
    const stepped = await newSpec()
    await policy(stepped, { steps: [step('product', 1, P.admin), step('business', 2, P.owner)] })
    const p = await point([{ specId: stepped.id }])
    expect(answer(await approve(P.admin, stepped))).toEqual(blocked(1))
    await decide(p)
    expect(answer(await approve(P.admin, stepped))).toEqual(OK)
    const late = await point([{ specId: stepped.id }])
    expect(answer(await approve(P.owner, stepped))).toEqual(blocked(1))
    await decide(late)
    expect((await approve(P.owner, stepped)).body.approved).toBe(true)

    const two = await newSpec()
    await policy(two, { required: 2 })
    expect((await approve(P.owner, two)).body.approved).toBe(false)
    const between = await point([{ specId: two.id }])
    await policy(two, { required: 1 })
    const finish = () => w.call(P.owner, 'POST', `${org()}/specs/${two.id}/phases/requirements/finish`)
    expect(answer(await finish())).toEqual(blocked(1))
    await decide(between)
    expect((await finish()).body.approved).toBe(true)
  })

  test('a Quick spec names no points; with the kill switch off nothing is named and nothing blocks', async () => {
    const quick = (await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'Quick one', type: 'feature', flow: 'quick' })).body
    const quickId = (quick.spec ?? quick).id as string
    await point([{ specId: quickId }])
    const seen = await read(P.owner, { id: quickId, docs: {} })
    expect([seen.gated, seen.openPoints]).toEqual([false, undefined])

    const spec = await newSpec()
    await point([{ specId: spec.id }])
    const flag = async (enabled: boolean) => {
      await changeFlag(w.t.db, 'specs.open_points', () => ({ enabled }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `REG-1.3 test: ${enabled ? 'on' : 'off'}` })
      await w.deps.flags.refresh()
    }
    await flag(false)
    try {
      expect(await read(P.owner, spec)).not.toHaveProperty('openPoints')
      expect((await approve(P.owner, spec)).body.approved).toBe(true)
    } finally {
      await flag(true)
    }
    expect(answer(await approve(P.owner, spec, 'design'))).toEqual(blocked(1))
  })
})
