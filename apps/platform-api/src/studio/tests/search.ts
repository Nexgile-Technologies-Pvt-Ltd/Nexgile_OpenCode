/** The words of a search among settled cases (EVL-4, #1663), as `casesWithWords` in store.ts looks for them. */
import { folded } from '../../text-search/looked-for.ts'

/** A number as people write it: "1,200.00", "1.200,00", "1200.5". */
const NUMBER = /^[-+]?\d+(?:[.,]\d+)*$/

/**
 * The ways in which a word can stand in a case. The page shows the number 1200.00 as "1,200.00" or "1.200,00", and somebody copies it from
 * there, so a number is also looked for as the cases have it. "1,200" can be both 1200 and 1.200.
 */
function formsOf(word: string): string[] {
  if (!NUMBER.test(word)) return [word]
  const read = ([group, point]: readonly [string, string]): string[] => {
    const [whole = '', ...rest] = word.split(point)
    const groups = whole.split(group)
    return rest.length > 1 || rest[0]?.includes(group) || groups.slice(1).some((three) => three.length !== 3) ? [] : [[groups.join(''), ...rest].join('.')]
  }
  return [...new Set([word, ...read([',', '.']), ...read(['.', ','])])]
}

/** For each word of the search the texts of which one has to be there, written as inside of a JSON text. */
export function wordsOf(search: string): string[][] {
  return folded(search).split(/\s+/).filter((word) => word !== '').map((word) => formsOf(word).map((form) => JSON.stringify(form).slice(1, -1)))
}
