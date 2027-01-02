/** What agents have promised by a day (#2215), for the tests of the routes and of the Console. */
import { Promises } from '@nexgile/agent-runtime/promises'
import { getRun, listBarePromises } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { recordedRun } from './recorded-run.ts'

export const PROMISES = '/api/v1/areas/finance/promises'
/** "We will call you tomorrow", in the answer of a case of its own. */
export async function newPromise(program: Program): Promise<string> {
  // not one of the engine: the tests of what is off ask for it where no engine is open
  const run = await recordedRun(program)
  return `${PROMISES}/${await answerPromised(program, 'finance', run, { text: 'We will call you tomorrow.' })}`
}

/** An agent has given this answer in the run, `daysAgo` days ago. Gives the id of what it promises. */
export async function answerPromised(program: Program, area: string, run: string, { text, daysAgo = 0 }: { text: string; daysAgo?: number }): Promise<string> {
  const { store, settings } = program.runtime
  const clock = { now: () => new Date(program.runtime.clock.now().getTime() - daysAgo * 86_400_000) }
  const { timeZone } = settings.areas.find(({ id }) => id === area)!
  const promises = new Promises({ store, clock, keys: settings.encryptionKeys, content: program.runtime.content, isOn: () => true, timeZoneOf: () => timeZone, worksOn: () => true, countsTests: true })
  return store.inArea(area, async (tx) => {
    const { caseId } = (await getRun(tx, run))!
    await promises.writeAnswer(tx, { areaId: area, caseId, runId: run }, promises.ofAnswer(area, text), [])
    return (await listBarePromises(tx, caseId)).find(({ runId }) => runId === run)!.id
  })
}
