/**
 * RUL-3: single rules of feature documents sent to people who know them. An editor sends the rules of some features to
 * one or more people; each finds them in their own queue, one at a time, and says whether the rule is right.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/rule-checks                   specs.ruleChecks.progress  specs.document.edit
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/rule-checks                   specs.ruleChecks.send      specs.document.edit
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/rule-checks/areas             specs.ruleChecks.areas     specs.document.edit
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/rule-checks/rules             specs.ruleChecks.rules     specs.document.edit
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/rule-checks/pass-on           specs.ruleChecks.passOn    specs.document.edit
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/rule-checks/mine              specs.ruleChecks.mine      specs.project.view
 * PUT  /api/v1/orgs/:orgId/spec-projects/:projectId/rule-checks/:checkId/answer   specs.ruleChecks.answer    specs.document.suggest, and the check is one's own
 *
 * One check is one rule and one person: the same rule sent to them again adds nothing, unless its words changed since
 * they answered (then it waits again). A rule that is confirmed is not sent and waits for nobody.
 *
 * The answers: **right** (the rule is confirmed in the person's name once `needed` people said so), **wrong** (with
 * `right`, what is right, a suggestion in the document in their name; when that is accepted, the new words are confirmed),
 * **unknown**, and **not_mine** (with `passTo`, the rule goes to that person). An answer names the words the person saw
 * (`text`): 409 `conflict` with `details.reason` `reworded` when the rule has others by now, `not_in_text` when its line
 * left the document. Answering again changes the answer; the earlier ones stay in the history. Two people whose answers
 * contradict each other make an open point (REG-1), and the rule is not confirmed.
 *
 * Refusals: 404 for a check of somebody else, 422 `limit_reached` (`rule_checks_waiting`, with who has how many), 403
 * `feature_disabled` while `specs.rule_checks` or `specs.rule_certainty` is off.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { FEATURE_RULE_LIMITS, FeatureRuleSectionSchema, RULE_CERTAINTIES, RuleCertaintyCounts } from './specs-feature-rules.ts'
import { SPECS_ROLES } from './specs.ts'

/** `waiting`, or what the person said: right, not right with what is, not right, they do not know, somebody else does. */
export const RULE_CHECK_STATES = ['waiting', 'confirmed', 'corrected', 'rejected', 'unknown', 'not_mine'] as const
export type RuleCheckState = (typeof RULE_CHECK_STATES)[number]
export const RULE_CHECK_ANSWERS = ['right', 'wrong', 'unknown', 'not_mine'] as const
export type RuleCheckAnswer = (typeof RULE_CHECK_ANSWERS)[number]
/** The rules of a feature that can be sent, by how far they can be relied on: a confirmed one needs no check. */
export const CHECKABLE_CERTAINTIES = ['read', 'concluded', 'observed', 'without_evidence'] as const satisfies readonly (typeof RULE_CERTAINTIES)[number][]

export const RULE_CHECK_LIMITS = {
  /** Rules of one send. */
  rulesPerSend: 2_000,
  /** Features one send names. */
  areasPerSend: 500,
  /** People each feature of one send goes to. */
  peoplePerArea: 10,
  /** Rules that wait for one person, in all projects of the organisation (422 `limit_reached`, `rule_checks_waiting`). */
  waitingPerPerson: 2_000,
  /** People who must say that a rule is right, at most. */
  needed: 2,
  /** Rules of one page of the queue, and of the sender's lists. */
  page: 100,
  /** Answers of one check that the sender's list shows, the newest. */
  answersShown: 10,
  /** People proposed for a feature. */
  proposed: 3,
  /** Samples that are named beside a person's queue. */
  samplesNamed: 20,
  /** Working days after which a person is reminded, once each. */
  remindAfterDays: [5, 10],
} as const

const L = RULE_CHECK_LIMITS
const RuleText = z.string().max(FEATURE_RULE_LIMITS.ruleChars)
const Count = z.number().int().min(0)

