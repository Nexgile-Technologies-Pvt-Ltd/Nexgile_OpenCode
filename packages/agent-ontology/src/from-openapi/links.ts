/**
 * How the things of a service belong together, read from the names of their fields: `customerId` of an invoice is the number of a customer.
 *
 * A file holds no rows, so nothing can confirm such a name, as the values do for the tables of a database (from-sql/links.ts). So only names
 * that say it clearly count: the field names the thing and its key, or it is called like the parameter with which a read finds one. When
 * two things fit equally well, it is a question. A name that could mean something else gives nothing, because a wrong guess costs a person
 * more than one that is missing.
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { ApiRecord } from './records.ts'
import { singular, wordsOf } from './words.ts'

/**
 * What says it. `parameter`: a read finds one by a parameter of this name. `name`: it names the thing and its key. `told`: it names the
 * thing, and its description says that the key stands there. `self`: another one of the same things.
 */
export type NameReason = 'parameter' | 'name' | 'told' | 'self'

export interface ThingLink {
  from: ApiRecord
  field: string
  to: ApiRecord
  /** The key of `to`, or its `id` beside another key: `issueId` names the `id` of an issue that a read finds by its number. */
  key: string
  /** What stands before the name of the thing: "billing" in `billingCustomerId`. */
  role: string | null
  reason: NameReason
  /** `none`: the field is the key of its own thing too, so each has at most one of the other. */
  many: 'from' | 'none'
}

/** A field that names several things equally well. */
export interface UnclearField { from: ApiRecord; field: string; could: ApiRecord[] }

/** The words for "this is the number of something". Those in one group stand for each other: `customer_uid` is the `id` of a customer. */
const NUMBER_WORDS: Readonly<Record<string, string>> = {
  id: 'id', uid: 'id', uuid: 'id', guid: 'id', identifier: 'id', ref: 'id', reference: 'id',
  number: 'number', no: 'number', nr: 'number', num: 'number',
  key: 'key', code: 'code', slug: 'slug',
}
/** Another one of the same things. */
const SELF_WORDS: ReadonlySet<string> = new Set(['parent', 'previous', 'predecessor', 'successor', 'root', 'original', 'superseded', 'replaced', 'replacing', 'related', 'linked', 'duplicated'])
/**
 * What may stand before the name of a thing and only says what it is there for: `billingCustomerId`, `to_location_id`. With any other word it
 * can be another thing (a gift card is no card, a purchase order no order) or the number that somebody else gave (`externalOrderId`).
 */
const ROLE_WORDS: ReadonlySet<string> = new Set([
  ...SELF_WORDS, 'from', 'to', 'source', 'destination', 'target', 'origin', 'main', 'primary', 'secondary', 'default', 'home', 'current', 'last', 'latest', 'first', 'next', 'new', 'old',
  'owner', 'author', 'creator', 'sender', 'receiver', 'recipient', 'payer', 'payee', 'buyer', 'seller', 'reviewer', 'approver', 'assignee', 'reporter', 'manager', 'lead',
])
const isRole = (word: string): boolean => ROLE_WORDS.has(word) || /(?:ing|[^e]ed)$/.test(word)

const numberKind = (word: string | undefined): string | undefined => (word !== undefined && Object.hasOwn(NUMBER_WORDS, word) ? NUMBER_WORDS[word] : undefined)
const same = (left: string, right: string): boolean => left === right || singular(left) === singular(right)
const endsWith = (long: readonly string[], end: readonly string[]): boolean => end.length > 0 && long.length >= end.length && end.every((word, index) => same(long[long.length - end.length + index]!, word))

/** A value that can be a key, and is no list of choices: whoever can list all customers has no numbers for them. */
const holdsKey = (schema: DataSchema): boolean => schema.type === 'integer' || (schema.type === 'string' && schema.enum === undefined)
const formatOf = (schema: DataSchema) => (schema.type === 'string' ? schema.format : undefined)
const fits = (field: DataSchema, key: DataSchema): boolean =>
  holdsKey(field) && holdsKey(key) && field.type === key.type && (formatOf(field) === undefined || formatOf(field) === formatOf(key))

interface Thing {
  record: ApiRecord
  key: string
  words: string[]
  /** The words of the key without the name of the thing: `id`, `number`. */
  keyWords: string[]
  /** The words of the parameter with which a read finds one: `customer`, `id`. */
  parameter: string[] | null
  /** `v2` in `/v2/orders/{id}`: two versions of a service can stand in one file. */
  version: string | null
}

/** What a field can name in a record: its key, and its `id` when the key is another one. */
function thingsOf(record: ApiRecord): Thing[] {
  const words = wordsOf(record.title)
  const version = versionOf(record)
  const [key, ...more] = record.key?.fields ?? []
  const things: Thing[] = []
  if (key !== undefined && more.length === 0) {
    const all = wordsOf(key)
    const keyWords = all.length > words.length && endsWith(all.slice(0, words.length), words) ? all.slice(words.length) : all
    const parameter = wordsOf(/\{([^{}]*)\}[^/{}]*$/.exec(record.from.path)?.[1] ?? '')
    // `{id}` finds one of everything and names nothing. And in `/stock/{product_id}` the key of the stock names a product, and no stock
    const namesIt = numberKind(parameter.at(-1)) !== undefined && parameter.some((word) => numberKind(word) === undefined) && keyWords.every((word) => numberKind(word) !== undefined)
    things.push({ record, key, words, keyWords, parameter: namesIt ? parameter : null, version })
  }
  if (key !== 'id' && Object.hasOwn(record.schema.properties, 'id')) things.push({ record, key: 'id', words, keyWords: ['id'], parameter: null, version })
  return things
}
const versionOf = ({ from }: ApiRecord): string | null => /(?:^|\/)(v\d+[a-z0-9]*)(?=\/)/i.exec(from.path)?.[1]?.toLowerCase() ?? null

