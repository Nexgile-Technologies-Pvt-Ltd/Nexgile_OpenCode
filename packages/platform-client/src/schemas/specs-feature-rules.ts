/**
 * The rules of feature documents and what specs do to them (IMP-3): each line of a feature's **Requirements** and
 * **Behaviour and rules** is a rule (`@nexgile/spec-model/feature-rules`), with where it stands: live, changing with an
 * open spec, or retired. A criterion of a spec can say which rule of a feature it changes, replaces or removes.
 *
 * GET    /api/v1/orgs/:orgId/documents/:documentId/rules            specs.featureRules.list   specs.document.read
 * PUT    /api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/confirmation   specs.featureRules.confirm     specs.document.edit, or who could edit the document were it not approved
 * DELETE /api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/confirmation   specs.featureRules.unconfirm   the same
 * GET    /api/v1/orgs/:orgId/specs/:specId/rule-changes             specs.ruleChanges.list    specs.document.read
 * POST   /api/v1/orgs/:orgId/specs/:specId/rule-changes             specs.ruleChanges.create  specs.document.edit
 * PATCH  /api/v1/orgs/:orgId/specs/:specId/rule-changes/:changeId   specs.ruleChanges.update  specs.document.edit
 * DELETE /api/v1/orgs/:orgId/specs/:specId/rule-changes/:changeId   specs.ruleChanges.delete  specs.document.edit
 *
 * Nobody types a state: `planned`, `in_work`, `finished` and `canceled` are worked out from the spec's workflow and
 * work items when they are read, and a rule's new words count as live once the finished spec's suggestion was accepted
 * (its words are in the document). `rules` on a document that is not a feature answers 409 `conflict`
 * (`details.reason: 'not_feature'`); someone with only a share of the feature gets 404. A link names a criterion the
 * spec's requirements or bugfix document has (400 otherwise) and a rule in the text of a feature the spec changes (404
 * otherwise); the same criterion and rule again answers the link there is. The agent's links are `proposed` until a
 * person accepts them (PATCH `status: 'active'`) and count for nothing before. While the kill switch
 * `specs.rule_states` is off, every route here answers 403 `feature_disabled`.
 *
 * DPH-1: a requirement in full depth is one rule for its title (`kind: 'requirement'`) and one for each criterion (`kind: 'criterion'`,
 * `requirementId`). The criteria say what holds, so the title of a requirement that has some is not counted, confirmed, checked or tested
 * (`hasCriteria`; confirming it answers 409 `conflict` with `details.reason` `has_criteria`).
 *
 * RUL-2: each rule in the text also says how far it can be relied on (`certainty`): read in the code, concluded by the
 * agent, confirmed by a person, or without evidence, and the list counts them. Only a signed-in person confirms a rule:
 * no API token (these routes take none), no automation and no agent does. A confirmation is of the words the person saw
 * (`text`): 409 `conflict` with `details.reason` `reworded` when the rule has others by now, `not_in_text` when its line
 * left the document. While the kill switch `specs.rule_certainty` is off, `certainty` is null everywhere and the two
 * routes answer 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { AgentPrice } from './specs-agent-price.ts'
import { CODE_TODAY_LIMITS, CodeToday } from './specs-code-today.ts'
import { OLD_SPEC_DIFFERENCE_KINDS } from './specs-old-differences.ts'
import { RULE_FIX_STAGES, RULE_VERDICTS, RULE_WORDS_CHARS } from './specs-open-point-kinds.ts'
import { FeatureRuleTests } from './specs-rule-tests.ts'
import { RuleCodeCheck } from './specs-rule-verdicts.ts'
import { REQUIREMENT_SOURCE_LIMITS } from './specs-sources.ts'

/** The two sections whose lines are rules, what a criterion does to one, and where a spec stands (`@nexgile/spec-model/feature-rules`; a test keeps them equal). */
export const FEATURE_RULE_SECTIONS = ['requirements', 'behaviour'] as const
export const RULE_CHANGE_ACTIONS = ['change', 'replace', 'remove'] as const
export const SPEC_RULE_STATES = ['planned', 'in_work', 'finished', 'canceled'] as const
/** DPH-1: the two levels of a requirement in full depth (`FEATURE_RULE_KINDS`; the same test). */
export const REQUIREMENT_FORM_KINDS = ['requirement', 'criterion'] as const
/** RUL-2: how far a rule can be relied on (`@nexgile/spec-model/rule-certainty`; the same test). */
export const RULE_CERTAINTIES = ['read', 'concluded', 'observed', 'confirmed', 'without_evidence'] as const
/** The states an agent gives a rule: only a person confirms one. */
export const AGENT_RULE_CERTAINTIES = ['read', 'concluded'] as const

