/**
 * A short delivery is claimed (FIL-4), from the form to the supplier: a letter and a table from the templates of the package, a person who wants a
 * sentence more, the second version, the yes of somebody else for exactly this one, and out. With `OFFICE=real` LibreOffice prints the letters.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDocumentReader } from '@nexgile/agent-runtime/documents'
import { sha256 } from '@nexgile/agent-runtime/store'
import { eachRowOfWorkbook, type SheetCell } from '@nexgile/file-readers/table-rows'
import type { Program } from '../program.ts'
import { activeClaims, AREA, delivery, type Desk, forClaims, type MadeUpOffice, OFFICE_KEY, startMadeUpOffice, startSuppliers, type Suppliers, writeKey } from './claims-desk.ts'
import { call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
let t: TestInstallation
let program: Program
let suppliers: Suppliers
let office: MadeUpOffice
let desk: Desk

beforeAll(async () => {
  ;[suppliers, office] = [startSuppliers(), startMadeUpOffice()]
  t = await createInstallation(forClaims(suppliers, office))
  await writeKey(t.folder)
  program = await t.start({ fetch: undefined })
  desk = await activeClaims(program)
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([suppliers?.stop(), office?.stop()])
})
beforeEach(() => void Object.assign(office, { fails: null, hold: null, slowMs: 0 }))

async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const answer = await call(program, who, method, `${AREA}${path}`, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const begin = async (input: ReturnType<typeof delivery>): Promise<string> => (await ask(desk.olga, 'POST', '/workflows/claim-delivery/runs', { input })).runId
/** The run as soon as it waits for somebody, or when it is over. */
async function atRest(runId: string, after: readonly string[] = []): Promise<any> {
  for (const last = Date.now() + 60_000; ; await Bun.sleep(40)) {
    const run = await ask(desk.olga, 'GET', `/runs/${runId}`)
    if (run.endedAt !== null || run.waitsFor.some(({ id }: { id: string }) => !after.includes(id))) return run
    if (Date.now() > last) throw new Error(`The run ${runId} waits for nobody: ${JSON.stringify(run)}`)
  }
}
/** Whom it waits for: the id of the question or the approval. */
const waiting = async (runId: string, about: 'question' | 'approval', after?: string): Promise<string> => {
  const run = await atRest(runId, after === undefined ? [] : [after])
  const found = run.waitsFor.find((one: { about: string }) => one.about === about)
  if (!found) throw new Error(`The run waits for no ${about}: ${JSON.stringify(run)}`)
  return found.id
}
const say = (question: string, answer: object) => ask(desk.paul, 'POST', `/questions/${question}/answer`, { answer })
const eventsOf = async (runId: string): Promise<any[]> => (await ask(desk.olga, 'GET', `/runs/${runId}/events?limit=200`)).events.map(({ event }: any) => event)
const filesOf = async (runId: string): Promise<any[]> => (await ask(desk.olga, 'GET', `/runs/${runId}/files`)).files
async function bytesOf(id: string): Promise<Uint8Array> {
  const response = await fetch(`${program.url}${AREA}/files/${id}/content`, { headers: desk.olga.headers })
  expect(response.status).toBe(200)
  return new Uint8Array(await response.arrayBuffer())
}
/** Its lines, as a person reads them. */
const textOf = async (id: string): Promise<string> => (await ask(desk.olga, 'GET', `/files/${id}/lines`)).lines.join('\n')

