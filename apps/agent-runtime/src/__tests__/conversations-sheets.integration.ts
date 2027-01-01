/**
 * Charts, tables, documents and pages beside a conversation (TLK-1), over HTTP: the example "turnover" in the whole program, with the real gateway, record, checks and
 * engine. Its finance system and its model are made up. What a sheet can hold is tested in packages/agent-spec/src/sheets, and how one comes about in
 * packages/agent-runtime/src/conversations; here stands who sees what, what a browser gets, and what becomes of a sheet when the conversation goes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readWorkbook } from '@nexgile/file-readers/xlsx-sheets'
import { talksIn } from '../conversations-part.ts'
import type { Program } from '../program.ts'
import { HelpdeskWorld, type Says, type Talker, type Took } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { BY_MONTH, CHART, inTurn, reads, shows, soldIn2026, turnoverIn, turnoverTalker } from './turnover-world.ts'

setDefaultTimeout(90_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let [mia, tom, olga, aldo, rita, grace]: Talker[] = []

beforeAll(async () => {
  world.turnover = soldIn2026()
  t = await createInstallation((text) => world.settings(text).replace('  finance:\n', '  finance:\n    conversations: { textsFor: [builder] }\n'))
  program = await t.start({ fetch: world.fetch })
  await turnoverIn(program)
  const talker = (name: string, roles: string[], area?: string) => turnoverTalker(() => program, name, roles, area)
  ;[mia, tom, olga, aldo, rita, grace] = await Promise.all([talker('Mia', ['employee']), talker('Tom', ['employee']), talker('Olga', ['operator']), talker('Aldo', ['auditor']), talker('Rita', ['builder']), talker('Grace', ['administrator', 'builder'], 'sales')])
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => { world.script = () => 'Good morning.' })

/** One message with these answers of the model, and the answer to it. */
async function asks(who: Talker, before: Took | null, text: string, ...says: Says[]) {
  world.script = inTurn(...says)
  const took = before ? await who.send(before, text) : await who.begin(text)
  return { took, answer: await who.answer(took, undefined, 30_000) }
}
const chart = (who = mia!) => asks(who, null, 'Make me a chart of the turnover by month', ...CHART)
const at = ({ conversation }: Pick<Took, 'conversation'>, rest = '', all = '') => `/${all}conversations/${conversation}/sheets${rest}`
const get = async (who: Talker, path: string) => (await who.ask('GET', path)).body
const cards = (answer: any): any[] => answer.parts.filter(({ sheet }: { sheet?: unknown }) => sheet).map(({ title, state, sheet }: any) => [title, state, sheet])

describe('a chart', () => {
  test('stands with the answer, and the page gets its numbers, where they come from, and its versions', async () => {
    const { took, answer } = await chart()
    expect(cards(answer)).toEqual([['Turnover by month', 'read', { sheet: 1, version: 1 }]])
    expect((await get(mia!, at(took))).sheets).toMatchObject([{ sheet: 1, version: 1, versions: 1, title: 'Turnover by month', kind: 'chart', by: 'agent', form: 'columns', lines: 3, columns: [{ title: 'Month' }, { title: 'Lamps', unit: 'EUR' }, { title: 'Bulbs', unit: 'EUR' }] }])
    const { content, versions } = await get(mia!, at(took, '/1'))
    expect(versions).toHaveLength(1)
    // exactly the numbers of the finance system
    expect(content.data.rows).toEqual([['2026-01', '42100.00', '31050.00'], ['2026-02', '48300.50', '33200.00'], ['2026-03', '45000.00', '38400.00']])
    const [source] = content.data.sources
    expect(source).toMatchObject({ title: 'List the turnover: 2026-01, 2026-03', place: 'Ledgerly, the finance system' })
    expect(answer.parts.find(({ kind }: { kind: string }) => kind === 'source')).toMatchObject({ number: 1, receipt: source.receipt })
  })

  test('is told while the answer is made, with its title', async () => {
    const { took } = await chart()
    const { events } = await get(mia!, `/conversations/${took.conversation}/events?as=list&after=0`)
    const ended = events.filter((one: any) => one.type === 'tool.ended' && one.tool.kind === 'sheet')
    expect(ended).toMatchObject([{ title: 'Turnover by month', state: 'done', sheet: { sheet: 1, version: 1 } }])
  })

  test('two changes in words, back to the second version, and a change of that makes the fourth from the second', async () => {
    const { took } = await chart()
    await asks(mia!, took, 'Make the bars blue and add April', reads('2026-04', '2026-04'), shows({ sheet: 1, add: true, data: [{ source: 2, ...BY_MONTH }], chart: { colours: { Lamps: 'blue' } } }), 'Done.')
    await asks(mia!, took, 'As a line', shows({ sheet: 1, chart: { form: 'line' } }), 'Done.')
    // the person has the second one open while they write
    world.script = inTurn(shows({ sheet: 1, chart: { stacked: true } }), 'Done.')
    const sent = (await mia!.ask('POST', `/conversations/${took.conversation}/messages`, { text: 'Put them on top of each other', sheet: { sheet: 1, version: 2 } })).body
    expect(cards(await mia!.answer({ ...took, turn: sent.turn }, undefined, 30_000))).toEqual([['Turnover by month', 'read', { sheet: 1, version: 4 }]])
    const { versions, content } = await get(mia!, at(took, '/1'))
    expect(versions.map(({ version, basedOn, form }: any) => [version, basedOn, form])).toEqual([[1, null, 'columns'], [2, 1, 'columns'], [3, 2, 'line'], [4, 2, 'columns']])
    // the bulbs have the colour that they had in the first version
    expect(content.chart).toEqual({ form: 'columns', isStacked: true, colours: { Lamps: 'blue', Bulbs: 'orange' } })
    expect(content.data.rows).toHaveLength(4)
    expect((await get(mia!, at(took, '/1?version=3'))).content.chart.form).toBe('line')
  })
})

