/**
 * How a message goes out, so that it is there once (CHN-1, DOR-4). Whoever sends it has written it down before, with its place and its key,
 * and writes down what `sendOnce` gives back.
 *
 * Between the moment in which a chat program takes a message and the one in which that is written down, a program can be stopped, or the line be
 * gone. Then nobody knows whether the message is there. A chat program that can say it is asked (`Channel.find`). Only with one that cannot, a
 * person may then read a message twice: that is better than never.
 */
import { ChannelProblem, type Channel, type ChannelProblemCode, type Message } from './channel.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const LONGEST_WAIT_MS = 10 * MINUTE
/** Nobody waits for an answer in a chat for longer than a day. */
export const GIVE_UP_MS = 24 * 60 * MINUTE
/** While the login is refused, only a new one helps. */
const LOGIN_WAIT_MS = MINUTE

/** What a chat program says when a message will never be there. */
export const NEVER: ReadonlySet<string> = new Set<ChannelProblemCode>(['refused', 'gone'])

/** A message that was written down. */
export interface Outgoing {
  /** The key of the message at the chat program too. It stays the same, whatever the message says by now. */
  id: string
  place: string
  createdAt: Date
  /** Its number at the chat program, once that is known. */
  outsideId: string | null
  /** 1: it is to be there. More: what is there is to say something else. */
  version: number
  /** It was sent once, and nobody heard whether it arrived. */
  mayBeSent: boolean
}

const isNever = (error: unknown): error is ChannelProblem => error instanceof ChannelProblem && NEVER.has(error.code)

/** Sends a message, or changes the one that is there. Gives its number there; null: it was to change one that was never sent. */
export async function sendOnce(channel: Channel, out: Outgoing, message: Message, bytesOf: (ref: string) => Promise<Uint8Array>): Promise<string | null> {
  const { place, id: key } = out
  const there = out.outsideId ?? (out.mayBeSent ? ((await channel.find?.(place, key, out.createdAt)) ?? null) : null)
  if (there !== null && out.version === 1) return there
  if (there === null && message.isOnlyThere) return null
  if (there !== null) {
    try {
      await channel.change(place, there, message, key)
      return there
    } catch (error) {
      // somebody has deleted it there. A whole answer comes once more, and one that still grows waits until it is whole
      if (message.isOnlyThere && isNever(error)) return there
      if (message.grows || !isNever(error)) throw error
    }
  }
  const { file } = message
  if (file && file.stands === undefined) return channel.sendFile(place, { ...file, bytes: () => bytesOf(file.ref) }, key)
  return channel.answer(place, message, key)
}

/** The word of a chat program. Never a text: it can hold what somebody wrote. */
export const wordOf = ({ word }: ChannelProblem): string => (/^[\w.-]{1,80}$/.test(word) ? word : 'unknown')

/** What an error means for the message. Anything that is no word of the chat program itself: nobody answered. */
export const problemOf = (error: unknown): ChannelProblem => (error instanceof ChannelProblem ? error : new ChannelProblem('away', error instanceof Error ? error.name : 'unknown'))

/** How long a message waits after its try number `tries`. */
export function waitAfter(problem: ChannelProblem, tries: number): number {
  if (problem.code === 'busy') return Math.max(problem.retryAfterMs ?? 5 * SECOND, 100)
  return problem.code === 'login' ? LOGIN_WAIT_MS : Math.min(SECOND * 2 ** tries, LONGEST_WAIT_MS)
}
