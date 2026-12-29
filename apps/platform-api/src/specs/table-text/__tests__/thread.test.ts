/** A large workbook is read beside the event loop, with the same answer as in place. */
import { afterAll, describe, expect, test } from 'bun:test'
import { tableAsText, type TableAsText } from '@nexgile/file-readers/table-as-text'
import { TableFileFault } from '@nexgile/file-readers/table-file'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { ApiError } from '../../../http/errors.ts'
import type { RunnerWorker } from '../../checks/runner.ts'
import { harmfulWorkbook, TITLES, words } from '@nexgile/file-readers/testing/harmful-zip'
import { AiFileRefused } from '../../../testing/ai-sets/file.ts'
import { TestImportRefused } from '../../../testing/imports/table.ts'
import { ResultsFault } from '../../../testing/results-file.ts'
import { ApiLogRefused } from '../../api-callers/log-file.ts'
import { UsageListRefused } from '../../unused-code/list-file.ts'
import { READERS, type ReaderName } from '../readers.ts'
import { createTableReading, IN_PLACE_BYTES, type TableReading } from '../thread.ts'

const WANTED: TableAsText = { columns: [['case', 'result']], rows: 100_000, partBytes: 128 * 1024 * 1024 }
const book = (rows: number) => excelFile({ sheets: [{ name: 'S', rows: [['case', 'result', 'comment'], ...Array.from({ length: rows }, (_, i) => [`TC-${i}`, 'pass', `Käufer ${i}: ${i / 8}`])] }] })
const LARGE = book(20_000)
const texts = createTableReading()
afterAll(() => texts.close())
const refusal = (reading: Promise<string>) => reading.then(() => 'read', (err: unknown) => (err instanceof TableFileFault ? err.fault : err instanceof ApiError ? err.code : String(err)))
/** A thread that never answers, and how often one was started. */
const silent = () => {
  const started: RunnerWorker[] = []
  return { started, createWorker: () => (started.push({ postMessage: () => undefined, terminate: () => undefined, onmessage: null, onerror: null }), started.at(-1)!) }
}

describe('the text of a table', () => {
  test('a small file that unpacks to more than a small one is read on the thread too', async () => {
    const { started, createWorker } = silent()
    const own = createTableReading({ timeoutMs: 30, createWorker })
    // 40,000 rows with one word: 40 KB
    const same = excelFile({ sheets: [{ name: 'S', rows: [['case', 'result'], ...Array.from({ length: 40_000 }, () => ['a', 'pass'])] }] })
    if (same.length > IN_PLACE_BYTES) expect(same.length).toBeLessThan(400 * 1024)
    expect(await refusal(own.read('text', same, WANTED))).toBe('too_large')
    expect(started).toHaveLength(1)
    own.close()
  })
  test('of a large workbook is the same as in place, and others have their turn meanwhile', async () => {
    expect(LARGE.length).toBeGreaterThan(IN_PLACE_BYTES)
    let turns = 0
    const others = setInterval(() => (turns += 1), 1)
    const text = await texts.read('text', LARGE, WANTED)
    clearInterval(others)
    expect(text).toBe(tableAsText(LARGE, WANTED))
    expect(turns).toBeGreaterThan(20)
  })
  test('a small workbook and every text need no thread', async () => {
    const { started, createWorker } = silent()
    const own = createTableReading({ createWorker })
    expect(await own.read('text', book(3), WANTED)).toContain('Käufer 2: 0.25')
    expect((await own.read('text', new TextEncoder().encode(`case,result\n${'TC-1,pass\n'.repeat(20_000)}`), WANTED)).length).toBeGreaterThan(IN_PLACE_BYTES)
    expect(started).toEqual([])
    own.close()
  })
  test('what is wrong with a file comes back as its reason, never as an error of the program', async () => {
    const damaged = LARGE.slice(0, LARGE.length - 2000)
    expect(await refusal(texts.read('text', damaged, WANTED))).toBe('unreadable')
    expect(await refusal(texts.read('text', LARGE, { ...WANTED, partBytes: 1000 }))).toBe('too_large')
    // and the thread goes on after it
    expect(await refusal(texts.read('text', LARGE, WANTED))).toBe('read')
  })
  test('one that takes too long is too large, and too many at once are asked to come again', async () => {
    const { started, createWorker } = silent()
    const own = createTableReading({ timeoutMs: 30, maxQueued: 1, createWorker })
    const answers = Promise.all([refusal(own.read('text', LARGE, WANTED)), refusal(own.read('text', LARGE, WANTED)), refusal(own.read('text', LARGE, WANTED))])
    expect(await answers).toEqual(['too_large', 'too_large', 'unavailable'])
    expect(started).toHaveLength(2)
    own.close()
    expect(await refusal(own.read('text', LARGE, WANTED))).toBe('unavailable')
  })
})