export const FEATURE_RULE_LIMITS = {
  /** Rules read of one feature document (`MAX_FEATURE_RULES`). */
  perFeature: 2_000,
  /** The longest text of a rule (`FEATURE_RULE_MAX_CHARS`). */
  ruleChars: RULE_WORDS_CHARS,
  /** Retired rules listed, newest first. */
  retiredListed: 500,
  /** Links from the criteria of one spec to rules (422 `limit_reached`, `rule_changes_per_spec`). */
  changesPerSpec: 200,
  reasonChars: 1_000,
  /** RUL-2: the sentence that says why the agent concluded a rule (`RULE_REASON_MAX_CHARS`). */
  conclusionChars: 300,
} as const

export const FeatureRuleSectionSchema = z.enum(FEATURE_RULE_SECTIONS)
export const RuleChangeActionSchema = z.enum(RULE_CHANGE_ACTIONS)
export const SpecRuleStateSchema = z.enum(SPEC_RULE_STATES)

/** A spec as a rule names it. */
export const RuleSpec = z.strictObject({ id: Id, slug: z.string().max(64), title: z.string().max(200) })

const RuleText = z.string().max(FEATURE_RULE_LIMITS.ruleChars)
const CriterionId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/)

/** An open (or finished, not yet taken over) change of one rule by one criterion. */
export const FeatureRuleChange = z.strictObject({
  id: Id,
  spec: RuleSpec,
  /** `finished`: the spec is, and its words are not in this text yet (its suggestion waits, or was rejected). */
  state: z.enum(['planned', 'in_work', 'finished']),
  action: RuleChangeActionSchema,
  criterionId: CriterionId,
  /** The criterion's words now; null when the spec no longer has it. */
  wording: z.string().max(4_000).nullable(),
  reason: z.string().max(FEATURE_RULE_LIMITS.reasonChars).nullable(),
})

export const FEATURE_RULE_STATES = ['live', 'changing', 'retired'] as const

/** RUL-2: a person said that a rule is right. */
export const RuleConfirmation = z.strictObject({
  at: Timestamp,
  /** Who; null once their account was deleted, and for somebody of another organisation (an import). */
  by: Id.nullable(),
  byName: z.string().max(200).nullable(),
  /** EAS-6: somebody without an account said so in a table, and `by` took it over here. */
  expert: z.string().max(100).optional(),
  /** The words they confirmed. */
  text: RuleText,
  /** Whether the rule still has these words (spaces and case do not count): only then it is `confirmed`. */
  current: z.boolean(),
})

/** RUL-2: how far a rule can be relied on, and why. */
export const FeatureRuleCertainty = z.strictObject({
  state: z.enum(RULE_CERTAINTIES),
  /** For `concluded`: why, in the agent's words. For `observed`: what was seen on the screen. */
  reason: z.string().max(REQUIREMENT_SOURCE_LIMITS.quoteChars).nullable(),
  confirmation: RuleConfirmation.nullable(),
  /** The lines of code named for the rule. */
  evidence: z.strictObject({
    /** All of them. */
    pieces: z.number().int().min(0),
    /** Not compared with the file yet: the host did not answer. Until then they show nothing. */
    unchecked: z.number().int().min(0),
    /** A push changed them or took them away since they were read. */
    changed: z.number().int().min(0),
    /** Named for other words than the rule has now: they show nothing of these. */
    earlierWording: z.number().int().min(0),
    /** DBR-7: of `pieces`, those that stand in a test. All of them: no routine is named, only what a test expects. Absent from a server before DBR-7. */
    tests: z.number().int().min(0).optional(),
    /** Of `tests`, those of a test that is switched off: they show nothing. */
    testsOff: z.number().int().min(0).optional(),
    /** The rule's words of now rest on tests alone: lines of the code that were named for an earlier wording do not count. Absent from an older server. */
    onlyTests: z.boolean().optional(),
    /** QAL-2: what the rule said when the lines were named, while none are named for the words it has now: what the code still does. Absent from an older server. */
    readText: RuleText.nullable().optional(),
    /** DPH-4: how many files, tickets, answers and other sources that are no code are named for it. Absent for none, while `specs.full_depth` is off, and from an older server. */
    told: z.number().int().min(1).optional(),
  }),
})


