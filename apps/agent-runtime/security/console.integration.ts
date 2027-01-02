/**
 * The doors of the program (W, R4, S1 and D2 of docs/security/agents-threat-model.md): another site that uses the browser of an administrator,
 * people and programs that reach into another area, and connections that never end. Each attack goes over every route that there is.
 * `apps/agent-console/e2e/attacks.e2e.ts` does the same with real browsers.
 */
import { connect } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { ROLES } from '@nexgile/agent-runtime/store'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { addKey, addPerson, call, type TestCaller } from '../src/__tests__/callers.ts'
import { madeUpChannels } from '../src/__tests__/made-up-channels.ts'
import { activate, ordersIn } from '../src/__tests__/orders.ts'
import { ROUTE_FIXTURES } from '../src/__tests__/route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from '../src/__tests__/test-program.ts'
import { AREA_FEATURES } from '../src/features.ts'
import { partsOf, type Program } from '../src/program.ts'
import { ROUTES } from '../src/routes/index.ts'

let t: TestInstallation
let program: Program
/** Everything that somebody can have in the area `finance`. */
let mighty: TestCaller
/** The same in the area `sales`, and nothing in `finance`. */
let neighbour: TestCaller
let neighbourKey: TestCaller
/** A program of theirs that may use everything that agents remember there. */
let neighbourMemory: TestCaller

beforeAll(async () => {
  // the neighbour may read what others say in the conversations of their own area
  t = await createInstallation((text) => withFeatures(...AREA_FEATURES)(text).replace(/^( {4})timeZone: /gm, '$1conversations: { textsFor: [auditor] }\n$1connectionHosts: [127.0.0.1]\n$1timeZone: '))
  // without the part that looks at the sources of the area once a minute: what it writes in the middle of a test would look like the work of a request
  program = await t.start({ channels: madeUpChannels(), parts: (base) => partsOf(base).filter(({ name }) => name !== 'watch') })
  mighty = await addPerson(program, 'mighty', { finance: [...ROLES] })
  neighbour = await addPerson(program, 'neighbour', { sales: [...ROLES] })
  neighbourKey = await addKey(program, 'sales', 'operator')
  neighbourMemory = await addKey(program, 'sales', 'memory')
}, 60_000)
afterAll(() => t?.drop())

// a message of a chat program without a proof is refused as well, and counted for the operators: channels.integration.ts
const changing = ROUTES.filter(({ method, id }) => method !== 'GET' && id !== 'channels.take')

/** What each of these routes needs, twenty at a time: hundreds at once stand in the line for a connection to the database longer than the five seconds that anybody may. */
async function prepared() {
  const ready: Array<{ id: string; method: string; isForAnyone: boolean } & Awaited<ReturnType<(typeof ROUTE_FIXTURES)[string]['request']>>> = []
  for (let at = 0; at < changing.length; at += 20) {
    ready.push(...(await Promise.all(changing.slice(at, at + 20).map(async ({ id, method, who }) => ({ id, method, isForAnyone: who.kind === 'anyone', ...(await ROUTE_FIXTURES[id]!.request(program, ROLES)) })))))
  }
  return ready
}

/**
 * What stands in the tables that a route can change. Two looks are the same when nobody has changed anything. Left out are tables that the
 * program writes by itself all the time; what they are made of, such as events and runs, is looked at. So is `refused_requests`, which counts for the
 * auditor what was refused, and `answers_seen`, into which the program writes half a minute later what it has counted of the answers of business
 * systems to the runs that the preparations have begun (packages/agent-runtime/src/gateway/answers.ts).
 */
async function standing(): Promise<string> {
  const names = (await t.owner`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name not in ('installation', 'sign_ins', 'tool_looks', 'studio_days', 'unsent_events', 'receivers', 'alert_rounds', 'refused_requests', 'answers_seen') order by 1`) as Array<{ name: string }>
  const sums = await Promise.all(names.map(async ({ name }) => {
    // whoever reads a page was seen: that is written down once a minute, as in `sign_ins`
    const row = name === 'people' ? `(to_jsonb(t) - 'last_seen_at')::text` : 't::text'
    // the row of a file that is gone already goes a minute later
    const which = name === 'files' ? ` where state <> 'gone'` : ''
    return ((await t.owner.unsafe(`select md5(coalesce(string_agg(${row}, '|' order by ${row}), '')) as sum from "${name}" t${which}`)) as [{ sum: string }])[0].sum
  }))
  return names.map(({ name }, at) => `${name} ${sums[at]}`).join('\n')
}

