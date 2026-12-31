/**
 * One run as judges could look at it (EVA-5): whatever a judge asks for, it is in here. The Runtime takes it from the record of a run, and Studio keeps the last ones of a project, so that
 * somebody who writes a program can try it on them. What the program gets of it is made here for both, so the mark is the same.
 */
import { evaluate, type ExprValues } from '../expr/index.ts'
import { checkPlace, judgedPlace } from '../places/index.ts'
import type { AgentPackage, JudgeSees, Json, PackageTest } from '../schema/index.ts'
import { type ForProgram, seenByProgram } from './code.ts'
import { factsOf, type SeenWork } from './seen.ts'

type JsonObject = { [key: string]: Json }

/** What there is beside the answer. */
export interface BesideAnswer extends Omit<ForProgram, 'output' | 'known' | 'call'> {
  /** `facts`: what is known of the case beside what it began with and what its calls gave. */
  work: SeenWork
}

export interface JudgedRun extends BesideAnswer {
  /** What is judged when nobody says what: the output of the run, or what its agents wrote when it has none. Left out: it gave nothing. */
  answer?: Json
  output: Json
  steps: Record<string, Json>
  /** What the test says to the judges that it names. */
  named: Array<{ judge: string; of?: string; known?: string }>
}

/** The field of a step in which the answer of its agent stands. Beside the answer, these say how they came to it. Null: the whole output is the answer, or no agent works in it. */
export const answerFieldOf = (kind: string): 'best' | 'result' | null => (kind === 'improve' ? 'best' : kind === 'plan' || kind === 'computer' || kind === 'workbench' ? 'result' : null)

/** What the agent of a step has answered, by the kind of the step. Null: no agent works in it. */
export function answerIn(kind: string, output: Json): { answer: Json } | null {
  if (kind === 'agent') return { answer: output }
  const field = answerFieldOf(kind)
  return field && { answer: typeof output === 'object' && output !== null && !Array.isArray(output) ? (output[field] ?? null) : null }
}

/** What a judge gets of a run, or what is not there. */
export type LookedAt = { data: JsonObject } | { missing: string }

/** `seen` for a program that judges `output`: only what its judge asks for is in it. */
export function dataFor(sees: readonly JudgeSees[], output: Json, known: string | null, { work, ...beside }: BesideAnswer, call?: number): JsonObject {
  // what the case began with is a fact of it, and stands there once
  const facts = [...(work.facts ?? []), ...factsOf(sees.includes('input') ? null : beside.input, work.calls ?? [])]
  return seenByProgram(sees, { ...beside, output, known, work: { ...work, facts }, ...(call !== undefined && { call }) })
}

/** A judge that is a program, as far as it says what it looks at. */
export interface Looks {
  /** Of its file. */
  name: string
  of: string | null
  sees: readonly JudgeSees[]
}

/** What this judge gets of the run: once, or for each time that the test names it. `about`: the test, or a stand-in for one that says what ran. */
export function looksAtRun({ name, of, sees }: Looks, run: JudgedRun, about: PackageTest, pkg: AgentPackage): LookedAt[] {
  const named = run.named.filter(({ judge }) => judge === name)
  return (named.length > 0 ? named : [{ judge: name }]).map((one: JudgedRun['named'][number]): LookedAt => {
    const place = one.of ?? of
    const output = place === null ? run.answer : valueAt(place, run, about, pkg)
    if (output === undefined || output === null) return { missing: place ?? 'output' }
    return { data: dataFor(sees, output, one.known ?? null, run) }
  })
}

function valueAt(of: string, { input, output, steps }: JudgedRun, about: PackageTest, pkg: AgentPackage): Json | undefined {
  const place = judgedPlace(of, about, pkg)
  const read = place === null ? null : checkPlace(place)
  if (read?.checked?.form !== 'expression') return undefined
  const values: ExprValues = { input, output, steps: Object.fromEntries(Object.entries(steps).map(([key, one]) => [key, { output: one }])) }
  const found = evaluate(read.checked.checked, values)
  return found.ok ? found.value : undefined
}
