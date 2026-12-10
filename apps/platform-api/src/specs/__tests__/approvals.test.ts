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
  RequestReviewBody,
  ROUTES,
  SPECS_APPROVAL_ROUTES,
  SPECS_APPROVE_SCOPE,
  UpdateApprovalPolicyBody,
} from '@nexgile/platform-client'
import { approvePhase, createWorkflowState, currentPhase, reopenPhase, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import { ApiError } from '../../http/errors.ts'
import { createHttpMetrics, MetricsRegistry } from '../../observability/metrics.ts'
import { APPROVAL_CALLS, policyOf, requireCurrent, REVIEW_REQUEST_WINDOW_MS, roleMayApprove, roleMayReopen, sourceMayApprove } from '../approvals.ts'

const ME = '01a2273d-97a2-7000-9e62-0000000000a1'
const OTHER = '01a2273d-97a2-7000-9e62-0000000000a2'
const NOW = '2026-12-02T12:00:00.000Z'

describe('the policy', () => {
  test('the stored default: owners and admins, one approval, pending suggestions block, open comments do not', () => {
    expect(DEFAULT_APPROVAL_POLICY).toEqual({ approverRoles: ['owner', 'admin'], approvers: [], required: 1, blockOnOpenComments: false, blockOnPendingSuggestions: true })
    expect(policyOf(DEFAULT_APPROVAL_POLICY)).toEqual(DEFAULT_APPROVAL_POLICY)
  })

  test('a stored policy that does not parse reads as the default (never a wider one)', () => {
    for (const raw of [null, undefined, 'owner', {}, { approverRoles: ['viewer'], approvers: [], required: 1, blockOnOpenComments: false, blockOnPendingSuggestions: true }, { ...DEFAULT_APPROVAL_POLICY, required: 0 }]) {
      expect(policyOf(raw)).toEqual(DEFAULT_APPROVAL_POLICY)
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
  test('seven organisation routes of a session; a review request answers 201 and takes an Idempotency-Key', () => {
    expect(Object.keys(SPECS_APPROVAL_ROUTES)).toEqual([
      'specs.approvals.get',
      'specs.approvals.updatePolicy',
      'specs.phases.approve',
      'specs.phases.withdrawApproval',
      'specs.phases.finish',
      'specs.phases.reopen',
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
    const codes = ['not_current_phase', 'stale_revision', 'pending_suggestions', 'open_comments', 'already_approved', 'phase_not_approved', 'approvals_missing', 'not_enough_approvers'] as const
    expect(codes.map((c) => ERROR_CODES[c].status)).toEqual([409, 409, 409, 409, 409, 409, 409, 422])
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
