/**
 * Chooses the cases for one rule or one action from the points of its fields. `decide` says for any input what comes out, so nothing here
 * knows about rows, limits or approvals:
 *
 *   1. One case for each thing that can come out.
 *   2. From each of them along every field: the two neighbours between which the decision changes. Where they stand more than one step
 *      apart, the exact place is looked for between them.
 *   3. Each value that is missing or wrong, and each longest and shortest text, once.
 *   4. All combinations of the points when there are few, and otherwise every pair of them at least once.
 */
import { type Field, lineOf, MISSING, type Point } from './points.ts'
import type { JsonFields } from './types.ts'

/** What comes out for one input. Two inputs with the same mark got the same decision. */
export type Decide = (input: JsonFields) => string

export interface Case {
  /** One point for each field, in the order of the fields. */
  points: readonly Point[]
  mark: string
}

export interface Chosen {
  cases: Case[]
  /** What a person should know about the choice. */
  notes: string[]
  /** Whether everything that can come out was looked for. */
  isComplete: boolean
  /** One case for each mark, the first one that was found. Where a mark has parts, one for each part. */
  bases: ReadonlyMap<string, Case>
  /** The parts of all marks that came out. */
  seen: ReadonlySet<string>
}

export interface Choice {
  fields: readonly Field[]
  points: readonly (readonly Point[])[]
  decide: Decide
  /** What a mark consists of, such as each row of a table in which several fit. One case for each part is enough, because their combinations are many. The mark itself without it. */
  partsOf?: (mark: string) => readonly string[]
  /** What should come out at least once, and for each field the points that can lead there. Null: any. */
  wanted?: ReadonlyArray<{ mark: string; may: ReadonlyArray<readonly Point[] | null> }>
  /** The mark of the case in which a missing or wrong value is tried. The first case without it. */
  quiet?: string
  /** No more cases than this, together with those of `others`. */
  most: number
  /** So many cases are added by the caller. */
  others: number
  /** No more questions to `decide` than this. */
  budget: number
}

/** Up to this many combinations all of them are taken. */
const ALL_UP_TO = 40
/** How many combinations are tried until something that is wanted comes out. */
const TRIES = 400

/** The input that a case stands for. A group of fields is there when one of its fields is. */
export function inputOf(fields: readonly Field[], points: readonly Point[]): JsonFields {
  const input: JsonFields = {}
  points.forEach(({ value }, index) => {
    if (value === MISSING) return
    const path = fields[index]!.path
    let place = input
    for (const name of path.slice(0, -1)) place = (place[name] ??= {}) as JsonFields
    place[path.at(-1)!] = value
  })
  return input
}

export function chooseCases(choice: Choice): Chosen {
  return new Chooser(choice).choose()
}

class Chooser {
  private readonly points: Point[][]
  private readonly known = new Map<string, string>()
  private readonly cases = new Map<string, Case>()
  private readonly bases = new Map<string, Case>()
  private readonly seen = new Set<string>()
  private readonly notes: string[] = []
  private readonly most: number
  private left: number
  private isFull = false

  private readonly choice: Choice

  constructor(choice: Choice) {
    this.choice = choice
    this.points = choice.points.map((all) => [...all])
    this.most = Math.max(1, choice.most - choice.others)
    this.left = choice.budget
  }

  choose(): Chosen {
    this.findBases()
    for (const base of this.bases.values()) this.take(base.points)
    for (const base of this.bases.values()) if (!this.isFull) this.alongEachField(base)
    if (!this.isFull) this.oneByOne()
    if (!this.isFull) this.combine()
    if (this.isFull) this.notes.push(`Not every case is here: this has more edges than fit into ${this.choice.most} cases.`)
    if (this.left <= 0) this.notes.push('This is so large that not every edge was looked for.')
    return { cases: [...this.cases.values()], notes: this.notes, isComplete: !this.isFull && this.left > 0, bases: this.bases, seen: this.seen }
  }

  private key = (points: readonly Point[]): string => JSON.stringify(points.map(({ value }) => (value === MISSING ? [] : value)))

