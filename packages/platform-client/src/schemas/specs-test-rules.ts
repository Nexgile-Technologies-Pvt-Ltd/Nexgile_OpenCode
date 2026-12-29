/**
 * Which rules of the project's feature documents a test case checks (DBR-7, #1018; docs/specs/tests.md, "Cases and rules").
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases/rule-links             specs.testCaseRules.list     tests.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases/rule-links/decisions   specs.testCaseRules.decide   tests.write
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases/rules                  specs.testCaseRules.find     tests.read
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId/rules                                   specs.testCaseRules.ofCase   tests.read
 * PUT    /api/v1/orgs/:orgId/test-cases/:caseId/rules/:ruleId                           specs.testCaseRules.link     tests.write
 * DELETE /api/v1/orgs/:orgId/test-cases/:caseId/rules/:ruleId                           specs.testCaseRules.unlink   tests.write
 *
 * The agent proposes links (`propose_test_links`), each with a reason; they wait until a person accepts or declines them, many at
 * once. A declined one is kept, so that it is not proposed again. A person links a rule at once. For a rule with a limit a
 * link may say which side of it the case tests, and a link whose rule says something else since says so (RUL-8). Kill switch
 * `specs.test_case_rules`; a limit needs `specs.rule_tests` too.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { RULE_TEST_LIMITS, TEST_LIMIT_SIDES } from './specs-rule-tests.ts'

export const TEST_RULE_LIMITS = {
  /** Links of a case that are accepted or wait. */
  rulesPerCase: 20,
  /** Links one answer lists, and one call decides. */
  listed: 200,
  decide: 200,
  /** Features the page counts. */
  features: 500,
  /** Rules a search answers. */
  found: 50,
  queryChars: 200,
  reasonChars: 500,
  /** A rule's words in a list; longer ones end in `…`. */
  textChars: 500,
} as const
const L = TEST_RULE_LIMITS

const Count = z.number().int().min(0)
const Title = z.string().max(2000)

/** A rule as a link shows it. */
export const TestRule = z.strictObject({
  id: Id,
  documentId: Id,
  /** The title of its feature document, and its name, as in its address. */
  feature: Title,
  featureName: z.string().max(200),
  /** `REQ-BIL-014`; null for a rule without an id. */
  ref: z.string().max(200).nullable(),
  text: z.string().max(L.textChars * 2 + 2),
  /** The document does not have it any more. */
  gone: z.boolean(),
})
export type TestRule = z.infer<typeof TestRule>

export const TEST_RULE_LINK_STATUSES = ['proposed', 'accepted'] as const
export const TestRuleLink = z.strictObject({
  id: Id,
  status: z.enum(TEST_RULE_LINK_STATUSES),
  rule: TestRule,
  /** Why the agent thinks so; null for a link a person made. */
  reason: z.string().max(L.reasonChars * 2).nullable(),
  /** RUL-8: the limit of the rule that the case tests, as the rule writes it, and its side of it; both null for the rule as a whole. */
  limit: z.string().max(RULE_TEST_LIMITS.limitChars).nullable(),
  side: z.enum(TEST_LIMIT_SIDES).nullable(),
  /** RUL-8: the rule says something else than when the link was made or last looked at. */
  changed: z.boolean(),
  createdAt: Timestamp,
})
export type TestRuleLink = z.infer<typeof TestRuleLink>

/** The links of one case: the accepted ones first, each by feature and place. */
export const CaseRules = z.strictObject({ items: z.array(TestRuleLink).max(L.rulesPerCase) })
export type CaseRules = z.infer<typeof CaseRules>

/** A link that waits, with the case it is about. */
export const ProposedTestRuleLink = TestRuleLink.extend({
  case: z.strictObject({
    id: Id,
    number: z.number().int().min(1),
    title: z.string().max(2000),
    /** Its key in the tool it was imported from. */
    originKey: z.string().max(800).nullable(),
  }),
})
export type ProposedTestRuleLink = z.infer<typeof ProposedTestRuleLink>

export const TestRuleLinksQuery = z.strictObject({
  /** Only links to rules of this feature document. */
  documentId: Id.optional(),
})

