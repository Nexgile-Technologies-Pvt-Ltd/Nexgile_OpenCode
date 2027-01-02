/** When agents may make a telephone ring, in words. */
import type { Texts } from '../i18n/index.ts'
import { dayName } from '../schedules/days.ts'
import { visible } from '../ui/outside.ts'
import { type Action, FREE_DAYS, type FreeDay, nameOf } from './draft.ts'

type Words = Pick<Texts, 't' | 'language'>

export const nameOfDay = ({ t, language }: Words, day: FreeDay): string => (day === 'holidays' ? t('nightRest.day.holidays') : dayName(language, FREE_DAYS.indexOf(day) + 1))

/** `Sunday and public holidays`. */
export const daysInWords = (texts: Words, days: readonly FreeDay[]): string =>
  days.length === 0 ? texts.t('nightRest.days.none') : new Intl.ListFormat(texts.language === 'en' ? 'en-GB' : 'de-DE', { type: 'conjunction' }).format(FREE_DAYS.filter((day) => days.includes(day)).map((day) => (day === 'holidays' ? texts.t('nightRest.days.holidays') : nameOfDay(texts, day))))

/** A package or an action by its title, and as it is written when the area does not have it any more. */
export function titleOf({ t }: Pick<Texts, 't'>, name: string, actions: readonly Action[]): string {
  const action = actions.find((one) => nameOf(one) === name)
  if (action) return t('nightRest.action', { title: visible(action.title), package: visible(action.packageTitle) })
  const ofPackage = actions.find((one) => one.package === name)
  return ofPackage ? t('nightRest.package', { package: visible(ofPackage.packageTitle) }) : t('nightRest.gone', { name: visible(name) })
}
