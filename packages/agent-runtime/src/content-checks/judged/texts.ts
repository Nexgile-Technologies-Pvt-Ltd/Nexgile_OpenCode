/**
 * The texts with which a rule in words is measured (GRD-4, docs/agents/checks-by-a-model.md#how-often-the-model-is-right): for each ready question 50 in `texts/`, of which we
 * know whether they are against it, and for a rule of somebody's own the examples that they wrote. Studio's server has this file too, to say of which rule a measure is.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { ContentPlace } from '@nexgile/agent-spec/content'
import { GOOD_ENOUGH, JUDGED_LIMITS, type JudgedRules, type MeasureVerdict, type OwnJudgedRule, type QuestionId } from '@nexgile/agent-spec/content-rules'
import { startOf } from '@nexgile/agent-spec/cut'
import { ownKey, ruleOfOwn, ruleOfQuestion, type RuleToJudge } from './rules.ts'

/** Characters of a text of the work, for what 1,000 of them cost. */
export const TEXT_OF_THE_WORK = 600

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
    if (text === undefined) throw new Error(`This is no line of a test text: ${startOf(line, 80)}`)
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
  /** Where the rule is asked, so whose the texts are. Null: in several places. */
  place: ContentPlace | null
  texts: readonly TestText[]
}
const onlyOf = ({ places }: { places: readonly ContentPlace[] }): ContentPlace | null => (places.length === 1 ? places[0]! : null)
/** `key`: `promises-return`, or `own/<name>`. Null: no such rule holds. */
export async function toMeasure({ questions, own }: Pick<JudgedRules, 'questions' | 'own'>, key: string): Promise<RuleToMeasure | null> {
  const question = questions.find(({ id }) => id === key)
  if (question) return { rule: ruleOfQuestion(question), place: onlyOf(question), texts: await textsOfQuestion(question.id) }
  const rule = own.find(({ name }) => ownKey(name) === key)
  return rule ? { rule: ruleOfOwn(rule), place: onlyOf(rule), texts: textsOfOwn(rule) } : null
}

/** By what a measure holds: the words of the rule and its texts. Another rule beside it changes little, and a new wording changes everything. */
export const digestOfRule = ({ rule, texts }: Pick<RuleToMeasure, 'rule' | 'texts'>): string =>
  createHash('sha256').update(JSON.stringify([rule.name, rule.rule, rule.against, rule.fine, texts.map(({ text, isAgainst }) => [text, isAgainst])])).digest('hex')

/** Whether a model that was right so often is good enough. `few`: there are not enough texts to say it. */
export const verdictOf = ({ of, right, wrongAlarms }: { of: number; right: number; wrongAlarms: number }): MeasureVerdict =>
  of < JUDGED_LIMITS.fewTexts ? 'few' : right * 100 >= GOOD_ENOUGH.right * of && wrongAlarms * 100 < GOOD_ENOUGH.wrongAlarms * of ? 'good' : 'weak'
