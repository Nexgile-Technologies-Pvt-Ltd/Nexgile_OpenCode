/** An agent puts a chart, a table and a text beside a conversation (TLK-1), with the real store, engine, checks and record. The model and the finance system are made up. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { SheetContent, SheetView } from '@nexgile/agent-spec/sheets'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { ActionRequest, ActionResult, Json, JsonObject, ModelRequest } from '../../contracts/index.ts'
import type { ScriptedAnswer, ScriptedCall } from '../../testing/index.ts'
import type { MessageTaken, MessageView, SheetSaved, TalkRefused, WholeSheetView } from '../index.ts'
import { MIA, placesWith, TalkWorld, textOf, TOM } from './world.ts'

setDefaultTimeout(90_000)

let t: TalkWorld
/** What the finance system says, by the first month that is asked for. */
let system: (input: JsonObject) => Json
beforeAll(async () => {
  t = await TalkWorld.open()
  let reads = 0
  t.gateway = {
    act: async ({ scope, tool, input, requestKey }: ActionRequest): Promise<ActionResult> => {
      const output = system(input)
      const { observationId } = await t.w.observations.keep({ scope, tool: tool as { kind: 'read'; id: string }, input, forPerson: null, at: t.w.clock.now().toISOString(), version: null, output, observationId: `read-${scope.runId}-${requestKey}-${reads++}` })
      return { kind: 'done', output, receipt: observationId }
    },
  }
  await t.activate(undefined, TURNOVER)
})
afterAll(() => t?.drop())
beforeEach(() => {
  t.policy = DEFAULT_CONTENT_POLICY
  system = ({ first, last }) => ALL.filter(({ month }) => month >= String(first) && month <= String(last))
})
afterEach(() => expect(t.w.warnings).toEqual([]))

const TURNOVER = { from: 'turnover', agent: 'turnover' }
const month = (name: string, product: string, amount: string) => ({ month: name, product, amount })
const ALL = [month('2026-05', 'Lamps', '1200.50'), month('2026-05', 'Bulbs', '300'), month('2026-06', 'Lamps', '1300'), month('2026-06', 'Bulbs', '280.25'), month('2026-07', 'Lamps', '900'), month('2026-07', 'Bulbs', '410'), month('2026-08', 'Lamps', '1500'), month('2026-08', 'Bulbs', '99.95')]

const read = (first: string, last: string): ScriptedCall => ({ name: 'list-turnover', input: { first, last } })
const show = (input: JsonObject): ScriptedCall => ({ name: 'show-sheet', input })
const BY_MONTH: JsonObject = { columns: [{ title: 'Month', field: 'month' }, { title: 'Turnover', field: 'amount', how: 'sum', unit: 'EUR' }], split: 'product' }
const CHART = show({ kind: 'chart', title: 'Turnover by month', data: [{ source: 1, ...BY_MONTH }], chart: { form: 'columns' } })

/** One message with these answers of the model, one after the other. */
async function ask(before: MessageTaken | null, text: string, script: Array<ScriptedAnswer | ((request: ModelRequest) => ScriptedAnswer)>, more: { seenBy?: 'asker' | 'everyone'; person?: typeof MIA; sheet?: { sheet: number; version: number; view?: SheetView } } = {}) {
  const model = t.says(script)
  const sent = before ? await t.send(before.conversation, text, more) : await t.begin(text, more)
  const answer = await t.answer(sent, more.person)
  return { sent, answer, model, told: toldIn(model.requests.at(-1)!) }
}
/** What the tools of the last answer have told the model. */
const toldIn = ({ messages }: ModelRequest): string[] => messages.slice(messages.findLastIndex(({ role }) => role === 'user')).flatMap((one) => (one.role === 'tool' ? [one.text.replaceAll('&#34;', '"')] : []))
const lastSaid = ({ messages }: ModelRequest): string => messages.findLast(({ role }) => role === 'user')!.text.replaceAll('&#34;', '"')
const sheetsIn = (answer: Extract<MessageView, { role: 'agent' }>) => answer.parts.flatMap((part) => (part.kind === 'tool' && part.tool.kind === 'sheet' ? [[part.title, part.state, part.sheet]] : []))
const sheet = async ({ conversation }: MessageTaken, number = 1, version?: number, person = MIA): Promise<WholeSheetView> => (await t.talks.sheet('finance', person.id, conversation, number, version))!
const dataOf = (content: SheetContent | null) => { if (!content || !('data' in content)) throw new Error('It has no data'); return content.data }
const saved = (done: SheetSaved | TalkRefused): SheetSaved => { if ('kind' in done) throw new Error(done.message); return done }
const madeIn = async (runId: string) => (await t.w.events(runId, 'sheet.made')).map(({ sheet, version, kind, basedOn }) => [sheet, version, kind, basedOn])