/** A person by name; null once their account was deleted. */
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
const Feature = z.strictObject({ id: Id, name: z.string().max(200), title: z.string().max(4_000) })

export const RuleCheckCounts = z.strictObject({ waiting: Count, confirmed: Count, corrected: Count, rejected: Count, unknown: Count, not_mine: Count })
export type RuleCheckCounts = z.infer<typeof RuleCheckCounts>

const Answered = z.strictObject({
  state: z.enum(['confirmed', 'corrected', 'rejected', 'unknown', 'not_mine']),
  at: Timestamp,
  /** The rule's words the answer is about. */
  wording: RuleText,
  /** For `corrected`: what is right, in the person's words. */
  right: RuleText.nullable(),
  /** Whether the person said that the code does it wrong too; null when nobody asked. */
  codeWrong: z.boolean().nullable(),
})

/** A rule as the person who is asked sees it. */
export const RuleCheck = z.strictObject({
  id: Id,
  rule: z.strictObject({ id: Id, ref: z.string().max(80).nullable(), text: RuleText, section: FeatureRuleSectionSchema, heading: z.string().max(200).nullable() }),
  feature: Feature,
  /** The rules next to it in the document, for context; null at the start and the end. */
  before: RuleText.nullable(),
  after: RuleText.nullable(),
  /** Why the agent concluded the rule, when no line of code says it. */
  concluded: z.string().max(1_000).nullable(),
  /** DBR-10: what was seen of it on a screen of a program whose source is lost. */
  observed: z.string().max(1_000).nullable(),
  /** How many places in the code are named for it: **Show the code** reads them (`specs.sources.list`). */
  code: Count,
  /** What changed since it was sent, or since the answer: the words it had, and whether its code changed. */
  changed: z.strictObject({ from: RuleText.nullable(), code: z.boolean() }).nullable(),
  sentBy: Person.nullable(),
  sentAt: Timestamp,
  /** Who said that this person knows. */
  passedBy: Person.nullable(),
  /**
   * RUL-7: they confirmed the rule, and its code changed: what the agent says instead (`suggestionId` in the document), or
   * that the rule is gone (`text` null), and why. `right` keeps the rule as it is; `wrong` with `text` takes the new words.
   */
  proposal: z.strictObject({ suggestionId: Id, text: RuleText.nullable(), why: z.string().max(1_000), confirmedAt: Timestamp.nullable() }).nullable(),
  /** Their answer; null while it waits. */
  answer: Answered.nullable(),
  /** The correction in the document, and what became of it. */
  suggestion: z.strictObject({ id: Id, status: z.enum(['pending', 'accepted', 'rejected', 'outdated', 'withdrawn']) }).nullable(),
  /** The number of the open point about answers that contradict each other. */
  openPoint: z.number().int().min(1).nullable(),
})
export type RuleCheck = z.infer<typeof RuleCheck>

const QueueCounts = z.strictObject({ waiting: Count, answered: Count })

export const MyRuleChecksQuery = z.strictObject({
  show: z.enum(['waiting', 'answered']).default('waiting'),
  limit: z.coerce.number().int().min(1).max(L.page).default(20),
  /** For `answered`: the page after this one (`nextCursor`). */
  cursor: z.string().max(200).optional(),
  /** For `waiting`: the check a person is reading comes first while it waits, wherever it is in the queue. When it is not in the answer, it waits no more. */
  first: Id.optional(),
})
/** OLD-5: rules of a sample wait for the person on the page of this old system: they are graded there, and are not in `counts`. */
export const RuleSampleWaiting = z.strictObject({ sampleId: Id, systemId: Id, systemName: z.string().max(200), waiting: z.number().int().min(1), /** Of so many that are to be graded in all. */ size: z.number().int().min(0).optional() })
export type RuleSampleWaiting = z.infer<typeof RuleSampleWaiting>
/** `waiting`: the first ones in the order of the Features page; `answered`: the newest first. */
export const MyRuleChecks = z.strictObject({ items: z.array(RuleCheck).max(L.page), nextCursor: z.string().max(200).nullable(), counts: QueueCounts, samples: z.array(RuleSampleWaiting).max(L.samplesNamed).default([]) })
export type MyRuleChecks = z.infer<typeof MyRuleChecks>

