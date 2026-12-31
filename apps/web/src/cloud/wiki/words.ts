/** The words of a wiki that more than one part of its page says. */
import type { TFunction } from 'i18next'
import type { WikiPace, WikiSettings, WikiFile } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { activeLanguage, numberFormat, relativeTimeFormat } from '../../format'
import { serverNow } from '../../server-clock'

export const PACE_KEYS: Readonly<Record<WikiPace, string>> = { push: 'web.wiki.pace.push', hour: 'web.wiki.pace.hour', day: 'web.wiki.pace.day', week: 'web.wiki.pace.week' }

/** `shop-demo` of `acme/shop-demo`. */
export const shortName = (fullName: string): string => written(fullName.split('/').at(-1) || fullName)

/** Languages to choose from; the file in the repository can name any other. */
export const WIKI_LANGUAGES = [
  'ar', 'bg', 'bn', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fa', 'fi', 'fr', 'he', 'hi', 'hr', 'hu', 'id', 'it', 'ja', 'ko', 'lt', 'lv', 'nb', 'nl', 'pl', 'pt', 'pt-BR', 'ro', 'sk', 'sl', 'sv', 'th', 'tr', 'uk', 'vi', 'zh-Hans', 'zh-Hant',
] as const

/** "4.10", and "20" for a whole amount that somebody set. */
export const amount = (usd: number, isWhole = false): string => {
  const digits = isWhole && Number.isInteger(usd) ? 0 : 2
  // what cost something never reads as nothing
  const shown = usd > 0 && usd < 0.01 ? 0.01 : usd
  return numberFormat(activeLanguage(), { minimumFractionDigits: digits, maximumFractionDigits: 2 }).format(shown)
}

/** What holds: the file in the repository wins over the settings here. */
export function holds(settings: WikiSettings, file: WikiFile | null): Pick<WikiSettings, 'audience' | 'leftOut'> & { language: string } {
  const says = new Set(file?.says)
  return {
    audience: says.has('audience') ? (file?.audience ?? '') : settings.audience,
    language: says.has('language') ? (file?.language ?? settings.language) : settings.language,
    leftOut: says.has('leftOut') ? (file?.leftOut ?? []) : settings.leftOut,
  }
}

export const personName = (t: TFunction, name: string | null): string => (name ? written(name) : t('web.wiki.somebody'))

/** "today", "yesterday", "3 days ago": the day matters, not the hour. */
export function dayBefore(at: string, now = serverNow()): string {
  const day = (time: number) => new Date(time).setHours(0, 0, 0, 0)
  return relativeTimeFormat(activeLanguage()).format(Math.min(0, Math.round((day(Date.parse(at)) - day(now)) / 86_400_000)), 'day')
}
