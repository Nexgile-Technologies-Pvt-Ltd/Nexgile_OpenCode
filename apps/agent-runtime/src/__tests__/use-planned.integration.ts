/**
 * The reports of the use that go out by themselves in the running program (SEE-4, #2197), over HTTP: an administrator saves one, it goes out on its Monday by
 * email and to a program with the numbers of the page, and who may see or change what. When one is due and what happens when something is away is tested in
 * packages/agent-runtime/src/usage/__tests__/sender.integration.ts.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isSigned, Receiver } from '@nexgile/agent-runtime/programs/testing'
import { testCertificates } from '@nexgile/agent-runtime/telemetry/testing'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { eachRowOfWorkbook } from '@nexgile/file-readers/table-rows'
import { SETTINGS_OF_PAGES } from '../area-settings/names.ts'
import type { Program, ProgramOptions } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, HELPER, Talker, wordsOf } from './helpdesk.ts'
import { MovedClock } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const SECRET = `whsec_${Buffer.from('a secret of the tests, long enough').toString('base64')}`
const world = new HelpdeskWorld()
const clock = new MovedClock()
/** So long the database is away in the last test. 30 seconds were tried by hand (`NEXGILE_TEST_AWAY_MS=30000`). */
const AWAY_MS = Number(process.env.NEXGILE_TEST_AWAY_MS ?? 3_000)
const QUICK: ProgramOptions = { reportTimes: { roundMs: 1 }, clock }
/** What each talk costs with the made-up model. */
const COST = 0.003_75
/** `sales` has the settings of the part and not the part. */
const settings = (text: string): string => world.settings(text).replace('    features: [chat]\n', '    features: [chat, connections, settings, usage]\n').replace('  sales:\n', '  sales:\n    usage: { saves: [] }\n')
  .replace('network: { noProxy: [127.0.0.1] }', 'network: { noProxy: [127.0.0.1], insideHosts: [localhost], certificates: [./ca.pem] }')

let t: TestInstallation
let receiver: Receiver
let program: Program
let ada: TestCaller
let audra: TestCaller
let bob: TestCaller
let otto: TestCaller
let mia: TestCaller
let robot: TestCaller

const at = (path: string, area = 'finance') => `/api/v1/areas/${area}${path}`
const ask = async (method: string, path: string, body?: unknown, who = ada, area?: string) => {
  const { status, body: said } = await call(program, who, method, at(path, area), body)
  return { status, ...said }
}
const planned = async (who = ada) => await ask('GET', '/usage/planned', undefined, who)
const one = async (report: string, who = ada) => (await planned(who)).reports.find((entry: { report: string }) => entry.report === report)
/** As the page saves it: with the route of every setting. */
const save = async (report: string, value: object, who = ada, more: object = {}) =>
  await ask('PUT', `/settings/reports.${report}`, { value, replaces: (await one(report))?.change ?? null, reason: 'The managers want it', ...more }, who)
/** Its own answer has a `status` too. */
const send = async (report: string, rule: object) => (await call(program, ada, 'POST', at(`/usage/planned/${report}/send`), { rule })).body
const WEEK = { what: { time: 'last_week', by: 'agent' }, each: 'monday', at: '07:00' }
const mailTo = (...roles: string[]) => ({ by: 'email', roles })
const on = (time: string): void => clock.goTo(new Date(time))
async function mails(): Promise<Array<{ to: string; text: string; file: string | null }>> {
  const folder = join(t.folder, 'mail')
  const names = (await readdir(folder).catch(() => [])).toSorted()
  return await Promise.all(names.filter((name) => name.endsWith('.txt')).map(async (name) => {
    const text = await readFile(join(folder, name), 'utf8')
    const file = names.find((other) => other !== name && other.startsWith(name.slice(0, -4)))
    return { to: /^To: (.*)$/m.exec(text)![1]!.trim(), text, file: file === undefined ? null : join(folder, file) }
  }))
}

