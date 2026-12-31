/**
 * The reports of the use for any days in the running program (SEE-4, #2197), over HTTP: the times and what stands beside them, two groupings, the files,
 * who sees what, and a report that takes longer than an answer. That the sums are right is tested in packages/agent-runtime/src/usage.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { eachRowOfWorkbook } from '@nexgile/file-readers/table-rows'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, HELPER, Talker, wordsOf } from './helpdesk.ts'
import { MovedClock } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
const clock = new MovedClock()
/** What each talk costs with the made-up model. */
const COST = 0.003_75
const USAGE = `    usage:
      costCentres: [{ id: "4100", title: Service, groups: [service] }, { id: "4200", title: "=Finance; and more", groups: [finance] }]
      saves: [{ package: helpdesk, agent: refunds, minutes: 7.5 }]
`
/** `sales` has the settings of the part and not the part, so nothing is there. */
const settings = (text: string): string => world.settings(text).replace('    features: [chat]\n', `    features: [chat, settings, usage]\n${USAGE}`).replace('  sales:\n', `  sales:\n${USAGE}`)

let t: TestInstallation
let program: Program
let ada: TestCaller
let adam: TestCaller
let audra: TestCaller
let bob: TestCaller
let otto: TestCaller
let mia: TestCaller
let tom: TestCaller
let finance: TestCaller

const at = (path: string, area = 'finance') => `/api/v1/areas/${area}${path}`
const report = (caller: TestCaller, query = '', area?: string) => call(program, caller, 'GET', at(`/usage/report?${query}`, area))
async function file(caller: TestCaller, query: string, from = program): Promise<{ status: number; type: string | null; name: string | null; bytes: Uint8Array; text: string; lines: string[] }> {
  const answer = await fetch(`${from.url}${at(`/usage/report?${query}`)}`, { headers: caller.headers })
  const bytes = new Uint8Array(await answer.arrayBuffer())
  // `text()` takes the mark away that Excel needs
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
  return { status: answer.status, type: answer.headers.get('content-type'), name: answer.headers.get('content-disposition'), bytes, text, lines: text.split('\r\n') }
}
async function talk(who: TestCaller, text: string): Promise<void> {
  const talker = new Talker(() => program, who)
  expect(wordsOf(await talker.answer(await talker.begin(text)))).toBe('Good morning.')
}
/** What stands in the cells of the first sheet: a number is one, and so is a day that Excel shows as a day. */
function cellsOf(bytes: Uint8Array): Array<Array<string | number>> {
  const rows: Array<Array<string | number>> = []
  eachRowOfWorkbook(bytes, 1, ({ cells }) => void rows.push([...cells].toSorted(([a], [b]) => a - b).map(([, cell]) => (cell.kind === 'number' ? (cell.day ? `day ${cell.day}` : Number(cell.exact)) : cell.kind === 'text' ? cell.text : cell.kind))))
  return rows
}
const on = (day: string): void => clock.goTo(new Date(`${day}T09:00:00Z`))

