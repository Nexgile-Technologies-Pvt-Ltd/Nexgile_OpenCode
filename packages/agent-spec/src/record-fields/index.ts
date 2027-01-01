/**
 * Which fields of an object hold a name, a street or a phone: two lists of a company are compared by them (ONE-3), and so are the names in a
 * document (USE-11). It is a guess from what the fields are called. Whoever makes a match sees it and can change it.
 */
export const RECORD_FIELDS = ['name', 'street', 'postalCode', 'town', 'country', 'phone', 'mail', 'born', 'number'] as const
export type RecordField = (typeof RECORD_FIELDS)[number]

type Group = Record<string, unknown>
const fieldsOf = (value: unknown): Group => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Group : {})
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/**
 * How fields are called that hold these, in the languages of the lists: German, English, French, Polish, Spanish and Italian. The first field that fits is taken, so what says it
 * best stands first. The words are whole parts of a name: `phone_no`, `telefonNr`, and not `microphone`.
 */
const SAID: Readonly<Record<RecordField, readonly string[]>> = {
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
const TOGETHER: Partial<Record<RecordField, readonly (readonly string[])[]>> = {
  name: [['first name', 'last name'], ['vorname', 'nachname'], ['vorname', 'name'], ['firstname', 'lastname'], ['given name', 'family name'], ['prenom', 'nom'], ['imie', 'nazwisko'], ['name 1', 'name 2'], ['name1', 'name2']],
  street: [['street', 'house number'], ['strasse', 'hausnummer'], ['straße', 'hausnummer'], ['street', 'number']],
}
/** What they say hangs on the word before them: the number of a house is none of a customer. They count only where they stand alone. */
const ALONE: ReadonlySet<string> = new Set(['number'])
/** `BillingStreet` and `billing_street` are two words each. */
const wordsOf = (name: string): string => name.replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Which field of an object holds each of them, as far as their names say it. */
export function guessFields(object: { key?: unknown; fields?: unknown }): Partial<Record<RecordField, string[]>> {
  const fields = Object.entries(fieldsOf(object.fields)).map(([name, field]) => ({ name, said: [wordsOf(name), wordsOf(textOf(fieldsOf(field).title)), wordsOf(textOf(fieldsOf(field).column))].filter((one) => one !== '') }))
  const key = new Set([object.key].flat().map(String))
  const taken = new Set<string>()
  const find = (wanted: string): string | undefined => {
    const free = fields.filter(({ name }) => !taken.has(name) && !key.has(name))
    return (free.find(({ said }) => said.includes(wanted)) ?? (ALONE.has(wanted) ? undefined : free.find(({ said }) => said.some((one) => one.endsWith(` ${wanted}`)))))?.name
  }
  const found: Partial<Record<RecordField, string[]>> = {}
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
