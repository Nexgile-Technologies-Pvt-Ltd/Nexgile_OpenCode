/**
 * NXT-2: a question that several models answer, without React: what is said of how far it is, of how it ended and of what it cost, in the chat
 * and on its page. The models are called A, B, C and D everywhere; their names stand under Details only.
 */
import type { SeveralAnswer, SeveralAnswerKey, SeveralAnswers, SeveralAnswersHindrance, SeveralAnswersLine, SeveralAnswersReason, SpecsAction } from '@nexgile/platform-client'
import { formatList } from '../../../format'
import { costWords } from '../model'

export type T = (key: string, values?: Record<string, unknown>) => string
type Line = SeveralAnswersLine

export const isOver = ({ state }: Pick<Line, 'state'>): boolean => state !== 'waiting' && state !== 'working'
/** Somebody judged, and there is a place for each answer. */
export const isJudged = ({ answered, judged }: Pick<Line, 'answered' | 'judged'>): boolean => answered > 1 && judged > 0

export const PLACE_KEYS: Readonly<Record<number, string>> = {
  1: 'specs.severalAnswers.answer.place.first', 2: 'specs.severalAnswers.answer.place.second', 3: 'specs.severalAnswers.answer.place.third', 4: 'specs.severalAnswers.answer.place.fourth',
}
export const AGREE_KEYS: Readonly<Record<number, string>> = { 2: 'specs.severalAnswers.left.agree.two', 3: 'specs.severalAnswers.left.agree.three', 4: 'specs.severalAnswers.left.agree.four' }
const TITLE_KEYS: Readonly<Record<number, string>> = { 2: 'specs.severalAnswers.title.two', 3: 'specs.severalAnswers.title.three', 4: 'specs.severalAnswers.title.four' }

const WHY_KEYS: Readonly<Record<SeveralAnswersReason, string>> = {
  cost_limit: 'specs.severalAnswers.why.cost_limit', daily_limit: 'specs.severalAnswers.why.daily_limit', no_ai_connection: 'specs.severalAnswers.why.no_ai_connection',
  runner_unavailable: 'specs.severalAnswers.why.runner_unavailable', timeout: 'specs.severalAnswers.why.timeout', not_answered: 'specs.severalAnswers.why.not_answered', refused: 'specs.severalAnswers.why.refused',
  turned_off: 'specs.severalAnswers.why.turned_off', error: 'specs.severalAnswers.why.error',
}
export const whyWords = (reason: SeveralAnswersReason | null, t: T): string => t(WHY_KEYS[reason ?? 'error'])

export const HINDRANCE_KEYS: Readonly<Record<SeveralAnswersHindrance, string>> = {
  one_model: 'specs.severalAnswers.ask.none.one_model', nexgile_model: 'specs.severalAnswers.ask.none.nexgile_model', guest: 'specs.severalAnswers.ask.none.guest', no_ai_connection: 'specs.severalAnswers.ask.none.no_ai_connection',
}

/** What it is, as the name of its page and of its card. */
export function titleWords(line: Line, t: T): string {
  if (!isOver(line)) return t('specs.severalAnswers.title.waiting')
  if (line.state === 'stopped') return t('specs.severalAnswers.title.stopped')
  if (line.state === 'failed') return t('specs.severalAnswers.title.failed')
  if (line.answered === 1) return t('specs.severalAnswers.title.one')
  return isJudged(line) ? t(TITLE_KEYS[line.answered] ?? TITLE_KEYS[4]!) : t('specs.severalAnswers.title.notJudged', { count: line.answered })
}

/** What goes on now. */
export function stepWords(line: Line, t: T): string {
  if (line.state === 'waiting') return t('specs.severalAnswers.step.waiting', { count: line.models })
  if (line.step === 'answering') return t('specs.severalAnswers.step.answering', { count: line.models })
  return t(line.step === 'judging' ? 'specs.severalAnswers.step.judging' : 'specs.severalAnswers.step.joining')
}

/** How far the step is: "2 of 3 answered", "1 of 3 judged". Empty where there is nothing to count. */
export function farWords(line: Line, t: T): string {
  if (line.state !== 'working' || line.step === 'joining') return ''
  const failed = line.failed > 0 ? t('specs.severalAnswers.far.failed', { count: line.failed }) : ''
  const far = line.step === 'answering' ? t('specs.severalAnswers.far.answered', { done: line.answered, all: line.models }) : t('specs.severalAnswers.far.judged', { done: line.judged, all: line.answered })
  return [far, failed].filter(Boolean).join(', ')
}

/** What it cost until now, or in all, beside what was named before. Empty: nothing was paid yet. */
export function costSaid(line: Pick<Line, 'state' | 'costUsd' | 'namedUsd'>, t: T, locale: string): string {
  if (line.costUsd === null) return ''
  const cost = costWords(line.costUsd, locale)
  const named = line.namedUsd === null ? null : costWords(line.namedUsd, locale)
  if (isOver(line)) return named === null ? t('specs.severalAnswers.cost.real', { cost }) : t('specs.severalAnswers.cost.realOf', { cost, named })
  return named === null ? t('specs.severalAnswers.cost.soFar', { cost }) : t('specs.severalAnswers.cost.soFarOf', { cost, named })
}