beforeAll(async () => {
  on('2026-12-30T09:00:00Z')
  const { ca, server } = await testCertificates()
  receiver = new Receiver(server)
  t = await createInstallation(settings)
  await writeFile(join(t.folder, 'ca.pem'), ca)
  program = await t.start({ fetch: world.fetch, ...QUICK })
  await helpdeskIn(program)
  const sponsor = await addPerson(program, 'Sue', { finance: ['builder'] })
  const stays = await program.runtime.identities.put('finance', { kind: 'agent', package: HELPER.package, id: HELPER.agent, sponsor: sponsor.id, until: '2027-07-31', connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: sponsor.id })
  if (stays.kind === 'refused') throw new Error(stays.message)
  const far = { endsAt: new Date('2027-08-01T00:00:00Z') }
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] }, { ...far, email: 'ada@acme.test' })
  audra = await addPerson(program, 'Audra', { finance: ['auditor'] }, { ...far, email: 'audra@acme.test' })
  bob = await addPerson(program, 'Bob', { finance: ['builder'] }, { ...far, email: 'bob@acme.test' })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] }, { ...far, email: 'otto@acme.test' })
  mia = await addPerson(program, 'Mia', { finance: ['employee'] }, { ...far, email: 'mia@acme.test' })
  robot = await addKey(program, 'finance', 'costs', far)
  await until('the area is counted', async () => (await ask('GET', '/usage/report')).status === 200)
  const talker = new Talker(() => program, mia)
  for (const text of ['One', 'Two']) expect(wordsOf(await talker.answer(await talker.begin(text)))).toBe('Good morning.')
  expect(await ask('POST', '/secrets', { name: 'bi', value: SECRET, reason: 'For the figures' })).toMatchObject({ status: 201 })
})
afterAll(async () => {
  await t?.drop()
  await receiver?.stop()
  await world.stop()
})

test('an area begins with none, and a page says what it needs to know', async () => {
  expect(await planned()).toEqual({ status: 200, timeZone: 'Europe/Berlin', sendsMail: true, canChange: true, locked: false, twoPeople: false, reports: [] })
  expect(Object.keys(SETTINGS_OF_PAGES)).toContain('reports')
})