/** RUL-2: how many rules are in each state. */
export const RuleCertaintyCounts = z.strictObject({
  read: z.number().int().min(0),
  concluded: z.number().int().min(0),
  /** DBR-10: seen on a screen of a program whose source is lost. */
  observed: z.number().int().min(0),
  confirmed: z.number().int().min(0),
  withoutEvidence: z.number().int().min(0),
})

/** RUL-4: the open point about a rule that looks wrong, as a mark beside the rule says it. */
export const FeatureRuleDecision = z.strictObject({
  /** `OP-<point>`. */
  point: z.number().int().min(1),
  /** Null: nobody said anything yet. `unknown`: somebody finds out. */
  verdict: z.enum(RULE_VERDICTS).nullable(),
  /** Of `keep` and `fix`: why, and who said so when. */
  reason: z.string().max(8_000).nullable(),
  byName: z.string().max(200).nullable(),
  at: Timestamp.nullable(),
  /** Of `keep`: the rule's words or its lines of code are other ones since. */
  changed: z.boolean(),
  /** Of `fix`: what is right, what it waits for and the bug's number. */
  right: z.string().max(8_000).nullable(),
  stage: z.enum(RULE_FIX_STAGES).nullable(),
  bug: z.number().int().min(1).nullable(),
})
export type FeatureRuleDecision = z.infer<typeof FeatureRuleDecision>

/** QAL-2: the code does something else than the rule says, and a person said that the code is wrong. */
export const FeatureRuleCodeWrong = z.strictObject({
  /** The number of the difference. */
  difference: z.number().int().min(1),
  /** The work item that changes the code (`SHOP-12`); null while there is none. */
  item: z.string().max(40).nullable(),
  byName: z.string().max(200).nullable(),
  at: Timestamp.nullable(),
})
export type FeatureRuleCodeWrong = z.infer<typeof FeatureRuleCodeWrong>

export const FeatureRuleView = z.strictObject({
  id: Id,
  /** Its stable id when its line has one (`REQ-BIL-014`). */
  ref: z.string().max(80).nullable(),
  text: RuleText,
  section: FeatureRuleSectionSchema,
  heading: z.string().max(200).nullable(),
  /** DPH-1: `requirement`: the title of a requirement in full depth; `criterion`: one of its numbered criteria, whose `ref` is its number (`AC-MAT-001.2`). Absent for a rule of one line, and from an older server. */
  kind: z.enum(REQUIREMENT_FORM_KINDS).optional(),
  /** Of a criterion: the requirement it belongs to. */
  requirementId: Id.optional(),
  /** Of a requirement whose criteria say what holds: its title is not counted, confirmed, checked or tested by itself. Absent for any other. */
  hasCriteria: z.literal(true).optional(),
  state: z.enum(FEATURE_RULE_STATES),
  /** Whether its line is in the document's text now. */
  inText: z.boolean(),
  /** RUL-2: null for a rule that is not in the text, and while `specs.rule_certainty` is off. */
  certainty: FeatureRuleCertainty.nullable(),
  /** RUL-4: what a person decided about it, or that it is in question; null without either, and while `specs.rule_decisions` is off. */
  decision: FeatureRuleDecision.nullable(),
  /** Until the code changed; absent for any other rule, for who is not of the project, and while `specs.drift_differences` is off. */
  codeWrong: FeatureRuleCodeWrong.optional(),
  /** QAL-2: what is known of the code of today where it does something else than the rule says; absent when nothing is, for who is not of the project, and while `specs.drift_differences` is off. */
  codeToday: z.array(CodeToday).min(1).max(CODE_TODAY_LIMITS.reasons).optional(),
  /** RUL-8: the cases that test it, and what the system that runs today showed; null while `specs.rule_tests` is off. */
  tests: FeatureRuleTests.nullable(),
  /** OLD-3: what an agent said that read these words beside the code they rest on; absent for a rule that none read, and while `specs.rule_verdicts` is off. */
  codeCheck: RuleCodeCheck.optional(),
  /** OLD-4: how an old handbook differs from it, or that one has it too; absent for a rule that was looked for in none (`specs.oldSpecs.ofRule` has the words). */
  handbook: z.enum([...OLD_SPEC_DIFFERENCE_KINDS, 'same']).optional(),
  /** When the finished spec that gave it these words was finished; null for a rule no spec changed. */
  liveSince: Timestamp.nullable(),
  /** That spec; null as well once it was deleted. */
  liveSpec: RuleSpec.nullable(),
  /** What open specs do to it, oldest link first. */
  changes: z.array(FeatureRuleChange).max(FEATURE_RULE_LIMITS.changesPerSpec),
  /** For `retired`: when its line left the text with a finished spec, why, and what stands in its place. */
  retired: z
    .strictObject({
      at: Timestamp,
      reason: z.string().max(FEATURE_RULE_LIMITS.reasonChars).nullable(),
      spec: RuleSpec.nullable(),
      replacedBy: z.strictObject({ id: Id, ref: z.string().max(80).nullable(), text: RuleText }).nullable(),
    })
    .nullable(),
})