const OneLine = z
  .string()
  .max(FEATURE_RULE_LIMITS.ruleChars)
  .transform((s) => s.replace(/\s+/g, ' ').trim())
  .refine((s) => !/\p{Cc}/u.test(s), { message: 'must not contain control characters' })

export const AnswerRuleCheckBody = z.discriminatedUnion('answer', [
  /** `text`: the rule's words as the person saw them. */
  z.strictObject({ answer: z.literal('right'), text: RuleText }),
  z.strictObject({
    answer: z.literal('wrong'),
    text: RuleText,
    /** What is right, in their words; without it the rule is only said to be wrong. */
    right: OneLine.transform((s) => s || null)
      .nullable()
      .optional(),
    /** The code does it wrong too. */
    codeWrong: z.boolean().optional(),
  }),
  z.strictObject({ answer: z.literal('unknown') }),
  z.strictObject({
    answer: z.literal('not_mine'),
    /** Who knows: the rule goes to them. */
    passTo: Id.optional(),
  }),
])
export type AnswerRuleCheckBody = z.input<typeof AnswerRuleCheckBody>

export const AnsweredRuleCheck = z.strictObject({
  check: RuleCheck,
  counts: QueueCounts,
  /** Whether the rule is confirmed now: with `needed` 2, only after the second person. */
  confirmed: z.boolean(),
  /** Whom the rule went to. */
  passedTo: Person.nullable(),
  /**
   * Why a correction, which is kept with the answer, is not a suggestion in the document: `overlap` when another one
   * changes the same words already, `full` when the document has as many as it may. The same answer again tries again.
   * `code_wrong` (RUL-4): the code does it wrong too, so the document stays as it is, and `check.openPoint` is about what
   * is right (null when there could be none).
   */
  notSuggested: z.enum(['overlap', 'full', 'code_wrong']).nullable(),
})
export type AnsweredRuleCheck = z.infer<typeof AnsweredRuleCheck>

export const SendRuleChecksBody = z
  .strictObject({
    areas: z
      .array(
        z.strictObject({
          documentId: Id,
          personIds: z.array(Id).min(1).max(L.peoplePerArea),
          /** These rules only; without them, those of `states`. */
          ruleIds: z.array(Id).min(1).max(L.rulesPerSend).optional(),
        }),
      )
      .min(1)
      .max(L.areasPerSend),
    /** Which rules, by how far they can be relied on. */
    states: z.array(z.enum(CHECKABLE_CERTAINTIES)).min(1).max(CHECKABLE_CERTAINTIES.length).default([...CHECKABLE_CERTAINTIES]),
    /** How many people must say that each of these rules is right. */
    needed: z.number().int().min(1).max(L.needed).default(1),
  })
  .superRefine((b, ctx) => {
    const seen = new Set<string>()
    for (const [i, a] of b.areas.entries()) {
      if (seen.has(a.documentId)) ctx.addIssue({ code: 'custom', message: 'is in this list already', path: ['areas', i, 'documentId'] })
      seen.add(a.documentId)
      if (new Set(a.personIds).size < b.needed) ctx.addIssue({ code: 'custom', message: `needs ${b.needed} people who can say that a rule is right`, path: ['areas', i, 'personIds'] })
    }
  })
export type SendRuleChecksBody = z.input<typeof SendRuleChecksBody>

