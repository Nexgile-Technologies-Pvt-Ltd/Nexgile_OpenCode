/**
 * The first words of a suggestion's reason that comes from what an expert said (RUL-4, RUL-5): who, and when. They are written here only, so that
 * the name is found again and goes out when the account of that person is deleted, or becomes their new one (./privacy.ts). Pure.
 */
import { SUGGESTION_LIMITS } from '@nexgile/platform-client'
import { cutText } from '../cut-text.ts'

const LEFT = 'someone who has left'
const day = (at: Date): string => at.toISOString().slice(0, 10)

/** `Said by Ben Beck on 2026-12-01: “…”`; without a name, the person has left already. */
export const saidBy = (name: string | null, at: Date, words: string): string => `Said by ${name ?? LEFT} on ${day(at)}: “${words}”`

/** `Confirmed by Ben Beck on 2026-12-01. Confirmed by Kim Roe on 2026-12-02: “…”`. */
export const confirmedBy = (people: ReadonlyArray<{ name: string | null; at: Date }>, words: string): string =>
  `${people.map((p) => `Confirmed by ${p.name ?? LEFT} on ${day(p.at)}`).join('. ')}: “${words}”`

/** Who said or confirmed it, up to the quoted words: what somebody typed after that is not looked at. */
const HEAD = /^(?:Said|Confirmed) by [^“]{1,4000}?(?=: “)/u

/** A reason without the name of somebody whose account is deleted, or with `now` in its place; the same reason when it does not begin with them. */
export function reasonWithoutName(note: string, name: string, now: string = LEFT): string {
  const head = name === '' ? undefined : HEAD.exec(note)?.[0]
  return head?.includes(` by ${name} on `) ? cutText(head.replaceAll(` by ${name} on `, () => ` by ${now} on `) + note.slice(head.length), SUGGESTION_LIMITS.noteChars) : note
}
