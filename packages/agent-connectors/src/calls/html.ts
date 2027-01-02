/** The text that a person sees where a system writes HTML: a mail, a note, an answer to a customer. Nothing of it is ever shown as HTML. */
import { decoded, type PictureSeen, type Reads, type Seen, seenOn } from './seen/index.ts'

export { decoded, type PictureSeen, type Reads, type Seen }
const IS_PAGE = /<\/?[A-Za-z][^<>]*>|<!--|<!doctype\b|<!\[|<\?xml\b/i
/** What a person sees, and how many places of it nobody sees. A text without a tag is one already, and keeps its lines. */
export const seenIn = (html: string, reads: Reads = {}): Seen => (IS_PAGE.test(html) ? seenOn(html, reads) : { text: decoded(html).trim(), hidden: 0 })
export const asText = (html: string, reads: Reads = {}): string => seenIn(html, reads).text
