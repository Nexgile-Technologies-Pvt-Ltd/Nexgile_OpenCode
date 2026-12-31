/**
 * A judge that is a program of the package (EVA-5, docs/agents/judges.md): what its function "judge" gets, as one object, and what it gives back. The Runtime runs it in the sealed box;
 * here is what needs no box, so that the check, Studio and every Runtime read a mark in the same way.
 */
import { type DataSchema, type Json, type JudgeScale, type JudgeSees, type JudgeValue, type JudgeValues, type ObjectData, rangeOfScale } from '../schema/index.ts'
import { type JudgePoint, type SeenCall, type SeenFact, searchesIn, type SeenWork } from './seen.ts'

type JsonObject = { [key: string]: Json }

/** What stands in `seen` whatever the file says: the answer that is judged, and the one that a test knows to be right. */
export const ALWAYS_SEEN = ['output', 'known'] as const
/** The one call that is judged, when it is one of real work. Else it is not there. */
export const SEEN_CALL = 'call'

export interface ForProgram {
  /** What is judged. Null: it is not there in this run. */
  output: Json
  known: string | null
  input: Json
  /** What the agents were told. */
  instructions: string
  /** What they were given and what their tools have said, each with where it is from. */
  sources: ReadonlyArray<{ source: string; text: string }>
  work: SeenWork
  /** The number of the one call that is judged, beginning with 1. */
  call?: number
}

const callFor = ({ tool, title, kind, agent, step, input, output, state, message }: SeenCall, number: number): JsonObject => ({
  number, tool, title: title ?? tool, ...(kind !== undefined && { kind }), ...(agent !== undefined && { agent }), ...(step !== undefined && { step }), input, output, state, ...(message !== undefined && { message }),
})
const factFor = ({ name, text }: SeenFact): JsonObject => ({ name, text })

/** `seen`: only what the file of the judge names is in it, so a program that asks for more finds nothing. */
export function seenByProgram(sees: readonly JudgeSees[], { output, known, input, instructions, sources, work, call }: ForProgram): JsonObject {
  const { tools = [], calls = [], talk = [], facts = [] } = work
  const parts: Record<JudgeSees, () => JsonObject> = {
    input: () => ({ input }),
    instructions: () => ({ instructions }),
    sources: () => ({ sources: sources.map(({ source, text }) => ({ source, text })) }),
    calls: () => ({ tools: tools.map(({ name, title, kind, about }) => ({ name, title: title ?? name, kind, ...(about !== undefined && { about }) })), calls: calls.map((one, index) => callFor(one, index + 1)) }),
    searches: () => ({ searches: searchesIn(work).map(({ call: one, number }) => callFor(one, number)) }),
    talk: () => ({ talk: talk.map(({ by, text, did = [] }, index) => ({ number: index + 1, by, text, did: [...did] })) }),
    facts: () => ({ facts: facts.map(factFor) }),
  }
  const one = call === undefined ? undefined : calls[call - 1]
  return Object.assign({ output, known, ...(one && { [SEEN_CALL]: callFor(one, call!) }) }, ...sees.map((name) => parts[name]())) as JsonObject
}

/** The names that `seen` can have, for the check and for whoever writes. `tools` comes with the calls. */
export const seenNames = (sees: readonly JudgeSees[]): string[] => [...ALWAYS_SEEN, SEEN_CALL, ...sees, ...(sees.includes('calls') ? ['tools'] : [])]

