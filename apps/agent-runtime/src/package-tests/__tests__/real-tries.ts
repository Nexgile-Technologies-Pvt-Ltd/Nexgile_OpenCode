/**
 * A try in Studio and the test that its page makes of it (STU-10). The try runs in a room of the bench: a Runtime tells Studio its steps with the same
 * program as here, and what people say to it goes to the same requests.
 */
import { type Bench, runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { TrySteps } from '@nexgile/agent-runtime/tries'
import type { OpenPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { TryStep } from '@nexgile/agent-spec/studio-link'
import { parse } from 'yaml'
import { type SeenTry, testOf } from '../../../../../infra/dev/studio-page.ts'
import type { ProgramBench } from '../bench.ts'
import type { RoomParts } from '../room.ts'

type Said = SeenTry['said'][number]
export type OfTry = Pick<SeenTry, 'steps' | 'said'> & { try: Pick<SeenTry['try'], 'state' | 'start' | 'startedAt'> }

/** Runs `test` as somebody's try of its workflow, and gives what the page of the try then holds. */
export async function realTry(bench: ProgramBench, { model }: OpenPackage<AgentPackage>, test: PackageTest): Promise<{ seen: OfTry; result: TestResult }> {
  const said: Said[] = []
  let seen: OfTry | null = null
  const open: Bench['open'] = async (...asked) => {
    const room = await bench.open(...asked)
    const [start, close, answer, bring] = [room.start.bind(room), room.close.bind(room), room.answer.bind(room), room.bring.bind(room)]
    let runId = ''
    room.start = async (...given) => (runId = await start(...given))
    room.answer = async (ask, given) => {
      const taken = await answer(ask, given)
      const what: Said['what'] = ask.kind === 'approval' ? { do: 'decide', ask: ask.id, answer: given.answer === 'yes' ? 'yes' : 'no', reason: given.reason ?? null } : { do: 'answer', ask: ask.id, answer: given.value ?? {} }
      if (taken.kind === 'taken') said.push({ number: said.length + 1, what, by: null, at: '', heardAt: null, problem: null })
      return taken
    }
    room.bring = async (wait, brings) => {
      const taken = await bring(wait, brings)
      const files = Object.entries(brings).flatMap(([field, value]) => (typeof value === 'object' && value !== null && 'name' in value ? [{ path: [field], ...(value as { name: string; text?: string }) }] : []))
      const what: Said['what'] = { do: 'go_on', step: wait.place, brings: Object.fromEntries(Object.entries(brings).filter(([field]) => !files.some(({ path }) => path[0] === field))), ...(files.length > 0 && { files }) }
      if (taken.kind === 'taken') said.push({ number: said.length + 1, what, by: null, at: '', heardAt: null, problem: null })
      return taken
    }
    room.close = async () => {
      if (runId !== '') {
        const { runtime, areaId } = (room as unknown as { parts: RoomParts }).parts
        const { store, clock, settings, record, approvals, questions } = runtime
        const { run, steps } = await new TrySteps({ store, clock, keys: settings.encryptionKeys, record, approvals, questions }, model, { areaId, runId, workflow: test.workflow! }).news()
        const inOrder = steps.toSorted((a: TryStep, b: TryStep) => (a.startedAt ?? '~').localeCompare(b.startedAt ?? '~'))
        seen = { try: { state: run.state as SeenTry['try']['state'], start: { kind: 'workflow', id: test.workflow! }, startedAt: run.startedAt!.toISOString() }, steps: inOrder, said }
      }
      await close()
    }
    return room
  }
  const watched: Bench = { open, isForTests: (...asked) => bench.isForTests(...asked), hasOwnSystems: (...asked) => bench.hasOwnSystems(...asked) }
  const { results } = await runTests(watched, { ...model, tests: { [test.id]: test } })
  if (!seen) throw new Error(`The try did not run: ${JSON.stringify(results[0]?.problem)}`)
  return { seen, result: results[0]! }
}

/** The test that the page makes, and what the person adds to it as the page asks: what was there before the try. */
export function testOfTry(pkg: OpenPackage<AgentPackage>, seen: OfTry, { start, recorded, memory, kept, person, faults, input, title }: PackageTest): { test: PackageTest; text: string } {
  const { text } = testOf(pkg, seen as SeenTry, { input, files: [] }, `Try of ${title}`, () => null)
  if (!text.ok) throw new Error(text.problem)
  return { test: { ...(parse(text.text) as PackageTest), ...(start && { start }), ...(recorded && { recorded }), ...(memory && { memory }), ...(kept && { kept }), ...(person && { person }), ...(faults && { faults }) }, text: text.text }
}