export const FeatureRuleList = z.strictObject({
  documentId: Id,
  /** The rules in the text, in its order, then those that left it: changing ones, then retired ones, newest first. */
  items: z.array(FeatureRuleView).max(FEATURE_RULE_LIMITS.perFeature + FEATURE_RULE_LIMITS.retiredListed * 2),
  counts: z.strictObject({
    live: z.number().int().min(0),
    changing: z.number().int().min(0),
    retired: z.number().int().min(0),
    /** DPH-1: requirements in full depth in the text, and their criteria. `live` and `changing` count the criteria, not the titles of requirements that have some. Absent for a text without any, and from an older server. */
    requirements: z.number().int().min(0).optional(),
    criteria: z.number().int().min(0).optional(),
  }),
  /** RUL-2: of the rules in the text; null while `specs.rule_certainty` is off. */
  certainty: RuleCertaintyCounts.nullable(),
  /** #2231: the project has no code, and nobody read or saw any rule of this feature: that no code is named for a rule says nothing here. Absent for any other, while `specs.rule_certainty` is off, and from an older server. */
  withoutCode: z.literal(true).optional(),
  /** DBR-3.2: what the agent's answer to one **Why?** costs, in US dollars; only for who may ask. */
  whyPrice: AgentPrice.optional(),
})

/** RUL-2: the rule's words as the person saw them when they said that it is right. */
export const ConfirmRuleBody = z.strictObject({ text: RuleText })

/** What a confirmation, or taking one back, came to. */
export const ConfirmedRule = z.strictObject({ ruleId: Id, certainty: FeatureRuleCertainty, counts: RuleCertaintyCounts })

export const RULE_CHANGE_STATUSES = ['proposed', 'active'] as const

/** What one criterion of a spec does to one rule. */
export const SpecRuleChange = z.strictObject({
  id: Id,
  /** The criterion as the document numbers it now; the link follows its sentence when the document is renumbered. */
  criterionId: CriterionId,
  /** The criterion's words now (for a proposal, those of the draft); null when the spec no longer has it. */
  wording: z.string().max(4_000).nullable(),
  action: RuleChangeActionSchema,
  reason: z.string().max(FEATURE_RULE_LIMITS.reasonChars).nullable(),
  /** `proposed`: the agent's, waiting for a person. */
  status: z.enum(RULE_CHANGE_STATUSES),
  rule: z.strictObject({ id: Id, ref: z.string().max(80).nullable(), text: RuleText, section: FeatureRuleSectionSchema, inText: z.boolean() }),
  feature: z.strictObject({ id: Id, name: z.string().max(64), title: z.string().max(200) }),
  /** When the finished spec's change was in the feature's text; null until then. */
  landedAt: Timestamp.nullable(),
  source: z.enum(['person', 'agent', 'automation', 'mcp', 'api']),
  createdBy: Id.nullable(),
  createdAt: Timestamp,
})

export const SpecRuleChangeList = z.strictObject({
  specId: Id,
  /** Where every rule of this spec stands. */
  state: SpecRuleStateSchema,
  finishedAt: Timestamp.nullable(),
  /** The spec's criteria, in the order of its document. */
  criteria: z.array(z.strictObject({ id: CriterionId, text: z.string().max(4_000) })).max(2_000),
  items: z.array(SpecRuleChange).max(FEATURE_RULE_LIMITS.changesPerSpec * 2),
})

