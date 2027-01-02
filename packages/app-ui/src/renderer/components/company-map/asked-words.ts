/**
 * What is said of a question to the company map and of what came of it, the same words on the page Ask of the web app, in its chats and in the chats of the desktop app (USE-2).
 * In the web app only the company map loads it: its texts are not among those of every page.
 */
import type { TFunction } from 'i18next'
import type { MapAnswer, MapAskExample, MapAskReason, OwnMapStep } from '@nexgile/shared/cloud/company-map'
import type { AnswerCard } from '@nexgile/shared/databases/answer'
import { notTakenInWords, numberInWords, otherOf, unitBeside } from '@nexgile/shared/databases/answer-words'
import { restsInWords } from '@nexgile/shared/databases/missing'

/** What is asked when somebody presses an example. A page that somebody kept is called as its question. */
export const exampleQuestion = ({ kind, text }: MapAskExample, t: TFunction): string => (kind === 'page' ? text : t(`companyMap.ask.example.${kind}`, { what: text }))
/** What stands on it. */
export const exampleLabel = ({ kind, text }: MapAskExample, t: TFunction): string => (kind === 'table' ? t('companyMap.ask.example.tableShort', { what: text }) : text)

export function stepWords(step: OwnMapStep | null, t: TFunction): string {
  if (step === null) return t('companyMap.ask.step.begin')
  return step.source === null || step.do === 'wait' ? t(`companyMap.ask.step.${step.do}`) : t(`companyMap.ask.step.${step.do}In`, { source: step.source })
}

/** With a part of the question where the reason is about one. */
const ABOUT: ReadonlySet<MapAskReason> = new Set(['meaning', 'missing', 'hidden'])
export const reasonWords = ({ why, of }: MapAnswer['reasons'][number], t: TFunction): string => (of !== null && ABOUT.has(why) ? t(`companyMap.ask.why.${why}Of`, { of }) : t(`companyMap.ask.why.${why}`))

/** Why there is no answer, in whole sentences. */
export const cannotWords = (reasons: MapAnswer['reasons'], t: TFunction): string => [t('companyMap.ask.cannot'), ...reasons.map((reason) => reasonWords(reason, t))].join(' ')

/** "200 customers", or null where the card has no single number. */
export function numberWords({ kind, value, unit }: Pick<AnswerCard, 'kind' | 'value' | 'unit'>, language: string): string | null {
  if (kind !== 'number' || value === null) return null
  const beside = unitBeside(unit, language)
  return `${numberInWords(value, unit, language)}${beside === null ? '' : ` ${beside}`}`
}

/**
 * What has to be known together with the number: whoever takes the number without it may take a wrong one. On the card it stands where the number is read; `saidOf` says it to
 * somebody who does not see the card, and a chat that goes on from the answer begins with it.
 */
export function warningsOf(card: AnswerCard, t: TFunction, language: string): string[] {
  const other = otherOf(card, language)
  const { beside } = restsInWords(card, language, (key, values) => t(key, values))
  return [
    ...(card.notOurs ? [t('dataAnswer.notOurs')] : []), ...beside, ...(card.notTaken ? [notTakenInWords(card.notTaken, language, t)] : []),
    ...(card.check.state !== 'differs' ? [] : other ? [t(other.key, other.values)] : [card.check.because ?? t('dataAnswer.check.differs')]),
  ]
}

/** An answer as somebody hears it who does not see it come. The refusal of a source (`no`) is an alert, which is heard by itself. */
export function saidOf({ card, no, reasons, which }: Pick<MapAnswer, 'card' | 'no' | 'reasons' | 'which'>, t: TFunction, language: string): string {
  if (card) {
    const number = numberWords(card, language)
    const first = number !== null ? t('companyMap.ask.said.number', { number }) : card.kind === 'nothing' ? [t('dataAnswer.doesNotSay'), card.why].filter(Boolean).join(': ') : t('companyMap.ask.said.rows')
    return [first, ...warningsOf(card, t, language)].join(' ')
  }
  if (which) return t('companyMap.ask.said.which', { question: which.question ?? t('companyMap.ask.which'), options: new Intl.ListFormat(language, { type: 'disjunction' }).format(which.options) })
  return no ? '' : cannotWords(reasons, t)
}

const PROBLEMS: Readonly<Record<string, string>> = {
  no_model: 'companyMap.ask.problem.noModel',
  credentials: 'companyMap.ask.problem.credentials',
  balance: 'companyMap.ask.problem.balance',
  limited: 'companyMap.ask.problem.busy',
  timeout: 'companyMap.ask.problem.slow',
  too_long: 'companyMap.ask.problem.tooLong',
  filtered: 'companyMap.ask.problem.filtered',
  access: 'companyMap.ask.problem.access',
  steps: 'companyMap.ask.problem.steps',
  rules: 'companyMap.ask.problem.rules',
  source: 'companyMap.ask.problem.source',
  unavailable: 'companyMap.ask.problem.away',
  provider: 'companyMap.ask.problem.model',
  before: 'companyMap.ask.problem.before',
}
const FINAL = new Set(['too_long', 'filtered', 'access', 'source', 'before'])

/** Why an answer ended without one, in words that say what to do. `isFinal`: the same words get the same answer. `isGone`: nobody has this question any more. `isOff`: it was switched off. */
export function problemWords(why: string): { key: string; isFinal?: true; isGone?: true; isOff?: true } {
  if (why === 'gone') return { key: 'companyMap.ask.problem.gone', isGone: true }
  if (why === 'off') return { key: 'web.flags.disabled', isOff: true, isFinal: true }
  return { key: Object.hasOwn(PROBLEMS, why) ? PROBLEMS[why]! : PROBLEMS.provider!, ...(FINAL.has(why) && { isFinal: true as const }) }
}

/** What is said of a question that a rule for messages stopped: in the words of the chat in Cowork. */
export function refusedWords({ rules, contact, isUnchecked }: { rules: readonly string[]; contact?: string; isUnchecked?: true }): { key: string; values?: Record<string, string | number>; contact?: string; isFinal?: true } {
  if (rules.length === 0) return { key: 'cloud.cowork.direct.uncheckedAll' }
  const values = { count: rules.length, names: rules.map((name) => `“${name}”`).join(', ') }
  return { key: isUnchecked ? 'cloud.cowork.direct.unchecked' : 'cloud.cowork.direct.refused', values, ...(contact && { contact }), ...(!isUnchecked && { isFinal: true as const }) }
}