describe('the files that somebody uploads', () => {
  interface Tried {
    reader: ReaderName
    args: unknown[]
    rows: Array<Array<string | number>>
    refused: string[][]
    as: new (...args: never[]) => Error
    fault: Record<string, unknown>
  }
  const FILES: Array<[ReaderName, Tried]> = ([
    { reader: 'usageList', args: [], rows: [['Name', 'Calls'], ['ORDERS.CLOSE', 12]], refused: [['Name', 'Notes'], ['ORDERS.CLOSE', 'x']], as: UsageListRefused, fault: { reason: 'no_calls' } },
    { reader: 'apiLog', args: [], rows: [['route', 'caller', 'calls'], ['GET /orders', 'shop', 12]], refused: [['route', 'caller']], as: ApiLogRefused, fault: { fault: 'no_rows' } },
    { reader: 'testCases', args: [{ all: false }], rows: [['Key', 'Name', 'Folder'], ['T-1', 'Close an order', 'Orders']], refused: [['Key', 'Name', 'Folder']], as: TestImportRefused, fault: { fault: 'no_rows' } },
    { reader: 'testResults', args: [], rows: [['case', 'result'], ['TC-1', 'pass']], refused: [['case', 'case', 'result'], ['TC-1', 'TC-1', 'pass']], as: ResultsFault, fault: { fault: 'column_twice', column: 'case' } },
    { reader: 'aiTable', args: [undefined, 'cases'], rows: [['input', 'expected'], ['Hello', 'Good day']], refused: [['input', 'expected']], as: AiFileRefused, fault: { fault: 'no_rows' } },
  ] as Tried[]).map((f) => [f.reader, f])
  // a chart makes the file too large to be read in place, and nobody reads the chart
  const file = (rows: Tried['rows'], isLarge: boolean) => excelFile({ sheets: [{ name: 'S', rows }], ...(isLarge && { files: { 'xl/charts/chart1.xml': `<c>${'<a/>'.repeat(300_000)}</c>` } }) })
  const own = createTableReading()
  afterAll(() => own.close())
  const reading = (reader: ReaderName, bytes: Uint8Array, args: unknown[], by: TableReading = own) => (by.read as (reader: ReaderName, bytes: Uint8Array, ...args: unknown[]) => Promise<unknown>)(reader, bytes, ...args)
  const refusalOf = (promise: Promise<unknown>) => promise.then(() => null, (err: unknown) => err)

  test('every reader is tried here', () => expect(['text', ...FILES.map(([reader]) => reader)].sort()).toEqual(Object.keys(READERS).sort()))

  test.each(FILES)('%s: the thread reads what is read in place, and refuses with the same words', async (reader, { args, rows, refused, as, fault }) => {
    const { started, createWorker } = silent()
    const stuck = createTableReading({ timeoutMs: 20, createWorker })
    expect(await reading(reader, file(rows, false), args, stuck)).toBeTruthy()
    expect(await refusalOf(reading(reader, file(rows, true), args, stuck))).toBeInstanceOf(as)
    expect(started).toHaveLength(1)
    stuck.close()
    const [small, large] = [await reading(reader, file(rows, false), args), await reading(reader, file(rows, true), args)]
    expect(large).toEqual(small)
    for (const isLarge of [false, true]) {
      const err = await refusalOf(reading(reader, file(refused, isLarge), args))
      expect(err).toBeInstanceOf(as)
      expect(err).toMatchObject(fault)
    }
  })

  test.each(FILES)('%s: a file that unpacks to too much, that lies, or that takes too long is refused', async (reader, { args, as }) => {
    const faultOf = async (promise: Promise<unknown>) => {
      const err = await refusalOf(promise)
      expect(err).toBeInstanceOf(as)
      const { fault, reason } = err as { fault?: string; reason?: string }
      return fault ?? reason
    }
    expect(await faultOf(reading(reader, harmfulWorkbook({ piece: '<row></row>', times: 2_000_000 }, { sheets: 100 }), args))).toBe('too_large')
    expect(await faultOf(reading(reader, harmfulWorkbook({ before: TITLES, piece: ' ', times: 500_000_000, says: 1_000 }), args))).toBe('unreadable')
    expect(await faultOf(reading(reader, harmfulWorkbook({ before: `${TITLES}<row r="999999999999">${words('TC-1', 'pass')}</row>` }), args))).toBe('unreadable')
    const { createWorker } = silent()
    const stuck = createTableReading({ timeoutMs: 20, createWorker })
    expect(await faultOf(reading(reader, file([['a', 'b']], true), args, stuck))).toBe('too_large')
    stuck.close()
  })

  test('a long text goes to the thread too', async () => {
    const { started, createWorker } = silent()
    const stuck = createTableReading({ timeoutMs: 20, createWorker })
    const text = (rows: number) => new TextEncoder().encode(`Name,Calls\n${'ORDERS.CLOSE,12\n'.repeat(rows)}`)
    expect(await stuck.read('usageList', text(1_000))).toMatchObject({ format: 'table' })
    expect(started).toHaveLength(0)
    expect(await refusalOf(stuck.read('usageList', text(100_000)))).toMatchObject({ reason: 'too_large' })
    expect(started).toHaveLength(1)
    stuck.close()
  })
})
