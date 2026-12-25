/** Texts of one column that a person may have meant as the same: "Österreich" and "Oesterreich", "Germany" and "DE". */
import { type Axis } from './axes.ts'
import { hasBit } from './bits.ts'

export interface Spelling {
  /** The input: `country`. */
  field: string
  values: string[]
  /** `written`: the same letters. `country`: names of the same country. */
  why: 'written' | 'country'
}

const LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'pl']
const ALSO: Readonly<Record<string, string>> = { usa: 'US', uk: 'GB', holland: 'NL', greatbritain: 'GB' }
const UMLAUTS: Readonly<Record<string, string>> = { ä: 'ae', ö: 'oe', ü: 'ue', å: 'aa', ø: 'oe', æ: 'ae' }

/** The text without what people write in different ways: capitals, blanks, accents. With digits in it every sign can matter. */
function plain(text: string, umlauts: 'one' | 'two'): string {
  const small = text.normalize('NFC').toLowerCase().replaceAll('ß', 'ss')
  const open = umlauts === 'two' ? small.replace(/[äöüåøæ]/g, (letter) => UMLAUTS[letter]!) : small.replaceAll('ø', 'o')
  const letters = open.normalize('NFKD').replace(/\p{M}/gu, '')
  return /\d/.test(letters) ? letters.replace(/\s+/g, ' ').trim() : letters.replace(/[^\p{L}]+/gu, '')
}

/** Codes of the past, which have the name of a country that has another code now. A list, because Bun and Safari do not know them. */
const PAST = new Set(['AN', 'BU', 'CS', 'DD', 'DY', 'FX', 'HV', 'NH', 'RH', 'SU', 'TP', 'VD', 'YD', 'YU', 'ZR', 'UK'])

let names: Map<string, string> | null = null

/** The code of the country that has this name in one of the languages. The list is made when it is asked for the first time. */
function countryOf(text: string): string | null {
  if (!names) {
    names = new Map(Object.entries(ALSO))
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
    for (const language of LANGUAGES) {
      const said = new Intl.DisplayNames([language], { type: 'region', fallback: 'none' })
      for (const first of letters) {
        for (const second of letters) {
          const name = said.of(first + second)
          if (name === undefined || PAST.has(first + second)) continue
          for (const key of [plain(name, 'one'), plain(name, 'two')]) if (!names.has(key)) names.set(key, first + second)
        }
      }
    }
  }
  return names.get(plain(text, 'one')) ?? (/^[A-Z]{2}$/.test(text) ? text : null)
}

export function spellingsOf(axes: readonly Axis[]): Spelling[] {
  const found: Spelling[] = []
  for (const axis of axes) {
    if (axis.line || axis.schema.type !== 'string' || axis.schema.enum) continue
    const texts = axis.parts.flatMap((part, place) => (part.kind === 'value' ? [{ text: part.value as string, place }] : []))
    if (texts.length < 2) continue
    /** A row that names both knows that there are two. */
    const isKnown = (places: readonly number[]) => axis.allows.some((bits) => bits && !axis.parts.some((part, place) => part.kind === 'other' && hasBit(bits, place)) && places.every((place) => hasBit(bits, place)))
    const add = (group: readonly { text: string; place: number }[], why: Spelling['why']) => {
      if (group.length > 1 && !isKnown(group.map(({ place }) => place))) found.push({ field: axis.path.join('.'), values: group.map(({ text }) => text), why })
    }
    const groups = new Map<string, { text: string; place: number }[]>()
    for (const one of texts) {
      const keys = [...new Set([plain(one.text, 'one'), plain(one.text, 'two')])].filter((key) => key !== '')
      const same = keys.flatMap((key) => groups.get(key) ?? [])
      const group = [...new Set([...same, one])]
      for (const key of [...keys, ...same.flatMap(({ text }) => [plain(text, 'one'), plain(text, 'two')])]) groups.set(key, group)
    }
    const written = [...new Set(groups.values())]
    written.forEach((group) => add(group, 'written'))
    // two codes are never the same country, so the names are only looked up when there is a longer text
    if (!texts.some(({ text }) => text.length > 2)) continue
    const countries = new Map<string, { text: string; place: number }[]>()
    for (const one of texts) {
      const country = countryOf(one.text)
      if (country) countries.set(country, [...(countries.get(country) ?? []), one])
    }
    for (const group of countries.values()) if (!written.some((all) => group.every((one) => all.includes(one)))) add(group, 'country')
  }
  return found
}
