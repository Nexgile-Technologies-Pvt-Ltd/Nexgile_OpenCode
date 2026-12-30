/**
 * The starts for Excel at the made-up Microsoft 365 (ACT-1, #2135): which changes of a workbook begin work, and which rows of a table are new. Each look
 * gets what the one before has kept, as the Runtime does it.
 */
import { describe, expect, test } from 'bun:test'
import type { AskedForStart, JsonObject } from '../../../../contracts/index.ts'
import { excelWorld } from './excel-world.ts'
import { ADAM, APP, EDDIE, MIA } from './microsoft-world.ts'

const w = excelWorld()
const { FILE } = w
const MINUTE = 60_000

const asked = (start: string, chosen: JsonObject, { minutes = 10, remembered }: { minutes?: number; remembered?: JsonObject | null } = {}): Promise<AskedForStart> =>
  w.connector.happened({ areaId: 'office', connection: 'desk', app: APP, start, version: '1', since: new Date(w.now().getTime() - minutes * MINUTE), until: w.now(), chosen, ...(remembered !== undefined && { remembered }) })
const good = async (one: Promise<AskedForStart>) => {
  const found = await one
  if (!found.ok) throw new Error(`${found.code}: ${found.message}`)
  return found
}
const no = async (one: Promise<AskedForStart>, words: string, code = 'bad_input') => expect(await one).toMatchObject({ ok: false, code, message: expect.stringContaining(words) })
const costs = (rows: ReadonlyArray<ReadonlyArray<string | number>> = [['A-1', 100], ['A-2', 200]], more: JsonObject = {}) =>
  w.book({ April: { rows: [['Invoice', 'Amount'], ...rows] as never, tables: { Costs: `A1:B${rows.length + 1}` } } }, { by: 'eddie', ...more })

