/**
 * USE-4 (#2468): what the bot of a chat program says about a question for a number of the organisation. English, like the rest of what it says. Pure.
 *
 * Two kinds of messages. `dataMessage` makes those that can be made again at any time, because nothing of an answer is in them. `answerShown` and `askedBack` hold what was
 * counted: they are made once, go to the chat program, and are kept nowhere (work.ts).
 */
import { type Button, type Chart, CHART_LIMITS, type Message, plain } from '@nexgile/agent-runtime/chat'
import type { DataAnswerCard, DataNoAnswer, MapAnswer, MapAskReason } from '@nexgile/platform-client'
import { OWN_ROWS } from '@nexgile/shared/databases/answer'
import { isKnownNote } from '@nexgile/shared/databases/answer-notes'
import { changeOf, EMPTY_LINE, isInTime, isSafe, lineName, unitBeside, withNames } from '@nexgile/shared/databases/answer-words'
import { insteadInWords } from '@nexgile/shared/databases/missing'
import type { RowsPart } from '../../../data-connections/ask.ts'
import { checkInWords, restsSaid, rowsOf, said, timeIn, withAllSaid, withUnit } from '../../../data-connections/answer-says.ts'
import { emailTranslator } from '../../../notifications/email/templates/layout.ts'

/** Why an answer is not for everybody in the channel. `rights`: what it needs is not open for all of them. */
export type AloneWhy = 'guest' | 'other_company' | 'bot' | 'not_linked' | 'no_member' | 'too_many' | 'rights' | 'room' | 'unknown' | 'asked'
/** Why there is none. Each is a sentence that says nothing about a source. */
export type NotWhy = 'access' | 'source' | 'off' | 'no_model' | 'budget' | 'limited' | 'rules' | 'away' | 'again' | 'people'

export type DataEnd =
  /** An answer, or a question of the bot, stands there. What it says is not kept. */
  | { what: 'shown' }
  /** It went to the person alone. */
  | { what: 'alone'; name: string }
  /** Somebody pressed what they mean, and the answer stands below. */
  | { what: 'chosen'; by: string; text: string }
  | { what: 'not'; why: NotWhy }

export interface DataContent {
  personId: string
  /** `all`: in a channel, with the rights of everybody who is there. `me`: in the chat with the person alone, with their own. */
  to: 'all' | 'me'
  /** The channel in which it was asked, also when the answer comes to the person alone. */
  roomId: string | null
  /** Its words, until the question stands under the id of this message in `company_map_asked`. */
  question: string | null
  /** The message whose question is asked once more, with other rights. */
  of: string | null
  /** The question that it goes on from. */
  follows: string | null
  why: AloneWhy | null
  /** Who keeps it from being for everybody, by the name that everybody in the channel reads. */
  whose?: string
  /** So often the button of an end was pressed. */
  round?: number
  end: DataEnd | null
  /** Of an answer that stands there: where somebody writes down what is right. */
  source?: { id: string; table: { schema: string; name: string } | null }
  /** It has several rows, and no number of them stands for all. */
  hasRows?: true
}
/** "This is wrong": what somebody writes below an answer. Their words and their number are not kept here: they go to the agent that looks why (company-map/wrong), or become a note about the source. */
export interface DataNoteContent {
  /** The message with the answer. */
  of: string
  /** The agent can look why. Without it there is only the note. */
  isLooked?: true
  hasRows?: true
  /** The table of a source that a note can be about. */
  connectionId?: string
  source?: string
  table?: { schema: string; name: string }
  problem?: string
  kept?: { by: string }
  told?: { by: string; link: string }
}
export interface DataContents {
  data: DataContent
  data_note: DataNoteContent
}

const lines = (...parts: ReadonlyArray<string | false | null | undefined>): string => parts.filter(Boolean).join('\n\n')
export const shortened = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most - 1).toWellFormed()}…` : text)
const roomName = (name: string | null): string => (name === null ? 'a channel' : `#${said(name.replace(/^#/, ''), 100)}`)