describe('one that an administrator saves', () => {
  test('goes out on its Monday with the numbers of the page: by email with a file for Excel, and to a program with a signature', async () => {
    const saved = await save('week', { ...WEEK, title: 'Our week', to: { ...mailTo('operator', 'auditor'), language: 'de' } })
    expect(saved).toMatchObject({ status: 200, state: 'changed' })
    expect(await save('figures', { ...WEEK, to: { by: 'webhook', address: receiver.address('use'), secret: { named: 'bi' } } })).toMatchObject({ status: 200 })
    expect(await one('week')).toEqual({
      report: 'week', rule: { title: 'Our week', ...WEEK, to: { by: 'email', roles: ['operator', 'auditor'], as: 'xlsx', language: 'de' } }, people: 2, leftOut: 0, from: 'page', change: 2, locked: false, twoPeople: false,
      nextAt: '2027-01-04T06:00:00.000Z', last: null, isFailing: false,
    })
    expect(await one('figures')).toMatchObject({ people: null, leftOut: 0, rule: { to: { by: 'webhook', address: receiver.address('use'), secret: { named: 'bi' } } } })
    // the program looks each half minute, and never sends one that is new at once
    await until('both are planned', async () => ((await t.owner`select 1 from use_report_times where area_id = 'finance'`) as unknown[]).length === 2)
    expect([await mails(), receiver.got]).toEqual([[], []])

    on('2027-01-04T06:00:30Z')
    await until('all are told', async () => (await mails()).length === 2 && receiver.got.length === 1 && (await one('week')).last?.sent === 2 && (await one('figures')).last?.sent === 1)
    const all = await mails()
    expect(all.map(({ to }) => to).toSorted()).toEqual(['audra@acme.test', 'otto@acme.test'])
    const link = 'https://tools.example.com/agents/areas/finance/cost?time=days&from=2026-12-28&to=2027-01-03&beside=none&by=agent'
    for (const { text } of all) {
      expect(text).toContain('Subject: Our week: 28. Dezember 2026 bis 3. Januar 2027')
      expect(text).toContain('Läufe: 2\nGespräche: 2\nPersonen: 1\n')
      expect(text).toContain(link)
      expect(text).not.toContain('@acme.test\n\n')
    }
    // what stands behind the link is the same report
    const { total } = await ask('GET', '/usage/report?from=2026-12-28&to=2027-01-03&by=agent')
    expect([total.runs, Number(total.costUsd)]).toEqual([2, 2 * COST])
    const rows: string[][] = []
    eachRowOfWorkbook(new Uint8Array(await readFile(all[0]!.file!)), 1, ({ cells }) => void rows.push([...cells].toSorted(([a], [b]) => a - b).map(([, cell]) => (cell.kind === 'number' ? cell.exact : cell.kind === 'text' ? cell.text : ''))))
    expect(all[0]!.file).toEndWith('.xlsx')
    expect(rows.some((row) => row.includes('2') && row.some((cell) => cell.startsWith('0.0075')))).toBe(true)

    const [got] = receiver.got
    expect(isSigned(got!, SECRET, clock.now())).toBe('right')
    expect(got!.body).toMatchObject({ type: 'usage.report', timestamp: '2027-01-04T06:00:00.000Z', data: { area: 'finance', report: 'figures', from: '2026-12-28', to: '2027-01-03', by: 'agent', then: null, currency: 'USD', isTest: false } })
    // the same file as a program gets that asks itself, at the address that stands in the call
    const { link: route, csv } = got!.body.data as { link: string; csv: string }
    expect(route).toStartWith('https://tools.example.com/agents/api/v1/areas/finance/usage/report?')
    const file = await fetch(`${program.url}${route.slice('https://tools.example.com/agents'.length)}`, { headers: robot.headers })
    expect([file.status, await file.text()]).toEqual([200, csv])
    expect(await one('week')).toMatchObject({ nextAt: '2027-01-11T06:00:00.000Z', isFailing: false, last: { dueAt: '2027-01-04T06:00:00.000Z', days: { from: '2026-12-28', to: '2027-01-03' }, sent: 2, waits: 0, failed: 0, leftOut: 0, others: [] } })
  })

  test('stands in the record: who made it, and to whom it went. No address and no secret stands there, in the log or in an answer to those who may not see it', async () => {
    const events = (await t.owner`select type, details from area_events where area_id = 'finance' and type like 'report.%' order by number`) as Array<{ type: string; details: Record<string, unknown> }>
    expect(events.map(({ type }) => type).toSorted()).toEqual(['report.sent', 'report.sent', 'report.sent'])
    expect((await ask('GET', '/settings/changes')).changes.map(({ name }: { name: string }) => name).toSorted()).toEqual(['reports.figures', 'reports.week', 'secrets.bi'])
    expect((await ask('GET', '/secrets/bi')).uses).toMatchObject([{ id: 'reports.figures', of: 'report' }])
    for (const text of [JSON.stringify(events), JSON.stringify(t.lines)]) {
      expect(text).not.toContain('@acme.test')
      expect(text).not.toContain(SECRET.slice(6))
      expect(text).not.toContain('/use"')
    }
  })

  test('is only counted for whoever may not see people, and nobody but an administrator changes or sends it', async () => {
    await save('named', { ...WEEK, title: 'By name', to: { by: 'email', people: ['otto@acme.test', 'bob@acme.test'] } })
    for (const [who, seesNames, canChange] of [[ada, true, true], [audra, true, false], [bob, false, false], [otto, false, false], [robot, false, false]] as const) {
      const { status, canChange: can, reports } = await planned(who)
      expect([status, can, reports.length]).toEqual([200, canChange, 3])
      const text = JSON.stringify(reports)
      expect([text.includes('@acme.test'), text.includes(receiver.address('use')), text.includes('"bi"')]).toEqual([seesNames, seesNames, seesNames])
      expect(reports.find(({ report }: { report: string }) => report === 'named').people).toBe(2)
    }
    expect((await planned(mia)).status).toBe(403)
    const rule = { ...WEEK, to: mailTo('operator') }
    for (const who of [audra, bob, otto, mia, robot]) {
      expect((await ask('POST', '/usage/planned/week/send', { rule }, who)).status).toBe(403)
      expect((await save('week', rule, who, { replaces: 1 })).status).toBe(403)
    }
    // the area without the part, one that is not there, and a program of nobody
    expect([(await ask('GET', '/usage/planned', undefined, ada, 'sales')).status, (await ask('GET', '/usage/planned', undefined, ada, 'nowhere')).status]).toEqual([404, 404])
    expect((await ask('POST', '/usage/planned/week/send', { rule }, ada, 'sales')).status).toBe(404)
  })

  test('may name only people who may see it, and says which one may not', async () => {
    const refused = async (value: object) => (await save('wrong', value)).error?.fields?.map(({ field, message }: { field: string; message: string }) => [field, message])
    expect(await refused({ ...WEEK, to: { by: 'email', people: ['otto@acme.test', 'mia@acme.test', 'nobody@acme.test'] } })).toEqual([
      ['value.to.people.1', 'may not see this report'], ['value.to.people.2', 'has no role in this area, so they may not see its use'],
    ])
    const people = { ...WEEK, what: { time: 'last_month', by: 'agent', then: 'person' } }
    expect(await refused({ ...people, to: mailTo('operator') })).toEqual([['value.to.roles.0', expect.stringContaining('may not see what each person has used')]])
    expect(await refused({ ...people, to: { by: 'email', people: ['audra@acme.test', 'otto@acme.test'] } })).toEqual([['value.to.people.1', 'may not see what each person has used: only administrators and auditors may']])
    expect(await refused({ ...WEEK, to: { by: 'webhook', address: 'http://bi.example.com/use', secret: { named: 'bi' } } })).toEqual([['value.to.address', expect.any(String)]])
    expect(await save('wrong', { ...WEEK, to: { by: 'webhook', address: receiver.address('use'), secret: { named: 'nobody' } } })).toMatchObject({ status: 409, error: { message: expect.stringContaining('nobody') } })
    expect(await one('wrong')).toBeUndefined()
    // with an address inside that the installation does not allow
    expect(await refused({ ...WEEK, to: { by: 'webhook', address: 'https://10.0.0.7/use', secret: { named: 'bi' } } })).toEqual([['value.to.address', expect.any(String)]])
  })
})

