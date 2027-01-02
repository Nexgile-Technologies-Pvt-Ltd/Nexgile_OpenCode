/**
 * One sender with very many starts: a device that reports the same fault every minute, a shop that is set up badly and sends each order ten times, somebody who is angry and
 * has a program. Each of them is a case of its own, so no row (`rounds.ts`) shows it. Without this, everybody who came later waited behind all of them.
 */
import { OF_A_MAIL } from '@nexgile/agent-spec/apps'
import { writerOf } from '@nexgile/agent-spec/no-reply'
import type { JsonObject } from '../contracts/json.ts'

/** While it waits, the next start of the same sender stands this much further back in the line: as if they came one by one and so far apart. So nobody waits for ever either. */
export const APART_MS = 3_600_000
/** Whom `limit.per_sender` counts in. */
export const COUNTED_MS = 3_600_000

/** Who has sent the email that has begun it, or filled in the form that has sent it, or written the letter that a colleague has passed on, and null when it is none. In other systems `from` can be a list or a state, and the package says who it was. */
export function senderOfMail(output: JsonObject, isColleague?: (address: string) => boolean): string | null {
  const [mail, from] = OF_A_MAIL.map((name) => output[name])
  return typeof mail === 'string' && typeof from === 'string' ? (writerOf(output, isColleague) ?? from) : null
}

/** One sender, however they are written: `Mia Lang <Mia@Example.org>` is `mia@example.org`. Null: nobody. */
export function sameSender(written: string): string | null {
  const text = (/<([^<>]+)>\s*$/.exec(written)?.[1] ?? written).normalize('NFC').trim().toLowerCase()
  return text === '' ? null : text
}

/** Where the next start of a sender stands. Undefined: where it came. */
export function placeAfter(last: Date | null, at: Date): Date | undefined {
  const place = last === null ? 0 : last.getTime() + APART_MS
  return place > at.getTime() ? new Date(place) : undefined
}

/** What the operators read. No address stands there: who it is says the run. */
export const whyHeldFromOne = (title: string, most: number): string =>
  `One sender has begun "${title}" ${most} times within an hour, which is the most that the package allows. What else comes from there is held until you have looked: let it go on, or cancel it, on the page Starts.`