const some = (properties: Record<string, DataSchema>, needed = Object.keys(properties)): ObjectData => ({ type: 'object', properties, required: needed })
const list = (items: DataSchema): DataSchema => ({ type: 'array', items })
const WORDS: DataSchema = { type: 'string' }
const ANY: DataSchema = { type: 'object', properties: {} }
const CALL: DataSchema = some(
  {
    number: { type: 'integer', title: 'Its number, beginning with 1' }, tool: { type: 'string', title: 'Its name in the package' }, title: WORDS, kind: { type: 'string', enum: ['read', 'action', 'rule', 'search', 'other'] }, agent: WORDS, step: WORDS,
    input: { ...ANY, title: 'The values with which it was called' }, output: { ...ANY, title: 'What came of it' }, state: { type: 'string', enum: ['done', 'failed', 'refused', 'unknown'] }, message: { type: 'integer', title: 'The message for whose answer it was asked' },
  },
  ['number', 'tool', 'title', 'input', 'output', 'state'],
)
const PARTS: Readonly<Record<JudgeSees, Record<string, DataSchema>>> = {
  input: { input: { ...ANY, title: 'What the agent got' } },
  instructions: { instructions: { type: 'string', title: 'What the agent was told' } },
  sources: { sources: { ...list(some({ source: WORDS, text: WORDS })), title: 'What it has read, each with where it is from' } },
  calls: { tools: { ...list(some({ name: WORDS, title: WORDS, kind: WORDS, about: WORDS }, ['name', 'title', 'kind'])), title: 'The tools that it had' }, calls: { ...list(CALL), title: 'Its calls of tools, the first one first' } },
  searches: { searches: { ...list(CALL), title: 'Its searches, with what each one found' } },
  talk: { talk: { ...list(some({ number: { type: 'integer' }, by: { type: 'string', enum: ['person', 'agent'] }, text: WORDS, did: list(WORDS) })), title: 'Every message of the conversation' } },
  facts: { facts: { ...list(some({ name: WORDS, text: WORDS })), title: 'What is known of the case' } },
}
/** What `seen` holds, as a shape: for whoever writes the program. */
export function seenShape(sees: readonly JudgeSees[], { output, input }: { output?: DataSchema | undefined; input?: DataSchema | undefined } = {}): ObjectData {
  const parts = Object.assign({}, ...sees.map((name) => PARTS[name])) as Record<string, DataSchema>
  return {
    type: 'object', required: ['output', 'known', ...Object.keys(parts)],
    properties: {
      output: output ?? { ...ANY, title: 'The answer that is judged' }, known: { type: 'string', nullable: true, title: 'The answer that the test knows to be right' }, [SEEN_CALL]: { ...CALL, title: 'The one call that is judged, in real work' },
      ...parts, ...(input && parts.input && { input }),
    },
  }
}
/** What the function gives back, as a shape. A mark is a word or a number, and no shape says both. */
export const markShape = (scale: JudgeScale): ObjectData => ({
  type: 'object', required: ['mark', 'reason'],
  properties: {
    mark: { ...(scale === 'yes_no' ? { type: 'string', enum: Object.keys(MARKS) } : { type: 'integer', minimum: rangeOfScale(scale).least, maximum: rangeOfScale(scale).most }), title: 'What it says to the answer' } as DataSchema,
    reason: { type: 'string', title: 'Why, in one sentence' }, places: { ...list(WORDS), title: 'The fields of the answer that it is about' },
  },
})

// ── what it gives ────────────────────────────────────────────────────────────

/** What a program says when a judge counts yes and no. */
export const MARKS = { right: 1, wrong: 0 } as const
/** The fields of what it gives. Nothing else leaves the box. */
export const MARK_FIELDS = ['mark', 'reason', 'places'] as const

export const MARK_LIMITS = { reason: 1_000, places: 20, place: 200 } as const
/** What stands in place of a reason, when the program gives none. */
export const WITHOUT_REASON = 'The program gave no reason.'

export interface ProgramMark {
  result: number
  reason: string
  at?: JudgePoint
}
export type ReadMark = { ok: true; mark: ProgramMark } | { ok: false; says: string }

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** A text can be one of the case, so it is not said again. */
const word = (value: unknown): string =>
  value === null || value === undefined ? 'nothing' : typeof value === 'number' || typeof value === 'boolean' ? `the mark ${String(value)}` : typeof value === 'string' ? 'a text as its mark' : Array.isArray(value) ? 'a list as its mark' : 'a group of fields as its mark'
