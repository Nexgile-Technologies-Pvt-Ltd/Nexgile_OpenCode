/** An example file on the page (FIL-3): what is read out of it, what cannot be one, and that nothing is read twice. */
import { describe, expect, test } from 'bun:test'
import type { FileTable } from '@nexgile/agent-spec/schema'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import { filesAfter, type FilesRequest, type WorkerLike } from '../../code/files-worker'
import { answerExample, EXAMPLE, MOST_EXAMPLE_BYTES, MOST_EXAMPLE_ROWS, type ExampleAnswer, type ExampleQuestion } from '../example-file'
import { tableOf } from '../recipes'
import { ExampleFile, whyNoExample } from '../use-examples'
import { orderFile } from './made-up-order'

const ask = (bytes: Uint8Array | string, question: ExampleQuestion) => answerExample(new Map([[EXAMPLE, typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes]]), question)
const look = (bytes: Uint8Array | string, name = 'order.xlsx', sheet: string | number = 1, header?: number) => {
  const answer = ask(bytes, { do: 'look', name, sheet, ...(header !== undefined && { header }) })
  if (answer.do !== 'look') throw new Error(JSON.stringify(answer))
  return answer.look
}
const rows = (bytes: Uint8Array | string, table: FileTable, name = 'order.xlsx') => ask(bytes, { do: 'rows', name, table, timeZone: 'Europe/Berlin' })

describe('an example file', () => {
  test('tells its sheets that are shown, and a proposal for the one that is chosen', () => {
    const first = look(orderFile())
    expect([first.sheets, first.proposed!.head, first.proposed!.rows]).toEqual([['Order', 'Prices'], 4, 3])
    expect(tableOf(first.proposed!)).toEqual({ header: '', language: '', columns: [
      { field: 'partNumber', by: 'heading', from: 'Part number', type: 'text', optional: false }, { field: 'pieces', by: 'heading', from: 'Pieces', type: 'whole', optional: false },
      { field: 'neededBy', by: 'heading', from: 'Needed by', type: 'date', optional: true }, { field: 'remark', by: 'heading', from: 'Remark', type: 'text', optional: true },
    ] })
    expect(look(orderFile(), 'order.xlsx', 'prices').proposed!.columns.map(({ heading, column, type }) => [heading, column, type])).toEqual([[null, 'A', 'text'], ['Price, net', 'B', 'decimal'], ['Price, gross', 'C', 'decimal']])
    expect(look(orderFile(), 'order.xlsx', 'Prices', 1).proposed).toMatchObject({ head: 1, saysHead: true })
    expect(look(orderFile(), 'order.xlsx', 3)).toEqual({ sheets: ['Order', 'Prices'] })
  })

  test('gives the rows that a run would take, and says in its words what is wrong', () => {
    const table: FileTable = { sheet: 'Order', columns: { part: { heading: 'Part number' }, needed: { heading: 'Needed by', type: 'date', optional: true } } }
    expect(rows(orderFile(), table)).toEqual({ do: 'rows', count: 3, read: { ok: true, rows: [{ part: '00471', needed: '2027-03-31' }, { part: '00472' }, { part: '00999', needed: '2027-04-01' }] } })
    expect(rows(orderFile(), { ...table, columns: { part: { heading: 'Article' } } })).toMatchObject({ count: 0, read: { ok: false, message: expect.stringContaining('"Article"') } })
    expect(rows(orderFile(), { ...table, sheet: 'Sheet9' })).toMatchObject({ read: { ok: false, message: 'The file has no sheet "Sheet9". It shows 2 sheets.' } })
  })

  test('can be a table that is written as text, in the encoding and with the signs of its program', () => {
    const latin = Uint8Array.from('Teil;Größe;Preis\r\n00471;groß;1.200,50\r\n00472;klein;3,00\r\n', (sign) => sign.charCodeAt(0))
    const seen = look(latin, 'Bestellung.CSV')
    expect(seen.sheets).toEqual([''])
    expect(tableOf(seen.proposed!)).toMatchObject({ language: 'de', columns: [{ from: 'Teil', type: 'text' }, { from: 'Größe' }, { from: 'Preis', type: 'decimal' }] })
    expect(rows(latin, { language: 'de', columns: { size: { heading: 'Größe' }, price: { heading: 'Preis', type: 'decimal' } } }, 'Bestellung.CSV')).toMatchObject({ read: { rows: [{ size: 'groß', price: '1200.50' }, { size: 'klein', price: '3.00' }] } })
    expect(look('a,b\n1,2\n', 'order.csv', 2)).toEqual({ sheets: [''] })
    expect(rows('a,b\n1,2\n', { sheet: 2, columns: { a: {} } }, 'order.csv')).toMatchObject({ read: { ok: false, message: 'The file has no sheet number 2. It shows 1 sheet.' } })
  })

  test('of very many rows gives the first ones, their number, and a mistake that is far behind them', () => {
    const many = (last: string) => `n\n${Array.from({ length: MOST_EXAMPLE_ROWS + 999 }, (_, index) => `${index}\n`).join('')}${last}\n`
    const answer = rows(many('7'), { columns: { n: { type: 'whole' } } }, 'many.csv')
    expect(answer).toMatchObject({ do: 'rows', count: MOST_EXAMPLE_ROWS + 1_000 })
    expect((answer as { read: { rows: unknown[] } }).read.rows).toHaveLength(MOST_EXAMPLE_ROWS)
    expect(rows(many('seven'), { columns: { n: { type: 'whole' } } }, 'many.csv')).toMatchObject({ read: { ok: false, message: expect.stringContaining(`row ${MOST_EXAMPLE_ROWS + 1_001}`) } })
  })

  test('that cannot be read says why', () => {
    expect(ask(fixture('locked/pricing.xlsx'), { do: 'look', name: 'locked.xlsx', sheet: 1 })).toEqual({ do: 'failed', why: 'password' })
    expect(ask('no workbook', { do: 'look', name: 'order.xlsx', sheet: 1 })).toEqual({ do: 'failed', why: 'damaged' })
    expect(ask(Uint8Array.of(1, 0, 2, 0, 0, 7), { do: 'rows', name: 'order.csv', table: { columns: { a: {} } }, timeZone: 'UTC' })).toMatchObject({ do: 'failed', why: 'damaged' })
    expect(whyNoExample({ name: 'order.xls', size: 5 })).toBe('kind')
    expect(whyNoExample({ name: 'order.csv.exe', size: 5 })).toBe('kind')
    expect(whyNoExample({ name: 'ORDER.XLSX', size: 0 })).toBe('empty')
    expect([MOST_EXAMPLE_BYTES, MOST_EXAMPLE_BYTES + 1].map((size) => whyNoExample({ name: 'a.xlsm', size }))).toEqual([null, 'too_large'])
  })

  test('with formulas, errors and links gives values only, and opens nothing', () => {
    const file = excelFile({ sheets: [{ name: 'A', rows: [['Name', 'Sum'], ['=HYPERLINK("https://shop.test")', { attributes: '', inside: '<f>SUM([1]Rates!B2)</f><v>7</v>' }]] }], otherFiles: ['https://shop.test/rates.xlsx'] })
    expect(rows(file, { columns: { name: { heading: 'Name' }, sum: { heading: 'Sum', type: 'whole' } } })).toMatchObject({ read: { rows: [{ name: '=HYPERLINK("https://shop.test")', sum: 7 }] } })
  })
})

