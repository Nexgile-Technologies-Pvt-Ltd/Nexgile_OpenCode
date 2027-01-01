/** How often a model is right about the rules in words (GRD-4, docs/agents/checks-by-a-model.md): what a Runtime has measured, on its way to a page. No word of a text is in it. */
import { z } from 'zod'

/** `few`: there are not enough texts to say it. `weak`: the model is too weak for this rule. */
export const MEASURE_VERDICTS = ['good', 'weak', 'few'] as const
export type MeasureVerdict = (typeof MEASURE_VERDICTS)[number]
const Usd = z.string().max(40).regex(/^\d+(?:\.\d+)?$/)
const Count = z.int().min(0)

export const MeasureSchema = z.object({
  /** So many texts were judged, and so many of them are against the rule. */
  of: Count,
  against: Count,
  right: Count,
  /** Against the rule, and the model said nothing. */
  missed: Count,
  /** Fine, and the model said that it is against the rule. */
  wrongAlarms: Count,
  /** Nobody can say it: the model was too slow, or did not answer what it was asked. */
  notJudged: Count,
  /** Of 100. */
  rightPercent: Count,
  /** 95 of 100 texts were judged within so many milliseconds. */
  p95Ms: Count,
  costUsd: Usd,
  verdict: z.enum(MEASURE_VERDICTS),
})
export type Measure = z.infer<typeof MeasureSchema>

export const MeasuredRuleSchema = z.object({
  /** `promises-return`, or `own/<name>` of a rule that somebody has written. */
  rule: z.string().max(400),
  /** So many texts there are to measure with. A measure of less was stopped, and goes on. */
  texts: Count,
  /** Null: not one was judged yet. */
  measure: MeasureSchema.nullable(),
  measuredAt: z.iso.datetime().nullable(),
})
export const RuleMeasuresSchema = z.object({
  /** The model that judges. Null: the area has none, so nothing can be measured. */
  model: z.string().max(300).nullable(),
  /** What 1,000 texts of 600 characters cost with all of these rules. Null: nobody has said what the model costs. */
  costOf1000: Usd.nullable(),
  /** The model gives no answer now. */
  isAway: z.boolean(),
  rules: z.array(MeasuredRuleSchema).max(200),
})
export type RuleMeasures = z.infer<typeof RuleMeasuresSchema>
/** What somebody wants to know. `rule`: judge the next texts of this one, for some seconds, and from the start with `again`. Null: only what was measured before. */
export const RuleToMeasureSchema = z.object({ rule: z.string().min(1).max(400).nullable(), again: z.boolean().optional() })
