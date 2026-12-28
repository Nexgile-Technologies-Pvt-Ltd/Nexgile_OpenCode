/** Asks the thirty questions (`questions.ts`) and says which answers are right. A test gives a made-up model, and `real-models.ts` one of a vendor. */
import type { ModelClient } from '../../../contracts/index.ts'
import { analystPackage, WITH_FILE } from '../analyst.ts'
import type { CalculatingWorld } from '../world.ts'
import { type Asked, BILLS, type Kind, QUESTIONS, TABLE, tableOf } from './questions.ts'

export interface Outcome {
  question: Asked
  isRight: boolean
  /** The answer, or why there is none. */
  said: string
  /** How many programs ran. */
  programs: number
  /** Until the end of the run, in milliseconds. */
  tookMs: number
}

export const KINDS: Record<Kind, string> = { sum: 'Sums', percent: 'Percent', date: 'Dates', table: 'A table with 5,000 rows' }

/** One question after the other. `withCode`: the agent has the tool. */
export async function measure(c: CalculatingWorld, { model, withCode, patienceMs = 60_000, say = () => {} }: { model(question: Asked): ModelClient; withCode: boolean; patienceMs?: number; say?(outcome: Outcome): void }): Promise<Outcome[]> {
  const calculate = withCode ? '{ seconds: 60 }' : null
  const [plain, withTable] = [analystPackage({ calculate }), analystPackage({ calculate, ...WITH_FILE })]
  const outcomes: Outcome[] = []
  for (const question of QUESTIONS) {
    c.w.outside.models = model(question)
    const began = performance.now()
    const file = question.hasTable && (await c.w.handIn(TABLE, tableOf(BILLS)))
    const runId = file ? await c.start(withTable, { invoiceId: question.question, file }, { files: { file } }) : await c.start(plain, { invoiceId: question.question })
    const { output, problem } = await c.w.over(runId, patienceMs)
    const said = String((output as { answer?: string } | null)?.answer ?? problem?.message ?? '').trim()
    const programs = (await c.w.events(runId, 'code.asked')).length
    const outcome: Outcome = { question, said, isRight: said === question.right, programs, tookMs: performance.now() - began }
    outcomes.push(outcome)
    say(outcome)
  }
  return outcomes
}

/** A table for a person, a row for each kind of question. */
export function tableOfOutcomes(outcomes: readonly Outcome[]): string {
  const row = (name: string, of: readonly Outcome[]): string => `| ${name} | ${of.length} | ${of.filter(({ isRight }) => isRight).length} | ${of.reduce((sum, { programs }) => sum + programs, 0)} |`
  const kinds = Map.groupBy(outcomes, ({ question }) => question.kind)
  return ['| Questions | Asked | Right | Programs |', '| --- | --- | --- | --- |', ...[...kinds].map(([kind, of]) => row(KINDS[kind], of)), row('All', outcomes)].join('\n')
}
