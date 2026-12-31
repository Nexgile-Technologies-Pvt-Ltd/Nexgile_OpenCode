import { plain } from '../../../packages/common/src/plain-text.ts'
import { wrongInput } from '../../../packages/common/src/refused.ts'
import { byName } from './browse.ts'
import type { Product } from './product.ts'

export const SHORTEST_SEARCH = 2

/** Finds names and Latin names. What begins with the words comes first, then what has them somewhere. */
export function found<T extends Product>(products: readonly T[], words: string): T[] {
  const wanted = plain(words)
  if (wanted.length < SHORTEST_SEARCH) throw wrongInput(`Please type at least ${SHORTEST_SEARCH} letters.`)
  const names = (p: T): string[] => [plain(p.name), plain(p.latinName ?? '')]
  const begins = products.filter(p => names(p).some(name => name.startsWith(wanted)))
  const has = products.filter(p => !begins.includes(p) && names(p).some(name => name.includes(wanted)))
  return [...begins.toSorted(byName), ...has.toSorted(byName)]
}
