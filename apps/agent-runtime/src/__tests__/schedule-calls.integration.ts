/**
 * Schedules that call a web address by themselves (STP-6, #2174) in the running program, over HTTP: made and changed on a page or by a program, called by the
 * clock and by hand, and what everybody sees of it. The played days and the rules of the gateway are tested in packages/agent-runtime/src/schedules/__tests__.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { addKey, addPerson, call } from './callers.ts'
import { type CallsWorld, FINANCE, ID, NAME, openCalls, READS, VALUE } from './schedule-call-things.ts'
import { STOCK_SECRET } from './stock-service.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let w: CallsWorld
beforeAll(async () => {
  w = await openCalls()
})
afterAll(() => w?.close())
beforeEach(() => w.fresh())

describe('a call', () => {
  test('is made, goes out by the clock over the connection of the area, and the history says what came back', async () => {
    expect(await w.keep()).toMatchObject({ status: 200, body: { state: 'changed' } })
    const { schedules } = (await w.ask('GET')).body
    expect(schedules).toMatchObject([{ id: ID, name: NAME, title: 'Export the stock', isOwn: true, state: 'on', at: ['0 6 * * *'], call: { connection: 'stock', method: 'POST', path: '/stock/export', expects: { from: 200, to: 204, contains: null }, within: 30, sameTwice: false, tell: { failed: 3, slowerThan: null }, trouble: null } }])
    await w.due()
    await until('it was called', () => w.stock.asked.length > 0)
    await until('it stands in the history', async () => (await w.history()).starts[0]?.calls.length === 1)
    const { starts, showsAnswers } = await w.history()
    const { calls, run, by } = starts[0]
    expect([starts.length, showsAnswers, by, run.id === calls[0].run]).toEqual([1, true, null, true])
    expect(calls).toMatchObject([{ status: 204, problem: null, begins: null, isCut: false }])
    await w.over(run.id)
    const before = new Date(Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date(starts[0].plannedAt))}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
    expect(w.stock.asked).toMatchObject([{ method: 'POST', path: '/base/stock/export', body: `{"day":"${before}"}`, headers: { 'x-api-key': STOCK_SECRET, 'content-type': 'application/json' } }])
    // it is a run like every other one, with what went out and what came back, and never the secret
    const made = await w.run(run.id)
    expect(made).toMatchObject({ state: 'done' })
    expect(JSON.stringify(made)).not.toContain(STOCK_SECRET)
  })

  test('that gets another answer than the expected one fails, and only those who look after it see what the service said', async () => {
    w.stock.next = [new Response('{"error":"The export is closed","token":"made-up-token-7d8f9a2b3c4d5e6f"}', { status: 503, headers: { 'content-type': 'application/json' } })]
    await w.keep()
    const started = await w.ask('POST', `/${ID}/start`, {}, w.otto)
    expect(started.status).toBe(201)
    await w.over(started.body.runId)
    const { starts } = await w.history(w.otto)
    expect(starts).toMatchObject([{ by: { name: 'Otto' }, run: { state: 'failed' }, calls: [{ status: 503, problem: 'system_away', begins: '{"error":"The export is closed","token":"•••"}' }] }])
    const seen = await w.history(w.rita)
    expect([seen.showsAnswers, seen.starts[0].calls[0]]).toMatchObject([false, { status: 503, problem: 'system_away', begins: null }])
    // neither has it the record, the log or any table, and the secret of the connection is nowhere either
    const marks = ['made-up-token', STOCK_SECRET]
    const texts: Array<[string, string]> = [['the run', JSON.stringify(await w.run(started.body.runId))], ['the log', JSON.stringify(w.t.lines)]]
    for (const { table } of await w.t.owner<Array<{ table: string }>>`select format('%I.%I', schemaname, tablename) as table from pg_tables where schemaname not in ('pg_catalog', 'information_schema') order by 1`) {
      texts.push([table, (await w.t.owner.unsafe<Array<{ row: string }>>(`select x::text as row from ${table} x`)).map(({ row }) => row).join('\n')])
    }
    expect(texts.length).toBeGreaterThan(100)
    expect(texts.find(([table]) => table.endsWith('.schedule_calls'))![1]).toContain('The export is closed')
    expect(texts.filter(([, text]) => marks.some((mark) => text.includes(mark))).map(([where]) => where)).toEqual([])
  })

  test('that failed is tried again: reading always, with one key where the service can get it twice, and else not before a person has looked', async () => {
    const tryAgain = { times: 2, pause: '10s' }
    const kinds = { call__tries001: { ...READS, tryAgain }, call__tries002: { ...VALUE, tryAgain, call: { ...VALUE.call, path: '/twice', sameTwice: {} } }, call__tries003: { ...VALUE, tryAgain, call: { ...VALUE.call, path: '/once' } } }
    for (const [name, value] of Object.entries(kinds)) expect((await w.keep(value, w.ada, name)).status).toBe(200)
    w.stock.next = [1, 2, 3].map(() => new Response('Service Unavailable', { status: 503 }))
    for (const name of Object.keys(kinds)) expect((await w.ask('POST', `/${name.replace('__', '._')}/start`, {}, w.otto)).status).toBe(201)
    const [read, twice, once] = await Promise.all(Object.keys(kinds).map(async (name) => {
      let start: any
      await until(`all is said about ${name}`, async () => ['done', 'asks'].includes((start = (await w.history(w.otto, name.replace('__', '._'))).starts[0])?.series?.state))
      return start
    }))
    expect([read, twice].map(({ calls, series }) => [series.state, series.tries.length, calls.map(({ status }: { status: number }) => status)])).toEqual([['done', 2, [503, 200]], ['done', 2, [503, 204]]])
    expect(once).toMatchObject({ series: { state: 'asks', why: 'unknown', outside: { done: 0, unknown: 1 } }, calls: [{ status: 503 }] })
    const keys = (path: string) => w.stock.asked.filter((one) => one.path === `/base${path}`).map(({ headers }) => headers['idempotency-key'])
    expect(keys('/twice')).toEqual([expect.stringMatching(/^nxg-\w{40}$/), keys('/twice')[0]])
    expect([keys('/stock'), keys('/once')].map((sent) => sent.map((key) => key ?? 'none'))).toEqual([['none', 'none'], ['none']])
    for (const name of Object.keys(kinds)) expect((await w.ask('POST', `/calls/${name}/remove`, { replaces: await w.newest(`schedules.${name}`), reason: 'Tried' })).status).toBe(200)
  })

  test('is made as the form says it, before anybody keeps it, and the same request twice calls once', async () => {
    const twice = await Promise.all([1, 2].map(() => w.ask('POST', `/calls/${NAME}/try`, { value: { ...VALUE, call: { connection: 'stock', method: 'GET', path: '/stock?day={{day}}' } } }, w.ada, { 'idempotency-key': 'one-press' })))
    expect(twice.map(({ status }) => status)).toEqual([201, 201])
    expect(twice[0]!.body.runId).toBe(twice[1]!.body.runId)
    await w.over(twice[0]!.body.runId)
    expect(w.stock.asked).toMatchObject([{ method: 'GET', path: expect.stringMatching(/^\/base\/stock\?day=\d{4}-\d\d-\d\d$/) }])
    expect((await w.history()).starts).toMatchObject([{ by: { name: 'Ada' }, calls: [{ status: 200, begins: '{"exported":12}' }] }])
    // it is in no list, and the clock does not know it
    expect((await w.ask('GET')).body.schedules).toEqual([])
    expect((await w.t.owner`select next_at from triggers where id = ${ID}`)[0].next_at).toBeNull()
  })
})

describe('whoever makes one', () => {
  test('is an administrator with a role that the area names, when it changes something over there', async () => {
    const roles = async (value: unknown) => {
      const [{ n }] = await w.t.owner`select max(number) as n from area_settings where area_id = 'finance' and name = 'callMakers'`
      return w.ask('PUT', `${FINANCE}/settings/callMakers`, { value, replaces: n, reason: 'The warehouse says who' })
    }
    // the next request has to be another person's: the area asks two people
    const bea = await addPerson(w.program, 'Bea', { finance: ['administrator', 'warehouse'] })
    const asked = await roles(['warehouse'])
    expect(asked).toMatchObject({ status: 200, body: { state: 'waits' } })
    const agree = async () => {
      const { proposals: [one] } = (await w.ask('GET', `${FINANCE}/settings/proposals`, undefined, bea)).body
      expect((await w.ask('POST', `${FINANCE}/settings/proposals/${one.id}/approve`, { digest: one.digest }, bea)).status).toBe(200)
    }
    await agree()
    expect((await w.ask('GET', '/choices')).body).toMatchObject({ callMakers: ['warehouse'], mayChangeOutside: false, connections: [{ name: 'stock', address: `${w.stock.url}/base`, trouble: null }] })
    expect((await w.ask('GET', '/choices', undefined, bea)).body).toMatchObject({ mayChangeOutside: true })
    for (const answer of [await w.keep(), await w.ask('POST', `/calls/${NAME}/try`, { value: VALUE })]) expect(answer).toMatchObject({ status: 403, body: { error: { message: expect.stringContaining('warehouse') } } })
    expect(w.stock.asked).toEqual([])
    // reading needs no such role
    expect((await w.keep(READS)).status).toBe(200)
    expect((await w.keep(VALUE)).status).toBe(403)
    expect((await w.keep(VALUE, bea)).status).toBe(200)
    // who has the role no more takes it away all the same, and an operator starts what is kept
    expect((await w.ask('POST', `/${ID}/start`, {}, w.otto)).status).toBe(201)
    await until('it was called', () => w.stock.asked.length === 1)
    expect((await w.ask('POST', `/calls/${NAME}/remove`, { replaces: await w.newest(), reason: 'Over' })).status).toBe(200)
    await roles(['administrator'])
    await agree()
  })

  test('can be a program with a key of an administrator, and nobody below that', async () => {
    const key = await addKey(w.program, 'finance', 'administrator')
    expect((await w.keep(VALUE, key)).status).toBe(200)
    const [{ by }] = await w.t.owner`select by_id as by from area_settings where name = ${`schedules.${NAME}`} order by number desc limit 1`
    expect(by).toStartWith('key:')
    expect((await w.ask('GET')).body.schedules).toHaveLength(1)
    const tried = await w.ask('POST', `/calls/${NAME}/try`, { value: VALUE }, key)
    expect(tried.status).toBe(201)
    await w.over(tried.body.runId)
    for (const who of [w.otto, w.rita, await addKey(w.program, 'finance', 'operator')]) {
      for (const [method, path, body] of [['PUT', '', { value: VALUE, replaces: 1, reason: 'x' }], ['POST', '/try', { value: VALUE }], ['POST', '/remove', { replaces: 1, reason: 'x' }]] as const) expect((await w.ask(method, `/calls/${NAME}${path}`, body, who)).status).toBe(403)
    }
    // an administrator of the other area finds nothing here
    const gus = await addPerson(w.program, 'Gus', { sales: ['administrator'] })
    for (const [method, path, body] of [['PUT', `/calls/${NAME}`, { value: VALUE, replaces: 1, reason: 'x' }], ['POST', `/calls/${NAME}/try`, { value: VALUE }], ['GET', `/${ID}`, undefined], ['GET', `/${ID}/starts`, undefined]] as const) expect((await w.ask(method, path, body, gus)).status).toBe(404)
    expect((await call(w.program, w.ada, 'GET', `/api/v1/areas/sales/schedules/${ID}`)).status).toBe(404)
  })

  test('hears what is wrong with its field, and nothing goes out', async () => {
    const wrong = async (more: object, name = NAME) => {
      const { problems } = (await w.ask('POST', '/look', { name, value: { ...VALUE, ...more } })).body
      const { status, body } = await w.ask('POST', `/calls/${name}/try`, { value: { ...VALUE, ...more } })
      expect(status).toBeGreaterThanOrEqual(400)
      expect(JSON.stringify(body)).toContain(JSON.stringify(problems[0].message).slice(1, -1))
      return `${problems[0].field}: ${problems[0].message}`
    }
    const called = (more: object) => wrong({ call: { ...VALUE.call, ...more } })
    expect(await called({ connection: 'gone' })).toBe('call.connection: the area has no connection "gone"')
    expect(await called({ path: 'https://elsewhere.example.com/x' })).toContain('call.path: is a whole address.')
    expect(await called({ path: '/../admin' })).toBe('call.path: leads out of the address of the connection')
    expect(await called({ body: '{{yesterday}}' })).toContain('call.body: has "{{yesterday}}", and there is no such value of the time.')
    // a secret in the value is refused before anything else is looked at
    const signs = { ...VALUE, call: { ...VALUE.call, headers: { 'X-Api-Key': 'mine' } } }
    expect((await w.ask('POST', '/look', { name: NAME, value: signs })).body.problems).toEqual([{ field: 'call.headers.X-Api-Key', message: 'is part of the sign-in, which belongs to the connection' }])
    for (const path of ['/try', '']) expect((await w.ask(path ? 'POST' : 'PUT', `/calls/${NAME}${path}`, { value: signs, ...(!path && { replaces: await w.newest(), reason: 'x' }) })).body).toMatchObject({ error: { reason: 'not_usable', fields: [{ field: 'value.call.headers.X-Api-Key' }] } })
    expect(await called({ method: 'GET' })).toContain('call.body: cannot be sent with GET')
    expect(await wrong({ input: {} })).toStartWith('input: ')
    // it can go out now, and nobody can keep it
    expect(await w.keep({ ...VALUE, at: ['0 0 31 2 *'] })).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'value.at', message: 'No day has this time.' }] } } })
    expect(w.stock.asked).toEqual([])
    const good = (await w.ask('POST', '/look', { name: NAME, value: { ...VALUE, at: ['0 6 1 * *'], call: { ...VALUE.call, body: '{"from":"{{last_month_start}}","to":"{{last_month_end}}"}' } } })).body
    expect(good.problems).toEqual([])
    expect(good.next).toHaveLength(5)
    const first = new Date(good.next[0].at)
    const day = (month: number, date: number) => new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + month, date)).toISOString().slice(0, 10)
    expect(good.first.input).toMatchObject({ method: 'POST', path: '/stock/export', body: JSON.stringify({ from: day(-1, 1), to: day(0, 0) }) })
    // whoever calls at once gets the values of today, also when the times that stand there never come
    const [year, month] = dayOf(new Date(), 'Europe/Berlin').split('-').map(Number) as [number, number]
    const from = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7)
    expect(good.now.body.slice(9, 16)).toBe(from)
    const never = (await w.ask('POST', '/look', { name: NAME, value: { ...VALUE, at: ['0 0 31 2 *'] } })).body
    expect([never.problems[0].field, never.first, never.now.path]).toEqual(['at', null, '/stock/export'])
  })
})

test('a connection that is not there any more: the schedule stands still, says why, and goes on when it is back', async () => {
  const id = 'call._depot123'
  const settingOf = async () => (await w.t.owner`select max(number) as n from area_settings where area_id = 'finance' and name = 'connections.depot'`)[0].n
  const DEPOT = { kind: 'http', settings: { url: `${w.stock.url}/depot`, sign_in: { header: 'X-Api-Key' } }, secret: 'stored' }
  const put = async (value: unknown) => w.ask('PUT', `${FINANCE}/settings/connections.depot`, { value, replaces: await settingOf(), reason: 'The depot is new' })
  const give = async (secret: string) => expect((await w.ask('PUT', `${FINANCE}/connections/depot/secret`, { value: secret })).status).toBe(200)
  expect(await put(DEPOT)).toMatchObject({ status: 200 })
  await give('made-up-depot-1-k3f9')
  expect((await w.keep({ ...VALUE, call: { connection: 'depot', method: 'GET', path: '/stock' } }, w.ada, 'call__depot123')).status).toBe(200)
  const drop = async (more: object = {}) => w.ask('POST', `${FINANCE}/settings/connections.depot/back`, { to: 0, replaces: await settingOf(), reason: 'The depot closes', ...more })
  // whoever takes the connection away is told first
  const asked = await drop()
  expect(asked).toMatchObject({ status: 409, body: { error: { reason: 'to_confirm' } } })
  expect(JSON.stringify(asked.body)).toContain('schedules_call')
  expect((await drop({ knows: ['schedules_call'] })).status).toBe(200)
  expect((await w.ask('GET', `/${id}`)).body.schedule).toMatchObject({ state: 'no_connection', call: { connection: 'depot', trouble: 'gone' } })
  expect((await w.ask('GET', '?state=no_connection')).body.schedules).toHaveLength(1)
  expect(await w.ask('POST', `/${id}/start`, {}, w.otto)).toMatchObject({ status: 409, body: { error: { message: 'This schedule calls nothing now: the area has no connection "depot" any more.', reason: 'no_connection' } } })
  await w.due(id)
  const troubles = async () => w.t.owner`select code, about, message from troubles where area_id = 'finance' and code = 'schedule.no_connection'`
  await until('it stands on the page Problems', async () => (await troubles()).length === 1)
  expect(JSON.stringify((await w.ask('GET', `${FINANCE}/troubles`)).body)).toContain('the area has no connection \\"depot\\" any more')
  expect([...(await troubles())]).toMatchObject([{ about: { trigger: id } }])
  expect(w.stock.asked).toEqual([])
  expect((await put(DEPOT)).status).toBe(200)
  // with another secret than before: the next call has it, and nobody touches the schedule
  await give('made-up-depot-2-x7q2')
  await until('it goes on by itself', () => w.stock.asked.length === 1)
  expect(w.stock.asked[0]!.headers['x-api-key']).toBe('made-up-depot-2-x7q2')
  await until('the trouble is over', async () => (await troubles()).length === 0)
  expect((await w.ask('GET', `/${id}`)).body.schedule).toMatchObject({ state: 'on', call: { trouble: null } })
})
