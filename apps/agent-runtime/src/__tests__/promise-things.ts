/** What agents have promised by a day, and what letters want by one (#2215), for the tests of the routes and of the Console. */
import { Promises, WantedDays } from '@nexgile/agent-runtime/promises'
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

const optionsOf = ({ runtime: { store, settings, clock, content } }: Program, area: string, daysAgo: number) => ({
  store, content, keys: settings.encryptionKeys, countsTests: true, isOn: () => true, worksOn: () => true,
  clock: { now: () => new Date(clock.now().getTime() - daysAgo * 86_400_000) }, timeZoneOf: () => settings.areas.find(({ id }) => id === area)!.timeZone,
})
/** A letter with these words came with the run, `daysAgo` days ago. Gives the id of the day that it sets. */
export async function letterWants(program: Program, area: string, run: string, { text, daysAgo = 0, sender = null, inTalk = false }: { text: string; daysAgo?: number; sender?: string | null; inTalk?: boolean }): Promise<string> {
  const options = optionsOf(program, area, daysAgo)
  const wanted = new WantedDays(options)
  const found = wanted.find(area, () => [{ text, at: options.clock.now(), sender, by: inTalk ? 'page' : 'email', name: null, contact: null }])
  return options.store.inArea(area, async (tx) => {
    const { caseId } = (await getRun(tx, run))!
    await wanted.write(tx, { areaId: area, caseId, runId: run }, found)
    return (await listBarePromises(tx, caseId)).find(({ runId, fromThem }) => fromThem && runId === run)!.id
  })
}

/** An agent has given this answer in the run, `daysAgo` days ago. Gives the id of what it promises. */
export async function answerPromised(program: Program, area: string, run: string, { text, daysAgo = 0 }: { text: string; daysAgo?: number }): Promise<string> {
  const options = optionsOf(program, area, daysAgo)
  const promises = new Promises(options)
  return options.store.inArea(area, async (tx) => {
    const { caseId } = (await getRun(tx, run))!
    await promises.writeAnswer(tx, { areaId: area, caseId, runId: run }, promises.ofAnswer(area, text), [])
    return (await listBarePromises(tx, caseId)).find(({ runId, fromThem }) => !fromThem && runId === run)!.id
  })
}
