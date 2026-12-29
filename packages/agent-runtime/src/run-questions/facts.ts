/**
 * What the tools of a question about runs have found (OBS-6): each number, time, run and release is a fact with a mark such as `{f4}` and the filter that
 * finds its runs. The model writes the mark and never the number, so a number in an answer is always one that a tool has read, and a person can open it.
 */
import type { Decimal } from '../contracts/json.ts'

/** The fields of the filter of the page "Runs", as they stand in its address. */
export type FilterWords = Readonly<Record<string, string>>

interface Of<Kind extends string, Value> {
  /** `f4`. */
  id: string
  kind: Kind
  value: Value
  /** The runs that it is about. Of a run: those among which it was found. */
  filter: FilterWords
}
export type Fact =
  /** Of runs: the filter finds so many. */
  | Of<'count', number>
  /** Of a tool or a model, in these runs. */
  | Of<'calls', number>
  /** Of 1. */
  | Of<'share', number>
  /** Of work, in milliseconds. */
  | Of<'ms', number>
  | Of<'usd', Decimal>
  /** So many times as much, or so many calls in a run. */
  | Of<'times', number>
  /** Of the area: `2026-12-25`. */
  | Of<'day', string>
  /** In UTC. */
  | Of<'moment', string>
  /** The id. Its name can hold the words of a case, so the model never gets it, and a person sees it by their rights of that moment. */
  | Of<'run', string>
  /** The id, with the title of the package and the version. */
  | (Of<'release', string> & { name: string })
export type FactKind = Fact['kind']
type Without<T> = T extends Fact ? Omit<T, 'id'> : never
export type NewFact = Without<Fact>

export const FACT_MARK = /\{(f\d{1,4})\}/g

const rounded = (value: number, digits: number): string => value.toLocaleString('en-US', { maximumFractionDigits: digits, useGrouping: false })

/** `3.1 s`, `4.5 min`: for the model, which writes the mark in its place. */
export function lengthWords(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 120_000) return `${rounded(ms / 1000, 1)} s`
  if (ms < 7_200_000) return `${rounded(ms / 60_000, 1)} min`
  return ms < 172_800_000 ? `${rounded(ms / 3_600_000, 1)} h` : `${rounded(ms / 86_400_000, 1)} days`
}

const formats = new Map<string, Intl.DateTimeFormat>()
const formatIn = (timeZone: string, isDay: boolean): Intl.DateTimeFormat => {
  const key = `${isDay} ${timeZone}`
  const known = formats.get(key) ?? new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', ...(!isDay && { hour: '2-digit', minute: '2-digit' }) })
  formats.set(key, known)
  return known
}
export const dayWords = (day: string): string => formatIn('UTC', true).format(Date.parse(day))
export const momentWords = (at: Date, timeZone: string): string => formatIn(timeZone, false).format(at)

function said(fact: NewFact, timeZone: string): string {
  switch (fact.kind) {
    case 'count': case 'calls': return String(fact.value)
    case 'share': return `${rounded(fact.value * 100, fact.value < 0.1 ? 1 : 0)} %`
    case 'ms': return lengthWords(fact.value)
    case 'usd': return `${rounded(Number(fact.value), Number(fact.value) < 0.01 ? 6 : Number(fact.value) < 1 ? 4 : 2)} USD`
    case 'times': return rounded(fact.value, 1)
    case 'day': return dayWords(fact.value)
    case 'moment': return momentWords(new Date(fact.value), timeZone)
    case 'run': return 'a run'
    case 'release': return fact.name
  }
}

/** Those of one question, in the order in which they were found. */
export class Facts {
  private readonly byKey = new Map<string, string>()
  private readonly byId = new Map<string, Fact>()

  /** `before`: what was found until now, by this program or another one. */
  constructor(
    private readonly timeZone: string,
    before: readonly Fact[] = [],
  ) {
    for (const fact of before) this.keep(fact)
  }

  private keep({ id, ...rest }: Fact): void {
    this.byId.set(id, { id, ...rest } as Fact)
    this.byKey.set(JSON.stringify(rest), id)
  }

  /** `{f4}=14.2 s`: the mark, and what the model has to know to choose its words. The same fact has one mark. */
  mark(fact: NewFact): string {
    const known = this.byKey.get(JSON.stringify(fact))
    const id = known ?? `f${this.byId.size + 1}`
    if (known === undefined) this.keep({ id, ...fact } as Fact)
    return `{${id}}=${said(fact, this.timeZone)}`
  }

  get(id: string): Fact | undefined {
    return this.byId.get(id)
  }

  all(): Fact[] {
    return [...this.byId.values()]
  }

  /** As the model knows it, for the next question of the same person. */
  words(fact: Fact): string {
    return said(fact, this.timeZone)
  }
}