/** A conversation with a chart of three months. */
const withChart = (more: Parameters<typeof ask>[3] = {}) => ask(null, 'Make me a chart of the turnover by month.', [{ calls: [read('2026-05', '2026-07')] }, { calls: [CHART] }, 'Lamps sold best in June [source 1].'], more)

describe('a chart from what was read', () => {
  test('has the numbers of the system and not of the model, names its source, and stands with the answer', async () => {
    const { sent, answer, told, model } = await withChart()
    expect(textOf(answer)).toBe('Lamps sold best in June [source 1].')
    expect(sheetsIn(answer)).toEqual([['Turnover by month', 'read', { sheet: 1, version: 1 }]])
    const { content, title, kind, by, version, basedOn, turn, versions } = await sheet(sent)
    expect({ title, kind, by, version, basedOn, turn, versions: versions.length }).toEqual({ title: 'Turnover by month', kind: 'chart', by: 'agent', version: 1, basedOn: null, turn: 1, versions: 1 })
    expect(dataOf(content)).toEqual({
      columns: [{ title: 'Month', kind: 'month' }, { title: 'Lamps', kind: 'number', unit: 'EUR', how: 'sum' }, { title: 'Bulbs', kind: 'number', unit: 'EUR', how: 'sum' }],
      rows: [['2026-05', '1200.50', '300'], ['2026-06', '1300', '280.25'], ['2026-07', '900', '410']],
      sources: [{ title: 'List the turnover: 2026-05, 2026-07', place: 'Ledgerly, the finance system', at: expect.any(String), receipt: expect.stringContaining('read-'), number: null }],
    })
    // the page finds the number of the source in the answer by what was read
    const source = answer.parts.find((part) => part.kind === 'source')
    expect(source).toMatchObject({ number: 1, receipt: dataOf(content).sources[0]!.receipt })
    // a program has added up, so that the model need not
    expect(told[1]).toContain('Sheet 1 stands beside the chat now, in version 1.')
    expect(told[1]).toContain('Lamps (EUR): sum 3400.50, least 900, most 1300, 3 numbers')
    expect(await madeIn(sent.runId)).toEqual([[1, 1, 'chart', null]])
    expect(model.requests[0]!.instructions).toContain('# Beside the chat')
    expect(model.requests[0]!.tools.map(({ name }) => name)).toEqual(['list-turnover', 'show-sheet', 'read-sheet'])
  })

  test('has no number that nobody has read: what the model makes up is refused, and it hears which one', async () => {
    const { sent, told, answer } = await ask(null, 'A table please', [
      { calls: [read('2026-05', '2026-06')] },
      { calls: [show({ kind: 'table', title: 'Turnover', data: [{ columns: [{ title: 'Month' }, { title: 'Turnover' }], values: [['2026-05', 1200.5], ['2026-06', 9999]] }] })] },
      { calls: [show({ kind: 'table', title: 'Turnover', data: [{ columns: [{ title: 'Month' }, { title: 'Turnover' }], values: [['2026-05', 1200.5], ['2026-06', 1300]] }] })] },
      'There it is.',
    ])
    expect(told[1]).toContain('nothing that you have read says 9999')
    expect(sheetsIn(answer).map(([, state]) => state)).toEqual(['not_done', 'read'])
    expect(await sheet(sent)).toMatchObject({ version: 1, content: { data: { rows: [['2026-05', '1200.5'], ['2026-06', '1300']], isTyped: true } } })
  })

  test('that names a source, a field, a list or a column that is not there says what there is', async () => {
    const wrong = (data: JsonObject, more: JsonObject = {}) => ({ calls: [show({ kind: 'chart', title: 'T', data: [{ source: 1, ...BY_MONTH, ...data }], chart: { form: 'columns', ...more } })] })
    const { told, answer, sent } = await ask(null, 'A chart', [
      { calls: [read('2026-05', '2026-06')] }, wrong({ source: 7 }), wrong({ split: 'colour' }), wrong({ rows: 'items' }), wrong({}, { along: 'Year' }), { calls: [show({ kind: 'chart', title: 'T', data: [{ source: 1, ...BY_MONTH }] })] },
      { calls: [show({ kind: 'chart', title: 'T' })] }, { calls: [show({ title: 'T' })] }, { calls: [show({ sheet: 3, title: 'T' })] }, 'I could not show it.',
    ])
    expect(told.slice(1).map((text) => text.replace('Nothing was put beside the chat. ', ''))).toEqual([
      'There is no source 7. The number stands behind the answer of each tool that you have used: [source 1].', 'No entry has a field "colour". The fields are: "month", "product", "amount".', expect.stringContaining('This source has no list at "items".'),
      'There is no column "Year". The columns are: "Month", "Lamps", "Bulbs".', 'Say in "chart" which "form" it has.', 'Say in "data" where the numbers come from.', 'Say in "kind" what the new sheet is.', 'There is no sheet 3. No sheet is there yet: leave out "sheet" to make the first one.',
    ])
    expect(sheetsIn(answer).every(([, state]) => state === 'not_done')).toBe(true)
    expect(await t.talks.sheetsOf('finance', MIA.id, sent.conversation)).toEqual([])
  })
})