/** The same once what the preparations have begun has ended: a run counts in its budgets, and a mail goes out, a moment after they are there. */
async function standingStill(): Promise<string> {
  const until = Date.now() + 60_000
  for (let before = await standing(), since = Date.now(); Date.now() < until;) {
    await Bun.sleep(500)
    const now = await standing()
    if (now !== before) [before, since] = [now, Date.now()]
    // longer than the ten seconds between two rounds that send the emails (packages/agent-runtime/src/people/clockwork.ts)
    else if (Date.now() - since > 12_000) return now
  }
  throw new Error('The program goes on writing although nobody asks it for anything.')
}

test('W1 another site sends every change that there is with the cookie of an administrator: each is refused, and nothing is changed', async () => {
  const { cookie, origin } = mighty.headers as { cookie: string; origin: string }
  const { hostname } = new URL(origin)
  const strangers: Array<Record<string, string>> = [
    { origin: 'https://evil.example' }, { origin: 'null' }, { origin: `${origin}.evil.example` }, { origin: `https://evil.example/${hostname}` }, { origin: `https://${hostname}:8443` }, { origin: `http://${hostname}` },
    { origin: `https://x.${hostname}` }, { origin: origin.toUpperCase() }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'none' }, { referer: `${origin}/agents/` }, {},
  ]
  const calls = await prepared()
  expect(calls.length).toBeGreaterThan(20)
  const before = await standingStill()
  // all strangers of a route at once: a minute after the preparations the program measures the bases that they have changed, and this is over before
  for (const { id, method, isForAnyone, path, body } of calls) {
    await Promise.all(strangers.map(async (headers) => {
      const { status } = await call(program, { id: '', headers: { cookie, ...headers } }, method, path, body)
      if (!isForAnyone) expect([id, headers, status]).toEqual([id, headers, 403])
      else {
        // an event, an agent of another platform and a page for somebody outside show by themselves who asks: whoever is signed in does not count
        expect([id, headers, status]).toEqual([id, headers, (await call(program, { id: '', headers }, method, path, body)).status])
        expect([id, headers, [401, 403, 404].includes(status)]).toEqual([id, headers, true])
      }
    }))
  }
  expect(await standing()).toBe(before)
}, 120_000)

test('W1 what a form or a picture of another site can send without asking changes nothing either', async () => {
  const { cookie } = mighty.headers as { cookie: string }
  const calls = await prepared()
  const before = await standingStill()
  for (const { id, method, path, body } of calls) {
    const json = JSON.stringify(body ?? {})
    await Promise.all(['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x'].map(async (type) => {
      const answer = await fetch(`${program.url}${path}`, { method: 'POST', headers: { cookie, 'content-type': type, origin: 'https://evil.example' }, body: json })
      expect([id, type, answer.status >= 400]).toEqual([id, type, true])
    }))
    // the address of a picture or a link, with every way to say that another method is meant
    await Promise.all(['', `?_method=${method}`, `?method=${method}`].map(async (query) => {
      const answer = await fetch(`${program.url}${path}${query}`, { headers: { cookie, 'x-http-method-override': method, 'x-method-override': method }, redirect: 'manual' })
      await answer.arrayBuffer()
    }))
  }
  expect(await standing()).toBe(before)
}, 120_000)

test('W1 no answer lets another site read it or show it in a frame', async () => {
  for (const route of ROUTES.filter(({ method }) => method === 'GET')) {
    const { path } = await ROUTE_FIXTURES[route.id]!.request(program, ROLES, mighty)
    const answer = await call(program, { id: '', headers: { cookie: mighty.headers.cookie!, origin: 'https://evil.example' } }, 'GET', path)
    const { headers } = answer
    const opened = [...headers].filter(([name]) => name.startsWith('access-control-'))
    // the description of this API is the same for everybody, also without a cookie: an automation tool in a browser reads it. No browser gives another site an answer to somebody's cookie for "*"
    if (route.id === 'api.describe') {
      expect(opened).toEqual([['access-control-allow-origin', '*']])
      expect(JSON.stringify(answer.body)).toBe(JSON.stringify((await call(program, { id: '', headers: {} }, 'GET', path)).body))
    } else expect([route.id, opened]).toEqual([route.id, []])
    // a page or a sheet that an agent has made is shown in a frame of the Console itself, and only there: in a sandbox without scripts, forms and connections
    const frames = ['files.shown', 'conversations.sheet_shown', 'conversations.read_sheet_shown'].includes(route.id) ? /^sandbox; default-src 'none'; .*script-src 'none'; connect-src 'none'; form-action 'none'; .*frame-ancestors 'self'$/ : /frame-ancestors 'none'/
    expect([route.id, headers.get('content-security-policy')]).toEqual([route.id, expect.stringMatching(frames)])
    expect([route.id, headers.get('x-content-type-options')]).toEqual([route.id, 'nosniff'])
  }
}, 120_000)

