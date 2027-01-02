/**
 * Holds what several systems say about the same things beside each other, field by field (ONE-5, #2445). It runs in a closed process (`closed/child.ts`), because it sees rows of a source; the
 * tests call it directly. Which things there are, the part that leads the thing says: a row of another part without a partner there is no thing, as in every answer. Pure.
 */
import { momentOf, parseDay } from '@nexgile/agent-spec/expr'
import type { KeyReading } from '@nexgile/agent-spec/schema'
import { type Compare, comparing, type Held, type Said, valueIn } from './same.ts'
import { RowsThatCount } from './which.ts'

export type DifferRow = ReadonlyArray<string | null>
/** The row of this part that counts for this field of one thing. */
type RowFor = (part: number, field: number) => DifferRow | undefined
/** Places in the rows of this part. */
export interface PartToLook {
  /** As the thing calls it. */
  name: string
  key: { at: readonly number[]; fields: readonly string[]; rule: KeyReading; /** Those that hold numbers, of `fields` and of `which.moved`. */ numbers: readonly string[] }
  /** Where the map says which of several rows of one record counts, and where the row stands that got a new number. */
  which?: { moved: { name: string; at: number } | null; firstBy: { name: string; at: number } | null; then: ReadonlyArray<{ at: number; isNumber: boolean }> }
  /** For each of `fields` of the whole. Null: this part does not have it. */
  fields: ReadonlyArray<{ at: number; held: Held; /** Where the currency or the unit of this row stands. */ currencyAt: number | null } | null>
  /** When somebody changed the row last. */
  changed: { at: number; zone: string | null; isDay: boolean } | null
  /** By which a person knows the record again, such as its name. Only of the first part. */
  label: number | null
}
/** Which part counts for a field. Of a thing that lies in two systems for two countries it can hang on the country. */
export interface Leads {
  /** Null: nobody has decided. */
  part: string | null
  by?: { /** Its place among `fields`. */ field: number; parts: Readonly<Record<string, string>> }
}
export interface ToLook {
  /** The one that leads the thing is the first. */
  parts: readonly PartToLook[]
  fields: ReadonlyArray<{ name: string; leads: Leads }>
  /** With it, the differences of one field come out too. */
  list: { field: string; kinds: readonly Differs[]; most: number } | null
}
export type Differs = Exclude<Said, 'same'>

export interface PartOfField {
  /** Things of which this part has a row, and another part that has the field too. */
  there: number
  /** Of those: with a value. */
  filled: number
  /** Things that have no value here, or no such record at all, and one in another part. An answer over many records leaves them out when this part counts, whichever it is. */
  missing: number
  /** Beside the part that counts. Of that one itself: 0. */
  differ: number
  spelling: number
  apart: number
  /** Of the records that differ: its row was changed last. */
  newest: number
}
/** Numbers alone. */
export interface FieldDiffers {
  field: string
  /** The part beside which the others were held: the one that counts, or the first one that has the field. */
  beside: string
  /** Things of which at least two parts have a value. */
  compared: number
  differ: number
  spelling: number
  apart: number
  parts: Record<string, PartOfField>
}
export interface Difference {
  /** As the part that leads the thing writes it, one text for each field of its key. */
  key: string[]
  label: string | null
  said: Differs
  /** In the order of the parts. Null: empty there, or this part has no such record or no such field. */
  values: Array<string | null>
  /** Whose value counts. Null: nobody has decided, or the part that counts has none. */
  counts: string | null
  /** Whose row was changed last. Null: nobody can say. */
  newest: string | null
}
export interface Looked {
  /** So many things there are. */
  things: number
  /** For each part: rows whose key is empty, and rows whose key another row of it has too. Of those one counts, the one that says the most. */
  rows: Record<string, { all: number; without: number; twice: number }>
  fields: FieldDiffers[]
  list: { all: number; items: Difference[] } | null
}

/** The value of a row with the most said, and of two that say as much the one that comes first: the same one that counts in an answer. */
export function isBetter(row: DifferRow, than: DifferRow): boolean {
  const [mine, theirs] = [row, than].map((one) => one.reduce((sum, value) => sum + (value === null ? 1 : 0), 0)) as [number, number]
  if (mine !== theirs) return mine < theirs
  for (const [at, value] of row.entries()) {
    const other = than[at] ?? null
    if (value === other) continue
    return other === null || (value !== null && value < other)
  }
  return false
}