describe('the next version', () => {
  test('gets August too and lines in place of columns, from one more read and what stood there, and the first version stays', async () => {
    const first = await withChart()
    const next = await ask(first.sent, 'Add August, as lines', [
      { calls: [read('2026-08', '2026-08')] }, { calls: [show({ sheet: 1, add: true, data: [{ source: 2, ...BY_MONTH }], chart: { form: 'line' } })] }, 'August is in it.',
    ])
    const said = lastSaid(next.model.requests[0]!)
    expect(said).toContain('1. "Turnover by month": chart (columns), version 1, 3 lines')
    expect(sheetsIn(next.answer)).toEqual([['Turnover by month', 'read', { sheet: 1, version: 2 }]])
    const [before, now] = [await sheet(first.sent, 1, 1), await sheet(first.sent)]
    expect(before.content).toMatchObject({ kind: 'chart', chart: { form: 'columns' }, data: { rows: { length: 3 } } })
    expect(now).toMatchObject({ version: 2, basedOn: 1, turn: 2, by: 'agent', title: 'Turnover by month' })
    expect(now.content).toMatchObject({ chart: { form: 'line' }, data: { rows: [['2026-05', '1200.50', '300'], ['2026-06', '1300', '280.25'], ['2026-07', '900', '410'], ['2026-08', '1500', '99.95']] } })
    expect(dataOf(now.content).sources.map(({ title }) => title)).toEqual(['List the turnover: 2026-05, 2026-07', 'List the turnover: 2026-08, 2026-08'])
    expect(await madeIn(next.sent.runId)).toEqual([[1, 2, 'chart', 1]])
    expect((await t.talks.sheetsOf('finance', MIA.id, first.sent.conversation))!.map(({ sheet, version, versions }) => [sheet, version, versions])).toEqual([[1, 2, 2]])
  })

  test('the same once more makes none, and says so', async () => {
    const first = await withChart()
    const next = await ask(first.sent, 'As columns', [{ calls: [show({ sheet: 1, chart: { form: 'columns' } })] }, 'It has columns already.'])
    expect(next.told[0]).toContain('looks like that already in version 1')
    expect((await sheet(first.sent)).versions).toHaveLength(1)
    // the card still leads there
    expect(sheetsIn(next.answer)).toEqual([['Turnover by month', 'read', { sheet: 1, version: 1 }]])
  })

  test('two calls of one answer come one after the other, and the second goes on from the first', async () => {
    const { sent, answer } = await ask(null, 'Two', [
      { calls: [read('2026-05', '2026-07')] }, { calls: [CHART, show({ sheet: 1, chart: { form: 'bars' } }), { name: 'read-sheet', input: { sheet: 1 } }] }, 'Done.',
    ])
    expect(sheetsIn(answer)).toEqual([['Turnover by month', 'read', { sheet: 1, version: 1 }], ['Turnover by month', 'read', { sheet: 1, version: 2 }], ['Turnover by month', 'read', { sheet: 1, version: 2 }]])
    expect((await sheet(sent)).content).toMatchObject({ chart: { form: 'bars' } })
  })

  test('from an older one that the person has open: the others stay, and it comes behind all of them', async () => {
    const first = await withChart()
    await ask(first.sent, 'As bars', [{ calls: [show({ sheet: 1, chart: { form: 'bars' } })] }, 'Bars.'])
    const next = await ask(first.sent, 'This one with numbers', [{ calls: [show({ sheet: 1, chart: { numbers: true } })] }, 'Numbers.'], { sheet: { sheet: 1, version: 1 } })
    expect(lastSaid(next.model.requests[0]!)).toContain('The person has sheet 1 open now, version 1.')
    expect(await sheet(first.sent)).toMatchObject({ version: 3, basedOn: 1, content: { chart: { form: 'columns', withNumbers: true } } })
  })
})

