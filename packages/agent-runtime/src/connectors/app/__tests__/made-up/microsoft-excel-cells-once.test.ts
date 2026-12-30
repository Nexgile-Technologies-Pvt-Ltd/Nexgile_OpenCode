/** Values and looks of cells at the made-up Microsoft 365, once and right wherever a line breaks and a session ends. Moved cells: `microsoft-excel-moves-once.test.ts`. */
import { expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { excelWorld } from './excel-world.ts'

const w = excelWorld()
const file = w.FILE
const BUDGET = { April: { rows: [['Item', 'Plan', 'Real'], ['Rent', 1200, 1250], ['Paper', 80, 65.5], ['Travel', 300, 0]], cells: { B5: '=SUM(B2:B4)', C5: '=SUM(C2:C4)' }, formats: { 'B2:C5': '#,##0.00' } } }
const looks = async () => JSON.stringify([await w.raw('April', 'A1:H12', 'formulas'), await w.raw('April', 'A1:H12', 'numberFormat'), await w.raw('April', 'Z500:Z500')])

w.everywhere([
  ['change-cells', { file, sheet: 'April', cells: [{ cell: 'B2', number: '7', was: '1200' }, { cell: 'D3', text: 'new' }, { cell: 'E4', date: '2027-04-01' }, { cell: 'Z500', yesNo: true }] }, BUDGET],
  ['clear-cells', { file, range: 'April!A2:C3' }, BUDGET],
  ['format-cells', { file, range: 'April!A1:C1', bold: true, format: '0.0', fill: '#FFFF00' }, BUDGET],
], looks)
test('put-cells-back, wherever the line breaks', async () => {
  const input: JsonObject = { file, sheet: 'April', cells: [{ cell: 'B2', number: '7' }, { cell: 'E4', date: '2027-04-01' }, { cell: 'Z500', yesNo: true }] }
  await w.book(BUDGET)
  const right = await looks()
  const setUp = async () => { await w.book(BUDGET); return { ...input, ...((await w.done('change-cells', input)).output as JsonObject) } }
  expect(await w.broken('put-cells-back', setUp, async (_, where) => { expect([where, await looks()]).toEqual([where, right]) })).toBeGreaterThan(8)
  await w.inLostSessions('put-cells-back', setUp, async (_, where) => { expect([where, await looks()]).toEqual([where, right]) })
}, 60_000)
test('a session that ends again and again is said, and nothing is written twice', async () => {
  await w.book(BUDGET)
  w.onTheWay(async ([method, url], send) => (method === 'PATCH' || url.pathname.includes('range(') ? Response.json({ error: { code: 'notFound', message: 'x', innerError: { code: 'invalidSessionReCreatable', message: 'x' } } }, { status: 404 }) : send()))
  await w.says('change-cells', { sheet: 'April', cells: [{ cell: 'A1', text: 'x' }] }, 'Excel has ended its session 3 times')
  expect(w.asked.filter((one) => one.endsWith('/createSession')).length).toBe(3)
})
test('when Excel takes too long, and has done it all the same', async () => {
  await w.book(BUDGET)
  let times = 0
  w.onTheWay(async ([method], send) => { if (method === 'PATCH' && times++ === 0) await w.tell('excel', { timeouts: 1, done: true }); return send() })
  // to write the same again changes nothing, so it goes again by itself
  expect((await w.out('change-cells', { file, cells: [{ cell: 'B2', number: '7' }] })).cells).toEqual([{ cell: 'B2', before: '1200', beforeKind: 'number', now: '7', nowKind: 'number' }])
})
test('what a colleague changes between two tries is not overwritten', async () => {
  await w.book(BUDGET)
  const outcome = await w.lost('change-cells', { file, cells: [{ cell: 'B2', number: '7' }] }, () => w.writes('April', 'B2', 99), 'never arrives')
  expect(outcome).toMatchObject({ kind: 'refused', code: 'version_changed', message: 'Somebody has changed these cells in the meantime: B2. Nothing was written.' })
  expect((await w.raw('April', 'B2:B2'))[0]).toEqual([99])
})