describe('"Send it to me now"', () => {
  test('sends one that nobody has saved, to whoever presses alone, and a program hears that it is a test', async () => {
    const [before, calls] = [(await mails()).length, receiver.got.length]
    const rule = { ...WEEK, what: { time: '7_days', beside: 'before', by: 'person' }, to: { by: 'email', roles: ['auditor'], as: 'csv' } }
    expect(await send('new', rule)).toEqual({ ok: true, status: null, code: null, problem: null })
    const all = await mails()
    expect([all.length, all.at(-1)!.to]).toEqual([before + 1, 'ada@acme.test'])
    expect(all.at(-1)!.text).toContain('You have asked for this one yourself')
    expect(await readFile(all.at(-1)!.file!, 'utf8')).toContain('Mia')
    const figures = { ...WEEK, to: { by: 'webhook', address: receiver.address('use'), secret: { named: 'bi' } } }
    expect(await send('figures', figures)).toEqual({ ok: true, status: 200, code: null, problem: null })
    expect(receiver.got.length).toBe(calls + 1)
    expect(receiver.got.at(-1)!.body.data).toMatchObject({ isTest: true, report: 'figures' })
    receiver.says = 410
    expect(await send('figures', figures)).toEqual({ ok: false, status: 410, code: 'answer', problem: 'the other side answered 410' })
    receiver.says = 200
    expect(await one('new')).toBeUndefined()
  })

  test('says what is wrong with one before it is sent anywhere', async () => {
    const calls = receiver.got.length
    for (const [rule, field] of [
      [{ ...WEEK, to: { by: 'email' } }, 'rule.to'], [{ ...WEEK, each: 'day', to: mailTo('operator') }, 'rule.each'], [{}, 'rule.what'],
      [{ ...WEEK, to: { by: 'webhook', address: 'http://example.com', secret: { named: 'bi' } } }, 'rule.to.address'], [{ ...WEEK, to: { by: 'webhook', address: 'https://169.254.169.254/latest', secret: { named: 'bi' } } }, 'rule.to.address'],
    ] as const) {
      const { status, error } = await ask('POST', '/usage/planned/new/send', { rule })
      expect([field, status, error.fields[0].field]).toEqual([field, 400, field])
    }
    expect((await ask('POST', '/usage/planned/Not%20a%20name/send', { rule: { ...WEEK, to: mailTo('operator') } })).status).toBe(400)
    expect(receiver.got.length).toBe(calls)
  })
})