describe('what the person sees', () => {
  test('the agent hears how a table is filtered, and can read the lines that are left', async () => {
    const first = await ask(null, 'A table', [{ calls: [read('2026-05', '2026-08')] }, { calls: [show({ kind: 'table', title: 'All', data: [{ source: 1, columns: [{ title: 'Month', field: 'month' }, { title: 'Product', field: 'product' }, { title: 'Amount', field: 'amount', unit: 'EUR' }] }] })] }, 'Here.'])
    const view = { where: [{ column: 'Product', is: ['Lamps'] }, { column: 'Amount', from: '1.250,00' }], sort: { column: 'Amount', down: true } }
    const next = await ask(first.sent, 'How many are these?', [{ calls: [{ name: 'read-sheet', input: { sheet: 1, seen: true } }] }, 'Two.'], { sheet: { sheet: 1, version: 1, view } })
    const said = lastSaid(next.model.requests[0]!)
    expect(said).toContain('The person has filtered it, and sees 2 of these lines: Product: is "Lamps"; Amount: from 1.250,00.')
    expect(said).toContain('In the lines that they see: Amount (EUR): sum 2800, least 1300, most 1500, 2 numbers')
    expect(next.told[0]).toContain('Lines 1 to 2 of 2:\n["Month","Product","Amount"]\n["2026-08","Lamps","1500"]\n["2026-06","Lamps","1300"]')
  })

  test('one that is not there counts for nothing, and neither does the one of another conversation', async () => {
    const [first, other] = [await withChart(), await withChart()]
    await ask(other.sent, 'More', [{ calls: [show({ kind: 'document', title: 'Letter', text: 'Dear Ada' })] }, 'Here.'])
    const next = await ask(first.sent, 'And now?', ['Nothing.'], { sheet: { sheet: 2, version: 1 } })
    expect(lastSaid(next.model.requests[0]!)).not.toContain('open now')
    expect(await t.talks.sheet('finance', MIA.id, first.sent.conversation, 2)).toBeNull()
    expect(await t.talks.sheet('finance', TOM.id, first.sent.conversation, 1)).toBeNull()
    expect(await t.talks.sheetsOf('finance', TOM.id, first.sent.conversation)).toBeNull()
  })
})