describe('changed by hand', () => {
  test('is the next version for the same request however often it comes, and somebody who is late is told', async () => {
    const { took } = await chart()
    const save = (body: object, key?: string) => mia!.ask('POST', at(took, '/1/versions'), body, key === undefined ? {} : { 'idempotency-key': key })
    const change = { from: 1, newest: 1, cells: [{ line: 0, column: 1, is: '42.100,75' }] }
    expect(await save(change, 'once')).toMatchObject({ status: 201, body: { sheet: 1, version: 2 } })
    expect(await save(change, 'once')).toMatchObject({ status: 200, body: { sheet: 1, version: 2 } })
    expect(await save({ ...change, cells: [{ line: 0, column: 1, is: '1' }] })).toMatchObject({ status: 409, body: { error: { reason: 'sheet_changed' } } })
    expect(await save({ from: 2, newest: 2, cells: [{ line: 1, column: 2, is: 'many' }] })).toMatchObject({ status: 400, body: { error: { reason: 'sheet_wrong', fields: [{ field: 'cells.1.2', code: 'number' }] } } })
    expect(await save({ from: 2, newest: 2, text: 'x', cells: [] })).toMatchObject({ status: 400 })
    expect(await save({ from: 2, newest: 2, title: 'x'.repeat(201) })).toMatchObject({ status: 400 })
    expect((await get(mia!, at(took, '/1'))).content.data).toMatchObject({ byHand: [{ column: 'Lamps', was: '42100.00', is: '42100.75' }] })
    // the agent hears of it with the next message
    world.heard.length = 0
    await asks(mia!, took, 'What did I change?', 'January.')
    expect(world.heard[0]!.asked.at(-1)).toContain('which the person has made by hand')
  })
})

