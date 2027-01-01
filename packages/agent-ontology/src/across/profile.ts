/**
 * What is known of the tables of one source before they are put beside those of another one: which of them count, what each is about, which columns could be its key in
 * several systems, and some keys of each, so that it is seen at once which ones cannot meet.
 */
import { columnOf, isUnique, placeOf, type ColumnDescription, type TableDescription } from '../from-sql/describe.ts'
import type { TableLink } from '../from-sql/links.ts'
import { wordsOf } from '../from-sql/names.ts'
import { isNamedLikeCopy, noObjectAmong, type NoObject } from '../from-sql/objects.ts'
import { heard, type NotHeard } from './heard.ts'
import { LONGEST_KEY, type KeyCount, type KeyPlace, type KeyQuestions } from './keys.ts'
import { baseOf, waysOf, type EndWay } from './slice.ts'
import type { RawKey } from './tried.ts'
import { aboutOf, fieldOf, isNumberOfSap, type About } from './words.ts'

export interface Source {
  /** As people call it: "CRM". */
  name: string
  tables: readonly TableDescription[]
  ask: KeyQuestions
  /** Of these tables a part can only be the first rows, because a column of them is hidden from this account. */
  firstRows?: (table: TableDescription) => boolean
  /** Links inside of it that are known. Those that the database declares are in the tables. */
  links?: readonly TableLink[]
}

export interface KeyColumn {
  place: KeyPlace
  count: KeyCount
  /** Some of its keys, always the same slice in every source. Null when its keys are of no use for that. */
  some: Slice | null
}
/** Keys that end in the same digits. `digits`: so many, 0 for all keys. `way`: what stands behind the number is left out, as `-DE` of `4711-DE`. */
export interface Slice { digits: number; way: EndWay; keys: RawKey[] }
export interface Profile {
  source: Source
  table: TableDescription
  about: About
  keys: KeyColumn[]
  /** Other tables of its source that name it. */
  namedBy: number
  /** Its key is the key of this table: it holds more about the same things, and is not where they are. */
  belongsTo: string | null
}
/** `empty`: it has no rows. `no_key`: no column in which each row has its own value. `too_many`: others of this source were more likely. */
export interface NotLooked { source: string; table: string; why: NoObject | NotHeard | 'empty' | 'no_key' | 'too_many' | 'list' }

/** Keys in a slice. Enough to see whether two columns hold the same numbers, and little enough for hundreds of tables in the memory. */
const IN_A_SLICE = 2_000
/** What all slices end in. It is no round number, and no number that somebody gave by hand. */
export const END = '8637'
/** From so many rows on, a column that is not declared as a key is looked at in part. */
const LARGE = 1_000_000
const PART = 200_000
const VERY_LARGE = 20_000_000
/** Columns of one table that are tried as its key. */
const MOST_COLUMNS = 4
/** In so many of the rows a key has to be there, and as many rows have to have their own. */
const MOSTLY = 0.8

const NUMBER = /(?:^|.)(?:no|nr|num|nbr|id|code|cd|cod|key|number|nummer|numero|ref|reference|referenz|schluessel|kennung|kuerzel|sku|guid|uuid|uid|ean|gtin|isbn|login|email|mail)$/
/** `codigo_cliente`, `id_article`: in some languages it stands in front. */
const NUMBER_IN_FRONT = /^(?:no|nr|num|id|code|codigo|codice|cod|cd|numero|clave|cle|key|ref)$/
/** What is a code and never the number of a row. */
const isOfAList = (name: string): boolean => { const field = fieldOf(name); return field !== null && field !== 'email' && field !== 'barcode' }
/** Columns with such a name could be the key of a table, or hold the key of another one, whether the database says so or not. */
export const looksLikeKey = (column: ColumnDescription): boolean => { const words = wordsOf(column.name); return isKind(column) && (isNumberOfSap(column.name) || !isOfAList(column.name) && (NUMBER.test(words.at(-1) ?? '') || NUMBER_IN_FRONT.test(words[0] ?? ''))) }
/** `item` of a claim can hold the number of a product too, though its name does not say so. */
export const holdsShortWords = (column: ColumnDescription): boolean => isKind(column) && column.kind !== 'decimal' && !isOfAList(column.name)
/** A short text or a whole number whose name says nothing. */
const couldBeKey = (column: ColumnDescription): boolean => isKind(column) && fieldOf(column.name) === null && column.aboutPerson !== true
const isKind = ({ kind, maxLength, type }: ColumnDescription): boolean => (['integer', 'uuid'].includes(kind) || (kind === 'text' && (maxLength === undefined || maxLength <= LONGEST_KEY)) || (kind === 'decimal' && !/,\s*[1-9]/.test(type)))

