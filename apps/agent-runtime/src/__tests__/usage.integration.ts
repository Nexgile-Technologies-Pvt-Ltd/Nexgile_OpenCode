/**
 * The reports of what agents cost in the running program (OBS-3, #2049), over HTTP: who sees what, the file for finance, the key that can do nothing
 * else, the settings, and who has left. The sums themselves are tested in packages/agent-runtime/src/usage.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let ada: TestCaller
let adam: TestCaller
let audra: TestCaller
let bob: TestCaller
let mia: TestCaller
let tom: TestCaller
let finance: TestCaller

const CENTRES = `    usage:\n      costCentres:\n        - { id: "4711", title: Service }\n        - { id: "4712", title: "=Finance; and more" }\n      costCentre: "4711"\n`
/** `sales` has the settings of the part and not the part, so nothing is there. */
const settings = (text: string): string => world.settings(text).replace('    features: [chat]\n', `    features: [chat, settings, usage, runs]\n${CENTRES}`).replace('  sales:\n', `  sales:\n${CENTRES}`)
beforeAll(async () => {
  t = await createInstallation(settings)
  program = await t.start({ fetch: world.fetch })
  await helpdeskIn(program)
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  adam = await addPerson(program, 'Adam', { finance: ['administrator'], sales: ['administrator'] })
  audra = await addPerson(program, 'Audra', { finance: ['auditor'] })
  bob = await addPerson(program, 'Bob', { finance: ['builder'] })
  mia = await addPerson(program, 'Mia', { finance: ['employee'] })
  tom = await addPerson(program, 'Tom "the=1" Müller', { finance: ['employee'] })
  finance = await addKey(program, 'finance', 'costs')
  await until('the area is counted', async () => (await usage(ada)).status === 200)
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

const at = (path: string, area = 'finance') => `/api/v1/areas/${area}${path}`
const usage = (caller: TestCaller, query = '', area?: string) => call(program, caller, 'GET', at(`/usage${query}`, area))
async function file(caller: TestCaller, query: string): Promise<{ status: number; type: string | null; name: string | null; lines: string[]; text: string }> {
  const answer = await fetch(`${program.url}${at(`/usage?format=csv&${query}`)}`, { headers: caller.headers })
  // `text()` takes the mark away that Excel needs
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await answer.arrayBuffer())
  return { status: answer.status, type: answer.headers.get('content-type'), name: answer.headers.get('content-disposition'), text, lines: text.split('\r\n') }
}
const month = (): string => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }).slice(0, 7)
async function talk(who: TestCaller, text: string): Promise<void> {
  const talker = new Talker(() => program, who)
  expect(wordsOf(await talker.answer(await talker.begin(text)))).toBe('Good morning.')
}
const COST = 0.003_75

