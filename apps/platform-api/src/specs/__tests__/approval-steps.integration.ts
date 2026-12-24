/**
 * SGN-1 on PostgreSQL through a real Bun server and SPC-02's co-editing service: approval steps in order and side by
 * side, the refusal of a step whose turn it is not (browser, API and MCP callers), one person counted in one step, a
 * rule for a single phase, a changed text, sending a phase back, a changed policy with the approvals it drops, people
 * who leave, two approvals at once in the last step (100 runs), who is told, the reminder job, the kill switch and
 * another organisation. Policies without steps are in approvals.integration.ts, unchanged. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ApprovalPolicyResult, SpecApprovals, SpecPhaseApprovalResult, SpecPhaseSendBackResult, type SpecPhase } from '@nexgile/platform-client'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket } from '@nexgile/spec-editor'
import { createWorkflowState, parseWorkflowState, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import * as Y from 'yjs'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../server.ts'
import { remindApprovals } from '../approval-reminders.ts'
import { APPROVAL_STEPS_FLAG } from '../approval-policy.ts'
import { approvalsEnv, approvePhaseOf, startApprovals, updatePolicyOf, type ApprovalsEnv } from '../approvals.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let servers: RunningServers
let service: CollabService
let stopApprovals: () => void
let env: ApprovalsEnv
let A = ''
let projectId = ''
let sctx: SpecsContext
const ORIGIN = new URL(BASE).origin
/** Lena is Legal, Sam and Sue are Security, Bea is Business; Max belongs to no step; all of them editors of the project. */
const P = {} as Record<'owner' | 'lena' | 'sam' | 'sue' | 'bea' | 'max' | 'viewer' | 'outsider', Person>
const TEAM = ['lena', 'sam', 'sue', 'bea', 'max'] as const

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'aps')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const k of TEAM) {
    P[k] = await w.signIn(`aps-${k}-${run}@a.test`)
    await addMember(w, A, P[k], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Approval steps', key: 'APS', description: 'SGN-1', visibility: 'private' })
      projectId = project.id
      for (const k of TEAM) await putMember(tx, sctx, actor, project.id, P[k].userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
    },
    { userId: P.owner.userId },
  )
  app = w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  service = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, allowedOrigins: [ORIGIN], groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => w.clock.now,
    webSockets,
    flags: w.deps.flags,
  })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  env = approvalsEnv(app.deps)
  stopApprovals = startApprovals(env)
}, 120_000)

afterAll(async () => {
  for (const p of providers) p.destroy()
  stopApprovals?.()
  await service?.close()
  servers?.forceClose()
  // no reason and no step name is ever written to a log line, nor to the audit log or the activity
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  const audit = JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.%'`)
  const activity = JSON.stringify(await w.t.admin`select data from spec_activity`)
  for (const t of [...secretTexts, 'Legal', 'Security']) {
    expect({ t, inLogs: logs.includes(t) }).toEqual({ t, inLogs: false })
    expect({ t, inAudit: audit.includes(t) }).toEqual({ t, inAudit: false })
    expect({ t, inActivity: activity.includes(t) }).toEqual({ t, inActivity: false })
  }
  await w?.close()
}, 60_000)

const secretTexts: string[] = []
const kept = (text: string) => (secretTexts.push(text), text)
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

interface Spec {
  id: string
  docs: Record<string, string>
}
let specs = 0
async function newSpec(steps?: ReturnType<typeof inOrder>, more: Record<string, unknown> = {}): Promise<Spec> {
  const spec = await w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { name: `Step spec ${++specs}`, type: 'feature', flow: 'requirements-first', description: 'SGN-1', markdown: { requirements: '# Requirements Document\n\n## Introduction\n\nThe first text.\n' } })
      return { id: made.spec.id, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
    },
    { userId: P.owner.userId },
  )
  if (steps) expect((await policy(P.owner, spec, { steps, ...more })).status).toBe(200)
  return spec
}

const people = (...who: Person[]) => ({ approverRoles: [] as string[], approvers: who.map((p) => p.userId) })
const legal = (order = 1) => ({ id: 'legal', name: 'Legal', order, required: 1, ...people(P.lena) })
const security = (order = 2, required = 2) => ({ id: 'security', name: 'Security', order, required, ...people(P.sam, P.sue) })
const business = (order = 3) => ({ id: 'business', name: 'Business', order, required: 1, ...people(P.bea) })
const inOrder = () => [legal(), security(), business()]

const path = (spec: Spec, rest: string, orgId = A) => `/api/v1/orgs/${orgId}/specs/${spec.id}${rest}`
const scalar = async <T = number>(q: Promise<unknown>) => ((await q) as Array<{ n: T }>)[0]?.n as T
const revisionOf = (spec: Spec, phase: SpecPhase = 'requirements') => scalar<number>(w.t.admin`select revision::int as n from spec_documents where id = ${spec.docs[phase]!}`)
const lockOf = (spec: Spec, phase: SpecPhase = 'requirements') => scalar<string>(w.t.admin`select lock as n from spec_documents where id = ${spec.docs[phase]!}`)
const workflowOf = (spec: Spec) => scalar<SpecWorkflowState>(w.t.admin`select workflow as n from specs where id = ${spec.id}`)