const TIME = /^(\d{4,}-\d\d-\d\d)(?: (\d\d):(\d\d))?/
interface Changed { /** Minutes since 1970. */ at: number; /** By the clock on the wall. */ day: number; isDay: boolean }
function changedAt(text: string | null | undefined, { zone, isDay }: NonNullable<PartToLook['changed']>): Changed | null {
  const found = text ? TIME.exec(text) : null
  const day = found && parseDay(found[1]!)
  if (day === null || day === undefined) return null
  const minutes = Number(found![2] ?? 0) * 60 + Number(found![3] ?? 0)
  const at = zone === null || zone === 'UTC' ? day * 1_440 + minutes : Number(momentOf({ day, time: BigInt(minutes) * 60_000_000_000n }, zone).moment / 60_000_000_000n)
  return { at, day, isDay }
}
/** A day alone says nothing about which of two changes of that day was the last one. */
const isLater = (one: Changed, other: Changed): boolean => (one.isDay || other.isDay ? one.day > other.day : one.at > other.at)

export class Looking {
  private readonly of: ToLook
  private readonly rows: RowsThatCount[]
  private readonly counts: Array<{ all: number; without: number; twice: number }>
  private readonly compares = new Map<string, Compare>()

  constructor(of: ToLook) {
    this.of = of
    this.rows = of.parts.map(({ key: { at, fields, rule, numbers }, which }, place) => new RowsThatCount({
      key: { fields: [...fields], rule, ...(which?.moved && { moved: which.moved.name }), ...(which?.firstBy && { firstBy: which.firstBy.name }) },
      keyAt: at, numbers: new Set(numbers), movedAt: which?.moved?.at ?? null, byAt: which?.firstBy?.at ?? null, then: which?.then ?? [],
      // which things there are, the part that leads says
    }, place === 0 ? { has: () => true } : { has: (key) => this.rows[0]!.has(key) }, isBetter))
    this.counts = of.parts.map(() => ({ all: 0, without: 0, twice: 0 }))
  }

  /** The part that leads comes first: of the others only the rows are kept that belong to one of its things. */
  add(part: number, row: DifferRow): void {
    const count = this.counts[part]!
    count.all++
    const is = this.rows[part]!.add(row)
    if (is === 'without' || is === 'twice') count[is]++
  }

  private compare(field: number, one: number, other: number): Compare {
    const name = `${field} ${one} ${other}`
    const known = this.compares.get(name) ?? comparing(this.of.parts[one]!.fields[field]!.held, this.of.parts[other]!.fields[field]!.held)
    this.compares.set(name, known)
    return known
  }

  /** The part that counts for a field of this thing. */
  private leaderOf(field: number, rows: RowFor): number | null {
    const { part, by } = this.of.fields[field]!.leads
    const at = (name: string | null | undefined): number | null => { const found = this.of.parts.findIndex((one) => one.name === name); return found < 0 || !this.of.parts[found]!.fields[field] ? null : found }
    if (!by) return at(part)
    const value = this.valueOf(by.field, this.leaderOf(by.field, rows), rows)
    const known = value === null ? undefined : Object.entries(by.parts).find(([one]) => one.toLowerCase() === value.toLowerCase())?.[1]
    return at(known ?? part)
  }
  private valueOf(field: number, part: number | null, rows: RowFor): string | null {
    const own = part === null ? null : this.of.parts[part]!.fields[field]
    return own ? valueIn(rows(part!, field)?.[own.at], own.held.sort) : null
  }
  /**
   * The row of a part for one field. Where one system has several rows of this thing and the map does not say which one counts, the field alone decides: the one that has a value, and of two
   * values the first one. So it is the same one whichever other columns were read: in the count of all fields, in the list of one, and in an answer with this field alone.
   */
  private rowsOf(key: string): RowFor {
    const all = this.rows.map((rows) => rows.all(key))
    return (part, field) => {
      const [first, ...others] = all[part]!
      if (others.length === 0) return first
      const { fields: { [field]: own }, changed } = this.of.parts[part]!
      const says = (row: DifferRow): DifferRow => (own ? [row[own.at] ?? null, own.currencyAt === null ? null : (row[own.currencyAt] ?? null)] : [])
      const isLast = (row: DifferRow, than: DifferRow): boolean => changed !== null && (row[changed.at] ?? '') > (than[changed.at] ?? '')
      return others.reduce((best, row) => (isBetter(says(row), says(best)) || (!isBetter(says(best), says(row)) && isLast(row, best)) ? row : best), first!)
    }
  }

