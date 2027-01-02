/**
 * The letter goes to Anna, and the account number in it is Ben's (#2215). An agent reads five orders to find one, or the customer of the last mail and of this
 * one, and takes a line of the wrong record. The address is right, and every number was really read, so nothing else sees it. What is known here is from which
 * record a value came, and whose record that was: the customer of an order, the sender of a mail. It asks no model.
 *
 * It says nothing where it cannot tell: when a record names nobody, when nobody knows to whom the letter goes, or when a value stands in the case itself.
 */
import { addressIn, partyOf } from '../mail-addresses/index.ts'
import type { Json } from '../schema/index.ts'
import { contactsIn } from '../unfinished/contacts.ts'
import { salutationsIn } from '../unfinished/salutations.ts'
import { asWritten, marksIn, opened, plain, words, wordsOf } from './one-of-several.ts'

/** An answer of a system that the writer had, or what the case began with. */
export interface ReadForLetter {
  /** What was asked. */
  input: Json
  output: Json
  /** What it is called and what it reads: `find-customers customer`. */
  tool: string
  /** It was read with the access of a person, so what stands in it is for nobody else. */
  isTheirs?: boolean
}
export interface LetterTo {
  texts: ReadonlyArray<{ path: string; text: string }>
  /** The whole input of the action: it says to whom it goes. */
  input: Json
  answers: readonly ReadForLetter[]
  /** What the case began with: a mail, a form, a list. */
  began: readonly Json[]
  /** What people have written in the case, and its files. Nobody hears anything new who reads it. */
  said: readonly string[]
  /** The addresses of the company itself, and its domains as `@acme.com`. */
  ours: readonly string[]
}
export const OTHERS_KINDS = ['name', 'address', 'mail', 'phone', 'account', 'number', 'amount'] as const
export type OthersKind = (typeof OTHERS_KINDS)[number]
export interface OfSomebodyElse {
  path: string
  /** As it stands in the letter. */
  written: string
  kind: OthersKind
  /** "Ben Weber (K-815)". Null: it was read with the access of a person, and is for nobody else. */
  whose: string | null
}

const setOf = (all: string): ReadonlySet<string> => new Set(all.split(' '))
const CUSTOMER = setOf('customer customers client clients contact contacts patient patients guest guests buyer buyers purchaser requester requesters reporter applicant applicants candidate candidates tenant tenants member members subscriber subscribers insured policyholder passenger passengers student students pupil pupils participant participants shopper debtor debtors borrower lead leads person people user account accounts submitter recipient kunde kunden kundin auftraggeber besteller patientin mieter versicherter antragsteller bewerber bewerberin mitglied mitglieder teilnehmer gast debitor debitoren acheteur locataire cliente clientes comprador paciente huurder koper klant klanten utente')
export const SUPPLIER: ReadonlySet<string> = setOf('supplier suppliers vendor vendors seller sellers carrier carriers courier partner partners creditor creditors lieferant lieferanten spediteur kreditor kreditoren fournisseur fournisseurs vendeur proveedor proveedores fornitore fornitori leverancier leveranciers')
/** Who has written it. That alone does not say whether it is a customer. */
export const WROTE = setOf('from sender author absender von')
/** Who works on it, and what belongs to the company or to everybody: none of it is somebody's own. */
const NOBODYS = setOf('assignee assigned agent owner operator employee employees staff colleague rep representative salesperson clerk handler manager creator editor bearbeiter mitarbeiter verantwortlicher sachbearbeiter ansprechpartner by shop store branch office warehouse support service helpdesk hotline desk department team group queue merchant product products item items article articles artikel produkt sku ean gtin model version category campaign currency country region tax vat unit template tag label status state type kind stage priority source url link href avatar photo etag')
const IDS = setOf('id ids key number no nr num uuid guid ref reference identifier nummer kennung numero code')
const PHONES = setOf('phone phones mobile telephone tel cell handy telefon telefonnummer mobil fax whatsapp telefono telefoon')
const ACCOUNTS = setOf('iban konto kontonummer accountnumber cardnumber rekeningnummer')
const STREETS = setOf('street street1 street2 line1 line2 address address1 address2 strasse straße anschrift adresse rue calle via straat direccion indirizzo adres addressline')
const NAMES = setOf('name fullname displayname company firma firmenname kundenname nom nombre nome naam customername contactname')
const FIRST = setOf('firstname first vorname forename prenom given givenname nombre voornaam')
const LAST = setOf('lastname last surname nachname family familyname apellido apellidos cognome achternaam')
const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/u

