/**
 * Marks text that comes from a document, a business system or the person who started the run (RTM-4). Such a text is
 * something to read. It is never part of the instructions, whatever it says.
 *
 * The mark is a tag whose name holds a digest of the text itself, so a text cannot contain its own closing tag. The
 * digest is made from the text and not from chance: after a restart the same text gets the same mark, and the messages
 * stay the same.
 */

import { createHash } from 'node:crypto'

/** How long a text of a tool may be before the model gets a shortened one, in characters. */
export const MAX_TOOL_TEXT = 40_000

export function markAsData(source: string, text: string): string {
  const tag = `data-${createHash('sha256').update(source).update('\0').update(text).digest('hex').slice(0, 16)}`
  return `<${tag} source="${attribute(source)}">\n${text}\n</${tag}>`
}

export interface ShortText {
  text: string
  /** The number of characters that were left out. 0 when the text is complete. */
  leftOut: number
}

/**
 * Keeps the beginning and the end of a long text and says in the middle what is missing. `where` is a sentence about
 * the place of the full text, for the person who reads the run later. `canAsk`: the model can ask for the rest.
 */
export function shorten(text: string, where = '', max = MAX_TOOL_TEXT, canAsk = true): ShortText {
  if (text.length <= max) return { text, leftOut: 0 }
  const head = wholeCharacters(text.slice(0, Math.ceil(max * 0.75)), 'end')
  const tail = wholeCharacters(text.slice(text.length - Math.floor(max * 0.25)), 'start')
  const leftOut = text.length - head.length - tail.length
  const note =
    `[Shortened: ${leftOut} of ${text.length} characters are left out here. ` +
    `${where === '' ? '' : `${where} `}${canAsk ? 'Ask for less at once if you need the missing part.' : 'Nobody can give you the missing part.'}]`
  return { text: `${head}\n${note}\n${tail}`, leftOut }
}

/** Never cuts an emoji in half: half of one is no valid text, and a provider refuses the whole request for it. */
export function wholeCharacters(text: string, side: 'start' | 'end'): string {
  if (side === 'end') {
    const last = text.charCodeAt(text.length - 1)
    return last >= 0xd800 && last <= 0xdbff ? text.slice(0, -1) : text
  }
  const first = text.charCodeAt(0)
  return first >= 0xdc00 && first <= 0xdfff ? text.slice(1) : text
}

function attribute(value: string): string {
  return value.replace(/[&"<>\r\n]/g, (char) => `&#${char.charCodeAt(0)};`)
}
