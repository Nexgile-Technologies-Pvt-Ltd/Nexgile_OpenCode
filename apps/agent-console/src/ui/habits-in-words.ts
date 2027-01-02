/** What `habits.ts` says at a field. Hardly anybody reads it, so its texts come with it and not with a start. */
import type { HalfDate } from '@nexgile/ui/half-dates'
import { type Language, textsOf } from '../i18n/index.ts'
import type { Address } from '../state/address.ts'
import { lookAfterHabits } from './habits.ts'

export function lookAfterAll(address: Address): void {
  // the language of this page. Another tab may have chosen another one since, whose texts are not here
  const t = (key: 'habits.pasteCut' | 'habits.pasteLeft' | 'habits.pasteLeft.blank' | `habits.halfDate.${HalfDate}`, values?: Record<string, string | number>): string => textsOf(document.documentElement.lang as Language).t(key, values)
  lookAfterHabits(address, (count, max) => t('habits.pasteCut', { count, max }), (left) => t('habits.pasteLeft', { what: left.map((one) => one ?? t('habits.pasteLeft.blank')).join(', ') }), (what) => t(`habits.halfDate.${what}`))
}