/** The columns that could be the key of a table, the most likely ones first. */
export function keyColumnsOf(table: TableDescription): string[][] {
  const unique = [...(table.primaryKey ? [table.primaryKey] : []), ...table.uniqueKeys].filter((columns) => columns.length <= 2 && columns.every((name) => { const column = columnOf(table, name); return column !== undefined && isKind(column) }))
  const named = table.columns.filter(looksLikeKey).map(({ name }) => [name])
  const points = new Set(table.foreignKeys.filter(({ columns }) => columns.length === 1).map(({ columns }) => columns[0]!))
  const all = [...new Map([...unique, ...named.filter(([name]) => !points.has(name!))].map((columns) => [columns.join('\0'), columns])).values()]
  // a number that the database only counts up is the same in every table, so the ones that people use come first
  const counted = ([name, ...more]: readonly string[]) => more.length === 0 && (columnOf(table, name!)?.counted === true || name!.toLowerCase() === 'id')
  const ofPeople = all.filter((columns) => !counted(columns))
  const others = ofPeople.length > 0 ? [] : table.columns.filter((column) => couldBeKey(column) && !points.has(column.name) && !counted([column.name])).map(({ name }) => [name])
  return [...ofPeople, ...others.slice(0, MOST_COLUMNS - 1), ...all.filter(counted)].slice(0, MOST_COLUMNS)
}

export interface ProfileLimits {
  /** Tables of one source whose keys are looked at. */
  tables: number
  /** Questions to one source at the same time. */
  atOnce: number
  /** After this moment nothing new is asked. */
  until: () => boolean
}

function belongsTo(table: TableDescription): string | null {
  const to = table.foreignKeys.find(({ columns }) => columns.join('\0') === table.primaryKey?.join('\0'))?.to
  return to && placeOf(to) !== placeOf(table) ? placeOf(to) : null
}

/** The tables of a source that can be a thing, without any question to it. */
export function tablesThatCount(source: Source): { profiles: Profile[]; not: NotLooked[] } {
  const [isNone, not] = [noObjectAmong(source.tables), [] as NotLooked[]]
  const named = new Map<string, Set<string>>()
  const names = (from: { schema: string; name: string }, to: { schema: string; name: string }) => { if (placeOf(from) !== placeOf(to)) named.set(placeOf(to), (named.get(placeOf(to)) ?? new Set()).add(placeOf(from))) }
  for (const table of source.tables) for (const { to } of table.foreignKeys) names(table, to)
  for (const { from, to } of source.links ?? []) names(from, to)
  const profiles = source.tables.flatMap((table): Profile[] => {
    const why = !table.readable ? 'unreadable' : table.list ? 'list' : (isNone(table) === 'copy' ? null : isNone(table)) ?? (table.rows.count === 0 && table.rows.how === 'counted' ? 'empty' : null)
    if (why !== null) { not.push({ source: source.name, table: placeOf(table), why }); return [] }
    const about = aboutOf(table.name, table.comment)
    return [{ source, table, about: { ...about, notReal: about.notReal ?? (isNamedLikeCopy(table) ? 'copy' : null) }, keys: [], namedBy: named.get(placeOf(table))?.size ?? 0, belongsTo: belongsTo(table) }]
  })
  return { profiles, not }
}

/** Asks for the keys of these tables. What it finds is written into them. */
export async function lookAtKeys(profiles: readonly Profile[], { atOnce, until }: Pick<ProfileLimits, 'atOnce' | 'until'>): Promise<NotLooked[]> {
  const not: NotLooked[] = []
  await inTurns(profiles, atOnce, async (profile) => {
    const { source, table } = profile
    const out = (why: NotLooked['why']) => { not.push({ source: source.name, table: placeOf(table), why }) }
    if (until()) return out('too_many')
    const rows = table.rows.count ?? 0
    let problem: NotLooked['why'] = 'no_key'
    for (const columns of keyColumnsOf(table)) {
      const part = rows >= VERY_LARGE ? { part: LARGE } : rows >= LARGE && !isUnique(table, columns) ? { part: PART } : {}
      const place: KeyPlace = { ...placeIn(source, table, columns), ...part }
      const counted = await heard(source.ask.count(place))
      if (!counted.ok) { problem = counted.why; if (isGone(counted.why)) break; continue }
      const { value: count } = counted
      if (count.rows === 0) { problem = 'empty'; break }
      if (count.keys < MOSTLY * count.rows) continue
      profile.keys.push({ place, count, some: await sliceOf(source.ask, place, count) })
    }
    if (profile.keys.length === 0) out(problem)
  })
  return not
}
/** A key of a table, as every question about it names it. */
export const placeIn = ({ firstRows }: Source, table: TableDescription, columns: readonly string[]): KeyPlace => ({ table, columns, ...(firstRows?.(table) ? { firstRows: true } : {}) })
const isGone = (why: NotHeard): boolean => why === 'lost' || why === 'no_login'

