/** The text of an Outlook email where its page lies only as packed rich text, which is so in nearly every `.msg` file, and in some `winmail.dat`. */
import { madeFrom, pageInside } from './rich-text-page.ts'
import { unpackRich } from './rich-text-packed.ts'
import { type PlacedFile, wordsOfRich } from './rich-text-words.ts'
import { isRich } from './rich-text.ts'

/** 👍 can be all that somebody says. */
export const isEmptyText = (text: string | null): boolean => !text || !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text)
/** Whether a page shows no word. */
export const isEmptyPage = (html: string | null): boolean => isEmptyText(html?.replace(/<style[\s\S]*?<\/style>|<[^>]*>|&nbsp;/gi, '') ?? null)

interface RichBody {
  packed: Uint8Array
  /** The text that lies beside it. */
  text: string | null
  files?: readonly PlacedFile[]
}

/** Its page. Null: the text beside it counts, since this one is damaged, was made from that text, or says nothing. */
export function pageOfRich({ packed, text, files }: RichBody): string | null {
  const unpacked = unpackRich(packed)
  if (!unpacked || !isRich(unpacked.bytes)) return null
  const hasText = !isEmptyText(text)
  const from = madeFrom(unpacked.bytes)
  if (hasText && (from === 'plain text' || !unpacked.isWhole)) return null
  const { html, isWhole } = from === 'page' ? pageInside(unpacked.bytes) : wordsOfRich(unpacked.bytes, files)
  const saysNothing = isEmptyPage(html) && !/<img\b/i.test(html)
  return saysNothing || (hasText && !isWhole) ? null : html
}
