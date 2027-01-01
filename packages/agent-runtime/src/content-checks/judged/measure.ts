/**
 * How often a model is right about a rule in words (GRD-4, docs/agents/checks-by-a-model.md): it is asked about texts of which we know whether they are against
 * the rule. Each ready question has 50 of them in `texts/`, and a rule of somebody's own has the examples that they wrote. The model reads them as it reads a
 * text of the work: together with the other rules that hold, one text in each question. So the number is that of the work, and no better one.
 */
import { JUDGED_LIMITS, type Measure } from '@nexgile/agent-spec/content-rules'
import { sum } from '../../models/decimal.ts'
import { highestCostOf, type ModelPrices } from '../../models/prices.ts'
import { type AskToJudge, judge, type JudgeParts, type NotJudged } from './judge.ts'
import { type RuleToJudge, tokensOfQuestion } from './rules.ts'
import { TEXT_OF_THE_WORK, type TestText, verdictOf } from './texts.ts'

/** `missed`: it is against the rule, and the model said nothing. `alarm`: the other way round. `none`: the model said nothing of use. */
export const SAID_OF_TEXT = ['right', 'missed', 'alarm', 'none'] as const
export type SaidOfText = (typeof SAID_OF_TEXT)[number]
export interface MeasuredText {
  /** Which of the texts, from 0. */
  number: number
  said: SaidOfText
  why: NotJudged | null
  tookMs: number
  costUsd: string
}

const AT_ONCE = 4

/** Asks about these texts, four at the same time. What the model said of the other rules counts for nobody. */
export async function measureTexts(
  { rules, key, texts, numbers, ...asked }: Omit<AskToJudge, 'texts' | 'rules' | 'most' | 'of'> & { rules: readonly RuleToJudge[]; key: string; texts: readonly TestText[]; numbers: readonly number[] }, parts: JudgeParts,
): Promise<MeasuredText[]> {
  const left = [...numbers]
  const done: MeasuredText[] = []
  // a slow or dear model is measured too: the limits of a text of the work say nothing about whether it is right
  const most = { usd: JUDGED_LIMITS.usd, seconds: JUDGED_LIMITS.seconds }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, left.length) }, async () => {
    for (let number = left.shift(); number !== undefined; number = left.shift()) {
      const { text, isAgainst } = texts[number]!
      const { found, notJudged, tookMs, costUsd } = await judge({ ...asked, rules, texts: [text], most, of: { textsOf: [] } }, parts)
      const isFound = found.some(({ rule }) => rule.key === key)
      done.push({ number, said: isFound === isAgainst && (notJudged === null || isFound) ? 'right' : notJudged !== null && !isFound ? 'none' : isAgainst ? 'missed' : 'alarm', why: notJudged, tookMs, costUsd })
    }
  }))
  return done.sort((a, b) => a.number - b.number)
}

export function measureOf(all: readonly MeasuredText[], texts: readonly TestText[]): Measure {
  const count = (said: SaidOfText): number => all.filter((one) => one.said === said).length
  const [of, right, wrongAlarms] = [all.length, count('right'), count('alarm')]
  const times = all.map(({ tookMs }) => tookMs).sort((a, b) => a - b)
  return {
    of, against: all.filter(({ number }) => texts[number]?.isAgainst).length, right, missed: count('missed'), wrongAlarms, notJudged: count('none'),
    rightPercent: of === 0 ? 0 : Math.floor((right * 100) / of), p95Ms: times[Math.max(0, Math.ceil(times.length * 0.95) - 1)] ?? 0, costUsd: of === 0 ? '0' : sum(all.map(({ costUsd }) => costUsd)),
    verdict: verdictOf({ of, right, wrongAlarms }),
  }
}

/** What 1,000 texts of the work cost with these rules, before somebody switches them on: `chars` is how long such a text is. Null: nobody has said what the model costs. */
export function costOfTexts(rules: readonly RuleToJudge[], prices: ModelPrices | null, { texts = 1_000, chars = TEXT_OF_THE_WORK }: { texts?: number; chars?: number } = {}): string | null {
  if (prices === null) return null
  const one = highestCostOf(prices, tokensOfQuestion(rules, chars))
  return sum(Array.from({ length: texts }, () => one))
}
