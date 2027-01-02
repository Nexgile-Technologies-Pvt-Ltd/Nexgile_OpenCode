/** The addresses of Ask (USE-10), its numbers in words, and an answer as the text of a chat. */
import type { TFunction } from 'i18next'
import { MAP_ASK_LIMITS, type MapAnswer } from '@nexgile/platform-client'
import type { AnswerCard } from '@nexgile/shared/databases/answer'
import { checkOf, lineName, numberInWords, periodInWords, withNames } from '@nexgile/shared/databases/answer-words'
import { restsInWords, sourceInWords, sourcesIn } from '@nexgile/shared/databases/missing'
import { numberWords as inWords, warningsOf } from '@/components/company-map/asked-words'
import { activeLanguage, formatDateTime } from '../../format'
import { mapPath } from '../paths'

export { cannotWords, exampleLabel, exampleQuestion, reasonWords, saidOf, stepWords } from '@/components/company-map/asked-words'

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

/** "200 customers", or null where the card has no single number. */
export const numberWords = (card: Pick<AnswerCard, 'kind' | 'value' | 'unit'>): string | null => inWords(card, activeLanguage())

const MARKS = /([\\`*_[\]<>#|])/g
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim().replace(MARKS, '\\$1')
/**
 * An answer as the text of a chat (Go on in Cowork): the number with what is missing in it, when it was asked and of what, whether two ways agreed, and the statement, so that a chat can go on from
 * there. A name or a word of a source is text in it, and never a sign of Markdown.
 */
export function answerText({ card: asKept, connection }: Pick<MapAnswer, 'card' | 'connection'>, t: TFunction): string {
  if (!asKept) return ''
  const card = withNames(asKept, activeLanguage())
  const number = numberWords(card)
  const checked = checkOf(card.check, activeLanguage())
  const { below } = restsInWords(card, activeLanguage(), (key, values) => t(key, values))
  const said = (all: readonly string[]) => (all.length === 0 ? [] : [all.map(plain).join('\n\n')])
  const rows = card.points === null ? [] : card.points.labels.slice(0, 20).map((label, at) => `- ${plain(lineName(label, (key) => t(key)))}: ${card.points!.series.map(({ name, values }) => [name && `${plain(name)} `, numberInWords(values[at] ?? '', card.unit, activeLanguage())].join('')).join(', ')}`)
  // whoever goes on in the chat reads there too that a source is a copy, and how old it is
  const sources = card.from?.length ? sourcesIn(card.from).map((one) => sourceInWords(one, activeLanguage(), (key, values) => t(key, values))) : [connection?.name ?? card.connection]
  const facts = [
    [...sources, ...card.tables].filter(Boolean).map(plain).join(', '),
    card.askedAt === null ? null : t('dataAnswer.askedAt', { time: formatDateTime(card.askedAt) }),
    card.checkedNumber !== undefined && card.check.state === 'none' ? t('dataAnswer.checkedNumber') : plain(t(checked.key, checked.values)),
  ].filter(Boolean)
  return [
    `**${number === null ? plain(card.kind === 'nothing' ? t('dataAnswer.doesNotSay') : card.question) : plain(number)}**${card.period === null ? '' : ` (${plain(periodInWords(card.period, activeLanguage()))})`}`,
    ...said(warningsOf(card, t, activeLanguage())),
    ...(rows.length > 0 ? [rows.join('\n')] : []),
    ...(card.why === null ? [] : [plain(card.why)]),
    facts.join(' · '),
    ...said([...below, ...(card.differs ?? []), ...(card.outsideMap ? [t('dataAnswer.outsideMap')] : []), ...(card.ownRows ? [t('dataAnswer.ownRows')] : [])]),
    ...(card.statement === null ? [] : [fenced(card.statement)]),
  ].join('\n\n')
}
/** A statement may hold the sign that ends a block of code. */
function fenced(statement: string): string {
  const longest = Math.max(2, ...[...statement.matchAll(/`+/g)].map(([marks]) => marks.length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}sql\n${statement}\n${fence}`
}