describe('the whole way', () => {
  test.each([
    { order: 'O-4711', supplier: 'Nordwind Parts', short: 2, price: '107.50', total: '215.00' },
    { order: 'O 48/12', supplier: 'مورد <w:p> 部品', short: 14, price: '1234.56', total: '17283.84' },
  ])('of $order with $short lines: a letter, a sentence more, version 2, yes, and out', async ({ order, supplier, short, price, total }) => {
    const runId = await begin(delivery(order, { supplier, short, price, lines: short + 5 }))
    const first = await waiting(runId, 'question')
    const before = await filesOf(runId)
    // the table, the letter in Word, and the letter as a PDF
    expect(before.map(({ written }) => written.version)).toEqual([1, 1, 1])
    const idOf = (ending: string): string => before.find((file) => file.name.endsWith(ending)).id
    const [letter, workbook] = [idOf('.pdf'), idOf('.xlsx')]
    expect((await ask(desk.paul, 'GET', `/questions/${first}`)).text).toBe(`Letter 1 for the order ${order} claims ${total}. Is it right? The letter is ${letter} and its table is ${workbook}.`)
    // whoever is asked may open what the question names, and no other file of the case
    const reads = async (person: TestCaller, id: string) => (await call(program, person, 'GET', `${AREA}/files/${id}/content`)).status
    expect([await reads(desk.paul, letter), await reads(desk.paul, workbook), await reads(desk.paul, idOf('.docx'))]).toEqual([200, 200, 404])
    expect([await reads(desk.fiona, letter), await reads(desk.fiona, workbook)]).toEqual([404, 404])

    const sentence = 'Please close the boxes with tape: {{total}} <w:p/> =HYPERLINK("http://x.test")'
    await say(first, { answer: 'again', sentence })
    const second = await waiting(runId, 'question', first)
    expect((await ask(desk.paul, 'GET', `/questions/${second}`)).text).toStartWith('Letter 2 for the order')
    // nothing has left the company
    expect(suppliers.claims.has(order)).toBe(false)
    await say(second, { answer: 'send' })

    // whoever says yes sees the letter and the table, and nobody else may
    const approval = await waiting(runId, 'approval')
    const asked = await ask(desk.fiona, 'GET', `/approvals/${approval}`)
    expect(asked.input).toMatchObject({ order, total })
    const files = await filesOf(runId)
    const named = (id: string) => files.find((file) => file.id === id)
    expect([named(asked.input.letter)?.written.version, named(asked.input.letter)?.name.endsWith('.pdf'), named(asked.input.table)?.written.version]).toEqual([2, true, 1])
    expect((await call(program, desk.paul, 'POST', `${AREA}/approvals/${approval}/decide`, { answer: 'yes' })).status).toBe(404)
    expect((await ask(desk.fiona, 'POST', `/approvals/${approval}/decide`, { answer: 'yes' })).outcome).toBe('taken')

    const over = await atRest(runId, [approval])
    expect(over.state).toBe('done')
    expect(suppliers.asked.filter((one) => one.order === order)).toHaveLength(1)
    expect(suppliers.claims.get(order)).toEqual({ supplierId: 'S-7', order, total, letter: asked.input.letter, table: asked.input.table })

    // two versions of the letter in Word and as a PDF, one table and one note, and each stands in the record with what it is
    const all = await filesOf(runId)
    expect(all).toHaveLength(4)
    const events = await eventsOf(runId)
    expect(events.find(({ type }) => type === 'run.finished')).toMatchObject({ result: 'done', output: { total, letter: asked.input.letter, table: asked.input.table } })
    const written = events.filter(({ type }) => type === 'file.written')
    expect(written.map(({ step, version }) => `${step} ${version}`)).toHaveLength(6)
    for (const { file, digest, size } of written) {
      const bytes = await bytesOf(file)
      expect([sha256(bytes), bytes.length]).toEqual([digest, size])
    }
    const word = written.filter(({ name: known }) => known.endsWith('.docx'))
    expect(word.map(({ version }) => version)).toEqual([1, 2])
    const [one, two] = [await textOf(word[0].file), await textOf(word[1].file)]
    for (const words of [supplier, order, 'Ms Jansen', 'Part 1']) expect(two).toContain(words)
    expect([one.includes('tape'), two.includes(sentence)]).toEqual([false, true])
    const table = await textOf(asked.input.table)
    expect([...(table.match(/\bPart \d+\b/g) ?? [])]).toEqual(Array.from({ length: short }, (_, at) => `Part ${at + 1}`))
  })

  test('5,000 lines: the letter and the table have all of them, and the numbers are right', async () => {
    const begun = performance.now()
    const runId = await begin(delivery('O-5000', { short: 5_000, lines: 5_000, price: '0.99' }))
    const question = await waiting(runId, 'question')
    console.log(`[supplier-claims] a letter and a table with 5,000 lines: ${((performance.now() - begun) / 1000).toFixed(1)} s until somebody reads them`)
    expect((await ask(desk.paul, 'GET', `/questions/${question}`)).text).toContain('claims 4950.00. ')
    const files = await filesOf(runId)
    const table = files.find(({ name }) => name.endsWith('.xlsx'))
    // the numbers that the workbook works out stand there for whoever looks without Excel
    const { rows, count } = await ask(desk.paul, 'GET', `/files/${table.id}/table`)
    // the third row of the template is empty
    expect([rows.find(({ number }: { number: number }) => number === 5).cells, count]).toEqual([['P-1', 'Part 1', '10', '9', '1', '0.99 €', '0.99 €'], 5_004])
    let last: SheetCell[] = []
    eachRowOfWorkbook(await bytesOf(table.id), 1, ({ cells }) => (last = [...cells.values()]))
    expect(last.map((cell) => (cell.kind === 'number' ? cell.exact : cell))).toEqual([{ kind: 'text', text: 'Together' }, '5000', '4950'])
    const word = files.find(({ name }) => name.endsWith('.docx'))
    const read = await createDocumentReader().read('docx', await bytesOf(word.id))
    expect(read.kind === 'text' && read.parts.map(({ text }) => text).join('\n').match(/\bPart \d+\b/g)?.length).toBe(5_000)
  })
})

