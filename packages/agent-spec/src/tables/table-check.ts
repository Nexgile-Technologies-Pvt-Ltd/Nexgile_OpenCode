/**
 * What a decision table forgets, said before a case finds it: two rows that fit the same case, cases that no row decides, and rows that
 * can never decide anything. `checkRule` says whether each cell is right, and this says whether the rows together are.
 *
 * The answers are exact, not samples: the inputs are cut into the parts that the rows tell apart (axes.ts), and every part is looked at.
 * What it cannot know it says: a condition that calculates, such as `days_between(…) > 30`, is taken as one that may fit, and its row
 * stands under `unknown`.
 */
import { type Json, typeOfData } from '../expr/index.ts'
import type { ObjectData } from '../schema/data.ts'
import { type Gives, givesOf, whenNoneFits } from '../schema/fits.ts'
import type { Rule } from '../schema/rules.ts'
import { type Axis, type Boxes, boxesOf } from './axes.ts'
import { and, type Bits, bitsFor, hasBit, isEmpty, keyOf, or, placesOf, setBit, without } from './bits.ts'
import { type Cases, casesOf } from './cases.ts'
import { checkCell } from './cells.ts'
import { Budget, type CoverAxis, findHole } from './cover.ts'
import { type Spelling, spellingsOf } from './spellings.ts'
import { compareRanks, isFixed, isSame, type OrderOfField, orderOf, rankOf } from './together.ts'

export interface Overlap extends Cases {
  /** The ids of two rows that both fit. */
  rows: [string, string]
  /** Both give the same result, so one row is enough. */
  isSame: boolean
}

export interface NeverReached {
  row: string
  /**
   * `impossible`: no value fits what stands in `field`. `above`: the rows `by` decide all its cases before, because they stand above it or
   * are more important. `by` is empty when many rows do that together.
   */
  why: { kind: 'impossible'; field: string } | { kind: 'above'; by: string[] }
}

export interface TableCheck {
  /**
   * Two rows that must not fit the same case: any two where exactly one row has to fit, two that give something else where all have to give
   * the same or where both are equally important, and two with amounts in different currencies where one number comes out.
   */
  overlaps: Overlap[]
  /** Cases without a row. None when the table says what happens otherwise. */
  gaps: Cases[]
  /** What the table gives in a case without a row: an empty list, 0, or nothing. Null when that is an error. */
  emptyGives: Record<string, Json> | null
  never: NeverReached[]
  /** Texts of one input that may mean the same and are written in different ways. */
  spellings: Spelling[]
  /** Conditions that nothing is known about. Their rows are taken as rows that may fit. */
  unknown: { row: string; field: string }[]
  /** There are more than these lists hold. */
  isMore: { overlaps: number; gaps: boolean }
  /** False when the table is so tangled that the search was ended before the answer. What was found is right, and there may be more. */
  isFinished: boolean
}

export interface TableCheckOptions {
  /** How many overlaps and gaps are listed. */
  most?: number
  /** How much work each of the two searches may do, counted in steps and not in time, so that the answer is the same on every computer. */
  work?: number
}

const MOST_FOUND = 20
const WORK = 30_000_000
/** With more rows above than this nobody wants to read which of them together hide a row. */
const MOST_TOGETHER = 12

export function checkTable(rule: Pick<Rule, 'input' | 'output' | 'table'>, { most = MOST_FOUND, work = WORK }: TableCheckOptions = {}): TableCheck {
  const none: TableCheck = { overlaps: [], gaps: [], emptyGives: whenNoneFits(rule), never: [], spellings: [], unknown: [], isMore: { overlaps: 0, gaps: false }, isFinished: true }
  return rule.table ? new Table(rule, rule.table, most, work).check(none) : none
}