describe('changed by hand', () => {
  test('is the next version, the agent hears of it, and new numbers leave it as the person wrote it', async () => {
    const first = await withChart()
    const change = { from: 1, newest: 1, cells: [{ line: 1, column: 1, is: '1.350,00' }], key: 'press-1' }
    expect(saved(await t.talks.changeSheet('finance', MIA.id, first.sent.conversation, 1, change))).toEqual({ sheet: 1, version: 2, isNew: true })
    // the same press of the button, once more
    expect(saved(await t.talks.changeSheet('finance', MIA.id, first.sent.conversation, 1, change))).toEqual({ sheet: 1, version: 2, isNew: false })
    const next = await ask(first.sent, 'Add August', [{ calls: [read('2026-08', '2026-08')] }, { calls: [show({ sheet: 1, add: true, data: [{ source: 2, ...BY_MONTH }] })] }, 'Done.'])
    const said = lastSaid(next.model.requests[0]!)
    expect(said).toContain('version 2, which the person has made by hand')
    expect(next.told[1]).toContain('Changed by hand: Lamps of 2026-06 is 1350.00 and was 1300.')
    const now = await sheet(first.sent)
    expect(now).toMatchObject({ version: 3, basedOn: 2 })
    expect(dataOf(now.content).byHand).toEqual([{ row: '["2026-06"]', column: 'Lamps', was: '1300', is: '1350.00' }])
    const [event] = await t.w.t.store.inArea('finance', async () => t.w.sql`select actor_id, details from area_events where type = 'conversation.sheet_changed' and details->>'conversation' = ${first.sent.conversation}`)
    expect(event).toMatchObject({ details: { sheet: 1, version: 2, from: 1, person: MIA.id } })
  })

  test('over somebody else\'s newer version is not kept, and says which one is the newest', async () => {
    const { sent } = await withChart()
    const change = (from: number, newest: number, is: string) => t.talks.changeSheet('finance', MIA.id, sent.conversation, 1, { from, newest, cells: [{ line: 0, column: 2, is }] })
    saved(await change(1, 1, '1'))
    expect(await change(1, 1, '2')).toMatchObject({ kind: 'refused', reason: 'sheet_changed', newest: 2 })
    expect((await sheet(sent)).versions).toHaveLength(2)
    // whoever keeps theirs all the same makes the next version, and the other one stays
    expect(saved(await change(1, 2, '2'))).toEqual({ sheet: 1, version: 3, isNew: true })
  })

  test('nothing changed makes no version, and an older one can become the newest again', async () => {
    const { sent } = await withChart()
    const change = (more: Partial<Parameters<typeof t.talks.changeSheet>[4]>) => t.talks.changeSheet('finance', MIA.id, sent.conversation, 1, { from: 1, newest: 1, ...more })
    expect(saved(await change({}))).toEqual({ sheet: 1, version: 1, isNew: false })
    expect(saved(await change({ cells: [{ line: 0, column: 1, is: '1.200,5' }], title: ' Turnover by month ' }))).toEqual({ sheet: 1, version: 1, isNew: false })
    expect(saved(await change({ title: 'Better' }))).toMatchObject({ version: 2, isNew: true })
    expect(saved(await change({ from: 1, newest: 2 }))).toMatchObject({ version: 3, isNew: true })
    expect(await sheet(sent)).toMatchObject({ title: 'Turnover by month', basedOn: 1, by: 'person' })
  })

  test('says what cannot stand there: which cell, and why', async () => {
    const { sent } = await withChart()
    const change = (more: object, number = 1, from = 1) => t.talks.changeSheet('finance', MIA.id, sent.conversation, number, { from, newest: 1, ...more })
    expect(await change({ cells: [{ line: 0, column: 0, is: '2026-07' }, { line: 0, column: 1, is: 'many' }] })).toMatchObject({ reason: 'sheet_wrong', cell: { line: 0, column: 1, why: 'number' } })
    expect(await change({ text: 'x' })).toMatchObject({ reason: 'sheet_wrong' })
    expect(await change({}, 2)).toMatchObject({ reason: 'no_such_sheet' })
    expect(await change({}, 1, 9)).toMatchObject({ reason: 'no_such_sheet' })
    expect(await t.talks.changeSheet('finance', TOM.id, sent.conversation, 1, { from: 1, newest: 1, title: 'Mine' })).toMatchObject({ reason: 'no_such_conversation' })
    await t.talks.end('finance', MIA.id, sent.conversation)
    expect(await change({ title: 'Late' })).toMatchObject({ reason: 'ended' })
    expect((await sheet(sent)).versions).toHaveLength(1)
  })
})

