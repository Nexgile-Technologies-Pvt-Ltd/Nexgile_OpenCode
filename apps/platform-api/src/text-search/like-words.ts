/**
 * What a text must all be like, in any order, for `ilike all(…)`: every word that was typed is somewhere in it. The
 * marks around a word do not count, so a name typed as a page shows it ("Checkout: Tasks", "Returns (feature)")
 * finds it. A Postgres `text[]` literal.
 */
export function likeWords(q: string): string {
  const words = q.split(/\s+/).map((word) => word.replace(/^[(:,]+|[):,]+$/g, '')).filter(Boolean)
  const like = (words.length > 0 ? words : [q]).map((word) => `%${word.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`)
  return `{${like.map((word) => `"${word.replace(/[\\"]/g, (ch) => `\\${ch}`)}"`).join(',')}}`
}