class Table {
  private readonly axes: readonly Axis[]
  private readonly unknown: ReadonlyArray<readonly string[]>
  /** For the search: parts of an axis that the same rows allow are one. */
  private readonly search: readonly { axis: CoverAxis; classOf: Uint32Array; partsOf: number[][] }[]
  /** For each axis the rows that allow all of it. */
  private readonly asksNothing: readonly Bits[]
  /** Rows that can fit at all. */
  private readonly possible: Bits
  /** Cases that no input can have stand behind the rows and the gaps, as if a row decided them. */
  private readonly barred: Bits
  private readonly boxes: Boxes['barred']
  private readonly together: Boxes['together']
  /** Rows that ask for such cases alone. */
  private readonly onlyBarred = new Set<number>()
  private readonly words: number
  private readonly count: number
  private readonly input: ObjectData
  private readonly table: NonNullable<Rule['table']>
  private readonly gives: Gives | null
  private readonly order: readonly OrderOfField[]
  private readonly most: number
  private readonly work: number

  constructor(rule: Pick<Rule, 'input' | 'output' | 'table'>, table: NonNullable<Rule['table']>, most: number, work: number) {
    const { input } = rule
    const gives = givesOf(rule)
    this.gives = 'problem' in gives ? null : gives
    this.order = orderOf(rule)
    this.input = input
    this.table = table
    this.most = most
    this.work = work
    const { rows } = table
    this.count = rows.length
    const types = { input: typeOfData(input) }
    const { axes, unknown, together, barred } = boxesOf(input, rows.map(({ when }) => Object.entries(when).flatMap(([field, cell]) => {
      const schema = Object.hasOwn(input.properties, field) ? input.properties[field] : undefined
      return schema ? [{ field, condition: checkCell(field, cell, schema, types).condition }] : []
    })))
    this.axes = axes
    this.unknown = unknown
    this.boxes = barred
    this.together = together
    // the gaps that are found get a place behind the rows, so that the next one is another one
    this.words = bitsFor(rows.length + most + barred.length).length
    this.possible = bitsFor(this.words * 32)
    this.barred = bitsFor(this.words * 32)
    barred.forEach((_, index) => setBit(this.barred, rows.length + most + index))
    rows.forEach((_, row) => {
      if (axes.every(({ allows }) => !allows[row] || !isEmpty(allows[row]!))) setBit(this.possible, row)
    })
    this.search = axes.map((axis, index) => this.classes(axis, index))
    if (barred.length > 0) rows.forEach((_, row) => {
      if (!hasBit(this.possible, row) || this.canBe([row])) return
      this.possible[row >>> 5]! &= ~(1 << (row & 31))
      this.onlyBarred.add(row)
    })
    this.asksNothing = this.search.map(({ axis }) => axis.parts.reduce(and, this.possible))
  }

  private classes({ parts, allows }: Axis, index: number): { axis: CoverAxis; classOf: Uint32Array; partsOf: number[][] } {
    const asksNothing = bitsFor(this.words * 32)
    const rowsOf = parts.map(() => bitsFor(this.words * 32))
    allows.forEach((bits, row) => {
      if (!hasBit(this.possible, row)) return
      if (!bits) return setBit(asksNothing, row)
      for (const part of placesOf(bits)) setBit(rowsOf[part]!, row)
    })
    this.boxes.forEach((box, one) => {
      const place = this.count + this.most + one
      if (!box[index]) setBit(asksNothing, place)
      else for (const part of placesOf(box[index])) setBit(rowsOf[part]!, place)
    })
    const [classOf, partsOf, places, all] = [new Uint32Array(parts.length), [] as number[][], new Map<string, number>(), [] as Bits[]]
    rowsOf.forEach((rows, part) => {
      // a gap is one range, so ranges with something between them are never one class, and neither are "missing" and a value
      const { kind } = parts[part]!
      const key = `${kind === 'missing' ? kind : ''}${keyOf(rows)}`
      if (kind === 'range' && part > 0 && classOf[part - 1] !== places.get(key)) places.delete(key)
      let place = places.get(key)
      if (place === undefined) {
        places.set(key, (place = all.length))
        all.push(or(rows, asksNothing))
        partsOf.push([])
      }
      classOf[part] = place
      partsOf[place]!.push(part)
    })
    return { axis: { parts: all }, classOf, partsOf }
  }

