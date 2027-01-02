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

/** Only for what can be read in two ways, such as `1.500`: the sentence that names both. Null: it is something else. */
export const twoWaysWords = (t: TFunction, typed: string): string | null => (readTypedNumber(typed).is === 'two_ways' ? typedNumberWords(t, typed) : null)
