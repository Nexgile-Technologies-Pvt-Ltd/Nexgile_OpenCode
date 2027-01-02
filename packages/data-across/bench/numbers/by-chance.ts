/**
 * Numbers of the map made by chance, and questions about them, for a test that asks them over real connections. Each value is held against the count by hand (`counted-by-hand.ts`), which shares no
 * code with the product. What the map takes and refuses, and by which fields a number can be split, is tried with many more of them in `src/numbers/__tests__/by-hand.test.ts`.
 */
import type { MapEntries } from '@nexgile/agent-spec/asked'
import { checkAcross, type MapForNumbers, splitsOf } from '@nexgile/agent-spec/meanings'
import { dice } from '../plan/world.ts'
import { aroundItsEnd, ByHand, conditionBy, mapWith, moneyBy, NotPossible, numberBy, numbersIn, rowsBy, shownField, togetherOf, type Wanted, whereText, type Written } from './counted-by-hand.ts'

/** No question here needs to know which day it is. */
export const NUMBERS_TODAY = '2026-12-31'

/** Words that differ from another one in capitals alone. */
const OTHER_WORDS: Readonly<Record<string, string>> = { west: 'East', Open: 'Opened', DE: 'DEU', kern: 'Kernig', lamp: 'Lampe' }
function withOtherWords<T>(value: T): T {
  if (typeof value === 'string') return (OTHER_WORDS[value] ?? value) as T
  if (Array.isArray(value)) return value.map(withOtherWords) as T
  return value !== null && typeof value === 'object' ? (Object.fromEntries(Object.entries(value).map(([name, one]) => [name, withOtherWords(one)])) as T) : value
}

type Rows = Readonly<Record<string, ReadonlyArray<ReadonlyArray<string | null>>>>
export interface NumberAsked {
  /** With the definition of the number behind it. */
  about: string
  text: string
  number: Written
  isByMonths: boolean
  /** Null: there is no number, because an amount has no rate. */
  byHand: ReturnType<ByHand['count']> | null
  /** The same with one line for texts that differ only in capitals. An answer that says it has put them together is held against it. */
  together: ReturnType<ByHand['count']> | null
}
export type NumberAnswer = { lines: ReadonlyArray<ReadonlyArray<string | null>>; notes: readonly string[] } | { why: string }

export class NumbersByChance {
  readonly written: Written[] = []
  /** Of each table, by the name that it has in the bench. */
  readonly rows: ReturnType<typeof rowsBy>
  /** How many lines and questions of each kind there were. */
  readonly tally: Record<string, number> = {}
  readonly wrong: unknown[] = []
  private readonly roll: ReturnType<typeof dice>
  private readonly all = new Map<string, Written>()
  private readonly words: <T>(value: T) => T

  /** `ignoresCase`: `Open` and `open` are one word in some of the sources, and the count by hand holds every letter, so no two words may differ in capitals alone. */
  constructor(private readonly seed: number, private readonly size: number, private readonly ignoresCase = false) {
    this.words = ignoresCase ? withOtherWords : (value) => value
    this.roll = dice(seed * 7_919)
    this.rows = this.words(rowsBy(seed, this.roll, 60))
    const depths = new Map<string, number>()
    for (let at = 0; this.written.length < size; at++) {
      const before = this.written.slice(-12).filter(({ id }) => depths.get(id)! < 2)
      const number = this.words(this.roll.chance(0.25) ? moneyBy(this.roll, `n-${at}`, before) : numberBy(this.roll, `n-${at}`, before))
      if (checkAcross(number.id, mapWith([...this.written, number]) as unknown as MapForNumbers).number === null) continue
      this.written.push(number)
      this.all.set(number.id, number)
      depths.set(number.id, Math.max(0, ...numbersIn(number.formula).map((id) => depths.get(id)! + 1)))
    }
  }

  map(): MapEntries { return mapWith(this.written) }

  /** The same numbers, and nothing asked yet. */
  again(): NumbersByChance { return new NumbersByChance(this.seed, this.size, this.ignoresCase) }