describe('the example of a page', () => {
  /** A worker that answers as soon as somebody lets it, and counts. */
  function made(name = 'order.xlsx', bytes = orderFile()) {
    const [asked, waiting]: [string[], (() => void)[]] = [[], []]
    let [read, hasEnded, files] = [0, false, new Map<string, Uint8Array>() as ReturnType<typeof filesAfter>]
    const start = (): WorkerLike<ExampleQuestion, ExampleAnswer> => {
      const worker: WorkerLike<ExampleQuestion, ExampleAnswer> = {
        onmessage: null, onerror: null, terminate: () => { hasEnded = true },
        postMessage(request: FilesRequest<ExampleQuestion>) {
          files = filesAfter(files, request)
          asked.push(request.question.do)
          waiting.push(() => worker.onmessage?.({ data: { id: request.id, ok: true, answer: answerExample(files, request.question) } }))
        },
      }
      return worker
    }
    const example = new ExampleFile(name, new Map([[EXAMPLE, bytes]]), () => { read++ }, start)
    const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); waiting.shift()?.(); for (let i = 0; i < 5; i++) await Promise.resolve() }
    return { example, asked, settle, times: () => read, hasEnded: () => hasEnded }
  }
  const TABLE: FileTable = { columns: { pieces: { heading: 'Pieces', type: 'whole' } } }

  test('is read once for each question, one after the other, and tells the page each time', async () => {
    const { example, asked, settle, times } = made()
    expect(example.look(1)).toEqual({ is: 'reading' })
    expect(example.rows(TABLE, 'UTC')).toBeUndefined()
    expect(example.countOf(TABLE, 'UTC')).toBeNull()
    await settle()
    // what was asked for last came first, and the page asks for the other one again
    expect([asked, times()]).toEqual([['rows'], 1])
    expect(example.rows(TABLE, 'UTC')).toEqual({ ok: true, rows: [{ pieces: 1200 }, { pieces: 5 }, { pieces: 1 }] })
    expect(example.countOf(TABLE, 'UTC')).toBe(3)
    expect(example.look(1)).toEqual({ is: 'reading' })
    await settle()
    expect(example.look(1)).toMatchObject({ is: 'there', look: { sheets: ['Order', 'Prices'] } })
    example.rows(TABLE, 'UTC')
    await settle()
    expect([asked, times()]).toEqual([['rows', 'look'], 2])
  })

  test('that cannot be read is said beside its name, and its rows are none', async () => {
    const { example, settle } = made('order.xlsx', new TextEncoder().encode('no workbook'))
    example.rows(TABLE, 'UTC')
    await settle()
    expect(example.rows(TABLE, 'UTC')).toMatchObject({ ok: false, message: 'The rows of the example cannot be read.' })
    example.look(1)
    await settle()
    expect(example.look(1)).toEqual({ is: 'failed', why: 'damaged' })
  })

  test('ends its worker with the page, and says nothing any more', async () => {
    const { example, settle, times, hasEnded } = made()
    example.look(1)
    for (let i = 0; i < 5; i++) await Promise.resolve()
    example.close()
    await settle()
    expect([times(), hasEnded()]).toEqual([0, true])
  })
})