describe('a workbook was changed', () => {
  const changes = async (chosen: JsonObject, minutes?: number) => (await good(asked('workbook-changed', chosen, { minutes }))).entries.map(({ output, name, at }): any => ({ ...output, id: name, when: at.toISOString() }))
  const names = async (chosen: JsonObject) => (await changes(chosen)).map(({ name, changedBy }) => `${name} by ${changedBy}`)

  test('one workbook, with who changed it and where it lies, once for each time that it was left alone', async () => {
    const at = '2027-03-22T09:00:00'
    await costs()
    expect(await changes({ file: FILE })).toEqual([])
    w.later(1.9 * MINUTE)
    expect(await changes({ file: FILE })).toEqual([])
    w.later(0.1 * MINUTE)
    const [one, ...others] = await changes({ file: FILE })
    expect(others).toEqual([])
    expect(one).toMatchObject({ name: FILE, path: FILE, changedBy: EDDIE, link: expect.stringContaining('https://') })
    expect([one.changedAt.startsWith(at), one.id]).toEqual([true, expect.stringContaining(one.file)])
    // the same entry has the same name in each look, and a later change has another one
    w.later(3 * MINUTE)
    expect((await changes({ file: FILE })).map(({ id }) => id)).toEqual([one.id])
    await costs([['A-3', 1]])
    expect(await changes({ file: FILE })).toEqual([])
    w.later(2 * MINUTE)
    const [again] = await changes({ file: one.file })
    expect([again.file, again.id === one.id]).toEqual([one.file, false])
    // and nothing that lies before the time of the look
    w.later(20 * MINUTE)
    expect(await changes({ file: FILE })).toEqual([])
  })

  test('somebody who goes on typing starts one run at the end, and with no minutes each look sees it at once', async () => {
    await costs()
    for (let minute = 0; minute < 6; minute++) {
      w.later(MINUTE)
      await costs([['A-1', minute]])
      expect(await changes({ file: FILE })).toEqual([])
      expect(await changes({ file: FILE, quiet: 0 })).toHaveLength(1)
    }
    w.later(4 * MINUTE)
    expect(await changes({ file: FILE, quiet: 5 })).toEqual([])
    w.later(MINUTE)
    expect(await changes({ file: FILE, quiet: 5 })).toHaveLength(1)
  })

  test('all workbooks right in a folder, the oldest change first, and no other file and no other folder', async () => {
    await costs(undefined, { path: 'Costs/April.xlsx' })
    w.later(1000)
    await costs(undefined, { path: 'Costs/März & Rest.xlsm', by: 'adam' })
    await costs(undefined, { path: 'Costs/Old/2026.xlsx' })
    await costs()
    for (const name of ['notes.txt', 'April.xlsx.pdf', 'xlsx']) await w.tell('file', { in: 'mia', path: `Costs/${name}`, text: 'x', by: 'eddie' })
    w.later(2 * MINUTE)
    expect(await names({ folder: 'Costs' })).toEqual([`April.xlsx by ${EDDIE}`, `März & Rest.xlsm by ${ADAM}`])
    expect((await changes({ folder: 'Costs' })).map(({ path }) => path)).toEqual(['Costs/April.xlsx', 'Costs/März & Rest.xlsm'])
    expect(await names({ folder: 'Costs/Old' })).toEqual([`2026.xlsx by ${EDDIE}`])
  })

  test('what the account of the connection changes starts nothing, unless somebody wants that, and hides no change of a colleague', async () => {
    await costs()
    w.later(MINUTE)
    await w.writes('April', 'B2', 7)
    w.later(2 * MINUTE)
    // Eddie's change came first, and is told with his time
    const [theirs, ...others] = await changes({ file: FILE })
    expect([theirs.changedBy, others]).toEqual([EDDIE, []])
    expect((await changes({ file: FILE, own: true })).map(({ changedBy }) => changedBy)).toEqual([MIA])
    w.later(9 * MINUTE)
    await w.writes('April', 'B2', 8)
    w.later(2 * MINUTE)
    // his one is long known by now
    expect(await changes({ file: FILE })).toEqual([])
    expect(await changes({ file: FILE, own: true })).toHaveLength(1)
  })

  test('in a library, also for a program that reads there', async () => {
    await w.tell('site', { site: 'Finance', app: 'read', members: ['mia'] })
    const [{ library }] = await w.out('find-libraries', { site: 'https://fabrikam.sharepoint.com/sites/finance' })
    await costs(undefined, { in: 'Finance', path: 'Costs/April.xlsx', by: 'adam' })
    w.later(2 * MINUTE)
    expect(await names({ folder: 'Costs', library })).toEqual([`April.xlsx by ${ADAM}`])
    expect(await changes({ file: 'Costs/April.xlsx', library })).toMatchObject([{ library, path: 'Costs/April.xlsx' }])
    await w.asProgram([], 'Files.Read.All')
    expect(await names({ folder: 'Costs', library })).toEqual([`April.xlsx by ${ADAM}`])
  })

  test('what nobody can look at says why', async () => {
    await costs()
    await w.tell('file', { in: 'mia', path: 'notes.txt', text: 'x' })
    await no(asked('workbook-changed', {}), 'Name one workbook')
    await no(asked('workbook-changed', { file: FILE, folder: 'Costs' }), 'not both')
    await no(asked('workbook-changed', { file: 'notes.txt' }), 'is no workbook of Excel')
    await no(asked('workbook-changed', { file: 'Nowhere.xlsx' }), 'has nothing at')
    await no(asked('workbook-changed', { folder: FILE }), 'is no folder')
  })
})

