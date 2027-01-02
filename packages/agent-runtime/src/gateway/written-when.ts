/**
 * When each text of a case was written, as far as anybody knows: "tomorrow" in a mail means another day on each day on which somebody reads it
 * (`countedFromAnotherDay`). A system gives a text with its time beside it, a letter has its day above it, and a message is from when it was sent.
 */
import { type DatedText, dayOfLetter } from '@nexgile/agent-spec/claims'
import type { Json } from '../contracts/index.ts'

/** What a system calls the time of a text, the surest names first. What was changed since then still says "tomorrow" from the day on which it was written. */
const NAMES = [
  /^(?:sent|written|received|posted|came|message|internal)_?(?:at|on|date|time|datetime|date_?time)?$/iu,
  /^(?:made|created|submitted|opened|reported|entered|published)_?(?:at|on|date|time|datetime|date_?time)?$/iu,
  /^(?:at|date|time|timestamp|moment|date_?time)$/iu,
]
const ISO = /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s?(Z|[+-]\d{2}:?\d{2})?)?$/iu
/** "Fri, 1 Jan 2027 16:40:00 +0100", as it stands in a mail. */
const OF_MAIL = /^(?:\p{L}{3},\s)?\d{1,2}\s\p{L}{3}\s\d{4}\s\d{2}:\d{2}/u
/** Until this hour the day before goes on for whoever is still awake. */
const NIGHT_ENDS = 4

type Written = Pick<DatedText, 'writtenOn' | 'isNight'>
const UNKNOWN: Written = { writtenOn: null }

/** A moment as the day on which it is there. */
export function dayOf(at: Date, timeZone: string): Written {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(at).map(({ type, value }) => [type, value]))
  return { writtenOn: `${parts.year}-${parts.month}-${parts.day}`, ...(Number(parts.hour) < NIGHT_ENDS && { isNight: true }) }
}

/** Null: this is no moment and no day. */
function writtenAt(value: Json, timeZone: string): Written | null {
  if (typeof value !== 'string' || value.length > 40) return null
  const [, day, zone] = ISO.exec(value.trim()) ?? []
  // without a zone it is the time of the place where it was written
  if (day !== undefined && zone === undefined) return { writtenOn: day }
  if (day === undefined && !OF_MAIL.test(value)) return null
  const at = new Date(value)
  return Number.isNaN(at.getTime()) ? null : dayOf(at, timeZone)
}

function timeIn(value: Readonly<Record<string, Json>>, timeZone: string): Written | null {
  for (const names of NAMES) {
    for (const [name, one] of Object.entries(value)) {
      const at = names.test(name) ? writtenAt(one, timeZone) : null
      if (at !== null) return at
    }
  }
  return null
}

/**
 * The texts of a value, each with its day. `from`: when nothing in it says one. A day that stands there as the only one of its kind was said by itself, and one
 * of several, such as the free days of a calendar, does not say why somebody took it.
 */
export function datedIn(value: Json | undefined, from: Written, timeZone: string): DatedText[] {
  const all: DatedText[] = []
  const days = new Map<string, Set<string>>()
  const look = (one: Json | undefined, written: Written, kind: string): void => {
    if (typeof one === 'string') {
      const text = one.trim()
      if (ISO.test(text)) days.set(kind, (days.get(kind) ?? new Set()).add(text.slice(0, 10)))
      else if (/\s/u.test(text)) all.push(datedText(text, written))
    } else if (Array.isArray(one)) for (const each of one) look(each, written, `${kind}/*`)
    else if (typeof one === 'object' && one !== null) {
      // an older mail below an answer: what the mail program wrote above it says when it is from
      const above = typeof one.head === 'string' && typeof one.text === 'string' ? { writtenOn: dayOfHead(one.head) } : 'head' in one && typeof one.text === 'string' ? UNKNOWN : null
      const own = above ?? timeIn(one, timeZone) ?? written
      for (const [name, each] of Object.entries(one)) look(each, own, `${kind}/${name}`)
    }
  }
  look(value, from, '')
  for (const some of days.values()) if (some.size === 1) all.push({ text: [...some][0]!, writtenOn: null })
  return all
}

/**
 * The moments that a value says in full, with their zone: a start that a calendar gives was not read out of a text. Only where one stands there as the only
 * one of its kind, since somebody can have taken the wrong one of several free hours.
 */
export function momentsSaidIn(value: Json | undefined): number[] {
  const all = new Map<string, Set<number>>()
  const look = (one: Json | undefined, kind: string): void => {
    if (typeof one === 'string') {
      const at = ISO.exec(one.trim())?.[2] === undefined ? Number.NaN : Date.parse(one.trim())
      if (!Number.isNaN(at)) all.set(kind, (all.get(kind) ?? new Set()).add(at))
    } else if (Array.isArray(one)) for (const each of one) look(each, `${kind}/*`)
    else if (typeof one === 'object' && one !== null) for (const [name, each] of Object.entries(one)) look(each, `${kind}/${name}`)
  }
  look(value, '')
  return [...all.values()].flatMap((some) => (some.size === 1 ? [...some] : []))
}

/** What people wrote, in the fields of a value: a day or a moment of a program is no text. */
export const isOfProgram = (text: string): boolean => ISO.test(text)

/** What a letter says about its own day counts more than when it came. */
export function datedText(text: string, written: Written): DatedText {
  const own = dayOfLetter(text)
  return own === null ? { text, ...written } : { text, writtenOn: own }
}

/** "On Fri, 1 Jan 2027 at 16:40 Kim wrote:", or the lines "From" and "Date". */
const dayOfHead = (head: string): string | null => dayOfLetter(head) ?? head.split('\n').map((line) => dayOfLetter(`Date: ${line}`)).find((day) => day !== null) ?? null
