/**
 * Names of tables and columns as people write them: `tbl_SalesOrders`, `KUNDEN_NR`, `custId`, `Ship-To Address`.
 *
 * This file only says how close two names are. Whether two columns really belong together is asked with the values (links.ts).
 */
import { nameWords as wordsOf } from '@nexgile/agent-spec/names'

export { wordsOf }

/** Words that say "this is a number or a key" and not of what. */
export const ID_WORDS: ReadonlySet<string> = new Set(['id', 'ids', 'no', 'nr', 'num', 'nbr', 'number', 'nummer', 'code', 'cd', 'key', 'ref', 'reference', 'fk', 'pk', 'sk', 'uuid', 'guid', 'uid', 'kennung', 'schluessel', 'schlussel', 'kz', 'oid', 'fid', 'ident', 'identifier'])
/** Words that a table has beside its real name. */
const TABLE_WORDS = new Set(['tbl', 'tb', 'tab', 'table', 'tabelle', 'vw', 'view', 'dim', 'fact', 'master', 'main', 'data', 'daten', 'info', 'stamm', 'header', 'head', 'hdr', 'kopf', 'list', 'liste', 't', 'v'])
/** What may stand behind the name of a thing without making another thing of it: customer_accounts are the customers, order_items are not the orders. */
const HOLDER_WORDS = new Set(['account', 'accounts', 'catalog', 'catalogue', 'register', 'registry', 'record', 'records', 'base', 'core', 'entity', 'entities', 'file', 'katalog', 'verzeichnis'])
/** Names of columns that say nothing about another table, although many tables have them. */
export const PLAIN_WORDS: ReadonlySet<string> = new Set(['name', 'title', 'titel', 'bezeichnung', 'description', 'beschreibung', 'text', 'type', 'typ', 'art', 'kind', 'status', 'state', 'value', 'wert', 'amount', 'betrag', 'date', 'datum', 'email', 'mail', 'phone', 'telefon', 'position', 'pos', 'line', 'sort', 'order', 'seq', 'level', 'version', 'year', 'jahr', 'month', 'monat', 'day', 'tag', 'comment', 'note', 'bemerkung', 'quantity', 'qty', 'menge', 'price', 'preis', 'created', 'updated', 'changed', 'active', 'deleted', 'language', 'sprache', 'client', 'mandant', 'mandt', 'tenant'])
/** The same row of the same table, one step up or back. */
const SELF_WORDS = new Set(['parent', 'superior', 'manager', 'supervisor', 'boss', 'predecessor', 'previous', 'prev', 'original', 'orig', 'replaces', 'replaced', 'supersedes', 'superseded', 'successor', 'root', 'vorgesetzter', 'vorgaenger', 'vorganger', 'nachfolger', 'uebergeordnet', 'ubergeordnet', 'eltern', 'ober', 'chef'])

/** What a person is to a thing. A column of this name holds a person, whatever the table of the people is called: `lead` of a team, `approver_id`. */
const ROLES_OF_PEOPLE = new Set(['lead', 'leader', 'manager', 'supervisor', 'boss', 'chef', 'leiter', 'vorgesetzter', 'deputy', 'stellvertreter', 'approver', 'reviewer', 'assignee', 'author', 'creator', 'inspector', 'pruefer', 'prufer', 'bearbeiter', 'sachbearbeiter', 'betreuer'])
/** One of the people who work here. In the singular it holds a person and counts none: `second_person`. */
const ONE_PERSON = new Set(['person', 'employee', 'worker', 'clerk', 'agent', 'user', 'salesperson'])

/** Behind a verb: who did it. `created_by`, `freigegeben von`. */
const BY_WORDS = new Set(['by', 'von', 'durch'])
/** Subjects that say nothing by themselves when a type stands beside them: `object_id` with `object_type`. */
export const GENERAL_WORDS = new Set(['object', 'entity', 'target', 'source', 'item', 'owner', 'subject', 'ref', 'reference', 'parent', 'record', 'resource', 'actor', 'related', 'linked', 'objekt', 'quelle', 'ziel', 'bezug', 'partner', 'party'])

