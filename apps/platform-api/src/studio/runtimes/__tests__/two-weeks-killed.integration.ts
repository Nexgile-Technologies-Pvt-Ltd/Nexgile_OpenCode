/**
 * The company of `two-weeks.integration.ts` on bad days (END-2, #2212): its Runtime is killed at random places, its database is away for half a minute, and somebody presses Stop. Nothing is lost, and
 * nothing happens twice. About ten minutes, so it runs each night with the other one: `TWO_WEEKS=1`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '../../../../../../packages/agent-runtime/src/testing/proxy.ts'
import { hasOpenssl } from '../../../../../../packages/agent-runtime/src/testing/company-network.ts'
import { until } from '../../../../../agent-runtime/src/__tests__/test-runs.ts'
import * as world from './real-world.ts'
import { MINUTE } from './real-world.ts'
import * as story from './two-weeks.ts'
import { answered, ask, inStudio, install, LETTERS, mails, NAMES, night, s, send, starts, to } from './two-weeks.ts'

setDefaultTimeout(600_000)
/** So many times the Runtime ends in the middle of a letter. */
const FALLS = 50
const AGENTS = Object.entries(NAMES)

let line: Proxy
let falls = 0
/** The Runtime ends at a random moment of the next time, as when somebody pulls the plug, and is started again. */
async function fall(withinMs: number): Promise<void> {
  await Bun.sleep(Math.random() * withinMs)
  await s.there.stop('SIGKILL')
  s.there = await world.startRuntime()
  falls++
}
const daysOf = async (agent: string, days: number): Promise<Array<Record<string, any>>> => (await ask(s.olga, 'GET', `/quality/days?package=refund&agent=${agent}&days=${days}`)).days
/** Each of these runs ended well, and each of its steps was done once. */
async function doneOnce(runs: readonly string[]): Promise<void> {
  const states = await world.t.owner<Array<{ state: string; count: number }>>`select state, count(*)::int as count from runs where id = any(${world.t.owner.array([...runs], 'text')}) group by state`
  expect(states.map(({ state, count }) => [state, count])).toEqual([['done', runs.length]])
  const twice = await world.t.owner`
    select run_id, type, details ->> 'step' as step from run_events where run_id = any(${world.t.owner.array([...runs], 'text')}) and type in ('step.finished', 'run.finished') group by 1, 2, 3 having count(*) > 1`
  expect([...twice]).toEqual([])
}