export const SentRuleChecks = z.strictObject({
  /** Rules that now wait for somebody they did not wait for before. */
  rules: Count,
  /** New checks (a rule and a person), and those that wait again because the rule has other words since the answer. */
  sent: Count,
  /** Checks that were there already: nothing was added. */
  there: Count,
  people: z.array(z.strictObject({ id: Id, sent: Count })).max(L.areasPerSend * L.peoplePerArea),
})
export type SentRuleChecks = z.infer<typeof SentRuleChecks>

/** Somebody rules can be sent to: who may suggest in the project. */
export const RuleCheckPerson = z.strictObject({ id: Id, name: z.string().max(200).nullable(), role: z.enum(SPECS_ROLES), waiting: Count })
export const RuleCheckArea = z.strictObject({
  feature: Feature,
  /** The feature it is under, and its level in the tree (1: at the top), in the order of the Features page. */
  parentId: Id.nullable(),
  level: z.number().int().min(1).max(20),
  /** Its rules by how far they can be relied on. */
  counts: RuleCertaintyCounts,
  /** Its rules that wait for somebody. */
  waiting: Count,
  /** Who may know: checked rules of it before, reviewed a spec that changed it, or decided its suggestions. */
  proposed: z.array(Id).max(L.proposed),
})
export type RuleCheckArea = z.infer<typeof RuleCheckArea>
export const RuleCheckAreas = z.strictObject({ areas: z.array(RuleCheckArea).max(5_000), people: z.array(RuleCheckPerson).max(10_000) })
export type RuleCheckAreas = z.infer<typeof RuleCheckAreas>

export const RuleCheckProgress = z.strictObject({
  /** Rules somebody was asked about, and how many of them are confirmed now. */
  rules: Count,
  confirmed: Count,
  counts: RuleCheckCounts,
  /** By person, the ones with the most waiting first. `id` null: accounts that were deleted. `active` false: they can no longer answer, and what waits for them is passed on. `isOutside`: somebody without an account, who answered in a table (EAS-6). */
  people: z.array(z.strictObject({ id: Id.nullable(), name: z.string().max(200).nullable(), active: z.boolean(), isOutside: z.boolean().optional(), counts: RuleCheckCounts })).max(10_000),
  areas: z.array(z.strictObject({ feature: Feature, rules: Count, confirmed: Count, counts: RuleCheckCounts })).max(5_000),
  /** Rules that need the sender: `nobody` who was asked can answer any more, `wrong` without what is right, `disagree`: answers that contradict each other, until their open point is decided. */
  attention: z.strictObject({ nobody: Count, wrong: Count, disagree: Count }),
})
export type RuleCheckProgress = z.infer<typeof RuleCheckProgress>

/** Whose rules: those the reader sent, or everybody's. */
const By = z.enum(['me', 'everyone']).default('everyone')
export const RuleCheckProgressQuery = z.strictObject({ by: By })

export const RULE_CHECK_LISTS = ['all', 'waiting', 'nobody', 'wrong', 'disagree'] as const
export const RuleCheckRulesQuery = z.strictObject({
  by: By,
  show: z.enum(RULE_CHECK_LISTS).default('all'),
  documentId: Id.optional(),
  /** Rules that were sent to this person; `deleted`: to an account that is gone. */
  personId: z.union([Id, z.literal('deleted')]).optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(50),
  cursor: z.string().max(200).optional(),
})