describe('the report', () => {
  test('has the sums of the cost page in every grouping, and names whoever asked only to those who may see it', async () => {
    await talk(mia, 'One')
    await talk(mia, 'Two')
    await talk(tom, 'Three')
    const page = (await call(program, ada, 'GET', at(`/costs?from=${month()}-01`))).body
    expect(Number(page.total.costUsd)).toBeCloseTo(3 * COST, 9)
    for (const by of ['agent', 'workflow', 'release', 'model', 'person', 'cost_centre', 'day', 'all']) {
      for (const caller of [ada, audra, finance]) {
        const { status, body } = await usage(caller, `?by=${by}`)
        expect({ by, status }).toEqual({ by, status: 200 })
        expect({ by, ...body.total, tokensCached: 0, tools: 0 }).toEqual({ by, ...page.total, tokensCached: 0, tools: 0 })
        expect(body.lines.reduce((sum: number, { costUsd }: { costUsd: string }) => sum + Number(costUsd), 0)).toBeCloseTo(3 * COST, 9)
      }
      const other = await usage(bob, `?by=${by}`)
      if (by === 'person' || by === 'all') expect(other).toMatchObject({ status: 403, body: { error: { code: 'forbidden', reason: 'people' } } })
      else expect(other).toMatchObject({ status: 200, body: { people: 'not_you', total: page.total } })
    }
    const { body } = await usage(ada, '?by=person')
    expect(body).toMatchObject({ month: month(), by: 'person', timeZone: 'Europe/Berlin', currency: 'USD', isOver: false, keptMonths: 24, months: [month()], isComplete: true, people: 'named', before: null })
    expect(body.lines).toMatchObject([
      { payer: { kind: 'person', id: mia.id, name: 'Mia' }, runs: 2, tokensIn: 2000, tokensOut: 100, costCentres: [{ id: '4711', title: 'Service' }], before: null, agent: null, day: null },
      { payer: { kind: 'person', id: tom.id, name: 'Tom "the=1" Müller' }, runs: 1 },
    ])
    expect((await usage(bob, '?by=agent')).body.lines).toMatchObject([{ package: 'helpdesk', agent: { id: 'refunds', title: expect.any(String) }, runs: 3 }])
    expect((await usage(bob, '?by=workflow')).body.lines[0].workflow.title).toBeString()
    expect((await usage(bob, '?by=release')).body.lines[0].release.version).toBeString()
    expect((await usage(bob)).body.by).toBe('agent')
  })

  test('counts runs that the list of the runs finds again, for each of its lines', async () => {
    const days = `from=${month()}-01&to=${month()}-${new Date(Date.UTC(Number(month().slice(0, 4)), Number(month().slice(5)), 0)).getUTCDate()}`
    const found = async (query: string, caller = ada) => (await call(program, caller, 'GET', at(`/runs/numbers?${days}&${query}`))).body.runs
    const lines = async (by: string) => (await usage(ada, `?by=${by}`)).body.lines as any[]
    expect(await found('model=*')).toBe(3)
    for (const { payer, runs } of await lines('person')) expect(await found(`model=*&who=person:${payer.id}`)).toBe(runs)
    for (const { costCentres: [{ id }], runs } of await lines('cost_centre')) expect([id, await found(`model=*&costCentre=${id}`)]).toEqual(['4711', runs])
    for (const { package: pkg, agent, runs } of await lines('agent')) expect(await found(`package=${pkg}&agent=${agent.id}`)).toBe(runs)
    for (const { package: pkg, workflow, runs } of await lines('workflow')) expect(await found(`model=*&package=${pkg}&workflow=${encodeURIComponent(workflow.id)}`)).toBe(runs)
    for (const { model, runs } of await lines('model')) expect(await found(`model=${encodeURIComponent(`${model.connection}/${model.model}`)}`)).toBe(runs)
    expect([await found('costCentre=4712'), await found('costCentre=-')]).toEqual([0, 0])
    expect((await call(program, ada, 'GET', at('/runs/choices?last=7d'))).body.costCentres).toEqual([{ id: '4711', title: 'Service' }])
    // whoever sees only their own runs finds no others by a cost centre
    expect(await found('costCentre=4711', tom)).toBe(1)
  })

  test('is not there for whoever has a role that only a package knows, for another area, or where the part is off', async () => {
    expect((await usage(mia)).status).toBe(403)
    expect((await usage(await addPerson(program, 'Grace', { sales: ['administrator'] }))).status).toBe(404)
    expect((await usage(adam, '', 'sales')).status).toBe(404)
    expect((await usage({ id: '', headers: {} })).status).toBe(401)
    expect(((await t.owner`select 1 from usage_areas where area_id = 'sales'`) as unknown[]).length).toBe(0)
  })

  test('says which part of the question is wrong', async () => {
    const wrong = async (query: string) => {
      const { status, body } = await usage(ada, query)
      return [status, body.error.fields?.[0]?.field ?? body.error.reason]
    }
    for (const query of ['?month=2026-13', '?month=12-2026', '?month=', `?month=2199-01`]) expect([query, ...(await wrong(query))]).toEqual([query, 400, 'month'])
    expect(await wrong('?by=nobody')).toEqual([400, 'by'])
    expect(await wrong('?format=xls')).toEqual([400, 'format'])
    expect(await wrong('?format=csv&language=fr')).toEqual([400, 'language'])
    expect(await wrong('?month=2019-01')).toEqual([404, 'too_old'])
    // a month without any use is there, and empty
    const before = new Date(Date.parse(`${month()}-01`) - 86_400_000).toISOString().slice(0, 7)
    expect(await usage(ada, `?month=${before}`)).toMatchObject({ status: 200, body: { month: before, isOver: true, lines: [], total: { costUsd: '0', runs: 0 } } })
  })
})