/** What stands in the place of a value that the Runtime hides from a model: `[iban 1 kfzqt]`, and `[person 1.2 kfzqt]` for the same person in another spelling. */
const SIGN = /^\[(person|email|phone|iban|card|address|taxid|idnumber|healthid|passport|licence) (\d{1,9})(?:\.\d{1,3})? ([a-z]{5})\]$/u
const KIND_OF_SIGN: Readonly<Record<string, OthersKind>> = { person: 'name', email: 'mail', phone: 'phone', iban: 'account', card: 'account', address: 'address' }
interface Sign {
  kind: OthersKind
  /** Every way in which it is written. */
  written: RegExp
}
function signIn(value: string | number): Sign | null {
  const [, label, number, letters] = (typeof value === 'string' && SIGN.exec(value.trim())) || []
  return label === undefined ? null : { kind: KIND_OF_SIGN[label] ?? 'number', written: new RegExp(String.raw`\[${label} ${number}(?:\.\d{1,3})? ${letters}\]`, 'u') }
}

type Group = 'customer' | 'supplier' | 'nobody' | null
const groupOf = (all: readonly string[]): Group => (all.some((word) => NOBODYS.has(word)) ? 'nobody' : all.some((word) => SUPPLIER.has(word)) ? 'supplier' : all.some((word) => CUSTOMER.has(word)) ? 'customer' : null)

export interface Field {
  path: string
  /** The words of its name and of the objects around it. */
  words: string[]
  last: string
  /** Of whom it speaks, when its name says so. */
  group: Group
  value: string | number
}
export interface Row {
  fields: Field[]
  /** The words of the list in which it stands and of the read that gave it. */
  about: string[]
  parent: Row | null
  from: ReadForLetter | null
}

