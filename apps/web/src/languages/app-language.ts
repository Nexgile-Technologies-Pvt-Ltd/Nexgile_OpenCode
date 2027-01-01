/**
 * EVR-5: the language of the page (docs/translations.md).
 *
 * It is what the person chose, else the standard of the organisation whose page it is, else the first language of their browser that the app speaks. `me.get` says the
 * first two; while `cloud.languages` is off for them it says nothing about languages, and everything is in English. Before somebody has signed in it is the language of
 * the last page in this browser, or the browser's where the platform offers that to everybody (`auth.methods`).
 *
 * Specs and Studio are in English until their turn. So a page of theirs is in English as a whole, with the frame around it.
 */
import { i18n } from '@nexgile/shared/i18n'
import { bestLanguage, isAppLanguage, type AppLanguage } from '@nexgile/shared/i18n/app-languages'
import { showLanguage } from '../app-strings'
import { tellWorkerLanguage } from '../push/worker-language'
import { steadyStorage } from '../shell/steady-storage'

/** The language of the last page that was not one of Specs or Studio. Absent: English. */
export const LANGUAGE_KEY = 'nexgile.web.language'
/** How long the first page waits for the texts of its language. After that it starts in English and changes when they are there. */
export const START_WAIT_MS = 2_500

export interface Reader {
  /** `me.get` of the signed-in person; null: signed out; undefined: not known yet. */
  person: { languages?: { mine: AppLanguage | null; browser: AppLanguage | null; orgs: Readonly<Record<string, AppLanguage | null>> } | undefined; currentOrgId: string | null } | null | undefined
  /** The organisation whose page it is. */
  orgId?: string | undefined
  /** The page is one of Specs or Studio. */
  english: boolean
  /** The platform offers the browser's language to whoever is signed out. */
  offered: boolean
}

/** The language of a page, and `kept`: what the next start begins with (undefined: leave it). Null: nothing is known yet, so nothing changes. */
export function languageFor(reader: Reader, browser: AppLanguage | null, kept: AppLanguage | null): { page: AppLanguage; kept?: AppLanguage } | null {
  const { person, orgId } = reader
  if (person === undefined) return null
  let language: AppLanguage
  if (person === null) language = kept ?? (reader.offered ? (browser ?? 'en') : 'en')
  else if (!person.languages || (orgId !== undefined && !Object.hasOwn(person.languages.orgs, orgId))) language = 'en'
  else language = person.languages.mine ?? person.languages.orgs[orgId ?? person.currentOrgId ?? ''] ?? browser ?? 'en'
  return { page: reader.english ? 'en' : language, ...(person !== null && { kept: language }) }
}

/**
 * Whether to ask the platform what it offers to whoever is signed out. An invitation, a shared page and every other page that somebody opens from a link comes before the
 * sign-in, which asks by itself. A browser that reads English asks nothing.
 */
export const asksForOffer = ({ isOut, offered, route }: { isOut: boolean; offered: boolean; route: string }, browser: AppLanguage | null, kept: AppLanguage | null): boolean =>
  isOut && !offered && route !== 'signIn' && kept === null && browser !== null && browser !== 'en'

export const browserLanguage = (): AppLanguage | null => bestLanguage(navigator.languages?.length ? navigator.languages : [navigator.language])

/** What the platform is told with a request that ends in an email: the language of the page, nothing for English. */
export const pageLanguage = (): { language?: AppLanguage } => (i18n.language !== 'en' && isAppLanguage(i18n.language) ? { language: i18n.language } : {})

export function keptLanguage(): AppLanguage | null {
  const kept = steadyStorage('local').getItem(LANGUAGE_KEY)
  return isAppLanguage(kept) ? kept : null
}
/** What the service worker was told since the page was opened. */
let told: AppLanguage | null = null
export function keepLanguage(language: AppLanguage): void {
  // whoever never had another language than English has nothing to tell
  if (told !== language && 'serviceWorker' in navigator && (language !== 'en' || told !== null || keptLanguage() !== null)) {
    told = language
    void tellWorkerLanguage(language)
  }
  if (language === 'en') steadyStorage('local').removeItem(LANGUAGE_KEY)
  else steadyStorage('local').setItem(LANGUAGE_KEY, language)
}

/** The first page in the language of the last one: what to wait for before anything is drawn. Null for English, which waits for nothing. */
export function startLanguage(english: boolean): Promise<unknown> | null {
  const kept = english ? null : keptLanguage()
  return kept && Promise.race([showLanguage(i18n, kept), new Promise((resolve) => setTimeout(resolve, START_WAIT_MS))])
}