export const LOOKS = 'I look it up …'
/** In a channel. That not everybody has the same rights is all that it says. */
const ALONE = (name: string): string => `${said(name, 100)}, not everybody in this channel may see what this needs. So the answer comes only to you.`
export const NO_SOURCE = 'There is no source that you may ask. Whoever looks after the sources can open one for you.'
const NOT: Readonly<Record<NotWhy, string>> = {
  access: 'This question was not answered: whoever asked may not ask here any more.',
  source: NO_SOURCE,
  off: 'Questions about numbers are switched off here.',
  no_model: 'No AI model answers questions yet. An administrator connects one in the settings of the app.',
  budget: 'I cannot answer this now: the money for AI is used up. An administrator can allow more in the app.',
  limited: 'Too many questions are asked at this moment. Try it again in a minute.',
  rules: 'A rule of your organisation for messages to an AI model holds this question back. Ask it in the app.',
  away: 'I could not answer this now. Try it again in a moment.',
  again: 'I found no way to answer this. Ask it in other words.',
  people: 'People come into this channel while I look this up. Ask once more when everybody is here.',
}
const RETRIES: ReadonlySet<NotWhy> = new Set(['limited', 'away', 'again', 'people'])

/** To the person alone: what keeps the answer out of the channel in which they asked. */
export function whyAlone({ why, whose }: Pick<DataContent, 'why' | 'whose'>, room: string | null): string | null {
  const [at, who] = [roomName(room), whose === undefined ? 'Somebody' : `**${said(whose, 100)}**`]
  switch (why) {
    case null: return null
    case 'asked': return `Asked in ${at}, and counted with your own rights. Only you see this.`
    case 'rights': return `Asked in ${at}. Somebody there may not see what this needs, so the answer comes only to you.`
    case 'guest': return `Asked in ${at}. ${who} is a guest there, and a guest sees nothing of a source. So the answer comes only to you.`
    case 'other_company': return `Asked in ${at}, which people of another company read too. So the answer comes only to you.`
    case 'bot': return `Asked in ${at}. ${who} is another program that reads along there, and nobody knows where it brings what it reads. So the answer comes only to you.`
    case 'not_linked': return `Asked in ${at}. ${who} has not connected an account there, so nobody knows what they may see. The answer comes only to you.`
    case 'no_member': return `Asked in ${at}. ${who} is no member of the organisation any more, so the answer comes only to you.`
    case 'too_many': return `Asked in ${at}. Too many people are there to look at the rights of each one, so the answer comes only to you.`
    case 'room': return `Asked in ${at}. No numbers are shown in that channel: somebody chose so in the settings. The answer comes only to you.`
    case 'unknown': return `Asked in ${at}. The chat program does not say who reads there, so the answer comes only to you.`
  }
}

export const ME_LABEL = 'Ask with my rights, only for me'
const AGAIN_LABEL = 'Try again'
export const WRONG_LABEL = 'This is wrong'
/** The names of the fields in which somebody writes what is right, and the number. */
export const RIGHT_FIELD = 'right'
export const NUMBER_FIELD = 'number'
/** Slack takes 3,000 characters, and some browsers a little more than 2,000. */
const LONGEST_LINK = 2000
/**
 * To the question in the app. Only whoever asked it finds it there: for the others of a channel, who have read it, its words go along behind the `#`, so that they can ask it
 * with their own rights. What stands there is sent to no server.
 * They do not stand at the end: the app takes the signs of a sentence away there, and a question ends with one.
 */
export function askLink(publicUrl: string, slug: string, id: string, question: string | null = null): string {
  const link = `${publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(slug)}/map/ask?question=${id}`
  const whole = question === null ? link : `${link}#ask=${encodeURIComponent(question.toWellFormed())}&from=chat`
  return whole.length > LONGEST_LINK ? link : whole
}

/**
 * Whether a message, as a chat program gives it, is an answer with something of a source in it: each has the link to the question, or a button that belongs to one. Of a saved
 * thread (knowledge/threads) such a message is left out: everybody who can read the thread later would have the number, and it would be kept on our side.
 */
export const holdsAnswer = (message: unknown): boolean => /\/map\/ask\?question=[0-9a-f-]{36}|\bd(?:me|w|r|x):[0-9a-f]{8}-[0-9a-f-]{27}/.test(JSON.stringify(message) ?? '')

