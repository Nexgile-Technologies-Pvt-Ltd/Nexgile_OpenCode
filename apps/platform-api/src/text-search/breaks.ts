/**
 * Where PostgreSQL's text search parser would read several words as one, the stored texts and the questions get U+001F
 * (`TAG_BREAK`): an ASCII control character is a space to the parser in any locale, where a non-ASCII one would join the
 * word after it. It is dropped again wherever a text is read (`unbreakTags`, `snippetMarks`).
 *
 * - **After each `<`**: `<DatePicker>` or `List<Order>` is an HTML tag to the parser, and no word of it is indexed.
 * - **After each `/` and `\\` inside a path or an address**, and **after a point between letters**: `src/users/UserHandler.h`,
 *   `https://example.com/orders` and `Order.Total` are one word each to the parser, so nobody found the document that
 *   links the code of `UserHandler`. A number keeps its point (`1.5`, `v2.10`).
 *
 * A question is broken the same way (`readQuestion`), and also asked as it was before, which finds the texts that were
 * stored before the paths were broken.
 */
export const TAG_BREAK = '\u001F'

const TAGS = /</g
const PATHS = /(?<!\u001F)[/\\](?=[\p{L}\p{N}_.-])|(?<=[\p{L}\p{N}_])\.(?=[\p{L}_])/gu

/** `text` with a break after each `<` only: how texts were stored, and asked for, before the paths were broken. */
export const breakAngles = (text: string): string => text.replaceAll(TAG_BREAK, '').replace(TAGS, `<${TAG_BREAK}`)

/** `text` as it is stored and asked for; any U+001F of its own goes first. */
export const breakTags = (text: string): string => breakAngles(text).replace(PATHS, `$&${TAG_BREAK}`)

/** A stored text as its document has it. */
export const unbreakTags = (text: string): string => text.replaceAll(TAG_BREAK, '')
