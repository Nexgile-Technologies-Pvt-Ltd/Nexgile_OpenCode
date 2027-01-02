import type { TFunction } from 'i18next'
import { numberProblemWords, readTypedNumber } from '@nexgile/ui/typed-number'

/** What is wrong with a number that somebody typed, as a sentence. Null: nothing, or nothing stands there. */
export function typedNumberWords(t: TFunction, typed: string, { isWhole = false, least = -Infinity, most = Infinity }: { isWhole?: boolean; least?: number; most?: number } = {}): string | null {
  const read = readTypedNumber(typed, { isWhole })
  const problem = read.is === 'empty' ? null : read.is !== 'number' ? read.is : read.value < least || read.value > most ? 'range' : null
  if (problem === null) return null
  const { key, values } = numberProblemWords(problem, typed, { isWhole, least, most })
  return t(key, values)
}