async function approve(who: Person | null, spec: Spec, opts: { phase?: SpecPhase; stepId?: string; revision?: number } = {}) {
  const phase = opts.phase ?? 'requirements'
  const res = await w.call(who, 'POST', path(spec, `/phases/${phase}/approve`), { revision: opts.revision ?? (await revisionOf(spec, phase)), ...(opts.stepId ? { stepId: opts.stepId } : {}) })
  if (res.status === 200) SpecPhaseApprovalResult.parse(res.body)
  return res
}
const policy = (who: Person | null, spec: Spec, body: Record<string, unknown>) => w.call(who, 'PATCH', path(spec, '/approval-policy'), body)
async function sendBack(who: Person | null, spec: Spec, reason: string, phase: SpecPhase = 'requirements') {
  const res = await w.call(who, 'POST', path(spec, `/phases/${phase}/send-back`), { reason: kept(reason) })
  if (res.status === 200) SpecPhaseSendBackResult.parse(res.body)
  return res
}
const requestReview = (who: Person, spec: Spec, userIds: string[]) => w.call(who, 'POST', path(spec, '/phases/requirements/review-requests'), { userIds })
async function view(who: Person, spec: Spec): Promise<SpecApprovals> {
  const res = await w.call(who, 'GET', path(spec, '/approvals'))
  expect(res.status).toBe(200)
  return SpecApprovals.parse(res.body)
}
const phaseOf = async (who: Person, spec: Spec, phase: SpecPhase = 'requirements') => (await view(who, spec)).phases.find((p) => p.phase === phase)!
/** `Legal done 1/1`, … */
const stepsOf = async (spec: Spec, phase: SpecPhase = 'requirements') => (await phaseOf(P.owner, spec, phase)).steps!.map((s) => `${s.name} ${s.state} ${s.count}/${s.required}`)
const rowsOf = async (spec: Spec) =>
  (await w.t.admin`select user_id::text as "userId", step_id as step, withdraw_reason as reason from spec_phase_approvals where spec_id = ${spec.id} order by created_at, id`) as Array<{ userId: string | null; step: string; reason: string | null }>
const told = async (who: Person, type: string, spec: Spec) => [
  ...((await w.t.admin`select payload from notifications where user_id = ${who.userId} and type = ${type} and payload ->> 'documentId' in (select id::text from spec_documents where spec_id = ${spec.id}) order by created_at`) as Array<{ payload: Record<string, unknown> }>),
]
const activityOf = async (spec: Spec, verb: string) => ((await w.t.admin`select data from spec_activity where spec_id = ${spec.id} and verb = ${verb} order by id`) as Array<{ data: Record<string, unknown> }>).map((r) => r.data)