/** Words of business that mean the same thing. A pair by itself is no proof: links.ts asks the values as well. */
const SAME_MEANING: readonly (readonly string[])[] = [
  ['customer', 'client', 'buyer', 'debitor', 'debtor', 'kunde', 'shopper'],
  ['supplier', 'vendor', 'seller', 'creditor', 'kreditor', 'lieferant'],
  ['product', 'item', 'article', 'artikel', 'material', 'sku', 'ware', 'produkt', 'good', 'part'],
  ['employee', 'staff', 'worker', 'mitarbeiter', 'personnel', 'clerk', 'agent', 'user', 'benutzer', 'person', 'salesperson'],
  ['order', 'auftrag', 'bestellung', 'purchase'],
  ['invoice', 'bill', 'rechnung', 'faktura', 'beleg'],
  ['warehouse', 'store', 'depot', 'lager', 'site', 'plant', 'werk', 'location', 'storage', 'standort'],
  ['department', 'abteilung', 'division', 'unit', 'bereich'],
  ['category', 'group', 'gruppe', 'class', 'klasse', 'kategorie', 'family'],
  ['company', 'firma', 'organisation', 'organization', 'gesellschaft', 'unternehmen'],
  ['country', 'land', 'nation'],
  ['currency', 'waehrung', 'wahrung'],
  ['shipment', 'delivery', 'lieferung', 'versand', 'shipping'],
  ['contract', 'vertrag', 'agreement'],
  ['payment', 'zahlung'],
  ['address', 'adresse', 'anschrift'],
  ['account', 'konto'],
  ['position', 'line', 'zeile'],
]

/** One spelling for `Kunden`, `kunde`, `customers` and `AUFTRAEGE`, only to compare: "ae" and "a" are the same here. */
function stem(word: string): string {
  const folded = word.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u')
  if (folded.length <= 3) return folded
  if (folded.endsWith('ies') && folded.length > 4) return `${folded.slice(0, -3)}y`
  if (/(?:ch|sh|x|z|ss)es$/.test(folded)) return folded.slice(0, -2)
  if (folded.endsWith('s') && !/(?:ss|us|is)$/.test(folded)) return folded.slice(0, -1)
  return folded
}

/** Plural and singular of one word, in English and in German. */
export function sameWord(left: string, right: string): boolean {
  const [a, b] = [stem(left), stem(right)]
  if (a === b) return true
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  if (short.length < 4 || !long.startsWith(short)) return false
  const ending = long.slice(short.length)
  // "Länder" is the plural of "Land", but an orderer is no order and a trainer no train
  return ending === 'er' ? PLURAL_IN_ER.test(short) : /^(?:e|n|en)$/.test(ending)
}
const PLURAL_IN_ER = /(?:amt|band|bild|blatt|buch|dorf|fach|feld|glied|gut|haus|kind|land|mann|rad|schild|wort)$/

const groupsOfWords = new Map<string, readonly number[]>()
/** The groups of words with one meaning in which this word is. */
export function meaningsOf(word: string): readonly number[] {
  if (BY_WORDS.has(word)) return meaningsOf('employee')
  let groups = groupsOfWords.get(word)
  if (!groups) {
    groups = SAME_MEANING.flatMap((group, index) => (group.some((other) => sameWord(other, word)) ? [index] : []))
    // Names come from customers' databases, so the memory for them has an end
    if (groupsOfWords.size < 50_000) groupsOfWords.set(word, groups)
  }
  return groups
}
/** The groups of the tables that a column with this last word can mean. A `lead` is one of the people who work here. */
export const meaningsOfColumn = (word: string): readonly number[] => meaningsOf(ROLES_OF_PEOPLE.has(word) ? 'employee' : word)
const sameMeaning = (left: string, right: string): boolean => meaningsOf(left).some((group) => meaningsOf(right).includes(group))

/** `cust` for customer, `whs` for warehouse, `dept` for department: the same first letter, and its letters in the same order. */
export function isShortFor(short: string, long: string): boolean {
  if (short.length < 3 || long.length < short.length + 2 || short[0] !== long[0] || !/^\p{L}+$/u.test(short)) return false
  if (long.startsWith(short)) return true
  let at = 0
  for (const letter of long) if (letter === short[at]) at++
  if (at < short.length) return false
  // "sale" is not short for "surveillance": what is not the beginning of a word leaves out its vowels, or most of them
  const vowels = (word: string) => word.replace(/[^aeiou]/g, '').length
  return vowels(short) <= 1
}

/** `po` for purchase order, `sol` for sales order line. */
const isInitials = (short: string, words: readonly string[]): boolean => words.length >= 2 && !/^(?:at|in|on|to|of|is|as|am|an|im|zu|up)$/.test(short) && short.length === words.length && [...short].every((letter, index) => words[index]![0] === letter)