describe.skipIf(!hasOpenssl || !process.env.TWO_WEEKS)('the same company on bad days', () => {
  beforeAll(async () => {
    await story.openTwoWeeks()
    await s.there.stop()
    const database = new URL(world.environment.DB_URL!)
    line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
    database.host = `127.0.0.1:${line.port}`
    world.environment.DB_URL = database.href
    s.there = await world.startRuntime()
    await install((await world.release('2.0.0')).digest)
    await story.lookByItself(Object.keys(NAMES))
  }, 240_000)
  afterAll(async () => {
    console.log(`${falls} falls`)
    await line?.close()
    await world.closeRealWorld()
  }, 60_000)

  test(`${FALLS} times the Runtime is killed in the middle of a letter: each letter is answered, and each step is done once`, async () => {
    for (let n = 0; n < FALLS; n++) {
      // each letter is another one: two cases that say the same become one test
      await send(1, 1, 1, n)
      await fall(1_200)
    }
    const runs = s.runs.get(1)!
    expect(runs).toHaveLength(2 * FALLS)
    await answered(runs, 2 * MINUTE)
    await doneOnce(runs)
    const { runs: count, errors } = await ask(s.olga, 'GET', '/runs/numbers?last=7d')
    expect([count, errors]).toEqual([2 * FALLS, 0])
  })

  test('it is killed while the judge reads, while the night works, and while Studio lets it look: everything is there once', async () => {
    const from = mails().length
    await to(2, '00:20')
    for (let n = 0; n < 5; n++) await fall(700)
    // what the killed ones had taken is free again after a quarter of an hour, and this clock moves only when it is moved
    await to(2, '00:40')
    await until('every letter is judged', async () => (await Promise.all(AGENTS.map(async ([agent]) => (await daysOf(agent, 1))[0]!.judged))).every((judged) => judged === FALLS), 2 * MINUTE)
    await to(2, '03:01')
    for (let n = 0; n < 3; n++) await fall(500)
    await until('the work of the night is over', async () => (await starts())[0]?.series?.state === 'done', 2 * MINUTE)
    expect(await starts()).toHaveLength(1)
    await to(2, '06:01')
    await fall(2_000)
    await story.looked({ meanwhile: () => fall(4_000), times: 3 })
    await to(2, '08:30')
    for (const [agent, name] of AGENTS) {
      expect((await daysOf(agent, 1))[0]).toMatchObject({ runs: FALLS, judged: FALLS, critical: FALLS, waits: 0 })
      const { body: { findings } } = await world.w.call(world.c.members.A.editor, 'GET', `/api/v1/orgs/${world.c.orgA.id}/studio/findings`)
      const mine = findings.filter((one: Record<string, any>) => one.agent === agent)
      expect(mine).toMatchObject([{ name, cases: FALLS, severity: 'critical' }])
      const { events } = await inStudio('GET', `/improve/findings/${mine[0].id}`)
      expect(events.filter(({ what }: Record<string, any>) => what === 'opened')).toHaveLength(1)
    }
    // each of the two operators got one message for each agent. The same one can come twice when the plug is pulled between the mail server and the note of it (docs/agents/alerts.md)
    const told = mails().slice(from).filter(({ subject }) => subject.includes('found something critical') && !subject.includes('Still: ')).map(({ to: who, subject }) => `${who} ${subject}`)
    expect(new Set(told).size).toBe(4)
    expect(told.length).toBeWithin(4, 6)
  })

  test('it is killed in the middle of a round and of the cases that become tests: 60 were judged once and 60 arrive once', async () => {
    const judged = await story.round('On a bad day', 3, 60, async () => { for (let n = 0; n < 4; n++) await fall(400) })
    expect(judged).toMatchObject({ state: 'done', runs: 60, judged: 60, waits: 0, noResult: 0, leftOver: 0 })
    expect(judged.spread.reduce((sum: number, one: number) => sum + one, 0)).toBe(60)
    await story.caseSet('On a bad day', judged.id, 30, () => fall(400))
    expect((await inStudio('GET', '/tests')).sets).toMatchObject([{ title: 'On a bad day', runs: { from: { tests: 30 }, counts: { toLookAt: 30 } } }])
  })

  test('its database is away for 30 seconds in the middle: the letters wait, and then each is answered', async () => {
    const runs = await send(2, 1, 10)
    await line.fault('not_reachable')
    await Bun.sleep(30_000)
    await line.fault('none')
    await until('it answers again', async () => (await fetch(`${s.there.program.url}/api/v1/health`).catch(() => null))?.status !== undefined, MINUTE)
    await answered(runs, 2 * MINUTE)
    await doneOnce(runs)
  })

  test('somebody presses Stop for an agent in the middle: its letters wait, the other one goes on, and after that each is answered once', async () => {
    const { stop } = await ask(s.olga, 'POST', '/stops', { covers: 'agent', id: 'helper', form: 'pause', reason: 'It takes the wrong page.' })
    const runs = await send(2, 1, 10)
    const waits = () => world.t.owner<Array<{ workflow: string }>>`select workflow from runs where id = any(${world.t.owner.array(runs, 'text')}) and ended_at is null`
    await until('the other agent has answered', async () => (await waits()).length <= 10, MINUTE)
    await fall(1_000)
    expect((await waits()).map(({ workflow }) => workflow)).toEqual(Array(10).fill('letter'))
    const lifted = await fetch(`${s.there.program.url}/api/v1/areas/finance/stops/${stop.stopId}`, { method: 'DELETE', headers: { ...s.olga.headers, 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'It has better words now.' }) })
    expect(lifted.status).toBe(204)
    await answered(runs, 2 * MINUTE)
    await doneOnce(runs)
  })

  test(`and ${LETTERS} letters of a quiet day are as on any other`, async () => {
    await story.letters(2, 0)
    await night(2)
    for (const [agent] of AGENTS) expect((await daysOf(agent, 1))[0]).toMatchObject({ runs: 20 + LETTERS, judged: 20 + LETTERS })
  })
})