const Reason = z
  .string()
  .trim()
  .max(FEATURE_RULE_LIMITS.reasonChars)
  .transform((s) => s || null)

export const CreateRuleChangeBody = z
  .strictObject({
    criterionId: CriterionId,
    ruleId: Id,
    action: RuleChangeActionSchema,
    /** Why; needed for `remove`, whose rule leaves the text and is listed with it. */
    reason: Reason.nullable().optional(),
  })
  .refine((b) => b.action !== 'remove' || Boolean(b.reason), { path: ['reason'], message: 'is needed when a rule is removed' })

export const UpdateRuleChangeBody = z
  .strictObject({
    action: RuleChangeActionSchema.optional(),
    reason: Reason.nullable().optional(),
    /** Accept the agent's proposal. */
    status: z.literal('active').optional(),
    /** What the person saw of what they change. When somebody else has written something else there since, nothing happens: 409 `changed_meanwhile`, with what stands there `now`. */
    was: z.strictObject({ action: RuleChangeActionSchema.optional(), reason: z.string().max(FEATURE_RULE_LIMITS.reasonChars * 4).nullable().optional() }).optional(),
  })
  .refine((b) => b.action !== undefined || b.reason !== undefined || b.status !== undefined, { message: 'give at least one of action, reason and status' })

export type RuleSpec = z.infer<typeof RuleSpec>
export type FeatureRuleChange = z.infer<typeof FeatureRuleChange>
export type FeatureRuleView = z.infer<typeof FeatureRuleView>
export type FeatureRuleList = z.infer<typeof FeatureRuleList>
export type SpecRuleChange = z.infer<typeof SpecRuleChange>
export type SpecRuleChangeList = z.infer<typeof SpecRuleChangeList>
export type CreateRuleChangeBody = z.infer<typeof CreateRuleChangeBody>
export type UpdateRuleChangeBody = z.infer<typeof UpdateRuleChangeBody>
export type RuleConfirmation = z.infer<typeof RuleConfirmation>
export type FeatureRuleCertainty = z.infer<typeof FeatureRuleCertainty>
export type RuleCertaintyCounts = z.infer<typeof RuleCertaintyCounts>
export type ConfirmRuleBody = z.infer<typeof ConfirmRuleBody>
export type ConfirmedRule = z.infer<typeof ConfirmedRule>

const SpecParams = z.strictObject({ orgId: Id, specId: Id })
const ChangeParams = z.strictObject({ orgId: Id, specId: Id, changeId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const RuleParams = z.strictObject({ orgId: Id, documentId: Id, ruleId: Id })

export const SPECS_FEATURE_RULE_ROUTES = {
  'specs.featureRules.list': defineRoute({
    id: 'specs.featureRules.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/rules',
    params: DocumentParams,
    response: FeatureRuleList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.featureRules.confirm': defineRoute({
    id: 'specs.featureRules.confirm',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/confirmation',
    params: RuleParams,
    body: ConfirmRuleBody,
    response: ConfirmedRule,
    auth: 'session',
    scope: 'org',
  }),
  'specs.featureRules.unconfirm': defineRoute({
    id: 'specs.featureRules.unconfirm',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/documents/:documentId/rules/:ruleId/confirmation',
    params: RuleParams,
    response: ConfirmedRule,
    auth: 'session',
    scope: 'org',
  }),
  'specs.ruleChanges.list': defineRoute({
    id: 'specs.ruleChanges.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/rule-changes',
    params: SpecParams,
    response: SpecRuleChangeList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.ruleChanges.create': defineRoute({
    id: 'specs.ruleChanges.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/rule-changes',
    params: SpecParams,
    body: CreateRuleChangeBody,
    response: SpecRuleChange,
    auth: 'session',
    scope: 'org',
  }),
  'specs.ruleChanges.update': defineRoute({
    id: 'specs.ruleChanges.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/specs/:specId/rule-changes/:changeId',
    params: ChangeParams,
    body: UpdateRuleChangeBody,
    response: SpecRuleChange,
    auth: 'session',
    scope: 'org',
  }),
  'specs.ruleChanges.delete': defineRoute({
    id: 'specs.ruleChanges.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/specs/:specId/rule-changes/:changeId',
    params: ChangeParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