interface Match { thing: Thing; reason: NameReason; /** The words before the name of the thing. */ role: string[] }

/** "The ID of the customer." and "the number of the customer", but not "The number of customers." or "Use `customerId` instead." */
const saysKind = (description: string | undefined, kind: string | undefined): boolean =>
  kind !== undefined && (description ?? '').toLowerCase().replace(/\b(?:number|no) of (?!(?:the|this|an?|its)\b)/g, '').split(/[^\p{L}\p{N}]+/u).some((word) => numberKind(word) === kind)

/** True for `id`, `uuid` and `reference` when the key of the thing is its `id`, and for `sku` when it is that. */
const isItsKey = (words: readonly string[], { keyWords }: Thing): boolean => words.length === keyWords.length && words.every((word, index) => word === keyWords[index] || (numberKind(word) !== undefined && numberKind(word) === numberKind(keyWords[index])))

/** How the name of a field names a thing, or null. */
function matchOf(words: readonly string[], description: string | undefined, thing: Thing): Match | null {
  /** The name of the thing stands before the last `count` words, and before it only what it is there for. */
  const named = (reason: NameReason, name: readonly string[], count: number): Match | null => {
    const before = words.slice(0, words.length - count)
    const role = before.slice(0, before.length - name.length)
    return endsWith(before, name) && role.every(isRole) ? { thing, reason, role } : null
  }
  const byParameter = thing.parameter && named('parameter', thing.parameter, 0)
  if (byParameter) return byParameter
  const count = thing.keyWords.length
  if (isItsKey(words.slice(-count), thing)) return named('name', thing.words, count)
  // `customer`, with "The id of the customer." beside it. `customers` is a list or a count of them
  const last = words.at(-1)!
  return singular(last) === last && saysKind(description, numberKind(thing.keyWords.at(-1))) ? named('told', thing.words, 0) : null
}

/** The links between these things, and the fields that name several of them. In the order of the things and of their fields. */
export function linksBetween(records: readonly ApiRecord[]): { links: ThingLink[]; unclear: UnclearField[] } {
  const things = records.flatMap(thingsOf)
  const links: ThingLink[] = []
  const unclear: UnclearField[] = []
  for (const from of records) {
    const own = from.key?.fields ?? []
    const isOwnKey = (field: string) => own.length === 1 && own[0] === field
    const itself = things.find(({ record }) => record === from)
    const title = wordsOf(from.title)
    for (const [field, schema] of Object.entries(from.schema.properties)) {
      if (!holdsKey(schema)) continue
      const words = wordsOf(field)
      const fitting = things.filter(({ record, key }) => fits(schema, record.schema.properties[key]!))
      // The `key_id` of a "GPG key" is a number of its own, and no "Key" is meant
      const others = fitting.filter(({ record, words: theirs }) => record === from || !endsWith(title, theirs))
      const matches = others.flatMap((thing) => matchOf(words, schema.description, thing) ?? [])
      const best = strongest(matches, versionOf(from))
      if (best.length === 0) {
        if (itself && fitting.includes(itself) && SELF_WORDS.has(words[0] ?? '') && isItsKey(words.slice(1), itself)) links.push({ from, field, to: from, key: itself.key, role: words[0]!, reason: 'self', many: 'from' })
        continue
      }
      // The key of a thing, or a second number of it, is no link to itself. `parentOrderId` of an order is one.
      if (best.some(({ thing, role }) => thing.record === from && !SELF_WORDS.has(role[0] ?? ''))) continue
      if (best.length > 1) { unclear.push({ from, field, could: best.map(({ thing }) => thing.record) }); continue }
      const { thing, reason, role } = best[0]!
      links.push({ from, field, to: thing.record, key: thing.key, role: role.length > 0 ? role.join(' ') : null, reason, many: isOwnKey(field) ? 'none' : 'from' })
    }
  }
  return { links, unclear }
}

/**
 * The matches that say the most. Without a role comes first: a `billingCustomerId` is the key of a "Billing customer" before it is that of a
 * "Customer". Then the own one of two versions, and then the thing for which the parameter and the name speak. A parameter alone is as good
 * as a name alone: `/refunds/{refundId}` can give a "payment refund" while a "refund" stands elsewhere.
 */
function strongest(matches: readonly Match[], version: string | null): Match[] {
  const isBoth = ({ thing, reason }: Match) => reason === 'parameter' && endsWith(thing.parameter!.slice(0, -1), thing.words)
  const rank = (match: Match): number[] => [match.role.length, match.thing.version === version ? 0 : 1, isBoth(match) ? 0 : 1]
  const compare = (a: readonly number[], b: readonly number[]) => a.map((one, index) => one - b[index]!).find((difference) => difference !== 0) ?? 0
  const ranked = matches.map((match) => ({ match, rank: rank(match) })).sort((a, b) => compare(a.rank, b.rank))
  return ranked.filter((one) => compare(one.rank, ranked[0]!.rank) === 0).map(({ match }) => match)
}
