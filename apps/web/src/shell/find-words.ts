/** Finding by words in a list that the page has in full: names and texts as people write them, without a request. */

/** The marks that people and keyboards write for an apostrophe. */
const APOSTROPHES = /['’‘ʼʹʻ`´′]/g

/** Lower case without accents and apostrophes, for matching ("Élodie" matches "elo", "O’Connor" matches "oconnor" and "o'connor"). */
export function folded(text: string): string {
  return text.replace(APOSTROPHES, '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
}

/** Whether every word of `query` stands somewhere in the texts, in any order; words of white space alone find everything. */
export function holdsWords(query: string, ...texts: readonly string[]): boolean {
  const all = folded(texts.join('\n'))
  return folded(query).split(/\s+/).every(word => all.includes(word))
}