/** How many times one answer all of it costs; 1 where nobody can say. */
export const timesOne = (all: number | null, one: number | null): number => (all === null || one === null || one <= 0 ? 1 : Math.max(1, Math.round(all / one)))

/** What one answer cost, on average of those that came. */
export function oneAnswerUsd(answers: ReadonlyArray<Pick<SeveralAnswer, 'state' | 'costUsd'>>): number | null {
  const paid = answers.flatMap((a) => (a.state === 'done' && a.costUsd ? [a.costUsd] : []))
  return paid.length === 0 ? null : paid.reduce((n, usd) => n + usd, 0) / paid.length
}

/** "Nobody knew whose answer they read. $0.65 in all, five times one answer. About $0.70 was named before." */
export function costLine({ line, answers }: Pick<SeveralAnswers, 'line' | 'answers'>, t: T, locale: string): string {
  const parts: string[] = isJudged(line) ? [t('specs.severalAnswers.judged.blind')] : []
  if (line.costUsd !== null) parts.push(t('specs.severalAnswers.cost.times', { cost: costWords(line.costUsd, locale), count: timesOne(line.costUsd, oneAnswerUsd(answers)) }))
  parts.push(line.namedUsd === null ? t('specs.severalAnswers.cost.notNamed') : t('specs.severalAnswers.cost.named', { cost: costWords(line.namedUsd, locale) }))
  return parts.join(' ')
}

/** What the reader has to know about how it ended: who is missing, and what that means. Null when all went as it should. */
export function noteWords({ line, answers, result, mostUsd }: Pick<SeveralAnswers, 'line' | 'answers' | 'result' | 'mostUsd'>, t: T, locale: string): string | null {
  if (!isOver(line)) return null
  if (line.state === 'stopped') return t('specs.severalAnswers.note.stopped')
  if (line.state === 'failed') return t('specs.severalAnswers.note.failed', { why: whyWords(line.reason, t) })
  if (line.answered === 1) return t('specs.severalAnswers.note.single', { all: line.models })
  const missing = answers.filter((a) => a.state === 'failed')
  const said = [
    missing.length > 0 && t('specs.severalAnswers.note.missing', { count: missing.length, all: line.models, which: formatList(missing.map((a) => `${a.key} (${whyWords(a.reason, t)})`), { locale }) }),
    line.reason === 'cost_limit' && t('specs.severalAnswers.note.costLimit', { cost: costWords(mostUsd, locale) }),
    !isJudged(line) ? t('specs.severalAnswers.note.notJudged') : result === null && t('specs.severalAnswers.note.noResult'),
  ].filter(Boolean)
  return said.length > 0 ? said.join(' ') : null
}

/** The same in a line of the chat, which has the page for the rest. */
export function shortNote(line: Line, t: T): string | null {
  if (line.state === 'failed') return t('specs.severalAnswers.note.failed', { why: whyWords(line.reason, t) })
  if (line.state === 'stopped') return line.answered > 0 ? t('specs.severalAnswers.note.stopped') : null
  if (line.state !== 'done') return null
  if (line.answered === 1) return t('specs.severalAnswers.note.single', { all: line.models })
  const said = [line.failed > 0 && t('specs.severalAnswers.note.missingShort', { count: line.failed, all: line.models }), !isJudged(line) && t('specs.severalAnswers.note.notJudged')].filter(Boolean)
  return said.length > 0 ? said.join(' ') : null
}

/** The answer that stands for the whole: what was written of all of them, else the best one, else the only one. */
export function answerThatIsLeft({ result, answers }: Pick<SeveralAnswers, 'result' | 'answers'>): { text: string; of: SeveralAnswerKey | null } | null {
  if (result) return { text: result.recommendation, of: null }
  const done = answers.filter((a) => a.state === 'done')
  const best = done.find((a) => a.place === 1) ?? (done.length === 1 ? done[0] : undefined)
  return best ? { text: best.text, of: best.key } : null
}

/** What the models that judged say is wrong in one answer. */
export const wrongIn = (key: SeveralAnswerKey, judgements: SeveralAnswers['judgements']): Array<{ judge: SeveralAnswerKey; what: string }> =>
  judgements.flatMap(({ judge, wrong }) => wrong.flatMap(({ answer, what }) => (answer === key ? [{ judge, what }] : [])))

/** Only so much of a question goes into the request of a button. */
const QUESTION_CHARS = 300
const shortened = (question: string): string => {
  const letters = [...question.replace(/\s+/g, ' ').trim()]
  return letters.length <= QUESTION_CHARS ? letters.join('') : `${letters.slice(0, QUESTION_CHARS).join('').trimEnd()}…`
}
/** What **Keep the answer in the design** asks the agent for: it writes, as always, and a person decides. */
export const keepRequest = ({ question, document }: Pick<SeveralAnswers, 'question' | 'document'>, t: T): string =>
  t(document && DESIGNS.has(document.kind) ? 'specs.severalAnswers.keep.requestHere' : 'specs.severalAnswers.keep.request', { question: shortened(question) })
const DESIGNS: ReadonlySet<string> = new Set(['design', 'system_design'])

/** Whoever may suggest a change can have the agent suggest one. */
export const mayKeep = (allowed: readonly SpecsAction[], several: Pick<SeveralAnswers, 'line' | 'result' | 'answers'>): boolean => allowed.includes('document.suggest') && isOver(several.line) && answerThatIsLeft(several) !== null