export const TestRuleLinkList = z.strictObject({
  /** The links that wait, by feature, place of the rule and number of the case: the first 200. */
  items: z.array(ProposedTestRuleLink).max(L.listed),
  /** All that wait, for the feature asked for. */
  total: Count,
  /** Each feature with a link that waits or is accepted. `name`: its short name, which no other document of the project has. */
  features: z.array(z.strictObject({ documentId: Id, title: Title, name: z.string().max(200).optional(), proposed: Count, accepted: Count })).max(L.features),
  counts: z.strictObject({
    proposed: Count,
    accepted: Count,
    /** Cases of the project, and those of them that no rule and no acceptance criterion is linked to or proposed for. */
    cases: Count,
    withoutRule: Count,
  }),
  /** Whether the caller may decide and link. */
  mayDecide: z.boolean(),
})
export type TestRuleLinkList = z.infer<typeof TestRuleLinkList>

export const DecideTestRuleLinksBody = z.strictObject({ decision: z.enum(['accept', 'decline']), linkIds: z.array(Id).min(1).max(L.decide) })
export type DecideTestRuleLinksBody = z.infer<typeof DecideTestRuleLinksBody>
/** `skipped`: somebody else decided them meanwhile, or the case or the rule is gone. */
export const DecideTestRuleLinksResult = z.strictObject({ decided: Count, skipped: Count })
export type DecideTestRuleLinksResult = z.infer<typeof DecideTestRuleLinksResult>

/** RUL-8: what the link says besides; without it a new link is to the rule as a whole, and one that is there stays as it is. */
export const LinkTestRuleBody = z
  .strictObject({
    /** A limit of the rule as the rule writes it, with the side of it that the case tests; null for the rule as a whole. */
    limit: z.string().trim().min(1).max(RULE_TEST_LIMITS.limitChars).nullable().optional(),
    side: z.enum(TEST_LIMIT_SIDES).optional(),
    /** The rule says something else since, and the person looked: the case tests what it says now. */
    fits: z.literal(true).optional(),
  })
  .refine((b) => (typeof b.limit === 'string') === (b.side !== undefined), { message: 'must give a limit with its side' })
export type LinkTestRuleBody = z.infer<typeof LinkTestRuleBody>

export const FindTestRulesQuery = z.strictObject({ q: z.string().trim().min(1).max(L.queryChars) })
export const FoundTestRules = z.strictObject({ items: z.array(TestRule).max(L.found), isMore: z.boolean() })
export type FoundTestRules = z.infer<typeof FoundTestRules>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const CaseParams = z.strictObject({ orgId: Id, caseId: Id })
const RuleParams = z.strictObject({ orgId: Id, caseId: Id, ruleId: Id })
const OF_PROJECT = '/api/v1/orgs/:orgId/spec-projects/:projectId/test-cases'
const OF_CASE = '/api/v1/orgs/:orgId/test-cases/:caseId/rules'

export const SPECS_TEST_RULE_ROUTES = {
  'specs.testCaseRules.list': defineRoute({
    id: 'specs.testCaseRules.list',
    method: 'GET',
    path: `${OF_PROJECT}/rule-links`,
    params: ProjectParams,
    query: TestRuleLinksQuery,
    response: TestRuleLinkList,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testCaseRules.decide': defineRoute({
    id: 'specs.testCaseRules.decide',
    method: 'POST',
    path: `${OF_PROJECT}/rule-links/decisions`,
    params: ProjectParams,
    body: DecideTestRuleLinksBody,
    response: DecideTestRuleLinksResult,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
  'specs.testCaseRules.find': defineRoute({
    id: 'specs.testCaseRules.find',
    method: 'GET',
    path: `${OF_PROJECT}/rules`,
    params: ProjectParams,
    query: FindTestRulesQuery,
    response: FoundTestRules,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testCaseRules.ofCase': defineRoute({
    id: 'specs.testCaseRules.ofCase',
    method: 'GET',
    path: OF_CASE,
    params: CaseParams,
    response: CaseRules,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testCaseRules.link': defineRoute({
    id: 'specs.testCaseRules.link',
    method: 'PUT',
    path: `${OF_CASE}/:ruleId`,
    params: RuleParams,
    body: LinkTestRuleBody.optional(),
    response: CaseRules,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
  'specs.testCaseRules.unlink': defineRoute({
    id: 'specs.testCaseRules.unlink',
    method: 'DELETE',
    path: `${OF_CASE}/:ruleId`,
    params: RuleParams,
    response: CaseRules,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
} as const