/** A message that can be made again. Null: what stands there is an answer, and nobody here knows it any more. */
export function dataMessage({ end }: DataContent, { id, agent }: { id: string; agent: string }): Message | null {
  if (end === null) return { text: LOOKS, agent }
  switch (end.what) {
    case 'shown': return null
    case 'alone': return { text: ALONE(end.name), agent }
    case 'chosen': return { text: `**${said(end.by, 100)}** chose: ${said(end.text, 300)}`, agent }
    case 'not': return { text: NOT[end.why], agent, ...(RETRIES.has(end.why) ? { buttons: [{ label: AGAIN_LABEL, choice: `dr:${id}` }] } : {}) }
  }
}

// ── what was counted ──────────────────────────────────────────────────────────

const listOf = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)
const VALUES_SAID = 4
/** `region North`, `region North and South`, `region: 12 of them`. Everybody who reads it may see exactly these. */
export function partInWords(part: readonly RowsPart[]): string | null {
  const own = [...new Set(part.flatMap(({ column, values }) => (column === null || values === null ? [] : [`${said(column.replaceAll('_', ' ').toLowerCase(), 60)}${values.length > VALUES_SAID ? `: ${values.length} of them` : ` ${listOf(values.map((value) => said(value, 60)))}`}`])))]
  return own.length === 0 ? null : listOf(own.slice(0, 3))
}

export interface Shown {
  id: string
  agent: string
  to: DataContent['to']
  link: string
  timeZone: string
  /** Of which channel, and why it is not there. */
  aside: string | null
  /** Whoever asked may see more than everybody in the channel. */
  isLess: boolean
  /** Rows that stand in the message. */
  rows: number
}

/** What the chat program draws below the numbers: several rows, or a number with those before it. Null: it would say nothing, or not the same. */
export function chartIn({ points, question, unit }: Pick<DataAnswerCard, 'points' | 'question' | 'unit'>, row: 'first' | 'last' | 'all'): Chart | null {
  if (!points || points.isCut || points.labels.length < 3 || points.labels.length > CHART_LIMITS.labels || points.series.length > CHART_LIMITS.series) return null
  if (points.series.some(({ values }) => values.some((value) => value === null || !isSafe(value)))) return null
  return {
    title: said(question, CHART_LIMITS.titleChars), isLine: isInTime(points, row) && points.labels.length > 6, labels: points.labels.map((label) => lineName(label, () => EMPTY_LINE)),
    series: points.series.map(({ name, values }) => ({ name: name || (points.series.length > 1 ? EMPTY_LINE : unitBeside(unit, 'en')) || unit || 'Number', values: values.map(Number) })),
  }
}

const meButton = (id: string): Button => ({ label: ME_LABEL, choice: `dme:${id}` })
const openButton = (link: string): Button => ({ label: 'Open', link })

export function answerShown(asKept: DataAnswerCard, part: readonly RowsPart[], { id, agent, to, link, timeZone, aside, isLess, rows: most }: Shown): Message {
  const card = withAllSaid(withNames(asKept, 'en'))
  const change = changeOf(card, 'en')
  const chart = chartIn(card, card.look?.row ?? (card.kind === 'rows' ? 'all' : 'last'))
  const { rows, more } = card.kind === 'rows' ? rowsOf(card, most) : { rows: [], more: 0 }
  const number = card.value === null ? null : `${withUnit(card.value, card.unit)}${change ? `, ${said(String(emailTranslator()(change.key, change.values)))}` : ''}`
  const list = rows.map(({ label, value }) => `- ${said(label, 100)}: ${value === null ? 'nothing' : withUnit(value, card.unit)}`).join('\n')
  const asked = said(card.question, 200)
  const { beside, below, from } = restsSaid(card, timeZone)
  const about = `${asked.replace(/[\s?？!.]+$/, '')}${card.period && !card.question.toLowerCase().includes(card.period.toLowerCase()) ? `, ${said(card.period, 120)}` : ''}${/[?？]\s*$/.test(asked) ? '?' : '.'}${from === null ? ` Out of **${said(card.connection, 100)}**, ${plain(timeIn(card.askedAt!, timeZone))}.` : ''}`
  const words = partInWords(part)
  const only = to === 'all' ? (words !== null ? `Only what everybody in this channel may see: ${words}.` : card.ownRows || isLess ? 'Only what everybody in this channel may see.' : null)
    : card.ownRows ? `${plain(OWN_ROWS)}${words === null ? '' : `: ${words}`}.` : null
  return {
    text: lines(aside, number, beside, list, more > 0 && `And ${more} more in the app.`, (card.differs ?? []).slice(0, 3).map((one) => said(one, 400)).join('\n'), about, from, below, only, plain(checkInWords(card))),
    agent, ...(chart && { chart }),
    buttons: [...(to === 'all' && (isLess || only !== null) ? [meButton(id)] : []), openButton(link), { label: WRONG_LABEL, choice: `dx:${id}` }],
  }
}