const providers: CollabProvider[] = []
/** Types into the requirements as a person with the page open does, and waits until the text is stored. */
async function changeText(spec: Spec, who: Person = P.owner, text = 'x'): Promise<void> {
  const documentId = spec.docs.requirements!
  const before = await scalar<string>(w.t.admin`select markdown_sha256 as n from spec_documents where id = ${documentId}`)
  const p = createCollabProvider({
    documentId,
    doc: new Y.Doc(),
    kind: 'requirements',
    getTicket: async () => (await w.call(who, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/collab-ticket`)).body as CollabTicket,
    createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', `ws://127.0.0.1:${servers.public.port}`), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(p)
  await until(() => p.status() === 'synced', 'synced')
  yjsAdapter.edit(p.doc(), 'requirements', (tr) => tr.insertText(text, Math.max(1, tr.doc.content.size - 2)), 'typing')
  await until(async () => (await scalar<string>(w.t.admin`select markdown_sha256 as n from spec_documents where id = ${documentId}`)) !== before, 'the changed text is stored')
  p.destroy()
}

describe('steps in order', () => {
  test('three steps: each opens when the one before it is done, a later one is refused with a sentence, the last approves the phase', async () => {
    const spec = await newSpec(inOrder())
    expect(await stepsOf(spec)).toEqual(['Legal open 0/1', 'Security waiting 0/2', 'Business waiting 0/1'])
    // Business before Legal and Security
    const early = await approve(P.bea, spec)
    expect(early.status).toBe(409)
    expect(early.body.error).toMatchObject({ code: 'step_not_open', message: 'Legal has to approve requirements.md first.', details: { waitingFor: ['Legal'], step: 'Business' } })
    expect(await rowsOf(spec)).toEqual([])
    const legalDone = await approve(P.lena, spec)
    expect(legalDone.body).toMatchObject({ approved: false, count: 1, required: 4, approval: { step: { id: 'legal', name: 'Legal' }, withdrawnAt: null } })
    expect((await approve(P.bea, spec)).body.error).toMatchObject({ code: 'step_not_open', message: 'Security has to approve requirements.md first.', details: { waitingFor: ['Security'] } })
    expect((await approve(P.sam, spec)).body).toMatchObject({ approved: false, count: 2, required: 4 })
    // half of a step is not the step
    expect((await approve(P.bea, spec)).body.error.code).toBe('step_not_open')
    expect(await stepsOf(spec)).toEqual(['Legal done 1/1', 'Security open 1/2', 'Business waiting 0/1'])
    expect(await lockOf(spec)).toBe('none')
    expect((await approve(P.sue, spec)).body).toMatchObject({ approved: false, count: 3 })
    const last = await approve(P.bea, spec)
    expect(last.body).toMatchObject({ approved: true, count: 4, required: 4 })
    expect(await lockOf(spec)).toBe('approved')
    // the workflow is the one every reader of workflow.json knows
    const stored = await workflowOf(spec)
    expect(parseWorkflowState(stored)).toEqual(stored)
    expect(Object.keys(stored.approvals)).toEqual(['requirements'])
    // the next phase has the same steps, none of them given
    expect(await stepsOf(spec)).toEqual(['Legal done 1/1', 'Security done 2/2', 'Business done 1/1'])
    expect(await stepsOf(spec, 'design')).toEqual(['Legal open 0/1', 'Security waiting 0/2', 'Business waiting 0/1'])
    // ids and counts, never a name
    expect((await activityOf(spec, 'specs.phase.approval_added')).map((d) => [d.stepId, d.count, d.required])).toEqual([['legal', 1, 4], ['security', 2, 4], ['security', 3, 4], ['business', 4, 4]])
  })

  test('the answer names the open steps, whether the person belongs to them and may act now', async () => {
    const spec = await newSpec(inOrder())
    const of = async (who: Person) => {
      const p = await phaseOf(who, spec)
      return { may: p.mayApprove, back: p.maySendBack, mine: p.steps!.filter((s) => s.mine).map((s) => s.id), now: p.steps!.filter((s) => s.mayApprove).map((s) => s.id) }
    }
    expect(await of(P.lena)).toEqual({ may: true, back: true, mine: ['legal'], now: ['legal'] })
    expect(await of(P.bea)).toEqual({ may: false, back: false, mine: ['business'], now: [] })
    expect(await of(P.max)).toEqual({ may: false, back: false, mine: [], now: [] })
    expect(await of(P.viewer)).toEqual({ may: false, back: false, mine: [], now: [] })
    await approve(P.lena, spec)
    expect(await of(P.lena)).toEqual({ may: false, back: false, mine: ['legal'], now: [] })
    expect(await of(P.sam)).toEqual({ may: true, back: true, mine: ['security'], now: ['security'] })
    const page = await view(P.owner, spec)
    expect(page.phases[0]).toMatchObject({ progress: { count: 1, required: 4 }, steps: [{ people: 1 }, { people: 2 }, { people: 1 }] })
    // who can be asked for review now: Security
    expect(page.approvers.map((a) => a.userId).sort()).toEqual([P.sam.userId, P.sue.userId].sort())
    // the totals an older reader takes
    expect(page.policy).toMatchObject({ required: 4, approverRoles: [], approvers: expect.arrayContaining([P.lena.userId, P.bea.userId]) })
  })

  test('steps with the same number are open side by side, in any order; the next waits for both', async () => {
    const spec = await newSpec([legal(1), security(1, 1), business(2)])
    expect(await stepsOf(spec)).toEqual(['Legal open 0/1', 'Security open 0/1', 'Business waiting 0/1'])
    expect((await approve(P.bea, spec)).body.error).toMatchObject({ message: 'Legal and Security have to approve requirements.md first.', details: { waitingFor: ['Legal', 'Security'] } })
    expect((await approve(P.sue, spec)).status).toBe(200)
    // Security is full while Legal is not: Sam is told so, not that a step before is missing
    expect((await approve(P.sam, spec)).body.error).toMatchObject({ code: 'step_not_open', message: 'Security has its approvals: requirements.md waits for Legal.', details: { waitingFor: ['Legal'], step: 'Security' } })
    expect((await approve(P.lena, spec)).body).toMatchObject({ approved: false })
    expect((await approve(P.bea, spec)).body).toMatchObject({ approved: true })
  })

  test('the same refusal for a token and an MCP client; an agent and an automation never approve, in no step', async () => {
    const spec = await newSpec(inOrder())
    const revision = await revisionOf(spec)
    const as = (who: Person, source: 'api' | 'mcp' | 'agent' | 'automation') => approvePhaseOf(env, { userId: who.userId, source, scopes: ['specs.document.read', 'specs:approve'] }, A, spec.id, 'requirements', { revision })
    for (const source of ['api', 'mcp'] as const) await expect(as(P.bea, source)).rejects.toMatchObject({ code: 'step_not_open', message: 'Legal has to approve requirements.md first.' })
    for (const source of ['agent', 'automation'] as const) await expect(as(P.lena, source)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(approvePhaseOf(env, { userId: P.lena.userId, source: 'api', scopes: ['specs.document.read'] }, A, spec.id, 'requirements', { revision })).rejects.toMatchObject({ code: 'forbidden' })
    expect(await rowsOf(spec)).toEqual([])
    expect(await as(P.lena, 'mcp')).toMatchObject({ approved: false, approval: { source: 'mcp', step: { id: 'legal' } } })
  })

  test('people outside the steps, a viewer, another organisation and nobody are refused; so is a step that is not theirs', async () => {
    const spec = await newSpec(inOrder())
    for (const who of [P.owner, P.max, P.viewer]) expect((await approve(who, spec)).status).toBe(403)
    expect((await approve(null, spec)).status).toBe(401)
    expect((await w.call(P.outsider, 'POST', path(spec, '/phases/requirements/approve'), { revision: 1 })).status).toBe(404)
    expect((await approve(P.lena, spec, { stepId: 'security' })).body.error).toMatchObject({ code: 'forbidden', message: 'You do not belong to this step of the approval.' })
    expect((await approve(P.lena, spec, { stepId: 'nowhere' })).status).toBe(403)
    expect((await approve(P.lena, spec, { stepId: 'Not an id' })).status).toBe(400)
    // a phase without steps has none to name
    const plain = await newSpec()
    expect((await approve(P.owner, plain, { stepId: 'legal' })).body.error).toMatchObject({ code: 'validation_failed' })
    expect((await approve(P.owner, plain)).status).toBe(200)
  })
})

describe('one person, one step', () => {
  test("two people of Legal cannot fill Legal's and Security's step", async () => {
    // both belong to both steps
    const both = people(P.lena, P.max)
    const spec = await newSpec([{ ...legal(), ...both, required: 1 }, { ...security(2, 1), ...both }])
    expect((await approve(P.lena, spec)).status).toBe(200)
    expect((await approve(P.lena, spec)).body.error.code).toBe('already_approved')
    expect((await phaseOf(P.lena, spec)).mayApprove).toBe(false)
    // Max may: another person
    expect((await approve(P.max, spec)).body).toMatchObject({ approved: true })

    // two approvals of Legal use both up: a policy that needs them again in Security cannot be saved
    const refused = await policy(P.owner, await newSpec(), { steps: [{ ...legal(), ...both, required: 2 }, { ...security(2, 1), ...both }] })
    expect(refused.status).toBe(422)
    expect(refused.body.error).toMatchObject({ code: 'not_enough_approvers', details: { step: 'Security', approvers: 2, required: 1, shared: true } })
    expect(refused.body.error.message).toContain('one person counts in one step only')
    // and where Security has more people, the two of Legal still do not count there
    const third = await newSpec([{ ...legal(), ...both, required: 2 }, { ...security(2, 1), ...people(P.lena, P.max, P.sam) }])
    await approve(P.lena, third)
    await approve(P.max, third)
    expect(await stepsOf(third)).toEqual(['Legal done 2/2', 'Security open 0/1'])
    for (const who of [P.lena, P.max]) expect((await approve(who, third)).body.error.code).toBe('already_approved')
    expect((await approve(P.sam, third)).body).toMatchObject({ approved: true })
  })

  test('unless the policy allows it: then one person approves in each step, one after the other', async () => {
    const spec = await newSpec([legal(), { ...security(2, 1), ...people(P.lena) }], { allowSamePerson: true })
    expect((await approve(P.lena, spec)).body).toMatchObject({ approved: false, count: 1 })
    expect((await phaseOf(P.lena, spec)).mayApprove).toBe(true)
    expect((await approve(P.lena, spec)).body).toMatchObject({ approved: true, count: 2, approval: { step: { id: 'security' } } })
  })

  test('someone of two open steps is counted where the rest can still be filled, or in the step they name', async () => {
    const steps = [{ ...legal(1), ...people(P.lena, P.max) }, { ...security(1, 1), ...people(P.lena) }]
    const spec = await newSpec(steps)
    expect((await approve(P.lena, spec)).body.approval.step).toEqual({ id: 'security', name: 'Security' })
    expect((await approve(P.max, spec)).body).toMatchObject({ approved: true })
    const chosen = await newSpec(steps)
    expect((await approve(P.lena, chosen, { stepId: 'legal' })).body.approval.step.id).toBe('legal')
  })
})

describe('a rule for one phase', () => {
  test('design goes by its own steps, the other phases by the policy', async () => {
    const spec = await newSpec()
    const saved = await policy(P.owner, spec, { phases: { design: { approverRoles: [], approvers: [], required: 1, steps: [security(1, 1), business(2)] } } })
    expect(saved.status).toBe(200)
    expect(ApprovalPolicyResult.parse(saved.body)).toMatchObject({ approverRoles: ['owner', 'admin'], required: 1, phases: { design: { required: 2 } } })
    // requirements: one list as ever, with no word of steps in the answer
    expect('steps' in (await phaseOf(P.owner, spec))).toBe(false)
    expect((await approve(P.sam, spec)).status).toBe(403)
    expect((await approve(P.owner, spec)).body).toMatchObject({ approved: true, count: 1, required: 1 })
    expect('step' in (await phaseOf(P.owner, spec)).approvals[0]!).toBe(false)
    // design: Security, then Business; the owner has no say
    expect((await approve(P.owner, spec, { phase: 'design' })).status).toBe(403)
    expect((await approve(P.bea, spec, { phase: 'design' })).body.error).toMatchObject({ code: 'step_not_open', message: 'Security has to approve design.md first.' })
    expect((await approve(P.sam, spec, { phase: 'design' })).body).toMatchObject({ approved: false })
    expect((await approve(P.bea, spec, { phase: 'design' })).body).toMatchObject({ approved: true })
    expect((await approve(P.owner, spec, { phase: 'tasks' })).body).toMatchObject({ approved: true })
  })
})

describe('the text changed while steps are open', () => {
  test('earlier approvals count no more until given again; each approver is told once; the open step goes back to the first', async () => {
    const spec = await newSpec(inOrder())
    await approve(P.lena, spec)
    await approve(P.sam, spec)
    await changeText(spec)
    expect(await stepsOf(spec)).toEqual(['Legal open 0/1', 'Security waiting 0/2', 'Business waiting 0/1'])
    const p = await phaseOf(P.owner, spec)
    expect(p.approvals.map((a) => [a.userId, a.outdated])).toEqual([[P.lena.userId, true], [P.sam.userId, true]])
    // the version each approved is there to compare with
    const [approvedText] = (await w.t.admin`select markdown from spec_document_versions where id = ${p.approvals[0]!.versionId}`) as Array<{ markdown: string }>
    expect(approvedText!.markdown).toContain('The first text.')
    await until(async () => (await told(P.lena, 'specs.phase.approval_outdated', spec)).length === 1, 'Lena is told')
    await changeText(spec, P.max, 'y')
    await until(async () => (await told(P.sam, 'specs.phase.approval_outdated', spec)).length === 1, 'Sam is told')
    // told once, however often the text changes
    expect(await told(P.lena, 'specs.phase.approval_outdated', spec)).toMatchObject([{ payload: { stepName: 'Legal', documentKind: 'requirements', actorName: null } }])
    // Sam's step waits for Legal again
    expect((await approve(P.sam, spec)).body.error).toMatchObject({ code: 'step_not_open', details: { waitingFor: ['Legal'] } })
    expect((await approve(P.lena, spec)).body).toMatchObject({ approved: false, count: 1 })
    expect((await approve(P.sam, spec)).body).toMatchObject({ approved: false, count: 2 })
    expect((await approve(P.sue, spec)).status).toBe(200)
    expect((await approve(P.bea, spec)).body).toMatchObject({ approved: true, count: 4 })
    expect((await rowsOf(spec)).map((r) => [r.step, r.reason])).toEqual([['legal', 'text_changed'], ['security', 'text_changed'], ['legal', null], ['security', null], ['security', null], ['business', null]])
  })

  test('the setting keep: earlier approvals go on counting; an approval of a revision not looked at is refused in every setting', async () => {
    const spec = await newSpec(inOrder(), { earlierApprovals: 'keep' })
    await approve(P.lena, spec)
    const seen = await revisionOf(spec)
    await changeText(spec)
    expect(await stepsOf(spec)).toEqual(['Legal done 1/1', 'Security open 0/2', 'Business waiting 0/1'])
    expect((await approve(P.sam, spec, { revision: seen })).body.error).toMatchObject({ code: 'stale_revision' })
    expect((await approve(P.sam, spec)).status).toBe(200)
    expect(await told(P.lena, 'specs.phase.approval_outdated', spec)).toEqual([])
    // they count, and everybody reads that they were given for an earlier text
    expect((await phaseOf(P.sue, spec)).approvals.map((a) => [a.userId, a.earlierText ?? false, a.outdated ?? false])).toEqual([[P.lena.userId, true, false], [P.sam.userId, false, false]])
  })

  test('without steps an approval of an earlier text counts as before, and says that it was given for one', async () => {
    const spec = await newSpec()
    expect((await policy(P.owner, spec, { ...people(P.lena, P.sam, P.max), required: 3 })).status).toBe(200)
    await approve(P.lena, spec)
    expect((await phaseOf(P.sam, spec)).approvals.map((a) => a.earlierText ?? false)).toEqual([false])
    await changeText(spec)
    expect((await approve(P.sam, spec)).body).toMatchObject({ count: 2, required: 3, approved: false })
    expect((await phaseOf(P.max, spec)).approvals.map((a) => [a.userId, a.earlierText ?? false])).toEqual([[P.lena.userId, true], [P.sam.userId, false]])
    // an approved phase holds the text that was approved
    expect((await approve(P.max, spec)).body).toMatchObject({ approved: true })
    expect((await phaseOf(P.max, spec)).approvals.some((a) => a.earlierText)).toBe(false)
  })
})

describe('send back', () => {
  test('the reason is a comment, the phase stays open, the approvals stand until the text changes; the people it concerns are told', async () => {
    const spec = await newSpec(inOrder())
    expect((await requestReview(P.max, spec, [P.lena.userId])).status).toBe(201)
    await approve(P.lena, spec)
    const res = await sendBack(P.sam, spec, 'The retention period is missing in the second paragraph')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ withdrawn: 0, sendBack: { phase: 'requirements', stepName: 'Security', sentBy: P.sam.userId } })
    const [thread] = (await w.t.admin`select t.status, t.anchor, c.body from spec_comment_threads t join spec_comments c on c.thread_id = t.id where t.id = ${res.body.sendBack.threadId}`) as Array<{ status: string; anchor: { type: string }; body: string }>
    expect(thread).toMatchObject({ status: 'open', body: 'The retention period is missing in the second paragraph' })
    expect(await stepsOf(spec)).toEqual(['Legal done 1/1', 'Security open 0/2', 'Business waiting 0/1'])
    expect(await lockOf(spec)).toBe('none')
    expect((await view(P.viewer, spec)).history.sendBacks).toMatchObject([{ stepName: 'Security', sentBy: P.sam.userId, threadId: res.body.sendBack.threadId }])
    // the spec's owner, who asked for review and who approved; not the one who sent it back
    for (const who of [P.owner, P.max, P.lena]) expect(await told(who, 'specs.phase.sent_back', spec)).toMatchObject([{ payload: { stepName: 'Security', documentKind: 'requirements' } }])
    expect(await told(P.sam, 'specs.phase.sent_back', spec)).toEqual([])
    // the author changes the text: Legal is asked again
    await changeText(spec)
    expect(await stepsOf(spec)).toEqual(['Legal open 0/1', 'Security waiting 0/2', 'Business waiting 0/1'])
    expect((await activityOf(spec, 'specs.phase.sent_back'))[0]).toMatchObject({ stepId: 'security', withdrawn: 0, threadId: res.body.sendBack.threadId })
  })

  test('the setting withdraw takes the earlier approvals back at once', async () => {
    const spec = await newSpec(inOrder(), { earlierApprovals: 'withdraw' })
    await approve(P.lena, spec)
    await approve(P.sam, spec)
    expect((await sendBack(P.sue, spec, 'Start again from the contract')).body).toMatchObject({ withdrawn: 2 })
    expect((await rowsOf(spec)).map((r) => r.reason)).toEqual(['sent_back', 'sent_back'])
    expect(await stepsOf(spec)).toEqual(['Legal open 0/1', 'Security waiting 0/2', 'Business waiting 0/1'])
    expect((await approve(P.lena, spec)).status).toBe(200)
  })

  test('only the people of an open step, with a reason, and only in a phase with steps', async () => {
    const spec = await newSpec(inOrder())
    expect((await sendBack(P.bea, spec, 'Too early')).body.error).toMatchObject({ code: 'step_not_open', message: 'requirements.md waits for Legal: only their people can send it back now.' })
    for (const who of [P.owner, P.max, P.viewer]) expect((await sendBack(who, spec, 'Not mine to say')).status).toBe(403)
    expect((await sendBack(null, spec, 'Nobody')).status).toBe(401)
    expect((await sendBack(P.outsider, spec, 'Elsewhere')).status).toBe(404)
    for (const reason of ['', '   ', 'x'.repeat(2001)]) expect((await w.call(P.lena, 'POST', path(spec, '/phases/requirements/send-back'), { reason })).status).toBe(400)
    expect((await sendBack(P.lena, spec, 'Not the current phase', 'design')).body.error.code).toBe('not_current_phase')
    const plain = await newSpec()
    expect((await sendBack(P.owner, plain, 'No steps here')).body.error).toMatchObject({ code: 'step_not_open' })
    expect(await scalar<number>(w.t.admin`select count(*)::int as n from spec_comment_threads where document_id in (${spec.docs.requirements!}, ${plain.docs.requirements!})`)).toBe(0)
  })
})

describe('a policy changed while a phase is open', () => {
  test('approvals that fit a step stay; the others are withdrawn and named in the answer', async () => {
    const spec = await newSpec()
    expect((await policy(P.owner, spec, { approverRoles: ['editor'], required: 5 })).status).toBe(200)
    for (const who of [P.bea, P.lena, P.max]) expect((await approve(who, spec)).status).toBe(200)
    // Lena fits Legal; Bea's step is not open yet; Max is in no step
    const res = await policy(P.owner, spec, { steps: inOrder() })
    expect(res.status).toBe(200)
    const out = ApprovalPolicyResult.parse(res.body)
    expect(out.dropped!.map((d) => [d.userId, d.phase]).sort()).toEqual([[P.bea.userId, 'requirements'], [P.max.userId, 'requirements']].sort())
    expect(out.dropped!.every((d) => !!d.displayName)).toBe(true)
    expect(await stepsOf(spec)).toEqual(['Legal done 1/1', 'Security open 0/2', 'Business waiting 0/1'])
    expect(await rowsOf(spec)).toEqual([
      { userId: P.bea.userId, step: 'default', reason: 'policy_changed' },
      { userId: P.lena.userId, step: 'legal', reason: null },
      { userId: P.max.userId, step: 'default', reason: 'approver_removed' },
    ])
    // Security's turn came with the change
    expect(await told(P.sam, 'specs.phase.step_opened', spec)).toHaveLength(1)
    // back to one list: Lena is still an approver of it, once
    const back = await policy(P.owner, spec, { steps: null, approverRoles: ['editor'], approvers: [], required: 2 })
    expect('dropped' in back.body).toBe(false)
    expect(await rowsOf(spec)).toContainEqual({ userId: P.lena.userId, step: 'default', reason: null })
    expect((await approve(P.max, spec)).body).toMatchObject({ approved: true, count: 2, required: 2 })
  })

  test('changing the policy approves nothing by itself; Finish does, by someone who may approve', async () => {
    const spec = await newSpec([legal(), security(2, 2)])
    await approve(P.lena, spec)
    await approve(P.sam, spec)
    expect((await w.call(P.sam, 'POST', path(spec, '/phases/requirements/finish'))).body.error).toMatchObject({ code: 'approvals_missing', details: { count: 2, required: 3 } })
    expect((await policy(P.owner, spec, { steps: [legal(), security(2, 1)] })).status).toBe(200)
    expect(await lockOf(spec)).toBe('none')
    expect((await phaseOf(P.sam, spec)).mayFinish).toBe(true)
    expect((await phaseOf(P.owner, spec)).mayFinish).toBe(false)
    expect((await w.call(P.sam, 'POST', path(spec, '/phases/requirements/finish'))).body).toMatchObject({ approved: true, count: 2, required: 2 })
  })

  test('a text changed since makes Finish wait for the approvals again', async () => {
    const spec = await newSpec([legal(), security(2, 2)])
    await approve(P.lena, spec)
    await approve(P.sam, spec)
    await policy(P.owner, spec, { steps: [legal(), security(2, 1)] })
    await changeText(spec)
    expect((await w.call(P.sam, 'POST', path(spec, '/phases/requirements/finish'))).body.error).toMatchObject({ code: 'approvals_missing', details: { count: 0 } })
  })

  test('a step with fewer people than approvals, a list beside steps, and someone who is no Owner or Admin are refused', async () => {
    const spec = await newSpec(inOrder())
    const short = await policy(P.owner, spec, { steps: [{ ...legal(), required: 2 }] })
    expect(short.status).toBe(422)
    expect(short.body.error).toMatchObject({ code: 'not_enough_approvers', details: { step: 'Legal', approvers: 1, required: 2, phase: 'requirements' } })
    expect((await policy(P.owner, spec, { required: 2 })).body.error).toMatchObject({ code: 'validation_failed', message: 'This policy goes by steps: change who approves in each step.' })
    expect((await policy(P.owner, spec, { steps: [{ ...legal(), approvers: [P.outsider.userId] }] })).body.error.code).toBe('not_org_member')
    for (const who of [P.lena, P.viewer]) expect((await policy(who, spec, { steps: null, required: 1 })).status).toBe(403)
    expect((await policy(P.outsider, spec, { steps: null })).status).toBe(404)
    // the settings that are not about steps change as before
    expect((await policy(P.owner, spec, { blockOnOpenComments: true })).body).toMatchObject({ blockOnOpenComments: true, steps: [{ id: 'legal' }, { id: 'security' }, { id: 'business' }] })
  })

  test('open comments and pending suggestions block the open step only when the policy says so', async () => {
    const spec = await newSpec(inOrder(), { blockOnOpenComments: true })
    await sendBack(P.lena, spec, 'Please name the owner of the data')
    // whose turn it is comes first: Bea learns that Legal is before her step, not how many comments are open
    expect((await approve(P.bea, spec)).body.error.code).toBe('step_not_open')
    expect((await approve(P.lena, spec)).body.error).toMatchObject({ code: 'open_comments', details: { count: 1 } })
  })
})

describe('people who leave', () => {
  test('taken off the project: their approval goes, their step opens again, and Owners see the step nobody can fulfil', async () => {
    const run = Date.now().toString(36)
    const leaver = await w.signIn(`aps-leaver-${run}@a.test`)
    await addMember(w, A, leaver, 'editor')
    const actor = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, actor, projectId, leaver.userId, 'editor'), { userId: P.owner.userId })
    const spec = await newSpec([{ ...legal(), ...people(leaver) }, business(2)])
    await approve(leaver, spec)
    expect(await stepsOf(spec)).toEqual(['Legal done 1/1', 'Business open 0/1'])
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${projectId}/members/${leaver.userId}`)).status).toBeLessThan(300)
    expect(await rowsOf(spec)).toEqual([{ userId: leaver.userId, step: 'legal', reason: 'approver_removed' }])
    expect(await stepsOf(spec)).toEqual(['Legal open 0/1', 'Business waiting 0/1'])
    const warned = await view(P.owner, spec)
    expect(warned.shortSteps).toEqual(expect.arrayContaining([{ phase: 'requirements', id: 'legal', name: 'Legal', people: 0, required: 1 }]))
    expect('shortSteps' in (await view(P.bea, spec))).toBe(false)
    // out of the organisation: their id is in no step any more
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/members/${leaver.userId}`)).status).toBeLessThan(300)
    expect(JSON.stringify(await w.t.admin`select approval_policy, approval_steps from specs where id = ${spec.id}`)).not.toContain(leaver.userId)
    expect((await view(P.owner, spec)).policy.steps).toMatchObject([{ id: 'legal', approvers: [] }, { id: 'business' }])
  })
})

