/**
 * Excel (ACT-1, #2135) with the real program as processes of its own, which are killed and stopped again and again, also in the moment in which Excel has
 * done its work and the answer is still on its way. Several of them work in the same workbook at the same time. Excel knows no key of ours, so what the
 * actions write down before, and what they find in the workbook, has to be enough: each row is there once, each sheet and each chart once, a row that goes
 * takes no other one with it, and each row that a colleague adds starts one run.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { graphOf } from '../../../../infra/dev/__tests__/fake-apps/graph-help.ts'
import { DEV_ENTRA } from '../../../../infra/dev/fake-apps/microsoft/entra.ts'
import { cellKey, placeOf, readWorkbook } from '../../../../infra/dev/fake-apps/microsoft/xlsx.ts'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { allDone, names, runsOf, untilSame } from './falling-programs.ts'
import { actionWorkflow, filesOfOffice, FREE } from './google-office.ts'
import { entry, MICROSOFT, OFFICE } from './microsoft-office.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(600_000)
/** Nobody hears any more what a killed program was told, and the look at a workbook belongs to a program for three minutes after it fell. */
const AFTER_FALLS_MS = 400_000

const KILLS = Number(process.env.KILLS ?? 52)
const FILE = 'Costs.xlsx'
const [ENTERED, GOING, MONTHS, ADDED] = [names('R-', 14), names('G-', 14), names('M-', 12), names('N-', 14)]
/** A program that fell has the turn of a workbook for a while. With several of them, the next fall meets a change again. */
const SHARED = 5
const [ORDERS, OLD] = ['Orders', 'Old'].map((name) => Array.from({ length: SHARED }, (_, at) => `${name} ${at}.xlsx`)) as [string[], string[]]
const FINAL = { effect: 'final', undo: null }
const AGAIN = { retry: { attempts: 5, wait: '1s' } }
const NAME = { type: 'string', maxLength: 100 }
const IN = { file: '${input.file}' }
const PLACE = { order: NAME, file: NAME }

/** How the program sees afterwards that it has happened. */
const seen = (read: string, given: JsonObject, expect: string) => ({ check: { read, with: { ...IN, ...given }, expect } })
const entered = (table: string) => seen('rows', { table }, 'contains(flatten(${output}, "values"), join(pick(first(flatten(${input.rows}, "cells"), 1), "text"), ""))')

