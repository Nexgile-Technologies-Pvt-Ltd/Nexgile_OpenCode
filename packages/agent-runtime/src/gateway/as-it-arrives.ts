/**
 * "**Your lamp** is on its way", and whoever gets it reads the stars. And one "–" in a text message, because of which it is three messages and is paid for three
 * times (#2215). Nobody sees either of them before it goes out, so the agent hears it once. No person is asked because of it: nobody comes to harm. Whoever is
 * asked for another reason reads it. (docs/agents/as-it-arrives.md)
 */
import { type Mark, marksIn, messagesOf, plainOf, type TextMessages } from '@nexgile/agent-spec/arrives'
import { startOf } from '@nexgile/agent-spec/cut'
import { MOST_UNFINISHED, textsOfInput } from '@nexgile/agent-spec/unfinished'
import type { Json, JsonObject, RunScope, UnfinishedText } from '../contracts/index.ts'
import { reachedBy, saysItSends, sendsText, wayTo } from '../night-rest/reaches.ts'
import type { RuntimeKeys } from '../record/index.ts'
import type { Store } from '../store/index.ts'
import { heardBefore } from './heard.ts'
import type { PreparedAction } from './release.ts'

export const ARRIVES_OTHERWISE = 'arrives_otherwise'
/** With more it is a letter, and no text message. */
const MOST_MESSAGES = 3
/** Many of the services that send them take no more parts than this. */
const SERVICES_TAKE = 10
const LONGEST = 60

/** `marked`: a ready connection that gives the signs their form when it is told to, and it was not. */
type Way = 'marked' | 'email' | 'phone'
export interface ArrivesAsked {
  scope: RunScope
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action' | 'connection' | 'operation'>
  /** With the signs of what is hidden: what is quoted comes from here. */
  input: JsonObject
  /** With the true values: to whom it goes, and how long it is. */
  value: JsonObject
  /** The fields in which something stands that a model has given. Left out: an agent has written all of it. */
  fields?: readonly string[]
  /** Whether its ready connection can give the signs their form (`ToolConnector.marks`). */
  takesMarks: () => Promise<boolean>
  isAnswered: boolean
}
export interface Arriving {
  way: Way
  path: string
  /** The signs that stay, the first of each kind. */
  marks: Mark[]
  /** Of a text message. Null: it is one message, or as many as its language needs, and no letter. */
  messages: TextMessages | null
}
export interface ArrivesFit {
  all: Arriving[]
  /** The input of the action has a field `marked`, so its agent can say it. */
  canMark: boolean
  /** The agent has been told of each of them in this run. */
  isHeard: boolean
}

export class AsItArrives {
  constructor(private readonly parts: { store: Store; keys: RuntimeKeys }) {}

  /** Null: it arrives as it is meant, or nobody can tell. */
  async look(asked: ArrivesAsked): Promise<ArrivesFit | null> {
    const { tool, input, value, fields, isAnswered } = asked
    const { texts: all } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, value)
    const texts = all.filter(({ path, text, isTemplate }) => !isTemplate && /\s/u.test(text.trim()) && (fields === undefined || fields.includes(path.split('/')[1] ?? '')))
    if (texts.length === 0) return null
    const reaches = await wayOf(asked)
    if (reaches === null) return null
    const { way, isText } = reaches
    const found = texts.flatMap(({ path, text }): Arriving[] => {
      const marks = way === null ? [] : marksIn(textAt(input, path), { hasTags: way === 'phone' })
      const counted = isText ? messagesOf(text) : null
      const messages = counted && (counted.could < counted.are || counted.are > MOST_MESSAGES) ? counted : null
      return marks.length + (messages ? 1 : 0) === 0 ? [] : [{ way: way ?? 'phone', path, marks: marks.map((mark) => ({ ...mark, written: shown(mark.written) })), messages }]
    }).slice(0, MOST_UNFINISHED)
    if (found.length === 0) return null
    return { all: found, canMark: way === 'marked' && Object.hasOwn(tool.input.properties, 'marked'), isHeard: !isAnswered && (await this.isHeard(asked, found)) }
  }

  private async isHeard(asked: ArrivesAsked, all: readonly Arriving[]): Promise<boolean> {
    const heard = new Set((await heardBefore(this.parts, asked, ARRIVES_OTHERWISE)).flatMap(keysIn))
    return all.flatMap(keysOf).every((key) => heard.has(key))
  }
}

/** What an agent can read in one line. */
const shown = (written: string): string => {
  const line = written.replace(/\s*\n[^]*$/u, '')
  return line.length <= LONGEST ? line : `${startOf(line, LONGEST - 1)}…`
}

