/** Events that come fast, and a program that is killed right after it has answered (RTM-7). Real programs in processes of their own; nothing is a double. */
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { endedRuns, EVENT, eventFiles, sendEvent, sendEvents } from './events.ts'
import { Installation, until } from './installation.ts'

const MINUTE = 60_000
let installation: Installation
beforeAll(async () => {
  installation = await Installation.open({ files: eventFiles(), event: EVENT })
}, MINUTE)
afterAll(() => installation?.close(), MINUTE)

const allDone = (runs: ReadonlyMap<string, string>) => until('the end of the runs', async () => (await endedRuns(installation, runs.values())).done === runs.size, 3 * MINUTE)

it('an event that was answered with 202 is not lost when the program is killed right after it', async () => {
  for (const round of ['a', 'b', 'c']) {
    const answered = new Map<string, string>()
    const ids = Array.from({ length: 40 }, (_, at) => `${round}-${at}`)
    const { address } = installation.programs[0]!
    let killed: Promise<void> | null = null
    const send = async (id: string): Promise<void> => {
      const answer = await sendEvent(installation, address, id)
      if (answer?.status !== 202) return
      answered.set(id, answer.runId!)
      // The sender has its answer, and that is the last thing that this program does
      if (answered.size === 10) killed = installation.kill(0)
    }
    await Promise.all(ids.map(send))
    await killed
    const { done } = await endedRuns(installation, answered.values())
    // Otherwise this would show nothing: there are runs that were promised and had not come to their end
    expect(answered.size - done).toBeGreaterThan(0)
    await installation.addProgram()

    // The sender does not know what became of the others, and sends them again. Those with an answer give the run that they named
    const before = new Map(answered)
    for (const id of ids) {
      const answer = await sendEvent(installation, installation.programs[0]!.address, id)
      expect(answer).toMatchObject({ status: 202 })
      expect(answer!.runId).toBe(before.get(id) ?? answer!.runId)
      answered.set(id, answer!.runId!)
    }
    await allDone(answered)
    expect(new Set(answered.values()).size).toBe(ids.length)
  }
  expect((await endedRuns(installation, [])).all).toBe(120)
}, 6 * MINUTE)

it('two programs share many events, and each of them starts one run', async () => {
  await installation.addProgram()
  const { runs, tally } = await sendEvents(installation, { count: 600, ratePerSecond: 200, name: 'fast' })
  expect(tally.notes()).toEqual(['answer 202: 600'])
  await allDone(runs)
  expect(new Set(runs.values()).size).toBe(600)
  expect((await endedRuns(installation, [])).all).toBe(720)
}, 3 * MINUTE)