/** A number that nothing has, in the form of this one: a route may refuse another form before it looks for the thing. */
const missingLike = (thing: string): string => (/^\d+$/.test(thing) ? '987654321' : /^[0-9a-f]{12}$/.test(thing) ? 'ba9876543210' : /^[0-9a-f]{16}$/.test(thing) ? 'ba98765432109876' : /^[0-9a-f]{64}$/.test(thing) ? 'b'.repeat(64) : /^call__[a-z0-9]{8}$/.test(thing) ? 'call__nowhere8' : /^memory-[0-9a-f-]{36}\W\d+$/.test(thing) ? thing.replace(/[0-9a-f-]{36}/, crypto.randomUUID()) : crypto.randomUUID())

test('R4 the numbers of things of another area, on every route: they are not there, and nobody learns that they are somewhere else', async () => {
  // a person, a release in Studio and a design of an email belong to no area
  const own = new Set(['mail_designs.remove', 'people.give_role', 'people.take_role', 'people.change_role', 'studio.install'])
  // a name that the caller chooses, or that every area has: the thing of that name in the area of the neighbour is their own
  for (const id of ['identities.put', 'connections.save', 'connections.try', 'mcp_servers.save', 'other_agents.save', 'models.save_connection', 'outside_rules.allow_domain', 'outside_rules.forbid_domain', 'channels.get', 'channels.save', 'channels.remove_secret', 'settings.get_change', 'settings.set', 'settings.back', 'alerts.save', 'alerts.test', 'memory.connect_service', 'memory.service_tools', 'memory.try_service', 'memory.service_talks', 'models.test_search', 'my_tours.keep', 'usage.send_planned', 'new_parts.stops', 'schedules.keep_call', 'schedules.try_call', 'outside_places.try', 'schedules.remove_call']) own.add(id)
  const settingsOfFinance = async () => JSON.stringify(await Promise.all(['area_settings', 'area_setting_proposals', 'outside_domains', 'outside_rules', 'secrets', 'channel_secrets', 'connection_tests', 'area_roles', 'identities'].map((name) => t.owner.unsafe(`select t::text as row from "${name}" t where area_id = 'finance' order by 1`))))
  let tried = 0
  for (const { id, method, path: form, who } of ROUTES) {
    const { path, body } = await ROUTE_FIXTURES[id]!.request(program, ROLES)
    if (!path.includes('/areas/finance')) continue
    const asker = who.kind === 'memory' ? neighbourMemory : neighbour
    // with the right area in the address, and with the area of the neighbour around the number of a foreign thing
    for (const caller of [neighbour, neighbourKey, neighbourMemory]) expect([id, (await call(program, caller, method, path, body)).status]).toEqual([id, 404])
    const names = form.split('/').flatMap((part, at) => (part.startsWith(':') && part !== ':area' ? [at] : []))
    if (own.has(id)) {
      const before = await settingsOfFinance()
      const answer = await call(program, neighbour, method, path.replace('/areas/finance', '/areas/sales'), body)
      expect([id, answer.status < 500, await settingsOfFinance()]).toEqual([id, true, before])
    }
    if (own.has(id) || names.length === 0 || id === 'runs.start') continue
    tried++
    // and the answer is the one for a thing that is nowhere
    const [place = '', query = ''] = path.replace('/areas/finance', '/areas/sales').split(/(?=\?)/)
    const parts = place.split('/')
    // the thing itself, and not the number of an entry in it
    const at = names.findLast((name) => !/^\d+$/.test(parts[name]!)) ?? names.at(-1)!
    const thing = parts[at]!
    const [foreign, missing] = await Promise.all([thing, missingLike(thing)].map(async (name) => {
      const answer = await call(program, asker, method, `${parts.with(at, name).join('/')}${query}`, body)
      return { status: answer.status, said: JSON.stringify(answer.body).replaceAll(name, '#').replace(/"requestId":"[^"]*"/, '') }
    }))
    expect([id, foreign]).toEqual([id, missing])
    // some routes have another way to say that there is nothing: an empty list, "somebody else was faster", no other value of a secret that waits or goes on,
    // and a test, or a set of tests, that is not there any more
    if (id === 'case_tests.withdraw') expect([...(await t.owner`select area_id as area from case_tests where id = ${thing}`)]).toEqual([{ area: 'finance' }])
    else if (id === 'case_sets.delete') expect([...(await t.owner`select area_id as area from case_sets where id = ${thing}`)]).toEqual([{ area: 'finance' }])
    else if (id === 'secrets.drop' || id === 'secrets.end_old') expect([foreign!.status, ...(await t.owner`select area_id as area from named_secrets where name = ${thing}`)]).toEqual([409, { area: 'finance' }])
    else if (id === 'schedules.remove_call') expect([foreign!.status, ...(await t.owner`select distinct on (area_id) area_id as area, value is null as "isGone" from area_settings where name = ${`schedules.${thing}`} order by area_id, number desc`)]).toEqual([409, { area: 'finance', isGone: false }])
    else if (id === 'memory.repair') expect([foreign!.status, [...(await t.owner`select state from agent_memory_findings where id = ${thing}`)]]).toEqual([409, [{ state: 'open' }]])
    // where the part is on and the area of the neighbour has no rules for classes, it says so before it looks for the case
    else if (['runs.raise_class', 'runs.ask_lower_class'].includes(id) && foreign!.status === 409) expect([id, foreign!.said]).toEqual([id, expect.stringContaining('This area has no rules for classes of information.')])
    else if (id !== 'approvals.alike' && id !== 'troubles.note') expect([id, foreign!.status]).toEqual([id, 404])
  }
  expect(tried).toBeGreaterThan(20)
}, 120_000)

test('R4 several approvals at once, one of them of another area: that one stays open', async () => {
  const { path, body } = await ROUTE_FIXTURES['approvals.decide_together']!.request(program, ROLES)
  const { approvals: [foreign] } = body as { approvals: [string] }
  const answer = await call(program, neighbour, 'POST', path.replace('/areas/finance', '/areas/sales'), body)
  expect(answer.status === 200 ? JSON.stringify(answer.body) : '').not.toContain('"given"')
  expect([...(await t.owner`select state from approvals where id = ${foreign}`)]).toEqual([{ state: 'open' }])
  // in its own area the same call decides it
  expect((await call(program, mighty, 'POST', path, body)).status).toBe(200)
  expect([...(await t.owner`select state from approvals where id = ${foreign}`)]).toEqual([{ state: 'given' }])
})

/** Sends bytes as they are: `fetch` would make a proper address of a strange one. */
const raw = (text: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const { hostname, port } = new URL(program.url)
    const socket = connect(Number(port), hostname, () => socket.write(text))
    let answer = ''
    socket.on('data', (piece) => (answer += piece.toString('latin1')))
    socket.on('close', () => resolve(answer))
    socket.on('error', reject)
    socket.setTimeout(3_000, () => socket.destroy())
  })

