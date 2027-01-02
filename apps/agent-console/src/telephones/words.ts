/** Countries by their names, in the order of the alphabet of whoever reads them. */
import { countryIn } from '@nexgile/agent-spec/content'
import type { Language } from '../i18n/index.ts'

export function byName(language: Language, countries: readonly string[]): { id: string; name: string }[] {
  const { compare } = new Intl.Collator(language)
  return countries.map((id) => ({ id, name: countryIn(language, id) })).sort((a, b) => compare(a.name, b.name))
}

/** `Austria, Germany and Switzerland`. */
export const countriesInWords = (language: Language, countries: readonly string[]): string =>
  new Intl.ListFormat(language === 'en' ? 'en-GB' : 'de-DE', { type: 'conjunction' }).format(byName(language, countries).map(({ name }) => name))