describe('who may see it', () => {
  test('the person alone, and by the settings of the area somebody who may read what is said, which stands in the record', async () => {
    const { took } = await chart()
    const paths = ['', '/1', '/1/versions/1/file?as=xlsx']
    for (const who of [tom!, olga!, aldo!, rita!]) for (const path of paths) expect([path, (await who.ask('GET', at(took, path))).status]).toEqual([path, 404])
    expect((await tom!.ask('POST', at(took, '/1/versions'), { from: 1, newest: 1, title: 'Mine' })).status).toBe(404)
    for (const who of [mia!, tom!, olga!, aldo!]) for (const path of paths) expect([path, (await who.ask('GET', at(took, path, 'all-'))).status]).toEqual([path, 403])
    const before = (await t.owner`select count(*)::int as n from area_events where type = 'conversation.read'`)[0]!.n
    expect((await rita!.ask('GET', at(took, '/1', 'all-'))).body.content.data.rows).toHaveLength(3)
    expect((await rita!.ask('GET', at(took, '', 'all-'))).body.sheets).toHaveLength(1)
    const looks = await t.owner`select details from area_events where type = 'conversation.read' and details->>'conversation' = ${took.conversation} order by number`
    expect([looks.length, before + 2]).toEqual([2, (await t.owner`select count(*)::int as n from area_events where type = 'conversation.read'`)[0]!.n])
    // nobody changes the sheet of somebody else, also not whoever may read it
    expect((await rita!.ask('POST', at(took, '/1/versions', 'all-'), { from: 1, newest: 1, title: 'Mine' })).status).toBe(404)
  })

  test('in another area there is nothing at any of these addresses', async () => {
    const { took } = await chart()
    for (const all of ['', 'all-']) for (const path of ['', '/1', '/1/versions/1/shown', '/1/versions/1/file?as=xlsx']) expect((await grace!.ask('GET', at(took, path, all))).status).toBe(all === '' ? 404 : 403)
    const { status, body } = await grace!.ask('GET', at({ conversation: 'there-is-none' }))
    expect([status, JSON.stringify(body)]).toEqual([404, expect.not.stringContaining('Turnover')])
  })
})

describe('a page', () => {
  const PAGE = '<!doctype html><title>Plan</title><style>h1{color:teal}@import "https://evil.example/a.css"</style><h1 onclick="steal()">Plan</h1><script>fetch("/api/v1/me")</script><form action="/x"><input></form><img src="https://evil.example/x.png"><p>May</p>'
  const raw = async (who: Talker, path: string, headers: Record<string, string> = {}) => fetch(`${program.url}/api/v1/areas/finance${path}`, { headers: { ...who.who.headers, ...headers } })

  test('comes closed and clean, and only a frame shows it', async () => {
    const { took } = await asks(mia!, null, 'A page', shows({ kind: 'page', title: 'Plan', text: PAGE }), 'Here.')
    const shown = await raw(mia!, at(took, '/1/versions/1/shown'), { 'sec-fetch-dest': 'iframe' })
    expect([shown.status, shown.headers.get('content-type'), shown.headers.get('content-disposition')]).toEqual([200, 'text/html; charset=utf-8', null])
    const policy = shown.headers.get('content-security-policy')!
    for (const part of ['sandbox;', "default-src 'none'", "script-src 'none'", "connect-src 'none'", "form-action 'none'", "frame-ancestors 'self'"]) expect(policy).toContain(part)
    expect(policy).not.toMatch(/sandbox [^;]|allow-/)
    const html = await shown.text()
    expect(html).toContain('<p>May</p>')
    expect(html).not.toMatch(/script|onclick|evil|<form|<input/i)
    const alone = await raw(mia!, at(took, '/1/versions/1/shown'), { 'sec-fetch-dest': 'document' })
    expect([alone.headers.get('content-type'), alone.headers.get('content-disposition')]).toEqual(['application/octet-stream', expect.stringContaining('attachment; filename="Plan.html"')])
    expect((await get(mia!, at(took, '/1'))).content.refused.map(({ what }: { what: string }) => what)).toEqual(expect.arrayContaining(['script', 'form', 'address', 'style']))
    expect((await raw(mia!, at(took, '/1/versions/2/shown'))).status).toBe(404)
    expect((await raw(mia!, at(took, '/1/versions/1/file?as=docx'))).status).toBe(400)
  })
})

