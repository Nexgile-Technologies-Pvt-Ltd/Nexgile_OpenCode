/**
 * What the check of telephone numbers says to whoever decides (docs/agents/telephone-numbers.md), without the table of the countries: the pages of the Console
 * load this at their start. The record and programs have the English words, and a page says the same in its language. No number stands in them, because an area
 * may hide numbers: `phones` of an approval says which one is meant.
 */
export const PHONES_CHECK = 'telephone numbers'
type Language = 'en' | 'de'
export const PHONES_NAME: Readonly<Record<Language, string>> = { en: PHONES_CHECK, de: 'Telefonnummern' }

/** `costly`: to ring it costs more than an ordinary call. `beyond`: the area has said which countries its agents reach, and this is none of them. */
export type PhoneRule = 'costly' | 'beyond'
/** `ask`: a person decides. `refuse`: it does not go out. */
export const PHONES_SAY = ['ask', 'refuse'] as const
export type PhonesSay = (typeof PHONES_SAY)[number]

const WORDS: Readonly<Record<PhoneRule, Record<PhonesSay, Record<Language, readonly [string, string]>>>> = {
  costly: {
    ask: { en: ['It reaches a telephone that costs more than an ordinary call: ', '. A person decides.'], de: ['Das erreicht ein Telefon, das mehr kostet als ein gewöhnlicher Anruf: ', '. Ein Mensch entscheidet.'] },
    refuse: { en: ['It would reach a telephone that costs more than an ordinary call: ', '. It does not go out.'], de: ['Das erreichte ein Telefon, das mehr kostet als ein gewöhnlicher Anruf: ', '. Es geht nicht hinaus.'] },
  },
  beyond: {
    ask: { en: ['It reaches a telephone in a country that this area has not named: ', '. A person decides.'], de: ['Das erreicht ein Telefon in einem Land, das dieser Bereich nicht genannt hat: ', '. Ein Mensch entscheidet.'] },
    refuse: { en: ['It would reach a telephone in a country that this area has not named: ', '. It does not go out.'], de: ['Das erreichte ein Telefon in einem Land, das dieser Bereich nicht genannt hat: ', '. Es geht nicht hinaus.'] },
  },
}
const NO_COUNTRY: Readonly<Record<Language, string>> = { en: 'no country', de: 'kein Land' }

const said = new Map<Language, Intl.DisplayNames>()
/** `DE` in words. Null: it belongs to no country, or nobody can tell. */
export function countryIn(language: Language, country: string | null): string {
  if (country === null) return NO_COUNTRY[language]
  let names = said.get(language)
  if (!names) said.set(language, (names = new Intl.DisplayNames([language], { type: 'region' })))
  return names.of(country) ?? country
}

const placesIn = (language: Language, countries: readonly string[]): string => countries.map((country) => (country === '-' ? NO_COUNTRY[language] : `${countryIn(language, country)} (${country})`)).join(', ')
/** `countries`: those of the telephones that the rule is about. */
export function phonesWords(rule: PhoneRule, says: PhonesSay, countries: ReadonlyArray<string | null>): string {
  const [before, after] = WORDS[rule][says].en
  return before + placesIn('en', [...new Set(countries.map((country) => country ?? '-'))]) + after
}
/** What `phonesWords` has said, for a page in this language. */
export function phonesIn(language: Language, reason: string): string {
  if (language === 'en') return reason
  for (const says of Object.values(WORDS).flatMap((one) => Object.values(one))) {
    const [before, after] = says.en
    if (!reason.startsWith(before) || !reason.endsWith(after)) continue
    const places = reason.slice(before.length, reason.length - after.length)
    return says[language][0] + placesIn(language, [...places.matchAll(/\(([A-Z]{2})\)|no country/g)].map(([, country]) => country ?? '-')) + says[language][1]
  }
  return reason
}