describe('the file', () => {
  test('is for a program: names of columns that never change, a comma, a point, and no line for the total', async () => {
    const { status, type, name, lines } = await file(finance, 'by=person')
    expect([status, type, name]).toEqual([200, 'text/csv; charset=utf-8; header=present', `attachment; filename="usage-finance-${month()}-by-person.csv"`])
    expect(lines[0]).toBe('month,payer_kind,payer_id,payer,email,cost_centre,cost_centre_title,runs,model_calls,model_calls_without_price,tokens_in,tokens_cached,tokens_out,tool_calls,cost_usd')
    expect(lines).toHaveLength(4)
    expect(lines[1]).toStartWith(`${month()},person,${mia.id},Mia,`)
    expect(lines[1]).toEndWith(',4711,Service,2,2,0,2000,0,100,0,0.0075')
    expect(lines[2]).toContain(',"Tom ""the=1"" Müller",')
    expect(lines[3]).toBe('')
  })

  test('is for a person: headings in their language, and in German a semicolon and a decimal comma', async () => {
    const german = await file(ada, 'by=person&language=de')
    expect(german.text.startsWith('\ufeffMonat;Für;ID;Person oder Programm;E-Mail;Kostenstelle;')).toBe(true)
    expect(german.lines[1]).toStartWith(`${month()};Person;${mia.id};Mia;`)
    expect(german.lines[1]).toEndWith(';0,0075')
    const english = await file(ada, 'by=person&language=en')
    expect(english.text.startsWith('\ufeffMonth,For,ID,Person or program,Email,Cost centre,')).toBe(true)
    expect(english.lines[1]).toEndWith(',0.0075')
    // somebody in Paris reads English, and has a French Excel; a program gets commas unless it asks for something else
    const paris = await file(ada, 'by=person&language=en&separator=semicolon')
    expect(paris.text.startsWith('\ufeffMonth;For;ID;Person or program;Email;Cost centre;')).toBe(true)
    expect(paris.lines[1]).toEndWith(';0,0075')
    const zurich = await file(ada, 'by=person&language=de&separator=semicolon_point')
    expect([zurich.lines[0]!.startsWith('\ufeffMonat;Für;'), zurich.lines[1]!.endsWith(';0.0075')]).toEqual([true, true])
    expect((await file(ada, 'by=person&separator=semicolon')).text).toStartWith('month;payer_kind;')
    expect((await file(ada, 'by=person&language=en&separator=tab')).status).toBe(400)
  })

  test('has everything at once in `all`, and is no way around who may see people', async () => {
    const { lines } = await file(finance, 'by=all')
    expect(lines[0]).toBe('month,payer_kind,payer_id,payer,email,cost_centre,cost_centre_title,package,workflow,workflow_title,release,agent,agent_title,connection,model,runs,model_calls,model_calls_without_price,tokens_in,tokens_cached,tokens_out,tool_calls,cost_usd')
    expect(lines).toHaveLength(4)
    for (const by of ['person', 'all']) expect((await file(bob, `by=${by}`)).status).toBe(403)
  })

  test('is not made while the record from before is still being counted, because it would look like all of it', async () => {
    await t.owner`update usage_areas set left_before = now() where area_id = 'finance'`
    expect(await usage(ada)).toMatchObject({ status: 200, body: { isComplete: false } })
    expect(await call(program, finance, 'GET', at('/usage?format=csv'))).toMatchObject({ status: 409, body: { error: { reason: 'still_counting' } } })
    await t.owner`update usage_areas set left_before = null where area_id = 'finance'`
    expect((await file(finance, 'by=agent')).status).toBe(200)
  })
})

describe('the key that can only read costs', () => {
  test('is made by an administrator, reads the report, and nothing else', async () => {
    const made = await call(program, ada, 'POST', at('/access-keys'), { name: 'SAP', role: 'costs', endsAt: new Date(Date.now() + 86_400_000).toISOString() })
    expect(made.status).toBe(201)
    expect(made.body.key).toStartWith('nxc_')
    const key = { id: made.body.id, headers: { authorization: `Bearer ${made.body.key}` } }
    expect((await file(key, 'by=person')).lines[1]).toContain('Mia')
    const run = ((await call(program, ada, 'GET', at('/runs'))).body.runs as Array<{ id: string }>)[0]!.id
    for (const path of [at(''), at('/runs'), at(`/runs/${run}`), at('/costs'), at('/people'), at('/access-keys'), at('/budgets'), at('/settings'), at('/agents'), '/api/v1/me', '/api/v1/areas', at('/conversations')]) {
      const { status, body } = await call(program, key, 'GET', path)
      expect({ path, status }).toEqual({ path, status: path === at('/budgets') || path === '/api/v1/areas' ? status : 403 })
      expect(JSON.stringify(body)).not.toMatch(/Mia|One|helpdesk/)
      expect(status).toBeGreaterThanOrEqual(400)
    }
    expect((await usage(key, '', 'sales')).status).toBe(404)
    expect((await call(program, key, 'POST', at('/access-keys'), { name: 'x', role: 'administrator', endsAt: new Date(Date.now() + 86_400_000).toISOString() })).status).toBe(403)
    // a key that begins as others do was not made by this program
    expect((await usage({ id: '', headers: { authorization: `Bearer ${made.body.key.replace('nxc_', 'nxr_')}` } })).status).toBe(401)
    expect((await call(program, ada, 'DELETE', at(`/access-keys/${made.body.id}`))).status).toBeLessThan(300)
    expect((await usage(key)).status).toBe(401)
  })
})

