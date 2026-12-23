/**
 * RUL-1: **Number the rules** of a feature document: an id (`REQ-BIL-014`) for every line of its **Requirements** and
 * **Behaviour and rules** that has none, as one suggestion that a person accepts or rejects.
 *
 * POST /api/v1/orgs/:orgId/documents/:documentId/rule-ids   specs.ruleIds.create   specs.document.suggest
 *
 * The platform gives the numbers: none twice in a project, also when two people press at once. `numbered: 0` with no
 * suggestion: every rule has an id, or its id waits in a suggestion (`waiting`: how many). A document that is not a
 * feature answers 409 `conflict` (`details.reason: 'not_feature'`). Kill switch `specs.rule_evidence`: 403
 * `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { Suggestion } from './specs-suggestions.ts'

export const NumberedRules = z.strictObject({
  suggestion: Suggestion.nullable(),
  /** Rules that the suggestion gives an id. */
  numbered: z.number().int().nonnegative(),
  /** Rules whose id waits in another suggestion. */
  waiting: z.number().int().nonnegative(),
})
export type NumberedRules = z.infer<typeof NumberedRules>

export const SPECS_RULE_ID_ROUTES = {
  'specs.ruleIds.create': defineRoute({
    id: 'specs.ruleIds.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/rule-ids',
    params: z.strictObject({ orgId: Id, documentId: Id }),
    response: NumberedRules,
    auth: 'session',
    scope: 'org',
  }),
} as const