  /** What comes out for these points. Null when enough was asked. */
  private markOf(points: readonly Point[]): string | null {
    const key = this.key(points)
    let mark = this.known.get(key)
    if (mark === undefined) {
      if (this.left-- <= 0) return null
      mark = this.choice.decide(inputOf(this.choice.fields, points))
      this.known.set(key, mark)
    }
    return mark
  }

  private take(points: readonly Point[]): void {
    const key = this.key(points)
    if (this.cases.has(key)) return
    if (this.cases.size >= this.most) return void (this.isFull = true)
    const mark = this.markOf(points)
    if (mark !== null) this.cases.set(key, { points: [...points], mark })
  }

  // --- 1. What can come out ---------------------------------------------------------------------------------------------------------

  /** The points on which a decision can depend, the usual ones first. */
  private fitting(index: number): Point[] {
    const order: Point['kind'][] = ['usual', 'choice', 'edge', 'missing']
    return this.points[index]!.filter(({ kind }) => order.includes(kind)).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
  }

  private findBases(): void {
    const note = (points: readonly Point[]): string | null => {
      const mark = this.markOf(points)
      if (mark === null) return mark
      const parts = this.choice.partsOf?.(mark) ?? [mark]
      if (parts.some((part) => !this.seen.has(part))) this.bases.set(mark, { points: [...points], mark })
      for (const part of parts) this.seen.add(part)
      return mark
    }
    const fitting = this.points.map((_, index) => this.fitting(index))
    const first = fitting.map((points, index) => points[0] ?? this.points[index]![0]!)
    note(first)
    for (const { mark, may } of this.choice.wanted ?? []) {
      if (this.seen.has(mark)) continue
      const from = may.map((points, index) => points ?? fitting[index]!)
      if (from.some((points) => points.length === 0)) continue
      for (const points of combinations(from, TRIES)) if (note(points) === null || this.seen.has(mark)) break
      if (this.bases.size > this.most) return
    }
    for (const points of combinations(fitting, TRIES)) if (note(points) === null) return
    let tries = 0
    for (const points of pairsOf(fitting, [])) if (note(points) === null || ++tries >= TRIES) return
  }

  // --- 2. The edges -----------------------------------------------------------------------------------------------------------------

  /** Where the decision changes between two neighbours, both of them are cases. */
  private alongEachField(base: Case): void {
    this.choice.fields.forEach(({ schema }, index) => {
      const at = (point: Point) => base.points.map((one, place) => (place === index ? point : one))
      const line = lineOf(schema, this.points[index]!.flatMap(({ value }) => (typeof value === 'string' ? [value] : [])))
      if (!line) {
        for (const point of this.fitting(index)) if (this.markOf(at(point)) !== base.mark) this.take(at(point))
        return
      }
      const unitsOf = ({ value }: Point) => (value === MISSING ? null : line.unitsOf(value))
      const sorted = this.fitting(index).filter((point) => unitsOf(point) !== null).sort((a, b) => (unitsOf(a)! < unitsOf(b)! ? -1 : 1))
      for (let here = 0; here + 1 < sorted.length && !this.isFull; here++) {
        let [low, high] = [sorted[here]!, sorted[here + 1]!]
        const [below, above] = [this.markOf(at(low)), this.markOf(at(high))]
        if (below === null || above === null || below === above) continue
        while (unitsOf(high)! - unitsOf(low)! > 1n) {
          const middle: Point = { value: line.at((unitsOf(low)! + unitsOf(high)!) / 2n), kind: 'edge', note: '' }
          const mark = this.markOf(at(middle))
          if (mark === null) return
          if (mark === below) low = { ...middle, note: 'the last value before the decision changes' }
          else high = { ...middle, note: 'the first value after the decision changes' }
        }
        this.take(at(low))
        this.take(at(high))
      }
    })
  }

  // --- 3. Missing and wrong -----------------------------------------------------------------------------------------------------------