describe('as a file', () => {
  const cellsOf = (bytes: Uint8Array): string[][] => readWorkbook(bytes).sheets[0]!.rows.map(({ cells }) => cells.map(({ text }) => text))
  const file = async (path: string) => {
    const answer = await fetch(`${program.url}/api/v1/areas/finance${path}`, { headers: mia!.who.headers })
    return { status: answer.status, type: answer.headers.get('content-type'), name: answer.headers.get('content-disposition'), bytes: new Uint8Array(await answer.arrayBuffer()) }
  }
  test('the numbers of a chart are a workbook, also only the lines that the person sees', async () => {
    const { took } = await chart()
    const whole = await file(at(took, '/1/versions/1/file?as=xlsx'))
    expect([whole.status, whole.type, whole.name]).toEqual([200, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', expect.stringContaining('Turnover by month.xlsx')])
    expect(cellsOf(whole.bytes)).toEqual([['Month', 'Lamps (EUR)', 'Bulbs (EUR)'], ['2026-01', '42100', '31050'], ['2026-02', '48300.5', '33200'], ['2026-03', '45000', '38400']])
    const seen = await file(at(took, `/1/versions/1/file?as=xlsx&view=${encodeURIComponent(JSON.stringify({ where: [{ column: 'Lamps', from: '43000' }], sort: { column: 'Lamps', down: true } }))}`))
    expect(cellsOf(seen.bytes).map(([month]) => month)).toEqual(['Month', '2026-02', '2026-03'])
    expect((await file(at(took, '/1/versions/1/file?as=xlsx&view=nonsense'))).status).toBe(400)
  })

  test('a document is a file of Word, and a PDF', async () => {
    const { took } = await asks(mia!, null, 'A letter', shows({ kind: 'document', title: 'Letter: to <b>Ädam</b>', text: '# Dear Ada\n\nWe have sold **5 lamps** {{and}} more.\n\n| Part | Price |\n| - | - |\n| Bolt | 2.10 |' }), 'Here.')
    const [word, pdf] = await Promise.all([file(at(took, '/1/versions/1/file?as=docx')), file(at(took, '/1/versions/1/file?as=pdf&language=de'))])
    expect([word!.status, word!.bytes.subarray(0, 2)]).toEqual([200, new TextEncoder().encode('PK')])
    expect(word!.name).toContain('Letter-%20to%20-b-%C3%84dam')
    // a machine without LibreOffice says so
    if (pdf!.status === 200) expect(new TextDecoder().decode(pdf!.bytes.subarray(0, 5))).toBe('%PDF-')
    else expect([pdf!.status, new TextDecoder().decode(pdf!.bytes)]).toEqual([409, expect.stringContaining('no_printer')])
  })
})

test('in a chat program stands a link to it, which opens the version of that answer', async () => {
  const { took } = await chart()
  const { answer } = await asks(mia!, took, 'As a line, and then as an area', shows({ sheet: 1, chart: { form: 'line' } }), shows({ sheet: 1, chart: { form: 'area' } }), 'Done.')
  const { conversations, files, settings } = program.runtime
  const chats = talksIn(settings, conversations, files)
  const beside = async (turn: number) => {
    const said = await chats.turn('finance', { conversation: took.conversation, turn: String(turn) })
    return said.kind === 'done' ? said.answer.beside : said.kind
  }
  const address = `${settings.address.origin}${settings.address.path}/work/finance/chat/${took.conversation}`
  expect(await beside(took.turn)).toEqual([{ title: 'Turnover by month', link: `${address}?sheet=1&version=1` }])
  // changed twice for one answer: what it means is the last one
  expect(await beside(answer.turn)).toEqual([{ title: 'Turnover by month', link: `${address}?sheet=1&version=3` }])
  const { took: without } = await asks(mia!, null, 'Good morning', 'Good morning.')
  expect((await chats.turn('finance', { conversation: without.conversation, turn: String(without.turn) }) as { answer: object }).answer).not.toHaveProperty('beside')
})

test('goes along with the conversation as a file, and is gone with it', async () => {
  const { took } = await chart()
  await asks(mia!, took, 'As a line', shows({ sheet: 1, chart: { form: 'line' } }), 'Done.')
  const taken = await get(mia!, `/conversations/${took.conversation}/export`)
  expect(taken.sheets.map(({ sheet, version, content }: any) => [sheet, version, content.chart.form])).toEqual([[1, 1, 'columns'], [1, 2, 'line']])
  // for people: the answer names it, and at the end stands the newest version whole
  const { body: text } = await mia!.ask('GET', `/conversations/${took.conversation}/export?format=markdown&language=en`)
  expect(text).toMatch(/Beside the conversation: Turnover by month, version 1\n.*Beside the conversation: Turnover by month, version 2\n.*## Beside the conversation\n\n### Turnover by month \(chart, version 2\)/s)
  expect(text).toContain('| Month | Lamps (EUR) | Bulbs (EUR) |\n| --- | ---: | ---: |\n| 2026-01 | 42100.00 | 31050.00 |')
  expect((await mia!.ask('DELETE', `/conversations/${took.conversation}`)).status).toBe(204)
  expect((await mia!.ask('GET', at(took))).status).toBe(404)
  expect(await t.owner`select 1 from conversation_sheets where conversation_id = ${took.conversation}`).toHaveLength(0)
})
