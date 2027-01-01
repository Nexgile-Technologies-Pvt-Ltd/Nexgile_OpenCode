/**
 * The words that were typed. The marks around a word do not count, so a name typed as a page shows it ("Checkout: Tasks", "Returns (feature)")
 * finds it. A NUL, which no text of the database can have, is left out.
 */
export function typedWords(q: string): string[] {
  const typed = q.replaceAll('\0', '')
  const words = typed.split(/\s+/).map((word) => word.replace(/^[(:,]+|[):,]+$/g, '')).filter(Boolean)
  return words.length > 0 ? words : [typed]
}

/** A Postgres `text[]` literal. */
export const textArray = (texts: readonly string[]): string => `{${texts.map((text) => `"${text.replace(/[\\"]/g, (ch) => `\\${ch}`)}"`).join(',')}}`

/** What a text must all be like, in any order, for `ilike all(…)`: every word that was typed is somewhere in it. */
export const likeWords = (q: string): string => textArray(typedWords(q).map((word) => `%${word.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`))

/** The number of a key as people type it (`OP-12`, `op-12`, `#12` or `12`), or null where other words were typed. */
export function numberSought(q: string, prefix: string): number | null {
  const typed = q.trim().toUpperCase()
  const found = /^#?([1-9][0-9]{0,8})$/.exec(typed.startsWith(`${prefix}-`) ? typed.slice(prefix.length + 1) : typed)
  return found ? Number(found[1]) : null
}
