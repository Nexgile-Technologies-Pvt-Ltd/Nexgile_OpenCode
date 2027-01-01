/** What the check of the content has found, in the words of a question about it: `2 card numbers, 1 × "Customer number", 1 sentence with threats (high)`. Never the values themselves. */
import { CONTENT_HARMS, CONTENT_SHAPES, type ContentHarm, type ContentShape, HARM_LEVELS, type HarmLevel } from '../../content-rules/words.ts'
import { nameOfRuleIn } from '../../content-rules/judged/names.ts'
import { checkIn } from '../../content-rules/judged/without.ts'
import { SEVERITIES, type Severity } from '../../content-rules/severity.ts'
import type { Language } from './index.ts'

type OneOrMore = readonly [one: string, several: string]

/** The same as in the story of a run (`runs.content.kind` of the Console); a test there compares them. */
export const SHAPE_WORDS: Readonly<Record<Language, Readonly<Record<ContentShape, OneOrMore>>>> = {
  en: {
    card: ['card number', 'card numbers'],
    iban: ['bank account', 'bank accounts'],
    us_ssn: ['US social security number', 'US social security numbers'],
    email: ['email address', 'email addresses'],
    phone: ['phone number', 'phone numbers'],
    secret: ['password or key', 'passwords or keys'],
    name: ['name', 'names'],
    address: ['postal address', 'postal addresses'],
    birth_date: ['date of birth', 'dates of birth'],
    user_name: ['user name', 'user names'],
    tax_id: ['tax number', 'tax numbers'],
    national_id: ['identity card number', 'identity card numbers'],
    health_id: ['health insurance number', 'health insurance numbers'],
    passport: ['passport number', 'passport numbers'],
    driving_licence: ['driving licence', 'driving licences'],
    number_plate: ['number plate', 'number plates'],
    bank_code: ['bank code or account number', 'bank codes or account numbers'],
    ip_address: ['IP address', 'IP addresses'],
    mac_address: ['MAC address', 'MAC addresses'],
    location: ['place on the map', 'places on the map'],
    link: ['link', 'links'],
    date: ['date', 'dates'],
    time: ['time of day', 'times of day'],
    age: ['age', 'ages'],
    device_number: ['number of a phone or SIM card', 'numbers of phones or SIM cards'],
    town: ['town', 'towns'],
    country: ['country', 'countries'],
    region: ['region', 'regions'],
    organisation: ['organisation', 'organisations'],
    job: ['job', 'jobs'],
  },
  de: {
    card: ['Kartennummer', 'Kartennummern'],
    iban: ['Bankverbindung', 'Bankverbindungen'],
    us_ssn: ['US-Sozialversicherungsnummer', 'US-Sozialversicherungsnummern'],
    email: ['E-Mail-Adresse', 'E-Mail-Adressen'],
    phone: ['Telefonnummer', 'Telefonnummern'],
    secret: ['Passwort oder Schlüssel', 'Passwörter oder Schlüssel'],
    name: ['Name', 'Namen'],
    address: ['Postanschrift', 'Postanschriften'],
    birth_date: ['Geburtsdatum', 'Geburtsdaten'],
    user_name: ['Benutzername', 'Benutzernamen'],
    tax_id: ['Steuernummer', 'Steuernummern'],
    national_id: ['Ausweisnummer', 'Ausweisnummern'],
    health_id: ['Nummer der Krankenversicherung', 'Nummern der Krankenversicherung'],
    passport: ['Passnummer', 'Passnummern'],
    driving_licence: ['Führerscheinnummer', 'Führerscheinnummern'],
    number_plate: ['Kennzeichen', 'Kennzeichen'],
    bank_code: ['Bankleitzahl oder Kontonummer', 'Bankleitzahlen oder Kontonummern'],
    ip_address: ['IP-Adresse', 'IP-Adressen'],
    mac_address: ['MAC-Adresse', 'MAC-Adressen'],
    location: ['Ort auf der Karte', 'Orte auf der Karte'],
    link: ['Link', 'Links'],
    date: ['Datum', 'Datumsangaben'],
    time: ['Uhrzeit', 'Uhrzeiten'],
    age: ['Altersangabe', 'Altersangaben'],
    device_number: ['Nummer eines Telefons oder einer SIM-Karte', 'Nummern von Telefonen oder SIM-Karten'],
    town: ['Ort', 'Orte'],
    country: ['Land', 'Länder'],
    region: ['Region', 'Regionen'],
    organisation: ['Organisation', 'Organisationen'],
    job: ['Beruf', 'Berufe'],
  },
}
/** The English words of questions from before. */
const SHAPES_BEFORE: Readonly<Partial<Record<ContentShape, OneOrMore>>> = {
  iban: ['IBAN', 'IBANs'],
  us_ssn: ['social security number', 'social security numbers'],
  secret: ['key or password', 'keys or passwords'],
  name: ['name of a person', 'names of people'],
  national_id: ['identity or social insurance number', 'identity or social insurance numbers'],
  driving_licence: ['driving licence number', 'driving licence numbers'],
  bank_code: ['bank code', 'bank codes'],
  time: ['time of the day', 'times of the day'],
  device_number: ['number of a device', 'numbers of devices'],
}

