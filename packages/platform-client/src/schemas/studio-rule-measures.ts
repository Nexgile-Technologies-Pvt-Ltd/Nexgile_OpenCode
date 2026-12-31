/**
 * How often the model of an area is right about the rules in words, and what they cost (GRD-4, docs/agents/checks-by-a-model.md#how-often-the-model-is-right).
 * Each connected Runtime tells it of its areas in numbers, under a digest of each rule. Studio knows the rules of the organisation, so it can say which rule a
 * number belongs to, also in a version that nobody has signed yet.
 *
 * Under /api/v1/orgs/:orgId/studio/content-rules, all of it behind the switch `studio.gaps.saf`:
 *
 * GET    /measures?rules=          studio.contentRules.measures        studio.project.view
 * POST   /measures                 studio.contentRules.measure         studio.package.edit     a Runtime judges the next texts of one rule, up to 45 seconds
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { STUDIO_CONTENT_RULES_LIMITS } from './studio-content-rules.ts'
import { STUDIO_RULE_SETS_LIMITS } from './studio-rule-sets.ts'
import { STUDIO_RULE_TRY_LIMITS, StudioRuleTried } from './studio-rule-tries.ts'
import { studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_RULE_MEASURE_LIMITS = {
  /** Rules in words of the organisation: the ready ones, and 30 of its own (`JUDGED_LIMITS`). */
  rules: 200,
  areas: STUDIO_RULE_SETS_LIMITS.areas,
} as const
const L = STUDIO_RULE_MEASURE_LIMITS

const Count = z.number().int().min(0)
const Usd = z.string().regex(/^\d+(?:\.\d+)?$/)
/** `promises-return`, or `own/<name>`. */
const Rule = z.string().min(1).max(400)

/** `few`: there are not enough texts to say it. `weak`: the model is too weak for this rule. */
export const STUDIO_MEASURE_VERDICTS = ['good', 'weak', 'few'] as const
export const StudioRuleMeasure = z.strictObject({
  /** So many texts were judged. Fewer than the rule has: the measure was stopped, and goes on. */
  of: Count,
  right: Count,
  /** Against the rule, and the model said nothing. */
  missed: Count,
  /** Fine, and the model said that it is against the rule. */
  wrongAlarms: Count,
  /** The model was too slow, or did not answer what it was asked. */
  notJudged: Count,
  /** 95 of 100 texts were judged within so many milliseconds. */
  p95Ms: Count,
  /** Null: nobody has said what the model costs, or the Runtime keeps it back. */
  costUsd: Usd.nullable(),
  verdict: z.enum(STUDIO_MEASURE_VERDICTS),
  at: Timestamp,
})
export type StudioRuleMeasure = z.infer<typeof StudioRuleMeasure>

export const StudioRuleMeasuresArea = z.strictObject({
  runtime: z.strictObject({ id: Id, name: z.string() }),
  area: z.string(),
  /** Only an area for tests judges texts for Studio. */
  isTest: z.boolean(),
  /** `kept_back`: the settings of the Runtime say so. `not_told`: the area has no rules in words, or its program is older than this. `no_model`: the area has no model with this role. */
  state: z.enum(['told', 'kept_back', 'not_told', 'no_model']),
  /** What 1,000 texts of the work cost with these rules. Null: nobody has said what the model costs, or it is kept back. */
  costOf1000: Usd.nullable(),
  measured: z.array(z.strictObject({ rule: Rule, measure: StudioRuleMeasure })).max(L.rules),
})
export type StudioRuleMeasuresArea = z.infer<typeof StudioRuleMeasuresArea>

export const StudioRuleMeasures = z.strictObject({
  rules: StudioRuleTried.shape.rules,
  /** The role of the model that these rules ask. */
  role: z.string(),
  /** The rules in words of this version, in the order of the page, each with how many texts there are to measure it with. */
  questions: z.array(z.strictObject({ rule: Rule, texts: Count })).max(L.rules),
  areas: z.array(StudioRuleMeasuresArea).max(L.areas),
})
export type StudioRuleMeasures = z.infer<typeof StudioRuleMeasures>

/** What a Runtime has just measured. The page asks again as long as `measure.of` is less than `texts`. */
export const StudioRuleMeasured = z.strictObject({
  rules: StudioRuleTried.shape.rules,
  rule: Rule,
  texts: Count,
  /** Null: not one text was judged yet. */
  measure: StudioRuleMeasure.nullable(),
  /** `away`: the model gives no answer now. `no_model`: the area has none with this role. Null: it works. */
  problem: z.enum(['away', 'no_model']).nullable(),
})
export type StudioRuleMeasured = z.infer<typeof StudioRuleMeasured>

const Which = z.union([z.enum(['newest', 'draft']), z.number().int().min(1).max(STUDIO_CONTENT_RULES_LIMITS.number)])
const PATH = '/api/v1/orgs/:orgId/studio/content-rules/measures'
const ofOrg = z.strictObject({ orgId: Id })

export const STUDIO_RULE_MEASURE_ROUTES = {
  'studio.contentRules.measures': defineRoute({
    id: 'studio.contentRules.measures', method: 'GET', path: PATH, params: ofOrg, query: z.strictObject({ rules: z.union([z.enum(['newest', 'draft']), z.coerce.number().int().min(1).max(STUDIO_CONTENT_RULES_LIMITS.number)]) }), response: StudioRuleMeasures, ...studioRead,
  }),
  'studio.contentRules.measure': defineRoute({
    id: 'studio.contentRules.measure', method: 'POST', path: PATH, params: ofOrg,
    body: z.strictObject({ rules: Which, /** The project for which the Runtime takes the order. None of its own rules count. */ projectId: Id, runtimeId: Id, area: z.string().min(1).max(100), rule: Rule, /** From the start, and not on from where it was. */ again: z.boolean().optional() }),
    response: StudioRuleMeasured, answerSeconds: STUDIO_RULE_TRY_LIMITS.runtimeSeconds + 15, ...studioWrite,
  }),
} as const
