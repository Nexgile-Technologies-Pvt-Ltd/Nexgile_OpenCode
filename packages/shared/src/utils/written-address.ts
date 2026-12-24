/**
 * Where an address ends that somebody wrote in a sentence. Chinese and Japanese put no space after it:
 * `已创建：https://git.test/pull/1（中文标题）。` The marks of those scripts are never part of an address that a
 * program prints (it writes them as `%EF%BC%88`), so an address ends before the first one. Their letters may be part of
 * one, as in `https://zh.wikipedia.org/wiki/商城`, so they do not end it.
 */

/** The marks, for the inside of a character class: “ ”, 、。〈〉《》「」『』【】〔〕〖〗, and the full-width （），：；！？ and the like. */
export const WIDE_MARKS = '\\u201c\\u201d\\u3000-\\u3003\\u3008-\\u301f\\uff01-\\uff0f\\uff1a-\\uff20\\uff3b-\\uff40\\uff5b-\\uff65'

const FIRST_WIDE_MARK = new RegExp(`[${WIDE_MARKS}]`)

/** The part of `address` before the first such mark, without the dot or comma that then ends it; `address` itself when it has none. */
export function endAtWideMark(address: string): string {
  const at = address.search(FIRST_WIDE_MARK)
  return at < 0 ? address : address.slice(0, at).replace(/[.,;:!?]+$/, '')
}
