/** Tests out of real cases, as far as somebody has brought them (QUA-3). */
import type { CaseTestDone, CaseTestProblem, Right } from '@nexgile/agent-runtime/case-tests'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { recordedRun, type RecordedOptions } from './recorded-run.ts'

const releases = new WeakMap<Program, Promise<string>>()
/** A run of the example "refund" that is over, with its package there. */
export async function refundThatWas(program: Program, options: RecordedOptions = {}): Promise<string> {
  if (!releases.has(program)) releases.set(program, installedRelease(program))
  return recordedRun(program, { release: { id: await releases.get(program)!, package: 'refund' }, ...options })
}

export const AS_IT_WAS: Right = { isAsItWas: true, text: '', actions: [] }
export const doneOr = (result: CaseTestDone | CaseTestProblem): CaseTestDone => {
  if ('problem' in result) throw new Error(JSON.stringify(result))
  return result
}

export interface CaseOut {
  id: string
  revision: number
  run: string
  path: string
  /** Who has made it and asked for the second look. */
  by: string
}
/** One of a case of its own. `state`: how far it is. */
export async function caseOut(program: Program, state: 'draft' | 'asked' | 'agreed' = 'draft', run?: string): Promise<CaseOut> {
  const { caseTests } = program.runtime
  const [maker, other] = [await addPerson(program, 'Olga', { finance: ['operator'] }), await addPerson(program, 'Omar', { finance: ['operator'] })]
  const runId = run ?? (await refundThatWas(program))
  const signal = new AbortController().signal
  let one = doneOr(await caseTests.make('finance', { runId, by: maker.id }, signal))
  if (state !== 'draft') one = doneOr(await caseTests.ask('finance', one, { right: AS_IT_WAS, by: maker.id }, signal))
  if (state === 'agreed') one = doneOr(await caseTests.agree('finance', one, { by: other.id }, signal))
  return { ...one, run: runId, path: `/api/v1/areas/finance/case-tests/${one.id}`, by: maker.id }
}