describe('two at once', () => {
  test('two approvals that arrive at once in the last step approve the phase once, 100 runs', async () => {
    const spec = await newSpec([legal(), { ...security(2, 1) }])
    // a run is the last step of the same spec again: Legal's approval, then Sam and Sue at once
    for (let run = 0; run < 100; run++) {
      w.clock.now += 120_000
      const revision = await revisionOf(spec)
      const as = (who: Person) => approvePhaseOf(env, { userId: who.userId, source: 'person' }, A, spec.id, 'requirements', { revision })
      await as(P.lena)
      const both = await Promise.allSettled([as(P.sam), as(P.sue)])
      const won = both.filter((r) => r.status === 'fulfilled')
      const lost = both.filter((r) => r.status === 'rejected') as PromiseRejectedResult[]
      expect(won).toHaveLength(1)
      expect((won[0] as PromiseFulfilledResult<SpecPhaseApprovalResult>).value).toMatchObject({ approved: true, count: 2, required: 2 })
      // the other came after the phase was approved
      expect(lost.map((r) => r.reason.code)).toEqual(['not_current_phase'])
      expect(await activityOf(spec, 'specs.phase.approved')).toHaveLength(1)
      // as it was before the run
      await w.t.admin`delete from spec_phase_approvals where spec_id = ${spec.id}`
      await w.t.admin`delete from spec_activity where spec_id = ${spec.id} and verb = 'specs.phase.approved'`
      await w.t.admin`update specs set workflow = ${createWorkflowState('requirements-first', { now: new Date(w.clock.now).toISOString() })}::jsonb where id = ${spec.id}`
      await w.t.admin`update spec_documents set lock = 'none' where id = ${spec.docs.requirements!}`
    }
  })

  test('the last two approvals of a step that needs two: both count, one transition', async () => {
    const spec = await newSpec([legal(), security(2, 2)])
    await approve(P.lena, spec)
    const both = await Promise.all([approve(P.sam, spec), approve(P.sue, spec)])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(both.map((r) => r.body.approved).sort()).toEqual([false, true])
    expect(await activityOf(spec, 'specs.phase.approved')).toHaveLength(1)
    // a double click of one person: one approval
    const again = await newSpec(inOrder())
    const twice = await Promise.all([approve(P.lena, again), approve(P.lena, again)])
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await rowsOf(again)).toHaveLength(1)
  })
})

