/**
 * EVR-5: which language somebody reads (docs/translations.md): what they chose, else the standard of their organisation, else what the app last took from their browser,
 * else English. While `cloud.languages` is off for them it is English, whatever is stored.
 */
import { APP_LANGUAGE_CODES, type AppLanguageCode, type MyLanguages } from '@nexgile/platform-client'
import type { FlagService } from '../flags/flags.ts'

export const LANGUAGES_FLAG = 'cloud.languages' as const

/** A stored code, or null for none and for one that the app no longer has. */
export const knownLanguage = (code: string | null | undefined): AppLanguageCode | null => ((APP_LANGUAGE_CODES as readonly string[]).includes(code ?? '') ? (code as AppLanguageCode) : null)

export interface PersonLanguages { language: AppLanguageCode | null; browserLanguage: AppLanguageCode | null }

export const languageOf = (person: PersonLanguages, standard: AppLanguageCode | null): AppLanguageCode => person.language ?? standard ?? person.browserLanguage ?? 'en'

/** Whether the app speaks other languages for somebody. */
export type Speaks = (who: { orgId?: string; userId?: string }) => boolean
export const speaksFor = (flags: Pick<FlagService, 'isEnabled'>): Speaks => (who) => flags.isEnabled(LANGUAGES_FLAG, who)
/** The columns of `users` that say it. */
export interface StoredLanguages { language: string | null; browser_language: string | null }
/** In which language a message goes to somebody. `person`: null for an address without an account; `standard`: that of the organisation that writes. */
export function languageToWrite(speaks: Speaks | undefined, who: { orgId?: string; userId?: string | null }, person: StoredLanguages | null, standard: AppLanguageCode | null = null): AppLanguageCode {
  if (!speaks?.({ ...(who.orgId ? { orgId: who.orgId } : {}), ...(who.userId ? { userId: who.userId } : {}) })) return 'en'
  return languageOf({ language: knownLanguage(person?.language), browserLanguage: knownLanguage(person?.browser_language) }, standard)
}

/** What `me.get` says about languages; null while the flag is off for this person everywhere. */
export function myLanguages(flags: Pick<FlagService, 'isEnabled'>, userId: string, person: PersonLanguages, memberships: ReadonlyArray<{ orgId: string; suspended?: true; language?: AppLanguageCode | null }>): MyLanguages | null {
  const orgs = Object.fromEntries(memberships.filter(({ orgId, suspended }) => !suspended && flags.isEnabled(LANGUAGES_FLAG, { orgId, userId })).map(({ orgId, language }) => [orgId, language ?? null]))
  if (Object.keys(orgs).length === 0 && !flags.isEnabled(LANGUAGES_FLAG, { userId })) return null
  return { mine: person.language, browser: person.browserLanguage, orgs }
}