describe('a row was added to a table', () => {
  let kept: JsonObject | null = null
  /** One look, which knows what the last one has kept, as long as all its entries have their runs. */
  const look = async (chosen: JsonObject = {}, isKept = true) => {
    const found = await good(asked('row-added', { file: FILE, ...chosen }, { remembered: kept }))
    if (isKept) kept = found.remember!
    return found
  }
  const rows = async (chosen?: JsonObject) => (await look(chosen)).entries.map(({ output }: any) => `${output.row}: ${output.cells.map(({ column: _, cell: __, ...rest }: any) => Object.values(rest).join(' ')).join(', ')}`)
  const begin = async (chosen?: JsonObject) => { kept = null; expect(await rows(chosen)).toEqual([]) }
  /** A colleague types a row under the table, and Excel takes it in. */
  const adds = (...values: Array<string | number | null>) => w.theirs('POST', 'tables/Costs/rows', { index: null, values: [values] })
  const quiet = () => w.later(2 * MINUTE)

  test('the rows of the beginning are known, and then each new one is told once with its cells', async () => {
    await costs()
    await begin()
    quiet()
    expect(await rows()).toEqual([])
    await adds('A-3', 300)
    await adds("'007", 0.5)
    expect(await rows()).toEqual([])
    quiet()
    const { entries } = await look()
    expect(entries.map(({ output }) => output)).toMatchObject([
      { table: 'Costs', sheet: 'April', row: 4, name: FILE, at: '2027-03-22T09:02:00Z', cells: [{ column: 'Invoice', cell: 'A4', text: 'A-3' }, { column: 'Amount', cell: 'B4', number: '300' }] },
      { row: 5, cells: [{ text: '007' }, { number: '0.5' }] },
    ])
    expect(new Set(entries.map(({ name }) => name)).size).toBe(2)
    for (let minute = 0; minute < 8; minute++) {
      w.later(MINUTE)
      expect(await rows()).toEqual([])
    }
    // the same words once more are another row
    await adds('A-3', 300)
    quiet()
    const again = (await look()).entries
    expect(again.map(({ output }) => output.row)).toEqual([6])
    expect(entries.map(({ name }) => name)).not.toContain(again[0]!.name)
  })

  test('a look that nobody could finish gives the same names again, and the next one goes on', async () => {
    await costs()
    await begin()
    await adds('A-3', 300)
    quiet()
    const first = await look({}, false)
    w.later(MINUTE)
    const second = await look({}, false)
    expect([first.entries.length, second.entries.map(({ name }) => name)]).toEqual([1, first.entries.map(({ name }) => name)])
    // with one more in between, that one has a name of its own
    await adds('A-4', 400)
    quiet()
    const third = await look()
    expect(third.entries.map(({ name }) => name).filter((name) => name === first.entries[0]!.name)).toHaveLength(1)
    expect(third.entries).toHaveLength(2)
    expect(await rows()).toEqual([])
  })

  test('changing, deleting, sorting and an empty row start nothing', async () => {
    await costs([['A-1', 3], ['A-2', 2], ['A-3', 1]])
    await begin()
    for (const change of [
      () => w.writes('April', 'B3', 99),
      () => w.theirs('POST', 'tables/Costs/sort/apply', { fields: [{ key: 1, ascending: true }] }),
      () => w.theirs('DELETE', 'tables/Costs/rows/itemAt(index=0)'),
      () => adds(null, null),
    ]) {
      await change()
      quiet()
      expect([String(change), await rows()]).toEqual([String(change), []])
    }
    // a row in the middle counts too, and so does the empty one as soon as something stands there
    await w.theirs('POST', 'tables/Costs/rows', { index: 1, values: [['A-9', 9]] })
    quiet()
    expect(await rows()).toEqual(['3: A-9, 9'])
    const last = Number((await w.get('tables/Costs/range')).rowCount)
    await w.writes('April', `A${last}`, 'A-10')
    quiet()
    expect(await rows()).toEqual([`${last}: A-10`])
  })

  test('with a column that tells the rows apart, a row counts when its value is new, whatever else goes on', async () => {
    await costs([['A-1', 1], ['A-2', 2], ['A-3', 3]])
    await begin({ column: 'Invoice' })
    await w.writes('April', 'B2', 77)
    await w.theirs('DELETE', 'tables/Costs/rows/itemAt(index=1)')
    await adds('A-4', 4)
    await adds(null, 5)
    await w.theirs('POST', 'tables/Costs/sort/apply', { fields: [{ key: 1, ascending: false }] })
    quiet()
    expect(await rows({ column: 'Invoice' })).toEqual([expect.stringContaining('A-4, 4')])
    // the row without a number waits until it has one
    const [{ row }] = await w.out('find-row', { file: FILE, table: 'Costs', column: 'Amount', value: '5' })
    await w.writes('April', `A${row}`, 'A-5')
    quiet()
    expect(await rows({ column: 'Invoice' })).toEqual([`${row}: A-5, 5`])
    // a list that is filled anew has new numbers in the old places
    await costs([['B-1', 1], ['B-2', 2], ['A-5', 5], ['B-3', 3]])
    quiet()
    const { entries } = await look({ column: 'A' })
    expect(entries.map(({ output }: any) => [output.row, output.value])).toEqual([[2, 'B-1'], [3, 'B-2'], [5, 'B-3']])
    // a number is given as it is counted, and a place decides nothing about a value
    await costs([['A-1', 1.5]])
    await begin({ column: 'Amount' })
    await adds('A-2', 1234.5)
    quiet()
    expect((await look({ column: 'Amount' })).entries.map(({ output }: any) => output.value)).toEqual(['1234.5'])
    await no(asked('row-added', { file: FILE, column: 'Nowhere' }, { remembered: null }), 'Nowhere')
  })

  test('formulas that Excel brings into each row fill nothing in, and one that shows something else each day is no change', async () => {
    await w.book({ April: { rows: [['Invoice', 'Amount', 'With tax'], ['A-1', 100, '=B2*1.19'], ['A-2', 200, '=B3*1.19']], tables: { Costs: 'A1:C3' } } })
    await begin()
    await w.writes('April', 'B2', 101)
    await w.theirs('POST', 'tables/Costs/rows', { index: null, values: [[null, null, '=B4*1.19']] })
    quiet()
    expect(await rows()).toEqual([])
    await w.writes('April', 'A4', 'A-3')
    quiet()
    expect(await rows()).toEqual([expect.stringMatching(/^4: A-3, 0 =/)])
  })

  test('more than one look can tell come one part after the other, and none twice', async () => {
    await costs([['A-0', 0]])
    await begin()
    await w.theirs('POST', 'tables/Costs/rows', { index: null, values: Array.from({ length: 450 }, (_, at) => [`N-${at}`, at]) })
    quiet()
    const told: string[] = []
    const sizes: number[] = []
    for (let more = true; more; ) {
      const found = await look()
      told.push(...found.entries.map(({ output }: any) => output.cells[0].text))
      sizes.push(found.entries.length)
      more = found.more
    }
    expect([sizes, told]).toEqual([[200, 200, 50], Array.from({ length: 450 }, (_, at) => `N-${at}`)])
    expect(await rows()).toEqual([])
  })

  test('a quiet workbook costs one question a look', async () => {
    await costs()
    await begin()
    w.later(20 * MINUTE)
    w.asked.length = 0
    for (let minute = 0; minute < 5; minute++) expect(await rows()).toEqual([])
    // the first look reads the table once more, because Excel can be behind the file, and then the time of the workbook says enough
    expect(w.asked.slice(-4)).toEqual(Array(4).fill('GET /graph.microsoft.com/v1.0/me/drive/root:/Budget.xlsx'))
    expect(w.asked).toHaveLength(9)
  })

  test('what is kept has marks of the rows and nothing of what stands in them', async () => {
    await costs([['Secret GmbH', 4711]])
    await begin()
    expect(JSON.stringify(kept)).not.toMatch(/Secret|4711/)
    expect(JSON.stringify(kept).length).toBeLessThan(200)
  })

  test('without a name the only table is meant, and what nobody can look at says why', async () => {
    await w.book({ April: { rows: [['Invoice'], ['A-1']], tables: { Costs: 'A1:A2' } }, May: { rows: [['Invoice'], ['A-1']], tables: { More: 'A1:A2' } } })
    const first = (chosen: JsonObject) => asked('row-added', { file: FILE, ...chosen }, { remembered: null })
    await no(first({}), 'several tables')
    await no(first({ table: 'Nowhere' }), 'Nowhere')
    expect((await good(first({ table: 'more' }))).entries).toEqual([])
    await w.book({ April: { rows: [['Invoice'], ['A-1']] } })
    await no(first({}), 'table')
    await no(first({ file: 'Nowhere.xlsx' }), 'nothing at')
    await w.asProgram([], 'Files.ReadWrite.All')
    expect(await first({})).toMatchObject({ ok: false })
  })

  test('a table that is too large is refused with what to do', async () => {
    await w.book({ April: { rows: [['Invoice'], ...Array.from({ length: 20_001 }, (_, at) => [`A-${at}`])], tables: { Costs: 'A1:A20002' } } })
    await no(asked('row-added', { file: FILE }, { remembered: null }), '20,001 rows')
  }, 60_000)

  test('a large table is known row by row', async () => {
    await w.book({ April: { rows: [['Invoice', 'A', 'B'], ...Array.from({ length: 9_000 }, (_, at) => [`A-${at}`, at, 'x'])], tables: { Costs: 'A1:C9001' } } })
    await begin()
    await adds('New', 1, 'y')
    quiet()
    expect(await rows()).toEqual(['9002: New, 1, y'])
    expect(JSON.stringify(kept).length).toBeLessThan(120_000)
  }, 60_000)
})
