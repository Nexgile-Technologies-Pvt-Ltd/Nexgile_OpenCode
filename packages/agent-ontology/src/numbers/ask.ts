/**
 * What is asked to work out a number that lies in several sources (#2462): one question for each table in whose rows something is added up. Each of them counts
 * every row of its table once, and only the results come together (`work-out.ts`).
 *
 * Whoever answers such a question asks in the name of the person: it is an ordinary question over the map, with their rows and their columns, their limits and
 * the record. Nothing here knows a source, and nothing here holds a row.
 */
import type { Expr, Share } from '@nexgile/agent-spec/expr'
import { daysOfPart, partsOf } from '@nexgile/agent-spec/meanings'
import type { AcrossNumber, ChosenRows, DaySpan, DaySplit, FieldAt, LevelOf, NumberPart, Step, WantedOf } from '@nexgile/agent-spec/meanings'
import type { Rates } from '@nexgile/agent-spec/schema'

/** By what the rows of a table are put into groups. */
export type PartKey =
  /** A field, as a text. Null: the row leads to nothing, or nothing stands there. */
  | { by: 'field'; field: FieldAt; isOfRate?: undefined }
  /** Of groups that lie in groups, the one of a level. Null: as above. */
  | { by: 'level'; field: FieldAt; level: LevelOf; isOfRate?: undefined }
  /** The year, the month or another span in which the day of the row lies, in the words of an answer: `2026`, `2026-Q4`, `2026-10`, `2026-W41`, `2026-10-05`. */
  | { by: DaySplit; field: FieldAt; /** Only so that each amount finds the rate of its day. Nobody has asked for lines of these days. */ isOfRate?: true }

/** `sum`, `count`, `count_different`, `min`, `max`, or the value at a place of all. An average is asked as a sum and a count, so that it can be put together again. */
export interface PartCall { name: 'sum' | 'count' | 'count_different' | 'min' | 'max' | 'percentile'; args: readonly Expr[]; /** One half of an average. */ isOfAverage?: true; /** At which place. */ share?: Share }

export interface PartQuestion {
  /** The object through whose rows it goes. In its expressions a column is `[object, field]`, or `[object, field, '2']` of the group two levels above that row. */
  object: string
  /** Only those of its rows that stand for this thing, of which the object is a part: each thing once, in the row that the map names (`moved_to` and `first_by`). What is asked about a row is asked about that one. */
  once?: string
  /** The ways to the other objects that it needs. Each row leads to one row there, or to none, and stays in both cases. */
  ways: ReadonlyMap<string, readonly Step[]>
  where: Expr | null
  /** Only rows of these days: of one of the spans. */
  days: { of: FieldAt; spans: readonly DaySpan[] } | null
  /** Only rows that lead to a row of an object to which rows of other tables belong, or none. Each of them has to hold. */
  chosen?: readonly Pick<ChosenRows, 'at' | 'choice'>[]
  keys: readonly PartKey[]
  calls: readonly PartCall[]
  /**
   * Not the value at the place, but all of them: its only call is a `percentile`, and it gives a line for each value, with the value behind the keys and with how many rows have it. Amounts in several
   * currencies have no place among each other before each of them has been changed.
   */
  isOfValues?: true
}
/** One group: a text for each key and each call. Without keys there is one line, also over no rows. */
export interface PartLine { keys: readonly (string | null)[]; values: readonly (string | null)[] }

/** The rates of these currencies, in the name of the person too. `from`: no rate that began before this day. */
export interface RatesQuestion { object: string; rates: Rates; where: Expr | null; currencies: readonly string[]; from: string | null; to: string }
export interface RateLine { currency: string; since: string; rate: string }

export interface Ask {
  /** The day on which somebody asks, by the clock of the sources. */
  readonly today: string
  part(question: PartQuestion): Promise<readonly PartLine[]>
  rates(question: RatesQuestion): Promise<readonly RateLine[]>
  /** The first day that stands in this column, among the rows of the person: `2026-01-02`. Null: there is no row with a day. */
  firstDay(at: FieldAt): Promise<string | null>
}

/** Why there is no number, in words for whoever asked. It is never a number that is nearly right. */
export class NoNumber extends Error {
  override readonly name = 'NoNumber'
  /** `too_much`: with less in one question there would be one. `isOfRows`: the words hold a value of a row, such as a currency, so they are only for whoever may see the rows. */
  constructor(message: string, readonly why: 'not_possible' | 'too_much' = 'not_possible', readonly isOfRows = false) {
    super(message)
  }
}

const and = (all: readonly (Expr | null | undefined)[]): Expr | null =>
  all.reduce<Expr | null>((left, right) => (!right ? left : left === null ? right : { kind: 'logic', op: 'and', left, right, from: 0, to: 0 }), null)

