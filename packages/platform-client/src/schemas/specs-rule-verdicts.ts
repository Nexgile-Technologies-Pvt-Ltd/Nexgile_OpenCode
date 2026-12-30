/**
 * OLD-3: each rule read beside its code by an agent, and written again when it does not say what the code does
 * (docs/specs/rule-verdicts.md; service: `apps/platform-api/src/specs/rule-verdicts`). It is a part of a recovery run
 * (`specs-recovery.ts`): the run that wrote the documents checks their rules, and a run of the kind `check` checks rules that
 * are there already. Below `/orgs/:orgId/spec-projects/:projectId/recovery-runs/:runId`:
 *
 * GET   /rules                       specs.ruleVerdicts.list     specs.document.read
 * GET   /rules/:verdictId/code       specs.ruleVerdicts.code     specs.document.read: the lines a rule rests on, for whoever has to choose its words
 * POST  /rules/:verdictId/decision   specs.ruleVerdicts.decide   specs.document.edit: which words a rule keeps that no agent got right
 *
 * Nothing that an agent writes is a rule of a document before a person accepts it. A rule that people confirmed is never
 * written again: when the code says something else, it becomes an open point.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const RULE_VERDICT_LIMITS = {
  /** Rules of one answer. */
  page: 100,
  /** The first words and each that an agent wrote. */
  versions: 8,
  ruleChars: 4_000,
  saysChars: 600,
  /** Places of code that one rule rests on. */
  places: 60,
  /** Places whose lines are read for a person, and how many lines of each. */
  codePlaces: 6,
  codeLines: 80,
} as const
const L = RULE_VERDICT_LIMITS

/** What a reader says of a rule beside its code (`@nexgile/spec-model/rule-verdicts`; a test keeps them equal). */
export const CODE_VERDICTS = ['agrees', 'wrong', 'not_whole', 'cannot_tell'] as const
export type CodeVerdict = (typeof CODE_VERDICTS)[number]

/**
 * `open`: agents work on it; `to_accept`: the document still has the old words, and new ones, which the code bears out or a person chose, wait
 * there for somebody to accept them; `person`: a person decides; `decided`: one did, also who turned new words down; `skipped`: nobody can
 * check it (`reason`).
 */
export const RULE_VERDICT_STATES = ['open', 'agrees', 'to_accept', 'person', 'decided', 'skipped'] as const
export type RuleVerdictState = (typeof RULE_VERDICT_STATES)[number]

/** Why a person decides (`RULE_PERSON_REASONS` of `@nexgile/spec-model/rule-verdicts`; the same test), or why a rule is not checked. */
export const RULE_VERDICT_REASONS = [
  'rounds',
  'cannot_tell',
  'no_answer',
  'confirmed',
  'code_gone',
  'created_meanwhile',
  /** The right words could not be written into its document: it takes no suggestions, or the project has as many as it may. */
  'not_placed',
  /** Skipped: its words are others by now. */
  'changed_meanwhile',
  /** Skipped: its code changed before somebody accepted the new words that an agent wrote for it, so they were taken back. */
  'code_changed',
  /** Skipped: a person decided in a difference that the code is wrong about it, so it keeps its words. */
  'code_is_wrong',
  /** Skipped: no line of code is named for it. */
  'no_evidence',
  /** Skipped: its code is in a repository that the person who started the run may not open. */
  'no_access',
  /** Skipped: `.nexgileignore` keeps its code from agents. */
  'hidden',
] as const
export type RuleVerdictReason = (typeof RULE_VERDICT_REASONS)[number]

const Count = z.number().int().min(0)
const Text = z.string().max(L.ruleChars)
const Said = z.string().max(L.saysChars)

export const RuleVerdictCounts = z.strictObject({
  all: Count,
  /** Agents still work on these. */
  open: Count,
  agree: Count,
  /** Of `agree`: those that an agent had to write again before. */
  writtenAgain: Count,
  /** Their new words wait in the documents. In no other number here. */
  toAccept: Count.default(0),
  person: Count,
  decided: Count,
  skipped: Count,
})
export type RuleVerdictCounts = z.infer<typeof RuleVerdictCounts>

/** The words of a rule at one time, and what a reader said of them. */
export const RuleVerdictVersion = z.strictObject({
  text: Text,
  /** Null: nobody read it. */
  verdict: z.enum(CODE_VERDICTS).nullable(),
  /** What the code decides, and what is wrong or missing in the rule. */
  says: Said,
  why: Said,
  needs: z.string().max(400).nullable(),
  at: Timestamp.nullable(),
})
export type RuleVerdictVersion = z.infer<typeof RuleVerdictVersion>

