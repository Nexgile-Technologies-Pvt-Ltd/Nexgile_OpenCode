/** What is said about a field that is not there: which one was probably meant, or which ones are possible at this place. */
import { startOf } from '../cut/index.ts'
import { editDistance } from '../expr/problem.ts'
import { nameWritten } from '../signs/index.ts'

/** The one of `known` that somebody probably meant by a name that is none of them. */
export function nearest(name: string, known: readonly string[]): string | undefined {
  if (name.length > 60) return undefined
  const plain = (word: string) => word.toLowerCase().replace(/[-_ ]/g, '')
  const same = known.find((word) => plain(word) === plain(name))
  if (same) return same
  const tooFar = Math.max(1, Math.floor(name.length / 4)) + 1
  const best = known.map((word) => ({ word, distance: editDistance(name.toLowerCase(), word.toLowerCase(), tooFar) })).sort((a, b) => a.distance - b.distance)[0]
  return best && best.distance < tooFar ? best.word : undefined
}

/** ` Did you mean "reason"?`, or nothing. */
export function didYouMean(name: string, known: readonly string[]): string {
  const near = nearest(name, known)
  return near === undefined ? '' : ` Did you mean "${near}"?`
}

/** The same for what stands in `kind`. */
export function kindMeant(input: unknown, kinds: readonly string[]): string {
  const { kind } = input as { kind?: unknown }
  return typeof kind === 'string' ? didYouMean(kind, kinds) : ''
}

export const shorten = (value: string) => (value.length > 60 ? `${startOf(value, 57)}...` : value)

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