const files: Record<string, string> = filesOfOffice({ office: OFFICE },
  entry('rows', { action: 'read-rows', title: 'Rows of a table', takes: ['file', 'table'] }),
  entry('sheets', { action: 'list-sheets', title: 'Sheets of the workbook', takes: ['file'] }),
  entry('charts', { action: 'list-charts', title: 'Charts of the workbook', takes: ['file'] }),
  entry('plan', { action: 'calculate', title: 'A number of the workbook', takes: ['file', 'range'], values: { function: 'sum' } }),
  entry('enter', { action: 'add-rows', title: 'Enter it', takes: ['file', 'rows'], values: { table: 'Orders' }, decides: { ...FINAL, key: ['${run.caseId}', '${input.rows}'], ...entered('Orders'), ...FREE } }),
  entry('see', { action: 'add-rows', title: 'Note that it was seen', takes: ['file', 'rows'], values: { table: 'Seen' }, decides: { ...FINAL, key: ['${run.caseId}', '${input.rows}'], ...entered('Seen'), ...FREE } }),
  entry('strike', { action: 'delete-row', title: 'Strike it', takes: ['file', 'value'], values: { table: 'Old', column: 'Order' }, decides: { ...FINAL, key: ['${run.caseId}', '${input.value}'], ...seen('rows', { table: 'Old' }, 'not contains(flatten(${output}, "values"), ${input.value})'), ...FREE } }),
  entry('sheet', { action: 'make-sheet', title: 'A sheet like April', takes: ['file', 'name'], values: { like: 'April' }, undo: 'drop-sheet', decides: { key: ['${run.caseId}', '${input.name}'], ...seen('sheets', {}, 'contains(pick(${output}, "sheet"), ${input.name})'), ...FREE } }),
  entry('cells', { action: 'change-cells', title: 'Change its numbers', takes: ['file', 'sheet', 'cells'], undo: 'put-back', decides: { key: ['${run.caseId}', '${input.sheet}', '${input.cells}'], ...seen('plan', { range: "'${input.sheet}'!B2" }, '${output.number} == "1300"'), ...FREE } }),
  entry('drop-sheet', { action: 'delete-sheet', title: 'Take the sheet away', decides: { ...FINAL, key: ['${run.caseId}', '${input.sheet}'], ...seen('sheets', {}, 'not contains(pick(${output}, "sheet"), ${input.sheet})'), ...FREE } }),
  entry('put-back', { action: 'put-cells-back', title: 'Put its numbers back', decides: { ...FINAL, key: ['${run.caseId}', '${input.sheet}', '${input.cells}'], ...seen('sheets', {}, 'contains(pick(${output}, "sheet"), ${input.sheet})'), ...FREE } }),
  entry('chart', { action: 'make-chart', title: 'Its chart', takes: ['file', 'range', 'name'], values: { kind: 'columns' }, decides: { ...FINAL, key: ['${run.caseId}', '${input.range}'], ...seen('charts', {}, 'contains(pick(${output}, "chart"), ${input.name})'), ...FREE } }),
  actionWorkflow('enter', PLACE, { ...IN, rows: [{ cells: [{ column: 'Order', text: '${input.order}' }, { column: 'Amount', number: '12.5' }] }] }, AGAIN),
  actionWorkflow('strike', PLACE, { ...IN, value: '${input.order}' }, AGAIN),
  ['workflows/month.yaml', JSON.stringify({
    id: 'month', title: 'The next month', time_zone: 'Europe/Berlin', case: { key: '${input.order}' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { type: 'object', properties: PLACE, required: ['order', 'file'] },
    steps: [
      { id: 'sheet', title: 'Its sheet', kind: 'action', action: 'sheet', with: { ...IN, name: '${input.order}' }, ...AGAIN, on_failure: 'stop' },
      { id: 'cells', title: 'Its numbers', kind: 'action', action: 'cells', with: { ...IN, sheet: '${input.order}', cells: [{ cell: 'B2', number: '1300' }, { cell: 'A1', text: '${input.order}' }] }, ...AGAIN, on_failure: 'stop' },
      { id: 'chart', title: 'Its chart', kind: 'action', action: 'chart', with: { ...IN, range: "'${input.order}'!A1:B3", name: 'Chart of ${input.order}' }, ...AGAIN, on_failure: 'stop' },
    ],
    deadline: '1d',
  })],
  ['workflows/arrived.yaml', JSON.stringify({
    id: 'arrived', title: 'A row came', time_zone: 'Europe/Berlin', case: { key: '${input.order}' },
    triggers: [{ id: 'came', kind: 'app', connection: 'office', start: 'row-added', version: '1', with: { file: FILE, table: 'New', column: 'Order', quiet: 0 }, input: { order: '${output.value}' } }],
    input: { type: 'object', properties: { order: NAME }, required: ['order'] },
    steps: [{ id: 'work', title: 'Note it', kind: 'action', action: 'see', with: { file: FILE, rows: [{ cells: [{ column: 'Order', text: '${input.order}' }] }] }, ...AGAIN, on_failure: 'stop' }],
    deadline: '1d',
  })],
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A row is entered', workflow: 'enter', input: { order: 'one', file: FILE }, must: true, expect: { actions: [{ action: 'enter', times: 1 }] } })],
)

let apps: FakeApps
let line: SlowLine
let programs: ProgramsWithSystems
const graph = graphOf(() => apps)
const order = (workflow: string, title: string, file: string): Promise<unknown> => programs.post(`/workflows/${workflow}/runs`, { input: { order: title, file } })
const MONTH = (name: string) => `Month ${name}.xlsx`
/** A colleague types a row into the table for which a workflow waits. Excel lets one after the other in. */
async function types(name: string): Promise<void> {
  const token = await graph.asPerson('mia', 'Files.ReadWrite')
  const answer = await graph.call(token, 'POST', `/me/drive/root:/${FILE}:/workbook/tables/New/rows`, { index: null, values: [[name, 1]] })
  if (answer.status !== 201) throw new Error(JSON.stringify(answer.body))
}
/** What is in the file itself in the end. */
async function book(path = FILE) {
  const answer = await graph.call(await graph.asPerson('mia', 'Files.ReadWrite'), 'GET', `/me/drive/root:/${encodeURIComponent(path)}:/content`)
  const { sheets } = readWorkbook(new Uint8Array(await (await fetch(answer.headers.get('location')!)).arrayBuffer()))!
  const column = (name: string) => [...sheets.find((one) => one.name === name)!.cells].filter(([at]) => at.endsWith(',0')).map(([, { value }]) => value).filter((value) => typeof value === 'string' && value !== 'Order') as string[]
  return { sheets, column }
}

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  // a session begins and ends without a change of the workbook
  line = slowLine(apps.url, (method, path) => method !== 'GET' && !/\/(createSession|closeSession|token|\$batch)$/.test(path))
  await apps.do('microsoft', 'app', { agreed_for_everybody: ['Sites.Selected'] })
  const table = (name: string, rows: Array<[string, number]>) => ({ rows: [['Order', 'Amount'], ...rows], tables: { [name]: `A1:B${rows.length + 1}` } })
  const make = (path: string, sheets: JsonObject) => apps.do('microsoft', 'workbook', { in: 'mia', path, sheets })
  const april = { rows: [['Item', 'Plan'], ['Rent', 1200], ['Power', 310.5], ['All', '=SUM(B2:B3)']] }
  await make(FILE, { April: april, Seen: table('Seen', [['first', 1]]), New: table('New', [['first', 1]]) })
  for (const path of ORDERS) await make(path, { Orders: table('Orders', [['first', 1]]) })
  // the rows that stay lie between those that go
  for (const [at, path] of OLD.entries()) await make(path, { Old: table('Old', GOING.filter((_, one) => one % SHARED === at).flatMap((name): Array<[string, number]> => [[name, at], [`stays ${name}`, at]])) })
  for (const name of MONTHS) await make(MONTH(name), { April: april })
  const office = { settings: { app: MICROSOFT, sign_in: { area: { client_id: DEV_ENTRA.connections.clientId } }, fields: { tenant: DEV_ENTRA.tenantId }, actions: ['read-rows', 'list-sheets', 'list-charts', 'calculate', 'add-rows', 'delete-row', 'make-sheet', 'change-cells', 'make-chart', 'delete-sheet', 'put-cells-back'], starts: ['row-added'] }, key: DEV_ENTRA.connections.clientSecret, agreesAs: 'mia', workflows: ['enter', 'strike', 'month', 'arrived'] }
  programs = await ProgramsWithSystems.open(line, { office }, files, ['connections'])
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

test(`two programs are killed ${KILLS} times while 54 runs work in the same workbooks: every row, sheet and chart is there once`, async () => {
  const soon = () => Bun.sleep(Math.random() * KILLS * 550)
  // the start has to know which rows were there before a colleague types new ones
  await programs.start()
  await untilSame('the first look', () => programs.t.owner`select remembered is not null as "isKnown" from app_starts`, [{ isKnown: true }])
  // a program that never falls would do the work of the others
  await programs.stopAll()
  let last: Promise<unknown> = Promise.resolve()
  let yes: Promise<unknown> = Promise.resolve()
  const falls = await programs.fallWhile(KILLS, () => Promise.all([
    ...ADDED.map(async (name) => { await soon(); await (last = last.then(() => types(name))) }),
    ...([['enter', ENTERED, (at) => ORDERS[at % SHARED]!], ['strike', GOING, (at) => OLD[at % SHARED]!], ['month', MONTHS, (at) => MONTH(MONTHS[at]!)]] satisfies Array<[string, string[], (at: number) => string]>)
      .flatMap(([workflow, titles, fileOf]) => titles.map(async (title, at) => { await soon(); await order(workflow, title, fileOf(at)) })),
    // somebody says yes while they fall too
    ...Array.from({ length: KILLS }, async (_, at) => { await Bun.sleep(at * 550); await (yes = yes.then(() => programs.approve())) }),
  ]), { patienceMs: 8_000, lifeMs: 3_000 })
  // whatever deletes shows a person first what goes
  await untilSame('the questions before a row goes', async () => { await programs.approve(); return programs.t.owner`select count(*)::int as n from approvals where state <> 'open'` }, [{ n: GOING.length }], AFTER_FALLS_MS)
  for (const [workflow, titles] of [['enter', ENTERED], ['strike', GOING], ['month', MONTHS]] as const) await untilSame(`the runs of ${workflow}`, () => runsOf(programs.t, workflow, titles[0]!.slice(0, 2)), allDone(titles), AFTER_FALLS_MS)
  // the next minute is far away: nobody waits for it here
  await programs.t.owner`update app_starts set next_at = now()`
  await untilSame('the runs of the new rows', () => runsOf(programs.t, 'arrived', 'N-'), allDone(ADDED), AFTER_FALLS_MS)

  const all = async (paths: readonly string[], table: string) => (await Promise.all(paths.map(async (path) => (await book(path)).column(table)))).flat().sort()
  expect({ orders: await all(ORDERS, 'Orders'), old: await all(OLD, 'Old'), seen: await all([FILE], 'Seen') }).toEqual({ orders: [...ENTERED, ...ORDERS.map(() => 'first')], old: GOING.map((name) => `stays ${name}`), seen: [...ADDED, 'first'] })
  for (const name of MONTHS) {
    const { sheets } = await book(MONTH(name))
    expect(sheets.map((one) => one.name)).toEqual(['April', name])
    const { cells, charts = [] } = sheets[1]!
    const cell = (at: string) => { const { top, left } = placeOf(at)!; return cells.get(cellKey(top, left)) }
    expect({ name, cells: ['A1', 'B2', 'B3'].map((at) => cell(at)?.value), sum: cell('B4')?.formula, charts: charts.map((one) => one.name) }).toEqual({ name, cells: [name, 1300, 310.5], sum: '=SUM(B2:B3)', charts: [`Chart of ${name}`] })
  }
  expect(await programs.unknown()).toEqual([])
  console.log(`${falls} falls, 54 runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  expect(line.cut.before + line.cut.after).toBeGreaterThan(KILLS / 10)
})

test('the database is away for 30 seconds while they work: each is there once', async () => {
  const orders = ['enter', 'month'].flatMap((workflow) => ['a', 'b', 'c'].map((at) => ({ workflow, title: `away ${workflow} ${at}` })))
  const program = await programs.withoutDatabase(30_000, () => orders.map(({ workflow, title }) => order(workflow, title, workflow === 'enter' ? ORDERS[0]! : FILE)))
  await untilSame('the runs', () => Promise.all(['enter', 'month'].map((workflow) => runsOf(programs.t, workflow, 'away'))), ['enter', 'month'].map((workflow) => allDone(['a', 'b', 'c'].map((at) => `away ${workflow} ${at}`))), AFTER_FALLS_MS)
  const [{ sheets }, { column }] = [await book(), await book(ORDERS[0])]
  expect(column('Orders').filter((name) => name.startsWith('away')).sort()).toEqual(['a', 'b', 'c'].map((at) => `away enter ${at}`))
  const months = sheets.filter(({ name }) => name.startsWith('away'))
  expect(months.map(({ name, charts = [] }) => [name, charts.length]).sort()).toEqual(['a', 'b', 'c'].map((at) => [`away month ${at}`, 1]))
  expect(program.child.exitCode).toBeNull()
})

test('no secret is in the log of a program or in a table afterwards', async () => {
  expect(await programs.keysSeen()).toEqual([])
  await programs.stopAll()
})
