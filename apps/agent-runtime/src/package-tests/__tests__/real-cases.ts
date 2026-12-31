/**
 * A real case and the test that is made of it (QUA-3). The case itself runs in a room of the bench, with people and systems that are made up: the
 * Runtime does there what it does in every area, and what it has kept of the run is read before the room is closed.
 */
import { isDeepStrictEqual } from 'node:util'
import { buildCase, makeUp, type MadeUpCase, type Right, seeCase, type SeenCase, strictFinder, testFile, withRight, type WrittenTest } from '@nexgile/agent-runtime/case-tests'
import type { MeaningFinder } from '@nexgile/agent-runtime/content-checks'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { type Bench, runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { StoredCaseFiles } from '@nexgile/agent-runtime/people'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import type { RoomParts } from '../room.ts'
import type { Script, ScriptAnswer } from './scripted-model.ts'

/** Runs `test` as the real case. */
export async function realCase(bench: ProgramBench, pkg: AgentPackage, test: PackageTest): Promise<{ seen: SeenCase; result: TestResult }> {
  let seen: SeenCase | null = null
  const open: Bench['open'] = async (...asked) => {
    const room = await bench.open(...asked)
    const [start, close] = [room.start.bind(room), room.close.bind(room)]
    let runId = ''
    room.start = async (...given) => (runId = await start(...given))
    room.close = async () => {
      const { runtime, areaId } = (room as unknown as { parts: RoomParts }).parts
      if (runId !== '') seen = await seeCase({ ...runtime, files: new StoredCaseFiles({ store: runtime.store, keys: runtime.settings.encryptionKeys, pictures: runtime.files }) }, { areaId, runId }, AbortSignal.timeout(20_000))
      await close()
    }
    return room
  }
  const watched: Bench = { open, isForTests: (...asked) => bench.isForTests(...asked), hasOwnSystems: (...asked) => bench.hasOwnSystems(...asked) }
  const { results } = await runTests(watched, { ...pkg, tests: { [test.id]: test } })
  if (!seen) throw new Error(`The case did not run: ${JSON.stringify(results[0])}`)
  return { seen, result: results[0]! }
}

export const AS_IT_WAS: Right = { isAsItWas: true, text: '', actions: [] }

export async function madeTest(pkg: AgentPackage, seen: SeenCase, meanings: MeaningFinder, right: Right = AS_IT_WAS, rolesOfStarter: readonly string[] = []): Promise<{ made: MadeUpCase; file: Extract<WrittenTest, { ok: true }>; notes: string[] }> {
  const built = buildCase(pkg, seen, { rolesOfStarter })
  if ('problem' in built) throw new Error(built.problem)
  const find = strictFinder({ own: [], readable: [] }, meanings)
  const made = await makeUp(pkg, seen, built, { find, people: [] })
  const file = testFile('from-a-case', 'From a real case', ...(await withRight(pkg, made, right, find)))
  if (!file.ok) throw new Error(file.problem)
  return { made, file, notes: built.notes }
}

export interface Heard { system: string; input: JsonObject; at: number; said: ScriptAnswer }
/** The model reads the made-up letter as it has read the real one, so its answers are the same with made-up data in them. */
export function readsTheSame(heard: Heard[]): Script {
  const open = [...heard]
  return ({ system, input, answers }) => {
    const fits = open.filter((one) => one.system === system && one.at === answers.length)
    const best = fits.find((one) => isDeepStrictEqual(one.input, input)) ?? fits[0]
    if (!best) throw new Error(`Nobody has asked this in the real case: ${JSON.stringify(input).slice(0, 300)}`)
    if (fits.length > 1) open.splice(open.indexOf(best), 1)
    return best.said
  }
}