describe('texts', () => {
  const PAGE = '<!doctype html><title>Plan</title><style>h1{color:teal}</style><h1 onclick="steal()">Plan</h1><script>fetch("https://evil.example")</script><img src="https://evil.example/x.png"><p>For May</p>'
  test('a page comes without its program and what it wanted from outside, and the agent hears what was taken out', async () => {
    const { sent, told } = await ask(null, 'A page', [{ calls: [show({ kind: 'page', title: 'Plan', text: PAGE })] }, 'Here.'])
    const { content } = await sheet(sent)
    expect(content).toMatchObject({ kind: 'page' })
    expect((content as Extract<SheetContent, { kind: 'page' }>).html).not.toMatch(/script|onclick|evil/)
    expect(told[0]).toContain('This was taken out of it')
    expect(told[0]).toContain('script')
  })

  test('a document is changed by parts of its text, and a part that is not there or there twice changes nothing', async () => {
    const edit = (...edits: Array<[string, string]>) => ({ calls: [show({ sheet: 1, edits: edits.map(([find, replace]) => ({ find, replace })) })] })
    const { sent, told } = await ask(null, 'A letter', [
      { calls: [show({ kind: 'document', title: 'Letter', text: '# Dear Ada\n\nWe send you 5 lamps. We thank you.' })] }, edit(['Dear Bo', 'x']), edit(['We', 'You']), edit(['5 lamps', '**6 lamps**'], ['Dear Ada', 'Dear Ms Ada']), 'Good.',
    ])
    expect(told.slice(1, 3)).toEqual([expect.stringContaining('does not stand in the sheet: "Dear Bo"'), expect.stringContaining('several times: "We"')])
    expect(await sheet(sent)).toMatchObject({ version: 2, content: { text: '# Dear Ms Ada\n\nWe send you **6 lamps**. We thank you.' } })
  })

  test('a diagram that cannot be drawn is told once, and is shown with its text when it cannot be drawn again', async () => {
    const diagram = (text: string, more: JsonObject = {}) => ({ calls: [show({ kind: 'diagram', title: 'Way', text, ...more })] })
    const { sent, told } = await ask(null, 'A diagram', [diagram('graph TD\n  A[Order --> B'), diagram('graph TD\n  A[Order --> B{'), { calls: [show({ sheet: 1, text: 'graph TD\n  A[Order] --> B[Parcel]' })] }, 'Good.'])
    expect(told[0]).toContain('The diagram could not be drawn.')
    expect(told[0]).toContain('Repair its text')
    expect(told[1]).toContain('so the person sees its text and why')
    expect((await sheet(sent, 1, 1)).content).toMatchObject({ kind: 'diagram', drawn: null, problem: expect.any(String), text: expect.stringContaining('A[Order --> B{') })
    expect((await sheet(sent, 1, 2)).content).toMatchObject({ drawn: expect.stringContaining('<svg'), problem: null })
  })

  test('a picture that lies with the conversation, and none that does not', async () => {
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const [mine, others] = [await t.handIn(PNG, { name: 'shelf.png' }), await t.handIn(PNG, { name: 'other.png', person: TOM.id })]
    t.says([{ calls: [show({ kind: 'picture', title: 'Shelf', file: others.id, shows: 'A shelf' })] }, { calls: [show({ kind: 'picture', title: 'Shelf', file: mine.id, shows: 'A shelf' })] }, 'There.'])
    const sent = await t.begin('Show it', { files: [mine.id] })
    const answer = await t.answer(sent)
    expect(sheetsIn(answer).map(([, state]) => state)).toEqual(['not_done', 'read'])
    expect((await sheet(sent)).content).toEqual({ kind: 'picture', file: mine.id, name: 'shelf.png', media: 'image/png', shows: 'A shelf' })
  })

  test('a picture that a step has opened with a key is shown only when agents may read it (#2169)', async () => {
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const [hidden, open] = [await t.handIn(PNG, { name: 'payslip.png' }), await t.handIn(PNG, { name: 'plan.png' })]
    await t.w.sql`update files set opened = '{}' where id = ${hidden.id}`
    await t.w.sql`update files set opened = '{"agents": true}' where id = ${open.id}`
    t.says([{ calls: [show({ kind: 'picture', title: 'Payslip', file: hidden.id, shows: 'A payslip' })] }, { calls: [show({ kind: 'picture', title: 'Plan', file: open.id, shows: 'A plan' })] }, 'There.'])
    const sent = await t.begin('Show both', { files: [hidden.id, open.id] })
    expect(sheetsIn(await t.answer(sent)).map(([, state]) => state)).toEqual(['not_done', 'read'])
    expect((await sheet(sent)).content).toMatchObject({ file: open.id })
  })
})

