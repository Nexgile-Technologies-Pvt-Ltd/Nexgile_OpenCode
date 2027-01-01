/**
 * In which order a person reviews the map, and what nobody approves together with something else.
 *
 * What can do harm comes first: actions, rules and numbers about money, and who sees which data. Then what a machine guessed, then links, and names last. Within the same
 * risk, what a model wrote comes before what a key of the database proves.
 */
import type { AnyKind, EntryKind } from '../kinds.ts'
import type { EntryContent, MapEntry } from './entry.ts'
import { RISKS, type Risk } from './open.ts'

/** Why an entry is decided alone and never with a click for many: it changes something, it is a rule or a number about money, it says who sees which data, or a machine guessed. */
export const ALONE = ['action', 'money', 'access', 'guess'] as const
export type Alone = (typeof ALONE)[number]

/** Fields of the format that say "this is money". */
const MONEY_FIELDS = new Set(['currency', 'currency_field', 'sum_of', 'max_amount'])
/** `money(` and `decimal(` of the expression language. An amount without a currency is an amount too. */
const MONEY_WORDS = /\b(?:money|decimal)\s*\(/

/** Whether something in the content is an amount: a field with a currency, an exact number, or an expression that counts with one. */
export function hasMoney(value: unknown): boolean {
  if (typeof value === 'string') return MONEY_WORDS.test(value)
  if (Array.isArray(value)) return value.some(hasMoney)
  if (typeof value !== 'object' || value === null) return false
  return Object.entries(value).some(([name, item]) => MONEY_FIELDS.has(name) || (name === 'format' && item === 'decimal') || hasMoney(item))
}

const withoutSource = ({ source: _source, ...content }: EntryContent): unknown => content

type Reviewed = Pick<MapEntry, 'content' | 'open' | 'ofMoney'> & { kind: AnyKind }

/** The reason why this entry has to be decided alone, or null. */
export function aloneBecause({ kind, content, open, ofMoney }: Reviewed): Alone | null {
  if (kind === 'action') return 'action'
  if (kind === 'variant' && ofMoney) return 'money'
  if ((kind === 'rule' || kind === 'variant') && hasMoney(withoutSource(content))) return 'money'
  if (kind === 'number' && typeof content.unit === 'string' && /^[A-Z]{3}$/.test(content.unit)) return 'money'
  if (kind === 'object' && isAsked(content)) return 'access'
  return open?.some((point) => point.kind === 'guess') ? 'guess' : null
}

/** Agents may answer questions out of the table of this object. Then it says which rows each role sees, and which columns nobody does. */
const isAsked = (content: EntryContent): boolean => typeof content.questions === 'object' && content.questions !== null
/** Something about a person that agents may use. */
const showsPersonal = ({ fields }: EntryContent): boolean =>
  typeof fields === 'object' && fields !== null && Object.values(fields as Record<string, { personal?: unknown; agents_may?: unknown } | null>).some((field) => field?.personal === true && Array.isArray(field.agents_may) && field.agents_may.length > 0)

const foundBy = (content: EntryContent): string | undefined => (Array.isArray(content.source) ? content.source[0] : content.source)?.found_by?.method

/** How much harm a mistake in this entry can do, as far as one can see it. */
export function riskOf(entry: Reviewed): Risk {
  const { kind, content, open } = entry
  if (kind === 'action' || aloneBecause(entry) === 'money' || (kind === 'object' && isAsked(content) && showsPersonal(content))) return 'high'
  const least: Risk = kind === 'rule' || kind === 'variant' || kind === 'number' || kind === 'thing' || kind === 'match' || kind === 'example' || (kind === 'object' && isAsked(content)) || foundBy(content) === 'model' ? 'middle' : 'low'
  return (open ?? []).reduce<Risk>((most, { risk }) => (RISKS.indexOf(risk) < RISKS.indexOf(most) ? risk : most), least)
}

const KINDS: readonly EntryKind[] = ['action', 'rule', 'number', 'example', 'link', 'read', 'object']
/** A kind that comes where another one does. With a place of its own, every entry after it would change its place, and the places are kept in a database. */
const LIKE: Partial<Record<AnyKind, EntryKind>> = { variant: 'rule', thing: 'number', word: 'object', match: 'number' }
/** From the way that proves the least to the one that proves the most. Nothing: a person wrote it. */
const METHODS = ['model', 'match', 'description', 'person', undefined, 'key']

/** The place in the review: a smaller number comes first. Entries with the same number are sorted by their title. */
export function reviewRank(entry: Reviewed): number {
  const place = (list: readonly unknown[], item: unknown) => { const index = list.indexOf(item); return index < 0 ? list.length : index }
  return place(RISKS, riskOf(entry)) * 100 + place(KINDS, LIKE[entry.kind] ?? entry.kind) * 10 + place(METHODS, foundBy(entry.content))
}