test('whoever lost their role, and an address that is no longer there: the page says it, the page Problems too, and repairing it takes both away', async () => {
  await t.owner`delete from area_roles where person_id = ${bob.id}`
  expect(await one('named')).toMatchObject({ people: 1, leftOut: 1 })
  receiver.says = 404
  on('2027-01-11T06:00:30Z')
  await until('it is over', async () => (await one('named')).last?.sent === 1 && (await one('figures')).last?.failed === 1)
  expect((await mails()).filter(({ to }) => to === 'bob@acme.test')).toEqual([])
  expect(await one('figures')).toMatchObject({ isFailing: true, last: { sent: 0, failed: 1, others: [{ person: null, state: 'failed', tries: 1, code: 'answer', problem: 'the other side answered 404' }] } })
  expect(await one('figures', otto)).toMatchObject({ isFailing: true, last: { failed: 1, others: [] } })
  // also among very many newer problems of other things
  await t.owner`insert into troubles (area_id, id, code, about, message, first_at, last_at) select 'finance', encode(sha256(n::text::bytea), 'hex'), 'test.other', '{}', 'Another problem', now() + interval '1 year', now() + interval '1 year' from generate_series(1, 300) n`
  expect(await one('figures')).toMatchObject({ isFailing: true })
  await t.owner`delete from troubles where code = 'test.other'`
  const problems = async () => (await ask('GET', '/troubles')).troubles.filter(({ code }: { code: string }) => code === 'report.not_sent').map(({ about }: { about: { report: string } }) => about.report).toSorted()
  expect(await problems()).toEqual(['figures', 'named'])
  receiver.says = 200
  await save('named', { ...WEEK, to: { by: 'email', people: ['otto@acme.test'] } })
  expect(await problems()).toEqual(['figures'])
  expect(await ask('POST', '/settings/reports.figures/back', { to: 0, replaces: (await one('figures')).change, reason: 'Nobody reads it' })).toMatchObject({ status: 200 })
  expect([await problems(), (await planned()).reports.map(({ report }: { report: string }) => report)]).toEqual([[], ['named', 'week']])
})