const MARKDOWN = /markdown|mrkdwn|common ?mark|rich ?text|(?<!\p{L})md(?!\p{L})/iu
/** "Plain text, no Markdown" */
const NO_MARKDOWN = /(?<!\p{L})(?:no|not|without|never|kein|keine[nrms]?|ohne|nicht|sans|pas de|sin|senza|geen|zonder|sem|bez)(?:\s+\p{L}+)?\s+(?:markdown|mrkdwn|rich ?text)/giu
/** Null: nothing says how it arrives. `way` null: something there speaks of Markdown, and a text message has its length all the same. */
async function wayOf({ tool, value, takesMarks }: ArrivesAsked): Promise<{ way: Way | null; isText: boolean } | null> {
  const { app } = tool.connection
  if (app !== undefined) return value.marked !== true && (await takesMarks()) ? { way: 'marked', isText: false } : null
  const names = { id: tool.id, title: tool.title, connection: tool.connection.name, operation: tool.operation }
  const { phones, isNearby, emails } = reachedBy(names, value)
  const says = saysItSends(names)
  const isByPhone = says === 'text' || phones.length > 0 || isNearby
  const way: Way | null = isByPhone && wayTo(names) === 'text' ? 'phone' : emails.length > 0 || says === 'email' ? 'email' : null
  if (way === null) return null
  const isMarked = value.marked === true || MARKDOWN.test(JSON.stringify([tool.title, tool.action.description ?? '', tool.input, tool.operation]).replace(NO_MARKDOWN, ''))
  const isText = way === 'phone' && sendsText(names)
  return isMarked && !isText ? null : { way: isMarked ? null : way, isText }
}

/** By these it is known the next time. A long message is told once, whatever its words are then. */
const keysOf = ({ marks, messages }: Arriving): string[] => [
  ...marks.map(({ of, written }) => `${of} ${written}`),
  ...(messages && messages.signs.length > 0 ? [`signs ${messages.signs.join('')}`] : []), ...(messages && messages.could > MOST_MESSAGES ? ['long'] : []),
]
export const arrivesDetails = ({ all }: ArrivesFit): JsonObject => ({ arrives: [...new Set(all.flatMap(keysOf))] })
const keysIn = (details: Json | undefined): string[] => {
  const arrives = typeof details === 'object' && details !== null && !Array.isArray(details) ? details.arrives : null
  return Array.isArray(arrives) ? arrives.filter((one) => typeof one === 'string') : []
}

/** For whoever is asked about the action for another reason. */
export const arrivingAsTexts = (all: readonly Arriving[], input: JsonObject): UnfinishedText[] =>
  all.flatMap(({ path, marks, messages }): UnfinishedText[] => [
    ...marks.map(({ written }): UnfinishedText => ({ kind: 'marks', path, written })),
    ...(messages ? [{ kind: 'messages' as const, path, written: messages.signs.length > 0 ? messages.signs.join(' ') : shown(textAt(input, path)), messages: { are: messages.are, could: messages.could } }] : []),
  ]).slice(0, MOST_UNFINISHED)
function textAt(input: JsonObject, path: string): string {
  let value: Json | undefined = input
  for (const name of path.split('/').slice(1)) value = typeof value === 'object' && value !== null && Object.hasOwn(value, name) ? (value as Record<string, Json>)[name] : undefined
  return typeof value === 'string' ? value : ''
}

const quoted = (all: readonly string[]): string => all.map((one) => `“${one}”`).join(', ')
/** What is odd about it, for its agent. `what`: the field of its action, or "It" of an answer, whose fields have names of their own. */
export function toldOfMarks(what: string, written: readonly string[]): string {
  return `${what} has signs that nobody turns into anything there: ${quoted(written)}. Whoever gets it reads them as they stand.`
}
export function toldOfMessages(what: string, { are, could }: { are: number; could: number }, signs: readonly string[]): string {
  const goes = `${what} goes out as ${are} text messages, and each of them is paid for.`
  if (signs.length === 0) return goes
  const instead = signs.map((sign) => (plainOf(sign).trim() === '' ? `no “${sign}”` : `${JSON.stringify(plainOf(sign))} for “${sign}”`))
  return `${goes} With ${instead.slice(0, 8).join(', ')}${instead.length > 8 ? ' and so on' : ''} it ${could === 1 ? 'is one' : `is ${could}`}: a telephone has fewer than half the room for a text in which one of these signs stands.`
}
export const howToWriteIt = ({ hasMarks, canMark, could }: { hasMarks: boolean; canMark: boolean; could: number }): string =>
  [
    ...(hasMarks ? [canMark ? 'Ask for it with "marked": true, and the signs get their form. Or write it without them.' : 'Write it as a person writes a letter: no stars and no "#", a link as its address alone, and a line for each row of a table.'] : []),
    ...(could > MOST_MESSAGES ? [`A text message is short: say what matters in one or two of them, with 160 signs each, or send the rest as an email when you can.${could > SERVICES_TAKE ? ` Many services take no more than ${SERVICES_TAKE} of them for one text.` : ''}`] : []),
  ].join(' ')

/** What an agent hears before its action is done. */
export function tellOfArriving({ all, canMark }: ArrivesFit): string {
  const lines = all.flatMap(({ path, marks, messages }) => [
    ...(marks.length > 0 ? [`- ${toldOfMarks(`"${path.slice(1)}"`, marks.map(({ written }) => written))}`] : []),
    ...(messages ? [`- ${toldOfMessages(`"${path.slice(1)}"`, messages, messages.signs)}`] : []),
  ])
  const how = howToWriteIt({ hasMarks: all.some(({ marks }) => marks.length > 0), canMark, could: Math.max(...all.map(({ messages }) => messages?.could ?? 0)) })
  return `This would not arrive as you mean it:\n${lines.join('\n')}\nNothing has happened.${how === '' ? '' : ` ${how}`} When it has to go as it is, ask for the same once more.`
}