/** How the words of a column name another table, from the strongest to the weakest. */
export const NAME_STRENGTHS = ['same', 'role', 'part', 'short', 'meaning', 'person', 'self', 'none'] as const
export type NameStrength = (typeof NAME_STRENGTHS)[number]
export interface NameMatch {
  strength: NameStrength
  /** What stands before the name of the table: `billing` in `billing_customer_id`. */
  role?: string
}

type Compare = (left: string, right: string) => boolean
const endsWith = (long: readonly string[], end: readonly string[], same: Compare): boolean => end.length > 0 && long.length >= end.length && end.every((word, index) => same(long[long.length - end.length + index]!, word))
const startsWith = (long: readonly string[], start: readonly string[], same: Compare): boolean => start.length > 0 && long.length >= start.length && start.every((word, index) => same(long[index]!, word))

/** The names of one database, with what repeats in it: a prefix of all tables, a prefix of all columns of a table. */
export class Names {
  readonly #tablePrefixes = new Map<string, string>()
  readonly #vocabulary: string[]
  /** A column such as `customer_id` stands in hundreds of tables, and every step asks for its words again. */
  readonly #ofColumns = new Map<string, readonly string[]>()

  constructor(tables: readonly { schema: string; name: string }[]) {
    const bySchema = new Map<string, string[][]>()
    for (const table of tables) {
      const before = bySchema.get(table.schema)
      if (before) before.push(wordsOf(table.name))
      else bySchema.set(table.schema, [wordsOf(table.name)])
    }
    for (const [schema, names] of bySchema) {
      const first = names.filter((words) => words.length > 1).map((words) => words[0]!)
      const counts = new Map<string, number>()
      for (const word of first) counts.set(word, (counts.get(word) ?? 0) + 1)
      for (const [word, count] of counts) if (names.length >= 4 && count >= names.length * 0.6) this.#tablePrefixes.set(schema, word)
    }
    this.#vocabulary = [...new Set(tables.flatMap((table) => this.tableWords(table)))].filter((word) => word.length >= 3)
  }

  /** The words that name the thing: `tbl_stk_SalesOrders` in a schema full of `stk_` gives sales, orders. */
  tableWords(table: { schema: string; name: string }): string[] {
    let words = wordsOf(table.name)
    const prefix = this.#tablePrefixes.get(table.schema)
    if (words.length > 1 && words[0] === prefix) words = words.slice(1)
    const kept = words.filter((word) => !TABLE_WORDS.has(word) && !/^\d+$/.test(word))
    return kept.length > 0 ? kept : words
  }