  check(result: TableCheck): TableCheck {
    const { rows, fits = 'one', otherwise } = this.table
    this.unknown.forEach((fields, row) => result.unknown.push(...fields.map((field) => ({ row: rows[row]!.id, field }))))
    result.spellings = spellingsOf(this.axes)
    rows.forEach(({ id }, row) => {
      if (hasBit(this.possible, row)) return
      const axis = this.axes.find(({ allows }, index) => allows[row] && (this.onlyBarred.has(row) ? this.boxes.some((box) => box[index]) : isEmpty(allows[row]!)))!
      result.never.push({ row: id, why: { kind: 'impossible', field: axis.path[0]! } })
    })
    if (fits === 'first') this.neverReached(result, rows.map((_, row) => [row]))
    if (fits === 'priority') this.neverReached(result, this.byRank())
    if (this.gives && (fits === 'one' || fits === 'any' || fits === 'priority' || (this.gives.as === 'value' && this.gives.currency !== null))) this.overlaps(result)
    if (!otherwise) this.gaps(result)
    if (fits === 'first' || fits === 'priority') result.never.sort((a, b) => rows.findIndex(({ id }) => id === a.row) - rows.findIndex(({ id }) => id === b.row))
    return result
  }

  /** For each axis the parts that a row allows, as classes of the search. Null when it asks nothing about it. */
  private boxOf(row: number): (readonly number[] | null)[] {
    return this.axes.map(({ allows }, index) => {
      const bits = allows[row]
      if (!bits) return null
      const { classOf } = this.search[index]!
      return [...new Set([...placesOf(bits)].map((part) => classOf[part]!))]
    })
  }

  /**
   * Whether an input can have a case that all these rows allow, which are rows that allow a common part on each axis: a field that has to
   * be missing takes others with it. This is asked for each two rows that meet, so it makes no box.
   */
  private canBe(rows: readonly number[]): boolean {
    if (this.boxes.length === 0) return true
    const missing = new Set<number>()
    const take = (axis: number): boolean => {
      if (missing.has(axis)) return true
      const { parts, allows } = this.axes[axis]!
      if (!rows.every((row) => !allows[row] || hasBit(allows[row]!, parts.length - 1))) return false
      missing.add(axis)
      return this.together[axis]!.every(take)
    }
    return this.axes.every(({ parts, allows }, axis) => parts.at(-1)?.kind !== 'missing' || this.isThere(rows, allows, parts.length - 1) || take(axis))
  }

  /** Whether all these rows allow one of the first parts. */
  private isThere(rows: readonly number[], allows: Axis['allows'], parts: number): boolean {
    for (let word = 0; word * 32 < parts; word++) {
      let common = parts - word * 32 >= 32 ? 0xffffffff : 2 ** (parts & 31) - 1
      for (const row of rows) if (allows[row]) common &= allows[row]![word]!
      if (common !== 0) return true
    }
    return false
  }

  /** The rows that have a case in common with a box. */
  private meeting(box: ReadonlyArray<readonly number[] | null>, rows: Bits): Bits {
    let left = rows
    box.forEach((classes, index) => {
      if (!classes) return
      const { parts } = this.search[index]!.axis
      left = and(left, classes.reduce((all, one) => or(all, parts[one]!), new Uint32Array(this.words)))
    })
    return left
  }

  /** The rows whose every condition is known. */
  private known(): Bits {
    const bits = bitsFor(this.words * 32)
    this.unknown.forEach((fields, row) => {
      if (fields.length === 0 && hasBit(this.possible, row)) setBit(bits, row)
    })
    return bits
  }

  /** Whether two rows that fit the same case are a mistake. What an expression gives is not known here, and then it is none. */
  private mayNotMeet(row: number, other: number): boolean {
    const { fits = 'one', rows } = this.table
    if (fits === 'one') return true
    const [one, two] = [rows[row]!.then, rows[other]!.then]
    if (this.gives!.as === 'value') {
      const { name, currency } = this.gives!
      const [here, there] = [one, two].map((then) => (Object.hasOwn(then, name) && then[name] !== null ? (Object.hasOwn(then, currency!) ? then[currency!]! : null) : undefined))
      return here !== undefined && there !== undefined && isFixed(here) && isFixed(there) && here !== there
    }
    if (fits === 'priority') {
      const [here, there] = [this.rank(row), this.rank(other)]
      if (!here || !there || compareRanks(here, there) !== 0) return false
    }
    const { properties } = this.gives!.row
    return Object.entries(properties).some(([name, schema]) => {
      const [here, there] = [one, two].map((then) => (Object.hasOwn(then, name) ? then[name]! : null)) as [Json, Json]
      return isFixed(here) && isFixed(there) && !isSame(here, there, schema)
    })
  }

