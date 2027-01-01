/**
 * SGN-1 step 7 on PostgreSQL through the API: an organisation's templates of approval policies (who may read and write
 * them, names, the limit, what is refused), the one a project's new specs start with, that a spec keeps its copy when
 * the template changes or goes, people who leave, the kill switch and another organisation. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ApprovalTemplate, ApprovalTemplateList, APPROVAL_TEMPLATE_LIMITS, DEFAULT_APPROVAL_POLICY, SpecApprovals, type ApprovalPolicy } from '@nexgile/platform-client'
import { oneAfterTheOther } from '../../../test/helpers/at-once.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { APPROVAL_STEPS_FLAG } from '../approval-policy.ts'
import { createApprovalTemplate, putApprovalDefault } from '../approval-templates.ts'
import { approvalsEnv, startApprovals } from '../approvals.ts'
import { archiveProject, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let stopApprovals: () => void
const P = {} as Record<'owner' | 'admin' | 'legal' | 'member' | 'viewer' | 'outsider', Person>
const person = () => ({ userId: P.owner.userId, source: 'person' as const })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'apt')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const [k, role] of [['admin', 'admin'], ['legal', 'editor'], ['member', 'editor']] as const) {
    P[k] = await w.signIn(`apt-${k}-${run}@a.test`)
    await addMember(w, A, P[k], role)
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  stopApprovals = startApprovals(approvalsEnv(w.deps))
}, 120_000)

afterAll(async () => {
  stopApprovals?.()
  // a template's name and its steps' names are in no log line, audit entry or activity
  const written = [
    w.lines.join('\n'),
    JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.%'`),
    JSON.stringify(await w.t.admin`select data from spec_activity`),
  ]
  for (const text of ['With Legal', 'Counsel']) expect({ text, written: written.some((t) => t.includes(text)) }).toEqual({ text, written: false })
  await w?.close()
}, 60_000)

let n = 0
const inA = <T>(fn: (tx: Parameters<Parameters<typeof w.t.db.withOrg>[1]>[0]) => Promise<T>) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
const newProject = () =>
  inA(async (tx) => {
    const project = await createProject(tx, sctx, person(), { name: `Project ${++n}`, key: `AT${n}`, description: '', visibility: 'private' })
    await putMember(tx, sctx, person(), project.id, P.legal.userId, 'editor')
    await putMember(tx, sctx, person(), project.id, P.viewer.userId, 'viewer')
    return project.id
  })
const newSpec = (projectId: string) => inA(async (tx) => (await createSpec(tx, sctx, person(), projectId, { name: `Spec ${++n}`, type: 'feature', flow: 'requirements-first' })).spec.id)
const withLegal = (more: Partial<ApprovalPolicy> = {}): ApprovalPolicy => ({
  ...DEFAULT_APPROVAL_POLICY,
  steps: [
    { id: 'counsel', name: 'Counsel', order: 1, approverRoles: [], approvers: [P.legal.userId], required: 1 },
    { id: 'business', name: 'Business', order: 2, approverRoles: ['owner', 'admin'], approvers: [], required: 1 },
  ],
  ...more,
})
const templates = (who: Person | null, orgId = A) => w.call(who, 'GET', `/api/v1/orgs/${orgId}/approval-templates`)
const create = (who: Person | null, body: unknown) => w.call(who, 'POST', `/api/v1/orgs/${A}/approval-templates`, body)
const change = (who: Person | null, id: string, body: unknown, orgId = A) => w.call(who, 'PATCH', `/api/v1/orgs/${orgId}/approval-templates/${id}`, body)
const remove = (who: Person | null, id: string, orgId = A) => w.call(who, 'DELETE', `/api/v1/orgs/${orgId}/approval-templates/${id}`)
const choose = (who: Person | null, projectId: string, templateId: string | null) => w.call(who, 'PUT', `/api/v1/orgs/${A}/spec-projects/${projectId}/approval-default`, { templateId })
const chosen = async (projectId: string, who = P.owner) => ((await w.call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${projectId}/approval-default`)).body as { templateId: string | null }).templateId
const policyOfSpec = async (specId: string) => SpecApprovals.parse((await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/specs/${specId}/approvals`)).body).policy
async function made(name = `Template ${++n}`, policy = withLegal()): Promise<string> {
  const res = await create(P.owner, { name, policy })
  expect(res.status).toBe(201)
  return ApprovalTemplate.parse(res.body).id
}

describe('an organisation’s templates', () => {
  test('owners and admins make, change and delete them; every member reads them; nobody else does', async () => {
    const res = await create(P.admin, { name: '  With Legal ', policy: withLegal() })
    expect(res.status).toBe(201)
    const template = ApprovalTemplate.parse(res.body)
    expect(template).toMatchObject({ name: 'With Legal', projects: 0, updatedBy: P.admin.userId })
    expect(template.policy.steps?.map((s) => s.name)).toEqual(['Counsel', 'Business'])
    // the totals a reader without steps goes by
    expect(template.policy).toMatchObject({ approverRoles: ['owner', 'admin'], approvers: [P.legal.userId], required: 2 })
    for (const who of [P.member, P.viewer]) {
      expect(ApprovalTemplateList.parse((await templates(who)).body).items.map((t) => t.name)).toEqual(['With Legal'])
      expect((await create(who, { name: 'Mine', policy: DEFAULT_APPROVAL_POLICY })).status).toBe(403)
      expect((await change(who, template.id, { name: 'Mine' })).status).toBe(403)
      expect((await remove(who, template.id)).status).toBe(403)
    }
    expect((await templates(null)).status).toBe(401)
    expect((await templates(P.outsider)).status).toBe(404)
    // another organisation's owner, through their own organisation
    expect((await change(P.outsider, template.id, { name: 'Theirs' }, c.orgB.id)).status).toBe(404)
    expect((await remove(P.outsider, template.id, c.orgB.id)).status).toBe(404)
    expect(((await templates(P.outsider, c.orgB.id)).body as { items: unknown[] }).items).toEqual([])

    const renamed = ApprovalTemplate.parse((await change(P.owner, template.id, { name: 'Legal ✅ 法務' })).body)
    expect(renamed).toMatchObject({ name: 'Legal ✅ 法務', updatedBy: P.owner.userId })
    expect(renamed.policy).toEqual(template.policy)
    expect((await change(P.owner, template.id, { policy: { ...DEFAULT_APPROVAL_POLICY, required: 2 } })).body).toMatchObject({ policy: { ...DEFAULT_APPROVAL_POLICY, required: 2 } })
    expect((await remove(P.admin, template.id)).status).toBe(204)
    expect((await remove(P.admin, template.id)).status).toBe(404)
    expect((await change(P.admin, template.id, { name: 'Gone' })).status).toBe(404)
    const actions = (await w.t.admin`select action from audit_events where org_id = ${A} and action like 'specs.approval_template.%'`) as Array<{ action: string }>
    expect([...actions].map((a) => a.action.split('.').at(-1)!).sort()).toEqual(['created', 'deleted', 'updated', 'updated'])
  })

  test('a name is one line of 1 to 60 characters and used once, letter case aside', async () => {
    const id = await made('Security first')
    const other = await made('Business first')
    for (const name of ['', '   ', 'x'.repeat(61), 'two\nlines']) expect((await create(P.owner, { name, policy: DEFAULT_APPROVAL_POLICY })).status).toBe(400)
    const twice = await create(P.owner, { name: 'SECURITY first', policy: DEFAULT_APPROVAL_POLICY })
    expect(twice).toMatchObject({ status: 409, body: { error: { details: { reason: 'name_taken' } } } })
    expect((await change(P.owner, other, { name: 'security FIRST' })).status).toBe(409)
    // its own name in other letters is no other template
    expect((await change(P.owner, id, { name: 'Security First' })).status).toBe(200)
    expect((await change(P.owner, id, {})).status).toBe(400)
    // two at once: one of them
    const both = await Promise.all([1, 2].map(() => create(P.owner, { name: 'At the same time', policy: DEFAULT_APPROVAL_POLICY })))
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
  })

  test('a step name that reads differently than it is (SEC-013) is refused when it is given, and stays where it was given before', async () => {
    const turned = 'Counsel \u202Eton'
    const named = (name: string) => withLegal({ steps: [{ id: 'counsel', name, order: 1, approverRoles: [], approvers: [P.legal.userId], required: 1 }] })
    const problem = { status: 400, body: { error: { details: [{ path: 'steps.0.name', message: 'must not contain bidirectional control characters' }] } } }
    expect(await create(P.owner, { name: 'Turned', policy: named(turned) })).toMatchObject(problem)
    const inPhase = { ...DEFAULT_APPROVAL_POLICY, phases: { design: { approverRoles: [], approvers: [], required: 1, steps: named(turned).steps } } }
    expect(await create(P.owner, { name: 'Turned', policy: inPhase })).toMatchObject({ status: 400, body: { error: { details: [{ path: 'phases.design.steps.0.name' }] } } })
    const id = await made('Named before', named('Counsel'))
    expect(await change(P.owner, id, { policy: named(turned) })).toMatchObject(problem)
    await w.t.admin`update approval_policy_templates set steps = jsonb_set(steps, '{steps,0,name}', to_jsonb(${turned}::text)) where id = ${id}`
    // the policy is sent whole: another change does not fail because of the old name
    expect(await change(P.owner, id, { policy: { ...named(turned), blockOnOpenComments: true } })).toMatchObject({ status: 200, body: { policy: { steps: [{ name: turned }] } } })
  })

  test('a policy nobody could fulfil, and people of another organisation, are refused; steps for roles are not', async () => {
    const alone = withLegal({ steps: [{ id: 'counsel', name: 'Counsel', order: 1, approverRoles: [], approvers: [P.legal.userId], required: 2 }] })
    const short = await create(P.owner, { name: 'Too few', policy: alone })
    expect(short).toMatchObject({ status: 422, body: { error: { code: 'not_enough_approvers', details: { approvers: 1, required: 2, step: 'Counsel', stepId: 'counsel' } } } })
    // the same person, alone in two steps
    const twice = withLegal({ steps: ['a', 'b'].map((id, i) => ({ id, name: `Step ${id}`, order: i + 1, approverRoles: [], approvers: [P.legal.userId], required: 1 })) })
    expect((await create(P.owner, { name: 'Twice', policy: twice })).status).toBe(422)
    expect((await create(P.owner, { name: 'Twice', policy: { ...twice, allowSamePerson: true } })).status).toBe(201)
    const phase = await create(P.owner, { name: 'One phase', policy: { ...DEFAULT_APPROVAL_POLICY, phases: { design: { approverRoles: [], approvers: [P.legal.userId], required: 2 } } } })
    expect(phase.status).toBe(422)
    expect((await create(P.owner, { name: 'Strangers', policy: { ...DEFAULT_APPROVAL_POLICY, approvers: [P.outsider.userId] } })).body).toMatchObject({ error: { code: 'not_org_member', details: { userIds: [P.outsider.userId] } } })
    // more Editors than the organisation has now: people join later, and a spec says when it is short
    expect((await create(P.owner, { name: 'Many', policy: { ...DEFAULT_APPROVAL_POLICY, approverRoles: ['editor'], required: 5 } })).status).toBe(201)
    // an agent or a token never decides who approves
    for (const source of ['agent', 'api', 'mcp', 'automation'] as const) {
      await expect(inA((tx) => createApprovalTemplate(tx, sctx, { userId: P.owner.userId, source }, { name: 'By a machine', policy: DEFAULT_APPROVAL_POLICY }))).rejects.toMatchObject({ code: 'forbidden' })
      await expect(inA(async (tx) => putApprovalDefault(tx, sctx, { userId: P.owner.userId, source }, Bun.randomUUIDv7(), null))).rejects.toMatchObject({ code: 'forbidden' })
    }
  })
})

describe('a project’s new specs', () => {
  test('start with the template the project chose, and keep their copy when it changes or goes', async () => {
    const projectId = await newProject()
    const before = await newSpec(projectId)
    const id = await made('For new specs')
    expect(await chosen(projectId)).toBeNull()
    expect((await choose(P.owner, projectId, id)).body).toEqual({ templateId: id })
    expect(await chosen(projectId, P.viewer)).toBe(id)
    expect((ApprovalTemplateList.parse((await templates(P.owner)).body).items.find((t) => t.id === id))!.projects).toBe(1)

    const first = await newSpec(projectId)
    expect(await policyOfSpec(before)).toEqual(DEFAULT_APPROVAL_POLICY)
    expect((await policyOfSpec(first)).steps?.map((s) => s.name)).toEqual(['Counsel', 'Business'])
    const copied = await policyOfSpec(first)

    expect((await change(P.owner, id, { policy: withLegal({ steps: undefined, required: 1, approverRoles: ['owner'], approvers: [] }) })).status).toBe(200)
    const second = await newSpec(projectId)
    expect(await policyOfSpec(first)).toEqual(copied)
    expect(await policyOfSpec(second)).toEqual({ ...DEFAULT_APPROVAL_POLICY, approverRoles: ['owner'] })

    expect((await remove(P.owner, id)).status).toBe(204)
    expect(await chosen(projectId)).toBeNull()
    expect(await policyOfSpec(first)).toEqual(copied)
    expect(await policyOfSpec(await newSpec(projectId))).toEqual(DEFAULT_APPROVAL_POLICY)
    const [entry] = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.approval_template.deleted' order by seq desc limit 1`) as Array<{ details: unknown }>
    expect(entry!.details).toEqual({ template_id: id, projects: 1 })
  })

  test('RPL-2’s rehearsal belongs to the data one spec moves: a template never asks for it', async () => {
    const template = await made('With a rehearsal', { ...DEFAULT_APPROVAL_POLICY, required: 2, requireRehearsal: true })
    expect(ApprovalTemplateList.parse((await templates(P.owner)).body).items.find((t) => t.id === template)!.policy).toMatchObject({ required: 2, requireRehearsal: false })
    const projectId = await newProject()
    expect((await choose(P.owner, projectId, template)).status).toBe(200)
    expect(await policyOfSpec(await newSpec(projectId))).toMatchObject({ required: 2, requireRehearsal: false })
  })

  test('the choice is made by who manages the project; a template that is gone or another organisation’s is refused', async () => {
    const projectId = await newProject()
    const id = await made()
    for (const who of [P.legal, P.viewer]) expect((await choose(who, projectId, id)).status).toBe(403)
    expect((await choose(P.member, projectId, id)).status).toBe(404)
    expect((await choose(null, projectId, id)).status).toBe(401)
    expect((await choose(P.owner, projectId, Bun.randomUUIDv7())).status).toBe(400)
    const theirs = ((await w.call(P.outsider, 'POST', `/api/v1/orgs/${c.orgB.id}/approval-templates`, { name: 'Theirs', policy: DEFAULT_APPROVAL_POLICY })).body as { id: string }).id
    expect((await choose(P.owner, projectId, theirs)).status).toBe(400)
    expect(await chosen(projectId)).toBeNull()

    // chosen twice, and back to Standard: an entry for each change only
    for (const templateId of [id, id, null, null]) expect((await choose(P.owner, projectId, templateId)).status).toBe(200)
    const entries = (await w.t.admin`select data from spec_activity where project_id = ${projectId} and verb = 'specs.approval_default.changed' order by at, id`) as Array<{ data: { template_id: string | null } }>
    expect([...entries].map((e) => e.data.template_id)).toEqual([id, null])

    await inA((tx) => archiveProject(tx, sctx, person(), projectId))
    expect((await choose(P.owner, projectId, id)).status).toBe(404)
  })

  test('choosing and deleting a template at once leaves no project with a template that is gone', async () => {
    const projectId = await newProject()
    for (let i = 0; i < 20; i++) {
      const id = await made()
      const [put, del] = await Promise.all([choose(P.owner, projectId, id), remove(P.owner, id)])
      expect(del.status).toBe(204)
      expect([200, 400]).toContain(put.status)
      const [row] = (await w.t.admin`select settings ->> 'approvalTemplateId' as id from spec_projects where id = ${projectId}`) as Array<{ id: string | null }>
      expect(row!.id).toBeNull()
    }
  })

  test('a template is deleted while it is chosen for a project that has it already: the choice waits for the template and has nothing that the deletion asks for next', async () => {
    const [projectId, id, other] = [await newProject(), await made(), await made()]
    expect((await choose(P.owner, projectId, id)).status).toBe(200)
    for (const [wanted, status] of [[id, 400], [other, 200]] as const) {
      const chose = await oneAfterTheOther(
        w,
        (tx) => tx`select 1 from approval_policy_templates where id = ${wanted} for update`,
        () => choose(P.owner, projectId, wanted),
        async (tx) => {
          await tx`select 1 from spec_projects where id = ${projectId} for no key update`
          if (wanted !== id) return
          await tx`update spec_projects set settings = settings - 'approvalTemplateId' where id = ${projectId}`
          await tx`delete from approval_policy_templates where id = ${id}`
        },
      )
      expect(chose.status).toBe(status)
    }
    expect(await chosen(projectId)).toBe(other)
  })

  test('a person who leaves the organisation is named in no template of it', async () => {
    const leaver = await w.signIn(`apt-leaver-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, leaver, 'editor')
    const steps = withLegal().steps!.map((s, i) => (i === 0 ? { ...s, approvers: [leaver.userId, P.legal.userId] } : s))
    const id = await made(undefined, withLegal({ steps, phases: { design: { approverRoles: ['owner'], approvers: [leaver.userId], required: 1 } } }))
    const untouched = await made()
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/members/${leaver.userId}`)).status).toBeLessThan(300)
    const items = ApprovalTemplateList.parse((await templates(P.owner)).body).items
    expect(JSON.stringify(items)).not.toContain(leaver.userId)
    const left = items.find((t) => t.id === id)!
    expect(left.policy.steps?.[0]).toMatchObject({ approvers: [P.legal.userId] })
    expect(left.policy.phases?.design).toMatchObject({ approvers: [], approverRoles: ['owner'] })
    expect(items.find((t) => t.id === untouched)!.policy.steps?.[0]?.approvers).toEqual([P.legal.userId])
  })

  test('kill switch: no template with steps is saved while it is off, and what is chosen keeps its steps', async () => {
    const projectId = await newProject()
    const id = await made('Before the switch')
    await choose(P.owner, projectId, id)
    const real = w.deps.flags.isEnabled.bind(w.deps.flags)
    w.deps.flags.isEnabled = ((key: string, ctx: never) => (key === APPROVAL_STEPS_FLAG ? false : real(key as never, ctx))) as typeof w.deps.flags.isEnabled
    try {
      for (const res of [await create(P.owner, { name: 'While off', policy: withLegal() }), await change(P.owner, id, { policy: withLegal() })]) {
        expect(res).toMatchObject({ status: 403, body: { error: { code: 'feature_disabled' } } })
      }
      expect((await create(P.owner, { name: 'No steps', policy: DEFAULT_APPROVAL_POLICY })).status).toBe(201)
      expect((await change(P.owner, id, { name: 'Renamed while off' })).status).toBe(200)
      // a project whose specs need Legal does not lose Legal without a word
      expect((await policyOfSpec(await newSpec(projectId))).steps).toHaveLength(2)
    } finally {
      w.deps.flags.isEnabled = real
    }
  })
})

test('an organisation has at most 50 templates', async () => {
  const have = ((await templates(P.owner)).body as { items: unknown[] }).items.length
  await inA(async (tx) => {
    for (let i = have; i < APPROVAL_TEMPLATE_LIMITS.perOrg; i++) await createApprovalTemplate(tx, sctx, person(), { name: `Filler ${i}`, policy: DEFAULT_APPROVAL_POLICY })
  })
  const over = await create(P.owner, { name: 'One more', policy: DEFAULT_APPROVAL_POLICY })
  expect(over).toMatchObject({ status: 422, body: { error: { code: 'limit_reached', details: { limit: 'approval_templates', max: 50 } } } })
})