  /** The words of a column, with a glued ending taken apart when the beginning is a word of this database: `KUNDENNR` in a database with KUNDEN. */
  columnWords(column: string): readonly string[] {
    const before = this.#ofColumns.get(column)
    if (before) return before
    const words = wordsOf(column).flatMap((word) => {
      const glued = /^(\p{L}{3,}?)(id|no|nr|num|nummer|code|key|ref)$/u.exec(word)
      if (glued && this.#vocabulary.some((known) => sameWord(known, glued[1]!) || isShortFor(glued[1]!, known))) return [glued[1]!, glued[2]!]
      return [word]
    })
    this.#ofColumns.set(column, words)
    return words
  }

  /** What a column is about, without the words for "number" and "key": `fk_billing_customer_id` gives billing, customer. */
  subject(column: string, columnPrefix: string | null = null): string[] {
    let words = this.columnWords(column)
    if (columnPrefix !== null && words.length > 1 && words[0] === columnPrefix) words = words.slice(1)
    const kept = words.filter((word) => !ID_WORDS.has(word) && !/^\d+$/.test(word))
    return kept
  }

  /** True when the name of a column says what it is a number of: `KUNNR` and `order_no`, but not `id`, `code`, `name` or `position`. */
  isTelling(column: string): boolean {
    const subject = this.subject(column)
    if (subject.length === 0) return false
    return subject.length < this.columnWords(column).length || !subject.every((word) => PLAIN_WORDS.has(word))
  }

  /** True when a word of the name says that it holds a number or a key: `customer_id`, and not `customer` or `status`. */
  saysNumber(column: string): boolean {
    return this.columnWords(column).some((word) => ID_WORDS.has(word))
  }

  /** `created_by`: somebody did it. */
  saysWho(subject: readonly string[]): boolean {
    return subject.length > 1 && BY_WORDS.has(subject.at(-1)!)
  }

  /** `lead`, `approver`: what a person is to a thing. In a table of the people themselves it is another one of them. */
  saysRoleOfPeople(subject: readonly string[]): boolean {
    return ROLES_OF_PEOPLE.has(subject.at(-1) ?? '')
  }

  /** True for a table of the people who work here: `staff`, `service_agents`. */
  holdsPeople(table: readonly string[]): boolean {
    return table.length <= 2 && sameMeaning(table.at(-1) ?? '', 'employee')
  }

  /** `second_person`: the last word is one person, and no word says that it counts or measures. */
  saysOnePerson(subject: readonly string[]): boolean {
    return ONE_PERSON.has(subject.at(-1) ?? '')
  }

  /** How the subject of a column names a table. */
  match(subject: readonly string[], table: readonly string[], ownTable: boolean): NameMatch {
    if (subject.length === 0 || table.length === 0) return { strength: 'none' }
    const role = subject.slice(0, -table.length).join(' ')
    const withRole = (strength: NameStrength): NameMatch => (role === '' ? { strength } : { strength, role })
    if (ownTable) {
      if (subject.some((word) => SELF_WORDS.has(word)) || (this.saysRoleOfPeople(subject) && this.holdsPeople(table))) return { strength: 'self', role: subject.join(' ') }
      if (endsWith(subject, table, sameWord) && subject.length > table.length) return { strength: 'self', role }
      if (/^reports? to$/.test(subject.slice(0, 2).join(' '))) return { strength: 'self', role: subject.join(' ') }
      return { strength: 'none' }
    }
    if (endsWith(subject, table, sameWord)) return subject.length === table.length ? { strength: 'same' } : withRole('role')
    // order_id for sales_orders, customer_id for customer_accounts
    if (endsWith(table, subject, sameWord) || (startsWith(table, subject, sameWord) && table.slice(subject.length).every((word) => HOLDER_WORDS.has(word)))) return { strength: 'part' }
    const last = subject.at(-1)!
    // created_by, approved_by: a person did it, and the last word of the table says that it holds people who work here
    if (BY_WORDS.has(last) && subject.length > 1) return this.holdsPeople(table) ? { strength: 'meaning', role: subject.join(' ') } : { strength: 'none' }
    const short: Compare = (left, right) => sameWord(left, right) || isShortFor(left, right)
    if (endsWith(subject, table, short)) return withRole('short')
    if (isInitials(last, table)) return { strength: 'short', ...(subject.length > 1 ? { role: subject.slice(0, -1).join(' ') } : {}) }
    if (endsWith(table, subject, short)) return { strength: 'short' }
    // The last word of the table says what it is: `order line` is a line, so `line` and `position` can name it, and `order` cannot
    if (this.saysRoleOfPeople(subject) && this.holdsPeople(table)) return { strength: 'person', role: subject.join(' ') }
    if (sameMeaning(last, table.at(-1)!) && (table.length === 1 || subject.length > 1)) return { strength: 'meaning', ...(subject.length > 1 ? { role: subject.slice(0, -1).join(' ') } : {}) }
    return { strength: 'none' }
  }
}

/** The first word that nearly all columns of a table begin with: `cus` in cus_id, cus_name, cus_city. */
export function columnPrefix(columns: readonly string[]): string | null {
  if (columns.length < 3) return null
  const first = columns.map((column) => wordsOf(column)).filter((words) => words.length > 1).map((words) => words[0]!)
  const counts = new Map<string, number>()
  for (const word of first) counts.set(word, (counts.get(word) ?? 0) + 1)
  for (const [word, count] of counts) if (count >= columns.length * 0.8) return word
  return null
}

/** A name without its large letters and the marks between its words. */
export const plainName = (name: string): string => wordsOf(name).join('')
/** The same name when small and large letters and the marks between words do not count. */
export const sameName = (left: string, right: string): boolean => plainName(left) === plainName(right)

/** `stk_SalesOrderLines` as a person writes it, in the singular where English allows it: "Sales order line". */
export function titleFrom(words: readonly string[], raw: string): string {
  // A name such as KNA1 or T001W says nothing in small letters
  if (words.length === 0 || (words.length === 1 && raw === raw.toUpperCase() && (/\d/.test(raw) || words[0]!.length <= 4))) return raw
  const last = words.at(-1)!
  const text = [...words.slice(0, -1), singular(last)].join(' ')
  return text[0]!.toUpperCase() + text.slice(1)
}

/** One of them: `lines` becomes `line`. */
export function singular(word: string): string {
  if (word.length <= 3) return word
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (/(?:ch|sh|x|ss)es$/.test(word)) return word.slice(0, -2)
  return word.endsWith('s') && !/(?:ss|us|is|as|news|series)$/.test(word) ? word.slice(0, -1) : word
}