  end(): Looked {
    const { parts, fields, list } = this.of
    const found = fields.map(({ name }, field): FieldDiffers => {
      const having = parts.flatMap((part, at) => (part.fields[field] ? [{ name: part.name, at }] : []))
      const first = this.leaderOf(field, () => undefined)
      return {
        field: name, beside: parts[first ?? having[0]?.at ?? 0]!.name, compared: 0, differ: 0, spelling: 0, apart: 0,
        parts: Object.fromEntries(having.map((one) => [one.name, { there: 0, filled: 0, missing: 0, differ: 0, spelling: 0, apart: 0, newest: 0 }])),
      }
    })
    const items: Difference[] = []
    let all = 0
    for (const key of this.rows[0]!.keys()) {
      const rows = this.rowsOf(key)
      const lead = this.rows[0]!.get(key)!
      for (const [field, { name }] of fields.entries()) {
        const one = this.look(field, rows, found[field]!)
        if (!one || list?.field !== name || !list.kinds.includes(one.said)) continue
        all++
        if (items.length < list.most) {
          const { key: own, label } = parts[0]!
          items.push({ key: own.at.map((at) => lead[at] ?? ''), label: label === null ? null : valueIn(lead[label], 'text'), ...one })
        }
      }
    }
    return { things: this.rows[0]!.size, rows: Object.fromEntries(parts.map(({ name }, at) => [name, this.counts[at]!])), fields: found, list: list && { all, items } }
  }

  /** One field of one thing. Null: nothing differs. */
  private look(field: number, rowFor: RowFor, count: FieldDiffers): Pick<Difference, 'said' | 'values' | 'counts' | 'newest'> | null {
    const { parts } = this.of
    const rows = parts.map((_, at) => rowFor(at, field))
    const there = parts.flatMap((part, at) => { const own = part.fields[field]; return own && rows[at] ? [{ at, name: part.name, own, value: valueIn(rows[at]![own.at], own.held.sort) }] : [] })
    const leader = this.leaderOf(field, rowFor)
    const filled = there.filter((one) => one.value !== null)
    // whose value an answer has: also where nobody has decided, and where that one has no such record at all, as with one system for each country
    const lead = filled.find(({ at }) => at === (leader ?? parts.findIndex((part) => part.fields[field])))
    if (filled.length > 0) for (const [at, part] of parts.entries()) if (part.fields[field] && !filled.some((one) => one.at === at)) count.parts[part.name]!.missing++
    if (there.length < 2) return null
    for (const one of there) { const of = count.parts[one.name]!; of.there++; if (one.value !== null) of.filled++ }
    if (filled.length < 2) return null
    count.compared++
    const first = lead ?? filled[0]!
    const currency = ({ at, own }: (typeof there)[number]): string | null => (own.currencyAt === null ? null : (valueIn(rows[at]![own.currencyAt], 'text') ?? null))
    const kinds = new Set<Said>()
    for (const one of filled) {
      if (one === first) continue
      const said = this.compare(field, first.at, one.at)(first.value!, one.value!, [currency(first), currency(one)])
      kinds.add(said)
      if (said === 'same') continue
      const of = count.parts[one.name]!
      if (said === 'different') of.differ++; else of[said]++
    }
    const said = (['different', 'apart', 'spelling'] as const).find((kind) => kinds.has(kind))
    if (said === undefined) return null
    if (said === 'different') count.differ++; else count[said]++
    const newest = this.newestOf(filled.map(({ at }) => at), rows)
    if (said === 'different' && newest !== null) count.parts[parts[newest]!.name]!.newest++
    // what is no value is shown as the source has it, and a part without the record has nothing
    const values = parts.map((part, at) => { const own = part.fields[field]; const value = own && rows[at] ? (rows[at]![own.at] ?? null) : null; return value === null || value.trim() === '' ? null : withCurrency(value, own!.currencyAt === null ? null : (rows[at]![own!.currencyAt] ?? null)) })
    return { said, values, counts: leader !== null && lead ? parts[leader]!.name : null, newest: newest === null ? null : parts[newest]!.name }
  }

  private newestOf(of: readonly number[], rows: ReadonlyArray<DifferRow | undefined>): number | null {
    const times = of.flatMap((part) => { const { changed } = this.of.parts[part]!; const when = changed && changedAt(rows[part]?.[changed.at], changed); return when ? [{ part, when }] : [] })
    if (times.length < of.length) return null
    const [last, ...others] = times.toSorted((a, b) => b.when.at - a.when.at)
    return others.every(({ when }) => isLater(last!.when, when)) ? last!.part : null
  }
}
const withCurrency = (value: string, currency: string | null): string => (currency === null || currency.trim() === '' ? value : `${value} ${currency.trim()}`)
