/**
 * Somebody has pressed a sign below a mail, such as 👍. Gmail sends it as a mail with the sign in a part of its own, beside the text that other programs show:
 * https://developers.google.com/workspace/gmail/reactions/format. https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/only-a-sign.md
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { signIn, tellSigns } from '@nexgile/agent-spec/only-a-sign'
import type { JsonObject } from '../../json.ts'
import { refusalIn } from '../asking.ts'
import { partsOf, type Written } from './mail.ts'

/** Nobody has attached it. */
export const isPressed = ({ type }: { type?: string | null | undefined }): boolean => /^text\/vnd\.google\.email-reaction\+json\b/i.test(type ?? '')

/** It holds one sign and the number of its form. */
const MOST = 2_000

/** The sign itself. Null: there is none, or this part is not as Gmail writes it. Then the mail is one like any other, as Google asks for it. */
export async function pressedIn<Part>(all: readonly Part[], read: (part: Part) => Promise<string>): Promise<string | null> {
  const [part] = all
  if (part === undefined) return null
  const text = await read(part).catch((error: unknown) => {
    if (refusalIn(error) === null) throw error
    return ''
  })
  return text.length > MOST ? null : signOf(text)
}

function signOf(text: string): string | null {
  let said: { emoji?: unknown; version?: unknown } | null
  try {
    said = JSON.parse(text) as typeof said
  } catch {
    return null
  }
  const sign = said?.version === 1 && typeof said.emoji === 'string' ? said.emoji.trim() : ''
  const found = signIn(sign)
  return found?.signs.length === 1 && found.signs[0] === sign ? sign : null
}

/** A letter of ours has at most so many signs here: what it asks stands in them. */
const MOST_BELOW = 20_000
/** The number of a mail on its way. It was written by whoever has sent the sign, so nothing else goes into the search of a mailbox. */
const NUMBER = /<([^\s<>"'()\\]{3,400}@[^\s<>"'()\\]{1,250})>/

/**
 * A sign says nothing without the message below which it was pressed, and Gmail sends it without that one. `answersTo`: the line `In-Reply-To` of the mail. `find`: the mail with this number in the
 * same conversation. Null: it is not in this mailbox.
 */
export async function withLetterBelow<Said extends JsonObject & { text: string }>(
  said: Said, answersTo: string | undefined, find: (number: string) => Promise<{ from: string; at: string; written: Written } | null>,
): Promise<Said> {
  const number = NUMBER.exec(answersTo ?? '')?.[1]
  if (number === undefined || !Array.isArray(said.older) || said.older.length > 0 || signIn(said.text) === null) return said
  const below = await find(number).catch((error: unknown) => {
    if (refusalIn(error) === null) throw error
    return null
  })
  if (below === null) return said
  const text = startOf(partsOf(below.written, '', null).text, MOST_BELOW)
  return text === '' ? said : { ...said, older: [{ head: `${below.from} wrote on ${below.at}:`, text }] }
}

/** An agent hears once what such a mail is. */
export function noteSign({ note }: { note(text: string): void }, { text }: { text: string }): void {
  const sign = signIn(text)
  if (sign) note(tellSigns([sign]))
}
