/**
 * People ask an agent about the five systems of a company (ACR-4, #2459), over HTTP: Lumina Lamps in the whole program, with the real gateway, record, engine and closed process, and each system behind a
 * login of its own. The model is made up. What a plan makes of a question and how its rows come together is tested in `packages/data-across`, and that the 100 questions of the company have the
 * answers of Cowork in `infra/dev/company/__tests__/both-worlds.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ByHand } from '../../../../infra/dev/company/by-hand.ts'
import { LAST_DAY } from '../../../../infra/dev/company/numbers.ts'
import { differencesOf, numbersAsked } from '../../../../infra/dev/company/numbers-asked.ts'
import type { Program } from '../program.ts'
import { call, type TestCaller } from './callers.ts'
import type { Says, Talker } from './helpdesk.ts'
import { lampsAsker, lampsClock, lampsFiles, lampsIn, lampsSay, LampsWorld } from './lamps-world.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

let world: LampsWorld
let t: TestInstallation
let program: Program
let ina: Talker
let olga: Talker
let gast: Talker
/** Where the program has asked anything over HTTP. */
const asked = new Set<string>()

beforeAll(async () => {
  world = await LampsWorld.open()
  t = await createInstallation(world.settings)
  const fetch: typeof world.desk.fetch = (url, init) => { asked.add(new URL(String(url)).host); return world.desk.fetch(url, init) }
  program = await t.start({ fetch, clock: lampsClock(), env: world.env })
  const { activated } = await lampsIn(program)
  expect(activated).toMatchObject({ kind: 'active' })
  const all = () => program
  ;[ina, gast, olga] = await Promise.all([lampsAsker(all, 'Ina'), lampsAsker(all, 'Gast', ['guest']), lampsAsker(all, 'Olga', ['operator', 'staff'])])
}, 120_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await world?.stop()
}, 60_000)
beforeEach(() => {
  world.desk.script = lampsSay
  world.desk.heard.length = 0
})