describe('what the area hides', () => {
  const CARD = '4111111111111111'
  test('stands in a sheet as its sign, for the agent too, and a value that the person has written is read by them alone', async () => {
    const { sent, told } = await ask(null, `Write down that the card is ${CARD}`, [(request) => ({ calls: [show({ kind: 'document', title: 'Note', text: `The card is ${/\[card [^\]]*\]/.exec(lastSaid(request))![0]}` })] }), { calls: [{ name: 'read-sheet', input: { sheet: 1 } }] }, 'Done.'])
    expect(told[1]).toMatch(/The card is \[card /)
    expect((await sheet(sent)).content).toMatchObject({ text: `The card is ${CARD}` })
    const other = await t.talks.sheetFor('finance', { kind: 'person', id: 'olga' }, sent.conversation, 1)
    expect((other!.content as { text: string }).text).toMatch(/The card is \[card /)
    // a new one that they type by hand is their own word too
    const NEXT = '5500000000000004'
    saved(await t.talks.changeSheet('finance', MIA.id, sent.conversation, 1, { from: 1, newest: 1, text: `The card is ${CARD}, or ${NEXT}` }))
    expect((await sheet(sent)).content).toMatchObject({ text: `The card is ${CARD}, or ${NEXT}` })
    expect((await t.talks.sheetFor('finance', { kind: 'person', id: 'olga' }, sent.conversation, 1))!.content).toMatchObject({ text: expect.stringMatching(/^The card is \[card [^\]]*\], or \[card [^\]]*\]$/) })
    expect(await placesWith(t, CARD)).toEqual([])
    expect(await placesWith(t, NEXT)).toEqual([])
    // and sending back what they have read changes nothing
    expect(saved(await t.talks.changeSheet('finance', MIA.id, sent.conversation, 1, { from: 2, newest: 2, text: `The card is ${CARD}, or ${NEXT}` }))).toMatchObject({ version: 2, isNew: false })
  })

  test('a table from a system keeps the signs, and a filter over what the person reads finds the right lines', async () => {
    system = () => [{ month: '2026-05', product: CARD, amount: '5' }, { month: '2026-06', product: 'Lamps', amount: '6' }] as Json
    const sees: ScriptedAnswer = { calls: [show({ kind: 'table', title: 'T', data: [{ source: 1, columns: [{ title: 'Month', field: 'month' }, { title: 'Product', field: 'product' }, { title: 'Amount', field: 'amount' }] }] })] }
    const first = await ask(null, `Look for ${CARD}`, [{ calls: [read('2026-05', '2026-06')] }, sees, 'Here.'])
    // the made-up gateway gives the answer as the system wrote it, so the checks of the sheet itself hide the value
    expect(dataOf((await sheet(first.sent)).content).rows).toEqual([['2026-05', CARD, '5'], ['2026-06', 'Lamps', '6']])
    const next = await ask(first.sent, 'Which one?', [{ calls: [{ name: 'read-sheet', input: { sheet: 1, seen: true } }] }, 'That one.'], { sheet: { sheet: 1, version: 1, view: { search: '11111111' } } })
    expect(lastSaid(next.model.requests[0]!)).toContain('sees 1 of these lines')
    expect(next.told[0]).toMatch(/Lines 1 to 1 of 1:\n.*\n\["2026-05","\[card [^\]]*\]","5"\]/)
  })

  test('what may not go to a person at all keeps the sheet away, and says so to the agent', async () => {
    t.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_system: { ...DEFAULT_CONTENT_POLICY.places.to_system, card: 'refuse' } } }
    const { told, sent } = await ask(null, 'A note', [{ calls: [show({ kind: 'document', title: 'Note', text: `Card ${CARD}` })] }, 'It could not be shown.'])
    expect(told[0]).toStartWith('Nothing was put beside the chat.')
    expect(await t.talks.sheetsOf('finance', MIA.id, sent.conversation)).toEqual([])
  })
})