/** What somebody can press for an option is the option itself, so that nobody has to keep it. */
export function askedBack({ question, options }: NonNullable<MapAnswer['which']>, { id, agent, aside }: Pick<Shown, 'id' | 'agent' | 'aside'>): Message {
  const isLong = options.some((option) => option.length > 70)
  return {
    text: lines(aside, `**${question === null ? 'This can mean several things. Which one do you mean?' : said(question, 400)}**`, isLong && options.map((option, i) => `${i + 1}. ${said(option)}`).join('\n')),
    agent,
    buttons: options.map((option, i) => ({ label: isLong ? shortened(`${i + 1}. ${option}`, 75) : option, choice: `dw:${id}:${option}`, ...(i === 0 ? { isMain: true } : {}) })),
  }
}

const REASON: Readonly<Record<MapAskReason, (of: string | null) => string>> = {
  meaning: (of) => `Nobody has said what ${of ?? 'one of its words'} means here.`,
  missing: (of) => `No source that may be asked here has anything about ${of ?? 'it'}.`,
  future: () => 'The sources know what was, not what will be.',
  hidden: (of) => `${of ?? 'Something that it needs'} may not be seen here.`,
  list: () => 'It asks for rows, and I give a number.',
  reason: () => 'The sources say how much and how many, not why.',
  change: () => 'I only read, and change nothing.',
  other: () => 'It is no question about what stands in the sources. For work on code, write "task:" before it.',
  unsure: () => 'Two ways of counting did not give the same, so I show no number.',
}
const NO: Readonly<Record<DataNoAnswer['why'], string>> = {
  away: 'The source does not answer now. Try it again in a moment.',
  limit: 'A limit of the source, or of the day, is reached.',
  closed: 'Something that it needs may not be seen here.',
  changed: 'Something that it was counted with is not there any more.',
  stopped: 'What it rests on has changed in its source or was stopped, and nobody has put it right yet.',
  no_rows: 'The source was asked, and has nothing to count for this.',
  no_value: 'The source was asked, and has no number for this.',
  other: 'The source was asked, and it could not be counted.',
}
/** There is no number. In a channel nothing is said of what is somewhere else, because nobody there knows it from here. */
export function noNumber({ result, reasons, no, closest }: Pick<MapAnswer, 'result' | 'reasons' | 'no' | 'closest'>, { id, agent, to, link, aside, isLess }: Pick<Shown, 'id' | 'agent' | 'to' | 'link' | 'aside' | 'isLess'>): Message {
  const instead = no?.instead && (to === 'me' || no.instead.missing) ? insteadInWords(no.instead, 'en', (key, values) => String(emailTranslator()(key, values))).map((one) => said(one, 700)).join(' ') : ''
  const why = result === 'none' ? reasons.map((one) => REASON[one.why](one.of === null ? null : `“${said(one.of, 100)}”`)).join(' ') 
    : no === null ? null : no.instead?.missing ? instead : no.why === 'away' && no.source !== undefined && to === 'me' ? [`“${said(no.source, 100)}” does not answer now. Try it again in a moment.`, instead].filter(Boolean).join(' ') : to === 'me' && no.why === 'no_rows' && isKnownNote(no.message) ? said(no.message, 400) : `${NO[no.why]}${to === 'me' && ['changed', 'stopped', 'limit', 'other'].includes(no.why) ? ` ${said(no.message, 400)}` : ''}`
  return {
    text: lines(aside, '**I have no number for this.**', why, to === 'me' && closest.length > 0 ? `Closest that can be answered: ${closest.map(({ text }) => `“${said(text, 200)}”`).join(', ')}.` : null),
    agent,
    buttons: [...(to === 'all' && isLess ? [meButton(id)] : []), ...(result === 'no' && no?.why === 'away' ? [{ label: AGAIN_LABEL, choice: `dr:${id}` }] : []), ...(to === 'me' ? [openButton(link)] : [])],
  }
}