describe('the settings of the area', () => {
  let number: number | null = null
  const set = async (value: object, caller = ada) => {
    const made = await call(program, caller, 'PUT', at('/settings/usage'), { value, replaces: number, reason: 'For a test' })
    if (made.status === 200 && made.body.state === 'changed') number = made.body.number
    return made
  }
  const base = { costCentres: [{ id: '4711', title: 'Service' }, { id: '4712', title: '=Finance; and more' }], costCentre: '4712' }

  test('change the cost centre of what begins from then on, and a name that is a formula stays a text', async () => {
    expect(await set(base)).toMatchObject({ status: 200, body: { state: 'changed' } })
    await until('the rule holds', async () => ((await t.owner`select centres ->> 'otherwise' as id from usage_areas where area_id = 'finance'`) as [{ id: string }])[0].id === '4712')
    await talk(mia, 'Four')
    const { body } = await usage(ada, '?by=cost_centre')
    expect(body.lines.map((line: any) => [line.costCentres[0].id, line.runs])).toEqual([['4711', 3], ['4712', 1]])
    expect((await usage(ada, '?by=person')).body.lines[0].costCentres.map(({ id }: { id: string }) => id)).toEqual(['4711', '4712'])
    // each number opens its own runs, and the filter names both
    for (const [centre, runs] of [['4711', 3], ['4712', 1]]) expect([centre, (await call(program, ada, 'GET', at(`/runs/numbers?last=7d&costCentre=${centre}`))).body.runs]).toEqual([centre, runs])
    expect((await call(program, ada, 'GET', at('/runs/choices?last=7d'))).body.costCentres).toEqual([{ id: '4712', title: '=Finance; and more' }, { id: '4711', title: 'Service' }])
    const { lines } = await file(finance, 'by=cost_centre')
    expect(lines[2]).toStartWith(`${month()},4712,'=Finance; and more,1,`)
    expect((await file(ada, 'by=cost_centre&language=de')).lines[2]).toStartWith(`${month()};4712;"'=Finance; and more";1;`)
  })

  test('name what is wrong with them', async () => {
    for (const [value, field] of [[{ months: 0 }, 'months'], [{ costCentre: 'x' }, 'costCentre'], [{ costCentres: [{ id: 'a' }, { id: 'a' }] }, 'costCentres.1.id'], [{ costCentres: [{ id: 4711 }] }, 'costCentres.0.id'], [{ costCentres: [{ id: '=1' }] }, 'costCentres.0.id'], [{ year: 1 }, 'year']] as const) {
      const { status, body } = await set(value)
      expect([status, JSON.stringify(body.error.fields).includes(field)]).toEqual([400, true])
    }
  })

  test('name nobody when the area says so, and a second administrator has to agree when it is to name people again', async () => {
    expect(await set({ ...base, byPerson: false })).toMatchObject({ status: 200, body: { state: 'changed' } })
    await until('nobody is named', async () => (await usage(ada, '?by=person')).body.lines.length === 1)
    const { body } = await usage(ada, '?by=person')
    expect(body).toMatchObject({ people: 'off', total: { runs: 4 }, lines: [{ payer: { kind: 'people', id: '', name: null }, runs: 4 }] })
    expect((await file(finance, 'by=all')).text).not.toMatch(/Mia|Tom/)
    expect(((await t.owner`select 1 from usage_lines where payer in (${mia.id}, ${tom.id})`) as unknown[]).length).toBe(0)
    const asked = await set(base)
    expect(asked).toMatchObject({ status: 200, body: { state: 'waits' } })
    expect((await usage(ada, '?by=person')).body.people).toBe('off')
  })
})

test('somebody who has left is a number at once, and their access key of before stays a program', async () => {
  await t.owner`update usage_areas set by_person = true where area_id = 'finance'`
  await talk(tom, 'Five')
  const named = async () => (await file(finance, 'by=person')).text
  expect(await named()).toContain('Tom')
  expect((await call(program, ada, 'DELETE', at(`/people/${tom.id}`))).status).toBe(204)
  expect(await named()).not.toContain('Tom')
  expect(await named()).toMatch(/,gone,\d+,Gone: person \d+,,/)
  expect((await file(ada, 'by=person&language=de')).text).toMatch(/;Nicht mehr da: Person \d+;/)
})

test('an area that gets the part while the program works has its report a moment later, with what the record has from before', async () => {
  const report = (path: string) => call(program, adam, 'GET', at(path, 'sales'))
  expect([(await usage(adam, '', 'sales')).status, (await report('/usage/report?time=this_month&by=agent')).status]).toEqual([404, 404])
  expect((await call(program, adam, 'POST', at('/new-parts', 'sales'), { parts: [{ part: 'usage', on: true, replaces: null }], reason: 'We begin with it today' })).status).toBe(200)
  // the next round of the program would be an hour later
  await until('the area is counted', async () => (await usage(adam, '', 'sales')).status === 200 && (await report('/usage/report?time=this_month&by=agent')).status === 200, 15_000)
})
