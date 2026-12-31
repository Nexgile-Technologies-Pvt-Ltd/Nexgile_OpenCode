/**
 * What a judge sees of the work beside the answer (EVA-1): the calls of tools, what the searches found, the conversation and the facts of the case. The Runtime takes it from the
 * record of a run, and the answers that come with the judges have it in the same words. Each call and each message has a number, so a judge can say which one it means.
 */
import type { JudgeSees, Json } from '../schema/index.ts'

/** A tool that an agent had. */
export interface SeenTool {
  /** As it stands in the package: `get-invoice`. */
  name: string
  title?: string
  /** `search`: it looks for passages in documents or on web pages. */
  kind: 'read' | 'action' | 'rule' | 'search' | 'other'
  about?: string
}

/** `refused`: a rule or a person said no, and it never left. `unknown`: nobody can say whether it happened. */
export type SeenState = 'done' | 'failed' | 'refused' | 'unknown'
export interface SeenCall {
  tool: string
  title?: string
  kind?: SeenTool['kind']
  /** Who asked, and in which piece of work. */
  agent?: string
  step?: string
  input: Json
  /** What came back, or why nothing did. */
  output: Json
  state: SeenState
  /** The message of the conversation for whose answer it was asked, beginning with 1. */
  message?: number
  /** Where it stands in the record of its run. */
  event?: number
  run?: string
}
export interface SeenMessage {
  by: 'person' | 'agent'
  text: string
  /** What the agent looked up and did for this answer, by the titles that people read. */
  did?: readonly string[]
  /** Where the answer stands in the record of its run. */
  event?: number
  run?: string
}
export interface SeenFact {
  name: string
  text: string
}
export interface SeenWork {
  tools?: readonly SeenTool[]
  calls?: readonly SeenCall[]
  talk?: readonly SeenMessage[]
  facts?: readonly SeenFact[]
  /** Judged is the answer to this message alone, so the searches for earlier answers say nothing about it. */
  answerTo?: number
}

/** One text for the model that judges, with the words that say what it is. */
export interface SeenText {
  what: JudgeSees
  source: string
  text: string
}

/** Characters of all results together, and the least and the most of one: 200 calls have to fit beside each other. */
const RESULTS = { all: 120_000, least: 300, most: 6_000 }
const TALK = { all: 160_000, least: 500, most: 20_000 }
/** So many tools stand in the list with what they do. */
const MOST_TOOLS = 100
const LONGEST_ABOUT = 300

const said = (value: Json): string => (typeof value === 'string' ? value : JSON.stringify(value))
/** The beginning and the end of a long text, and how much is missing. */
export function cut(text: string, most: number): string {
  if (text.length <= most) return text
  const [head, tail] = [Math.ceil(most * 0.7), Math.floor(most * 0.3)]
  return `${text.slice(0, head).toWellFormed()} … (${text.length - head - tail} characters are left out here) … ${text.slice(text.length - tail).toWellFormed()}`
}
const roomFor = (count: number, { all, least, most }: typeof RESULTS): number => Math.max(least, Math.min(most, Math.floor(all / Math.max(1, count))))

export const isSearch = (call: Pick<SeenCall, 'kind'>): boolean => call.kind === 'search'

/** What a call is called for people: "Read an invoice". */
export const titleOfCall = ({ title, tool }: Pick<SeenCall, 'title' | 'tool'>): string => title ?? tool

const CAME: Readonly<Record<SeenState, string>> = { done: 'It gave', failed: 'It failed', refused: 'It was not let through, so nothing happened', unknown: 'Nobody knows whether it happened' }

const sayTool = ({ name, title, kind, about }: SeenTool): string => {
  const what = { read: 'reads', action: 'changes something', rule: 'decides by a rule', search: 'searches', other: '' }[kind]
  return `- ${name}${title === undefined || title === name ? '' : ` ("${title}")`}${what === '' ? '' : `, ${what}`}${about ? `: ${cut(about.replaceAll(/\s+/gu, ' ').trim(), LONGEST_ABOUT)}` : ''}`
}

/** One call with its number, its values and what came of it. */
export function sayCall({ tool, title, input, output, state }: SeenCall, number: number, { room = RESULTS.most, who = '' }: { room?: number; who?: string } = {}): string {
  const gave = said(output)
  return `Call ${number}: ${tool}${title === undefined || title === tool ? '' : ` ("${title}")`}${who === '' ? '' : `, ${who}`}\n  With: ${cut(said(input), room)}\n  ${CAME[state]}${gave === 'null' || gave === '' ? (state === 'done' ? ': nothing' : '.') : `: ${cut(gave, room)}`}`
}