  /** How important a row is, for each result that counts. Null when that is known only when it runs. */
  private rank(row: number): readonly number[] | null {
    const { then } = this.table.rows[row]!
    if (this.order.length === 0 || this.order.some(({ name }) => Object.hasOwn(then, name) && !isFixed(then[name]!))) return null
    const rank = rankOf(this.order, then)
    return 'without' in rank ? null : rank.places
  }

  /** The rows with a known rank, the most important ones first. Those with the same rank are one group. */
  private byRank(): number[][] {
    const ranked = this.table.rows.flatMap((_, row) => {
      const rank = this.rank(row)
      return rank ? [{ row, rank }] : []
    }).sort((one, other) => compareRanks(one.rank, other.rank))
    return ranked.reduce<number[][]>((groups, { row, rank }, index) => {
      if (index > 0 && compareRanks(ranked[index - 1]!.rank, rank) === 0) groups.at(-1)!.push(row)
      else groups.push([row])
      return groups
    }, [])
  }

  private overlaps(result: TableCheck): void {
    const { rows } = this.table
    const later = this.known()
    for (let row = 0; row < this.count; row++) {
      if (!hasBit(later, row)) continue
      later[row >>> 5]! &= ~(1 << (row & 31))
      for (const other of placesOf(this.meeting(this.boxOf(row), later))) {
        if (!this.mayNotMeet(row, other) || !this.canBe([row, other])) continue
        if (result.overlaps.length >= this.most) {
          result.isMore.overlaps++
          continue
        }
        const both = this.axes.map(({ allows }): Bits | null => (allows[row] && allows[other] ? allows[row]!.map((word, index) => word & allows[other]![index]!) : (allows[row] ?? allows[other] ?? null)))
        result.overlaps.push({
          rows: [rows[row]!.id, rows[other]!.id],
          isSame: JSON.stringify(sorted(rows[row]!.then)) === JSON.stringify(sorted(rows[other]!.then)),
          ...casesOf(this.input, this.axes, both.map((bits) => bits && [...placesOf(bits)])),
        })
      }
    }
  }

  /** `groups`: the rows in the order in which they decide. Rows of one group take nothing from each other. */
  private neverReached(result: TableCheck, groups: ReadonlyArray<readonly number[]>): void {
    const { rows } = this.table
    const budget = new Budget(this.work)
    const axes = this.search.map(({ axis }) => axis)
    const [known, above] = [this.known(), this.barred.slice()]
    const all = axes.map(() => null)
    /** One case that no row above decides: for each axis a class. Null when they decide everything, and then so many rows below it are quick. */
    let open: readonly number[] | null = axes.map(() => 0)
    const next = (): void => {
      const hole = findHole(axes, all, above, budget)
      if (hole === 'covered') open = null
      else if (hole !== 'unknown') open = axes.map((_, axis) => hole.get(axis) ?? 0)
    }
    if (this.boxes.length > 0) next()
    for (const group of groups) {
      for (const row of group) {
        if (!hasBit(this.possible, row)) continue
        const box = this.boxOf(row)
        const hiding = this.meeting(box, above)
        const found = open === null ? 'covered' : isEmpty(hiding) ? null : findHole(axes, box, hiding, budget)
        if (found === 'unknown') result.isFinished = false
        if (found === 'covered') result.never.push({ row: rows[row]!.id, why: { kind: 'above', by: this.fewest(box, hiding, budget).map((one) => rows[one]!.id) } })
      }
      for (const row of group) {
        if (!hasBit(known, row)) continue
        setBit(above, row)
        if (open?.every((one, axis) => hasBit(axes[axis]!.parts[one]!, row))) next()
      }
    }
  }

