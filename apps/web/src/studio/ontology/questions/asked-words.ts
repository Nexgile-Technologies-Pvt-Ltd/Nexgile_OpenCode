/** What a table that agents may ask, its columns and a number say, in the words of the page as it was drawn (DAT-4). Any field of a draft can hold anything. */
import type { TFunction } from 'i18next'
import type { Json } from '@nexgile/agent-spec/expr'
import { lacksClock, rowsOfNote, type EntryContent } from '@nexgile/agent-ontology/entry'
import { sameWord } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioAsked, StudioAskedNumber, StudioMapPoint } from '@nexgile/platform-client'
import { activeLanguage, formatDay, formatNumber, numberFormat, zoneName } from '../../../format'
import * as v from '../../changes/values'
import { speakerOf } from '../../changes/phrase'
import type { MapEntry } from '../map-entry'

type Fields = { readonly [name: string]: Json | undefined }
const fieldsOf = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {})
const itemsOf = (value: unknown): readonly Json[] => (Array.isArray(value) ? (value as Json[]) : [])
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)
type Entry = Pick<MapEntry, 'kind' | 'id' | 'content'>

/** Whether agents may ask this object. Numbers are only there to be asked. */
export const isAsked = ({ kind, content }: Pick<Entry, 'kind' | 'content'>): boolean => kind === 'number' || (kind === 'object' && typeof content.questions === 'object' && content.questions !== null)

// --- Columns --------------------------------------------------------------------------------------------------------------------------------

export const COLUMN_RIGHTS = ['show', 'group', 'add_up', 'join'] as const
export type ColumnRight = (typeof COLUMN_RIGHTS)[number]
/** Whether the tax is in an amount, as the format writes it. */
export const TAXES = ['included', 'excluded', 'alone'] as const

export interface ColumnRow {
  /** Its name in the file. */
  name: string
  /** Its name in the database. */
  column: string
  title: string
  /** Null: nobody has said it yet, and that is as good as never. */
  may: ColumnRight[] | 'never' | null
  isPersonal: boolean
  /** The other tables that are joined by it. */
  links: { id: string; title: string }[]
  /** Everything else that is said about it, one sentence each. */
  says: string[]
  /** What is open about this column and no other. */
  open: StudioMapPoint[]
}