describe('who is told', () => {
  test('the people of a step when it opens, once; nobody before; the actor and those who approved never', async () => {
    const spec = await newSpec([legal(), { ...security(), ...people(P.sam, P.sue, P.lena) }, business()])
    const openings = async () => Object.fromEntries(await Promise.all((['lena', 'sam', 'sue', 'bea'] as const).map(async (k) => [k, (await told(P[k], 'specs.phase.step_opened', spec)).length])))
    expect(await openings()).toEqual({ lena: 0, sam: 0, sue: 0, bea: 0 })
    await approve(P.lena, spec)
    expect(await openings()).toEqual({ lena: 0, sam: 1, sue: 1, bea: 0 })
    expect((await told(P.sam, 'specs.phase.step_opened', spec))[0]!.payload).toMatchObject({ stepName: 'Security', documentKind: 'requirements', projectKey: 'APS' })
    await approve(P.sam, spec)
    expect(await openings()).toEqual({ lena: 0, sam: 1, sue: 1, bea: 0 })
    await approve(P.sue, spec)
    expect(await openings()).toEqual({ lena: 0, sam: 1, sue: 1, bea: 1 })
  })

  test('somebody added to a step that is open already hears of it, once; those who had their turn hear nothing again', async () => {
    const spec = await newSpec([legal(), security(2, 1), business()])
    await approve(P.lena, spec)
    const openings = async () => Object.fromEntries(await Promise.all((['lena', 'sam', 'sue', 'max', 'bea'] as const).map(async (k) => [k, (await told(P[k], 'specs.phase.step_opened', spec)).length])))
    expect(await openings()).toEqual({ lena: 0, sam: 1, sue: 1, max: 0, bea: 0 })
    const more = { ...security(2, 2), ...people(P.sam, P.sue, P.max) }
    expect((await policy(P.owner, spec, { steps: [legal(), more, business()] })).status).toBe(200)
    expect(await openings()).toEqual({ lena: 0, sam: 1, sue: 1, max: 1, bea: 0 })
    // a change that adds nobody tells nobody
    expect((await policy(P.owner, spec, { steps: [legal(), { ...more, required: 1 }, business()] })).status).toBe(200)
    expect(await openings()).toEqual({ lena: 0, sam: 1, sue: 1, max: 1, bea: 0 })
  })

  test('review is asked of the open step; asking a later one is refused', async () => {
    const spec = await newSpec(inOrder())
    expect((await requestReview(P.max, spec, [P.bea.userId])).status).toBe(400)
    expect((await requestReview(P.max, spec, [P.lena.userId])).status).toBe(201)
    expect(await told(P.lena, 'specs.review.requested', spec)).toHaveLength(1)
  })
})