  /** What somebody asks about each number: whole, by a field or two, with a condition, of some days, and by months. `rows`: as the sources have them. */
  questions(rows: Rows): NumberAsked[] {
    const { roll, all } = this
    const map = this.map() as unknown as MapForNumbers
    const hand = new ByHand(all, rows as never, NUMBERS_TODAY)
    const looksBack = ({ back, formula }: Written): boolean => back !== null || numbersIn(formula).some((id) => looksBack(all.get(id)!))
    const whereBy = (fields: Wanted['by']): Wanted['where'] => { for (;;) { const one = this.words(conditionBy(roll, fields, 9)); if (one.is === 'compared' || one.is === 'missing') return one } }
    const wanted: Array<[Written, Wanted]> = []
    for (const number of this.written) {
      const whole: Wanted = { by: [], where: null, span: null, months: false }
      // without days it counts back from today
      if (!looksBack(number)) wanted.push([number, whole])
      const words = hand.splitsOf(number.id).filter(({ kind }) => kind === 'text' || kind === 'flag' || kind === 'whole')
      const days = roll.one([{ from: '2026-01-01', to: '2026-12-31' }, { from: '2026-06-01', to: '2026-10-31' }, { from: '2026-12-01', to: '2026-12-31' }])
      const isOfDays = splitsOf(map, checkAcross(number.id, map).number!).days.isPossible
      if (words.length > 0 && (isOfDays || !looksBack(number))) {
        const first = roll.one(words)
        const beside = words.filter((field) => shownField(field).from === shownField(first).from)
        wanted.push([number, { ...whole, by: roll.chance(0.5) ? [first] : roll.some(beside, 2), ...(roll.chance(0.5) && { where: whereBy(beside) }), ...(looksBack(number) && { span: days }) }])
      }
      if (isOfDays) wanted.push([number, { ...whole, span: days }], [number, { ...whole, span: days, months: true }], ...(number.back === null ? [] : [[number, { ...whole, span: aroundItsEnd(roll, number.back) }] as [Written, Wanted]]))
    }
    return wanted.map(([number, one]) => {
      const text = textOf(number, one)
      const counted = (isTogether: boolean) => { try { return hand.count(number.id, one, isTogether) } catch (error) { if (error instanceof NotPossible) return null; throw error } }
      return { text, about: `${text}  ${JSON.stringify(map.numbers[number.id], ['object', 'thing', 'formula', 'where', 'day', 'looks_back', 'rates'])}`, number, isByMonths: one.months, byHand: counted(false), together: counted(true) }
    })
  }

  private count(what: string): void { this.tally[what] = (this.tally[what] ?? 0) + 1 }

  /** Holds an answer against the count by hand. What is not the same stands in `wrong` then. */
  hold({ about, number, isByMonths, byHand, together }: NumberAsked, answer: NumberAnswer): void {
    if ('why' in answer) {
      // an amount without a rate gives no number, and never one that is too small
      if (byHand === null) this.count('without a rate')
      else if (isByMonths && /These numbers are made of \d+ sums together|This question needs \d+ parts, and one question may have \d+\./.test(answer.why)) this.count('too many sums')
      else this.wrong.push({ about, why: answer.why })
      return
    }
    const { lines, notes } = answer
    this.count('asked')
    if (byHand === null) { this.wrong.push({ about, why: 'there is no rate for an amount, and it gives a number', got: lines.slice(0, 3) }); return }
    const isTogether = notes.some((note) => note.endsWith(', and each of them is in one line with the others here.'))
    if (isTogether) this.count('with several ways of writing in one line')
    const counted = isTogether ? together! : byHand
    const got = new Map(lines.map((line) => [JSON.stringify(line.slice(0, -1).map((key) => (isTogether ? togetherOf(key) : key))), line.at(-1)!]))
    if (got.size < lines.length) { this.wrong.push({ about, why: 'two lines are one', got: lines.slice(0, 6), notes }); return }
    for (const key of new Set([...got.keys(), ...counted.keys()])) {
      const [value, right] = [got.get(key), counted.get(key)]
      // a source that has nothing of that time yet does not count for 0
      if (value === null && notes.some((note) => note.includes('because one of its sources has nothing of that time yet'))) { this.count('not begun'); continue }
      if (!isSame(value, right, number.isMoney ? 0.005001 : 0.000051)) { this.wrong.push({ about, key, got: value, byHand: right, notes }); return }
      this.count(Number(value ?? 0) === 0 ? 'lines with 0 or none' : 'lines with a value')
    }
  }
}

/** A line that is not there says the same as one with 0 or with nothing. */
function isSame(value: string | null | undefined, right: number | null | undefined, nearly: number): boolean {
  if (right === undefined || value === undefined) return Number(value ?? 0) === 0 && (right ?? 0) === 0
  if (value === null || right === null) return value === null && right === null
  return Math.abs(Number(value) - right) <= nearly + 1e-9 * Math.abs(right)
}

function textOf(number: Written, { by, where, span, months }: Wanted): string {
  const keys = by.map((field) => shownField(field).name)
  const froms = [...new Set([...by, ...(where && 'field' in where ? [where.field] : [])].map((field) => shownField(field).from))]
  const conditions = [...(where ? [whereText(where)] : []), ...(span ? [`during('${span.from} to ${span.to}')`] : [])]
  const shown = [...keys, ...(months ? ["date_trunc('month')"] : [])]
  return `SELECT ${[...shown, number.id.replaceAll('-', '_')].join(', ')}${froms.length > 0 ? ` FROM ${froms[0]}` : ''}${conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''}${shown.length > 0 ? ` GROUP BY ${shown.map((_, at) => at + 1).join(', ')}` : ''}`
}
