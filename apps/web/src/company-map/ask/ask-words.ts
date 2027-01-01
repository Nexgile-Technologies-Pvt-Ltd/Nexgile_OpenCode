/** The addresses of Ask (USE-10), and what it says of examples, of steps and of questions that have no answer. */
import type { TFunction } from 'i18next'
import { MAP_ASK_LIMITS, type MapAnswer, type MapAskExample, type MapAskReason } from '@nexgile/platform-client'
import type { AnswerCard } from '@nexgile/shared/databases/answer'
import { numberInWords, unitBeside } from '@nexgile/shared/databases/answer-words'
import { activeLanguage, formatDateTime } from '../../format'
import { mapPath } from '../paths'
import type { Asked } from './ask-book'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** Of a question only its id stands in the address: the browser's history and a proxy's log keep addresses. */
export const askPath = (orgSlug: string, id: string | null = null): string => mapPath(orgSlug, 'ask', id === null ? '' : `question=${encodeURIComponent(id)}`)
/** The question that the address names. `isWrong`: it can be none. */
export function askedIn(search: string): { id: string | null; isWrong: boolean } {
  const id = new URLSearchParams(search).get('question')
  return id === null ? { id: null, isWrong: false } : UUID.test(id) ? { id: id.toLowerCase(), isWrong: false } : { id: null, isWrong: true }
}

/**
 * The words that a link of the bot in a channel (USE-4) brings along for everybody but whoever asked: `#ask=How%20many…&from=chat`. A fragment goes to no server. They are only shown,
 * and asked when this person says so; null: there are none that can be a question.
 */
export function wordsIn(hash: string): string | null {
  const words = new URLSearchParams(hash.replace(/^#/, '')).get('ask')?.trim() ?? ''
  return words === '' || words.length > MAP_ASK_LIMITS.questionChars ? null : words
}

/** What is asked when somebody presses an example. A page that somebody kept is called as its question. */
export const exampleQuestion = ({ kind, text }: MapAskExample, t: TFunction): string => (kind === 'page' ? text : t(`companyMap.ask.example.${kind}`, { what: text }))
/** What stands on it. */
export const exampleLabel = ({ kind, text }: MapAskExample, t: TFunction): string => (kind === 'table' ? t('companyMap.ask.example.tableShort', { what: text }) : text)

export function stepWords(step: Asked['step'], t: TFunction): string {
  if (step === null) return t('companyMap.ask.step.begin')
  return step.source === null || step.do === 'wait' ? t(`companyMap.ask.step.${step.do}`) : t(`companyMap.ask.step.${step.do}In`, { source: step.source })
}

/** With a part of the question where the reason is about one. */
const ABOUT: ReadonlySet<MapAskReason> = new Set(['meaning', 'missing', 'hidden'])
export const reasonWords = ({ why, of }: MapAnswer['reasons'][number], t: TFunction): string => (of !== null && ABOUT.has(why) ? t(`companyMap.ask.why.${why}Of`, { of }) : t(`companyMap.ask.why.${why}`))

/** "200 customers", or null where the card has no single number. */
export function numberWords({ kind, value, unit }: Pick<AnswerCard, 'kind' | 'value' | 'unit'>): string | null {
  if (kind !== 'number' || value === null) return null
  const beside = unitBeside(unit)
  return `${numberInWords(value, unit, activeLanguage())}${beside === null ? '' : ` ${beside}`}`
}

const MARKS = /([\\`*_[\]<>#|])/g
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim().replace(MARKS, '\\$1')
/**
 * An answer as the text of a chat (Go on in Cowork): the number, when it was asked and of what, whether two ways agreed, and the statement, so that a chat can go on from
 * there. A name or a word of a source is text in it, and never a sign of Markdown.
 */
export function answerText({ card, connection }: Pick<MapAnswer, 'card' | 'connection'>, t: TFunction): string {
  if (!card) return ''
  const number = numberWords(card)
  const rows = card.points === null ? [] : card.points.labels.slice(0, 20).map((label, at) => `- ${plain(label)}: ${card.points!.series.map(({ name, values }) => [name && `${plain(name)} `, numberInWords(values[at] ?? '', card.unit, activeLanguage())].join('')).join(', ')}`)
  const facts = [
    [connection?.name ?? card.connection, ...card.tables].filter(Boolean).map((name) => plain(name!)).join(', '),
    card.askedAt === null ? null : t('dataAnswer.askedAt', { time: formatDateTime(card.askedAt) }),
    t(`dataAnswer.check.${card.check.state}`),
  ].filter(Boolean)
  return [
    `**${number === null ? plain(card.kind === 'nothing' ? t('dataAnswer.doesNotSay') : card.question) : plain(number)}**${card.period === null ? '' : ` (${plain(card.period)})`}`,
    ...(rows.length > 0 ? [rows.join('\n')] : []),
    ...(card.why === null ? [] : [plain(card.why)]),
    facts.join(' · '),
    ...(card.statement === null ? [] : [fenced(card.statement)]),
  ].join('\n\n')
}
/** A statement may hold the sign that ends a block of code. */
function fenced(statement: string): string {
  const longest = Math.max(2, ...[...statement.matchAll(/`+/g)].map(([marks]) => marks.length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}sql\n${statement}\n${fence}`
}