describe('in the middle of it', () => {
  /** What the report of all days says, and what stands in the record of the runs. */
  const both = async (): Promise<Array<{ calls: number; tokens: number; cost: number; lines: number }>> => {
    const { total, lines } = await ask('GET', '/usage/report?time=12_months&by=person&then=agent')
    const [raw] = (await t.owner`
      select count(*)::int as calls, sum((details #>> '{usage,input}')::bigint)::int as tokens, sum((details ->> 'costUsd')::numeric)::float8 as cost
      from run_events where area_id = 'finance' and type = 'model.called'`) as [{ calls: number; tokens: number; cost: number }]
    const sum = (of: any[]): number => of.reduce((all, line) => all + line.calls, 0)
    expect(sum(lines.flatMap((line: any) => line.lines))).toBe(sum(lines))
    return [{ calls: total.calls, tokens: total.tokensIn, cost: Number(total.costUsd), lines: sum(lines) }, { ...raw, cost: expect.closeTo(raw.cost, 9), lines: raw.calls }]
  }
  /** A talk whose model waits until somebody lets it answer. */
  async function slowTalk(): Promise<{ talker: Talker; conversation: any; answer(): void }> {
    const { script } = world
    const [asked, gate] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    world.script = async (...of) => {
      asked.resolve()
      await gate.promise
      return await script(...of)
    }
    const talker = new Talker(() => program, mia)
    const conversation = await talker.begin('One more')
    await asked.promise
    world.script = script
    return { talker, conversation, answer: gate.resolve }
  }

  test('somebody presses Stop for the area: what was used until then is in the report once, and a report for people goes out all the same', async () => {
    const { answer } = await slowTalk()
    const stop = await ask('POST', '/stops', { covers: 'area', id: null, form: 'end', reason: 'It says strange things' }, otto)
    expect(stop.status).toBeLessThan(300)
    answer()
    await until('its run is over', async () => ((await t.owner`select 1 from runs where area_id = 'finance' and state not in ('done', 'failed', 'canceled', 'overdue')`) as unknown[]).length === 0)
    const [said, counted] = await both()
    expect(said).toEqual(counted!)
    on('2027-01-18T06:00:30Z')
    // "week" to two people and "named" to one of them: what agents may do is another question than what people read about them
    await until('all are told', async () => (await mails()).filter(({ text }) => text.includes('from=2027-01-11')).length === 3)
    expect((await ask('DELETE', `/stops/${stop.stop.stopId}`, { reason: 'It is repaired' }, otto)).status).toBeLessThan(300)
  })

  test('the database is away: the talk is counted once, and a program that is called twice hears the same number', async () => {
    await program.stop()
    const target = new URL(t.env.DB_URL!)
    const to = { host: target.hostname, port: Number(target.port) }
    let proxy = startTcpProxy(to)
    const { port } = proxy
    const url = Object.assign(new URL(t.env.DB_URL!), { host: `127.0.0.1:${port}` }).toString()
    program = await t.start({ fetch: world.fetch, ...QUICK }, { ...t.settings(), database: { url, ownerUrl: null, connections: 10 } })
    try {
      const { talker, conversation, answer } = await slowTalk()
      proxy.stop()
      answer()
      await Bun.sleep(AWAY_MS)
      expect((await call(program, ada, 'GET', at('/usage/report'))).status).toBeGreaterThanOrEqual(500)
      proxy = startTcpProxy(to, port)
      expect(wordsOf(await talker.answer(conversation))).toBe('Good morning.')
      const [said, counted] = await both()
      expect(said).toEqual(counted!)

      expect(await save('warehouse', { ...WEEK, to: { by: 'webhook', address: receiver.address('use'), secret: { named: 'bi' } } })).toMatchObject({ status: 200 })
      await until('it is planned', async () => ((await t.owner`select 1 from use_report_times where report = 'warehouse'`) as unknown[]).length === 1)
      const calls = receiver.got.length
      // it has arrived, and nobody can write that down
      receiver.says = async () => (proxy.stop(), 200)
      on('2027-01-25T06:00:30Z')
      await until('the program was called', () => receiver.got.length === calls + 1)
      await Bun.sleep(AWAY_MS)
      receiver.says = 200
      proxy = startTcpProxy(to, port)
      on('2027-01-25T07:00:30Z')
      await until('it is written down', async () => (await one('warehouse')).last?.sent === 1)
      const ids = receiver.got.slice(calls).map(({ id }) => id)
      expect(ids.length).toBeGreaterThan(1)
      expect(new Set(ids).size).toBe(1)
    } finally {
      await program.stop()
      proxy.stop()
    }
  }, 60_000 + 3 * AWAY_MS)
})
