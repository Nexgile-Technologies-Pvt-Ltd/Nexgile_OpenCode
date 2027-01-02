/** WIS-5 (#2367): what an answer that is asked by the clock says in a chat program, and what of it a message in the app and an email hold. English, like the rest of what Nexgile writes into other systems. */
import { plain } from '@nexgile/agent-runtime/chat'
import type { DataAnswerCard } from '@nexgile/platform-client'
import { OWN_ROWS } from '@nexgile/shared/databases/answer'
import { changeOf, EMPTY_LINE, lineName, type MapChange, mapChangesInWords, noteInLine, numberInWords, olderInWords, unitBeside, withNames } from '@nexgile/shared/databases/answer-words'
import { moreRowsThan } from '@nexgile/shared/databases/answer-notes'
import { MISSING_LIMITS, restsInWords } from '@nexgile/shared/databases/missing'
import type { NotificationPayload } from '../notifications/catalogue.ts'
import { emailTranslator } from '../notifications/email/templates/layout.ts'
import type { Missing, ToldChanges } from './clock.ts'

/** So many rows of an answer that is no single number stand in a message. */
export const ROWS_SAID = 10
export const said = (text: string, most = 300): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return plain(line.length > most ? `${line.slice(0, most - 1)}…` : line)
}
const cut = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most - 1)}…` : text)

/** The first rows of the answer, one after the other. */
export function rowsOf({ points }: Pick<DataAnswerCard, 'points'>, most = ROWS_SAID): { rows: Array<{ label: string; value: string | null }>; more: number } {
  if (!points) return { rows: [], more: 0 }
  const all = points.series.flatMap(({ name, values }) => points.labels.map((label, at) => ({ label: [lineName(label, () => EMPTY_LINE), ...(name || points.series.length > 1 ? [name.trim() || EMPTY_LINE] : [])].join(', '), value: values[at] ?? null })))
  return { rows: all.slice(0, most), more: Math.max(0, all.length - most) }
}

/** Where its rows are not all of them, it says so. A card shows that below its chart, and a message has only the sentences. */
export const withAllSaid = (card: DataAnswerCard): DataAnswerCard => (card.points?.isCut ? { ...card, says: [moreRowsThan(card.points.labels.length), ...(card.says ?? [])].slice(0, MISSING_LIMITS.missing) } : card)

/** The card as somebody reads it who has only the message: also with what two systems do not say the same about, and which of them counts. */
const forMessage = (asKept: DataAnswerCard): DataAnswerCard => {
  const card = withNames(asKept, 'en')
  return withAllSaid(card.differs ? { ...card, says: [...(card.says ?? []), ...card.differs].slice(0, MISSING_LIMITS.missing) } : card)
}

/** The first and the last one say it. */
const endsOf = (labels: readonly string[]): string[] => (labels.length > 1 ? [labels[0]!, labels.at(-1)!] : [...labels])
type AnswerPayload = Omit<NotificationPayload<'data.answer'>, 'pageId' | 'title' | 'timeZone'>
export function payloadOf(asKept: DataAnswerCard): AnswerPayload {
  const card = forMessage(asKept)
  const { rows, more } = card.kind === 'rows' ? rowsOf(card) : { rows: [], more: 0 }
  return {
    connection: card.connection, value: card.value && cut(card.value, 100), unit: card.unit, period: card.period, askedAt: card.askedAt!, change: card.change && { ...card.change, value: cut(card.change.value, 100), label: cut(card.change.label, 200) },
    rows: rows.map(({ label, value }) => ({ label: cut(label, 200), value: value && cut(value, 100) })), moreRows: more, check: card.check.state, ...(isOfTheMap(card) && { isChecked: true as const }), ...(card.check.sources && { checkedIn: card.check.sources }), ...(card.across && { ofMap: true as const }), second: card.check.state === 'differs' && card.check.value ? cut(card.check.value, 100) : null, ...(rows.length > 0 && card.older && { older: { labels: endsOf(card.older.labels).map((label) => cut(label, 200)), at: card.older.at } }), ...(card.ownRows && { ownRows: true }), ...(card.from && { from: card.from }), ...(card.missing && { missing: card.missing }), ...(card.notCounted && { notCounted: card.notCounted }), ...(card.says && { says: card.says }),
  }
}

const changesOf = ({ changes }: ToldChanges): MapChange[] => changes.map(({ kind, title, became, version, note }) => ({ kind, title: cut(title, 400), became, number: version.number, at: version.at, note: noteInLine(note) }))
/** USE-3: what of the company map says something else since the last answer, for a message to the person themselves. */
export const changesPayload = (told: ToldChanges): Pick<AnswerPayload, 'changes' | 'moreChanges'> => (told.changes.length === 0 ? {} : { changes: changesOf(told), moreChanges: told.more })

export const timeIn = (iso: string, timeZone: string): string => `${new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(iso))} (${timeZone})`
export const withUnit = (value: string, unit: string | null): string => `**${plain(numberInWords(value, unit, 'en'))}**${unitBeside(unit, 'en') ? ` ${said(unitBeside(unit, 'en')!, 40)}` : ''}`

function waysInWords({ state, value, sources = [] }: Pick<DataAnswerCard['check'], 'state' | 'value' | 'sources'>, unit: string | null): string {
  const second = sources.length === 0 ? 'the second one' : `the second one, in ${new Intl.ListFormat('en').format(sources.map((one) => one.slice(0, 100)))},`
  if (state === 'same') return sources.length === 0 ? 'Counted in two ways, and both say the same.' : `Counted in two ways, and ${second} says the same.`
  return state === 'none' ? 'Counted in one way only.' : value === null ? `Counted in two ways, and ${second} says something else.` : `Counted in two ways that differ: ${second} gives ${numberInWords(value, unit, 'en')}.`
}
/** A number that the company map has approved is not counted a second time: its formula was checked there, and the card says so as well. */
export const isOfTheMap = ({ check, checkedNumber }: Pick<DataAnswerCard, 'check' | 'checkedNumber'>): boolean => checkedNumber !== undefined && check.state === 'none'
/** What the web app says below an answer that was counted beside the company map. Without it somebody in a chat takes the number for the one of the company. */
const OUTSIDE_MAP = 'Not out of the company map: this was counted with a statement of its own.'
export const checkInWords = ({ check, checkedNumber, unit, outsideMap }: Pick<DataAnswerCard, 'check' | 'checkedNumber' | 'unit' | 'outsideMap'>): string => {
  const ways = isOfTheMap({ check, checkedNumber }) ? 'A checked number of the company map.' : waysInWords(check, unit)
  return outsideMap ? `${ways} ${OUTSIDE_MAP}` : ways
}

/** ACR-6: the sources with their times and rows, and which rows found no partner. Many of them stand with the number, a few below. Of a message that holds only so much, the app has the rest. */
const SOURCES_SAID = 6
export function restsSaid(card: Pick<DataAnswerCard, 'from' | 'missing' | 'notCounted' | 'says'>, timeZone: string): { beside: string | null; below: string | null; from: string | null } {
  const { beside, below, from } = restsInWords(card, 'en', (key, values) => String(emailTranslator()(key, values)))
  // several of them are a list: on a phone each fills two or three lines, and nobody sees where the next one begins
  const inLines = (all: readonly string[]): string | null => (all.length === 0 ? null : [...all.slice(0, SOURCES_SAID).map((one) => `${all.length > 1 ? '- ' : ''}${said(one, 600)}`), ...(all.length > SOURCES_SAID ? [`And ${all.length - SOURCES_SAID} more in the app.`] : [])].join('\n'))
  const listed = from.slice(0, SOURCES_SAID).map(({ source, at, says }) => `- **${said(source, 100)}**, ${plain(timeIn(at, timeZone))}: ${said(says)}`)
  return { beside: inLines(beside), below: inLines(below), from: listed.length === 0 ? null : ['Where it comes from:', ...listed, ...(from.length > SOURCES_SAID ? [`And ${from.length - SOURCES_SAID} more in the app.`] : [])].join('\n') }
}

/** In a channel the notes of whoever approved it are left out: not everybody there has to see the company map. */
function changesInChat(told: ToldChanges, { change, points }: Pick<DataAnswerCard, 'change' | 'points'>, timeZone: string, isForOthers: boolean): string {
  const changes = changesOf(told).map((change) => (isForOthers ? { ...change, note: null } : change))
  const say = emailTranslator()
  return mapChangesInWords({ changes, moreChanges: told.more, after: change || points ? 'anew' : 'differs' }, (key, values) => String(say(key, values)), 'en-GB', timeZone).map((line) => plain(line)).join(' ')
}

export function answerInChat(title: string, asKept: DataAnswerCard, timeZone: string, told: ToldChanges = { changes: [], more: 0 }, { isForOthers = false }: { isForOthers?: boolean } = {}): string {
  const card = forMessage(asKept)
  const change = changeOf(card, 'en')
  const { rows, more } = card.kind === 'rows' ? rowsOf(card) : { rows: [], more: 0 }
  const number = card.value === null ? null : `${withUnit(card.value, card.unit)}${change ? `, ${said(String(emailTranslator()(change.key, change.values)))}` : ''}`
  const list = rows.map(({ label, value }) => `- ${said(label, 100)}: ${value === null ? 'nothing' : withUnit(value, card.unit)}`).join('\n')
  const older = list !== '' && card.older ? olderInWords(card.older, 'en-GB', timeZone) : null
  const facts = [card.period && said(card.period, 120), `asked ${plain(timeIn(card.askedAt!, timeZone))}`].filter(Boolean).join(' · ')
  const { beside, below, from } = restsSaid(card, timeZone)
  return [`**${said(title)}**`, number, beside, list, more > 0 ? `And ${more} more on the page.` : null, facts, older && plain(String(emailTranslator()(older.key, older.values))), from, below, card.ownRows ? plain(`${OWN_ROWS}.`) : null, plain(checkInWords(card)), changesInChat(told, card, timeZone, isForOthers)].filter(Boolean).join('\n\n')
}

const SAYS: Readonly<Record<Missing['why'], string>> = {
  later: 'The database does not answer at the moment. The answer comes later, when it is there again.',
  left_out: 'The database did not answer, so there is no answer this time. The next one comes at its usual time.',
  no_rows: 'The database was asked and has no number this time.',
  no_value: 'The database was asked and has no number this time.',
  failed: 'There is no answer this time, because the question could not be asked.',
  no_right: 'A question that was asked here by the clock is not asked any more, because whoever ordered it cannot ask its database now.',
  no_place: 'This answer has no place to go any more.',
}
/** Of several sources (USE-3). */
const SAYS_OF = {
  later: (source: string) => `${source} ${plain('does not answer at the moment. The whole question is asked again by itself, and the answer comes when it is there again.')}`,
  left_out: (source: string) => `${source} ${plain('did not answer, so there is no answer this time: a number without it would be wrong. The next one comes at its usual time.')}`,
} as const
/** To the person themselves. */
export const missingInChat = (title: string, missing: Missing): string => [`**${said(title)}**`, missing.source !== undefined && Object.hasOwn(SAYS_OF, missing.why) ? SAYS_OF[missing.why as keyof typeof SAYS_OF](said(missing.source, 200)) : plain(SAYS[missing.why]), missing.why === 'failed' ? said(missing.message, 500) : null].filter(Boolean).join('\n\n')
/** To a channel: not why, which can name tables. */
export const channelMissing = (title: string | null, missing: Missing): string => [title && `**${said(title)}**`, plain(SAYS[missing.why]), missing.why === 'failed' ? 'Whoever ordered it was told why\\.' : null].filter(Boolean).join('\n\n')
