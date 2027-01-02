/** The value of its own that a step of a way has, as a person types it: a number stays a number, and yes or no stays that. */
import { asTyped, numberProblemWords, readTypedNumber } from '@nexgile/ui/typed-number'
import type { StudioStepSingle } from '@nexgile/platform-client'
import { activeLanguage } from '../../format'

/** What stands in the field when it opens. */
export const ownText = (was: StudioStepSingle | null): string => (was === null ? '' : typeof was === 'number' ? asTyped(was, activeLanguage()) : String(was))

/** What would be saved, or why it cannot be. `2,5` is two and a half, and `1.500` is asked again: read as one and a half, it would run so. */
export function ownIn(was: StudioStepSingle | null, typed: string): { value: StudioStepSingle } | { fault: { key: string; values?: Record<string, string> } } {
  if (typeof was === 'boolean') return { value: typed === 'true' }
  if (typeof was !== 'number') return { value: typed }
  const read = readTypedNumber(typed)
  if (read.is === 'number') return { value: read.value }
  return { fault: read.is === 'two_ways' ? numberProblemWords('two_ways', typed) : { key: 'studio.ways.edit.number' } }
}
