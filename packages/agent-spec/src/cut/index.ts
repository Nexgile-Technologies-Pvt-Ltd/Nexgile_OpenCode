/**
 * The beginning or the end of a text that is too long for its place. An emoji, and many a letter of a Chinese name, are two places long in
 * JavaScript, so `slice` can cut one in half. Half of one is no text: a model provider refuses the whole request for it, PostgreSQL refuses it in
 * a column with JSON, `encodeURIComponent` throws, and a person sees �. So nothing that somebody has written is cut with `slice` alone.
 */

const isFirstHalf = (code: number): boolean => code >= 0xd800 && code <= 0xdbff
const isSecondHalf = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff

/** The first `most` places of a text, or one fewer where a sign would be cut in half. */
export function startOf(text: string, most: number): string {
  if (text.length <= most) return text
  if (most <= 0) return ''
  const end = Math.floor(most)
  return text.slice(0, isFirstHalf(text.charCodeAt(end - 1)) && isSecondHalf(text.charCodeAt(end)) ? end - 1 : end)
}

/** The same for a text that can be missing. `startOf` refuses one that is not there, as `slice` does: what a system left out must not pass for a text. */
export const startOfMaybe = <T extends string | null | undefined>(text: T, most: number): string | Extract<T, null | undefined> =>
  (typeof text === 'string' ? startOf(text, most) : text) as string | Extract<T, null | undefined>

/** The last `most` places of a text, or one fewer where a sign would be cut in half. */
export function endOf(text: string, most: number): string {
  if (text.length <= most) return text
  if (most <= 0) return ''
  const start = text.length - Math.floor(most)
  return text.slice(isSecondHalf(text.charCodeAt(start)) && isFirstHalf(text.charCodeAt(start - 1)) ? start + 1 : start)
}

/** A text in at most `most` places, the last of them "…" when something is left out. */
export const shortText = (text: string, most: number): string => (text.length <= most ? text : `${startOf(text, most - 1)}…`)
