/**
 * SPC-07's pure rules: the approval policy as stored (and its defaults), who may approve and reopen by role, which
 * sources may act on approvals, the gate (409 `not_current_phase` from @nexgile/spec-model's `approvePhase`), the
 * bodies and error codes of the routes, and the metrics. The database paths are in approvals.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import {
  APPROVAL_LIMITS,
  ApprovalPolicy,
  ApprovePhaseBody,
  DEFAULT_APPROVAL_POLICY,
  ERROR_CODES,
  ReopenPhaseBody,
  SendBackPhaseBody,
  RequestReviewBody,
  ROUTES,
  SPECS_APPROVAL_ROUTES,
  SPECS_APPROVE_SCOPE,
  UpdateApprovalPolicyBody,
} from '@nexgile/platform-client'
import { approvePhase, createWorkflowState, currentPhase, reopenPhase, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import { ApiError } from '../../http/errors.ts'
import { createHttpMetrics, MetricsRegistry } from '../../observability/metrics.ts'
import { basePolicyOf, patchedPolicy, policyOf, stepRulesOf, withoutPerson } from '../approval-policy.ts'
import { APPROVAL_CALLS, requireCurrent, REVIEW_REQUEST_WINDOW_MS, roleMayApprovePhase, roleMayReopen } from '../approvals.ts'
import { deputyMayApprove, deputyNeeds, roleMayApprove, sourceMayApprove } from '../approver-rules.ts'

const ME = '01a2273d-97a2-7000-9e62-0000000000a1'
const OTHER = '01a2273d-97a2-7000-9e62-0000000000a2'
const NOW = '2026-12-02T12:00:00.000Z'

describe('the policy', () => {
  test('the stored default: owners and admins, one approval, pending suggestions and open points block, open comments do not', () => {
    expect(DEFAULT_APPROVAL_POLICY).toEqual({ approverRoles: ['owner', 'admin'], approvers: [], required: 1, blockOnOpenComments: false, blockOnPendingSuggestions: true, requireRehearsal: false, blockOnOpenPoints: true })
    expect(policyOf(DEFAULT_APPROVAL_POLICY)).toEqual(DEFAULT_APPROVAL_POLICY)
  })

  test('RPL-2: a policy stored before requireRehearsal keeps every field it has; a change says nothing of one it does not send', () => {
    const { requireRehearsal: _, ...before } = { ...DEFAULT_APPROVAL_POLICY, approvers: [ME], required: 2 }
    expect(policyOf(before)).toEqual({ ...before, requireRehearsal: false })
    expect(policyOf({ ...before, requireRehearsal: true })).toEqual({ ...before, requireRehearsal: true })
    expect(UpdateApprovalPolicyBody.parse({ required: 2 })).toEqual({ required: 2 })
    expect(UpdateApprovalPolicyBody.parse({ requireRehearsal: true })).toEqual({ requireRehearsal: true })
    expect(UpdateApprovalPolicyBody.safeParse({}).success).toBe(false)
  })

  test('REG-1.3: open points block where the policy says so, kept beside the policy: one from before says nothing, a new spec has it on, and off stays off', () => {
    const { blockOnOpenPoints: _, ...before } = DEFAULT_APPROVAL_POLICY
    expect(policyOf(before, null)).toEqual(before)
    expect(policyOf(before, null)).not.toHaveProperty('blockOnOpenPoints')
    expect(stepRulesOf(before)).toBeNull()
    expect(stepRulesOf(DEFAULT_APPROVAL_POLICY)).toEqual({ blockOnOpenPoints: true })
    // a release that does not know it reads the whole policy: it is not among the policy's own fields
    expect(basePolicyOf(DEFAULT_APPROVAL_POLICY)).not.toHaveProperty('blockOnOpenPoints')
    expect(policyOf(basePolicyOf(DEFAULT_APPROVAL_POLICY), stepRulesOf(DEFAULT_APPROVAL_POLICY))).toEqual(DEFAULT_APPROVAL_POLICY)
    const off = patchedPolicy(DEFAULT_APPROVAL_POLICY, { blockOnOpenPoints: false })
    expect(stepRulesOf(off)).toEqual({ blockOnOpenPoints: false })
    expect(policyOf(basePolicyOf(off), stepRulesOf(off))).toEqual({ ...DEFAULT_APPROVAL_POLICY, blockOnOpenPoints: false })
    expect(patchedPolicy(before, { required: 2 })).not.toHaveProperty('blockOnOpenPoints')
    expect(UpdateApprovalPolicyBody.parse({ blockOnOpenPoints: false })).toEqual({ blockOnOpenPoints: false })
  })

  test('a stored policy that does not parse reads as the default (never a wider one), and open points do not block then', () => {
    const { blockOnOpenPoints: _, ...standard } = DEFAULT_APPROVAL_POLICY
    for (const raw of [null, undefined, 'owner', {}, { approverRoles: ['viewer'], approvers: [], required: 1, blockOnOpenComments: false, blockOnPendingSuggestions: true }, { ...DEFAULT_APPROVAL_POLICY, required: 0 }]) {
      expect(policyOf(raw)).toEqual(standard)
    }
    const custom = { ...DEFAULT_APPROVAL_POLICY, approverRoles: ['owner', 'admin', 'editor'], required: 3 }
    expect(policyOf(custom)).toEqual(custom as never)
  })

  test('a policy change: at least one field, required 1 to 5, roles editor and up, at most 50 unique approvers (C15)', () => {
    expect(UpdateApprovalPolicyBody.safeParse({ required: 2 }).success).toBe(true)
    expect(UpdateApprovalPolicyBody.safeParse({ approverRoles: ['owner'], approvers: [ME] }).success).toBe(true)
    // no role: only the people named approve (the server still checks there are enough of them)
    expect(UpdateApprovalPolicyBody.safeParse({ approverRoles: [], approvers: [ME] }).success).toBe(true)
    expect(UpdateApprovalPolicyBody.safeParse({ approverRoles: ['owner', 'owner'] }).success).toBe(false)
    for (const bad of [
      {},
      // what it was made from is no change
      { expected: { required: 1 } },
      { required: 0 },
      { required: 6 },
      { required: 1.5 },
      { approverRoles: ['viewer'] },
      { approverRoles: ['commenter'] },
      { approvers: ['not-a-uuid'] },
      { approvers: Array.from({ length: APPROVAL_LIMITS.approvers + 1 }, (_, i) => `01a2273d-97a2-7000-9e62-${String(i).padStart(12, '0')}`) },
      { required: 1, extra: true },
    ]) {
      expect({ bad, ok: UpdateApprovalPolicyBody.safeParse(bad).success }).toEqual({ bad, ok: false })
    }
    expect(ApprovalPolicy.safeParse({ ...DEFAULT_APPROVAL_POLICY, approvers: [ME, ME] }).success).toBe(false)
  })
})

const legal = { id: 'legal', name: 'Legal', order: 1, approverRoles: [] as Array<'owner' | 'admin' | 'editor'>, approvers: [ME], required: 1 }
const security = { id: 'security', name: 'Security', order: 2, approverRoles: ['admin' as const], approvers: [OTHER], required: 2 }

describe('the steps of a policy (SGN-1)', () => {
  test('a policy stored before steps reads as it did, without a new field', () => {
    const { blockOnOpenPoints: _, ...stored } = DEFAULT_APPROVAL_POLICY
    expect(policyOf(stored, null)).toEqual(stored)
    expect(Object.keys(policyOf(stored, null)).sort()).toEqual(Object.keys(stored).sort())
    expect(stepRulesOf(stored)).toBeNull()
  })

  test('steps are stored beside the policy; an old reader gets their people and total, never fewer approvals than it can say', () => {
    const policy = patchedPolicy(DEFAULT_APPROVAL_POLICY, { steps: [legal, security], remindAfterDays: 3 })
    expect(policy).toMatchObject({ approverRoles: ['admin'], approvers: [ME, OTHER], required: 3, steps: [legal, security], remindAfterDays: 3 })
    const base = basePolicyOf(policy)
    expect(base).toEqual({ approverRoles: ['admin'], approvers: [ME, OTHER], required: 3, blockOnOpenComments: false, blockOnPendingSuggestions: true })
    // read back, a policy says that it asks for no rehearsal (RPL-2); it is stored only when it does
    expect(policyOf(base)).toEqual({ ...base, requireRehearsal: false })
    expect(basePolicyOf({ ...policy, requireRehearsal: true })).toEqual({ ...base, requireRehearsal: true })
    expect(policyOf(base, stepRulesOf(policy))).toEqual(policy)
    // more than an old reader's five: the most it knows
    expect(patchedPolicy(DEFAULT_APPROVAL_POLICY, { steps: [{ ...legal, required: 5 }, { ...security, required: 5 }] }).required).toBe(APPROVAL_LIMITS.requiredMax)
  })

  test('stored steps that do not parse leave the policy with its totals (never a wider one)', () => {
    const policy = patchedPolicy(DEFAULT_APPROVAL_POLICY, { steps: [legal, security] })
    for (const broken of ['x', [], { steps: 'none' }, { steps: [{ ...legal, required: 0 }] }]) expect(policyOf(basePolicyOf(policy), broken)).toEqual({ ...basePolicyOf(policy), requireRehearsal: false })
  })

  test('a field that only a later release knows is left out, and everything else of the policy holds', () => {
    const policy = { ...patchedPolicy(DEFAULT_APPROVAL_POLICY, { steps: [legal, security] }), requireRehearsal: true }
    const stored = { ...basePolicyOf(policy), askTheModel: { first: true } }
    expect(policyOf(stored, stepRulesOf(policy))).toEqual(policy)
    expect(stored.askTheModel).toEqual({ first: true })
  })

  test('null takes the steps, the rules by phase and the reminder away; the values that say nothing are not kept', () => {
    const policy = patchedPolicy(DEFAULT_APPROVAL_POLICY, { steps: [legal], phases: { design: { approverRoles: ['owner'], approvers: [], required: 1 } }, remindAfterDays: 2, allowSamePerson: true, earlierApprovals: 'keep' })
    const back = patchedPolicy(policy, { steps: null, phases: null, remindAfterDays: null, allowSamePerson: false, earlierApprovals: 'again_if_changed', approverRoles: ['owner', 'admin'], approvers: [], required: 1 })
    expect(back).toEqual(DEFAULT_APPROVAL_POLICY)
    expect(() => patchedPolicy(policy, { required: 2 })).toThrow('This policy goes by steps')
    expect(patchedPolicy(policy, { blockOnOpenComments: true })).toEqual({ ...policy, blockOnOpenComments: true })
  })

  test('the body: 1 to 10 steps with a name of 1 to 60 characters, their own ids and names, 1 to 5 approvals each', () => {
    const ok = (body: unknown) => UpdateApprovalPolicyBody.safeParse(body).success
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...legal, id: `s${i}`, name: `Step ${i}`, order: i + 1 }))
    expect(ok({ steps: many(10) })).toBe(true)
    expect(ok({ steps: [{ ...legal, name: 'Rechtsabteilung \u2696\ufe0f \u6cd5\u52a1' }] })).toBe(true)
    expect(ok({ steps: null })).toBe(true)
    for (const bad of [
      { steps: [] },
      { steps: many(11) },
      { steps: [{ ...legal, name: '  ' }] },
      { steps: [{ ...legal, name: 'x'.repeat(61) }] },
      { steps: [{ ...legal, id: 'Not An Id' }] },
      { steps: [{ ...legal, id: 'default' }] },
      { steps: [legal, { ...security, id: 'legal' }] },
      { steps: [legal, { ...security, name: 'legal' }] },
      { steps: [{ ...legal, order: 0 }] },
      { steps: [{ ...legal, required: 6 }] },
      { steps: [{ ...legal, approverRoles: ['viewer'] }] },
      { steps: [{ ...legal, extra: 1 }] },
      { phases: { product: { approverRoles: ['owner'], approvers: [], required: 1 } } },
      { remindAfterDays: 0 },
      { remindAfterDays: APPROVAL_LIMITS.reminderDaysMax + 1 },
      { earlierApprovals: 'forget' },
    ]) {
      expect({ bad, ok: ok(bad) }).toEqual({ bad, ok: false })
    }
    expect(SendBackPhaseBody.safeParse({ reason: 'The retention period is missing' }).success).toBe(true)
    for (const reason of ['', '   ', 'x'.repeat(APPROVAL_LIMITS.noteChars + 1)]) expect(SendBackPhaseBody.safeParse({ reason }).success).toBe(false)
  })

  test('who may approve a phase: the people of any of its steps, by the rule of that phase', () => {
    const policy = patchedPolicy(DEFAULT_APPROVAL_POLICY, { steps: [legal, security], phases: { design: { approverRoles: ['owner'], approvers: [], required: 1 } } })
    expect(roleMayApprovePhase(policy, 'requirements', ME, 'editor')).toBe(true)
    expect(roleMayApprovePhase(policy, 'requirements', ME, 'viewer')).toBe(false)
    expect(roleMayApprovePhase(policy, 'requirements', 'x', 'admin')).toBe(true)
    expect(roleMayApprovePhase(policy, 'requirements', 'x', 'owner')).toBe(false)
    expect(roleMayApprovePhase(policy, 'design', ME, 'editor')).toBe(false)
    expect(roleMayApprovePhase(policy, 'design', 'x', 'owner')).toBe(true)
    expect(roleMayReopen(policy, ME, 'editor', 'requirements')).toBe(true)
    expect(roleMayReopen(policy, ME, 'editor', 'design')).toBe(false)
  })

  test('a person who left is taken out of every step and phase', () => {
    const rules = { steps: [legal, security], phases: { design: { approverRoles: [], approvers: [ME, OTHER], required: 1, steps: [legal] } } }
    const without = withoutPerson(rules, ME)
    expect(JSON.stringify(without)).not.toContain(ME)
    expect(without).toMatchObject({ steps: [{ id: 'legal', approvers: [] }, { id: 'security', approvers: [OTHER] }], phases: { design: { approvers: [OTHER], steps: [{ approvers: [] }] } } })
    expect(withoutPerson('broken', ME)).toBeNull()
  })
})

describe('who may approve and reopen', () => {
  const policy = { ...DEFAULT_APPROVAL_POLICY }
  test('the default: owners and admins approve; editors, commenters, viewers and people without a role do not (AC4)', () => {
    expect((['owner', 'admin', 'editor', 'commenter', 'viewer', null] as const).map((role) => roleMayApprove(policy, ME, role))).toEqual([true, true, false, false, false, false])
  })

  test('named in approvers: an editor may approve, a commenter or a viewer still may not (AC4)', () => {
    const named = { ...policy, approvers: [ME] }
    expect(roleMayApprove(named, ME, 'editor')).toBe(true)
    expect(roleMayApprove(named, OTHER, 'editor')).toBe(false)
    expect(roleMayApprove(named, ME, 'commenter')).toBe(false)
    expect(roleMayApprove(named, ME, 'viewer')).toBe(false)
    expect(roleMayApprove(named, ME, null)).toBe(false)
  })

  test('a deputy (SGN-8) needs the lowest role that approves there, and somebody to stand in for', () => {
    const roles = ['owner', 'admin', 'editor', 'commenter', 'viewer', 'guest', null] as const
    const may = (rule: Parameters<typeof deputyMayApprove>[0], person: Parameters<typeof deputyMayApprove>[1]) => roles.filter((role) => deputyMayApprove(rule, person, role))
    const byRole = { approverRoles: ['owner', 'admin'] as Array<'owner' | 'admin' | 'editor'>, approvers: [] as string[] }
    expect(may(byRole, { userId: ME, role: 'owner' })).toEqual(['owner', 'admin'])
    expect(may({ ...byRole, approverRoles: ['owner'] }, { userId: ME, role: 'owner' })).toEqual(['owner'])
    expect(may({ ...byRole, approverRoles: ['editor'] }, { userId: ME, role: 'editor' })).toEqual(['owner', 'admin', 'editor'])
    // named, an Editor is enough, also where their role would approve as well
    expect(may({ approverRoles: [], approvers: [ME] }, { userId: ME, role: 'editor' })).toEqual(['owner', 'admin', 'editor'])
    expect(may({ ...byRole, approvers: [ME] }, { userId: ME, role: 'admin' })).toEqual(['owner', 'admin', 'editor'])
    // whoever may not approve hands nothing on
    expect(may(byRole, { userId: ME, role: 'editor' })).toEqual([])
    expect(may({ approverRoles: [], approvers: [ME] }, { userId: ME, role: 'commenter' })).toEqual([])
    expect(may({ approverRoles: [], approvers: [ME] }, { userId: ME, role: null })).toEqual([])
    expect(deputyNeeds(byRole, { userId: ME, role: 'admin' })).toBe('admin')
    expect(deputyNeeds(byRole, { userId: OTHER, role: 'viewer' })).toBeNull()
  })

  test('approverRoles with editor: every editor; without admin: an admin is not an approver but may still reopen', () => {
    const editors = { ...policy, approverRoles: ['owner', 'admin', 'editor'] as Array<'owner' | 'admin' | 'editor'> }
    expect(roleMayApprove(editors, OTHER, 'editor')).toBe(true)
    const ownersOnly = { ...policy, approverRoles: ['owner'] as Array<'owner'> }
    expect(roleMayApprove(ownersOnly, ME, 'admin')).toBe(false)
    expect(roleMayReopen(ownersOnly, ME, 'admin')).toBe(true)
    expect(roleMayReopen(ownersOnly, ME, 'owner')).toBe(true)
    expect(roleMayReopen(ownersOnly, ME, 'editor')).toBe(false)
    expect(roleMayReopen({ ...ownersOnly, approvers: [ME] }, ME, 'editor')).toBe(true)
    expect(roleMayReopen(ownersOnly, ME, null)).toBe(false)
  })

  test('sources: a person always; an API token or MCP client only with specs:approve; an agent or automation never (AC9, C9)', () => {
    expect(SPECS_APPROVE_SCOPE).toBe('specs:approve')
    expect(sourceMayApprove({ source: 'person' })).toBe(true)
    for (const source of ['api', 'mcp'] as const) {
      expect(sourceMayApprove({ source })).toBe(false)
      expect(sourceMayApprove({ source, scopes: ['specs.document.read'] })).toBe(false)
      expect(sourceMayApprove({ source, scopes: ['specs.document.read', SPECS_APPROVE_SCOPE] })).toBe(true)
    }
    for (const source of ['agent', 'automation'] as const) expect(sourceMayApprove({ source, scopes: [SPECS_APPROVE_SCOPE] })).toBe(false)
  })
})

describe('the gate', () => {
  const feature = (): SpecWorkflowState => createWorkflowState('requirements-first', { now: NOW })
  test('approving the current phase moves to the next; another phase is 409 not_current_phase naming the current one (AC2)', () => {
    const next = requireCurrent(feature(), 'requirements', NOW)
    expect(next.approvals.requirements).toEqual({ approvedAt: NOW })
    expect(currentPhase(next)).toBe('design')
    let caught: unknown
    try {
      requireCurrent(feature(), 'design', NOW)
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(ApiError)
    expect(caught).toMatchObject({ code: 'not_current_phase', details: { currentPhase: 'requirements' } })
  })

  test('Design-First, Bugfix and Quick: the order of the flow decides, a Quick spec has no gate (AC7, C21)', () => {
    expect(() => requireCurrent(createWorkflowState('design-first', { now: NOW }), 'requirements', NOW)).toThrow(ApiError)
    expect(currentPhase(requireCurrent(createWorkflowState('design-first', { now: NOW }), 'design', NOW))).toBe('requirements')
    expect(currentPhase(requireCurrent(createWorkflowState('bugfix', { now: NOW }), 'bugfix', NOW))).toBe('design')
    expect(() => requireCurrent(createWorkflowState('quick', { now: NOW }), 'requirements', NOW)).toThrow('Quick specs have no approval gates.')
  })

  test('the stored state after approve and reopen is what spec-model computes (AC5, AC8)', () => {
    const approved = approvePhase(approvePhase(feature(), 'requirements', NOW), 'design', NOW)
    expect(requireCurrent(approvePhase(feature(), 'requirements', NOW), 'design', NOW)).toEqual(approved)
    const reopened = reopenPhase(approved, 'requirements', NOW)
    expect(reopened.approvals).toEqual({})
    expect(currentPhase(reopened)).toBe('requirements')
  })
})

describe('the routes, bodies and limits', () => {
  test('nine organisation routes of a session; a review request answers 201 and takes an Idempotency-Key', () => {
    expect(Object.keys(SPECS_APPROVAL_ROUTES)).toEqual([
      'specs.approvals.get',
      'specs.approvals.updatePolicy',
      'specs.approvals.candidates',
      'specs.phases.approve',
      'specs.phases.withdrawApproval',
      'specs.phases.finish',
      'specs.phases.reopen',
      'specs.phases.sendBack',
      'specs.phases.requestReview',
    ])
    for (const r of Object.values(SPECS_APPROVAL_ROUTES)) {
      expect(ROUTES[r.id]).toBe(r as never)
      expect({ id: r.id, auth: r.auth, scope: r.scope, org: r.path.startsWith('/api/v1/orgs/:orgId/specs/:specId/') }).toEqual({ id: r.id, auth: 'session', scope: 'org', org: true })
    }
    const review = SPECS_APPROVAL_ROUTES['specs.phases.requestReview']
    expect({ status: review.status, idempotency: review.idempotency }).toEqual({ status: 201, idempotency: 'supported' })
  })

  test('approve: a revision and a note of at most 2,000 characters; reopen: a reason of 1 to 500; review: 1 to 20 unique people (AC13, C10, C11)', () => {
    expect(ApprovePhaseBody.safeParse({ revision: 3 }).success).toBe(true)
    expect(ApprovePhaseBody.safeParse({ revision: 3, note: 'x'.repeat(2000) }).success).toBe(true)
    for (const bad of [{}, { revision: 0 }, { revision: 1.5 }, { revision: 3, note: 'x'.repeat(2001) }, { revision: 3, extra: true }]) {
      expect({ bad, ok: ApprovePhaseBody.safeParse(bad).success }).toEqual({ bad, ok: false })
    }
    expect(ReopenPhaseBody.safeParse({ reason: 'Missing the error path' }).success).toBe(true)
    for (const bad of [{}, { reason: '' }, { reason: '   ' }, { reason: 'x'.repeat(501) }]) {
      expect({ bad, ok: ReopenPhaseBody.safeParse(bad).success }).toEqual({ bad, ok: false })
    }
    expect(RequestReviewBody.safeParse({ userIds: [ME, OTHER] }).success).toBe(true)
    const many = Array.from({ length: 21 }, (_, i) => `01a2273d-97a2-7000-9e62-${String(i).padStart(12, '0')}`)
    for (const bad of [{ userIds: [] }, { userIds: [ME, ME] }, { userIds: many }, { userIds: ['x'] }]) {
      expect({ ok: RequestReviewBody.safeParse(bad).success }).toEqual({ ok: false })
    }
  })

  test('30 approval calls a person a minute; one review request a phase every 10 minutes', () => {
    expect(APPROVAL_CALLS).toEqual({ key: 'user', limit: 30, windowSeconds: 60 })
    expect(REVIEW_REQUEST_WINDOW_MS).toBe(600_000)
  })

  test('the error codes, their statuses and their messages in en.json', async () => {
    const codes = ['not_current_phase', 'stale_revision', 'pending_suggestions', 'open_comments', 'already_approved', 'phase_not_approved', 'approvals_missing', 'step_not_open', 'not_enough_approvers'] as const
    expect(codes.map((c) => ERROR_CODES[c].status)).toEqual([409, 409, 409, 409, 409, 409, 409, 409, 422])
    const en = (await Bun.file(new URL('../../../../../packages/shared/src/i18n/locales/en.json', import.meta.url)).json()) as Record<string, string>
    for (const c of codes) expect(en[ERROR_CODES[c].i18nKey as string]).toBeTruthy()
  })
})

describe('metrics', () => {
  test('approvals by result, reopens by cause, and the time of an approve call (C23)', () => {
    const registry = new MetricsRegistry()
    createHttpMetrics(registry)
    const names = registry.describe().map((m) => m.name)
    expect(names).toEqual(expect.arrayContaining(['specs_phase_approvals_total', 'specs_phase_reopens_total', 'specs_approval_duration_seconds']))
  })
})