// ── what is right ──────────────────────────────────────────────────────────

export const RIGHT_CHARS = 600
const PROMISE = 'The agent looks why. When the company map is the reason, it proposes a better one, and a person decides.'
/** A sentence for the agent, and the right number for whoever knows it. Whoever knows a rule of the source writes it down as a note instead, which counts at once. */
export function noteMessage({ source, table, problem, kept, told, of, isLooked, hasRows }: DataNoteContent, { id, agent }: { id: string; agent: string }): Message {
  if (told) return { text: `**${said(told.by, 100)}** said that this is wrong. The agent looks why, and ${said(told.by, 100)} hears in the app what comes of it.`, agent, buttons: [{ label: 'What became of it', link: told.link }] }
  const about = table && source !== undefined ? `${table.schema}.${table.name}` : null
  if (kept) return { text: `**${said(kept.by, 100)}** wrote down what is right about ${said(about ?? '', 200)} in **${said(source ?? '', 100)}**. It counts for everybody who asks it.`, agent, buttons: [{ label: 'Ask again', choice: `dr:${of}`, isMain: true }] }
  const rows = about === null ? [] : [{ name: 'About', value: `${about}, ${source}` }]
  const why = problem === undefined ? {} : { problem }
  const keep = { label: isLooked ? 'Write it down as a note' : 'Write it down', choice: `dn:${id}` }
  if (!isLooked) {
    const how = `Say it in a sentence that is true, such as “Orders with the state test do not count.” It counts for everybody who asks ${source}.`
    return {
      text: lines('**What is right?**', plain(how)), agent,
      card: { title: 'What is right?', asked: null, text: how, rows, notes: [], ...why, fields: [{ kind: 'text', name: RIGHT_FIELD, label: 'What is right', isLong: true, isRequired: true, longest: RIGHT_CHARS }] },
      buttons: [{ ...keep, isMain: true }],
    }
  }
  const rule = about === null ? [] : [`Do you know a rule of ${source} that always holds, such as “Orders with the state test do not count”? Write it down as a note. Then it counts at once for everybody who asks ${source}.`]
  return {
    text: lines('**What is wrong?**', plain(PROMISE)), agent,
    card: {
      title: 'What is wrong?', asked: null, text: PROMISE, rows, notes: rule, ...why,
      fields: [
        { kind: 'text', name: RIGHT_FIELD, label: 'What is wrong', hint: hasRows ? 'Write which row it is, and the right number when you know it.' : 'In your own words, without names of people.', isLong: true, longest: RIGHT_CHARS },
        ...(hasRows ? [] : [{ kind: 'text' as const, name: NUMBER_FIELD, label: 'The right number, if you know it', hint: 'Without a currency or a unit, such as 1234.5. As many digits as you write have to be right.', longest: 60 }]),
      ],
    },
    buttons: [{ label: 'Send', choice: `dt:${id}`, isMain: true }, ...(about === null ? [] : [keep])],
  }
}

export const DATA_WORDS = {
  no_right: 'To ask for a number you need the role Editor. An owner or an admin can give it to you.',
  room_full: (most: number) => `In this channel ${most} questions for a number were asked in the last 24 hours, which is the most. Ask in the app, or in our own chat.`,
  person_full: (most: number) => `You have asked ${most} questions for a number here in the last 24 hours, which is the most. Ask in the app.`,
  no_look: 'This answer cannot be looked at any more: it is old, the company map has changed since, or its sources are not open for you. Ask the question yourself, and say it of your answer.',
  no_question: 'This question is not there any more. Ask it once more in your own words.',
} as const
