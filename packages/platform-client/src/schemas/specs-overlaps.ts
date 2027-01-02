/**
 * Two open specs that change the same thing (IMP-6): the same rule of a feature (a conflict to look at), or the same
 * feature, or the same file in the **Modules and Files** of their designs (a shared area).
 *
 * GET    /api/v1/orgs/:orgId/specs/:specId/overlaps                        specs.overlaps.list      specs.document.read
 * PUT    /api/v1/orgs/:orgId/specs/:specId/overlaps/:overlapId/agreement   specs.overlaps.agree     specs.document.edit
 * DELETE /api/v1/orgs/:orgId/specs/:specId/overlaps/:overlapId/agreement   specs.overlaps.withdraw  specs.document.edit
 *
 * A job looks for them after a change; what two specs share is worked out when it is read, so a spec that is finished,
 * canceled or deleted, or a link that is taken away, leaves the list at once. **We have agreed** quiets a pair until the
 * wording of a shared rule changes: `key` names the wordings, and an agreement on other ones than the server has answers
 * 409 `conflict` (`details.reason: 'wording_changed'`).
 *
 * `other` is null for a spec of another project that the caller may not see: they read that there is one, and which of
 * their own files it changes. While the kill switch `specs.overlaps` is off, every route here answers 403
 * `feature_disabled`, and nothing is looked for.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { RuleChangeActionSchema } from './specs-feature-rules.ts'

/** What two specs' changes of a rule say about each other (`@nexgile/spec-model/spec-overlaps`; a test keeps them equal). */
export const RULE_CHANGE_VERDICTS = ['contradict', 'differ', 'agree'] as const
export const OVERLAP_LEVELS = ['conflict', 'area'] as const

export const OVERLAP_LIMITS = {
  /** Specs listed; `total` counts them all. */
  listed: 50,
  /** Rules, features and files named of one pair; `counts` has them all. */
  named: 20,
  howChars: 1_000,
} as const

/** The other spec, for someone who may see its project. */
export const OverlapSpec = z.strictObject({
  id: Id,
  slug: z.string().max(64),
  title: z.string().max(200),
  /** Its project, when it is another one. */
  project: z.strictObject({ key: z.string().max(10), name: z.string().max(200) }).nullable(),
  /** Who made it; null for a person who was deleted. */
  createdBy: Id.nullable(),
  createdByName: z.string().max(200).nullable(),
  /** The phase it waits in; `approved` once every phase is, `quick` for a Quick Spec, which has no approvals. */
  phase: z.enum(['requirements', 'bugfix', 'design', 'tasks', 'approved', 'quick']),
})

/** What a criterion does to the shared rule. */
export const OverlapRuleChange = z.strictObject({ criterionId: z.string().max(32), action: RuleChangeActionSchema, wording: z.string().max(1_000) })

export const OverlapRule = z.strictObject({
  id: Id,
  ref: z.string().max(80).nullable(),
  text: z.string().max(4_000),
  feature: z.strictObject({ name: z.string().max(200), title: z.string().max(200) }),
  verdict: z.enum(RULE_CHANGE_VERDICTS),
  /** What this spec does to it, and what the other one does. */
  mine: z.array(OverlapRuleChange).max(OVERLAP_LIMITS.named),
  theirs: z.array(OverlapRuleChange).max(OVERLAP_LIMITS.named),
})

export const OverlapAgreement = z.strictObject({
  at: Timestamp,
  by: Id.nullable(),
  byName: z.string().max(200).nullable(),
  /** How, in their words; null for someone who may not see the other spec. */
  how: z.string().max(OVERLAP_LIMITS.howChars).nullable(),
  /** False once the wording of a shared rule changed after it: the pair is open again. */
  current: z.boolean(),
})

export const SpecOverlap = z.strictObject({
  id: Id,
  level: z.enum(OVERLAP_LEVELS),
  other: OverlapSpec.nullable(),
  /** The shared rules, the worst verdict first; empty for a shared area. */
  rules: z.array(OverlapRule).max(OVERLAP_LIMITS.named),
  features: z.array(z.strictObject({ name: z.string().max(200), title: z.string().max(200) })).max(OVERLAP_LIMITS.named),
  files: z.array(z.string().max(400)).max(OVERLAP_LIMITS.named),
  counts: z.strictObject({ rules: z.number().int().min(0), features: z.number().int().min(0), files: z.number().int().min(0) }),
  /** The wordings that an agreement is for. */
  key: z.string().regex(/^[0-9a-f]{64}$/),
  agreement: OverlapAgreement.nullable(),
})

/** The open specs that change the same: conflicts nobody agreed on first, then shared areas, then what was agreed. */
export const SpecOverlapList = z.strictObject({ specId: Id, items: z.array(SpecOverlap).max(OVERLAP_LIMITS.listed), total: z.number().int().min(0) })

export const AgreeOverlapBody = z.strictObject({
  /** How it was settled: who gives way, in which order, or why both can stand. */
  how: z.string().trim().min(1).max(OVERLAP_LIMITS.howChars),
  key: z.string().regex(/^[0-9a-f]{64}$/),
  /** What the person saw as agreed, null for nothing: 409 `conflict` with the reason `changed_meanwhile` and what stands there `now`, when somebody else said something else since. */
  was: z.strictObject({ how: z.string().max(10_000).nullable() }).optional(),
})

export type OverlapSpec = z.infer<typeof OverlapSpec>
export type OverlapRule = z.infer<typeof OverlapRule>
export type OverlapRuleChange = z.infer<typeof OverlapRuleChange>
export type SpecOverlap = z.infer<typeof SpecOverlap>
export type SpecOverlapList = z.infer<typeof SpecOverlapList>
export type AgreeOverlapBody = z.infer<typeof AgreeOverlapBody>

const SpecParams = z.strictObject({ orgId: Id, specId: Id })
const OverlapParams = z.strictObject({ orgId: Id, specId: Id, overlapId: Id })

export const SPECS_OVERLAP_ROUTES = {
  'specs.overlaps.list': defineRoute({
    id: 'specs.overlaps.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/overlaps',
    params: SpecParams,
    response: SpecOverlapList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.overlaps.agree': defineRoute({
    id: 'specs.overlaps.agree',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/specs/:specId/overlaps/:overlapId/agreement',
    params: OverlapParams,
    body: AgreeOverlapBody,
    response: SpecOverlap,
    auth: 'session',
    scope: 'org',
  }),
  'specs.overlaps.withdraw': defineRoute({
    id: 'specs.overlaps.withdraw',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/specs/:specId/overlaps/:overlapId/agreement',
    params: OverlapParams,
    response: SpecOverlap,
    auth: 'session',
    scope: 'org',
  }),
} as const