test('somebody stops the run while the letter is printed: nobody is asked, nothing goes out, and no file comes after it', async () => {
  let letGo = () => {}
  office.hold = new Promise<void>((resolve) => (letGo = resolve))
  const runId = await begin(delivery('O-STOP'))
  await until('the letter is being printed', () => office.atWork > 0)
  await ask(desk.olga, 'POST', '/stops', { covers: 'run', id: runId, form: 'end', reason: 'The parts came after all' })
  letGo()
  const over = await atRest(runId)
  expect([over.state, over.waitsFor]).toEqual(['canceled', []])
  const before = (await filesOf(runId)).map(({ name }) => name).toSorted()
  expect(before).toEqual(['Differences O-STOP.xlsx', 'Letter to Nordwind Parts.docx'])
  await Bun.sleep(1_000)
  expect((await filesOf(runId)).map(({ name }) => name).toSorted()).toEqual(before)
  expect(suppliers.asked.filter(({ order }) => order === 'O-STOP')).toEqual([])
})

/** Where the values of a run stand (docs/agents/database.md): its input, what its steps gave, what somebody is asked, and what is kept for the next run. */
const OF_VALUES = /^(agent_engine_dbos\.|agent_engine\.signals|public\.(runs|run_steps|action_attempts|approvals|decisions|questions|limit_reservations|kept_values|kept_changes))/

test('what stands in the letters is in no log, in no event and in no row about a file, and the key of the service that prints is nowhere', async () => {
  const tables = (await t.owner`select format('%I.%I', table_schema, table_name) as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema') order by 1`) as Array<{ name: string }>
  const names = tables.map(({ name }) => name)
  expect(names).toContain('public.files')
  const words = ['Ms Jansen', 'Please close the boxes', 'Part 1', '17283.84', OFFICE_KEY]
  const found: string[] = []
  const look = (where: string, all: unknown) => words.filter((word) => JSON.stringify(all).includes(word)).forEach((word) => found.push(`${where}: ${word}`))
  for (const name of names) look(name, await t.owner.unsafe(`select row_to_json(one)::text as row from ${name} one`))
  look('log', t.lines)
  expect(found).toContain('public.run_steps: Ms Jansen')
  expect(found.filter((one) => !OF_VALUES.test(one) || one.endsWith(OFFICE_KEY))).toEqual([])
})
