/**
 * What the Runtime asks a server of the company about a text or an action, and what comes back (SAF-7). `docs/agents/company-checks.md` says the
 * same for people who write such a server, and `nexgile-agents check-server` tries one.
 */
import { isGroup, objectIn, oneLine } from './words.ts'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

export const CHECK_PLACES = ['input', 'from_outside', 'to_model', 'to_system'] as const
export type CheckPlace = (typeof CHECK_PLACES)[number]

/** The body of the request. New fields may come beside these, so a server passes over what it does not know. */
export interface CheckRequest {
  version: 1
  /** The id of the check in the settings of the Runtime. */
  check: string
  area: string
  place: CheckPlace
  case: string
  /** Null where there is no run yet, as when a message comes in. */
  run: string | null
  workflow: string | null
  agent: string | null
  /** What is about to be read or changed. Null for a text. */
  tool: { kind: 'read' | 'action'; id: string } | null
  /** A text, or the fields of an input. What the area hides stands there as a sign, such as `[card 1 kfzqt]`. */
  value: Json
}

/**
 * - `go_on`: nothing is wrong
 * - `note`: it goes on, and the record keeps the reason
 * - `ask`: a person decides
 * - `stop`: it does not go on, whatever a person says
 */
export const CHECK_DECISIONS = ['go_on', 'note', 'ask', 'stop'] as const
export type CheckDecision = (typeof CHECK_DECISIONS)[number]

/** A part of a text that gets a sign. `start` and `end` count characters of Unicode, and `end` is the first one after the part. */
export type HidePart = { at: string; start: number; end: number } | { at: string } | { words: string; at?: string }

export interface CheckAnswer {
  decision: CheckDecision
  /** For people: one line, never an order to anybody. */
  reason: string | null
  hide: HidePart[]
}

export type ReadCheckAnswer = { ok: true; answer: CheckAnswer } | { ok: false; problem: string }

const MOST_PARTS = 10_000

/** Reads the body of an answer with the status 200. A stop is a stop, also when something else in the answer is wrong. */
export function readCheckAnswer(text: string): ReadCheckAnswer {
  const given = objectIn(text)
  if (typeof given === 'string') return { ok: false, problem: given }
  const { decision, reason = null, hide = [] } = given
  const said = typeof reason === 'string' ? oneLine(reason) : null
  if (decision === 'stop') return { ok: true, answer: { decision, reason: said, hide: [] } }
  if (!CHECK_DECISIONS.includes(decision as CheckDecision)) return { ok: false, problem: `"decision" is ${decision === undefined ? 'missing' : 'something else'}. It is one of ${CHECK_DECISIONS.join(', ')}.` }
  if (reason !== null && typeof reason !== 'string') return { ok: false, problem: '"reason" is no text.' }
  if (hide !== null && !Array.isArray(hide)) return { ok: false, problem: '"hide" is no list.' }
  if ((hide ?? []).length > MOST_PARTS) return { ok: false, problem: `"hide" has more than ${MOST_PARTS} parts.` }
  const parts: HidePart[] = []
  for (const [i, one] of (hide ?? []).entries()) {
    const part = readPart(one)
    if (typeof part === 'string') return { ok: false, problem: `"hide" at place ${i}: ${part}` }
    parts.push(part)
  }
  return { ok: true, answer: { decision: decision as CheckDecision, reason: said, hide: parts } }
}

function readPart(given: unknown): HidePart | string {
  if (!isGroup(given)) return 'this is no object with fields.'
  const { at, start, end, words } = given
  if (at !== undefined && (typeof at !== 'string' || !/^(?:\/(?:[^~]|~[01])*)?$/u.test(at))) return '"at" is no JSON pointer, such as "/customer/name", or "" for the value itself.'
  if (words !== undefined) {
    if (typeof words !== 'string' || words.trim() === '') return '"words" is no text, or an empty one.'
    if (start !== undefined || end !== undefined) return 'it has "words" and also "start" or "end". One of the two is enough.'
    return at === undefined ? { words } : { words, at }
  }
  if (at === undefined) return 'it has neither "at" nor "words".'
  if (start === undefined && end === undefined) return { at }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return '"start" and "end" are whole numbers, and both are there.'
  if ((start as number) < 0 || (end as number) <= (start as number)) return '"start" is 0 or more, and "end" is more than "start".'
  return { at, start: start as number, end: end as number }
}

/** A text of a value: also a number, as it is written, and the name of a field, whose `at` is that of its object. */
export interface TextPlace {
  at: string
  text: string
  isName: boolean
}

const step = (at: string, part: string | number): string => `${at}/${String(part).replaceAll('~', '~0').replaceAll('/', '~1')}`

/** All of them in the order in which they stand there. Yields now and then, so that a very large value does not hold the program. */
export function* textsIn(value: Json, at = ''): Generator<TextPlace, void> {
  if (typeof value === 'string' || typeof value === 'number') yield { at, text: String(value), isName: false }
  else if (Array.isArray(value)) for (const [i, item] of value.entries()) yield* textsIn(item, step(at, i))
  else if (typeof value === 'object' && value !== null)
    for (const [name, item] of Object.entries(value)) {
      yield { at, text: name, isName: true }
      yield* textsIn(item, step(at, name))
    }
}

/** A part of one of the texts, by its place in their list. `start` and `end` are those of JavaScript. */
export interface FoundPart {
  text: number
  start: number
  end: number
}

/** Where the parts of an answer stand. A sentence when one of them stands nowhere: then nobody knows what the server wanted to hide. */
export function partsIn(texts: readonly TextPlace[], hide: readonly HidePart[]): FoundPart[] | string {
  if (hide.length === 0) return []
  const byPointer = new Map(texts.flatMap(({ at, isName }, i) => (isName ? [] : [[at, i] as const])))
  const found: FoundPart[] = []
  for (const [i, part] of hide.entries()) {
    const text = part.at === undefined ? undefined : byPointer.get(part.at)
    if (part.at !== undefined && text === undefined) return `"hide" at place ${i}: no text stands at this "at".`
    if ('words' in part) {
      const before = found.length
      for (const at of text === undefined ? texts.keys() : [text]) for (const [start, end] of eachOf(texts[at]!.text, part.words)) found.push({ text: at, start, end })
      if (found.length === before) return `"hide" at place ${i}: these words stand nowhere${text === undefined ? '' : ' in this text'}.`
      continue
    }
    const whole = texts[text!]!.text
    if (!('start' in part)) {
      if (whole !== '') found.push({ text: text!, start: 0, end: whole.length })
      continue
    }
    const [start, end] = [unitsOf(whole, part.start), unitsOf(whole, part.end)]
    if (start === null || end === null) return `"hide" at place ${i}: "end" is behind the end of the text.`
    found.push({ text: text!, start, end })
  }
  return found
}

function* eachOf(text: string, words: string): Generator<[start: number, end: number]> {
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + words.length)) yield [at, at + words.length]
}

/** So many characters of Unicode are so many units of JavaScript. Null: the text is shorter. */
function unitsOf(text: string, characters: number): number | null {
  // most texts have no character of two units before this place
  if (characters <= text.length && !/[\ud800-\udbff]/.test(text.slice(0, characters))) return characters
  let units = 0
  for (let i = 0; i < characters; i++) {
    if (units >= text.length) return null
    units += text.codePointAt(units)! > 0xffff ? 2 : 1
  }
  return units
}
