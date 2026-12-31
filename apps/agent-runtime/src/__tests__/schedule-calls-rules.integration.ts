/**
 * A call that a schedule makes goes the same way as every action (STP-6, #2174): the stops, the content checks, the question to a person, the limits of the
 * connection, the address and the record. Each of them has a test here that is red when the call goes around it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type CallsWorld, FINANCE, ID, NAME, openCalls, READS, VALUE } from './schedule-call-things.ts'
import { STOCK_SECRET } from './stock-service.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

/** What the area says about words of its own: each test has one of them. */
const AREA = `    content:
      own:
        - { name: Ask first, words: [Falkenhorst], then: let_through, places: { to_system: ask } }
        - { name: Never out, words: [Rabenstein], then: let_through, places: { to_system: refuse } }
        - { name: Names of ships, words: [Seeadler], then: hide }
`

let w: CallsWorld
beforeAll(async () => {
  w = await openCalls({ area: AREA, connection: ', per_second: 2, at_once: 1' })
})
afterAll(() => w?.close())
beforeEach(() => w.fresh())

const saying = (body: string, more: object = {}) => ({ ...VALUE, call: { ...VALUE.call, body, ...more } })
async function calls(value: object = VALUE): Promise<string> {
  const { status, body } = await w.ask('POST', `/calls/${NAME}/try`, { value })
  if (status !== 201) throw new Error(JSON.stringify(body))
  return body.runId
}
const events = async (run: string): Promise<Array<Record<string, any>>> => (await w.ask('GET', `${FINANCE}/runs/${run}/events?limit=500`)).body.events.map(({ event }: { event: object }) => event)

describe('a stop', () => {
  for (const [name, stop] of [['of the area', { covers: 'area' }], ['of the connection', { covers: 'connection', id: 'stock' }]] as const) {
    test(`${name} holds it, and it goes on when the stop is taken away`, async () => {
      expect((await w.keep()).status).toBe(200)
      const { stop: held } = (await w.ask('POST', `${FINANCE}/stops`, { ...stop, form: 'pause', reason: 'We count the stock' }, w.otto)).body
      const started = await w.ask('POST', `/${ID}/start`, {}, w.otto)
      await Bun.sleep(700)
      expect(w.stock.asked).toEqual([])
      expect((await w.ask('DELETE', `${FINANCE}/stops/${held.stopId}`, { reason: 'Counted' }, w.otto)).status).toBe(204)
      // whoever pressed the button while the area stood still was told so, or their run waits
      if (started.status === 201) await w.over(started.body.runId)
      else expect(started.status).toBe(409)
      expect(w.stock.asked).toHaveLength(started.status === 201 ? 1 : 0)
    })
  }
})

describe('the content checks', () => {
  test('ask an operator before it leaves, and what they have seen goes out', async () => {
    const run = await calls(saying('{"ship":"Falkenhorst"}'))
    let waits: { id: string } | undefined
    await until('somebody is asked', async () => (waits = (await w.run(run)).waitsFor?.[0]) !== undefined)
    expect(w.stock.asked).toEqual([])
    const approval = (await w.ask('GET', `${FINANCE}/approvals/${waits!.id}`, undefined, w.otto)).body
    // it reads as every question about hidden words does, and whoever wants to see the word says so
    expect(approval).toMatchObject({ title: 'Call an address', input: { method: 'POST', path: '/stock/export', body: expect.stringMatching(/^{"ship":"\[own 1 \w+\]"}$/) } })
    expect(await w.ask('POST', `${FINANCE}/approvals/${waits!.id}/decide`, { answer: 'yes' }, w.otto)).toMatchObject({ status: 200 })
    await w.over(run)
    expect(w.stock.asked).toMatchObject([{ body: '{"ship":"Falkenhorst"}' }])
  })

  test('refuse what must not leave: nothing goes out, and the run says why', async () => {
    const run = await calls(saying('{"ship":"Rabenstein"}'))
    await w.over(run)
    expect(w.stock.asked).toEqual([])
    expect(await w.run(run)).toMatchObject({ state: 'failed', error: { code: 'content', step: 'call' } })
  })

  test('hide what the service says about it, also from operators', async () => {
    w.stock.next = [Response.json({ ship: 'Seeadler', exported: 12 })]
    await w.over(await calls(READS))
    const { starts: [{ calls: [heard] }] } = await w.history()
    expect(heard.begins).not.toContain('Seeadler')
    expect(heard.begins).toContain('"exported":12')
    expect(JSON.stringify([...(await w.t.owner`select * from schedule_calls`), ...(await w.t.owner`select * from run_events`), w.t.lines])).not.toContain('Seeadler')
  })
})

describe('the connection', () => {
  test('has its limits for calls of the clock too: a service that takes two in a second gets no more', async () => {
    const at: number[] = []
    let [open, most] = [0, 0]
    w.stock.next = Array.from({ length: 8 }, () => async () => {
      at.push(performance.now())
      most = Math.max(most, ++open)
      await Bun.sleep(30)
      open--
      return new Response(null, { status: 204 })
    })
    const runs: string[] = []
    for (let n = 0; n < 8; n++) runs.push(await calls())
    for (const run of runs) await w.over(run)
    expect(at).toHaveLength(8)
    expect(most).toBe(1)
    for (let n = 2; n < at.length; n++) expect(at[n]! - at[n - 2]!).toBeGreaterThan(900)
  })

  test('cannot lead into the network of the Runtime, unless whoever runs it names the host', async () => {
    for (const url of ['http://127.0.0.2:9200', 'http://localhost:4100', 'http://169.254.169.254/latest/meta-data', 'https://10.0.0.7/admin', 'http://[::1]:9000', 'http://metadata.google.internal'])
      expect(await w.ask('PUT', `${FINANCE}/settings/connections.inside`, { value: { kind: 'http', settings: { url, sign_in: 'none', tls: 'off' } }, replaces: await w.newest('connections.inside'), reason: 'To look around' })).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'value.settings.url' }] } } })
  })

  test('is followed nowhere else, whatever the service answers', async () => {
    const other = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => (seen.push(request.url), new Response('{}')) })
    const seen: string[] = []
    try {
      for (const to of [`${other.url.origin}/steal`, 'http://169.254.169.254/latest/meta-data', 'file:///etc/passwd']) {
        for (const value of [VALUE, READS]) {
          w.stock.next = [new Response('{}', { status: 302, headers: { location: to } })]
          const run = await calls(value)
          await w.over(run)
          expect((await w.run(run)).state).toBe('failed')
        }
      }
      expect(seen).toEqual([])
      expect(w.stock.asked).toHaveLength(6)
    } finally {
      await other.stop(true)
    }
  })
})

describe('the record', () => {
  test('says what went out, over which connection, for which schedule and what came of it, and holds no secret', async () => {
    const run = await calls(saying('{"day":"{{day}}"}'))
    await w.over(run)
    const all = await events(run)
    expect(all.map(({ type }) => type)).toEqual(expect.arrayContaining(['run.started', 'action.asked', 'action.done']))
    const text = JSON.stringify([all, await w.run(run), [...(await w.t.owner`select * from action_attempts where run_id = ${run}`)]])
    expect(text).toContain('/stock/export')
    expect(text).not.toContain(STOCK_SECRET)
    // the page of the connection and the list of runs have it like every other one
    expect((await w.ask('GET', `${FINANCE}/runs?limit=5`)).body.runs[0]).toMatchObject({ id: run })
  })
})
