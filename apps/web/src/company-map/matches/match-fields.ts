/** What the form of a match works out by itself (ONE-3): which fields of two objects hold a name, a street or a phone, and which of them may not be compared yet. */
import { MAP_MATCH_FIELDS, type MapMatchField } from '@nexgile/platform-client'
import { fieldsOf, itemsOf, textOf, withField, type Fields } from '../../studio/ontology/questions/form-parts'
import type { Content } from '../read'

/** As in packages/data-across/src/match/decide.ts: measured with made-up and public lists (docs/agents/matching.md). */
export const USUAL = { sure: 0.92, look: 0.6 } as const
export const SIDES = ['from', 'to'] as const
export type Side = (typeof SIDES)[number]
export interface ComparedField { as: MapMatchField; from: string[]; to: string[] }

export const objectOf = (content: Fields, side: Side): string => textOf(fieldsOf(content[side]).object)
const namesOf = (value: unknown): string[] => itemsOf(value).map((one) => textOf(one))
export const comparedIn = (content: Fields): ComparedField[] =>
  itemsOf(content.compare).map(fieldsOf).flatMap(({ as, from, to }) => { const field = MAP_MATCH_FIELDS.find((one) => one === as); return field ? [{ as: field, from: namesOf(from), to: namesOf(to) }] : [] })
/** In the order of a record, and without a line for what is not compared. */
export const withCompared = (content: Fields, lines: readonly ComparedField[]): Record<string, unknown> => withField(content, 'compare', MAP_MATCH_FIELDS.flatMap((as) => lines.find((line) => line.as === as) ?? []))

/**
 * How fields are called that hold these, in the languages of the lists: German, English, French, Polish, Spanish and Italian. The first field that fits is taken, so what says it
 * best stands first. The words are whole parts of a name: `phone_no`, `telefonNr`, and not `microphone`.
 */
const SAID: Readonly<Record<MapMatchField, readonly string[]>> = {
  name: ['company', 'firma', 'customer name', 'client name', 'kundenname', 'name 1', 'name1', 'full name', 'nazwa', 'nom', 'nombre', 'ragione', 'name', 'organisation', 'organization'],
  street: ['street', 'strasse', 'straße', 'str', 'stras', 'address 1', 'address line 1', 'address', 'adresse', 'anschrift', 'rue', 'ulica', 'calle', 'indirizzo', 'via'],
  postalCode: ['postal code', 'postcode', 'postalcode', 'zip', 'zip code', 'plz', 'pstlz', 'postleitzahl', 'code postal', 'kod pocztowy', 'codigo postal', 'cap'],
  town: ['town', 'city', 'ort', 'ort 01', 'ort01', 'stadt', 'ville', 'miasto', 'ciudad', 'citta'],
  country: ['country', 'country code', 'land', 'land 1', 'land1', 'pays', 'kraj', 'pais', 'paese'],
  phone: ['phone', 'telephone', 'telefon', 'tel', 'telf 1', 'telf1', 'mobile', 'handy', 'telefono'],
  mail: ['email', 'e mail', 'mail', 'email address', 'e mail address', 'mail address', 'courriel', 'correo'],
  born: ['birthday', 'birth date', 'date of birth', 'birthdate', 'born', 'geburtsdatum', 'geburtstag', 'gbdat', 'date de naissance'],
  number: ['vat', 'vat id', 'vat number', 'ust id', 'ustid', 'stceg', 'tax id', 'tax number', 'steuernummer', 'siren', 'siret', 'nip', 'handelsregister'],
}
/** These say the same of somebody in parts, and are read as one. */
const TOGETHER: Partial<Record<MapMatchField, readonly (readonly string[])[]>> = {
  name: [['first name', 'last name'], ['vorname', 'nachname'], ['vorname', 'name'], ['firstname', 'lastname'], ['given name', 'family name'], ['prenom', 'nom'], ['imie', 'nazwisko'], ['name 1', 'name 2'], ['name1', 'name2']],
  street: [['street', 'house number'], ['strasse', 'hausnummer'], ['straße', 'hausnummer'], ['street', 'number']],
}
/** `BillingStreet` and `billing_street` are two words each. */
const wordsOf = (name: string): string => name.replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Which field of an object holds each of them, as far as their names say it. */
export function guessFields(object: Content): Partial<Record<MapMatchField, string[]>> {
  const fields = Object.entries(fieldsOf(object.fields)).map(([name, field]) => ({ name, said: [wordsOf(name), wordsOf(textOf(fieldsOf(field).title)), wordsOf(textOf(fieldsOf(field).column))].filter((one) => one !== '') }))
  const key = new Set([object.key].flat().map(String))
  const taken = new Set<string>()
  const find = (wanted: string): string | undefined => {
    const free = fields.filter(({ name }) => !taken.has(name) && !key.has(name))
    return (free.find(({ said }) => said.includes(wanted)) ?? free.find(({ said }) => said.some((one) => one.endsWith(` ${wanted}`))))?.name
  }
  const found: Partial<Record<MapMatchField, string[]>> = {}
  // a mail address is no address of a house, so what has a word of its own goes first
  for (const as of ['mail', 'phone', 'born', 'number', 'postalCode', 'country', 'town', 'street', 'name'] as const) {
    const whole = (TOGETHER[as] ?? []).map((parts) => parts.map(find)).find((parts) => parts.every((one) => one !== undefined) && new Set(parts).size === parts.length) as string[] | undefined
    const one = whole ?? SAID[as].flatMap((wanted) => find(wanted) ?? []).slice(0, 1)
    if (one.length === 0) continue
    found[as] = one
    for (const name of one) taken.add(name)
  }
  return found
}

/** What both objects have. */
export function guessCompared(from: Content, to: Content): ComparedField[] {
  const [left, right] = [guessFields(from), guessFields(to)]
  return MAP_MATCH_FIELDS.flatMap((as) => (left[as] && right[as] ? [{ as, from: left[as], to: right[as] }] : []))
}

/** Fields that are compared and of which the map does not say that two lists may be joined by them. Without that word the match is not made. */
export function closedFields(content: Fields, read: ReadonlyMap<string, Content>): { object: string; field: string; title: string }[] {
  const all = SIDES.flatMap((side) => {
    const object = objectOf(content, side)
    const fields = fieldsOf(read.get(`object/${object}`)?.fields)
    return comparedIn(content).flatMap((line) => line[side]).filter((name) => Object.hasOwn(fields, name) && !namesOf(fieldsOf(fields[name]).agents_may).includes('join')).map((name) => ({ object, field: name, title: textOf(fieldsOf(fields[name]).title) || name }))
  })
  return all.filter((one, index) => all.findIndex(({ object, field }) => object === one.object && field === one.field) === index)
}
