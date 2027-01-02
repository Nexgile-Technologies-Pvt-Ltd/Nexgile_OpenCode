/** USE-8: another AI tool looks into the company map and asks the systems behind it, each call as the person whose sign-in it is. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { MAP_MCP_TOOL_NAMES, MAP_ROWS_NOTE, MAP_SAID_NOTE } from '@nexgile/platform-client/company-map-mcp-tools'
import { BY_REGION, CUSTOMERS, euros, INVOICES, ONE_SOURCE, openTurnover, regionOf, TURNOVER_OF_OPEN } from '../../../company-map/across/__tests__/across-world.ts'
import { mapWorld, type MapWorld, type SignIn, type Used } from './map-world.ts'

let a: MapWorld
let eddie: SignIn
beforeAll(async () => { a = await mapWorld(); eddie = await a.signIn(a.editor) }, 120_000)
afterAll(() => a?.close(), 60_000)

describe('looking', () => {
  test('the five tools are in the list, and the server says what they are for', async () => {
    expect((await a.tools(eddie)).filter((name) => (MAP_MCP_TOOL_NAMES as string[]).includes(name))).toEqual([...MAP_MCP_TOOL_NAMES])
    const { body } = await a.mcp(eddie, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'desk', version: '1' } } })
    expect(body.result.instructions).toContain('company_map_search')
  })
  test('a search finds what people call a thing, and says that it is approved, by which version, and that it is data', async () => {
    const { answer, text } = await a.use(eddie, 'company_map_search', { query: 'turnover of a customer' })
    expect(answer.entries.map(({ entry }) => entry).slice(0, 2).sort()).toEqual(['number/turnover', 'thing/customer'])
    expect(answer).toMatchObject({ organisation: a.x.c.orgA.slug, note: MAP_SAID_NOTE, version: { at: expect.any(String) } })
    expect(text).toContain('Turnover (number/turnover)')
    expect(text).toContain(MAP_SAID_NOTE)
    expect(text).toContain('data_ask')
  })
  test('nothing that fits is said as that, with what to do', async () => {
    const { answer, text } = await a.use(eddie, 'company_map_search', { query: 'zeppelin' })
    expect(answer.entries).toEqual([])
    expect(text).toContain('do not guess')
  })
  test('entries are read in full, with the tables and the rules of a question, and never with who wrote them', async () => {
    const { answer, text } = await a.use(eddie, 'company_map_read', { entries: ['number/turnover', 'object/nothing', 'number/turnover'] })
    expect(answer.entries.map(({ entry }) => entry)).toEqual(['number/turnover'])
    expect(answer.entries[0]).toMatchObject({ title: 'Turnover', says: { formula: 'sum(amount)', unit: 'EUR' }, approvedAt: expect.any(String) })
    expect(Object.keys(answer.entries[0]!.says)).not.toContain('source')
    expect(answer.notFound).toEqual(['object/nothing'])
    expect(answer.ask?.tables).toContain('invoice')
    expect(text).toContain('How to ask with data_ask.')
    expect(text).not.toContain('run_query')
  })
})

describe('asking', () => {
  test('a question over two systems gives the value with its unit, what it goes by, and the version', async () => {
    const { answer, text, told } = await a.use(eddie, 'data_ask', { question: TURNOVER_OF_OPEN, title: 'Turnover of customers with an open complaint' }, { progressToken: 'p' })
    expect(answer.rows).toEqual([[openTurnover()]])
    expect(answer).toMatchObject({ columns: [{ name: 'turnover', unit: 'EUR' }], of: { rows: 1, isCut: false }, page: null, note: MAP_ROWS_NOTE, version: { at: expect.any(String) } })
    expect([...answer.sources].sort()).toEqual(['CRM', 'ERP'])
    expect(answer.uses.map(({ entry }) => entry)).toContain('object/invoice')
    expect(text).toContain('turnover is in EUR')
    expect(text).toContain(MAP_ROWS_NOTE)
    expect(text.split('\n')[1]).toContain('1 row')
    expect(told.length).toBeGreaterThan(0)
    expect(told.join(' ')).toContain('being asked')
  })
  test('the number of the company as it was approved is named as one, and what a tool adds up by itself is none', async () => {
    const { answer, text } = await a.use(eddie, 'data_ask', { question: 'select turnover from invoice' })
    expect(answer.columns).toEqual([{ name: 'Turnover', kind: 'decimal', unit: 'EUR', number: 'number/turnover' }])
    expect(text).toContain('Checked: Turnover is number/turnover, as the company approved it.')
    expect((await a.use(eddie, 'data_ask', { question: 'select sum(amount) as turnover from invoice' })).answer.columns[0]).toMatchObject({ number: null })
  })
  test('how it was worked out: each step, each system, and what the entries said', async () => {
    const { answer: { question } } = await a.use(eddie, 'data_ask', { question: TURNOVER_OF_OPEN })
    const { answer, text } = await a.use(eddie, 'data_explain', { question })
    expect(answer).toMatchObject({ question, asked: TURNOVER_OF_OPEN, state: 'ok', why: null, rows: 1 })
    expect(answer.steps.join('\n')).toContain('CRM answered')
    expect(answer.steps.at(-1)).toContain('No model added up anything')
    expect(answer.uses.every(({ changedSince }) => !changedSince)).toBe(true)
    expect(text).not.toContain(openTurnover())
  })
  test('what the question cannot be is said with what to do, and a name that is not in the map too', async () => {
    const wrong = await a.refused(eddie, 'data_ask', { question: 'select * from nowhere' })
    expect(wrong.code).toBe('invalid_input')
    expect(wrong.message).toContain('twice at most')
    expect((await a.refused(eddie, 'data_ask', { question: 'delete from invoice' })).code).toBe('invalid_input')
  })
  test('an answer over several pages: all rows once, in their order, and the pages are of one answer', async () => {
    const question = 'select no, amount from invoice order by amount desc limit 130'
    const rows: unknown[] = []
    let page: string | null = null
    let pages = 0
    do {
      const { answer }: Used<'data_ask'> = await a.use(eddie, 'data_ask', { question, rows: 50, ...(page ? { page } : {}) })
      rows.push(...answer.rows)
      expect(answer.of).toEqual({ rows: 130, isCut: false })
      page = answer.page
      pages += 1
    } while (page !== null && pages < 9)
    const want = INVOICES.toSorted((one, two) => two.cents - one.cents).slice(0, 130).map(({ no, cents }) => [String(no), euros(cents)])
    expect([pages, rows.length]).toEqual([3, 130])
    expect(rows).toEqual(want)
  })
  test('pages without an order in the question do not repeat and do not lose a row', async () => {
    const question = 'select account_no, region from account'
    const seen: string[] = []
    let page: string | null = null
    do {
      const { answer }: Used<'data_ask'> = await a.use(eddie, 'data_ask', { question, rows: 150, ...(page ? { page } : {}) })
      seen.push(...answer.rows.map(([no]) => no!))
      page = answer.page
    } while (page !== null && seen.length < 2_000)
    expect([seen.length, new Set(seen).size]).toEqual([CUSTOMERS, CUSTOMERS])
  })
  test('a page that was made up, one of another question, and one after the systems changed are refused', async () => {
    const question = 'select no from invoice order by no limit 60'
    const { answer: { page } } = await a.use(eddie, 'data_ask', { question })
    expect((await a.refused(eddie, 'data_ask', { question, page: '50-nothing' })).code).toBe('invalid_input')
    expect((await a.refused(eddie, 'data_ask', { question: 'select no from invoice order by no limit 61', page: page! })).code).toBe('conflict')
    expect((await a.refused(eddie, 'data_ask', { question, page: page!.replace('50-', '60-') })).code).toBe('invalid_input')
    await a.erpShop.admin.query('update sales.invoices set no = 100000 where no = 5')
    try {
      const { code, message } = await a.refused(eddie, 'data_ask', { question, page: page! })
      expect([code, message]).toEqual(['conflict', expect.stringContaining('do not put the two together')])
    } finally {
      await a.erpShop.admin.query('update sales.invoices set no = 5 where no = 100000')
    }
  })
  test('more rows than a question gives are said to be cut, and nobody may count them', async () => {
    const { answer, text } = await a.use(eddie, 'data_ask', { question: 'select no from invoice', rows: 5 })
    // one less than the limit of the connection, because one more says whether there are others
    expect(answer.of).toEqual({ rows: 999, isCut: true })
    expect(answer.say[0]).toContain('Do not count or add up these')
    expect(text).toContain('The first 999 rows, and there are more')
  })
  test('a region that looks like an end of text stays a value', async () => {
    const { answer } = await a.use(eddie, 'data_ask', { question: BY_REGION })
    expect(answer.rows.map(([region]) => region).sort()).toEqual([regionOf(1), regionOf(2)].sort())
  })
  test('each question is on the record of its person, and the call names it', async () => {
    const { answer: { question } } = await a.use(eddie, 'data_ask', { question: ONE_SOURCE })
    expect((await a.record(question))?.person.id).toBe(a.editor.userId)
    expect((await a.calls('data_ask')).at(-1)).toMatchObject({ outcome: 'success', target: question })
  })
})
