/** Made-up nights for the tests of the page of numbers, the comparison and the gate (MSR-4). */
import { depthNumber, type Evidence } from '../../specs-depth/count.ts'
import { pack } from '../../specs-depth/nights/pack.ts'
import type { CountedProduct, Night, NightNumber } from '../../specs-depth/nights/shape.ts'
import { TITLES } from '../../specs-depth/run/state.ts'
import { RUN_PARTS } from '../../specs-depth/shape.ts'
import { NUMBER_IDS, NUMBERS, type NumberId, type Target } from '../../specs-depth/targets.ts'

/** What counts and among how many, for the invoice product and for the shop. */
export type Amounts = Partial<Record<NumberId, readonly [invoice: readonly [number, number | null], shop: readonly [number, number | null]] | null>>

/** A night on which every target is met. */
const GOOD: Required<Amounts> = {
  pages: [[23, null], [42, null]],
  requirements: [[70, null], [200, null]],
  criteria: [[658, null], [1880, null]],
  criteriaPerRequirement: [[658, 70], [1880, 200]],
  criteriaForErrors: [[230, 658], [620, 1880]],
  criteriaForLimits: [[120, 658], [340, 1880]],
  openQuestions: [[9, null], [14, null]],
  comments: [[6, null], [21, null]],
  criteriaWithSource: [[640, 658], [1850, 1880]],
  sameNames: [[0, 23], [0, 42]],
  customerNames: [[24, 24], [50, 50]],
  requestsWithoutResult: [[0, 6], [0, 4]],
  cost: [[1.1, null], [6.2, null]],
  time: [[8, null], [52, null]],
  casesAnswered: [[480, 500], [960, 1000]],
  casesSettled: [[490, 500], [980, 1000]],
  mistakesFound: [[18, 20], [19, 20]],
  unsupported: [[1, 80], [1, 120]],
  guessedAsFact: [[1, 80], [0, 120]],
  wrongStatements: [[1, null], [2, null]],
}
const KEYS: readonly CountedProduct[] = ['invoice', 'shop']

const sentencesOf = (id: NumberId, amounts: NonNullable<Required<Amounts>[NumberId]>): Evidence[] =>
  KEYS.flatMap((run, r) => {
    const [n, of] = amounts[r]!
    if (NUMBERS[id].unit === 'usd' || NUMBERS[id].unit === 'minutes') return [{ counts: true, words: 'Get started', run }]
    return Array.from({ length: Math.min(40, Math.ceil(of ?? n)) }, (_, i): Evidence => ({
      counts: i < n,
      words: id === 'mistakesFound' ? `The reminder of ${run} ignores holidays, mistake ${r * 100 + i + 1}` : `WHEN the ${run} has case ${i + 1} THEN THE system SHALL answer it`,
      run,
      pageName: i % 2 ? 'Reminders' : 'Refunds',
      line: 10 + i,
      id: id === 'mistakesFound' ? String(r * 100 + i + 1) : `${r + 1}.${i + 1}`,
      ...(i < n ? { why: 'a criterion answers it', restsOn: { where: 'handbook/09-paying.md', words: `Pay by invoice within 14 days <b>${i}</b>` } } : { why: 'nothing says it' }),
      ...(id === 'mistakesFound' ? { planted: { sources: [{ where: 'handbook.md, line 9', words: 'The reminder comes <b>after three</b> days' }], on: 'Reminders and deputies', ...(i < n ? {} : { pages: ['Approval reminders', 'Refunds'] }) } } : {}),
    }))
  })

export interface NightOptions extends Partial<Omit<Night, 'numbers' | 'evidence'>> {
  at: string
  amounts?: Amounts
  targets?: readonly Target[]
  /** Numbers that the run did not know yet */
  unknown?: readonly NumberId[]
}

export function madeUpNight({ at, amounts = {}, targets, unknown = [], ...more }: NightOptions): Night {
  const of = { ...GOOD, ...amounts }
  const ids = NUMBER_IDS.filter((id) => !unknown.includes(id))
  const number = (id: NumberId): NightNumber => {
    const parts = of[id]
    const isShop = id === 'cost' || id === 'time'
    const made = parts
      ? depthNumber(id, KEYS.map((run, r) => ({ run, n: parts[r]![0], of: parts[r]![1] })).slice(isShop ? 1 : 0), [], targets ? { targets } : {})
      : depthNumber(id, [], [], { why: 'not judged: no second model was asked', ...(targets ? { targets } : {}) })
    const { id: _id, title: _title, meaning: _meaning, by: _by, evidence: _evidence, ...rest } = made
    return rest
  }
  return {
    format: 1,
    id: `${at.replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-0000`,
    at,
    by: 'night',
    commit: 'abc1234def',
    model: 'deepseek-flash',
    judge: 'deepseek-flash',
    switches: ['specs.full_depth'],
    usd: 7.8,
    judgeUsd: 0.6,
    parts: RUN_PARTS.map((part, i) => ({ part, title: TITLES[part], state: 'finished', at: null, why: null, code: null, made: ['6 pages', '42 pages', '9 places', '24 criteria'][i]!, usd: [1.1, 6.2, 0.3, 0.2][i]!, minutes: [8, 52, 3, 4][i]! })),
    products: KEYS.map((key, r) => ({ key, part: r === 0 ? 'change' : 'existing', product: key, pages: of.pages![r]![0], requirements: of.requirements![r]![0], criteria: of.criteria![r]![0], usd: 1, minutes: 1 })),
    numbers: Object.fromEntries(ids.map((id) => [id, number(id)])),
    since: null,
    evidence: pack(Object.fromEntries(ids.map((id) => [id, of[id] ? sentencesOf(id, of[id]) : []]))),
    ...more,
  }
}

/** So many nights in a row, the last one on 30 January 2027 at 02:14. */
export const manyNights = (count: number, each: (i: number) => Omit<NightOptions, 'at'> = () => ({})): Night[] =>
  Array.from({ length: count }, (_, i) => madeUpNight({ at: new Date(Date.parse('2027-01-30T02:14:00.000Z') - (count - 1 - i) * 86_400_000).toISOString(), ...each(i) }))