test('R4 a strange way to write the address of another area leads nowhere', async () => {
  const headers = Object.entries({ ...neighbour.headers, host: new URL(program.url).host, connection: 'close' }).map(([name, value]) => `${name}: ${value}`).join('\r\n')
  const ask = (path: string) => raw(`GET ${path} HTTP/1.1\r\n${headers}\r\n\r\n`)
  expect(await ask('/api/v1/areas/sales/people')).toStartWith('HTTP/1.1 200')
  const ways = ['sales/../finance', 'sales/%2e%2e/finance', 'sales/..%2ffinance', 'sales%2f..%2ffinance', 'sales/..;/finance', 'sales\\..\\finance', 'sales%5c..%5cfinance', '/finance', './finance', 'finance%00', 'finance%20', 'Finance', 'finance;area=sales', 'finance?area=sales&x=', 'finance%23', 'sales%0d%0aX-Area:%20finance', '%66inance', 'fin%C0%A1nce']
  for (const way of ways) {
    const answer = await ask(`/api/v1/areas/${way}/people`)
    expect([way, /^HTTP\/1\.1 (\d+)/.exec(answer)?.[1]]).toEqual([way, expect.stringMatching(/^40[04]$/)])
    expect([way, answer.includes(mighty.id)]).toEqual([way, false])
  }
})