const kindOf = (value: unknown): string => (value === null || value === undefined ? 'nothing back' : Array.isArray(value) ? 'a list back' : typeof value === 'string' ? 'a text back' : typeof value === 'boolean' ? 'only true or false back' : 'only a number back')
/** `1 to 5`, or the two words. */
export const marksOf = (scale: JudgeScale): string => {
  const { least, most } = rangeOfScale(scale)
  return scale === 'yes_no' ? '"right" or "wrong"' : `a whole number from ${least} to ${most}`
}

function resultOf(scale: JudgeScale, mark: unknown): number | null {
  if (scale === 'yes_no') return typeof mark === 'boolean' ? Number(mark) : mark === 'right' || mark === 'wrong' ? MARKS[mark] : null
  const { least, most } = rangeOfScale(scale)
  return typeof mark === 'number' && Number.isInteger(mark) && mark >= least && mark <= most ? mark : null
}

/** Cuts a text without breaking a letter. */
const upTo = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1).toWellFormed()}…`)
const numberIn = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined)

/** What of `places` is one: the name of a field of the answer, or the number of a call or a message. */
function pointsAt(places: unknown): JudgePoint | string | undefined {
  if (places === undefined || places === null) return undefined
  if (!Array.isArray(places)) return 'What it gave as "places" is no list, such as ["total"].'
  const point: JudgePoint = {}
  const fields: string[] = []
  for (const place of places as unknown[]) {
    if (typeof place === 'string') {
      const name = upTo(place.replaceAll(/\s+/gu, ' ').trim(), MARK_LIMITS.place)
      if (name !== '' && !fields.includes(name) && fields.length < MARK_LIMITS.places) fields.push(name)
      continue
    }
    const [call, message] = isGroup(place) ? [numberIn(place.call), numberIn(place.message)] : []
    if (call === undefined && message === undefined) return 'Something in "places" is no place: it is the name of a field, such as "total", or {"call": 2} or {"message": 3}.'
    point.call ??= call
    point.message ??= message
  }
  const found: JudgePoint = { ...(point.call !== undefined && { call: point.call }), ...(point.message !== undefined && { message: point.message }), ...(fields.length > 0 && { fields }) }
  return Object.keys(found).length === 0 ? undefined : found
}

/** Reads what the function gave. Whatever is no mark of this scale is none at all: nobody takes it for a bad answer, or for a good one. */
export function readMark(scale: JudgeScale, given: unknown): ReadMark {
  const no = (says: string): ReadMark => ({ ok: false, says })
  if (!isGroup(given)) return no(`The program gave ${kindOf(given)}. It gives a group of fields with "mark", "reason" and "places".`)
  if (!Object.hasOwn(given, 'mark')) return no('What the program gave has no "mark".')
  const result = resultOf(scale, given.mark)
  if (result === null) return no(`The program gave ${word(given.mark)}, and this judge says ${marksOf(scale)}.`)
  const { reason } = given
  if (reason !== undefined && reason !== null && typeof reason !== 'string') return no('The "reason" that the program gave is no text.')
  const at = pointsAt(given.places)
  if (typeof at === 'string') return no(at)
  const said = upTo((reason ?? '').trim(), MARK_LIMITS.reason)
  return { ok: true, mark: { result, reason: said === '' ? WITHOUT_REASON : said, ...(at && { at }) } }
}

const kindOfValue = (value: JudgeValue): string => (Array.isArray(value) ? 'list' : typeof value)
/** The values of the file with those that a place has set for itself. A name that this version of the program does not have, or a value of another kind, changes nothing: the file's own one counts. */
export const valuesWith = (own: JudgeValues, set: JudgeValues | undefined): JudgeValues =>
  Object.fromEntries(Object.entries(own).map(([name, value]) => [name, set && Object.hasOwn(set, name) && kindOfValue(set[name]!) === kindOfValue(value) ? set[name]! : value]))