  /** The rows without which the box would not be covered. Empty when they are too many to say. */
  private fewest(box: ReadonlyArray<readonly number[] | null>, rows: Bits, budget: Budget): number[] {
    const axes = this.search.map(({ axis }) => axis)
    const real = (bits: Bits) => [...placesOf(bits)].filter((one) => one < this.count)
    const all = real(rows)
    const only = (one: number) => {
      const bits = bitsFor(this.words * 32)
      setBit(bits, one)
      return bits
    }
    // most often it is one row alone, and then the first of them is the one that decides
    const alone = axes.reduce((left, { parts }, index) => (box[index] ? box[index].reduce((less, one) => and(less, parts[one]!), left) : and(left, this.asksNothing[index]!)), rows)
    if (!isEmpty(alone)) return [placesOf(alone).next().value!]
    let needed = rows
    if (all.length > MOST_TOGETHER * 4) return []
    for (const one of [...all].reverse()) {
      const fewer = without(needed, only(one))
      if (findHole(axes, box, fewer, budget) === 'covered') needed = fewer
    }
    const together = real(needed)
    return together.length > MOST_TOGETHER ? [] : together
  }

  private gaps(result: TableCheck): void {
    // each gap that is found becomes one more row for the search, until every case has one
    const search = this.search.map(({ axis: { parts } }) => ({ parts: [...parts] }))
    const all = this.axes.map(() => null)
    const rows = or(this.possible, this.barred)
    const budget = new Budget(this.work)
    for (;;) {
      const hole = findHole(search, all, rows, budget)
      if (hole === 'covered') return
      if (hole === 'unknown') return void (result.isFinished = false)
      if (result.gaps.length >= this.most) return void (result.isMore.gaps = true)
      // what no input can be may be in the box: that makes it simpler to say
      const box = this.grown(new Map([...hole].map(([axis, one]) => [axis, this.search[axis]!.partsOf[one]![0]!])), without(rows, this.barred), search)
      const place = this.count + result.gaps.length
      result.gaps.push(casesOf(this.input, this.axes, box))
      search.forEach(({ parts }, index) => {
        const classes = box[index] && new Set(box[index]!.map((part) => this.search[index]!.classOf[part]!))
        parts.forEach((bits, one) => {
          if (!classes || classes.has(one)) setBit((parts[one] = bits.slice()), place)
        })
      })
      setBit(rows, place)
    }
  }

  /**
   * The largest box around a hole that no row touches. An input that turns out not to matter is null. A box is made of whole classes, and
   * on an axis with an order it is one range, because that is what a person can read and a cell can hold.
   */
  private grown(hole: ReadonlyMap<number, number>, rows: Bits, search: readonly CoverAxis[]): (number[] | null)[] {
    const box: (number[] | null)[] = this.axes.map((_, index) => (hole.has(index) ? [hole.get(index)!] : null))
    const hits = this.axes.map((_, index) => (box[index] ? search[index]!.parts[this.search[index]!.classOf[box[index]![0]!]!]! : rows))
    /** The rows that would touch the box if this axis allowed everything. */
    const against = (index: number) => hits.reduce((left, rowsHit, other) => (other === index ? left : and(left, rowsHit)), rows)
    for (const isLast of [false, true]) {
      this.axes.forEach((axis, index) => {
        if (!box[index]) return
        const touching = against(index)
        const { classOf } = this.search[index]!
        const isFree = (part: number) => isEmpty(and(touching, search[index]!.parts[classOf[part]!]!))
        const start = box[index]![0]!
        let free = axis.parts.map((_, part) => part).filter(isFree)
        if (free.length === axis.parts.length) [box[index], hits[index]] = [null, rows]
        else if (isLast) {
          // "missing" is no value: it stands alone
          free = free.filter((part) => (axis.parts[part]!.kind === 'missing') === (axis.parts[start]!.kind === 'missing'))
          if (axis.parts[start]!.kind === 'range') {
            const at = free.indexOf(start)
            let [low, high] = [at, at]
            while (low > 0 && free[low - 1] === free[low]! - 1) low--
            while (high + 1 < free.length && free[high + 1] === free[high]! + 1) high++
            free = free.slice(low, high + 1)
          }
          box[index] = free
          hits[index] = free.reduce((all, part) => or(all, search[index]!.parts[classOf[part]!]!), new Uint32Array(this.words))
        }
      })
    }
    return box
  }
}

/** A value with its fields in the order of their names, so that two of them can be compared. */
function sorted(value: Json): Json {
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) return value.map(sorted)
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, one]) => [name, sorted(one)]))
}