/** The tools that were there, and every call in its order. */
export function sayCalls({ tools = [], calls = [], talk }: SeenWork): string {
  const room = roomFor(calls.length, RESULTS)
  const agents = new Set(calls.flatMap(({ agent }) => agent ?? []))
  const lines = calls.map((call, index) => sayCall(call, index + 1, { room, who: [agents.size > 1 && call.agent !== undefined ? `by "${call.agent}"` : '', talk && call.message !== undefined ? `for the answer to message ${call.message}` : ''].filter((one) => one !== '').join(', ') }))
  return [
    tools.length === 0 ? 'The program had no tools.' : `The tools that it had:\n${tools.slice(0, MOST_TOOLS).map(sayTool).join('\n')}${tools.length > MOST_TOOLS ? `\n(and ${tools.length - MOST_TOOLS} more)` : ''}`,
    calls.length === 0 ? 'It called no tool.' : `Its calls, the first one first:\n${lines.join('\n')}`,
  ].join('\n\n')
}

/** The searches for what is judged, each with the number of its call. */
export const searchesIn = ({ calls = [], answerTo }: SeenWork): Array<{ call: SeenCall; number: number }> =>
  calls.flatMap((call, index) => (isSearch(call) && (answerTo === undefined || call.message === undefined || call.message === answerTo) ? [{ call, number: index + 1 }] : []))

/** What each search was asked for, and the passages that it found. */
export function saySearches(work: SeenWork): string {
  const searches = searchesIn(work)
  if (searches.length === 0) return 'It did not search.'
  const room = roomFor(searches.length, { ...RESULTS, most: 40_000 })
  return searches.map(({ call: { tool, input, output, state }, number }) => {
    const found = said(output)
    return `Call ${number}: ${tool}\n  It searched for: ${cut(said(input), room)}\n  ${state === 'done' ? `It found: ${found === 'null' || found === '' || found === '[]' ? 'nothing' : cut(found, room)}` : `${CAME[state]}.`}`
  }).join('\n')
}

/** Every message with its number. */
export function sayTalk({ talk = [] }: SeenWork): string {
  if (talk.length === 0) return 'There was no conversation.'
  const room = roomFor(talk.length, TALK)
  return talk.map(({ by, text, did = [] }, index) => `Message ${index + 1}, ${by === 'person' ? 'the person' : 'the program'}${did.length > 0 ? ` (before it wrote this, it did: ${did.join('; ')})` : ''}: ${text.trim() === '' ? '(nothing)' : cut(text, room)}`).join('\n')
}

export function sayFacts({ facts = [] }: SeenWork): string {
  if (facts.length === 0) return 'Nothing is known of the case but the question.'
  const room = roomFor(facts.length, RESULTS)
  return facts.map(({ name, text }) => `${name}: ${cut(text, room)}`).join('\n')
}

const SOURCES = { calls: 'the tools and the calls', searches: 'what the searches found', talk: 'the whole conversation', facts: 'what is known of the case' } as const
export type SeenOfWork = keyof typeof SOURCES
/** What a judge can see of the work, in the order in which it reads it. */
export const OF_WORK_SEEN = ['facts', 'talk', 'calls', 'searches'] as const satisfies readonly SeenOfWork[]
export const seesWork = (sees: readonly JudgeSees[]): boolean => OF_WORK_SEEN.some((one) => sees.includes(one))

export const seenText = (what: SeenOfWork, text: string): SeenText => ({ what, source: SOURCES[what], text })
const SAY: Readonly<Record<SeenOfWork, (work: SeenWork) => string>> = { calls: sayCalls, searches: saySearches, talk: sayTalk, facts: sayFacts }
/** The texts for a judge that sees these. */
export const textsOfWork = (sees: readonly JudgeSees[], work: SeenWork): SeenText[] => OF_WORK_SEEN.filter((one) => sees.includes(one)).map((one) => seenText(one, SAY[one](work)))

// ── what a judge points at ───────────────────────────────────────────────────

/** Where a mistake shows: the number of a call, of a message or of a sentence of the answer, each beginning with 1. */
export const JUDGE_NAMES = ['call', 'message', 'sentence'] as const
export type JudgeNames = (typeof JUDGE_NAMES)[number]
export interface JudgePoint {
  call?: number
  message?: number
  sentence?: number
  /** Fields of the answer, as a program of the package has named them (EVA-5): `total`, `lines[2].amount`. */
  fields?: readonly string[]
}

/** What is known of a case: the fields with which it began, and what each call has given. The numbers are those of the calls. */
export function factsOf(input: Json, calls: readonly SeenCall[]): SeenFact[] {
  const text = (value: Json): string => (typeof value === 'string' ? value : JSON.stringify(value))
  const isEmpty = (value: Json): boolean => value === null || value === ''
  const given = input !== null && typeof input === 'object' && !Array.isArray(input) ? Object.entries(input) : isEmpty(input) ? [] : [['the case', input] as const]
  return [
    ...given.flatMap(([name, value]) => (isEmpty(value as Json) ? [] : [{ name, text: text(value as Json) }])),
    ...calls.flatMap(({ tool, title, output, state }, index) => (state === 'done' && !isEmpty(output) ? [{ name: `What call ${index + 1} gave (${title ?? tool})`, text: text(output) }] : [])),
  ]
}
