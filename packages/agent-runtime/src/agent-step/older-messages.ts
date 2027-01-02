/**
 * What an agent hears of the older messages of a long conversation (CHT-5): a summary, which a model has written and the person may correct, and
 * beside it what a program has copied out of the messages, because a model can lose a number. Pure.
 */
import { signsIn } from '../content-checks/signs.ts'
import type { Json } from '../contracts/index.ts'
import { wholeCharacters } from './data-text.ts'

/** A line of the summary. */
export type SummaryPoint = {
  text: string
  /** The messages of the person that it comes from, by their numbers. Empty: it is known of none. */
  turns: number[]
  /** When the newest of them was written. A line that the person has written themselves: when they did. */
  at: string
}
/** What stood in one message and must not get lost: amounts, numbers, days, and the signs of hidden values. */
export type KeptWords = {
  turn: number
  by: 'person' | 'agent'
  at: string
  values: string[]
  /** The words around them. Null: there is no room for them any more. */
  words: string | null
}
/** What the agent has done or was allowed to do, as the tables of the Runtime say it. */
export type KeptAct = {
  turn: number
  at: string
  /** Of the attempt or of the approval: how it stands can change after it came into the summary. */
  id: string
  /** The name of the tool. */
  action: string
  /** Its input in one line. Null: it is deleted. */
  with: string | null
  state: 'done' | 'failed' | 'unknown' | 'approved' | 'refused' | 'over' | 'withdrawn' | 'open'
}
export type ChatSummary = { points: SummaryPoint[]; kept: KeptWords[]; acts: KeptAct[] }

/** One message of the person with its answer. */
export interface OlderMessage {
  turn: number
  at: string
  said: string
  /** The names of the files that came with it. Left out: none did. */
  files?: readonly string[]
  /** Of one that did not come to its end: what there is of it, and why. */
  answer: string
}

export const NOTHING_KEPT: ChatSummary = { points: [], kept: [], acts: [] }

/** The points of a summary are written anew when they are longer than this. */
export const LONGEST_POINTS = 4_000
/** More characters than this are never kept, whoever writes them. */
export const MOST_OF_POINTS = 8_000
const LONGEST_POINT = 600
/** Bytes of each part. Together they lie in one row, and never in the object store, from which they would go with the run that made them. */
const MOST_BYTES = { points: 24_000, kept: 20_000, keptWords: 10_000, acts: 14_000 }
/** So much of what the program has copied goes to the model with its words, the newest first, and so much in all. */
const KEPT_WITH_WORDS = 2_000
const MOST_OF_KEPT = 5_000
const MOST_OF_ACTS = 3_000
/** Of the numbers in one message. A table that somebody has pasted is no list of what matters. */
const VALUES_OF_A_MESSAGE = 40
/** So many characters stand around a value. */
const AROUND = 50
const LONGEST_WORDS = 400
/** Of the input of an action, and of one value in it. */
const LONGEST_INPUT = 300
const LONGEST_FIELD = 80

// --- What a program copies -------------------------------------------------------------------------------------------------------------------