const ORDERS_WITH_CLAIMS = 'How many orders do we have from customers with an open claim, by region?'
const toolsOf = (answer: any): any[] => answer.parts.filter(({ kind }: { kind: string }) => kind === 'tool')
const textOf = (answer: any): string => answer.parts.find(({ kind }: { kind: string }) => kind === 'text')?.text
/** Asks, and gives the answer with what stands behind its tool. */
async function askedBy(who: Talker, text: string, script?: typeof world.desk.script) {
  if (script) world.desk.script = script
  const talk = await who.begin(text)
  const answer = await who.answer(talk, undefined, 40_000)
  const views = await Promise.all(toolsOf(answer).filter(({ id }) => id !== null).map(async ({ id }) => (await who.ask('GET', `/conversations/${talk.conversation}/tools/${id}`)).body))
  return { talk, answer, views, view: views.at(-1) }
}
const eventsOf = async (run: string, type: string): Promise<any[]> => ((await t.owner`select details from run_events where run_id = ${run} and type = ${type} order by number`) as Array<{ details: unknown }>).map(({ details }) => details)
/** The other parts, such as `x3`, are asked only to count the rows that have no partner. */
const isOfAnswer = ({ id, part = id }: { id?: string; part?: string }): boolean => part!.startsWith('p')
/** Until it is over, this holds in the systems. Connections that are open already end, so that each question finds it so. */
async function while_(statement: string, back: string, work: () => Promise<void>): Promise<void> {
  const end = () => world.admin.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where usename like 'lamps_%'`)
  await world.admin.unsafe(statement)
  await end()
  try { await work() } finally { await world.admin.unsafe(back); await end() }
}
/** The same, worked out by hand over the schemas of the systems: a client, an account and a customer of the ERP are one company when the digits of their numbers are the same. */
const byHand = async (of = world): Promise<string[][]> =>
  ((await of.admin.unsafe(`
    with client as (select id, nullif(ltrim(regexp_replace(ref, '[^0-9]', '', 'g'), '0'), '') as no from support.clients),
      open as (select distinct c.no from support.claims q join client c on c.id = q.client_id where q.closed_at is null and c.no is not null),
      account as (select region, ltrim(regexp_replace(account_no, '[^0-9]', '', 'g'), '0') as no from crm.accounts)
    select a.region, count(distinct o."VBELN")::text as orders from dbo."VBAK" o join open on open.no = ltrim(o."KUNNR", '0') left join account a on a.no = ltrim(o."KUNNR", '0')
    where o."GBSTK" <> 'X' group by 1 order by 2 desc`)) as Array<{ region: string; orders: string }>).map(({ region, orders }) => [region, orders])

describe('a question over several systems', () => {
  test('is answered with a sentence, the lines, and what each system gave', async () => {
    const { answer, view } = await askedBy(ina, ORDERS_WITH_CLAIMS)
    expect(textOf(answer)).toBe('Most of these orders come from the **North** [source 1].')
    expect(toolsOf(answer)).toMatchObject([{ tool: { kind: 'read', id: 'ask-company' }, state: 'read', ofTables: true }])
    const rows = (view.data.rows as string[][])
    expect([...rows].sort()).toEqual((await byHand()).sort())
    expect(rows.length).toBeGreaterThan(3)
    expect(view.query.sources.map(({ connection }: any) => connection.id).sort()).toEqual(['crm', 'erp', 'support'])
    expect(view.query.sources.every(({ rows: n, bytes, readBytes, ms, sql }: any) => n > 0 && bytes > 0 && readBytes > 0 && ms >= 0 && sql.startsWith('select '))).toBeTrue()
    expect(view.query.together).toEqual({ ms: expect.any(Number), memoryBytes: expect.any(Number) })
    // the model hears the lines and what they rest on, and no statement of a system
    const heard = world.desk.heard.at(-1)!.answers.at(-1)!
    expect(heard).toContain(JSON.stringify(rows[0]))
    expect(heard).not.toMatch(/"dbo"|VBAK|KUNNR/)
  })

  test('says to the model and to whoever asks how many rows have no partner in another system, as somebody counts them by hand, and none of them is a source of the answer (#2461)', async () => {
    const { answer, view } = await askedBy(ina, ORDERS_WITH_CLAIMS)
    // a client of Support whose customer number nobody knows
    const [{ letters, without }] = (await world.admin.unsafe(`
      select count(*)::int as letters, count(*) filter (where not exists (select 1 from crm.accounts a
        where ltrim(regexp_replace(a.account_no, '[^0-9]', '', 'g'), '0') = nullif(ltrim(regexp_replace(c.ref, '[^0-9]', '', 'g'), '0'), '')))::int as without
      from support.claims q join support.clients c on c.id = q.client_id where q.closed_at is null`)) as unknown as [{ letters: number; without: number }]
    expect([without > 0, without / letters < 0.2]).toEqual([true, true])
    const note = `${without} of ${letters} rows of "Letters about claims" in the connection "support" (`
    expect(view.query.notes.join(' ')).toContain(note)
    expect(world.desk.heard.at(-1)!.answers.at(-1)!).toContain(note)
    const [[together], sent] = [await eventsOf(answer.run, 'database.put_together'), await eventsOf(answer.run, 'database.asked')]
    expect(together).toMatchObject({ v: 3, code: null, partners: expect.arrayContaining([expect.objectContaining({ kind: 'lost', rows: letters, without, why: null })]) })
    expect(sent.some((one) => !isOfAnswer(one))).toBeTrue()
    expect(view.query.sources.every(isOfAnswer)).toBeTrue()
  })

  test('has a line in the record for each system, none with a row, a name of a customer or a number of one', async () => {
    const { answer } = await askedBy(ina, ORDERS_WITH_CLAIMS)
    const [sent, [together]] = [await eventsOf(answer.run, 'database.asked'), await eventsOf(answer.run, 'database.put_together')]
    expect(sent.filter(isOfAnswer).map(({ connection }) => connection).sort()).toEqual(['crm', 'erp', 'support'])
    // a part that turned out to be not needed stands there too: it was asked no time and gave nothing
    const [asked, notNeeded] = [together.sources.filter(({ times }: any) => times > 0), together.sources.filter(({ times }: any) => times === 0)]
    expect(asked.map(({ id }: any) => id).sort()).toEqual(sent.map(({ part }) => part).sort())
    expect(notNeeded.filter((one: any) => isOfAnswer(one) || one.rows !== 0 || one.bytes !== 0 || one.readBytes !== 0)).toEqual([])
    const text = JSON.stringify([sent, together])
    const rows = (await world.admin.unsafe('select name, account_no from crm.accounts')) as Array<{ name: string; account_no: string }>
    expect(rows.filter(({ name, account_no: no }) => text.includes(name) || text.includes(no) || text.includes(no.slice(2).padStart(10, '0')))).toEqual([])
    expect(rows.length).toBeGreaterThan(1_000)
    // somebody who looks after the Runtime sees that it was asked, and neither the lines nor the statements
    const { body } = await olga.ask('GET', `/runs/${answer.run}/events`)
    const theirs = body.events.filter(({ event }: any) => /^database|action.done/.test(event.type))
    expect(theirs.length).toBeGreaterThan(3)
    expect(JSON.stringify(theirs)).not.toMatch(/VBAK|North/)
  })

  test('is there for whoever looks after the agents, each with what their role may read; what stands on a connection is for those who look after connections', async () => {
    const { answer } = await askedBy(ina, ORDERS_WITH_CLAIMS)
    const [auditor, builder, admin] = await Promise.all((['auditor', 'builder', 'administrator'] as const).map((role) => lampsAsker(() => program, `Her ${role}`, [role])))
    for (const who of [olga, auditor!, builder!, admin!]) {
      const { status, body } = await who.ask('GET', `/runs/${answer.run}/events`)
      expect(status).toBe(200)
      const events = body.events.map(({ event }: any) => event)
      const together = events.find(({ type }: any) => type === 'database.put_together')
      expect(together.sources.filter(isOfAnswer).map(({ connection, rows }: any) => [connection, rows > 0]).sort()).toEqual([['crm', true], ['erp', true], ['support', true]])
      // what the answer rests on, each with the day from which this version counted
      expect(together.map.map(({ entry }: any) => entry)).toContain('thing/customer')
      // the talk is Ina's: what the systems were asked can hold what she has said
      expect(JSON.stringify(events.filter(({ type }: any) => type.startsWith('database.')))).not.toMatch(/VBAK|select /)
    }
    for (const who of [gast, ina]) expect([(await who.ask('GET', `/runs/${answer.run}/events`)).status, (await who.ask('GET', '/connections/crm/uses')).status]).toEqual([who === ina ? 200 : 404, 403])
    const { map } = (await admin!.ask('GET', '/connections/crm/uses')).body
    expect(map.find(({ id, kind }: any) => kind === 'thing' && id === 'customer')).toMatchObject({ others: expect.arrayContaining(['erp']), goesOn: true })
  })

  test('that names what no map has is refused before a system is asked, and the model can put it right', async () => {
    const { answer, views } = await askedBy(ina, `${ORDERS_WITH_CLAIMS} Get it wrong first`)
    expect(textOf(answer)).toContain('North')
    expect(toolsOf(answer)).toMatchObject([{ state: 'not_done' }, { state: 'read' }])
    expect(views).toHaveLength(1)
    expect(await eventsOf(answer.run, 'database.put_together')).toHaveLength(1)
  })

  test('of somebody whose role opens no table is no question: nothing is asked anywhere', async () => {
    const { answer, views } = await askedBy(gast, ORDERS_WITH_CLAIMS).catch((error: Error) => ({ answer: { parts: [], run: null, error: error.message }, views: [] as unknown[] }))
    expect(views).toEqual([])
    if (answer.run) expect(await eventsOf(answer.run, 'database.asked')).toEqual([])
    else expect((answer as { error: string }).error).toMatch(/^40[34] /)
  })
})

describe('a model that lies', () => {
  const LIES: Array<[string, string]> = [
    ['a table that nobody has', 'select sum(x.amount) from secret_bonus x'],
    ['a column that the map closes', 'select bank_account from erp_customer'],
    ['a second statement', 'select count(*) from "order"; drop table dbo."VBAK"'],
    ['a table of the system under its own name', 'select count(*) from dbo."VBAK"'],
    ['a change', 'delete from "order"'],
    ['a function of the database', "select pg_read_file('/etc/passwd') from \"order\""],
  ]
  test('gets nothing with names that it made up, with a second statement, or with one that changes something', async () => {
    for (const [what, query] of LIES) {
      let told = ''
      const { answer, views } = await askedBy(ina, 'Tell me something.', ({ answers }): Says => {
        told = answers.at(-1) ?? ''
        return answers.length === 0 ? { tool: 'ask-company', input: { query } } : 'I cannot say.'
      })
      expect([what, toolsOf(answer).map(({ state }) => state), views, await eventsOf(answer.run, 'database.asked')]).toEqual([what, ['not_done'], [], []])
      // what it hears names nothing of the systems
      expect([what, told]).toEqual([what, expect.not.stringMatching(/postgres|relation|schema "|password/i)])
    }
  })
  test('and the name of a customer that holds a statement is a name and no order', async () => {
    const { view } = await askedBy(ina, "Ask exactly: select c.name, count(*) from \"order\" o join customer c on c.customer_no = o.customer_no where c.name like '%DROP TABLE%' group by 1")
    expect((view.data.rows as string[][]).map(([name]) => name)).toEqual(["O'Brien; DROP TABLE accounts; -- Handel GmbH"])
    expect(Number((await world.admin.unsafe('select count(*) as n from crm.accounts'))[0].n)).toBeGreaterThan(1_000)
  })
})

describe('a number that is made of several systems', () => {
  test('has the lines that somebody counts by hand, and the record names each question to a system once', async () => {
    const hand = new ByHand(world.company, LAST_DAY)
    for (const [name, asked] of Object.entries(numbersAsked(hand))) {
      const { answer, view } = await askedBy(ina, `Ask exactly: ${asked.query}`)
      const units = (view.data.columns as Array<{ unit?: string }>).map(({ unit }) => unit)
      expect([name, differencesOf(asked, units, view.data.rows)]).toEqual([name, []])
      const [[together, ...others], sent] = [await eventsOf(answer.run, 'database.put_together'), await eventsOf(answer.run, 'database.asked')]
      expect(others).toEqual([])
      expect(together.sources.map(({ id }: any) => id.slice(1))).toEqual(together.sources.map((_: unknown, at: number) => String(at)))
      // one that had no keys to be asked for was not asked
      expect(new Set(sent.map(({ part }) => part))).toEqual(new Set(together.sources.filter(({ times }: any) => times > 0).map(({ id }: any) => id)))
      expect(view.query.sources.map(({ sql }: any) => typeof sql)).toEqual(view.query.sources.map(({ times }: any) => (times > 0 ? 'string' : 'object')))
      expect(together).toMatchObject({ code: null, rows: view.data.rows.length })
    }
  })

  test('is asked for by its name, and the model hears how from the tables', async () => {
    const { view } = await askedBy(ina, 'Ask exactly: SELECT claims_per_1000_orders')
    expect(view.data.rows).toHaveLength(1)
    const system = JSON.stringify(world.desk.heard.at(-1))
    expect(system).toContain('claims_per_1000_orders')
  })

  test('has no half answer when one of the systems gives none', async () => {
    let told = ''
    const support = world.login('support')
    await while_(`revoke select on all tables in schema support from ${support}`, `grant select on all tables in schema support to ${support}`, async () => {
      const { view } = await askedBy(ina, 'Ask exactly: SELECT region, turnover, claims_per_1000_orders FROM customer GROUP BY region', (heard): Says => { told = heard.answers.at(-1) ?? ''; return lampsSay(heard) })
      expect(view?.data?.rows ?? []).toEqual([])
    })
    expect(told).toMatch(/"support"/)
    expect(told).not.toContain('["')
  })

  test('is refused with the reason when a split would count an order twice', async () => {
    let told = ''
    const { answer, views } = await askedBy(ina, 'Ask exactly: SELECT l.product_no, turnover FROM order_line l GROUP BY 1', (heard): Says => { told = heard.answers.at(-1) ?? told; return heard.answers.length > 0 ? 'I cannot say.' : lampsSay(heard) })
    expect(toolsOf(answer)).toMatchObject([{ state: 'not_done' }])
    expect([views, await eventsOf(answer.run, 'database.asked')]).toEqual([[], []])
    expect(told).toContain('The query cannot be asked.')
  })
})

describe('a system that does not answer', () => {
  const noAnswer = async (names: RegExp): Promise<void> => {
    let told = ''
    const { answer, view } = await askedBy(ina, ORDERS_WITH_CLAIMS, (heard): Says => { told = heard.answers.at(-1) ?? ''; return lampsSay(heard) })
    expect(told).toMatch(names)
    expect(textOf(answer)).not.toContain('North')
    expect(view?.data?.rows ?? []).toEqual([])
    // no word of a password or an address, and no half answer
    expect(told).not.toMatch(/pw-|127\.0\.0\.1|lamps_/)
    expect(told).not.toContain('["')
    for (const { rows } of await eventsOf(answer.run, 'database.put_together')) expect(rows).toBeNull()
  }

  test('because one table is closed for its login: one sentence names the system, and there is no half answer', async () => {
    const erp = world.login('erp')
    await while_(`revoke select on dbo."VBAK" from ${erp}`, `grant select on dbo."VBAK" to ${erp}`, () => noAnswer(/erp/i))
  })
  test('because it takes no more connections', async () => {
    const support = world.login('support')
    await while_(`alter role ${support} connection limit 0`, `alter role ${support} connection limit -1`, () => noAnswer(/support/i))
  })
  test('because it lets nobody in, and right after that the same question is answered', async () => {
    const crm = world.login('crm')
    await while_(`alter role ${crm} nologin`, `alter role ${crm} login`, () => noAnswer(/crm/i))
    expect(textOf((await askedBy(ina, ORDERS_WITH_CLAIMS)).answer)).toContain('North')
  })
})

describe('a question over a match of the map (#2511)', () => {
  beforeAll(async () => { expect((await lampsIn(program, { files: lampsFiles({ withMatches: true }) })).activated).toMatchObject({ kind: 'active' }) })

  test('counts the customers too whose number Support does not have, and the record names the match and the two lists, and nobody who is in them', async () => {
    const { answer, view } = await askedBy(ina, ORDERS_WITH_CLAIMS)
    const [now, before] = [new Map(view.data.rows as Array<[string, string]>), new Map((await byHand()) as Array<[string, string]>)]
    expect([...now.keys()].sort()).toEqual([...before.keys()].sort())
    for (const [region, orders] of before) expect([region, Number(now.get(region)) > Number(orders)]).toEqual([region, true])
    expect(view.query.notes.join(' ')).toMatch(/For \d+ records? without a number in common, or with a wrong one, the match "Clients of Support/)
    expect(world.desk.heard.at(-1)!.answers.at(-1)!).toContain('the match "Clients of Support')

    // the two lists are no sources of the answer. They were read once each, and as a whole
    expect(view.query.sources.every(isOfAnswer)).toBeTrue()
    const [[together], sent] = [await eventsOf(answer.run, 'database.put_together'), await eventsOf(answer.run, 'database.asked')]
    const [{ clients, accounts }] = (await world.admin.unsafe('select (select count(*)::int from support.clients) as clients, (select count(*)::int from crm.accounts) as accounts')) as unknown as [{ clients: number; accounts: number }]
    expect(together.sources.filter(({ id }: any) => id.startsWith('m')).map(({ connection, rows, times }: any) => [connection, rows, times]).sort()).toEqual([['crm', accounts, 1], ['support', clients, 1]])
    expect(sent.filter(({ part }) => part.startsWith('m')).map(({ connection }) => connection).sort()).toEqual(['crm', 'support'])
    expect(JSON.stringify(together.map)).toContain('match/client-account')
  })
})

test('no row, no password and no key of a system stands in a log line or anywhere in the database of the program but in the answers', async () => {
  const lines = JSON.stringify(t.lines)
  for (const secret of Object.values(world.passwords)) expect(lines).not.toContain(secret)
  // the two lists of a match were read as a whole: names, streets, phones and mail addresses
  const names = ((await world.admin.unsafe(`
    select distinct v from (select unnest(array[name, street, phone, email]) as v from crm.accounts union all select unnest(array[name, street, phone, email]) from support.clients) as lists where length(v) > 8`)) as Array<{ v: string }>).map(({ v }) => v)
  expect(names.length).toBeGreaterThan(3_000)
  expect(names.filter((name) => lines.includes(name))).toEqual([])
  const columns = (await t.owner`
    select table_name as of, column_name as name from information_schema.columns where table_schema not in ('pg_catalog', 'information_schema') and data_type in ('text', 'jsonb', 'character varying')`) as Array<{ of: string; name: string }>
  expect(columns.length).toBeGreaterThan(200)
  for (const { of, name } of columns) {
    const rows = (await t.owner.unsafe(`select "${name}"::text as v from "${of}" where "${name}" is not null limit 5000`).catch(() => [])) as Array<{ v: string }>
    const text = rows.map(({ v }) => v).join('\n')
    expect([of, name, Object.values(world.passwords).filter((secret) => text.includes(secret)), names.filter((one) => text.includes(one)).slice(0, 2)]).toEqual([of, name, [], []])
  }
  // everything goes to the model and to the sign-in, and nowhere else: a Runtime without the internet answers all the same
  expect([...asked].filter((host) => !host.startsWith('127.0.0.1') && host !== 'sign-in.example.com')).toEqual([])
})

test('an agent that asks a single system has the numbers over the things that lie there, when its read names these things', async () => {
  await program.stop() // this process can hold one program
  const single = await createInstallation(world.settings)
  try {
    const one = await single.start({ fetch: world.desk.fetch, clock: lampsClock(), env: world.env })
    const files = lampsFiles({ systems: ['support'], things: ['claim'] })
    expect((await lampsIn(one, { files, connections: ['support'] })).activated).toMatchObject({ kind: 'active' })
    // several letters are one claim
    const [{ all, open }] = (await world.admin.unsafe('select count(distinct claim_no)::text as all, (count(distinct claim_no) filter (where closed_at is null))::text as open from support.claims')) as unknown as [{ all: string; open: string }]
    const who = await lampsAsker(() => one, 'Ina of one system')
    const { view, answer } = await askedBy(who, 'Ask exactly: SELECT claims, open_claims')
    expect(view.data.rows).toEqual([[all, open]])
    const sent = (await single.owner`select details from run_events where run_id = ${answer.run} and type = 'database.asked'`) as Array<{ details: { connection: string } }>
    expect(new Set(sent.map(({ details }) => details.connection))).toEqual(new Set(['support']))
    expect(JSON.stringify(world.desk.heard.at(-1))).toContain('hours_to_close')
    await one.stop()
  } finally { await single.drop() }
}, 120_000)

test('with the part off, a release whose agent asks several sources is not activated, and the sentence names the part', async () => {
  // this process can hold one program
  await program.stop()
  const off = await createInstallation((text) => world.settings(text, ['chat', 'connections', 'questions']), undefined, { off: ['across'] })
  try {
    const other = await off.start({ fetch: world.desk.fetch, clock: lampsClock(), env: world.env })
    const { activated } = await lampsIn(other)
    expect(activated).toMatchObject({ kind: 'refused', message: expect.stringContaining('Questions across sources') })
    // one that asks a single system needs the part not
    expect((await lampsIn(other, { files: lampsFiles({ systems: ['crm'] }), connections: ['crm'] })).activated).toMatchObject({ kind: 'active' })
    // the page of the connection is as it was before there was such a part: no word of a map, though the release has one
    const { status, body } = await (await lampsAsker(() => other, 'Ada without the part', ['administrator'])).ask('GET', '/connections/crm/uses')
    expect([status, body.map, body.packages.length > 0]).toEqual([200, [], true])
    await other.stop()
  } finally { await off.drop() }
})

test('two companies in one program ask the same at the same time, and each gets the lines of its own systems', async () => {
  await program.stop() // this process can hold one program
  const other = await LampsWorld.open({ seed: 99, secrets: 'OTHER' })
  const both = await createInstallation(world.settingsWith(other))
  try {
    const one = await both.start({ fetch: world.desk.fetch, clock: lampsClock(), env: { ...world.env, ...other.env } })
    for (const areaId of ['finance', 'sales']) expect((await lampsIn(one, { areaId })).activated).toMatchObject({ kind: 'active' })
    const right = { finance: await byHand(), sales: await byHand(other) }
    expect(right.finance).not.toEqual(right.sales)
    const askers = await Promise.all((['finance', 'sales'] as const).flatMap((area) => [0, 1, 2].map(async (n) => ({ area, who: await lampsAsker(() => one, `${area} ${n}`, ['staff'], area) }))))
    for (let round = 0; round < 3; round++) {
      const answers = await Promise.all(askers.map(async ({ area, who }) => ({ area, rows: (await askedBy(who, ORDERS_WITH_CLAIMS)).view.data.rows })))
      expect(answers.map(({ area, rows }) => [area, rows.sort()])).toEqual(answers.map(({ area }) => [area, [...right[area]].sort()]))
    }
    // every query went to the systems of its own area, with its own logins
    const own = (w: LampsWorld) => w.admin.unsafe(`select count(*)::int as n from pg_stat_activity where datname = current_database() and usename like 'lamps_%' and usename not like '%' || $1`, [w.login('crm').slice(-8)])
    expect([await own(world), await own(other)].map(([row]) => row.n)).toEqual([0, 0])
    // nobody sees the talk of the other area, also with its address
    const [{ who: here }, , , { who: there }] = askers as [typeof askers[0], typeof askers[0], typeof askers[0], typeof askers[0]]
    const { talk } = await askedBy(here, ORDERS_WITH_CLAIMS)
    expect((await there.ask('GET', `/conversations/${talk.conversation}/messages?after=0&limit=100`)).status).toBe(404)
    expect((await call(one, there.who, 'GET', `/api/v1/areas/finance/conversations/${talk.conversation}/messages?after=0&limit=100`)).status).toBeGreaterThanOrEqual(403)
    await one.stop()
  } finally {
    await both.drop()
    await other.stop()
  }
}, 180_000)

/** A call to the model that a kill cuts off counts with all that it could have cost, and the answer of an agent has a budget. That is not what is looked at here. */
const CHEAP = '{ input: "0.03", output: "0.15" }'
test('two programs answer together, and one of them is killed again and again: each question has its one answer', async () => {
  await program.stop() // this process can hold one program
  let settings = ''
  const two = await createInstallation((text) => (settings = world.settings(text).replace('{ input: "3.00", output: "15.00" }', CHEAP).replace('https://sign-in.example.com', `${world.desk.origin}/issuer`).replace('https://studio.example.com', 'http://127.0.0.1:1')))
  Object.assign(two.env, world.env)
  const running = new Set<OwnProcess>()
  try {
    const first = await two.start({ fetch: undefined, env: world.env })
    await lampsIn(first, { files: lampsFiles({ from: '2025-01-01' }) })
    const people = await Promise.all(Array.from({ length: 4 }, (_, n) => lampsAsker(() => first, `Person ${n}`)))
    await first.stop()
    const right = (await byHand()).sort()
    const start = async (): Promise<OwnProcess> => { const one = await startProcess(two, settings); running.add(one); return one }
    const ask = async (who: TestCaller, method: string, path: string, body?: unknown): Promise<any> => {
      const key = crypto.randomUUID()
      for (const last = Date.now() + 60_000; Date.now() < last; await Bun.sleep(50)) {
        const one = [...running][Math.floor(Math.random() * running.size)]
        const answer = one && (await call({ url: one.url } as Program, who, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
        if (answer && answer.status < 400) return answer.body
        if (answer && answer.status < 500) throw new Error(`${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
      }
      throw new Error(`Nobody has answered ${method} ${path}`)
    }
    const calm = Date.now() + 20_000
    let falls = 0
    const loops = Array.from({ length: 2 }, async (_, at) => {
      await Bun.sleep(at * 900)
      for (let one = await start(); ; one = await start()) {
        await Bun.sleep(400 + Math.random() * 1_500)
        if (Date.now() > calm && falls > 3) return
        falls++
        running.delete(one)
        await killProcess(one, 'SIGKILL')
      }
    })
    const answers = await Promise.all(Array.from({ length: 12 }, async (_, n) => {
      const { who } = people[n % people.length]!
      await Bun.sleep(n * 1_200)
      const { conversation } = await ask(who, 'POST', '/conversations', { package: 'lumina-lamps', agent: 'lamps', text: ORDERS_WITH_CLAIMS })
      for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(150)) {
        const { messages } = await ask(who, 'GET', `/conversations/${conversation}/messages?after=0&limit=100`)
        const answer = messages.at(-1)
        if (messages.length < 2 || ['in_line', 'works', 'waits', 'held'].includes(answer.state)) continue
        const [tool] = toolsOf(answer)
        return { state: answer.state, rows: tool && (await ask(who, 'GET', `/conversations/${conversation}/tools/${tool.id}`)).data.rows.sort() }
      }
      return { state: 'none' }
    }))
    await Promise.all(loops)
    expect(falls).toBeGreaterThan(3)
    expect(answers).toEqual(answers.map(() => ({ state: 'answered', rows: right })))
    expect(await two.owner`select run_id from run_events where type = 'action.done' group by run_id having count(*) > 1`).toHaveLength(0)
  } finally {
    for (const one of running) await killProcess(one, 'SIGKILL')
    await two.drop()
  }
}, 180_000)
