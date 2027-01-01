/**
 * What a repair is proved by (SCN-5): a number before it and the same number after it. A thread that repairs a slow place, code without a test or a barrier is
 * offered the tool `measure`. The number is never taken from the agent's words. A program reads it from what another program said in the thread's chat:
 *
 * - `command`: a test or a script that the agent ran printed `MEASURED <number> <unit>`; its last such line counts, with the command and whether it ended well.
 * - `coverage`: a file that a coverage tool wrote in the thread's folder (`coverage.ts`).
 * - `page`: the answer of `browser_tool check-accessibility` (axe-core) about the page that was open.
 * - `checks`: whether the last run of the tests or of the build ended well: red before a repair and green after it, or green both times where only code went.
 *
 * What cannot be measured is said with what was missing (`missing`): the program does not build, no test runs, the page wants a sign-in.
 *
 * Pure and browser-safe: the runner makes them, the platform keeps them, the page shows them.
 */
import { z } from 'zod'
import { redactSecretsInText } from '../utils/redaction.ts'

export const MEASURE_UNITS = ['questions', 'requests', 'rounds', 'rows', 'kilobytes', 'milliseconds', 'percent', 'barriers', 'lines'] as const
export type MeasureUnit = (typeof MEASURE_UNITS)[number]
export const MEASURE_WAYS = ['command', 'coverage', 'page', 'checks'] as const
export type MeasureWay = (typeof MEASURE_WAYS)[number]
export const MEASURE_MOMENTS = ['before', 'after'] as const
export type MeasureMoment = (typeof MEASURE_MOMENTS)[number]

export const MEASURE_LIMITS = { by: 300, of: 200, missing: 300, /** Of one thread. */ kept: 40, findings: 20 } as const
const L = MEASURE_LIMITS

export interface Measurement {
  /** Which of the thread's findings, from 1. */
  finding: number
  moment: MeasureMoment
  way: MeasureWay
  /** Null: it could not be measured (`missing`), or the way counts nothing (`checks`). */
  value: number | null
  unit: MeasureUnit | null
  /** What was counted: "one page of 50 orders". */
  of: string | null
  /** The command, the coverage file or the page, as it was run or read. */
  by: string | null
  /** The command ended without an error; null for a file and a page, and for what could not be measured. */
  passed: boolean | null
  missing: string | null
  at: string
}

/** As a runner's event and the platform's rows hold it. */
export const measurementSchema = z.object({
  finding: z.number().int().min(1).max(L.findings),
  moment: z.enum(MEASURE_MOMENTS),
  way: z.enum(MEASURE_WAYS),
  value: z.number().min(0).max(1e12).nullable(),
  unit: z.enum(MEASURE_UNITS).nullable(),
  of: z.string().max(L.of).nullable(),
  by: z.string().max(L.by).nullable(),
  passed: z.boolean().nullable(),
  missing: z.string().max(L.missing).nullable(),
  at: z.iso.datetime(),
}) satisfies z.ZodType<Measurement>

export const MEASURED_LINE = 'MEASURED <number> <unit>'
/** What a thread is told that was started with `tellMeasured`. */
export const MEASURE_RULE = [
  '- Prove each repair with a number that a program counted. Have it kept with the tool measure, first on the code as you found it (moment "before"), and in the same way after your repair ("after"). Never write a number yourself that no program gave you.',
  `- A test or a script says its number in a line of its own: \`${MEASURED_LINE}\`, for example \`MEASURED 214 questions\`. The counting stands in a file, and both times you run the same command.`,
  '- When something cannot be measured, say so with measure and "missing", in one sentence, and go on with what can be done without it.',
].join('\n')

/** What was asked cannot be measured from what is there; the message says what to do. */
export class MeasureProblem extends Error {
  override name = 'MeasureProblem'
}