test('nothing of a sheet lies in the clear in the database, and all of it goes with the conversation, also what is large', async () => {
  const { sent } = await ask(null, 'A letter', [{ calls: [show({ kind: 'document', title: 'Marigold plan', text: `Marigold ${'x '.repeat(80_000)}` })] }, 'Here.'])
  expect(((await sheet(sent)).content as { text: string }).text).toHaveLength(160_009)
  // the steps of the engine hold what a tool has told, as with every tool, until the run is over for some time. Nothing else does
  expect(await placesWith(t, 'Marigold')).toEqual(['agent_engine_dbos.operation_outputs'])
  expect(await t.talks.remove('finance', MIA.id, sent.conversation)).toBe(true)
  expect(await t.talks.sheet('finance', MIA.id, sent.conversation, 1)).toBeNull()
  expect((await t.w.sql`select 1 from conversation_sheets where conversation_id = ${sent.conversation}`).length).toBe(0)
})

test('an answer that others read too makes and sees only what is for all of them', async () => {
  const first = await withChart()
  const all = await ask(first.sent, 'And for the channel', [{ calls: [{ name: 'read-sheet', input: { sheet: 1 } }] }, { calls: [show({ kind: 'document', title: 'For all', text: 'Hello all' })] }, 'Here.'], { seenBy: 'everyone' })
  const heads = (await t.w.sql`select number, is_for_all from conversation_sheets where conversation_id = ${first.sent.conversation} order by number`).map((row: { number: number; is_for_all: boolean }) => [row.number, row.is_for_all])
  // a message of the Console is answered in the name of the person, and may rest on what only they may see
  expect(heads).toEqual([[1, false], [2, true]])
  expect(all.told[0]).toContain('There is no sheet 1.')
  expect(lastSaid(all.model.requests[0]!)).not.toContain('beside the chat')
  const again = await ask(first.sent, 'For me', ['Both.'])
  expect(lastSaid(again.model.requests[0]!)).toContain('1. "Turnover by month"')
  expect(lastSaid(again.model.requests[0]!)).toContain('2. "For all"')
})

test('a restart in the middle makes nothing twice', async () => {
  const script: ScriptedAnswer[] = [{ calls: [read('2026-05', '2026-07')] }, { calls: [CHART] }, 'There it is.']
  let lasts = 0
  t.says(async (_request, place, signal) => {
    if (place < 2 || ++lasts > 1) return script[place]!
    return new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('gone')), { once: true }))
  })
  const sent = await t.begin('A chart')
  await t.w.until(() => lasts === 1)
  await t.w.restart()
  const answer = await t.answer(sent)
  expect(textOf(answer)).toBe('There it is.')
  expect(sheetsIn(answer)).toEqual([['Turnover by month', 'read', { sheet: 1, version: 1 }]])
  expect((await sheet(sent)).versions).toHaveLength(1)
  expect(await madeIn(sent.runId)).toEqual([[1, 1, 'chart', null]])
})

test('an agent whose file does not say it has neither the tools nor the rules, and the model gets the same bytes as before', async () => {
  await t.activate((agent) => agent.replace(/^  sheets:.*\n/m, ''), TURNOVER)
  try {
    const { model } = await ask(null, 'Hello', ['Hi.'])
    expect(model.requests[0]!.tools.map(({ name }) => name)).toEqual(['list-turnover'])
    expect(JSON.stringify(model.requests[0])).not.toMatch(/# Beside the chat|show-sheet|read-sheet/)
  } finally {
    await t.activate(undefined, TURNOVER)
  }
})
