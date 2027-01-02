/**
 * Whether somebody else has answered the customer already. An answer of an agent waits an hour for a yes, or a mailbox was away over the weekend, and
 * meanwhile a colleague has written by hand. Then the customer would get two answers, and perhaps two that say something else.
 *
 * The function in `answered` of an action says what others have written to the customer since this piece of work began. The Runtime asks it right before
 * the answer goes out, and while a person has to say yes to it. It only reads. (docs/agents/ready-connections.md)
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Json, JsonObject } from '../json.ts'
import { CLOCKS_MS, squeezed } from './common.ts'
import type { PrepareParts } from './index.ts'

/** Something that the customer has got, or can read. */
export interface WrittenThere {
  /** Its number over there, as the reads of this system give it. */
  message: string
  /** As people know them: a name, or an address. Null: the system does not say it to this account. */
  by: string | null
  at: string
  /** How it begins. */
  text: string
}
export interface AnsweredThere {
  /** The number by which a read of this system names the conversation. */
  conversation: string
  /** The newest first. */
  answers: WrittenThere[]
  /** When this piece of work has written there last. Not there: never. */
  oursAt?: string
}
/** What this piece of work has written over there itself. It is no answer of somebody else. */
export interface WrittenByUs {
  attempt: string
  uuid: string
  at: string
  input: JsonObject
  output: Json
}
export interface AnsweredParts extends PrepareParts {
  /** What is older does not count. */
  since: string
  ours: readonly WrittenByUs[]
}
/** The function in `answered` of an action. */
export type Answered = (parts: AnsweredParts) => Promise<AnsweredThere>
/** By the id of the system and the name in `answered`. */
export type AppAnswered = Readonly<Record<string, Readonly<Record<string, Answered>>>>

/** So many of them somebody looks at, and so much of each. */
const MOST_ANSWERS = 10
const MOST_TEXT = 500

/** One message as its system has it. `mark`: our number, where the system keeps it with the message. */
export interface FoundThere extends Omit<WrittenThere, 'at'> {
  at: number
  mark?: string | null
}

/** By the number that stands on it, by the number that we have got for it, or by its words and its time. */
function isOurs({ message, text, at, mark }: FoundThere, ours: readonly WrittenByUs[]): boolean {
  const words = squeezed(text)
  return ours.some(({ attempt, uuid, at: then, input, output }) => {
    if (mark !== undefined && mark !== null) return mark === attempt || mark === uuid
    if (typeof output === 'object' && output !== null && !Array.isArray(output) && (output.message === message || output.mail === message)) return true
    const said = squeezed(String(input.text ?? ''))
    // some systems put words of their own below it, and some give only how it begins
    return said !== '' && words !== '' && (words.startsWith(said) || (words.length >= 100 && said.startsWith(words))) && at >= Date.parse(then) - CLOCKS_MS
  })
}

/** Those that count, of everything that the company has written to the customer there. */
export function answersOf(conversation: string, all: readonly FoundThere[], { since, ours }: Pick<AnsweredParts, 'since' | 'ours'>): AnsweredThere {
  const from = Date.parse(since)
  const [own, others]: [FoundThere[], FoundThere[]] = [[], []]
  for (const one of all) if (one.at > from) (isOurs(one, ours) ? own : others).push(one)
  const answers = others.sort((a, b) => b.at - a.at).slice(0, MOST_ANSWERS)
  return {
    conversation, answers: answers.map(({ message, by, at, text }) => ({ message, by, at: new Date(at).toISOString(), text: startOf(text.trim(), MOST_TEXT) })),
    ...(own.length > 0 && { oursAt: new Date(Math.max(...own.map(({ at }) => at))).toISOString() }),
  }
}

const domainOf = (address: string): string => address.slice(address.lastIndexOf('@') + 1).toLowerCase()
/** Everybody can have an address there, so it names no company. */
const FOR_EVERYBODY = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com'])

/**
 * Whether the company has written this mail to one of those who get ours. What this mailbox has sent is always the company's. A colleague can answer from
 * an address of their own too: then it is one of the same domain, as long as the customer has none of this domain as well.
 */
export async function isOfCompany({ from, to, isSent }: { from: string; to: readonly string[]; isSent: boolean }, customers: readonly string[], own: () => Promise<string>): Promise<boolean> {
  const those = new Set(customers.map((one) => one.toLowerCase()))
  if (!to.some((one) => those.has(one.toLowerCase())) || those.has(from.toLowerCase())) return false
  if (isSent) return true
  const home = domainOf(await own())
  return home !== '' && !FOR_EVERYBODY.has(home) && domainOf(from) === home && ![...those].some((one) => domainOf(one) === home)
}
