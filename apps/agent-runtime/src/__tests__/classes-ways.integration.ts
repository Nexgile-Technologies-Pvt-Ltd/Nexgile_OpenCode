import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Area, letterOf, MODEL_WAYS, openWaysWorld, SECRET, SYSTEMS, type WaysWorld } from './classes-ways-world.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
let w: WaysWorld
beforeAll(async () => void (w = await openWaysWorld()))
afterAll(() => w?.stop())

async function work(area: Area, number: string, workflow = 'work'): Promise<{ run: any; events: any[] }> {
  const { status, body } = await w.ask(area, 'POST', `/workflows/${workflow}/runs`, { input: { number, letter: letterOf('Where is it?') } })
  expect([area, status, body.error]).toEqual([area, 201, undefined])
  const look = async () => (await w.ask(area, 'GET', `/runs/${body.runId}`)).body
  await until(`the run of ${area} is over`, async () => ['done', 'failed', 'canceled', 'waiting'].includes((await look()).state)).catch(async (e) => { console.log(JSON.stringify(await look()).slice(0, 1500), JSON.stringify(w.t.lines.filter((l) => l.level !== 'info').slice(-5))); throw e })
  const [found, events] = [await look(), await w.eventsOf(area, body.runId)]
  if (process.env.SHOW) console.log(area, JSON.stringify(events.filter((e: any) => /refused|finished|action|read/.test(e.type)).map((e: any) => JSON.stringify(e).slice(0, 420))))
  return { run: found, events }
}

/** Which of these has got the word of the letter. */
const heardIn = (area: Area) => ({
  models: MODEL_WAYS.filter((way) => w.hasHeard(area, way)), systems: Object.entries(w.systems[area]).filter(([, heard]) => heard.join().includes(SECRET)).map(([name]) => name),
})

test('the models and the systems that an agent and a step ask: without rules the letter comes to each of them, with them to none', async () => {
  const [closed, open] = [await work('finance', 'W-1'), await work('sales', 'W-1')]
  const [closedAction, openAction] = [await work('finance', 'W-2', 'tell'), await work('sales', 'W-2', 'tell')]
  expect([closed.run.state, open.run.state]).toEqual(['done', 'done'])
  expect(heardIn('sales')).toEqual({ models: MODEL_WAYS.filter((way) => way !== 'own'), systems: Object.keys(SYSTEMS) })
  expect(heardIn('finance')).toEqual({ models: ['own'], systems: [] })
  // each tool that the agent asked for is refused with the reason, and none of them for another one
  const refusals = closed.events.filter(({ type }) => type === 'action.refused').map(({ problem }) => problem.code)
  expect(refusals).toEqual(Array.from({ length: 6 }, () => 'not_for_class'))
  expect([...open.events, ...openAction.events].filter(({ type }) => type === 'action.refused')).toEqual([])
  expect(closedAction.events.find(({ type }) => type === 'action.refused').problem.code).toBe('not_for_class')
})
