/** DFT-3, MAP-5: the two sides of a difference in a few words: "The design: midnight", "The code: 03:10". */
import type { Difference, DifferencePlace } from '@nexgile/platform-client'
import { startSentence } from '../../format'
import { answersOf, sideName, type Words } from './model'

type T = (key: string, values?: Record<string, unknown>) => string

export const sayName = ({ key, values }: Words, t: T) => t(key, values)

/** What one side says, or null when no short value is known of it. */
export const sideValue = (d: Pick<Difference, 'places'>, place: DifferencePlace, t: T): string | null =>
  place.value ? t('specs.differences.answers.value', { side: startSentence(sayName(sideName(d, place), t)), value: place.value }) : null

/** What each side says; empty when that is not known of two of them. */
export function sideValues(d: Pick<Difference, 'places' | 'may'>, t: T): string[] {
  const all = answersOf(d).flatMap(({ lead }) => (lead.gone ? [] : (sideValue(d, lead, t) ?? [])))
  return all.length > 1 ? all : []
}