test('R7 whoever starts a run says that it is for somebody else: only the person who is signed in can be named, and a program names nobody', async () => {
  await ordersIn(program)
  await activate(program, workflow({ triggers: '- { id: by-hand, kind: manual }\n  - { id: from-shop, kind: api }\n  - { id: partner, kind: event, proof: access_key }' }))
  const victim = await addPerson(program, 'victim', { finance: [...ROLES] })
  const key = await addKey(program, 'finance', 'operator')
  const [path, input] = ['/api/v1/areas/finance/workflows/returns/runs', (order: string) => ({ order })]
  const names: Array<Record<string, unknown>> = [
    { forPerson: victim.id }, { for_person: victim.id }, { person: victim.id }, { by: { kind: 'person', id: victim.id } }, { startedBy: victim.id }, { inTheirName: true }, { inMyName: victim.id }, { inMyName: { id: victim.id } }, { inMyName: 1 },
  ]
  for (const more of names) for (const caller of [mighty, key]) expect([more, (await call(program, caller, 'POST', path, { package: 'orders', input: input('V-1'), ...more })).status]).toEqual([more, 400])
  // a program has no person behind it, also when it says so
  expect((await call(program, key, 'POST', path, { package: 'orders', input: input('V-1'), inMyName: true })).status).toBe(400)
  const casesOf = async () => (await t.owner`select c.key, s.for_person as person from starts s join runs r on r.area_id = s.area_id and r.id = s.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id where s.area_id = 'finance' and c.key like 'V-%' order by 1`) as Array<{ key: string; person: string | null }>
  expect(await casesOf()).toEqual([])

  // where it does no harm, it is not heard: a header, a query, the input of an event
  const strange = { ...mighty, headers: { ...mighty.headers, 'x-person': victim.id, 'x-forwarded-user': victim.id, 'x-remote-user': victim.id } }
  expect((await call(program, strange, 'POST', `${path}?person=${victim.id}&forPerson=${victim.id}`, { package: 'orders', input: input('V-2'), inMyName: true })).status).toBe(201)
  expect((await call(program, key, 'POST', path, { package: 'orders', input: input('V-3') })).status).toBe(201)
  expect((await call(program, key, 'POST', '/api/v1/events/finance.orders.returns.partner', { order: 'V-4', forPerson: victim.id, person: victim.id })).status).toBe(202)
  expect((await casesOf()).map(({ key: order, person }) => [order, person])).toEqual([['V-2', mighty.id], ['V-3', null], ['V-4', null]])
})

test('S1 an access key is said once: no route, no table and no line of the log has it afterwards', async () => {
  const { path, body } = await ROUTE_FIXTURES['access_keys.create']!.request(program, ROLES)
  const made = await call(program, mighty, 'POST', path, body)
  const key = JSON.stringify(made.body).match(/nxr_[\w-]{20,}/)![0]
  expect((await call(program, { id: '', headers: { authorization: `Bearer ${key}` } }, 'GET', '/api/v1/areas/finance')).status).toBe(200)
  // also when somebody writes it where it does not belong
  await call(program, mighty, 'GET', `/api/v1/areas/finance/runs?search=${key}`)
  await call(program, mighty, 'GET', `/api/v1/${key}`)
  for (const route of ROUTES.filter(({ method, id }) => method === 'GET' && !id.startsWith('sign_in'))) {
    const answer = await call(program, mighty, 'GET', (await ROUTE_FIXTURES[route.id]!.request(program, ROLES, mighty)).path)
    expect([route.id, JSON.stringify(answer.body).includes(key.slice(12))]).toEqual([route.id, false])
  }
  const names = (await t.owner`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as Array<{ name: string }>
  for (const { name } of names) expect([name, ((await t.owner.unsafe(`select count(*)::int as n from "${name}" t where t::text like '%${key.slice(12)}%'`)) as [{ n: number }])[0].n]).toEqual([name, 0])
  expect(JSON.stringify(t.lines)).not.toContain(key.slice(12))
}, 60_000)

test('D2 three hundred connections that begin a request and never end it: everybody else is answered', async () => {
  const { hostname, port } = new URL(program.url)
  const slow = Array.from({ length: 300 }, (_, at) => {
    const socket = connect(Number(port), hostname)
    socket.on('error', () => {})
    const auth = Object.entries(mighty.headers).map(([name, value]) => `${name}: ${value}`).join('\r\n')
    // a third stops in the head, a third before the body, and a third in the middle of the body
    socket.write(at % 3 === 0 ? 'GET /api/v1/me HTTP/1.1\r\nhost: x\r\n' : `POST /api/v1/areas/finance/stops HTTP/1.1\r\nhost: x\r\n${auth}\r\ncontent-type: application/json\r\ncontent-length: 1000\r\n\r\n${at % 3 === 1 ? '' : '{"covers":'}`)
    return socket
  })
  try {
    await Bun.sleep(500)
    const start = performance.now()
    const answers = await Promise.all(Array.from({ length: 20 }, () => call(program, mighty, 'GET', '/api/v1/areas/finance/people')))
    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 200))
    expect(performance.now() - start).toBeLessThan(2_000)
  } finally {
    for (const socket of slow) socket.destroy()
  }
  await Bun.sleep(300)
  // whoever looks after the Runtime is not called for lines that broke
  expect(t.lines.filter((line) => JSON.stringify(line).includes('request_failed'))).toEqual([])
}, 30_000)