  private oneByOne(): void {
    const [first] = this.bases.values()
    const base = this.bases.get(this.choice.quiet ?? '') ?? first
    if (!base) return
    this.points.forEach((points, index) => {
      for (const point of points) if (point.kind === 'wrong' || point.kind === 'missing' || point.kind === 'shape') this.take(base.points.map((one, place) => (place === index ? point : one)))
    })
  }

  // --- 4. Together --------------------------------------------------------------------------------------------------------------------

  private combine(): void {
    const from = this.points.map((_, index) => this.fitting(index).filter(({ kind }) => kind !== 'missing'))
    if (from.some((points) => points.length === 0)) return
    const count = from.reduce((product, points) => product * BigInt(points.length), 1n)
    if (count <= BigInt(ALL_UP_TO)) {
      for (const points of combinations(from, ALL_UP_TO)) this.take(points)
      return
    }
    const before = [...this.cases.values()].map(({ points }) => points)
    for (const points of pairsOf(from, before)) {
      this.take(points)
      if (this.isFull || this.left <= 0) break
    }
    this.notes.push(`${from.length} fields have ${count.toLocaleString('en')} combinations of these values. Not all of them are cases: ${this.isFull ? 'not even every pair of values is there' : 'every two values stand together in at least one case'}.`)
  }
}

/** The combinations in their order, the last field changing first. */
function* combinations(from: ReadonlyArray<readonly Point[]>, most: number): Generator<Point[]> {
  const at = from.map(() => 0)
  for (let count = 0; count < most; count++) {
    yield at.map((place, index) => from[index]![place]!)
    let index = at.length - 1
    while (index >= 0 && ++at[index]! >= from[index]!.length) at[index--] = 0
    if (index < 0) return
  }
}

/** Combinations in which every two points of two fields stand together at least once. `before`: combinations that are there already. */
export function* pairsOf(from: ReadonlyArray<readonly Point[]>, before: ReadonlyArray<readonly Point[]>): Generator<Point[]> {
  if (from.some((points) => points.length === 0)) return
  const numbers = from.map((points) => new Map(points.map((point, number) => [point.value, number])))
  // open[a][b] for fields a < b: for each pair of their points, whether it still has to stand somewhere
  const open = from.map((left, a) => from.map((right, b) => (a < b ? new Uint8Array(left.length * right.length).fill(1) : new Uint8Array(0))))
  let left = open.flat().reduce((sum, { length }) => sum + length, 0)
  const isOpen = (a: number, x: number, b: number, y: number): boolean => (a < b ? open[a]![b]![x * from[b]!.length + y] : open[b]![a]![y * from[a]!.length + x]) === 1
  const close = (row: readonly number[]) => {
    for (let a = 0; a < row.length; a++) {
      for (let b = a + 1; b < row.length; b++) {
        if (row[a]! < 0 || row[b]! < 0) continue
        const place = row[a]! * from[b]!.length + row[b]!
        if (open[a]![b]![place] === 1) {
          open[a]![b]![place] = 0
          left--
        }
      }
    }
  }
  for (const points of before) close(points.map(({ value }, index) => numbers[index]!.get(value) ?? -1))
  for (let a = 0; left > 0; ) {
    // the first pair that is still open starts a row, and each other field takes the point that closes the most
    let start: [a: number, x: number, b: number, y: number] | null = null
    for (; a < from.length && !start; ) {
      for (let b = a + 1; b < from.length && !start; b++) {
        const place = open[a]![b]!.indexOf(1)
        if (place >= 0) start = [a, Math.floor(place / from[b]!.length), b, place % from[b]!.length]
      }
      if (!start) a++
    }
    if (!start) return
    const row = from.map(() => -1)
    row[start[0]] = start[1]
    row[start[2]] = start[3]
    from.forEach((points, field) => {
      if (row[field] !== -1) return
      let [best, most] = [0, -1]
      for (let point = 0; point < points.length; point++) {
        const closes = row.reduce((sum, other, at) => sum + (other >= 0 && isOpen(field, point, at, other) ? 1 : 0), 0)
        if (closes > most) [best, most] = [point, closes]
      }
      row[field] = best
    })
    close(row)
    yield row.map((point, field) => from[field]![point]!)
  }
}
