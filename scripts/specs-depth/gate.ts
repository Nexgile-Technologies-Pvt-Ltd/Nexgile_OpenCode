/**
 * Whether a release waits for a person (MSR-4): when a number of Specs fell below its target, or lost more than 15 percent of
 * itself since the last release. Then somebody looks, and writes one sentence why it is all right. The gate reads the last run
 * and starts none.
 */
import { sayEven, sayValue } from './say.ts'
import { changeOf, WORSE_THAN, type Change } from './nights/change.ts'
import { brokenParts, type Night } from './nights/shape.ts'
import { NUMBERS, TARGETS, type NumberId } from './targets.ts'

/** A run that is older says little about what is released */
export const OLD_AFTER_DAYS = 7
const DAY_MS = 86_400_000

/** The numbers that a release is judged by: those with a promise, and what a customer would read as wrong. */
export const JUDGED: readonly NumberId[] = [...TARGETS.map((t) => t.number), 'wrongStatements', 'criteriaWithSource']

export interface GateInput {
  /** The newest run, or null when there is none */
  last: Night | null
  /** The run that the last release went out with, or null when there was no release since the first run */
  before: Night | null
  /** Whether runs are made at all: without a key for a model nobody can make one, and that is no news about a release */
  isMeasured: boolean
  /** One sentence of a person, why it is all right */
  because?: string
  now: number
}

export interface Verdict {
  /** `waits`: a person has to write a sentence. `accepted`: somebody did. `not measured`: nothing could fall. */
  state: 'passes' | 'waits' | 'accepted' | 'not measured'
  /** What fell, each in one sentence with numbers and no words of a page */
  problems: string[]
  /** What does not stop it and is worth knowing */
  notes: string[]
  changes: Change[]
}

/** A sentence is more than "ok". */
export const isSentence = (text: string): boolean => (text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) >= 4

/** It lost more than a release may, whether by chance or not. */
const isLoss = ({ id, by }: Change): boolean => by !== null && (NUMBERS[id].better === 'more' ? -by : by) > WORSE_THAN
/** Money and time are judged as they are: a bill that grew by a fifth is one, by chance or not. */
const isStrict = (id: NumberId): boolean => NUMBERS[id].unit === 'usd' || NUMBERS[id].unit === 'minutes'

const percent = (by: number): string => `${Math.round(Math.abs(by) * 100)} percent`

function saysChange(c: Change, unit: Parameters<typeof sayValue>[0]['unit']): string {
  const [from, to] = [c.from, c.to].map((value) => sayValue({ unit, value }))
  if (c.fell) return `${NUMBERS[c.id].title}: ${to}, below the target that it met at the last release (${from})`
  const even = sayEven(c, unit)
  return `${NUMBERS[c.id].title}: ${to}, it was ${from} at the last release${even ? `; ${even}` : ''}${c.by !== null && Number.isFinite(c.by) ? `, ${percent(c.by)} worse` : ''}`
}

export function judgeRelease({ last, before, isMeasured, because, now }: GateInput): Verdict {
  const problems: string[] = []
  const notes: string[] = []
  const changes: Change[] = []
  if (!last) {
    if (!isMeasured) return { state: 'not measured', problems, notes: ['No key for a model is set, so no run was made, and no number could fall.'], changes }
    problems.push('There is no run, so nobody knows how deep and how right the agent writes now')
  } else {
    const broken = brokenParts(last)
    if (broken.length > 0) problems.push(`The last run did not come to its end: ${broken.join('; ')}`)
    const days = Math.floor((now - Date.parse(last.at)) / DAY_MS)
    if (days > OLD_AFTER_DAYS) (isMeasured ? problems : notes).push(`The last run is ${days} days old`)
    for (const id of JUDGED) {
      const [a, b] = [before?.numbers[id], last.numbers[id]]
      const { title } = NUMBERS[id]
      if (b?.value === null || b === undefined) {
        // a number that was never there cannot be missing
        if (a && a.value !== null) problems.push(`${title}: it is missing in the last run (${b?.why ?? 'it was not counted'})`)
        else if (!before) notes.push(`${title}: ${b?.why ?? 'it was not counted'}`)
        continue
      }
      if (!before) {
        // nothing fell where nothing was known before
        if (b.target?.met === false) notes.push(`${title}: ${sayValue(b)}, and the target is ${b.target.words}`)
        continue
      }
      const change = changeOf(id, a, b)
      changes.push(change)
      if (change.way === 'worse' || (isStrict(id) && isLoss(change))) problems.push(saysChange(change, b.unit))
      else if (isLoss(change)) notes.push(`${saysChange(change, b.unit)}, but two runs of one program are that far apart by chance`)
      else if (b.target?.met === false) notes.push(`${title}: ${sayValue(b)}, still not at its target (${b.target.words})`)
    }
    if (!before) notes.push('No earlier release has a run, so there is nothing that these numbers could have fallen from.')
  }
  const isAccepted = because !== undefined && isSentence(because)
  return { state: problems.length === 0 ? 'passes' : isAccepted ? 'accepted' : 'waits', problems, notes, changes }
}

/** The run that was the newest when something was released. */
export const nightOf = (nights: readonly Night[], releasedAt: string): Night | null =>
  nights.filter((n) => n.note === undefined && Date.parse(n.at) <= Date.parse(releasedAt)).toSorted((a, b) => (a.at < b.at ? 1 : -1))[0] ?? null
