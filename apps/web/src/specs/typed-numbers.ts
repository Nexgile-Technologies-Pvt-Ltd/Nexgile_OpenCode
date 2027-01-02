/** The numbers of the forms of Specs, which keep what was typed as text. Read by `@nexgile/ui/typed-number`, where the rules are. */
import type { ChangeEvent, KeyboardEvent } from 'react'
import { asTyped, numberAfterArrow, numberProblemWords, readTypedNumber } from '@nexgile/ui/typed-number'
import { activeLanguage } from '../format'

/** "2,5" and "2.5" are one number. Null: nothing is typed, or it is none, or it can be read in two ways ("1,500"). */
export function readAmount(typed: string): number | null {
  const read = readTypedNumber(typed)
  return read.is === 'number' ? read.value : null
}

/** A whole number, or null: "1,5" is none. */
export function readWhole(typed: string): number | null {
  const read = readTypedNumber(typed, { isWhole: true })
  return read.is === 'number' ? read.value : null
}

/** A whole number from `min` to `max`, or null. */
export function wholeWithin(typed: string, min: number, max: number): number | null {
  const value = readWhole(typed)
  return value !== null && value >= min && value <= max ? value : null
}

/** The sentence for "1,500", which says how to write what it can mean; null where there is no doubt. */
export const twoWays = (typed: string, options?: { isWhole: boolean }): { key: string; values: Record<string, string> } | null =>
  readTypedNumber(typed, options).is === 'two_ways' ? numberProblemWords('two_ways', typed, options) : null

/** A number as it stands in such a field when the form opens. */
export const amountText = (value: number | string): string => asTyped(value, activeLanguage())

/** What a field for a number needs: a phone shows its digits, and the arrows count, as in the number field of a browser. */
export const numberField = (typed: string, set: (typed: string) => void, { isWhole = false, least = 0, most }: { isWhole?: boolean; least?: number; most?: number } = {}) => ({
  type: 'text' as const,
  inputMode: isWhole ? ('numeric' as const) : ('decimal' as const),
  autoComplete: 'off',
  value: typed,
  onChange: (event: ChangeEvent<HTMLInputElement>) => set(event.target.value),
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
    const next = numberAfterArrow(event, typed, { least, most })
    if (next !== null) set(next)
  },
})