/** The keys that end in the same digits, in every table and every source, whatever stands in front of them. */
async function sliceOf(ask: KeyQuestions, place: KeyPlace, count: KeyCount): Promise<Slice | null> {
  const most = Math.min(IN_A_SLICE, (ask.most ?? Number.POSITIVE_INFINITY) - 1)
  const digits = Math.min(END.length, Math.max(0, Math.ceil(Math.log10((place.part === undefined ? count.keys : (place.table.rows.count ?? count.keys)) / most))))
  const column = place.columns.length - 1
  const all: KeyPlace = { table: place.table, columns: place.columns }
  const some = async (way: EndWay): Promise<Slice | null> => {
    const found = await heard(ask.keys(all, most, digits === 0 ? undefined : { column, ...(way === null ? {} : { without: way }), in: [END.slice(-digits)] }))
    return found.ok && found.value.keys.length > 0 ? { digits, way, keys: found.value.keys.map(({ key }) => key) } : null
  }
  const first = await some(null)
  if (first !== null) return digits === 0 ? { ...first, way: wayOf(first.keys) } : first
  const look = await heard(ask.look(all, Math.min(LOOKED_AT, ask.most ?? LOOKED_AT)))
  const way = look.ok ? wayOf(look.value) : null
  return way === null ? null : some(way)
}
const LOOKED_AT = 200
const wayOf = (keys: readonly RawKey[]): EndWay => waysOf(keys.map((key) => key.at(-1)!))[0] ?? null
/** The number at the end of a key. */
const endOf = (key: RawKey, way: EndWay): string => baseOf(key.at(-1)!, way)

/** What two keys have in common when they mean the same, however each is written: the digits at the end, or the letters. */
export function coresOf(key: RawKey): string[] {
  const text = (key.at(-1) ?? '').toUpperCase()
  const digits = text.replace(/[^0-9]/g, '')
  if (digits.length === 0 || /[A-F]/.test(text) && text.length >= 32) return [text.replace(/[^\p{L}0-9]/gu, '')].filter((core) => core !== '')
  const longest = text.split(/[^0-9]+/).reduce((best, part) => (part.length > best.length ? part : best), '')
  return [...new Set([digits, longest].map((part) => part.slice(-CORE).replace(/^0+(?=.)/, '')))]
}
const CORE = 7

export interface Overlap {
  /** Of the keys of the smaller slice, so many are also in the other one. */
  share: number
  /** So many would be there anyway, because both are numbers of the same range. */
  byChance: number
}
/** How many of the keys could meet, without a rule yet. Null when these slices say nothing about it. */
export function overlapOf(left: KeyColumn, right: KeyColumn): Overlap | null {
  if (!left.some || !right.some) return null
  const digits = Math.max(left.some.digits, right.some.digits)
  const sliceFor = ({ digits: own, keys, way }: Slice) => (own === digits ? keys : keys.filter((key) => endOf(key, way).endsWith(END.slice(-digits))))
  const [one, two] = [sliceFor(left.some), sliceFor(right.some)]
  const [few, many] = one.length <= two.length ? [one, two] : [two, one]
  if (few.length < ENOUGH) return null
  const there = new Set(many.flatMap(coresOf))
  const own = few.map(coresOf)
  const shareOf = (change: (core: string) => string) => own.filter((cores) => cores.some((core) => there.has(change(core)))).length / own.length
  const step = 10 ** digits
  const shifted = [37, 411].map((turn) => shareOf((core) => (/^\d+$/.test(core) ? String(Number(core) + turn * step) : `${core}~`)))
  return { share: shareOf((core) => core), byChance: Math.max(...shifted) }
}
const ENOUGH = 5

/** A few at the same time, each one after the other. */
export async function inTurns<T>(list: readonly T[], atOnce: number, each: (one: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(atOnce, list.length) }, async () => { while (next < list.length) await each(list[next++]!) }))
}