/** A rule with everybody who was asked, as the sender sees it. */
export const CheckedRule = z.strictObject({
  rule: z.strictObject({ id: Id, ref: z.string().max(80).nullable(), text: RuleText }),
  feature: Feature,
  confirmed: z.boolean(),
  needed: z.number().int().min(1).max(L.needed),
  openPoint: z.number().int().min(1).nullable(),
  /** The open point is decided or dismissed. */
  pointDecided: z.boolean().optional(),
  checks: z
    .array(
      z.strictObject({
        id: Id,
        person: Person.nullable(),
        /** EAS-6: somebody without an account answered in a table; `broughtBy` took it over here. */
        outside: z.strictObject({ name: z.string().max(100), broughtBy: Id.nullable() }).optional(),
        active: z.boolean(),
        state: z.enum(RULE_CHECK_STATES),
        /** False: nobody answered, and nobody has to any more, because somebody else confirmed the rule. */
        waits: z.boolean().optional(),
        sentAt: Timestamp,
        /** The answer is about other words than the rule has now. */
        earlierWording: z.boolean(),
        passedBy: Person.nullable(),
        suggestionId: Id.nullable(),
        /** The answers, the newest first. */
        answers: z.array(Answered).max(L.answersShown),
      }),
    )
    .max(200),
})
export type CheckedRule = z.infer<typeof CheckedRule>
export const CheckedRuleList = z.strictObject({ items: z.array(CheckedRule).max(L.page), nextCursor: z.string().max(200).nullable(), total: Count })
export type CheckedRuleList = z.infer<typeof CheckedRuleList>

/** Moves what waits for one person to another one, or takes it back. */
export const PassOnRuleChecksBody = z
  .strictObject({
    /** Null: accounts that were deleted. */
    from: Id.nullable(),
    /** Null: nobody; the rules no longer wait. */
    to: Id.nullable(),
    /** Only the rules of this feature. */
    documentId: Id.optional(),
  })
  .refine((b) => b.from === null || b.from !== b.to, { message: 'must be somebody else', path: ['to'] })
export type PassOnRuleChecksBody = z.infer<typeof PassOnRuleChecksBody>
/** `moved`: rules that wait for the other person now, or for nobody; `there`: rules they had already. */
export const PassedOnRuleChecks = z.strictObject({ moved: Count, there: Count })
export type PassedOnRuleChecks = z.infer<typeof PassedOnRuleChecks>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const BASE = '/api/v1/orgs/:orgId/spec-projects/:projectId/rule-checks' as const

export const SPECS_RULE_CHECK_ROUTES = {
  'specs.ruleChecks.progress': defineRoute({ id: 'specs.ruleChecks.progress', method: 'GET', path: BASE, params: ProjectParams, query: RuleCheckProgressQuery, response: RuleCheckProgress, auth: 'session', scope: 'org' }),
  'specs.ruleChecks.send': defineRoute({ id: 'specs.ruleChecks.send', method: 'POST', path: BASE, params: ProjectParams, body: SendRuleChecksBody, response: SentRuleChecks, auth: 'session', scope: 'org' }),
  'specs.ruleChecks.areas': defineRoute({ id: 'specs.ruleChecks.areas', method: 'GET', path: `${BASE}/areas`, params: ProjectParams, response: RuleCheckAreas, auth: 'session', scope: 'org' }),
  'specs.ruleChecks.rules': defineRoute({ id: 'specs.ruleChecks.rules', method: 'GET', path: `${BASE}/rules`, params: ProjectParams, query: RuleCheckRulesQuery, response: CheckedRuleList, auth: 'session', scope: 'org' }),
  'specs.ruleChecks.passOn': defineRoute({ id: 'specs.ruleChecks.passOn', method: 'POST', path: `${BASE}/pass-on`, params: ProjectParams, body: PassOnRuleChecksBody, response: PassedOnRuleChecks, auth: 'session', scope: 'org' }),
  'specs.ruleChecks.mine': defineRoute({ id: 'specs.ruleChecks.mine', method: 'GET', path: `${BASE}/mine`, params: ProjectParams, query: MyRuleChecksQuery, response: MyRuleChecks, auth: 'session', scope: 'org' }),
  'specs.ruleChecks.answer': defineRoute({
    id: 'specs.ruleChecks.answer',
    method: 'PUT',
    path: `${BASE}/:checkId/answer`,
    params: ProjectParams.extend({ checkId: Id }),
    body: AnswerRuleCheckBody,
    response: AnsweredRuleCheck,
    auth: 'session',
    scope: 'org',
  }),
} as const