beforeAll(async () => {
  on('2026-08-12')
  t = await createInstallation(settings)
  program = await t.start({ fetch: world.fetch, clock })
  await helpdeskIn(program)
  const { identities } = program.runtime
  const sponsor = await addPerson(program, 'Sue', { finance: ['builder'] })
  const stays = await identities.put('finance', { kind: 'agent', package: HELPER.package, id: HELPER.agent, sponsor: sponsor.id, until: '2027-07-31', connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
  if (stays.kind === 'refused') throw new Error(stays.message)
  const far = { endsAt: new Date('2027-08-01T00:00:00Z') }
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] }, far)
  adam = await addPerson(program, 'Adam', { sales: ['administrator'] }, far)
  audra = await addPerson(program, 'Audra', { finance: ['auditor'] }, far)
  bob = await addPerson(program, 'Bob', { finance: ['builder'] }, far)
  otto = await addPerson(program, 'Otto', { finance: ['operator'] }, far)
  mia = await addPerson(program, 'Mia', { finance: ['employee'] }, { ...far, groups: ['service'] })
  tom = await addPerson(program, 'Tom', { finance: ['employee'] }, { ...far, groups: ['finance'] })
  await until('the area is counted', async () => (await report(ada)).status === 200)
  await talk(mia, 'One')
  await talk(mia, 'Two')
  await talk(tom, 'Three')
  on('2026-11-10')
  await talk(mia, 'Four')
  await talk(tom, 'Five')
  await talk(tom, 'Six')
  on('2026-12-30')
  await talk(mia, 'Seven')
  finance = await addKey(program, 'finance', 'costs')
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

const costs = (lines: Array<{ costUsd: string }>): number => lines.reduce((sum, { costUsd }) => sum + Number(costUsd), 0)

describe('the days', () => {
  test('of a time with a name, of a month and of two days, beside the time before or a year ago', async () => {
    const { status, body } = await report(ada, 'time=this_quarter&beside=before&by=cost_centre&then=agent')
    expect(status).toBe(200)
    expect(body).toMatchObject({
      days: { from: '2026-10-01', to: '2026-12-30' }, beside: { kind: 'before', days: { from: '2026-07-01', to: '2026-09-30' }, isKnown: true }, by: 'cost_centre', then: 'agent', timeZone: 'Europe/Berlin', today: '2026-12-30', currency: 'USD',
      keptFrom: '2024-12-01', isCut: false, isComplete: true, thinkingSince: null, hasSaves: true, people: 'named', more: 0, columns: ['runs', 'talks', 'people', 'tokens', 'cost', 'middle_time', 'failed', 'waited', 'time_saved'],
      total: { runs: 4, people: 2, tokensIn: 4000, tokensOut: 200, before: { runs: 3 }, ofRuns: { all: 4, talks: 4, failed: 0, waited: 0, worked: { runs: 4 }, savedMinutes: 30 }, firstWord: null, score: null },
    })
    expect(Number(body.total.costUsd)).toBeCloseTo(4 * COST, 9)
    expect(Number(body.total.before.costUsd)).toBeCloseTo(3 * COST, 9)
    const agent = { by: 'agent', package: 'helpdesk', agent: 'refunds', title: expect.any(String) }
    expect(body.lines.map((line: any) => [line.about, line.runs, line.before.runs, line.more, line.lines.map((one: any) => [one.about, one.runs, one.before.runs])])).toEqual([
      [{ by: 'cost_centre', costCentre: '4100', title: 'Service' }, 2, 2, 0, [[agent, 2, 2]]],
      [{ by: 'cost_centre', costCentre: '4200', title: '=Finance; and more' }, 2, 1, 0, [[agent, 2, 1]]],
    ].sort((a: any, b: any) => body.lines.findIndex((line: any) => line.about.costCentre === a[0].costCentre) - body.lines.findIndex((line: any) => line.about.costCentre === b[0].costCentre)))
    for (const [query, runs] of [['time=today', 1], ['time=yesterday', 0], ['time=last_quarter', 3], ['time=12_months', 7], ['month=2026-11', 3], ['from=2026-08-12&to=2026-11-09', 3], ['from=2026-11-10&to=2027-12-31', 4], ['', 1]] as const) {
      const { body } = await report(ada, query)
      expect([query, body.total.runs, body.lines[0]?.runs ?? 0]).toEqual([query, runs, runs])
    }
    expect((await report(ada, 'from=2026-11-10&to=2027-12-31')).body.days).toEqual({ from: '2026-11-10', to: '2026-12-30' })
    expect((await report(ada, '')).body).toMatchObject({ days: { from: '2026-12-01', to: '2026-12-30' }, beside: null, by: 'agent', then: null })
    // nothing was counted a year ago, which is not the same as nothing was used
    expect((await report(ada, 'time=this_month&beside=year_ago')).body).toMatchObject({ beside: { kind: 'year_ago', days: { from: '2025-12-01', to: '2025-12-30' }, isKnown: false }, total: { before: null } })
  })

  test('a month has the numbers of the report of a month, by everything', async () => {
    for (const month of ['2026-08', '2026-11', '2026-12']) {
      for (const by of ['package', 'agent', 'workflow', 'release', 'model', 'person', 'cost_centre', 'day']) {
        const old = (await call(program, ada, 'GET', at(`/usage?month=${month}&by=${by}`))).body
        const now = (await report(ada, `month=${month}&by=${by}&beside=before`)).body
        const numbers = ({ costUsd, runs, calls, callsWithoutPrice, tokensIn, tokensCached, tokensOut, tools }: any) => ({ costUsd, runs, calls, callsWithoutPrice, tokensIn, tokensCached, tokensOut, tools })
        expect([month, by, numbers(now.total), now.total.before]).toEqual([month, by, numbers(old.total), old.before && { costUsd: old.before.costUsd, runs: old.before.runs }])
        expect(now.lines.map(numbers)).toEqual(old.lines.map(numbers))
      }
    }
  })

  test('that are gone are left out of a page and refused for a file, and a report says when it lacks them', async () => {
    expect((await report(ada, 'from=2024-01-01&to=2024-11-30')).body.error).toMatchObject({ reason: 'too_old' })
    expect((await report(ada, 'from=2024-01-01&to=2024-12-01')).body).toMatchObject({ isCut: true, days: { from: '2024-12-01', to: '2024-12-01' } })
    expect((await report(ada, 'from=2024-01-01&to=2026-12-31&beside=before')).body).toMatchObject({ isCut: true, days: { from: '2024-12-01', to: '2026-12-30' }, beside: { isKnown: false }, total: { runs: 7, before: null } })
    expect(await report(finance, 'from=2024-01-01&to=2026-12-31&format=csv')).toMatchObject({ status: 404, body: { error: { reason: 'too_old', message: expect.stringContaining('2024-12-01') } } })
  })
})

describe('the question', () => {
  test('says which part of it is wrong', async () => {
    const wrong = async (query: string, caller = ada) => {
      const { status, body } = await report(caller, query)
      return [query, status, ...(body.error?.fields?.map(({ field }: { field: string }) => field) ?? [body.error?.reason])]
    }
    const asked: Array<[query: string, status: number, ...fields: string[]]> = [
      ['time=last_year', 400, 'time'], ['month=2026-13', 400, 'month'], ['month=2027-01', 400, 'month'], ['from=2026-12-32&to=2026-12-31', 400, 'from'], ['from=2026-12-01', 400, 'to'], ['to=2026-12-01', 400, 'from'],
      ['from=2026-12-02&to=2026-12-01', 400, 'to'], ['from=2026-12-31&to=2027-01-02', 400, 'from'], ['time=today&month=2026-12', 400, 'time', 'month'], ['time=today&from=2026-12-01&to=2026-12-02', 400, 'time', 'from'],
      ['by=nobody', 400, 'by'], ['by=agent&then=agent', 400, 'then'], ['then=', 400, 'then'], ['beside=other', 400, 'beside'], ['columns=runs,speed', 400, 'columns'], ['columns=', 400, 'columns'], ['format=pdf', 400, 'format'],
      ['format=csv&language=fr', 400, 'language'], ['format=csv&separator=tab', 400, 'separator'],
    ]
    for (const one of asked) expect(await wrong(one[0])).toEqual(one)
    expect((await report(ada, 'columns=runs,speed')).body.error.fields[0].message).toContain('"speed" is no column')
  })

  test('is answered to those who see the cost page, and what a person has used to fewer of them', async () => {
    for (const caller of [ada, audra, otto, bob, finance]) {
      const { status, body } = await report(caller, 'time=12_months&by=agent&then=month')
      expect([status, body.total.runs, body.people]).toEqual([200, 7, caller === bob || caller === otto ? 'not_you' : 'named'])
      for (const query of ['by=person', 'by=agent&then=person', 'by=person&format=csv', 'by=agent&then=person&format=xlsx&language=en']) {
        const isAllowed = caller !== bob && caller !== otto
        const { status, text } = await file(caller, `time=12_months&${query}`)
        expect([query, status, text.includes('Mia')]).toEqual([query, isAllowed ? 200 : 403, isAllowed && !query.includes('xlsx')])
      }
    }
    for (const caller of [mia, tom]) expect((await report(caller)).status).toBe(403)
    // somebody of another area learns nothing, not even that there is one
    expect((await report(adam)).status).toBe(404)
    // the part is off there
    expect((await report(adam, '', 'sales')).status).toBe(404)
    expect((await report({ id: '', headers: {} })).status).toBe(401)
    expect((await report({ id: '', headers: { ...ada.headers } }, 'by=person')).body.lines.map(({ about }: any) => about.name)).toEqual(['Mia'])
  })
})

describe('a file', () => {
  test('for a program has the same columns whatever is asked for, and each of the finest lines once', async () => {
    const { status, type, name, lines } = await file(finance, 'time=12_months&by=cost_centre&then=person&format=csv&columns=runs')
    expect([status, type, name]).toEqual([200, 'text/csv; charset=utf-8; header=present', 'attachment; filename="use-finance-2026-01-01-2026-12-30-by-cost-centre-person.csv"'])
    expect(lines[0]).toBe('from,to,cost_centre,cost_centre_title,payer_kind,payer_id,payer,email,runs,model_calls,model_calls_without_price,tokens_in,tokens_cached,tokens_out,tokens_thinking,tool_calls,cost_usd,people,all_runs,conversations,runs_failed,runs_waited,middle_ms,average_ms,p95_ms,first_word_ms,score,saved_minutes')
    expect(lines).toHaveLength(4)
    const cells = lines.slice(1, 3).map((line) => line.split(','))
    expect(cells.map((row) => [...row.slice(0, 5), row[6], row[8], row.at(-1)])).toEqual([
      ['2026-01-01', '2026-12-30', '4100', 'Service', 'person', 'Mia', '4', '30'], ['2026-01-01', '2026-12-30', '4200', "'=Finance; and more", 'person', 'Tom', '3', '22.5'],
    ])
    expect(cells.reduce((sum, row) => sum + Number(row[16]), 0)).toBeCloseTo(7 * COST, 9)
  })

  test('for a person has the columns that they chose, in their language and for their spreadsheet', async () => {
    const german = await file(ada, 'time=this_quarter&by=cost_centre&format=csv&language=de&columns=runs,cost,time_saved')
    expect(german.lines[0]).toBe('\ufeffVon;Bis;Kostenstelle;Name der Kostenstelle;Läufe;Kosten in USD;Gesparte Zeit in Stunden')
    expect(german.lines.slice(1).toSorted()).toEqual(['', "2026-10-01;2026-12-30;4100;Service;2;0,0075;0,25", "2026-10-01;2026-12-30;4200;\"'=Finance; and more\";2;0,0075;0,25"])
    // what stands beside it has columns of its own there, and a file for a program stays as it is
    const beside = await file(ada, 'time=this_quarter&beside=before&by=cost_centre&format=csv&language=en&columns=runs,cost,cost_per_run,cost_share')
    expect(beside.lines[0]).toEndWith('Name of the cost centre,Runs,"Runs, 2026-07-01 to 2026-09-30",Cost in USD,"Cost in USD, 2026-07-01 to 2026-09-30",Cost of a run in USD,Of the cost in %')
    expect(beside.lines.slice(1, 3).toSorted()[0]).toBe('2026-10-01,2026-12-30,4100,Service,2,2,0.0075,0.0075,0.00375,50')
    expect((await file(finance, 'time=this_quarter&beside=before&by=cost_centre&format=csv')).lines[0]).toStartWith('from,to,cost_centre,cost_centre_title,runs,model_calls,')
    expect((await file(ada, 'time=this_month&beside=year_ago&by=cost_centre&format=csv&language=en&columns=runs')).lines[0]).toEndWith(',Runs')
    expect((await file(ada, 'time=this_quarter&by=month&format=csv&language=en&separator=semicolon&columns=runs')).text).toBe('\ufeffFrom;Until;Month;Runs\r\n2026-10-01;2026-12-30;2026-11;3\r\n2026-10-01;2026-12-30;2026-12;1\r\n')
  })

  test('for Excel has numbers and days that can be added up and sorted, and a name that is a formula stays a text', async () => {
    const { status, type, name, bytes } = await file(ada, 'time=this_quarter&by=cost_centre&then=day&format=xlsx&language=de&columns=runs,cost')
    expect([status, type, name]).toEqual([200, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'attachment; filename="use-finance-2026-10-01-2026-12-30-by-cost-centre-day.xlsx"'])
    const [head, ...rows] = cellsOf(bytes)
    expect(head).toEqual(['Von', 'Bis', 'Kostenstelle', 'Name der Kostenstelle', 'Tag', 'Läufe', 'Kosten in USD'])
    const days = ['day 2026-10-01', 'day 2026-12-30']
    expect(rows.map((row) => row.slice(2)).toSorted((a, b) => String(a[2]).localeCompare(String(b[2])) || String(a[0]).localeCompare(String(b[0])))).toEqual([
      ['4100', 'Service', 'day 2026-11-10', 1, COST], ['4200', '=Finance; and more', 'day 2026-11-10', 2, 2 * COST], ['4100', 'Service', 'day 2026-12-30', 1, COST],
    ])
    expect(rows.every((row) => row[0] === days[0] && row[1] === days[1])).toBe(true)
  })

  test('is not made while the record from before is still being counted, because it would look like all of it', async () => {
    await t.owner`update usage_areas set left_before = '2026-10-15T12:00:00Z' where area_id = 'finance'`
    expect(await report(ada, 'time=this_quarter')).toMatchObject({ status: 200, body: { isComplete: false } })
    expect(await report(ada, 'month=2026-11&beside=before')).toMatchObject({ status: 200, body: { isComplete: true, beside: { isKnown: false }, total: { before: null } } })
    for (const format of ['csv', 'xlsx']) expect(await report(finance, `time=this_quarter&format=${format}`)).toMatchObject({ status: 409, body: { error: { reason: 'still_counting' } } })
    expect((await file(finance, 'month=2026-11&format=csv')).status).toBe(200)
    await t.owner`update usage_areas set left_before = null where area_id = 'finance'`
  })
})

test('a report that takes longer than an answer is made while somebody waits, once for all who ask', async () => {
  const slow = await t.start({ fetch: world.fetch, clock, parts: () => [], usageTimes: { reports: { waitMs: 0, most: 1 } } })
  try {
    const path = at('/usage/report?time=12_months&by=person&then=agent')
    const ask = () => call(slow, ada, 'GET', path)
    const first = await fetch(`${slow.url}${path}`, { headers: ada.headers })
    expect([first.status, first.headers.get('retry-after')]).toEqual([202, '3'])
    const told = await first.json() as { isBeingMade: boolean; since: string; message: string }
    expect(told).toMatchObject({ isBeingMade: true, message: expect.stringContaining('ask for the same again') })
    let report: any
    await until('it is made', async () => (report = await ask()).status === 200)
    expect(report.body.total.runs).toBe(7)
    // whoever asks again a moment later gets the one that was made
    expect((await ask()).body.madeAt).toBe(report.body.madeAt)
    // that somebody may see a report is asked each time
    expect((await call(slow, bob, 'GET', path)).status).toBe(403)
  } finally {
    await slow.stop()
  }
})

test('an area that names nobody has reports by person without a name, and says of nobody how many they are', async () => {
  const made = await call(program, ada, 'PUT', at('/settings/usage'), { value: { byPerson: false, costCentres: [{ id: '4100', title: 'Customer service' }] }, replaces: null, reason: 'The works council wants it' })
  expect(made).toMatchObject({ status: 200, body: { state: 'changed' } })
  await until('nobody is named', async () => (await report(ada, 'time=12_months&by=person')).body.lines.length === 1)
  const { body } = await report(ada, 'time=12_months&by=person&then=cost_centre')
  expect(body).toMatchObject({ people: 'off', hasSaves: false, total: { runs: 7, people: null, ofRuns: { savedMinutes: null } }, lines: [{ about: { by: 'person', kind: 'people', id: '', name: null }, runs: 7 }] })
  // the new name of a cost centre is the name of all its runs, also of the old ones
  expect(body.lines[0].lines.map(({ about, runs }: any) => [about.costCentre, about.title, runs]).toSorted()).toEqual([['4100', 'Customer service', 4], ['4200', null, 3]])
  expect((await file(finance, 'time=12_months&by=person&then=day&format=csv')).text).not.toMatch(/Mia|Tom/)
})