describe('reminders', () => {
  const DAY = 86_400_000
  /** The job as it runs `days` from now (the test's own clock stays: a session would end). */
  const run = (days: number, batch?: number) => remindApprovals({ ...env, now: () => w.clock.now + days * DAY }, batch ? { batch } : {})
  const reminded = async (spec: Spec) => Object.fromEntries(await Promise.all((['lena', 'sam', 'sue', 'bea'] as const).map(async (k) => [k, (await told(P[k], 'specs.phase.step_reminder', spec)).length])))

  test('after the days the policy says, again each time they pass, only the people it still waits for', async () => {
    const spec = await newSpec(inOrder(), { remindAfterDays: 2 })
    const silent = await newSpec(inOrder())
    // nobody asked for review yet: the first step is not reminded
    await run(5)
    expect(await reminded(spec)).toEqual({ lena: 0, sam: 0, sue: 0, bea: 0 })
    expect((await requestReview(P.max, spec, [P.lena.userId])).status).toBe(201)
    await run(1.99)
    expect(await reminded(spec)).toEqual({ lena: 0, sam: 0, sue: 0, bea: 0 })
    // two runs of the same day tell once, whatever the size of a batch
    expect((await run(2)).people).toBeGreaterThan(0)
    expect((await run(2.5, 1)).failed).toBe(0)
    expect(await reminded(spec)).toEqual({ lena: 1, sam: 0, sue: 0, bea: 0 })
    expect((await told(P.lena, 'specs.phase.step_reminder', spec))[0]!.payload).toMatchObject({ stepName: 'Legal', actorName: null })
    // the next step counts from its own opening
    w.clock.now += 11 * 60_000
    await approve(P.lena, spec)
    await approve(P.sam, spec)
    await run(2)
    expect(await reminded(spec)).toEqual({ lena: 1, sam: 0, sue: 1, bea: 0 })
    await run(4)
    expect(await reminded(spec)).toEqual({ lena: 1, sam: 0, sue: 2, bea: 0 })
    // sent back: it is the author's turn, until they ask for review again
    w.clock.now += 11 * 60_000
    expect((await sendBack(P.sue, spec, 'Name the processor')).status).toBe(200)
    await run(6)
    expect(await reminded(spec)).toEqual({ lena: 1, sam: 0, sue: 2, bea: 0 })
    w.clock.now += 1000
    expect((await requestReview(P.max, spec, [P.sue.userId])).status).toBe(201)
    await run(2)
    expect(await reminded(spec)).toEqual({ lena: 1, sam: 0, sue: 3, bea: 0 })
    expect(await reminded(silent)).toEqual({ lena: 0, sam: 0, sue: 0, bea: 0 })
    // an approved phase, then a deleted spec, wait for nobody
    await approve(P.sue, spec)
    await approve(P.bea, spec)
    await run(9)
    expect(await reminded(spec)).toEqual({ lena: 1, sam: 0, sue: 3, bea: 0 })
    const gone = await newSpec(inOrder(), { remindAfterDays: 1 })
    expect((await requestReview(P.max, gone, [P.lena.userId])).status).toBe(201)
    await w.t.admin`update specs set deleted_at = now() where id = ${gone.id}`
    await run(9)
    expect(await reminded(gone)).toMatchObject({ lena: 0 })
  })

  test('while the kill switch is off nobody is reminded and no steps can be set; the steps there are go on counting', async () => {
    const spec = await newSpec(inOrder(), { remindAfterDays: 1 })
    await requestReview(P.max, spec, [P.lena.userId])
    const off: ApprovalsEnv = { ...env, flagEnabled: (key) => key !== APPROVAL_STEPS_FLAG }
    await remindApprovals({ ...off, now: () => w.clock.now + 3 * DAY })
    expect(await reminded(spec)).toMatchObject({ lena: 0 })
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const change = (body: Parameters<typeof updatePolicyOf>[4]) => w.t.db.withOrg(A, (tx) => updatePolicyOf(off, tx, owner, spec.id, body), { userId: P.owner.userId })
    await expect(change({ steps: [legal()] as never })).rejects.toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.approval_steps' } })
    await expect(change({ phases: { design: { approverRoles: ['owner'], approvers: [], required: 1 } } })).rejects.toMatchObject({ code: 'feature_disabled' })
    const revision = await revisionOf(spec)
    const as = (who: Person) => approvePhaseOf(off, { userId: who.userId, source: 'person' }, A, spec.id, 'requirements', { revision })
    await expect(as(P.bea)).rejects.toMatchObject({ code: 'step_not_open' })
    expect(await as(P.lena)).toMatchObject({ approved: false, count: 1, required: 4 })
    // the way out stays: an owner takes the steps away
    expect(await change({ steps: null, approverRoles: ['owner'], approvers: [], required: 1 })).toMatchObject({ required: 1 })
  })
})