export const RuleVerdictView = z.strictObject({
  id: Id,
  /** Its number, when its line has one. */
  ref: z.string().nullable(),
  /** The words that stand now, or (`to_accept`) the ones that wait to. */
  text: Text,
  /** The document and the heading it stands under. */
  under: z.string(),
  /** The document of the project it is in; null: only proposed until now. */
  documentId: Id.nullable(),
  /** The name of that feature; null as well when the document is gone. */
  feature: z.string().nullable(),
  state: z.enum(RULE_VERDICT_STATES),
  reason: z.enum(RULE_VERDICT_REASONS).nullable(),
  /** The first words first. */
  versions: z.array(RuleVerdictVersion).max(L.versions),
  code: z.array(z.strictObject({ repository: z.string(), path: z.string(), lineFrom: z.number().int().min(1), lineTo: z.number().int().min(1), url: z.string().nullable() })).max(L.places),
  checkedAt: Timestamp.nullable(),
  commit: z.string().nullable(),
  /** The open point it became (`OP-<n>`). */
  point: z.number().int().min(1).nullable(),
  /** The corrected words wait in the document as a suggestion. */
  suggested: z.boolean(),
  /** New words waited there, and nobody took them over: the rule kept the ones it had. `decidedBy` is who said so. */
  turnedDown: z.boolean().default(false),
  /** Somebody gave the rule words of their own while new ones waited, so nobody can accept these any more. `text` is what the document says now. */
  changedSince: z.boolean().default(false),
  decidedBy: z.strictObject({ id: Id, name: z.string().nullable() }).nullable(),
  decidedAt: Timestamp.nullable(),
})
export type RuleVerdictView = z.infer<typeof RuleVerdictView>

export const RuleVerdictList = z.strictObject({
  items: z.array(RuleVerdictView).max(L.page),
  next: Id.nullable(),
  counts: RuleVerdictCounts,
  /** The reader may say which words a rule keeps. */
  mayDecide: z.boolean(),
})
export type RuleVerdictList = z.infer<typeof RuleVerdictList>

export const RuleVerdictsQuery = z.strictObject({
  state: z.enum(RULE_VERDICT_STATES).optional(),
  /** `next` of the answer before. */
  after: Id.optional(),
  limit: z.coerce.number().int().min(1).max(L.page).optional(),
})
export type RuleVerdictsQuery = z.infer<typeof RuleVerdictsQuery>

/** Why lines are not there: the reader may not open the repository, agents may not read the file, the host did not answer, or the file has no such lines. */
export const RULE_CODE_ERRORS = ['not_yours', 'hidden', 'host', 'gone'] as const
export type RuleCodeError = (typeof RULE_CODE_ERRORS)[number]

/** One for each of `code` of the rule, in its order; `RULE_VERDICT_LIMITS.codePlaces` at most. */
export const RuleVerdictCode = z.strictObject({
  places: z
    .array(
      z.strictObject({
        lineFrom: z.number().int().min(1),
        /** The lines from there on, as they were when the rule was read; secrets are masked. */
        text: z.string().nullable(),
        /** Lines after them that belong to the rule too. */
        more: z.number().int().min(0),
        error: z.enum(RULE_CODE_ERRORS).nullable(),
      }),
    )
    .max(L.codePlaces),
})
export type RuleVerdictCode = z.infer<typeof RuleVerdictCode>

/** `version`: which of `versions` the rule keeps, from 0. */
export const DecideRuleVerdictBody = z.strictObject({ version: z.number().int().min(0).max(L.versions - 1) })
export type DecideRuleVerdictBody = z.infer<typeof DecideRuleVerdictBody>

/** `details.reason` of the 409s. */
export const RULE_VERDICT_REFUSALS = [
  /** No person is asked about this rule (any more). */
  'rule_verdict_state',
  /** Its open point decides about it. */
  'rule_verdict_point',
  /** Its words wait in the document as a suggestion that nobody accepted yet: they are changed there. */
  'rule_verdict_waits_in_document',
  /** Its document takes the words as no suggestion now (`details.error`). */
  'rule_verdict_not_placed',
] as const

/** What the last check of a rule said, as the rule shows it in its document. */
export const RuleCodeCheck = z.strictObject({
  verdict: z.enum(CODE_VERDICTS),
  /** What the code decides, and what is wrong or missing in the rule. */
  says: Said,
  why: Said,
  at: Timestamp,
  commit: z.string().nullable(),
  /** The lines of code it rests on are other ones since: the check says nothing of those of now. */
  codeChanged: z.boolean(),
  /** It was written again: the new words, which agree with the code or which a person chose, wait in the document as a suggestion. */
  suggested: z.boolean(),
  /** A person read what was said and chose the words: these, or the ones that wait. */
  chosen: z.boolean(),
  point: z.number().int().min(1).nullable(),
})
export type RuleCodeCheck = z.infer<typeof RuleCodeCheck>

const RunParams = z.strictObject({ orgId: Id, projectId: Id, runId: Id })
const RULES = '/api/v1/orgs/:orgId/spec-projects/:projectId/recovery-runs/:runId/rules'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_RULE_VERDICT_ROUTES = {
  'specs.ruleVerdicts.list': defineRoute({ id: 'specs.ruleVerdicts.list', method: 'GET', path: RULES, params: RunParams, query: RuleVerdictsQuery, response: RuleVerdictList, ...session }),
  'specs.ruleVerdicts.code': defineRoute({ id: 'specs.ruleVerdicts.code', method: 'GET', path: `${RULES}/:verdictId/code`, params: RunParams.extend({ verdictId: Id }), response: RuleVerdictCode, ...session }),
  'specs.ruleVerdicts.decide': defineRoute({ id: 'specs.ruleVerdicts.decide', method: 'POST', path: `${RULES}/:verdictId/decision`, params: RunParams.extend({ verdictId: Id }), body: DecideRuleVerdictBody, response: RuleVerdictView, ...session }),
} as const