export function columnsOf(t: TFunction, { id, content, open }: Entry & Pick<MapEntry, 'open'>, asked: Pick<StudioAsked, 'tables' | 'links'> | null): ColumnRow[] {
  const say = speakerOf(t, 'action')
  const titles = new Map(asked?.tables.map((table) => [table.id, table.title]))
  const others = (name: string) => [...new Set((asked?.links ?? []).flatMap(({ from, to }) => [
    ...(from.object === id && from.fields.includes(name) ? [to.object] : []),
    ...(to.object === id && from.object !== id && to.fields.includes(name) ? [from.object] : []),
  ]))].map((one) => ({ id: one, title: written(titles.get(one) ?? one) }))
  return Object.entries(fieldsOf(content.fields)).map(([name, value]) => {
    const { title, description, column, agents_may: may, personal, also, enum: choices, currency, unit, unit_field: holder, kept_in: kept, rate, examples, value_words: words } = fieldsOf(value)
    const ofUnits = textOf(holder)
    return {
      name, column: written(textOf(column) ?? name), title: written(textOf(title) ?? name),
      may: may === 'never' ? 'never' : Array.isArray(may) ? COLUMN_RIGHTS.filter((right) => (may as Json[]).includes(right)) : null,
      isPersonal: personal === true, links: others(name),
      says: [
        sentence(textOf(description)),
        (textOf(currency) ?? textOf(unit)) && t('studio.map.questions.column.unit', { unit: textOf(currency) ?? textOf(unit) }),
        textOf(kept) && t('studio.words.data.kept', { value: v.word('keptIn')(kept, say) }),
        rate !== undefined && t('studio.words.data.rate', { value: v.rateOfRow(rateInTitles(fieldsOf(rate), fieldsOf(content.fields)), say) }),
        ofUnits && t('studio.map.questions.column.unitIn', { column: textOf(fieldsOf(fieldsOf(content.fields)[ofUnits]).title) ?? ofUnits }),
        Array.isArray(choices) && t('studio.map.questions.column.values', { values: v.names(choices, say) }),
        itemsOf(examples).length > 0 && t('studio.words.data.examples', { values: v.names(examples, say) }),
        ...itemsOf(words).map((one) => sentence(v.wordOfValues(one, say))),
        itemsOf(also).length > 0 && t('studio.words.data.also', { words: v.names(also, say) }),
      ].filter((one): one is string => typeof one === 'string' && one !== '').map((one) => written(one)),
      open: open.filter((point) => point.field === `fields.${name}` || point.field?.startsWith(`fields.${name}.`)),
    }
  })
}
/** The currencies of a rate, and a field that holds one by its title. */
const rateInTitles = ({ from, to }: Fields, fields: Fields): { from: Json; to: Json } => {
  const side = (one: Json | undefined): Json => textOf(fieldsOf(fields[textOf(one) ?? '']).title) ?? one ?? null
  return { from: side(from), to: side(to) }
}
const sentence = (text: string | null): string | null => (text === null ? null : /[.!?。…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`)

// --- The table ------------------------------------------------------------------------------------------------------------------------------

/** What stands under the name of a table: where it lies, and how many rows the last check found. */
export function placeOfTable({ content, checks }: Pick<MapEntry, 'content' | 'checks'>): { table: string | null; connection: string | null; rows: { rows: number; isGuess: boolean } | null } {
  return { table: textOf(content.table), connection: textOf(fieldsOf(content.questions).connection), rows: rowsOfNote(checks?.results.find(({ name }) => name === 'table')?.note) }
}

/** By which clock a day begins, for a table that has a column with a time. Null: it makes no difference. */
export function clockWords(t: TFunction, content: Entry['content']): string | null {
  if (lacksClock(content as unknown as EntryContent)) return t('studio.map.questions.table.clockUnsaid')
  const zone = textOf(fieldsOf(content.questions).time_zone)
  return zone === null ? null : t('studio.map.questions.table.clock', { zone: written(zoneName(zone)) })
}

export interface RoleRow { who: string; rows: string; sees: 'all' | 'some' | 'unclear' }
/** Which rows each role sees. Whoever has none of these roles sees none. */
export function rolesOf(t: TFunction, content: Entry['content'], titles: ReadonlyMap<string, string>): RoleRow[] {
  const say = { ...speakerOf(t, 'action'), titles: { columns: titles } }
  return itemsOf(fieldsOf(content.questions).rows).map((one) => {
    const { who, where, all } = fieldsOf(one)
    const role = textOf(who)?.replace(/^role:/, '')
    return {
      who: written(role ?? v.any(who, say)),
      rows: written(all === true ? t('studio.map.questions.rows.all') : textOf(where) !== null ? v.rowsCondition(where, say) : t('studio.map.questions.rows.unclear')),
      sees: all === true ? 'all' : textOf(where) !== null ? 'some' : 'unclear',
    }
  })
}

// --- Numbers --------------------------------------------------------------------------------------------------------------------------------

/** `sum(net_amount)` as `sum(Net amount)`: exact, and with the names that people gave the columns. */
export function formulaWords(formula: unknown, titles: ReadonlyMap<string, string>): string {
  if (typeof formula !== 'string') return written(JSON.stringify(formula ?? null))
  return written(formula.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b[a-z_][a-z0-9_]*\b(?!\s*\()/gi, (part) => titles.get(part) ?? part))
}

export interface NumberWords {
  formula: string
  /** Which rows count, always. Null: every one. */
  where: string | null
  also: string | null
  owner: string | null
  day: string | null
  unit: string | null
  /** The answer that is known to be right. */
  known: string | null
}
export function numberWords(t: TFunction, { says, also, owner }: Pick<StudioAskedNumber, 'says' | 'also' | 'owner'>, titles: ReadonlyMap<string, string>): NumberWords {
  const say = { ...speakerOf(t, 'action'), titles: { columns: titles } }
  const unit = textOf(says.unit)
  const day = textOf(says.day)
  return {
    formula: formulaWords(says.formula, titles),
    where: textOf(says.where) && written(v.rowsCondition(says.where as Json, say)),
    also: also.length > 0 ? written(v.names([...also], say)) : null,
    owner: owner && written(owner.replace(/^(role|person):/, '')),
    day: day && written(titles.get(day) ?? day),
    unit: unit && written(unit),
    known: knownWords(t, says.known, unit, (where) => v.rowsCondition(where as Json, say)),
  }
}

/** A decimal as people write it, with every digit that somebody wrote: `4,812,330.10`. */
export function amountWords(value: string): string {
  if (!/^-?\d+(\.\d+)?$/.test(value)) return value
  const digits = Math.min(value.split('.')[1]?.length ?? 0, 20)
  return numberFormat(activeLanguage(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value as unknown as number)
}

function knownWords(t: TFunction, value: unknown, unit: string | null, condition: (where: string) => string): string | null {
  const { from, to, where, is } = fieldsOf(value)
  if (is === undefined || is === null) return null
  const amount = amountWords(String(is))
  const words = { value: unit === null ? amount : /^[A-Z]{3}$/.test(unit) ? `${unit} ${amount}` : `${amount} ${unit}` }
  const [first, last] = [textOf(from), textOf(to)]
  const year = first !== null && last !== null && first.slice(5) === '01-01' && last === `${first.slice(0, 4)}-12-31` ? first.slice(0, 4) : null
  const answer = year !== null ? t('studio.map.questions.number.knownYear', { ...words, year })
    : first !== null && last !== null ? t('studio.map.questions.number.knownDays', { ...words, from: formatDay(first), to: formatDay(last) })
    : t('studio.map.questions.number.knownAlways', words)
  const only = textOf(where)
  return written(only === null ? answer : t('studio.map.questions.number.knownWhere', { answer, condition: condition(only) }))
}

const MILLION = 1_000_000
/** `1.2 million rows`. Under a million it is the number itself, or what the database believes. */
export function rowsWords(t: TFunction, { rows, isGuess }: { rows: number; isGuess: boolean }): string {
  const number = rows < MILLION ? formatNumber(rows) : numberFormat(activeLanguage(), { notation: 'compact', compactDisplay: 'long', maximumFractionDigits: 1 }).format(rows)
  // nobody says "about 0 rows"
  return t(isGuess && rows > 0 && rows < MILLION ? 'studio.map.questions.table.rowsAbout' : 'studio.map.questions.table.rows', { count: rows, number })
}

// --- Finds of a draft -----------------------------------------------------------------------------------------------------------------------

/** One line that tells a find of a draft from another one with the same title: two schemas can have a table "orders" each. */
export function aboutFind(t: TFunction, kind: string, content: Fields | Readonly<Record<string, unknown>>, finds: readonly { kind: string; content: Readonly<Record<string, unknown>> }[], titles: ReadonlyMap<string, string>): string | null {
  if (kind === 'number') return formulaWords(content.formula, titles)
  if (kind === 'object') {
    const count = Object.keys(fieldsOf(content.fields)).length
    const table = textOf(content.table)
    return [...(table === null ? [] : [written(table)]), t('studio.map.questions.database.columns', { count, number: formatNumber(count) })].join(' · ')
  }
  if (kind !== 'link') return null
  const end = (value: unknown): string => {
    const { object, fields } = fieldsOf(value)
    const table = finds.find((one) => one.kind === 'object' && one.content.id === object)?.content.table
    return `${written(textOf(table) ?? textOf(object) ?? '')} (${itemsOf(fields).map((name) => written(String(name))).join(', ')})`
  }
  return `${end(content.from)} → ${end(content.to)}`
}

// --- One word for two things ----------------------------------------------------------------------------------------------------------------

export interface WordTwice {
  word: string
  /** What the entry means by it: its own title, or that of a column. */
  here: string
  /** The title of the other table or number. */
  there: string
  isNumber: boolean
}
/** The words of this table or number that also mean something else, as the check `SAME_WORD` sees them. The words of other tables count when they are in the same database. */
export function wordsTwice({ kind, id, content }: Entry, { tables, numbers }: Pick<StudioAsked, 'tables' | 'numbers'>): WordTwice[] {
  const wordsOf = (words: unknown): string[] => itemsOf(words).filter((one): one is string => typeof one === 'string')
  const title = textOf(content.title) ?? id
  const connection = kind === 'object' ? textOf(fieldsOf(content.questions).connection) : null
  const others = [
    ...numbers.filter((one) => kind !== 'number' || one.id !== id).map((one) => ({ ...one, isNumber: true })),
    ...tables.filter((one) => kind === 'number' || (one.id !== id && one.connection === connection)).map((one) => ({ ...one, object: null, isNumber: false })),
  ]
  const own = [
    ...[title, ...wordsOf(kind === 'number' ? content.also : fieldsOf(content.questions).also)].map((word) => ({ word, here: title, isColumn: false })),
    ...(kind !== 'object' ? [] : Object.entries(fieldsOf(content.fields)).flatMap(([name, value]) => {
      const { title: named, also, agents_may: may } = fieldsOf(value)
      const here = textOf(named) ?? name
      return Array.isArray(may) ? [here, ...wordsOf(also)].map((word) => ({ word, here, isColumn: true })) : []
    })),
  ]
  const found = new Map<string, WordTwice>()
  for (const { word, here, isColumn } of own) {
    const same = sameWord(word)
    const other = others.find((one) => (!isColumn || (one.isNumber && one.object === id)) && [one.title, ...one.also].some((theirs) => sameWord(theirs) === same))
    if (other && !found.has(same)) found.set(same, { word, here, there: other.title, isNumber: other.isNumber })
  }
  return [...found.values()]
}