const UNIT_WORDS: Readonly<Record<string, MeasureUnit>> = {
  question: 'questions', query: 'questions', queries: 'questions', statement: 'questions', statements: 'questions', request: 'requests', call: 'requests', calls: 'requests', round: 'rounds', step: 'rounds', steps: 'rounds', iteration: 'rounds', iterations: 'rounds',
  row: 'rows', entry: 'rows', entries: 'rows', kb: 'kilobytes', kilobyte: 'kilobytes', ms: 'milliseconds', millisecond: 'milliseconds', line: 'lines',
}
export function unitOf(word: string): MeasureUnit | null {
  const said = word.trim().toLowerCase()
  return MEASURE_UNITS.find((unit) => unit === said) ?? (Object.hasOwn(UNIT_WORDS, said) ? UNIT_WORDS[said]! : null)
}

const MEASURED = /(?:^|[\s"'`[(>:|])MEASURED[ \t]+(\d{1,12}(?:[.,]\d{1,6})?)[ \t]*([A-Za-z]{1,20})?/g
/** Colours of a terminal. */
const COLOURS = /\u001b\[[0-9;]*m/g

/** The last number that a program printed as `MEASURED 214 questions`; null: it printed none. */
export function measuredIn(output: string): { value: number; unit: MeasureUnit | null } | null {
  const last = [...output.replace(COLOURS, '').matchAll(MEASURED)].at(-1)
  if (!last) return null
  return { value: Number(last[1]!.replace(',', '.')), unit: last[2] ? unitOf(last[2]) : null }
}

/** `echo "MEASURED 2 questions"`: the number would be the agent's own, and no program's. */
export const isOnlyWords = (command: string): boolean => /\bMEASURED\b/.test(command)

const CHECKED = /Accessibility check of (.{1,2000}?) \(axe-core [^)]*\): (?:no problems found|(\d+) rules? failed on (\d+) elements?)\./

/** What `check-accessibility` said of a page: how many elements have a barrier, and which page it was; null for another answer. */
export function barriersIn(answer: string): { page: string; barriers: number } | null {
  const said = CHECKED.exec(answer)
  return said ? { page: said[1]!, barriers: said[3] === undefined ? 0 : Number(said[3]) } : null
}

const oneLine = (text: string): string => text.replace(/[\s\p{Cc}]+/gu, ' ').trim()
/** Words that go with a number, as they are kept: one line, no secret, not longer than people read. */
export function measureWords(text: string | null | undefined, max: number): string | null {
  const line = redactSecretsInText(oneLine(text ?? '')).toWellFormed()
  if (line === '') return null
  const chars = [...line]
  return chars.length <= max ? line : `${chars.slice(0, max - 1).join('')}…`
}

/** With one more: the newest of a finding and a moment is the one that counts, and the first `before` stays, because after the repair nobody can measure it again. */
export function withMeasurement(kept: readonly Measurement[], now: Measurement): Measurement[] {
  const isSame = (one: Measurement): boolean => one.finding === now.finding && one.moment === now.moment && one.way === now.way
  const before = kept.find(isSame)
  if (before && now.moment === 'before' && before.missing === null && now.missing !== null) return [...kept]
  return [...kept.filter((one) => !isSame(one)), now].slice(-L.kept)
}

type Counted = Pick<Measurement, 'moment' | 'way' | 'value' | 'unit' | 'passed' | 'missing'>
/** The two of a finding that belong together: the same way and the same unit. Null: there is no pair. */
export function pairOf<M extends Counted>(all: readonly M[], isOf: (one: M) => boolean = () => true): { before: M; after: M } | null {
  const of = all.filter((one) => isOf(one) && one.missing === null).sort((a, b) => Number(a.value === null) - Number(b.value === null))
  for (const after of of.filter((one) => one.moment === 'after')) {
    const before = of.find((one) => one.moment === 'before' && one.way === after.way && one.unit === after.unit)
    if (before) return { before, after }
  }
  return null
}

/** Whether it says that the repair helped. More is better only for coverage; where nothing is counted, it has to be green afterwards. */
export function isBetter({ before, after }: { before: Counted; after: Counted }): boolean {
  if (after.way === 'checks') return after.passed === true
  if (after.passed === false || before.value === null || after.value === null) return false
  return after.unit === 'percent' ? after.value > before.value : after.value < before.value
}
