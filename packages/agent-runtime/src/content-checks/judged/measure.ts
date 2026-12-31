/**
 * How often a model is right about a rule in words (GRD-4, docs/agents/checks-by-a-model.md): it is asked about texts of which we know whether they are against
 * the rule. Each ready question has 50 of them in `texts/`, and a rule of somebody's own has the examples that they wrote. The model reads them as it reads a
 * text of the work: together with the other rules that hold, one text in each question. So the number is that of the work, and no better one.
 */
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { GOOD_ENOUGH, JUDGED_LIMITS, type JudgedRules, type Measure, type OwnJudgedRule, type QuestionId } from '@nexgile/agent-spec/content-rules'
import { sum } from '../../models/decimal.ts'
import { highestCostOf, type ModelPrices } from '../../models/prices.ts'
import { type AskToJudge, judge, type JudgeParts, type NotJudged } from './judge.ts'
import { charsOf, ownKey, partsOf, questionFor, ruleOfOwn, ruleOfQuestion, type RuleToJudge } from './question.ts'

export interface TestText {
  text: string
  isAgainst: boolean
  /** It is fine, and speaks of the same thing. */
  isNear?: true
}
/** `+` is against the rule, `~` is fine and near it, `-` is fine and about something else. */
export const readTexts = (file: string): TestText[] =>
  file.split('\n').filter((line) => line !== '').map((line) => {
    const [, sign, text] = /^([+~-]) (.+)$/u.exec(line) ?? []
    if (text === undefined) throw new Error(`This is no line of a test text: ${line.slice(0, 80)}`)
    return { text, isAgainst: sign === '+', ...(sign === '~' && { isNear: true as const }) }
  })
const read = new Map<QuestionId, Promise<TestText[]>>()
export const textsOfQuestion = (id: QuestionId): Promise<TestText[]> => {
  const known = read.get(id) ?? readFile(new URL(`./texts/${id}.txt`, import.meta.url), 'utf8').then(readTexts)
  read.set(id, known)
  return known
}
/** The examples of somebody's own rule. The first ones of each side stand in the question itself, so they say nothing about the model and are left out. */
export const textsOfOwn = ({ against, fine }: Pick<OwnJudgedRule, 'against' | 'fine'>): TestText[] => [
  ...against.slice(JUDGED_LIMITS.shown).map((text) => ({ text, isAgainst: true })), ...fine.slice(JUDGED_LIMITS.shown).map((text) => ({ text, isAgainst: false })),
]

export interface RuleToMeasure {
  rule: RuleToJudge
  texts: readonly TestText[]
}
/** `key`: `promises-return`, or `own/<name>`. Null: no such rule holds. */
export async function toMeasure({ questions, own }: Pick<JudgedRules, 'questions' | 'own'>, key: string): Promise<RuleToMeasure | null> {
  const question = questions.find(({ id }) => id === key)
  if (question) return { rule: ruleOfQuestion(question), texts: await textsOfQuestion(question.id) }
  const rule = own.find(({ name }) => ownKey(name) === key)
  return rule ? { rule: ruleOfOwn(rule), texts: textsOfOwn(rule) } : null
}
export const rulesTogether = ({ questions, own }: Pick<JudgedRules, 'questions' | 'own'>): RuleToJudge[] => [...questions.map(ruleOfQuestion), ...own.map(ruleOfOwn)]

/** By what a measure holds: the words of the rule and its texts. Another rule beside it changes little, and a new wording changes everything. */
export const digestOfRule = ({ rule, texts }: RuleToMeasure): string =>
  createHash('sha256').update(JSON.stringify([rule.name, rule.rule, rule.against, rule.fine, texts.map(({ text, isAgainst }) => [text, isAgainst])])).digest('hex')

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
  { rules, key, texts, numbers, ...asked }: Omit<AskToJudge, 'texts' | 'rules' | 'most'> & { rules: readonly RuleToJudge[]; key: string; texts: readonly TestText[]; numbers: readonly number[] }, parts: JudgeParts,
): Promise<MeasuredText[]> {
  const left = [...numbers]
  const done: MeasuredText[] = []
  // a slow or dear model is measured too: the limits of a text of the work say nothing about whether it is right
  const most = { usd: JUDGED_LIMITS.usd, seconds: JUDGED_LIMITS.seconds }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, left.length) }, async () => {
    for (let number = left.shift(); number !== undefined; number = left.shift()) {
      const { text, isAgainst } = texts[number]!
      const { found, notJudged, tookMs, costUsd } = await judge({ ...asked, rules, texts: [text], most }, parts)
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
  const isGood = right * 100 >= GOOD_ENOUGH.right * of && wrongAlarms * 100 < GOOD_ENOUGH.wrongAlarms * of
  return {
    of, against: all.filter(({ number }) => texts[number]?.isAgainst).length, right, missed: count('missed'), wrongAlarms, notJudged: count('none'),
    rightPercent: of === 0 ? 0 : Math.floor((right * 100) / of), p95Ms: times[Math.max(0, Math.ceil(times.length * 0.95) - 1)] ?? 0, costUsd: of === 0 ? '0' : sum(all.map(({ costUsd }) => costUsd)),
    verdict: of < JUDGED_LIMITS.fewTexts ? 'few' : isGood ? 'good' : 'weak',
  }
}

/** What 1,000 texts of the work cost with these rules, before somebody switches them on: `chars` is how long such a text is. Null: nobody has said what the model costs. */
export function costOfTexts(rules: readonly RuleToJudge[], prices: ModelPrices | null, { texts = 1_000, chars = 600 }: { texts?: number; chars?: number } = {}): string | null {
  if (prices === null) return null
  const sample = ['a'.repeat(chars)]
  const question = questionFor(rules, sample, partsOf(sample)[0]!)
  // an answer names nothing most of the time: `{"orders": false, "found": []}`
  const one = highestCostOf(prices, { inputTokens: Math.ceil(charsOf(question) / 4), outputTokens: 20 })
  return sum(Array.from({ length: texts }, () => one))
}
