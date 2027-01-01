/** A schedule that calls a web address (STP-6, #2174) while the clock does not have it: a program of the version before takes it away, or the part is off. */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import { call } from './callers.ts'
import { FINANCE, ID, NAME, openCalls, READS } from './schedule-call-things.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

test('a schedule that a program of the version before has taken from the clock is back within a minute, and its call goes out', async () => {
  const clock = new ManualClock(new Date('2027-01-04T09:00:00Z'))
  const own = await openCalls({ clock })
  try {
    expect((await own.keep({ ...READS, at: ['*/5 * * * *'] })).status).toBe(200)
    // such a program does not know the name of the setting. When it starts, it takes the start from the clock as one of which the area says nothing any more
    await own.t.owner`update triggers set by_area = null, next_at = null, gone_at = ${clock.now()} where id = ${ID}`
    // once it has started, the clock goes on slowly: a busy machine takes a while for the call, and by then the next start must not be due
    await until('it was called', async () => (await clock.advance((await own.history()).starts.length === 0 ? 20_000 : 250), own.stock.asked.length > 0))
    expect((await own.history()).starts).toMatchObject([{ plannedAt: '2027-01-04T09:05:00.000Z', outcome: 'started' }])
    expect((await own.ask('GET')).body.schedules).toMatchObject([{ id: ID, state: 'on' }])
  } finally {
    await own.close()
  }
})

test('without the part nothing is called and nothing of it is there. With it, it calls as before', async () => {
  const own = await openCalls()
  let { program } = own
  try {
    const { t, stock, ada } = own
    expect((await own.keep(READS)).status).toBe(200)
    await own.due()
    await until('it was called', () => stock.asked.length === 1)
    await program.stop()
    program = await t.start({ fetch: undefined, env: t.env }, t.settings((text) => text.replace(/features: \[schedules, /g, 'features: ['), ['schedules']))
    const ask = async (method: string, path: string, body?: unknown) => (await call(program, ada, method, `${FINANCE}${path}`, body)).status
    for (const path of ['/schedules', `/schedules/${ID}`, `/schedules/${ID}/starts`]) expect(await ask('GET', path)).toBe(404)
    for (const path of [`/schedules/${ID}/start`, `/schedules/calls/${NAME}/try`, `/schedules/calls/${NAME}/remove`]) expect(await ask('POST', path, {})).toBe(404)
    expect(await ask('PUT', `/schedules/calls/${NAME}`, {})).toBe(404)
    expect((await call(program, ada, 'GET', `${FINANCE}/starts`)).body.starts.filter(({ id }: { id: string }) => id.startsWith('call.'))).toEqual([])
    await own.due()
    await Bun.sleep(3000)
    expect(stock.asked).toHaveLength(1)
    await program.stop()
    program = await t.start({ fetch: undefined, env: t.env })
    const { schedule } = (await call(program, ada, 'GET', `${FINANCE}/schedules/${ID}`)).body
    expect(schedule).toMatchObject({ state: 'on', call: { method: 'GET', trouble: null } })
    // what would have been meanwhile, nobody wants
    expect(new Date(schedule.nextAt).getTime()).toBeGreaterThan(Date.now())
    // the minute of the first call has no second one, so a person presses the button
    expect(await ask('POST', `/schedules/${ID}/start`, {})).toBe(201)
    await until('it was called again', () => stock.asked.length === 2)
  } finally {
    await program.stop()
    await own.stock.stop()
    await own.t.drop()
  }
})
