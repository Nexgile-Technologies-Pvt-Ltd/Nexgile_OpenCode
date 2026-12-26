/** What is said about a field that is not there: which one was probably meant, or which ones are possible at this place. */
import { nameWritten } from '../signs/index.ts'

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]!
}

function nearest(name: string, known: readonly string[]): string | undefined {
  if (name.length > 60) return undefined
  const plain = (word: string) => word.toLowerCase().replace(/[-_ ]/g, '')
  const same = known.find((word) => plain(word) === plain(name))
  if (same) return same
  const best = known.map((word) => ({ word, distance: editDistance(name.toLowerCase(), word.toLowerCase()) })).sort((a, b) => a.distance - b.distance)[0]
  return best && best.distance <= Math.max(1, Math.floor(name.length / 4)) ? best.word : undefined
}

export const shorten = (value: string) => (value.length > 60 ? `${value.slice(0, 57)}...` : value)

/** `known` are the fields that are possible here. A `hint` says more than their list. */
export function unknownField(name: string, known: readonly string[], hint?: string): string {
  const near = hint ? undefined : nearest(name, known)
  const fields = !hint && !near && known.length > 0 ? ` Possible here: ${known.join(', ')}.` : ''
  return `There is no field "${nameWritten(shorten(name)).replace(/\s/g, ' ')}" here.${near ? ` Did you mean "${near}"?` : ''}${hint ? ` ${hint}` : ''}${fields}`
}

/** Fields of data that are listed. A schema of a customer can have hundreds. */
const MOST_LISTED = 20

/** The same for a value with a schema of the package, such as the input of a rule. */
export const unknownDataField = (name: string, known: readonly string[]): string => unknownField(name, known.length > MOST_LISTED ? [...known.slice(0, MOST_LISTED), `and ${known.length - MOST_LISTED} more`] : known)