export const isObject = (value: unknown): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)
const compact = (text: string): string => text.replace(/[\s\-_/#.]/gu, '').toUpperCase().replace(/^0+(?=\d+$)/u, '')
const digitsOf = (text: string): string => text.replace(/\D/gu, '')
/** "+49 170 1234567" and "0170 1234567" are one. */
const phoneOf = (text: string): string | null => {
  const digits = digitsOf(text)
  return digits.length >= 7 && digits.length <= 15 ? digits.slice(-8) : null
}
const isNumberOfSomething = (value: string): boolean => /\d/u.test(value) && /^[\p{L}\p{N}][\p{L}\p{N}\-_/.#: ]{3,63}$/u.test(value.trim()) && compact(value).length >= 4 && !/^\d{4}-\d{2}-\d{2}/u.test(value)
export const isName = (value: string): boolean => value.length <= 120 && !/[\d@]/u.test(value) && plain(value).length > 1 && plain(value).length <= 8

/** `{ "K-1": {…}, "K-2": {…} }`, and objects with the same fields beside each other, are records of one kind. */
function isList(value: Record<string, Json>): boolean {
  const inside = Object.values(value).filter(isObject)
  const shape = (one: Record<string, Json>): string => Object.keys(one).sort().join()
  return inside.length > 1 && inside.length === Object.keys(value).length && (Object.keys(value).every((name) => /\d/u.test(name)) || inside.every((one) => shape(one) === shape(inside[0]!)))
}

export function rowsOf(value: Json, from: ReadForLetter | null, about: readonly string[]): Row[] {
  const rows: Row[] = []
  const walk = (given: Json, names: readonly string[], parent: Row | null): void => {
    const one = opened(given)
    if (Array.isArray(one)) one.forEach((each) => walk(each, names, parent))
    else if (isObject(one) && isList(one)) for (const [key, each] of Object.entries(one)) walk(/\d/u.test(key) && isObject(each) && !('id' in each) ? { id: key, ...each } : each, names, parent)
    else if (isObject(one)) {
      const row: Row = { fields: [], about: [...about, ...names], parent, from }
      rows.push(row)
      const fields = (object: Record<string, Json>, way: readonly string[], path: string): void => {
        for (const [name, raw] of Object.entries(object)) {
          const inside = opened(raw)
          const here = [...way, ...wordsOf(name)]
          if (Array.isArray(inside) || (isObject(inside) && isList(inside))) walk(inside, wordsOf(name), row)
          else if (isObject(inside)) fields(inside, here, `${path}${name}.`)
          else if (typeof inside === 'number' || (typeof inside === 'string' && inside.trim() !== '')) row.fields.push({ path: `${path}${name}`, words: here, last: here.at(-1) ?? '', group: groupOf(here), value: inside })
        }
      }
      fields(one, [], '')
    }
  }
  walk(value, [], null)
  return rows
}

// ── Whose it is ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What is known of each: two with the same address or the same number are one. */
export class Parties {
  private readonly parents = new Map<string, string>()
  private readonly seen = new Set<string>()
  rootOf(token: string): string {
    let root = token
    while (this.parents.get(root) !== undefined) root = this.parents.get(root)!
    if (root !== token) this.parents.set(token, root)
    return root
  }
  knows(token: string): boolean {
    return this.seen.has(token)
  }
  join(tokens: readonly string[]): void {
    for (const token of tokens) {
      this.seen.add(token)
      const [one, other] = [this.rootOf(tokens[0]!), this.rootOf(token)]
      if (one !== other) this.parents.set(other, one)
    }
  }
}
/** Two can be called the same, and a family has one telephone. */
const isWeak = (token: string): boolean => /^(?:name|phone):/u.test(token)

export interface Ours {
  isOurs(address: string): boolean
}
export const isOurOwn = (ours: readonly string[]): Ours => {
  const domains = new Set(ours.map((one) => partyOf(one.startsWith('@') ? `x${one}` : one)))
  const all = new Set(ours.map((one) => one.toLowerCase()))
  return { isOurs: (address) => all.has(address) || domains.has(partyOf(address)) }
}

export const idToken = (value: string | number): string => `id:${compact(String(value)).toLowerCase()}`
const nameToken = (value: string): string => `name:${plain(value).sort().join(' ')}`

/** By what the person of this field is known, such as their address or their number. */
export function tokensOf({ words: all, last, value }: Field, { isOurs }: Ours): string[] {
  const text = String(value).trim()
  const sign = signIn(value)
  if (sign !== null) return sign.kind === 'mail' ? [`mail:${text}`] : sign.kind === 'name' || sign.kind === 'phone' ? [`${sign.kind}:${sign.written.source}`] : []
  const address = typeof value === 'string' ? addressIn(text) : null
  if (address !== null) {
    if (isOurs(address)) return []
    const called = text.includes('<') ? text.slice(0, text.indexOf('<')).replace(/["']/gu, '').trim() : ''
    return [`mail:${partyOf(address)}`, ...(isName(called) ? [nameToken(called)] : [])]
  }
  if (PHONES.has(last)) return phoneOf(text) === null ? [] : [`phone:${phoneOf(text)}`]
  if (NAMES.has(last) || CUSTOMER.has(last) || SUPPLIER.has(last) || WROTE.has(last)) return isName(text) ? [nameToken(text)] : /\d/u.test(text) && text.length <= 64 && !/\s\S+\s/u.test(text) && !NAMES.has(last) ? [idToken(value)] : []
  return IDS.has(last) && (CUSTOMER.has(all.at(-2) ?? '') || SUPPLIER.has(all.at(-2) ?? '')) ? [idToken(value)] : []
}
/** "first_name" and "last_name" beside each other. */
export function wholeName(fields: readonly Field[]): string | null {
  const [first, last] = [FIRST, LAST].map((names) => fields.find(({ words: all, value }) => typeof value === 'string' && (names.has(all.slice(-2).join('')) || names.has(all.at(-1)!)) && !all.includes('name') === !all.slice(-1).includes('name')))
  return first && last ? `${first.value} ${last.value}` : null
}

interface Owned {
  tokens: string[]
  /** `customer`, `supplier`, or the read that gave it when nothing says what they are. */
  group: string
  /** It is the record of this person, and not only one that names them. */
  isPerson: boolean
}
/** Its own number: `id`, or `invoiceId` of an invoice. The first one when nothing says what it is. */
function idsOf({ fields, about }: Row): Field[] {
  const numbers = fields.filter(({ group, last }) => group === null && IDS.has(last))
  const plainly = numbers.filter(({ words: all }) => all.length === 1)
  if (plainly.length > 0) return plainly
  const named = numbers.filter(({ words: all }) => all.length === 2)
  const ofIt = named.filter(({ words: [noun = ''] }) => about.some((word) => word === noun || word === `${noun}s`))
  return ofIt.length > 0 ? ofIt : named.slice(0, 1)
}

/** Whom a record names itself. Null: nobody. */
export function ownerOf(row: Row, ours: Ours): Owned | null {
  const about = groupOf(row.about)
  for (const group of ['customer', 'supplier'] as const) {
    const fields = row.fields.filter((field) => field.group === group)
    const name = wholeName(fields)
    const tokens = [...fields.flatMap((field) => tokensOf(field, ours)), ...(name !== null && isName(name) ? [nameToken(name)] : [])]
    // the address of an order belongs to its customer as well
    if (tokens.length > 0) return { tokens: [...new Set([...tokens, ...(group === 'customer' ? plainTokens(row, ours) : [])])], group, isPerson: false }
  }
  if (about === 'nobody' && !row.about.some((word) => CUSTOMER.has(word))) return null
  const isAbout = row.about.some((word) => CUSTOMER.has(word) || SUPPLIER.has(word))
  const tokens = plainTokens(row, ours)
  if (tokens.length === 0 && !isAbout) return null
  const fields = row.fields.filter(({ group }) => group === null)
  const called = fields.filter(({ last, words: all, value }) => all.length === 1 && NAMES.has(last) && typeof value === 'string')
  const names = [...called.map(({ value }) => String(value)), ...[wholeName(fields)].filter((one) => one !== null)].filter(isName)
  const all = [...tokens, ...idsOf(row).map(({ value }) => idToken(value)), ...names.map(nameToken), ...called.filter(({ value }) => signIn(value)?.kind === 'name').flatMap((field) => tokensOf(field, ours))]
  return all.length === 0 ? null : { tokens: [...new Set(all)], group: row.about.some((word) => CUSTOMER.has(word)) ? 'customer' : row.about.some((word) => SUPPLIER.has(word)) ? 'supplier' : `of ${row.from?.tool ?? 'the case'}`, isPerson: true }
}
/** The address and the telephone number of the record itself, in a field that says nobody else. */
const plainTokens = (row: Row, ours: Ours): string[] => row.fields.filter(({ group, last, value }) => group === null && (PHONES.has(last) || signIn(value)?.kind === 'mail' || (typeof value === 'string' && addressIn(value) !== null))).flatMap((field) => tokensOf(field, ours))

export interface Whose {
  parties: Parties
  /** Of each record, by one of its tokens. Nobody's are left out. */
  owners: Map<Row, string>
  groups: Map<string, Set<string>>
  /** Who has this telephone number. */
  phones: Map<string, Set<string>>
}

export function whoseAre(rows: readonly Row[], ours: Ours): Whose {
  const parties = new Parties()
  const owners = new Map<Row, string>()
  const named: Array<readonly [string, string]> = []
  const all = rows.flatMap((row) => {
    const owned = ownerOf(row, ours)
    return owned ? [{ row, ...owned, strong: owned.tokens.filter((token) => !isWeak(token)), weak: owned.tokens.filter(isWeak) }] : []
  })
  for (const { strong } of all) parties.join(strong)
  const byWeak = new Map<string, Set<string>>()
  for (const { strong, weak } of all) if (strong.length > 0) for (const token of weak) byWeak.set(token, (byWeak.get(token) ?? new Set()).add(strong[0]!))
  const having = (token: string): string[] => [...new Set([...(byWeak.get(token) ?? [])].map((one) => parties.rootOf(one)))]
  // whoever writes from another address, with the whole name of the only customer who is called so
  const withNumber = new Set(all.flatMap(({ strong }) => (strong.some((token) => token.startsWith('id:')) ? [parties.rootOf(strong[0]!)] : [])))
  for (const { strong, weak } of all) {
    if (strong.length === 0 || withNumber.has(parties.rootOf(strong[0]!))) continue
    const same = [...new Set(weak.filter((token) => token.startsWith('name:')).flatMap(having))].filter((root) => withNumber.has(root))
    if (same.length === 1) parties.join([same[0]!, strong[0]!])
  }
  for (const { row, strong, weak, group } of all) {
    const same = strong.length > 0 ? [strong[0]!] : [...new Set(weak.flatMap(having))]
    // two have this name, and nobody can tell whose it is
    if (same.length > 1) continue
    if (same.length === 0) parties.join(weak)
    const owner = same[0] ?? weak[0]!
    owners.set(row, owner)
    named.push([owner, group])
  }
  // the lines of an order, a parcel that names the order, and the orders for which somebody has asked with the number of a customer
  const ofOwnId = new Map<string, Set<string>>()
  const note = (row: Row, owner: string): void => {
    for (const { value } of idsOf(row)) {
      const key = idToken(value)
      if (key.length >= 'id:'.length + 4) ofOwnId.set(key, (ofOwnId.get(key) ?? new Set()).add(owner))
    }
  }
  for (const [row, owner] of owners) note(row, owner)
  const phones = new Map<string, Set<string>>()
  for (const [row, owner] of owners) for (const { group, last, value } of row.fields) if (group !== 'nobody' && PHONES.has(last) && phoneOf(String(value)) !== null) phones.set(phoneOf(String(value))!, (phones.get(phoneOf(String(value))!) ?? new Set()).add(owner))
  const byFields = (fields: readonly Field[]): string | null => {
    const found = new Set<string>()
    for (const field of fields) {
      if (field.group === 'nobody') continue
      const tokens = field.group === null && typeof field.value === 'string' && addressIn(field.value) === null ? [] : tokensOf(field, ours)
      const key = idToken(field.value)
      for (const token of [...tokens, key]) if (parties.knows(token)) found.add(parties.rootOf(token))
      for (const owner of ofOwnId.get(key) ?? []) found.add(parties.rootOf(owner))
    }
    return found.size === 1 ? [...found][0]! : null
  }
  for (let round = 0; round < 3; round++) {
    for (const row of rows) {
      if (owners.has(row) || (groupOf(row.about) === 'nobody' && row.parent === null)) continue
      const own = row.parent ? owners.get(row.parent) : undefined
      const owner = own ?? byFields(row.fields.filter(({ last, value }) => IDS.has(last) || isNumberOfSomething(String(value)))) ?? (row.from && row.parent === null ? byFields(rowsOf(row.from.input, null, []).flatMap(({ fields }) => fields)) : null)
      if (owner === null || owner === undefined) continue
      owners.set(row, owner)
      note(row, owner)
    }
  }
  const groups = new Map<string, Set<string>>()
  for (const [token, group] of named) {
    const root = parties.rootOf(token)
    groups.set(root, (groups.get(root) ?? new Set()).add(group))
  }
  return { parties, owners, groups, phones }
}

// ── What is somebody's own ───────────────────────────────────────────────────────────────────────────────────────────────

interface Own {
  kind: OthersKind
  value: string
  /** It is hidden, and this finds its sign. */
  sign?: RegExp
}
/** What of a field is its owner's alone, and would say something about them to somebody else. */
function ownIn({ words: all, last, group, value }: Field, isPerson: boolean): Own[] {
  if (group === 'nobody') return []
  const text = String(value).trim()
  const sign = signIn(value)
  if (sign !== null) return sign.kind === 'name' && !isPerson && group === null ? [] : [{ kind: sign.kind, value: text, sign: sign.written }]
  if (typeof value === 'number' || /^\d+[.,]\d{1,2}$/u.test(text)) {
    const digits = digitsOf(String(value)).replace(/^0+|0+$/gu, '')
    if (!/^\d+$/u.test(text)) return digits.length >= 4 ? [{ kind: 'amount', value: text.replace(',', '.') }] : []
  }
  if (typeof value === 'string' && addressIn(text) !== null) return [{ kind: 'mail', value: addressIn(text)! }]
  if (ACCOUNTS.has(last) || ACCOUNTS.has(all.slice(-2).join('')) || IBAN.test(compact(text))) return compact(text).length >= 8 ? [{ kind: 'account', value: compact(text) }] : []
  if (PHONES.has(last)) return phoneOf(text) === null ? [] : [{ kind: 'phone', value: phoneOf(text)! }]
  if (STREETS.has(last) && /\d/u.test(text) && plain(text).length > 1) return [{ kind: 'address', value: text }]
  // the name of a thing, such as a file, is nobody's. What a customer is called is
  if ((NAMES.has(last) && (isPerson || group !== null)) || CUSTOMER.has(last)) return isName(text) ? [{ kind: 'name', value: text }] : isNumberOfSomething(text) ? [{ kind: 'number', value: text }] : []
  if (IDS.has(last) && isNumberOfSomething(text)) return [{ kind: 'number', value: text }]
  // what somebody has written, such as the text of their mail
  return text.length > 40 ? contactsIn(text).flatMap(({ kind, written }): Own[] => (kind === 'link' ? [] : [{ kind, value: kind === 'mail' ? written.toLowerCase() : kind === 'phone' ? phoneOf(written)! : compact(written) }])) : []
}

/** Everything that the reader may know, or that is nobody's: what stands in it is no news about somebody else. */
class Known {
  private readonly texts: readonly string[]
  private all: string | null = null
  private packed: string | null = null
  private digits: string | null = null
  private names: string | null = null
  private amounts: ReadonlyMap<string, unknown> | null = null
  constructor(texts: readonly string[]) {
    this.texts = texts
  }
  holds({ kind, value, sign }: Own): boolean {
    if (sign) return this.texts.some((text) => sign.test(text))
    if (kind === 'mail') return (this.all ??= this.texts.join('\n').toLowerCase()).includes(value)
    if (kind === 'phone') return (this.digits ??= this.texts.flatMap((text) => (text.match(/\d[\d \u00a0()/.–-]*/gu) ?? []).map(digitsOf)).join('|')).includes(value)
    if (kind === 'account' || kind === 'number') return (this.packed ??= this.texts.map(compact).join('|')).includes(compact(value))
    if (kind === 'amount') {
      this.amounts ??= marksIn(this.texts.join('\n'), new Map(), { hasWords: false })
      return [...marksIn(value, new Map(), { hasWords: false }).keys()].some((mark) => this.amounts!.has(mark))
    }
    return [plain(value), [...plain(value)].reverse()].some((name) => this.isCalled(name.join(' ')))
  }
  /** "Mr Weber": whether anybody of them is called that. */
  isCalled(name: string): boolean {
    return (this.names ??= ` ${this.texts.map((text) => plain(text).join(' ')).join(' | ')} `).includes(` ${name} `)
  }
}

/** Where something stands in a letter, as it is written there. */
class Letter {
  private readonly text: string
  constructor(text: string) {
    this.text = text
  }
  private accounts: Array<{ written: string; packed: string }> | null = null
  private words: ReadonlySet<string> | null = null
  private tokens: Array<{ written: string; packed: string }> | null = null
  private phones: Array<{ written: string; digits: string }> | null = null
  private amounts: ReadonlyMap<string, { written: string }> | null = null
  private named: Array<{ word: string; start: number; end: number }> | null = null

  find({ kind, value, sign }: Own): string | null {
    const { text } = this
    if (sign) return sign.exec(text)?.[0] ?? null
    if (kind === 'mail') {
      const at = text.toLowerCase().indexOf(value)
      return at === -1 || /[\p{L}\p{N}.+-]$/u.test(text.slice(0, at)) ? null : text.slice(at, at + value.length)
    }
    if (kind === 'phone') return (this.phones ??= [...text.matchAll(/[+(]?\d[\d \u00a0()/.–-]{5,24}\d/gu)].map(([written]) => ({ written, digits: digitsOf(written) }))).find(({ digits }) => digits.endsWith(value) && digits.length <= 15)?.written ?? null
    if (kind === 'account') return (this.accounts ??= [...text.matchAll(/(?<![\p{L}\p{N}])[A-Z0-9][A-Z0-9 \u00a0-]{6,45}[A-Z0-9](?![\p{L}\p{N}])/gu)].map(([written]) => ({ written, packed: compact(written) }))).find(({ packed }) => packed.includes(value))?.written ?? null
    if (kind === 'amount') {
      this.amounts ??= marksIn(text, new Map(), { hasWords: false })
      return [...marksIn(value, new Map(), { hasWords: false }).keys()].map((mark) => this.amounts!.get(mark)?.written).find((written) => written !== undefined) ?? null
    }
    if (kind === 'number') {
      const wanted = compact(value)
      // "K 4711" is one, and two words of a sentence
      this.tokens ??= [...text.matchAll(/(?<![\p{L}\p{N}])(?:\p{Lu}{1,4}[ \u00a0](?=\d))?[\p{L}\p{N}](?:[\p{L}\p{N}]|[-_/.#:](?=[\p{L}\p{N}]))*/gu)].filter(([written]) => /\d/u.test(written)).map(([written]) => ({ written, packed: compact(written) }))
      return this.tokens.find(({ packed }) => packed === wanted)?.written ?? null
    }
    this.named ??= [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].flatMap(({ 0: word, index }) => plain(word).map((one) => ({ word: one, start: index, end: index + word.length })))
    const all = this.named
    this.words ??= new Set(all.map(({ word }) => word))
    if (plain(value).some((word) => !this.words!.has(word))) return null
    for (const name of [plain(value), [...plain(value)].reverse()]) {
      const at = all.findIndex((_, start) => name.every((word, offset) => all[start + offset]?.word === word))
      if (at !== -1 && !/[.!?\n]/u.test(text.slice(all[at]!.end, all[at + name.length - 1]!.start).replace(/\p{L}\./gu, ''))) return text.slice(all[at]!.start, all[at + name.length - 1]!.end)
    }
    return null
  }
}

// ── The look ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** So many people with the same value, and it is nobody's: the number of a shop, the price of a thing. */
const MOST_OWNERS = 2
const MOST_TOLD = 10
const MOST_WRITTEN = 160

/** The addresses of a field that holds nothing else. */
export function addressesOf(value: string): string[] {
  if (!value.includes('@') || value.length > 20_000) return []
  const parts = value.split(/[,;]/u).map((part) => part.trim()).filter((part) => part !== '')
  const all = parts.map(addressIn).filter((address) => address !== null)
  return all.length === parts.length ? all : []
}
const LONGEST_NUMBER = 64

/** To whom a letter goes, by what its action says. */
export function readersOf(input: Json, { parties, owners, phones }: Whose, rows: readonly Row[], ours: Ours): { roots: Set<string>; addresses: string[] } {
  const roots = new Set<string>()
  const addresses: string[] = []
  const ownIds = new Map<string, Set<string>>()
  for (const row of rows) {
    const owner = owners.get(row)
    if (owner !== undefined) for (const { value } of idsOf(row)) ownIds.set(idToken(value), (ownIds.get(idToken(value)) ?? new Set()).add(parties.rootOf(owner)))
  }
  const look = (value: Json): void => {
    if (Array.isArray(value)) value.forEach(look)
    else if (isObject(value)) Object.values(value).forEach(look)
    else if (typeof value === 'number' || typeof value === 'string') {
      const all = typeof value === 'string' ? addressesOf(value) : []
      addresses.push(...all)
      for (const address of all) if (!ours.isOurs(address)) roots.add(parties.rootOf(`mail:${partyOf(address)}`))
      const text = String(value).trim()
      const sign = signIn(value)
      if (sign?.kind === 'mail') roots.add(parties.rootOf(`mail:${text}`))
      if (all.length > 0 || sign !== null || !/\d/u.test(text) || text.length > LONGEST_NUMBER) return
      if (/^[+(]?\d[\d \u00a0()/.–-]{6,22}$/u.test(text)) for (const owner of phones.get(phoneOf(text) ?? '') ?? []) roots.add(parties.rootOf(owner))
      const token = idToken(value)
      if (parties.knows(token)) roots.add(parties.rootOf(token))
      for (const root of ownIds.get(token) ?? []) roots.add(root)
    }
  }
  look(input)
  return { roots, addresses }
}

/** What people call them: the name and the number, or what there is of it. */
export function calledOf(rows: readonly Row[]): string {
  const fields = rows.flatMap(({ fields: all }) => all.filter(({ group }) => group !== 'nobody'))
  const name = fields.find(({ last, words: all, value }) => (NAMES.has(last) || CUSTOMER.has(last)) && !FIRST.has(all.slice(-2).join('')) && !LAST.has(all.slice(-2).join('')) && typeof value === 'string' && (isName(value) || signIn(value)?.kind === 'name'))?.value ?? rows.map(({ fields: all }) => wholeName(all)).find((one) => one !== null) ?? fields.flatMap(({ value }) => (typeof value === 'string' && addressIn(value) !== null && value.includes('<') ? [value.slice(0, value.indexOf('<')).replace(/["']/gu, '').trim()] : [])).find(isName)
  const key = fields.find(({ last, words: all, group }) => IDS.has(last) && group === 'customer' && CUSTOMER.has(all.at(-2) ?? ''))?.value ?? rows.flatMap((row) => (row.about.some((word) => CUSTOMER.has(word) || SUPPLIER.has(word)) ? idsOf(row) : []))[0]?.value ?? fields.flatMap(({ value }) => (typeof value === 'string' && addressIn(value) !== null ? [addressIn(value)!] : []))[0]
  return name === undefined || name === null ? String(key ?? '') : key === undefined ? String(name) : `${name} (${key})`
}

/** Whether a letter to somebody has anything to compare. Only then it is worth it to fetch the answers. */
export const canHoldOthers = (texts: LetterTo['texts'], input: Json): boolean => texts.some(({ text }) => isLetter(text)) && canName(input)
export const isLetter = (text: string): boolean => /\s/u.test(text.trim()) && addressesOf(text).length === 0
/** Whether something in it can say who it is for. */
const canName = (value: Json): boolean =>
  typeof value === 'number' || (typeof value === 'string' ? addressesOf(value).length > 0 || signIn(value) !== null || (value.length <= LONGEST_NUMBER && /\d/u.test(value)) : typeof value === 'object' && value !== null && Object.values(value).some((one) => canName(one as Json)))

/** What stands in a letter and belongs to somebody who does not get it. */
export function ofSomebodyElse(letter: LetterTo): OfSomebodyElse[] {
  const ours = isOurOwn(letter.ours)
  const began = letter.began.flatMap((value) => rowsOf(value, null, []))
  const rows = [...began, ...letter.answers.flatMap((answer) => rowsOf(answer.output, answer, words(answer.tool)))]
  const whose = whoseAre(rows, ours)
  const { parties, owners, groups } = whose
  if (owners.size === 0) return []
  const { roots: readers, addresses } = readersOf(letter.input, whose, rows, ours)
  // a mail to a colleague can speak of everybody
  if (readers.size === 0 || addresses.some((address) => ours.isOurs(address))) return []

  const rootOf = (row: Row): string | null => (owners.has(row) ? parties.rootOf(owners.get(row)!) : null)
  const inCase = new Set(began.map(rootOf).filter((root) => root !== null))
  const groupsOf = new Set([...readers].flatMap((root) => [...(groups.get(root) ?? [])]))
  const wrote = [...readers].some((root) => inCase.has(root)) && !groupsOf.has('supplier')
  /** Customers read nothing of other customers. A carrier gets the address of whoever gets the parcel. */
  const isLikeReader = (root: string): boolean => {
    const its = groups.get(root)
    return its === undefined ? wrote : [...its].some((group) => groupsOf.has(group)) || (wrote && !its.has('supplier'))
  }

  const others = new Map<string, Row[]>()
  const open: string[] = [...letter.said]
  for (const row of rows) {
    const root = rootOf(row)
    if (root !== null && !readers.has(root) && isLikeReader(root)) others.set(root, [...(others.get(root) ?? []), row])
    else open.push(...row.fields.map(({ value }) => String(value)))
    open.push(...row.fields.filter(({ group }) => group === 'nobody').map(({ value }) => String(value)))
  }
  return others.size === 0 ? [] : standsInTexts({ texts: letter.texts, others, open, ours })
}

/** What of these people stands in the texts. `open`: what is no news to whoever reads them. */
export function standsInTexts({ texts, others, open, ours }: { texts: LetterTo['texts']; others: ReadonlyMap<string, Row[]>; open: readonly string[]; ours: Ours }): OfSomebodyElse[] {
  // what it was asked with, such as the name for which it looked, says nothing about who may read it
  const known = new Known(open)

  const owned = new Map<string, { own: Own; roots: Set<string>; rows: Row[] }>()
  for (const [root, its] of others) {
    for (const row of its) {
      const isPerson = ownerOf(row, ours)?.isPerson === true
      const name = wholeName(row.fields.filter(({ group }) => group !== 'nobody'))
      for (const own of [...row.fields.flatMap((field) => ownIn(field, isPerson)), ...(name === null ? [] : [{ kind: 'name' as const, value: name }])]) {
        const key = `${own.kind} ${own.kind === 'name' || own.kind === 'address' ? plain(own.value).join(' ') : own.kind === 'number' ? compact(own.value) : asWritten(own.value)}`
        const before = owned.get(key)
        if (before) {
          before.roots.add(root)
          before.rows.push(row)
        } else owned.set(key, { own, roots: new Set([root]), rows: [row] })
      }
    }
  }

  const found: OfSomebodyElse[] = []
  const add = (path: string, written: string, kind: OthersKind, { roots, rows: where }: { roots: ReadonlySet<string>; rows: readonly Row[] }): void => {
    const cut = written.length <= MOST_WRITTEN ? written : written.slice(0, MOST_WRITTEN)
    if (found.some((one) => one.path === path && (one.written.includes(cut) || cut.includes(one.written)))) return
    const isTheirs = where.every(({ from }) => from?.isTheirs === true)
    found.push({ path, written: cut, kind, whose: isTheirs ? null : calledOf(others.get([...roots][0]!)!.toSorted((a, b) => Number(ownerOf(b, ours)?.isPerson) - Number(ownerOf(a, ours)?.isPerson))) })
  }
  const order = new Map(OTHERS_KINDS.map((kind, at) => [kind, at]))
  const all = [...owned.values()].filter(({ roots }) => roots.size <= MOST_OWNERS).sort((a, b) => order.get(a.own.kind)! - order.get(b.own.kind)!)
  for (const { path, text } of texts) {
    if (!isLetter(text)) continue
    const own = new Letter(text)
    for (const one of all) {
      const written = own.find(one.own)
      if (written !== null && !known.holds(one.own)) add(path, written, one.own.kind, one)
    }
    // "Dear Mr Weber" in the letter to Anna Kim
    for (const { written, names } of salutationsIn(text)) {
      const last = plain(names.at(-1) ?? '').at(-1)
      const its = last === undefined || known.isCalled(last) ? undefined : all.find(({ own: { kind, value } }) => kind === 'name' && plain(value).at(-1) === last)
      if (its) add(path, written, 'name', its)
    }
  }
  return found.slice(0, MOST_TOLD)
}
