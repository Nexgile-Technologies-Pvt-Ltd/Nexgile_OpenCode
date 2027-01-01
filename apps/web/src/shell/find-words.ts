/** Finding by words in a list that the page has in full: names and texts as people write them, without a request. */

import { wordForm } from '@nexgile/agent-spec/signs'

/** Lower case without accents and apostrophes, for matching ("Élodie" matches "elo", "O’Connor" matches "oconnor" and "o'connor", "Groß" matches "gross"): as the server does it. */
export const folded = wordForm

/**
 * Whether every word of `query` stands somewhere in the texts, in any order; words of white space alone find everything. The marks around a word do not count, so a
 * name typed as a page shows it ("Checkout: Tasks", "Returns (feature)") finds it. The service looks in its lists in the same way (`text-search/looked-for.ts`).
 */
export function holdsWords(query: string, ...texts: readonly string[]): boolean {
  const all = folded(texts.join('\n'))
  const typed = folded(query).trim()
  const words = typed.split(/\s+/).map(word => word.replace(/^[(:,]+|[):,]+$/g, '')).filter(Boolean)
  return (words.length > 0 ? words : [typed]).every(word => all.includes(word))
}