describe('policies stored before steps', () => {
  test('are read as one step without a row being rewritten, and answer as they did', async () => {
    const spec = await newSpec()
    // REG-1.3: a new spec has open points block an approval, kept in the same column; one from before it has none
    expect((await w.t.admin`select approval_steps as steps from specs where id = ${spec.id}`) as unknown[]).toEqual([{ steps: { blockOnOpenPoints: true } }])
    await w.t.admin`update specs set approval_steps = null where id = ${spec.id}`
    const [row] = (await w.t.admin`select approval_steps as steps, approval_policy as policy, xmin::text as version from specs where id = ${spec.id}`) as Array<{ steps: unknown; policy: Record<string, unknown>; version: string }>
    expect(row!.steps).toBeNull()
    const page = await view(P.owner, spec)
    // RPL-2: the answer says that no rehearsal is asked for; the stored policy does not
    expect(page.policy).toEqual({ ...row!.policy, requireRehearsal: false } as never)
    for (const key of ['shortSteps']) expect(key in page).toBe(false)
    expect('sendBacks' in page.history).toBe(false)
    for (const p of page.phases) for (const key of ['steps', 'progress', 'maySendBack']) expect(key in p).toBe(false)
    expect(((await w.t.admin`select xmin::text as version from specs where id = ${spec.id}`) as Array<{ version: string }>)[0]!.version).toBe(row!.version)
    const done = await approve(P.owner, spec)
    expect('step' in done.body.approval).toBe(false)
    expect((await activityOf(spec, 'specs.phase.approval_added'))[0]).not.toHaveProperty('stepId')
    expect(await rowsOf(spec)).toEqual([{ userId: P.owner.userId, step: 'default', reason: null }])
  })
})