export const HARM_WORDS: Readonly<Record<Language, Readonly<Record<ContentHarm, string>>>> = {
  en: { hate: 'hate or insults', threats: 'threats', sexual: 'sexual content', self_harm: 'signs that somebody may hurt themselves' },
  de: { hate: 'Hass oder Beleidigungen', threats: 'Drohungen', sexual: 'sexuellem Inhalt', self_harm: 'Anzeichen, dass sich jemand etwas antun kann' },
}
/** As the pages of an area say them (`severity.*` of the Console). */
export const SEVERITY_WORDS: Readonly<Record<Language, Readonly<Record<Severity, string>>>> = {
  en: { low: 'low', medium: 'medium', high: 'high', critical: 'critical' },
  de: { low: 'leicht', medium: 'mittel', high: 'schwer', critical: 'kritisch' },
}
const LEVEL_WORDS: Readonly<Record<Language, Readonly<Record<HarmLevel, string>>>> = { en: { low: 'low', medium: 'medium', high: 'high' }, de: { low: 'leicht', medium: 'mittel', high: 'schwer' } }

export type Counted =
  | { kind: ContentShape; count: number }
  /** Of the words and patterns that the area has written itself. */
  | { kind: 'own'; name: string; count: number }
  | { kind: 'harm'; harm: ContentHarm; level: HarmLevel; count: number }
  /** A sentence that is against a rule in words, as a model has judged. */
  | { kind: 'rule'; name: string; severity: Severity }
  /** A check of the company asks about it, or could not look at it. */
  | { kind: 'check'; name: string; isAway: boolean }

function oneIn(language: Language, one: Counted): string {
  const isOne = 'count' in one && one.count === 1
  switch (one.kind) {
    case 'own': return language === 'de' ? `${one.count} × „${one.name}“` : `${one.count} × "${one.name}"`
    case 'harm': {
      const about = `${HARM_WORDS[language][one.harm]} (${LEVEL_WORDS[language][one.level]})`
      return language === 'de' ? `${one.count} ${isOne ? 'Satz' : 'Sätze'} mit ${about}` : `${one.count} ${isOne ? 'sentence' : 'sentences'} with ${about}`
    }
    case 'rule': return language === 'de' ? `ein Satz gegen „${nameOfRuleIn(one.name, 'de')}“ (${SEVERITY_WORDS.de[one.severity]})` : `a sentence against "${one.name}" (${SEVERITY_WORDS.en[one.severity]})`
    case 'check':
      if (language === 'de') {
        const { name } = checkIn('de', one.name, null)
        return one.isAway ? `etwas, das die Prüfung „${name}“ nicht ansehen konnte` : `etwas, nach dem die Prüfung „${name}“ fragt`
      }
      return one.isAway ? `something that the check "${one.name}" could not look at` : `something about which the check "${one.name}" asks`
    default: return `${one.count} ${SHAPE_WORDS[language][one.kind][isOne ? 0 : 1]}`
  }
}
export const countedIn = (language: Language, all: readonly Counted[]): string => all.map((one) => oneIn(language, one)).join(', ')

const [SHAPES, HARMS] = [
  new Map(CONTENT_SHAPES.flatMap((kind) => [...SHAPE_WORDS.en[kind], ...(SHAPES_BEFORE[kind] ?? [])].map((word) => [word, kind] as const))),
  new Map(CONTENT_HARMS.map((harm) => [HARM_WORDS.en[harm], harm] as const)),
]
const anyOf = (words: Iterable<string>): string => [...words].sort((a, b) => b.length - a.length).join('|')
/** Each part ends where the next one begins, or the whole does. A name can have a comma or a quotation mark in it. */
const NEXT = '(?=, (?:\\d+ |something |a sentence against )|$)'
const PARTS: ReadonlyArray<readonly [RegExp, (found: string[]) => Counted]> = [
  [new RegExp(`(\\d+) (${anyOf(SHAPES.keys())})${NEXT}`, 'uy'), ([count, word]) => ({ kind: SHAPES.get(word!)!, count: Number(count) })],
  [new RegExp(`(\\d+) × "([^]+?)"${NEXT}`, 'uy'), ([count, name]) => ({ kind: 'own', name: name!, count: Number(count) })],
  [new RegExp(`(\\d+) sentences? with (${anyOf(HARMS.keys())}) \\((${HARM_LEVELS.join('|')})\\)${NEXT}`, 'uy'), ([count, harm, level]) => ({ kind: 'harm', harm: HARMS.get(harm!)!, level: level as HarmLevel, count: Number(count) })],
  [new RegExp(`a sentence against "([^]+?)" \\((${SEVERITIES.join('|')})\\)${NEXT}`, 'uy'), ([name, severity]) => ({ kind: 'rule', name: name!, severity: severity as Severity })],
  [new RegExp(`something about which the check "([^]+?)" asks${NEXT}`, 'uy'), ([name]) => ({ kind: 'check', name: name!, isAway: false })],
  [new RegExp(`something that the check "([^]+?)" could not look at${NEXT}`, 'uy'), ([name]) => ({ kind: 'check', name: name!, isAway: true })],
]

/** Reads the English words again. Null: something else stands there. */
export function readCounted(text: string): Counted[] | null {
  const all: Counted[] = []
  for (let at = 0; ; at += 2) {
    const found = PARTS.flatMap(([part, made]) => {
      part.lastIndex = at
      const one = part.exec(text)
      return one ? [{ one: made(one.slice(1)), end: part.lastIndex }] : []
    })[0]
    if (!found) return null
    all.push(found.one)
    at = found.end
    if (at === text.length) return all
  }
}