const D = String.raw`\p{Nd}`
/** Of a language that writes spaces between its words: in the others, the next word begins right behind a number. */
const L = String.raw`[\p{L}--[\p{Ideographic}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]]`
const NUMBER = String.raw`${D}{1,15}(?:(?:[.,'’]${D}{2,3}|[ \u00A0\u202F]${D}{3})(?!${D})){0,6}(?:[.,]${D}{1,6})?(?!${D})`
const CURRENCY = String.raw`(?:\p{Sc}|[円元원]|(?:[A-Z]{3}|eur|usd|gbp|chf|inr|[Ee]uros?|[Dd]ollars?|[Pp]ounds?|[Ff]rancs?|[Ff]ranken|[Rr]upees?)(?!${L}))`
const YEAR = String.raw`(?:19|20)${D}{2}`
/** The first of these that fits at a place counts. */
const VALUES = new RegExp(
  String.raw`(?<!${L}|${D})(?:${[
    String.raw`[\p{L}${D}._%+\-]{1,64}@[\p{L}${D}\-]{1,63}(?:\.[\p{L}${D}\-]{1,63}){1,5}`,
    String.raw`${D}{4}-${D}{2}-${D}{2}(?:[T ]${D}{2}:${D}{2})?`,
    String.raw`${D}{1,2}[.\/]${D}{1,2}[.\/]${D}{2,4}`,
    String.raw`${D}{1,2}(?:\.|st|nd|rd|th)?[ \u00A0]${L}{3,10}\.?[ \u00A0]${YEAR}`,
    String.raw`${L}{3,10}\.?[ \u00A0]${D}{1,2}(?:st|nd|rd|th)?,[ \u00A0]${YEAR}`,
    // INV-2026-118, RE4711, AB12/C, EUR500
    String.raw`${L}{1,12}[\-_\/#.:]?${D}(?:${L}|${D}){0,30}(?:[\-_\/.,](?:${L}|${D}){1,30}){0,6}`,
    String.raw`${CURRENCY}[ \u00A0]?-?${NUMBER}`,
    String.raw`${D}{1,3}(?:\.${D}{1,3}){3}(?![.,]?${D})`,
    String.raw`${D}{1,30}(?:[\-\/]${D}(?:${L}|${D}){0,30}){1,6}`,
    String.raw`${NUMBER}[ \u00A0]?(?:${CURRENCY}|%)`,
    NUMBER,
  ].map((one) => `(?:${one})`).join('|')})(?!${L}|${D})`,
  'gv',
)
/** "3 invoices" is no number that anybody asks for later. */
const DIGITS = /\p{Nd}/gu
const FEWEST_DIGITS = 3
const HAS_UNIT = /[\p{Sc}円元원%@]|(?<!\p{L})(?:[A-Z]{3}|euros?|dollars?|pounds?|francs?|franken|rupees?)(?!\p{L})/iu

export interface FoundValue {
  start: number
  end: number
  value: string
}

/** The amounts, numbers, days and addresses in a text, and the signs of hidden values, in their order. */
export function valuesIn(text: string): FoundValue[] {
  const signs = signsIn(text).map(({ start, end, sign }): FoundValue => ({ start, end, value: sign }))
  const found = [...text.matchAll(VALUES)].flatMap(({ 0: value, index: start }): FoundValue[] => {
    const end = start + value.length
    if (signs.some((sign) => sign.start < end && start < sign.end)) return []
    return HAS_UNIT.test(value) || (value.match(DIGITS)?.length ?? 0) >= FEWEST_DIGITS ? [{ start, end, value }] : []
  })
  return [...signs, ...found].sort((a, b) => a.start - b.start)
}

/** Two ways to write one value: "EUR 5,000" and "eur 5,000". */
const sameValue = (value: string): string => value.replace(/[\s\u00A0\u202F]+/g, '').toLowerCase()

/** What a program keeps of these messages. `known`: what it has kept before, which is not kept once more. */
export function keptOf(messages: readonly OlderMessage[], known: readonly KeptWords[] = []): KeptWords[] {
  const there = new Set(known.flatMap(({ values }) => values.map(sameValue)))
  const all: KeptWords[] = []
  for (const { turn, at, said, files = [], answer } of messages) {
    if (files.length > 0) all.push({ turn, by: 'person', at, values: [...files], words: `With this came: ${files.map((name) => `"${name}"`).join(', ')}.` })
    for (const [by, text] of [['person', said], ['agent', answer]] as const) {
      const fresh: FoundValue[] = []
      for (const found of valuesIn(text)) {
        const same = sameValue(found.value)
        if (there.has(same)) continue
        if (fresh.length === VALUES_OF_A_MESSAGE) break
        there.add(same)
        fresh.push(found)
      }
      if (fresh.length > 0) all.push({ turn, by, at, values: fresh.map(({ value }) => value), words: wordsAround(text, fresh) })
    }
  }
  return all
}

function wordsAround(text: string, values: readonly FoundValue[]): string {
  const pieces: Array<{ start: number; end: number }> = []
  let left = LONGEST_WORDS
  for (const { start, end } of values) {
    const last = pieces.at(-1)
    if (last && end <= last.end) continue
    const from = Math.max(last?.end ?? 0, wordBorder(text, Math.max(0, start - AROUND), 1))
    const to = wordBorder(text, Math.min(text.length, end + AROUND), -1)
    if (to - from > left) break
    left -= to - from
    if (last && from <= last.end + 1) last.end = to
    else pieces.push({ start: from, end: to })
  }
  const words = pieces.map(({ start, end }) => text.slice(start, end).trim()).join(' … ')
  return `${(pieces[0]?.start ?? 0) > 0 ? '… ' : ''}${words}${(pieces.at(-1)?.end ?? text.length) < text.length ? ' …' : ''}`.replace(/\s+/g, ' ')
}

/** The nearest place in this direction at which no word is cut, if there is one within a few characters. */
function wordBorder(text: string, at: number, step: 1 | -1): number {
  if (at === 0 || at === text.length) return at
  for (let to = at, tries = 0; tries < 25 && to > 0 && to < text.length; to += step, tries++) if (/\s/.test(text[step === 1 ? to - 1 : to]!)) return to
  return at
}

// --- What a model writes ---------------------------------------------------------------------------------------------------------------------

const REFERENCE = /(?<![ \t])[ \t]*[([]\s{0,3}(?:\p{L}{3,12}\.?\s{1,3})?(\p{Nd}{1,6}(?:\s{0,3}(?:[-–,;&+]|and|und|to|bis)\s{0,3}(?:\p{L}{3,12}\s{1,3})?\p{Nd}{1,6}){0,20})\s{0,3}[)\]][ \t]*[.;]?$/iu
const BULLET = /^\s*(?:[-*•–]|\p{Nd}{1,3}[.)])\s+/u
const NOTHING = /^[\s"'`*.-]*nothing[\s"'`*.-]*$/i

/**
 * The lines of a summary. `of`: when each of the messages was written, by its number; a line cannot name another one. `at`: for a line that names none.
 */
export function pointsIn(text: string, of: ReadonlyMap<number, string>, at: string, longest = LONGEST_POINT): SummaryPoint[] {
  return text.split(/\r?\n/).flatMap((line): SummaryPoint[] => {
    const whole = line.replace(BULLET, '').trim()
    const named = REFERENCE.exec(whole)
    const turns = [...new Set([...(named?.[1]?.matchAll(/\p{Nd}+/gu) ?? [])].map(([digits]) => Number(digits)))].filter((turn) => of.has(turn)).sort((a, b) => a - b)
    // "(2026)" at the end of a line is no message
    const words = (turns.length > 0 ? whole.slice(0, named!.index) : whole).trim()
    if (!/[\p{L}\p{Nd}]/u.test(words)) return []
    const newest = turns.map((turn) => of.get(turn)!).sort().at(-1)
    return [{ text: shortened(words, longest), turns, at: newest ?? at }]
  })
}

/** What a model has answered. Null: it is no list of points. A line that was cut off in its middle does not count. */
export function readPoints(answer: string, isCut: boolean, messages: readonly OlderMessage[], known: readonly SummaryPoint[]): SummaryPoint[] | null {
  const text = isCut ? answer.slice(0, Math.max(0, answer.lastIndexOf('\n'))) : answer
  if (NOTHING.test(text)) return []
  // the numbers of earlier messages stand in the points that it has read
  const of = new Map([...known.flatMap(({ turns, at }) => turns.map((turn) => [turn, at] as const)), ...messages.map(({ turn, at }) => [turn, at] as const)])
  const lines = text.split(/\r?\n/).filter((line) => BULLET.test(line)).join('\n')
  const points = pointsIn(lines, of, messages.at(-1)!.at)
  if (points.length === 0) return null
  const range = messages.map(({ turn }) => turn)
  return points.map((point) => (point.turns.length > 0 ? point : { ...point, turns: range }))
}

const bytesOf = (one: unknown): number => Buffer.byteLength(JSON.stringify(one)) + 1

/** The newest of them that fit into so many bytes. */
function newestWithin<One>(all: readonly One[], most: number): One[] {
  let left = most
  const from = all.findLastIndex((one) => (left -= bytesOf(one)) < 0)
  return all.slice(from + 1)
}

/** The newest points that have room. */
export function withinRoom(points: readonly SummaryPoint[]): SummaryPoint[] {
  let left = MOST_OF_POINTS
  const from = points.findLastIndex(({ text }) => (left -= text.length) < 0)
  return newestWithin(points.slice(from + 1), MOST_BYTES.points)
}

export const lengthOf = (points: readonly SummaryPoint[]): number => points.reduce((sum, { text }) => sum + text.length, 0)

/** All that is known now, with what is new. */
export function joined(before: ChatSummary, { points, kept, acts }: ChatSummary): ChatSummary {
  const all = [...before.kept, ...kept]
  // old ones keep their values, and the words around them have no room in any message any more
  const withWords = new Set(newestWithin(all, MOST_BYTES.keptWords))
  const old = new Set(acts.map(({ id }) => id))
  return {
    points: withinRoom(points),
    kept: newestWithin(all.map((one) => (withWords.has(one) ? one : { ...one, words: null })), MOST_BYTES.kept),
    acts: newestWithin([...before.acts.filter(({ id }) => !old.has(id)), ...acts], MOST_BYTES.acts),
  }
}

/** The input of an action in one line: `invoice: INV-7; amount.value: 40`. */
export function inputInShort(input: Json): string {
  const fields: string[] = []
  const walk = (value: Json, way: string): void => {
    if (Array.isArray(value)) value.forEach((one, index) => walk(one, way === '' ? String(index + 1) : `${way}.${index + 1}`))
    else if (value !== null && typeof value === 'object') for (const [name, one] of Object.entries(value)) walk(one, way === '' ? name : `${way}.${name}`)
    else if (value !== null && value !== '') fields.push(`${way}: ${shortened(String(value).replace(/\s+/g, ' '), LONGEST_FIELD)}`)
  }
  walk(input, '')
  // the longest texts go first: an amount says more than a letter
  while (fields.length > 1 && fields.join('; ').length > LONGEST_INPUT) fields.splice(fields.indexOf(fields.reduce((a, b) => (b.length > a.length ? b : a))), 1)
  return fields.join('; ')
}

/** Cut behind a whole character, and never inside the sign of a hidden value. */
function shortened(text: string, most: number): string {
  if (text.length <= most) return text
  const end = signsIn(text).find((sign) => sign.start < most && most < sign.end)?.start ?? most
  return `${wholeCharacters(text.slice(0, end), 'end').trimEnd()} …`
}

/** Without what comes from messages that were written before this moment. */
export function newerThan({ points, kept, acts }: ChatSummary, before: Date): ChatSummary {
  const isNewer = ({ at }: { at: string }): boolean => new Date(at) >= before
  return { points: points.filter(isNewer), kept: kept.filter(isNewer), acts: acts.filter(isNewer) }
}

export const isEmptySummary = ({ points, kept, acts }: ChatSummary): boolean => points.length + kept.length + acts.length === 0
/** When the oldest message was written of which something stands here. */
export const oldestIn = ({ points, kept, acts }: ChatSummary): string | null => [...points, ...kept, ...acts].map(({ at }) => at).sort()[0] ?? null

// --- As a text -------------------------------------------------------------------------------------------------------------------------------

const namesOf = (turns: readonly number[]): string => (turns.length === 0 ? '' : ` (${turns.length === 1 ? 'message' : 'messages'} ${turns.join(', ')})`)
/** For the person who corrects it, and for the model. */
export const textOfPoints = (points: readonly SummaryPoint[]): string => points.map(({ text, turns }) => `- ${text}${namesOf(turns)}`).join('\n')

export const STATES: Record<KeptAct['state'], string> = {
  done: 'it was done', failed: 'it was not done', unknown: 'nobody knows whether it was done', approved: 'a person has approved it', refused: 'a person has refused it', over: 'nobody has approved it in time',
  withdrawn: 'the request for approval was withdrawn', open: 'a person has not decided yet',
}
const BY = { person: 'person', agent: 'agent' } as const

/** The lines that have room, the newest first, in their order. */
function linesWithin(lines: readonly string[], most: number): { lines: string[]; left: number } {
  let room = most
  const from = lines.findLastIndex((line) => (room -= line.length + 1) < 0)
  return { lines: lines.slice(from + 1), left: from + 1 }
}

/** Everything that the summary holds, as the model reads it. */
export function textOfSummary({ points, kept, acts }: ChatSummary): string {
  let withWords = KEPT_WITH_WORDS
  const copied = kept.toReversed().map(({ turn, by, values, words }): string => {
    const start = `- ${turn}, ${BY[by]}: `
    if (words === null) return `${start}${values.join(', ')}`
    const others = values.filter((value) => !words.includes(value))
    const long = `${start}"${words}"${others.length > 0 ? `; also ${others.join(', ')}` : ''}`
    if (long.length > withWords) return `${start}${values.join(', ')}`
    withWords -= long.length
    return long
  }).reverse()
  const values = linesWithin(copied, MOST_OF_KEPT)
  const done = linesWithin(acts.map(({ turn, action, with: input, state }) => `- ${turn}: ${action}${input === null || input === '' ? '' : ` (${input})`}: ${STATES[state]}.`), MOST_OF_ACTS)
  return [
    ...(points.length > 0 ? [`What was said:\n${textOfPoints(points)}`] : []),
    ...(kept.length > 0 ? [`Numbers, amounts and days, copied by a program (number of the message, who wrote it):\n${[...(values.left > 0 ? ['- [Those of older messages have no room here.]'] : []), ...values.lines].join('\n')}`] : []),
    ...(acts.length > 0 ? [`What became of the actions of the agent, by the record (number of the message):\n${[...(done.left > 0 ? ['- [Older ones have no room here.]'] : []), ...done.lines].join('\n')}`] : []),
  ].join('\n\n')
}
