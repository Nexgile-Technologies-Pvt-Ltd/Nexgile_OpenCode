/** How the Console calls what an agent remembers. */
import type { Answer } from '../api/client.ts'
import type { Language, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

/** Whom or what a memory is about, such as "customer_id C-1". */
export function aboutText({ t }: Pick<Texts, 't'>, about: Answer<'memory.list'>['memories'][number]['about']): string {
  if (about === null) return t('memory.about.all')
  const { field, is, value } = about
  return is === 'plain' ? t('memory.about.plain', { field, value: visible(value ?? '') }) : t(`memory.about.${is}`, { field })
}

/** After several entries were deleted together. */
export function begunText({ t }: Pick<Texts, 't'>, { entries, held }: Pick<Answer<'memory.delete_unused'>, 'entries' | 'held'>): string {
  return [entries === 0 ? t('memories.begun.none') : t('memories.begun', { count: entries }), ...(held > 0 ? [t('memories.begun.held', { count: held })] : [])].join(' ')
}

/** By what the entries about whoever is signed in were found. */
export const foundByText = ({ t }: Pick<Texts, 't'>, { field, value, by }: Answer<'my_memory.list'>['foundBy'][number]): string => t(`memories.mine.by.${by}`, { field, value: visible(value) })

/** `December 2026`, or `Dec`, of a month that began then. */
export const monthIn = (language: Language, at: string, timeZone: string, month: 'long' | 'short' = 'long'): string =>
  new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { month, ...(month === 'long' && { year: 'numeric' }), timeZone }).format(Date.parse(at))
