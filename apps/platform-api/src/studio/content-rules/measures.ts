/**
 * How often the model of an area is right about the rules in words of the organisation, and what they cost there (GRD-4, docs/agents/checks-by-a-model.md). A
 * Runtime tells numbers under a digest of each rule (`StudioLinkJudge`). Studio makes the same digest of the rules of a version, also of one that nobody has
 * signed, so whoever approves it sees how good the model is before the rules hold.
 */
import { digestOfRule, rulesTogether, TEXT_OF_THE_WORK, toMeasure, tokensOfQuestion, verdictOf } from '@nexgile/agent-runtime/content-checks/alone'
import { type JudgedRules, judgedRulesOf, type Measure, type OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { JUDGE_ROLE } from '@nexgile/agent-spec/judges'
import type { StudioLinkJudge, StudioLinkMeasured } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import type { StudioRuleMeasure, StudioRuleMeasured, StudioRuleMeasures, StudioRuleMeasuresArea, StudioWhichRules } from '@nexgile/platform-client'
import type { Standing } from '../../authz/policy.ts'
import { ApiError } from '../../http/errors.ts'
import { saidOfThemselves } from '../all-runtimes/store.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { listRuntimes, stateOf } from '../runtimes/store.ts'
import { refuseStep, type RulesActor } from './env.ts'
import { measureInRuntime, type RuntimeTryEnv } from './in-a-runtime.ts'
import { judgesOfAreas, noteMeasured } from './sets-store.ts'
import { organizationRules } from './which-rules.ts'

interface RuleOfVersion {
  rule: string
  texts: number
  digest: string
}
interface JudgedOfVersion {
  role: string
  rules: RuleOfVersion[]
  judged: JudgedRules | null
}

/** The rules in words of a version, in the order of the page. */
async function judgedOf(rules: OrganizationRules | null): Promise<JudgedOfVersion> {
  const judged = rules?.content?.judged ? judgedRulesOf(rules.content.judged) : null
  if (!judged) return { role: JUDGE_ROLE, rules: [], judged: null }
  const all = await Promise.all(rulesTogether(judged).map(async ({ key }) => ({ key, one: (await toMeasure(judged, key))! })))
  return { role: judged.model ?? JUDGE_ROLE, rules: all.map(({ key, one }) => ({ rule: key, texts: one.texts.length, digest: digestOfRule(one) })), judged }
}

const measureOf = ({ digest: _, at, ...counts }: StudioLinkMeasured): StudioRuleMeasure => ({ ...counts, verdict: verdictOf(counts), at: new Date(at).toISOString() })

/** What 1,000 texts of the work cost: with six digits after the point at most. Null: nobody has said what the model costs, or no rule asks it. */
export function costOfRules(judged: JudgedRules | null, prices: StudioLinkJudge['prices']): string | null {
  if (!prices || !judged) return null
  const { inputTokens, outputTokens } = tokensOfQuestion(rulesTogether(judged), TEXT_OF_THE_WORK)
  // for one text a millionth of tokens times price, so for 1,000 of them a thousandth
  return String(Number(((inputTokens * Number(prices.input) + outputTokens * Number(prices.output)) / 1_000).toFixed(6)))
}

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** Every area of every connected Runtime that the reader may see. The areas for tests come first, because one of them can measure for Studio. */
export async function measuresOf(env: ReleaseEnv, tx: OrgTx, which: StudioWhichRules): Promise<StudioRuleMeasures> {
  const { shown, rules } = await organizationRules(env, tx, which)
  const { role, rules: asked, judged } = await judgedOf(rules)
  const [runtimes, told, back] = [await listRuntimes(tx), new Map((await judgesOfAreas(tx)).map((row) => [`${row.runtimeId} ${row.area}`, row.judges])), await saidOfThemselves(tx)]
  const areas = runtimes.flatMap((row): StudioRuleMeasuresArea[] => {
    if (['waiting', 'taken_back'].includes(stateOf(row, env.now())) || !('areas' in row.said)) return []
    const isKeptBack = back.get(row.id)?.keepsBack?.has('quality') ?? false
    return row.said.areas.map(({ id: area, isTest }) => {
      const judges = told.get(`${row.id} ${area}`) ?? null
      const judge = judges?.find((one) => one.role === role)
      const byDigest = new Map((judge?.measured ?? []).map((one) => [one.digest, one]))
      return {
        runtime: { id: row.id, name: row.name }, area, isTest, state: judge ? 'told' : judges ? 'no_model' : isKeptBack ? 'kept_back' : 'not_told', costOf1000: judge ? costOfRules(judged, judge.prices) : null,
        measured: asked.flatMap(({ rule, digest }) => (byDigest.has(digest) ? [{ rule, measure: measureOf(byDigest.get(digest)!) }] : [])),
      }
    })
  }).sort((a, b) => Number(b.isTest) - Number(a.isTest) || byName.compare(a.runtime.name, b.runtime.name) || byName.compare(a.area, b.area))
  return { rules: shown, role, questions: asked.map(({ rule, texts }) => ({ rule, texts })), areas }
}

const dollars = (usd: string): string => Number(usd).toFixed(6).replace(/\.?0+$/, '')
/** As the Runtime tells it itself some minutes later. */
const asTold = ({ of, right, missed, wrongAlarms, notJudged, p95Ms, costUsd }: Measure, digest: string, at: string): StudioLinkMeasured => ({ digest, of, right, missed, wrongAlarms, notJudged, p95Ms, costUsd: dollars(costUsd), at })

export interface RuleToAsk {
  rules: StudioWhichRules
  projectId: string
  runtimeId: string
  area: string
  rule: string
  again?: boolean | undefined
}

/** The model of the area judges the next texts of this rule, for some seconds. The page asks again until all of them are judged. */
export async function measureRule(env: RuntimeTryEnv, orgId: string, actor: RulesActor & Standing, { rule, again, ...where }: RuleToAsk, signal: AbortSignal): Promise<StudioRuleMeasured> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, work, { userId: actor.userId, name })
  const { role, rules } = await judgedOf((await inOrg('studio.rule_measures.rules', (tx) => organizationRules(env, tx, where.rules))).rules)
  const one = rules.find((known) => known.rule === rule)
  if (!one) throw refuseStep('changed', 'This rule is not in the rules any more. Look at them again.')
  if (one.texts === 0) throw new ApiError('validation_failed', 'There is no text to measure this rule with. Write more than three examples on one side: the model reads the first three of each side with the rule.', { details: { reason: 'no_texts' } })
  const { rules: shown, measured } = await measureInRuntime(env, orgId, actor, where, { rule, ...(again && { again }) }, signal)
  if (!measured) throw new ApiError('conflict', 'This Runtime cannot measure rules in words. Install a newer version of it.', { details: { reason: 'runtime_too_old' } })
  const its = measured.rules.find((known) => known.rule === rule)
  if (its?.measure && its.measuredAt) {
    const line = asTold(its.measure, one.digest, its.measuredAt)
    await inOrg('studio.rule_measures.note', (tx) => noteMeasured(tx, { runtimeId: where.runtimeId, area: where.area, role }, line))
    return { rules: shown, rule, texts: one.texts, measure: measureOf(line), problem: measured.isAway ? 'away' : null }
  }
  return { rules: shown, rule, texts: one.texts, measure: null, problem: measured.model === null ? 'no_model' : 'away' }
}
