/** Out of which paper of a scan the values of an action are (#2215), and when they are out of two of them. */
import { expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { withDocuments } from '../../agent-step/index.ts'
import type { FileOfCase } from '../../agent-step/index.ts'
import type { JsonObject, RunScope } from '../../contracts/index.ts'
import { hasList, leftAfterAction, leftInAnswer } from '../../agent-step/papers.ts'
import { outOfSeveral, papersLeft, ValuesOfPapers } from '../papers.ts'

const money: DataSchema = { type: 'string', format: 'decimal', currency: 'EUR' }
const text: DataSchema = { type: 'string' }
const BILL: DataSchema = { type: 'object', properties: { number: text, supplier: text, amount: money, account: text, day: { type: 'string', format: 'date' }, mail: text, delivery: text }, required: [] }
const SCOPE: RunScope = { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'd' }

const paper = (number: string, amount: string, account: string, more = '') => `Lamp House Ltd\nInvoice no. ${number}\n3 desk lamps\nTotal ${amount} EUR\nPlease pay to IBAN ${account}\n${more}`
const ONE = paper('RE-2027-0811', '1.190,00', 'DE89 3704 0044 0532 0130 00', 'accounts@lamps.test')
const TWO = paper('RE-2027-0812', '238,50', 'DE02 1203 0000 0000 2020 51', 'billing@lamps.test')
const THREE = paper('RE-2027-0813', '77,35', 'DE89 3704 0044 0532 0130 00')

const pile = (pages: readonly string[], places = pages.map((_, index) => `Page ${index + 1}`)): FileOfCase =>
  withDocuments({ name: 'pile.pdf', kind: 'text', parts: pages.map((page, index) => ({ place: places[index]!, text: page })), notes: [] } as unknown as FileOfCase)

function looks(files: Record<string, FileOfCase | null>, input: JsonObject, { schema = BILL, system }: { schema?: DataSchema; system?: JsonObject } = {}) {
  const values = new ValuesOfPapers({
    files: { read: async (_scope, id) => files[id] ?? null },
    observations: { answers: async (_scope, ids) => ids.map(() => ({ tool: { kind: 'read', id: 'get-supplier' }, input: {}, output: system!, at: '2027-01-02T08:00:00Z' }) as never) },
    store: { inArea: () => Promise.reject(new Error('nothing is asked here')) },
  })
  return values.look(SCOPE, Object.keys(files), schema, input, system ? ['o-1'] : [])
}
const PILE = { 'f-1': pile([ONE, TWO, THREE]) }

test('all values out of one paper: nobody is asked, and it is known where they stand', async () => {
  expect(await looks(PILE, { number: 'RE-2027-0812', amount: '238.50', account: 'DE02120300000000202051', day: '2027-01-02' })).toEqual({
    file: 'f-1', documents: 3, isMixed: false, parts: [{ from: 2, to: 2, paths: ['/number', '/amount', '/account'] }], all: [1, 2, 3].map((page) => ({ from: page, to: page })),
  })
})

test('the amount of one and the account of the next', async () => {
  const mixed = await looks(PILE, { number: 'RE-2027-0811', amount: '1190.00', account: 'DE02120300000000202051' })
  expect(mixed).toMatchObject({ isMixed: true, parts: [{ from: 1, paths: ['/number', '/amount'] }, { from: 2, paths: ['/account'] }] })
  const no = outOfSeveral(mixed!)
  expect(no.code).toBe('mixed_papers')
  expect(no.message).toContain('"number", "amount" on page 1; "account" on page 2')
  // what a paper calls itself is a text of somebody outside, and none of ours
  expect(no.message).not.toContain('RE-2027')
})

test.each<[what: string, input: JsonObject, isMixed: boolean | null]>([
  ['the number of one and the amount of another', { number: 'RE-2027-0811', amount: '77.35' }, true],
  ['an amount and an account, one each', { amount: '238.50', account: 'DE89370400440532013000' }, true],
  ['an account that stands on two of them goes with each', { amount: '77.35', account: 'DE89370400440532013000' }, false],
  ['an address of another one', { number: 'RE-2027-0811', amount: '1190', mail: 'billing@lamps.test' }, true],
  ['signs of the amount and zeros do not matter', { number: 're 2027/0811', amount: '-1190.0' }, false],
  ['what no paper says is for other checks', { number: 'RE-2027-0811', amount: '1190.00', account: 'DE44500105175407324931' }, false],
  ['nothing of it stands there', { number: 'X-1', amount: '5.00', supplier: 'Lamp House Ltd' }, null],
  ['a small amount stands everywhere', { number: 'RE-2027-0811', amount: '3' }, false],
])('%s', async (_what, input, isMixed) => {
  expect((await looks(PILE, input))?.isMixed ?? null).toBe(isMixed)
})

test('the number of a delivery note beside its invoice is none of another paper', async () => {
  const files = { 'f-1': pile([`${ONE}\nPage 1 of 1`, 'Lamp House Ltd\nDelivery note no. LS-4711-A\n3 desk lamps\nPage 1 of 1', `${TWO}\nPage 1 of 1`]) }
  expect(files['f-1'].kind === 'text' && files['f-1'].documents?.length).toBe(3)
  expect(await looks(files, { number: 'RE-2027-0811', amount: '1190.00', delivery: 'LS-4711-A' })).toMatchObject({ isMixed: false, parts: [{ from: 1 }, { from: 2, paths: ['/delivery'] }] })
})

test('each row of a list can be out of another paper, and what stands above the rows has to be of the same as each of them', async () => {
  const line: DataSchema = { type: 'object', properties: { number: text, amount: money }, required: [] }
  const payments: DataSchema = { type: 'object', properties: { account: text, number: text, rows: { type: 'array', items: line } }, required: [] }
  const rows = [{ number: 'RE-2027-0811', amount: '1190.00' }, { number: 'RE-2027-0812', amount: '238.50' }]
  expect(await looks(PILE, { rows }, { schema: payments })).toMatchObject({ isMixed: false, parts: [{ paths: ['/rows/0/number', '/rows/0/amount'] }, { paths: ['/rows/1/number', '/rows/1/amount'] }] })
  expect(await looks(PILE, { rows: [{ number: 'RE-2027-0811', amount: '238.50' }] }, { schema: payments })).toMatchObject({ isMixed: true })
  expect(await looks(PILE, { number: 'RE-2027-0811', account: 'DE89370400440532013000', rows: [{ amount: '238.50' }] }, { schema: payments })).toMatchObject({ isMixed: true })
})

test('what a system says is right wherever else it stands', async () => {
  const input = { number: 'RE-2027-0811', amount: '1190.00', account: 'DE02120300000000202051' }
  expect(await looks(PILE, input, { system: { supplier: 'Lamp House', iban: 'DE02 1203 0000 0000 2020 51' } })).toMatchObject({ isMixed: false, parts: [{ from: 1 }] })
  expect(await looks(PILE, input, { system: { supplier: 'Lamp House' } })).toMatchObject({ isMixed: true })
})

test('pages of one paper, two files, a file in an archive, and files that hold one paper or cannot be read', async () => {
  const long = pile(['Invoice no. RE-1001\nPage 1 of 2\nTotal 1.190,00 EUR', 'Page 2 of 2\nIBAN DE89 3704 0044 0532 0130 00', TWO])
  expect(await looks({ 'f-1': long }, { number: 'RE-1001', amount: '1190.00', account: 'DE89370400440532013000' })).toMatchObject({ documents: 2, isMixed: false, parts: [{ from: 1, to: 2 }] })
  expect(await looks({ 'f-0': null, 'f-1': pile([ONE]), 'f-2': { name: 'x.pdf', kind: 'no_text', why: 'scan' } as unknown as FileOfCase }, { amount: '1190.00' })).toBeNull()
  // the file with the most of its values is the one that it is about
  expect(await looks({ 'f-1': pile([TWO, THREE]), 'f-2': pile([ONE, THREE]) }, { number: 'RE-2027-0811', amount: '1190.00', account: 'DE89370400440532013000' })).toMatchObject({ file: 'f-2', isMixed: false })
  const packed = withDocuments({ name: 'all.zip', kind: 'text', notes: [], files: [{ name: 'note.txt', parts: 1 }, { name: 'pile.pdf', parts: 2 }], parts: [{ place: 'note.txt, Line 1', text: 'Two bills' }, { place: 'pile.pdf, Page 1', text: ONE }, { place: 'pile.pdf, Page 2', text: TWO }] } as unknown as FileOfCase)
  expect(await looks({ 'f-1': packed }, { number: 'RE-2027-0811', amount: '238.50' })).toMatchObject({ documents: 2, isMixed: true })
})

test('a pile of 300 papers and 200 rows is looked through in a moment', async () => {
  const pages = Array.from({ length: 300 }, (_, n) => `${paper(`RE-2027-${1000 + n}`, `${n + 100},45`, 'DE89 3704 0044 0532 0130 00')}\n${'A lamp for the desk, white, 30 cm. '.repeat(60)}`)
  const line: DataSchema = { type: 'object', properties: { number: text, amount: money }, required: [] }
  const began = performance.now()
  const found = await looks({ 'f-1': pile(pages) }, { rows: Array.from({ length: 200 }, (_, n) => ({ number: `RE-2027-${1000 + n}`, amount: `${n + 100}.45` })) }, { schema: { type: 'object', properties: { rows: { type: 'array', items: line } }, required: [] } })
  expect(found).toMatchObject({ documents: 300, isMixed: false })
  expect(performance.now() - began).toBeLessThan(3000)
})

test('which papers are left: a paper counts as used when a page of it was, also after somebody has corrected where it ends', () => {
  const all = [{ from: 1, to: 2 }, { from: 3, to: 3 }, { from: 4, to: 6 }]
  expect(papersLeft(all, [{ from: 3, to: 3 }])).toEqual([{ from: 1, to: 2 }, { from: 4, to: 6 }])
  expect(papersLeft(all, [{ from: 2, to: 4 }])).toEqual([])
  expect(papersLeft(all, [])).toEqual(all)
})

test('what the agent hears of them: their pages, and nothing once something was done with each', () => {
  const left = { file: 'f-1', documents: 5, used: [{ from: 1, to: 2 }], left: [{ from: 3, to: 3 }, { from: 4, to: 5 }] }
  expect(leftAfterAction(left)).toStartWith('Its values stand on pages 1 to 2 of a file that holds 5 documents, one behind the other. Nothing was done yet with 2 of them: page 3; pages 4 to 5. ')
  expect(leftAfterAction({ ...left, left: [] })).toBeNull()
  expect(leftInAnswer(left)).toContain('your answer has nothing out of 2 of them: page 3; pages 4 to 5.')
  // the list ends somewhere
  const many = Array.from({ length: 200 }, (_, index) => ({ from: index + 1, to: index + 1 }))
  expect(leftAfterAction({ ...left, left: many })!.length).toBeLessThan(800)
})

test('only an answer with room for several of them is asked about the others', () => {
  const list: DataSchema = { type: 'array', items: BILL }
  const of = (bills: DataSchema): DataSchema => ({ type: 'object', properties: { bills }, required: ['bills'] })
  expect([list, of(list), BILL, of({ type: 'array', items: text }), of(BILL)].map(hasList)).toEqual([true, true, false, false, false])
})

test('of an archive with two piles nobody says what is left: pages with the same number stand in each of them', async () => {
  const two = withDocuments({ name: 'post.zip', kind: 'text', files: [{ name: 'a.pdf', parts: 2 }, { name: 'b.pdf', parts: 2 }], notes: [], parts: ['a.pdf', 'b.pdf'].flatMap((name) => [ONE, TWO].map((words, index) => ({ place: `${name}, Page ${index + 1}`, text: words }))) } as unknown as FileOfCase)
  expect(await looks({ 'f-1': two }, { number: 'RE-2027-0812', amount: '238.50' })).toMatchObject({ documents: 2, all: [] })
})