/** The question for one sum, without what it takes to change currencies. */
export function questionFor(number: AcrossNumber, part: NumberPart, wanted: WantedOf, today: string): Omit<PartQuestion, 'calls'> {
  const ways = new Map(part.ways)
  const lead = (more: ReadonlyMap<string, readonly Step[]> | undefined): void => { for (const [object, way] of more ?? []) if (object !== part.object) ways.set(object, way) }
  for (const split of wanted.splits) lead(new Map([[split.object, split.ways.get(part.name)!]]))
  lead(wanted.where?.ways.get(part.name))
  for (const { at, ways: own } of wanted.chosen ?? []) lead(new Map([[at.object, own.get(part.name)!]]))
  const needsDay = wanted.day !== null || wanted.days !== null
  if (needsDay && number.noDays !== null) throw new NoNumber(number.noDays)
  // the days of one would count beside those of the other, and somebody who ordered in both twice or once
  if (part.looksBack !== undefined && (wanted.days?.length ?? 0) > 1) throw new NoNumber(`A number that looks back ${part.looksBack} is asked for one day at a time.`)
  const spans = daysOfPart(part, wanted.days, today)
  return {
    object: part.object, ...(part.once !== undefined && { once: part.once }), ways,
    where: and([part.where, wanted.where?.expr, wanted.known ? number.known.get(part.name) : null]),
    days: spans === null ? null : { of: part.day!, spans },
    ...(wanted.chosen && { chosen: wanted.chosen.map(({ at, choice }) => ({ at, choice })) }),
    keys: [...wanted.splits.map(({ object, field, over, by, level }): PartKey => { const at = { object, field, ...(over !== undefined && { over }) }; return level ? { by: 'level', field: at, level } : { by: by ?? 'field', field: at } }), ...(wanted.day === null ? [] : [{ by: wanted.day, field: part.day! }])],
  }
}

/**
 * The same question with these keys, and with no other condition than those on its own columns and its days. So at least the same rows count, and its source can answer alone: what other tables say
 * about its rows often lies in another source, and then each row of a large table would have to come. Only for what does no harm with a row too many.
 */
export function ofOwnRows({ object, ways, where, days }: Omit<PartQuestion, 'calls'>, keys: readonly PartKey[], calls: readonly PartCall[]): PartQuestion {
  const everyOf = (expr: Expr | null): Expr[] => (expr === null ? [] : expr.kind === 'logic' && expr.op === 'and' ? [...everyOf(expr.left), ...everyOf(expr.right)] : [expr])
  const isOwn = (expr: Expr): boolean => [...partsOf(expr)].every((one) => one.kind !== 'reference' || (one.reference as { path: string[] }).path[0] === object)
  const needed = new Set([...keys.map(({ field }) => field.object), ...(days === null ? [] : [days.of.object])])
  return { object, ways: new Map([...ways].filter(([to]) => needed.has(to))), where: and(everyOf(where).filter(isOwn)), days, keys, calls }
}

const AT = { from: 0, to: 0 } as const
/** A row without a value is in no average: one of its columns is empty, or something is divided by zero in it. */
function hasValue(value: Expr): Expr[] {
  const all = [...partsOf(value)]
  const columns = new Map(all.flatMap((one) => (one.kind === 'reference' && 'path' in one.reference ? [[one.reference.path.join('\n'), one] as const] : [])))
  return [
    ...[...columns.values()].map((one): Expr => ({ kind: 'not', of: { kind: 'call', name: 'is_missing', args: [one], ...AT }, ...AT })),
    ...all.flatMap((one): Expr[] => (one.kind === 'math' && one.op === '/' && one.right.kind !== 'literal' ? [{ kind: 'compare', op: '!=', left: one.right, right: { kind: 'literal', type: 'whole', value: '0', ...AT }, ...AT }] : [])),
  ]
}

/** The functions of a sum as they are asked, and how their values become those of the formula. */
export function callsFor(part: NumberPart): { calls: PartCall[]; of: Array<{ call: number; is: 'value' | 'average'; currency: NumberPart['changed'][number] }> } {
  const calls: PartCall[] = []
  const of = part.calls.map(({ name, args, share }, index) => {
    const call = calls.length
    const [value, only] = args
    if (name === 'average') calls.push({ name: 'sum', args, isOfAverage: true }, { name: 'count', args: [and([only, ...hasValue(value!)])!], isOfAverage: true })
    else calls.push({ name: name as PartCall['name'], args, ...(share && { share }) })
    return { call, is: name === 'average' ? ('average' as const) : ('value' as const), currency: part.changed[index]! }
  })
  return { calls, of }
}
