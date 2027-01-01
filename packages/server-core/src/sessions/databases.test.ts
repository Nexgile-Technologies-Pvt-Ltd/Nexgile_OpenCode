/** The databases of the organisation in a chat (WIS-4): in whose name one is asked, what the agent hears, the file with the rows, and a Stop. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type AgentAcrossAnswer, type AgentMap, cardOf } from '@nexgile/shared/databases'
import { setDatabasesHost } from '@nexgile/shared/databases/offered'
import { createManagedSession, SessionManager } from './SessionManager.ts'
import { type AcrossAsked, type AcrossQuestion, answerDatabases, type CompanyMapLook, type DatabaseAsked, type DatabaseNoteProposal, type DatabaseNoteProposed, type DatabaseQuestion, type DatabasesHost, type DatabasesLook, type DatabasesSeen, lookForDatabases, stopDatabaseQuestions } from './session-manager/databases'
import type { ManagedSession } from './session-manager/managed-session'
import type { MapWordsAsk } from './session-manager/map-words'

const DATABASE = { name: 'sales', about: '', system: 'postgresql', state: 'ready' as const, tables: 1, readAt: null, limits: { seconds: 60, rows: 10, bytes: 1e9, dayBytes: 2e9, usedToday: 0 } }
const ORDERS = { schema: 'sales', name: 'orders', kind: 'table' as const, about: null, rows: 3, hidden: 0 }
const answer = (more: object = {}): DatabaseAsked => ({ answer: { id: '01890000-0000-7000-8000-00000000abcd', state: 'ok', reason: null, message: null, statedBytes: 1, readBytes: 1, usd: null, ms: 1, at: '2026-12-31T08:00:00.000Z', rows: { columns: [{ name: 'n', kind: 'integer' }], rows: [['42']], isCut: false, notes: [] }, tables: ['sales.orders'], notes: [], ...more } })

const PARTS = [{ source: 'crm', about: 'customer', state: 'ok' as const, rows: 2, bytes: 100, usd: null, ms: 3 }, { source: 'erp', about: 'invoice', state: 'ok' as const, rows: 9, bytes: 900, usd: 0.02, ms: 8 }]
const acrossAnswer = (more: Partial<AgentAcrossAnswer> = {}): { answer: AgentAcrossAnswer } => ({
  answer: {
    id: '01890000-0000-7000-8000-00000000acac', state: 'ok', reason: null, message: null, ms: 12, at: '2027-01-01T08:00:00.000Z', parts: PARTS, plan: ['crm gives customer.', 'erp gives invoice.', 'They are put together.'],
    uses: [{ kind: 'number', id: 'turnover', title: 'Turnover' }], mapAt: '2026-12-31T08:00:00.000Z',
    rows: { columns: [{ name: 'turnover', kind: 'decimal', unit: 'EUR' }], rows: [['1180.5']], isCut: false, facts: [], notes: [] }, ...more,
  },
})

describe('the databases in a chat', () => {
  let root: string
  let looks: string[]
  let seen: DatabasesLook[]
  let questions: DatabaseQuestion[]
  let proposals: DatabaseNoteProposal[]
  let proposed: DatabaseNoteProposed
  let sees: DatabasesSeen | 'off' | 'unreachable'
  let asks: (signal: AbortSignal) => Promise<DatabaseAsked>
  const host: DatabasesHost = {
    look: async (person) => { looks.push(person) },
    see: async (question) => { seen.push(question); return sees },
    ask: async (question, signal) => { questions.push(question); return asks(signal) },
    propose: async (note) => { proposals.push(note); return proposed },
    map: async (look) => { maps.push(look); return map },
    words: async (ask) => { wordsAsked.push(ask); return words },
    askAcross: async (question, signal) => { across.push(question); return asksAcross(signal) },
  }
  let wordsAsked: MapWordsAsk[]
  let words: Awaited<ReturnType<DatabasesHost['words']>>
  let maps: CompanyMapLook[]
  let map: AgentMap | 'off' | 'unreachable'
  let across: AcrossQuestion[]
  let asksAcross: (signal: AbortSignal) => Promise<AcrossAsked>
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'databases-'))
    looks = []
    seen = []
    questions = []
    proposals = []
    proposed = 'proposed'
    sees = { databases: [DATABASE], tables: { schemas: [{ name: 'sales', tables: 1 }], items: [{ ...ORDERS, columns: 1 }], isMore: false }, named: null }
    asks = async () => answer()
    maps = []
    wordsAsked = []
    words = { several: [], kept: false }
    map = { tables: 2, rules: 'One SELECT.', text: 'customer: who buys here', unknown: [], notes: { items: [], isMore: false }, away: [] }
    across = []
    asksAcross = async () => acrossAnswer()
  })
  afterEach(() => { rmSync(root, { recursive: true, force: true }); setDatabasesHost(null) })

  function chat(persons: Array<string | null> = ['ana'], id = 'chat'): ManagedSession {
    const managed = createManagedSession({ id, name: 'Numbers' }, { id: 'ws', name: 'WS', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    managed.turnPersons = new Set(persons)
    return managed
  }
  const files = (id = 'chat') => { const folder = join(root, 'sessions', id, 'data'); return existsSync(folder) ? readdirSync(folder).sort() : [] }

  it('are asked for the person of the turn, and never for nobody or for several', async () => {
    for (const persons of [[], [null], ['ana', 'ben'], ['ana', null]] as Array<Array<string | null>>) {
      const managed = chat(persons)
      await lookForDatabases(host, managed)
      for (const tool of ['database_list', 'database_describe', 'database_estimate', 'database_ask', 'database_notes', 'database_propose_note', 'database_answer']) expect(await answerDatabases(host, managed, tool, { database: 'sales', sql: 'select 1', question: 'q', note: 'n', term: 't', asked: 'x' })).toContain('only asked in the name of one person')
    }
    expect([looks, seen, questions, proposals]).toEqual([[], [], [], []])
    await lookForDatabases(host, chat())
    expect(looks).toEqual(['ana'])
    expect(await answerDatabases(host, chat(), 'database_list', {})).toContain('- sales (PostgreSQL)')
    expect(seen).toEqual([{ what: 'list', personId: 'ana' }])
  })

  it('hear for which chat a helper asks, and that its answer goes to a channel (ACR-5)', async () => {
    const above = chat(['ana'], 'above')
    const helper = Object.assign(chat(['ana'], 'helper'), { parentSessionId: 'above' })
    const below = Object.assign(chat(['ana'], 'below'), { parentSessionId: 'helper' })
    const all = new Map([above, helper, below].map((one) => [one.id, one]))
    const ask = async (managed: ManagedSession, of: (id: string) => ManagedSession | undefined = (id) => all.get(id)) => {
      await answerDatabases(host, managed, 'database_ask', { database: 'sales', sql: 'select 1' }, of)
      const { sessionId, chatId, from } = questions.at(-1)!
      return { sessionId, chatId, from }
    }
    expect(await ask(above)).toEqual({ sessionId: 'above', chatId: undefined, from: undefined })
    expect(await ask(helper)).toEqual({ sessionId: 'helper', chatId: 'above', from: undefined })
    expect(await ask(below)).toEqual({ sessionId: 'below', chatId: 'above', from: undefined })
    // one whose chat is gone stands for itself, and one that names itself does not run for ever
    expect(await ask(helper, () => undefined)).toEqual({ sessionId: 'helper', chatId: undefined, from: undefined })
    expect(await ask(Object.assign(chat(['ana'], 'loop'), { parentSessionId: 'loop' }), () => helper)).toMatchObject({ sessionId: 'loop' })
    // only where it came from outside of the app is said: who else is behind it the platform knows itself
    above.work = { from: ['person:ben', 'door:slack'] } as never
    expect(await ask(above)).toEqual({ sessionId: 'above', chatId: undefined, from: ['door:slack'] })
    expect(await ask(below)).toEqual({ sessionId: 'below', chatId: 'above', from: ['door:slack'] })
    // ACR-9: a program began the turn in the name of Ana, so it stands behind the people at the source. When Ana writes herself, she does not
    expect(await ask(chat(['service:ana'], 'begun'))).toEqual({ sessionId: 'begun', chatId: undefined, from: ['start:service'] })
    expect(await ask(chat(['ana'], 'begun'))).toMatchObject({ from: undefined })
  })

  it('are described by a table and by words, and one that is not there is said', async () => {
    expect(await answerDatabases(host, chat(), 'database_describe', { database: ' sales ', table: null, query: 'paid' })).toContain('- sales.orders: 1 columns, about 3 rows')
    sees = { databases: [DATABASE], tables: null, named: [{ ...ORDERS, columns: [{ name: 'id', type: 'int', about: null, shown: 'all' }] }] }
    expect(await answerDatabases(host, chat(), 'database_describe', { database: 'sales', table: 'orders' })).toContain('- id int')
    expect(seen).toEqual([{ what: 'describe', personId: 'ana', connection: 'sales', query: 'paid' }, { what: 'describe', personId: 'ana', connection: 'sales', table: 'orders' }])
    sees = { databases: [], tables: null, named: null }
    expect(await answerDatabases(host, chat(), 'database_describe', { database: 'board room' })).toContain('There is no database "board room" that this person may ask')
    expect(await answerDatabases(host, chat(), 'database_describe', {})).toContain('Say which database')
  })

  it('give the rows, and a file with all of them that a table shows', async () => {
    const text = await answerDatabases(host, chat(), 'database_ask', { database: 'sales', title: 'How  \u202emany', sql: 'select 42 as n' })
    expect(questions).toEqual([{ personId: 'ana', sessionId: 'chat', id: expect.stringMatching(/^[0-9a-f-]{36}$/) as never, connection: 'sales', title: 'How many', statement: 'select 42 as n', isEstimate: false }])
    const [, file] = files()
    // the second one is what a card is made of
    expect(files()).toEqual(['asked-00000000abcd.json', 'database-00000000abcd.json'])
    expect(text).toContain(join(root, 'sessions', 'chat', 'data', file!))
    expect(JSON.parse(readFileSync(join(root, 'sessions', 'chat', 'data', file!), 'utf8'))).toEqual({ title: 'How many', columns: [{ key: 'n', label: 'n', type: 'number' }], rows: [{ n: 42 }] })
    // an estimate reads nothing and keeps nothing
    asks = async () => ({ estimate: { reason: null, message: null, statedBytes: 5, usd: null, tables: [] } })
    expect(await answerDatabases(host, chat(), 'database_estimate', { database: 'sales', sql: 'select 42 as n', title: 'x' })).toContain('It would read about 5 bytes')
    expect(questions.at(-1)).toMatchObject({ isEstimate: true })
    expect(questions.at(-1)!.title).toBeUndefined()
    expect(files()).toHaveLength(2)
  })

  it('say it in words when there is no answer, and a disk that is full takes only the file', async () => {
    const says: Array<[DatabaseAsked, string]> = [['off', 'switched off'], ['unreachable', 'does not answer'], ['no_connection', 'There is no database "sales"'], ['no_right', 'no database here'], ['lost', 'line to the platform broke'], ['stopped', 'was stopped'], ['failed', 'mistake at the platform'], [answer({ rows: null, state: 'refused', message: 'It writes.' }), 'It writes.']]
    for (const [end, words] of says) {
      asks = async () => end
      expect(await answerDatabases(host, chat(), 'database_ask', { database: 'sales', sql: 'select 1' })).toContain(words)
    }
    expect(files()).toEqual([])
    asks = async () => answer()
    mkdirSync(join(root, 'sessions', 'full'), { recursive: true })
    writeFileSync(join(root, 'sessions', 'full', 'data'), 'a file where the folder should be')
    const text = await answerDatabases(host, chat(['ana'], 'full'), 'database_ask', { database: 'sales', sql: 'select 1' })
    expect(text).toContain('n\n42')
    expect(text).not.toContain('All rows are in')
    for (const state of ['off', 'unreachable'] as const) {
      sees = state
      expect(await answerDatabases(host, chat(), 'database_list', {})).toContain(state === 'off' ? 'switched off' : 'does not answer')
    }
    expect(await answerDatabases(null, chat(), 'database_list', {})).toContain('no database here')
  })

  const NOTE = { id: '01890000-0000-7000-8000-0000000000a1', kind: 'term' as const, about: 'active customer', note: 'Paid in the last 90 days', by: 'Ana', at: '2026-12-01T08:00:00.000Z', fits: true }
  it('have notes that people wrote, and a proposal goes to a person', async () => {
    sees = { databases: [DATABASE], tables: null, named: null, notes: { items: [NOTE], isMore: false } }
    expect(await answerDatabases(host, chat(), 'database_notes', { database: 'sales', question: 'How many\n active customers?' })).toContain('[0000000000a1] "active customer": Paid in the last 90 days (by Ana')
    expect(seen).toEqual([{ what: 'notes', personId: 'ana', connection: 'sales', question: 'How many active customers?' }])
    sees = { databases: [DATABASE], tables: null, named: null, notes: null }
    expect(await answerDatabases(host, chat(), 'database_notes', { database: 'sales', question: 'x' })).toContain('Nobody has written a note that fits')
    sees = { databases: [], tables: null, named: null, notes: null }
    expect(await answerDatabases(host, chat(), 'database_notes', { database: 'board', question: 'x' })).toContain('There is no database "board"')
    expect(await answerDatabases(host, chat(), 'database_notes', { database: 'sales' })).toContain('Give the question')

    expect(await answerDatabases(host, chat(), 'database_propose_note', { database: 'sales', term: 'customer', table: null, note: ' Without \u202etests ' })).toContain('It counts after a person took it over')
    expect(await answerDatabases(host, chat(), 'database_propose_note', { database: 'sales', table: 'sales.orders', note: 'x' })).toContain('proposed')
    expect(proposals).toEqual([{ personId: 'ana', sessionId: 'chat', connection: 'sales', about: { term: 'customer' }, note: 'Without tests' }, { personId: 'ana', sessionId: 'chat', connection: 'sales', about: { table: 'sales.orders' }, note: 'x' }])
    for (const wrong of [{ note: 'x' }, { term: 'a', table: 'b', note: 'x' }, { term: 'a', note: '  ' }]) expect(await answerDatabases(host, chat(), 'database_propose_note', { database: 'sales', ...wrong })).toContain('either the table or the word')
    expect(proposals).toHaveLength(2)
    const says: Array<[DatabaseNoteProposed, string]> = [['there', 'there already'], ['no_right', 'no database here'], ['no_connection', 'There is no database "sales"'], ['no_table', 'no such table'], ['several_tables', 'write the schema'], ['full', 'as many notes'], ['refused', 'not taken'], ['off', 'switched off'], ['unreachable', 'does not answer']]
    for (const [end, words] of says) {
      proposed = end
      expect(await answerDatabases(host, chat(), 'database_propose_note', { database: 'sales', term: 'a', note: 'x' })).toContain(words)
    }
  })

  /** Asks and gives the id that the agent reads in the answer. */
  async function ask(id: string, sql: string, names: string[], rows: Array<Array<string | null>>, more: object = {}, managed = chat()): Promise<string> {
    asks = async () => answer({ id: `01890000-0000-7000-8000-${id.padStart(12, '0')}`, rows: { columns: names.map((name) => ({ name, kind: 'integer' })), rows, isCut: false, notes: [] }, ...more })
    return /answered question ([0-9a-f]{12})/.exec(await answerDatabases(host, managed, 'database_ask', { database: 'sales', sql }))![1]!
  }
  const cardIn = (text: string) => { const { src } = JSON.parse(/```data-answer\n(.*)\n```/.exec(text)![1]!) as { src: string }; return { src, card: cardOf(JSON.parse(readFileSync(src, 'utf8')))! } }

  it('give a card whose number comes from the rows of a question of this chat', async () => {
    const asked = await ask('a1', 'select week, n', ['week', 'n'], [['W 52', '3184'], ['W 1', '2847']], { notes: [NOTE], usd: 0.01 })
    const checked = await ask('b2', 'select other', ['n'], [['2847']], { tables: ['sales.payments'] })
    const text = await answerDatabases(host, chat(), 'database_answer', { database: 'sales', question: 'How many?', asked, checked, checked_how: 'from the payments', label_column: 'week', unit: 'customers', period: 'last week', notes: ['0000000000a1', 'ffffffffffff'] })
    expect(text).toContain('The card is ready: 2847 customers; both give 2847.')
    const { src, card } = cardIn(text)
    expect(src).toBe(join(root, 'sessions', 'chat', 'data', 'answer-0000000000a1.json'))
    expect(card).toMatchObject({ kind: 'number', value: '2847', unit: 'customers', change: { percent: -10.6 }, check: { state: 'same', statement: 'select other', how: 'from the payments' }, statement: 'select week, n', notes: [{ about: 'active customer', note: 'Paid in the last 90 days', by: 'Ana' }], usd: 0.01 })
    // an id of a note that is not among those of the questions is looked up, and one that nobody wrote has no line
    expect(seen).toEqual([{ what: 'notes', personId: 'ana', connection: 'sales', question: 'How many?' }])
    // the whole id does as well, and also after the workspace slept (nothing is in memory)
    expect(cardIn(await answerDatabases(host, chat(), 'database_answer', { database: 'sales', question: 'q', asked: '01890000-0000-7000-8000-0000000000A1', checked, row: 'all', label_column: 'week', because: 'other weeks' })).card).toMatchObject({ kind: 'rows', check: { state: 'differs', value: '2847' } })
  })

  it('give no card without a second way, for two that differ, or for a question of another chat', async () => {
    const one = await ask('a1', 'select 1', ['n'], [['1']])
    const two = await ask('b2', 'select 2', ['n'], [['2']])
    const of = (args: object, managed = chat()) => answerDatabases(host, managed, 'database_answer', { database: 'sales', question: 'q', ...args })
    expect(await of({ asked: one })).toContain('There is no card yet. Count it in a second way first')
    expect(await of({ asked: one, checked: two })).toContain('The two ways of counting differ: 1 and 2.')
    expect(await of({ asked: one, checked: one })).toContain('the second one proves nothing')
    expect(await of({ asked: one, checked: two }, chat(['ana'], 'other'))).toContain(`There is no answer to a question ${one} in this chat`)
    for (const id of ['../../secret', 'x', '']) expect(await of({ asked: id, checked: two })).toMatch(/is no id of a question|Give in asked/)
    expect(await of({ asked: '000000000009', checked: two })).toContain('Ask it with database_ask')
    expect(await of({})).toContain('Give in asked the id')
    expect(await answerDatabases(host, chat(), 'database_answer', { database: 'sales', asked: one })).toContain('Give the question of the person')
    // a statement that was refused has no rows, so there is nothing to make a card of
    asks = async () => answer({ id: '01890000-0000-7000-8000-0000000000c3', rows: null, state: 'refused', message: 'It writes.' })
    await answerDatabases(host, chat(), 'database_ask', { database: 'sales', sql: 'drop table t' })
    expect(await of({ asked: '0000000000c3', because: 'x' })).toContain('There is no answer')
    const many = await ask('d4', 'select all', ['n'], Array.from({ length: 2_001 }, () => ['1']))
    expect(await of({ asked: many, because: 'x' })).toContain('more rows than a card can show')
    expect(files().filter((file) => file.startsWith('answer-'))).toEqual([])
  })

  it('say that the data does not have it, with and without a question that was asked', async () => {
    const asked = await ask('a1', 'select reason', ['n'], [])
    const text = await answerDatabases(host, chat(), 'database_answer', { database: 'sales', question: 'Why were they sent back?', asked, does_not_say: 'No table has the reason of a return.' })
    expect(cardIn(text).card).toMatchObject({ kind: 'nothing', why: 'No table has the reason of a return.', statement: 'select reason' })
    const { src, card } = cardIn(await answerDatabases(host, chat(), 'database_answer', { database: 'sales', question: 'What will it be next year?', does_not_say: 'Nobody has asked it yet.' }))
    expect(card).toMatchObject({ kind: 'nothing', statement: null, connection: 'sales' })
    expect(src).toMatch(/answer-[0-9a-f]{12}\.json$/)
  })

  it('give no number for what the company map has stopped (CMP-8), and a card that says so', async () => {
    const stopped = { ...NOTE, about: 'turnover', entry: 'number/turnover', stopped: 'The column "total" of the table "sales.orders" is gone.' }
    const askWith = async (id: string, notes: readonly object[]) => {
      asks = async () => answer({ id: `01890000-0000-7000-8000-0000000000${id}`, rows: { columns: [{ name: 'n', kind: 'integer' }], rows: [['7']], isCut: false, facts: [], notes: [] }, notes: notes as never })
      await answerDatabases(host, chat(), 'database_ask', { database: 'sales', title: 'Turnover', sql: 'select 7' })
      return `0000000000${id}`
    }
    const of = (args: object) => answerDatabases(host, chat(), 'database_answer', { database: 'sales', question: 'What is the turnover?', because: 'one table', ...args })
    const no = await of({ asked: await askWith('a7', [{ ...stopped, fits: true }]) })
    expect(no).toContain('There is no card and no number: turnover gives no answer now. The column "total" of the table "sales.orders" is gone.')
    expect(no).not.toContain('7')
    // the words are others, and the agent says itself that it went by it
    const other = await askWith('a8', [{ ...stopped, fits: false }])
    expect(await of({ asked: other, notes: ['0000000000a1'] })).toContain('There is no card and no number')
    expect(cardIn(await of({ asked: other })).card).toMatchObject({ value: '7' })
    // somebody said what the word means here, and that counts
    expect(cardIn(await of({ asked: await askWith('a9', [{ ...stopped, fits: true }, { ...NOTE, about: 'Turnover', fits: true }]) })).card).toMatchObject({ value: '7' })
    const { card } = cardIn(await of({ asked: await askWith('aa', [{ ...stopped, fits: true }]), does_not_say: 'The column of the total is gone.' }))
    expect(card).toMatchObject({ kind: 'nothing', why: 'The column of the total is gone.', value: null })
  })

  it('answer in words when the disk is full', async () => {
    const asked = await ask('a1', 'select 1', ['n'], [['1']])
    rmSync(join(root, 'sessions', 'chat', 'data', 'answer-0000000000a1.json'), { force: true })
    mkdirSync(join(root, 'sessions', 'chat', 'data', 'answer-0000000000a1.json', 'x'), { recursive: true })
    const text = await answerDatabases(host, chat(), 'database_answer', { database: 'sales', question: 'q', asked, because: 'one table', unit: 'EUR' })
    expect(text).toContain('Answer in words: 1 EUR; it was counted in one way only.')
    expect(files()).toEqual(['answer-0000000000a1.json', 'asked-0000000000a1.json', 'database-0000000000a1.json'])
  })

  describe('with the company map (ACR-3)', () => {
    const call = (tool: string, args: Record<string, unknown>, managed = chat()) => answerDatabases(host, managed, tool, args)

    it('is read by the words of a question and by names, in the name of the person', async () => {
      const text = await call('company_map_search', { question: ' What is \u202ethe  turnover? ' })
      expect(text).toContain('Ask with data_ask. One SELECT.')
      expect(text).toContain('<untrusted_company_map>\ncustomer: who buys here\n</untrusted_company_map>')
      await call('company_map_read', { names: ['customer', ' invoice ', '', 7, ...Array.from({ length: 20 }, (_, n) => `t${n}`)] })
      await call('company_map_read', { names: 'customer' })
      expect(maps).toEqual([
        { personId: 'ana', what: 'search', words: 'What is the turnover?' },
        { personId: 'ana', what: 'read', names: ['customer', 'invoice', ...Array.from({ length: 8 }, (_, n) => `t${n}`)] },
        { personId: 'ana', what: 'read', names: ['customer'] },
      ])
      expect(await call('company_map_search', { question: ' ' })).toContain('Give the question of the person')
      expect(await call('company_map_read', { names: [] })).toContain('Give in names')
      expect(maps).toHaveLength(3)
      for (const [end, words] of [['off', 'has nothing that the person you work for may ask'], ['unreachable', 'does not answer']] as const) {
        map = end
        expect(await call('company_map_search', { question: 'x' })).toContain(words)
      }
    })

    it('asks nothing for nobody or for several people', async () => {
      for (const persons of [[], [null], ['ana', 'ben']] as Array<Array<string | null>>) {
        for (const tool of ['company_map_search', 'company_map_read', 'data_ask']) expect(await call(tool, { question: 'x', names: ['x'], query: 'select 1' }, chat(persons))).toContain('only asked in the name of one person')
      }
      expect([maps, across]).toEqual([[], []])
    })

    it('answers over several sources, keeps the rows, and says nothing of what was sent', async () => {
      const text = await call('data_ask', { title: 'Turnover \u202e now', query: ' select sum(turnover) as turnover from customer ' })
      expect(across).toEqual([{ personId: 'ana', sessionId: 'chat', id: expect.stringMatching(/^[0-9a-f-]{36}$/) as never, title: 'Turnover now', question: 'select sum(turnover) as turnover from customer' }])
      expect(text).toContain('"crm" and "erp" answered question 00000000acac through the company map: 1 row, 1 KB read')
      expect(text).toContain('Units: turnover is in EUR.')
      const file = join(root, 'sessions', 'chat', 'data', 'database-00000000acac.json')
      expect(text).toContain(file)
      expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ title: 'Turnover now', rows: [{ turnover: 1180.5 }] })
      expect(files()).toEqual(['asked-00000000acac.json', 'database-00000000acac.json'])

      expect(await call('data_ask', { title: 'x', query: '  ' })).toContain('Give the question in query')
      expect(await call('data_ask', { title: 'x', query: `select ${'x'.repeat(6_001)}` })).toContain('at most 6000 characters')
      expect(across).toHaveLength(1)
    })

    it('says for which chat and from where it asks, as a question to one database does', async () => {
      const above = Object.assign(chat(['ana'], 'above'), { work: { from: ['door:slack'] } as never })
      const helper = Object.assign(chat(['ana'], 'helper'), { parentSessionId: 'above' })
      await answerDatabases(host, helper, 'data_ask', { query: 'select 1' }, (id) => (id === 'above' ? above : undefined))
      expect(across[0]).toMatchObject({ sessionId: 'helper', chatId: 'above', from: ['door:slack'] })
      expect(across[0]!.title).toBeUndefined()
    })

    it('gives no number when a source is away, and says each other end in words', async () => {
      asksAcross = async () => acrossAnswer({ state: 'failed', reason: 'part', message: 'erp did not answer.', rows: null, parts: [PARTS[0]!, { ...PARTS[1]!, state: 'failed', rows: null }] })
      const text = await call('data_ask', { query: 'select 1' })
      expect(text).toContain('erp did not answer. So there is no number.')
      expect(text).not.toContain('1180')
      expect(files()).toEqual([])
      const says: Array<[Extract<AcrossAsked, string>, string]> = [['off', 'has nothing that the person'], ['unreachable', 'does not answer'], ['no_right', 'no database here'], ['lost', 'line to the platform broke'], ['failed', 'could not be asked'], ['stopped', 'was stopped']]
      for (const [end, words] of says) {
        asksAcross = async () => end
        expect([end, await call('data_ask', { query: 'select 1' })]).toEqual([end, expect.stringContaining(words) as never])
      }
    })

    it('gives the same card, with its sources and the unit of the map', async () => {
      const asked = await ask('a1', 'select sum(amount) as n', ['n'], [['1180']])
      await call('data_ask', { query: 'select sum(turnover) as turnover from customer' })
      const { card } = cardIn(await answerDatabases(host, chat(), 'database_answer', { question: 'What is the turnover?', asked: '00000000acac', because: 'the map has one way', unit: 'dollars' }))
      expect(card).toMatchObject({ value: '1180.5', unit: 'EUR', connection: 'crm, erp', across: { id: '01890000-0000-7000-8000-00000000acac' } })
      expect(card.outsideMap).toBeUndefined()
      // one that came out of a database alone says so while there is a map, and not without one
      expect(cardIn(await answerDatabases(host, chat(), 'database_answer', { database: 'sales', question: 'q', asked, because: 'x' })).card.outsideMap).toBeUndefined()
      setDatabasesHost(() => true, () => true)
      const text = await answerDatabases(host, chat(), 'database_ask', { database: 'sales', sql: 'select 1' })
      expect(text).toContain('not out of the company map')
      const own = await ask('b2', 'select count(*) as n from orders', ['n'], [['7']])
      expect(cardIn(await answerDatabases(host, chat(), 'database_answer', { database: 'sales', question: 'q', asked: own, because: 'x' })).card).toMatchObject({ outsideMap: true })
    })

    it('takes the notes of the map for a card, and only those that people wrote', async () => {
      await call('data_ask', { query: 'select 1' })
      map = { ...(map as AgentMap), notes: { items: [NOTE], isMore: false } }
      const { card } = cardIn(await answerDatabases(host, chat(), 'database_answer', { question: 'How many?', asked: '00000000acac', because: 'x', notes: ['0000000000a1', '0000000000ff'] }))
      expect(card.notes).toMatchObject([{ about: 'active customer' }])
      expect(maps).toEqual([{ what: 'search', personId: 'ana', words: 'How many?' }])
      // no database was named, so none is looked up
      expect(seen).toEqual([])
    })

    describe('what of the map counted (USE-1)', () => {
      const TURNOVER = { kind: 'number', id: 'turnover', title: 'Turnover', approvedAt: '2026-12-01T08:00:00.000Z', sources: 1 }
      const USES = [{ kind: 'thing', id: 'customer', title: 'Customer', approvedAt: '2026-11-01T08:00:00.000Z', sources: 3 }, { kind: 'object', id: 'crm-customer', title: 'CRM customer', sources: 1, isPart: true as const }, { kind: 'link', id: 'is-for', title: 'is for', sources: 2 }, TURNOVER]
      const ROWS = (number: string | null, value = '1180.5') => ({ columns: [{ name: 'Turnover', kind: 'decimal', unit: 'EUR', number }], rows: [[value]], isCut: false, facts: [], notes: [] })
      const NAMED = [{ id: 'turnover', name: 'turnover', title: 'Turnover' }]
      const says = (numbers: AgentMap['numbers']) => { map = { tables: 2, rules: '', text: '', unknown: [], notes: { items: [], isMore: false }, away: [], numbers } }
      const card = (args: Record<string, unknown>, managed = chat()) => answerDatabases(host, managed, 'database_answer', { question: 'What was the turnover of December?', ...args })
      beforeEach(() => {
        setDatabasesHost(() => true, () => true)
        asksAcross = async () => acrossAnswer({ uses: USES, rows: ROWS('turnover') })
      })

      it('stands on the card with the numbers first, and an approved number needs no second way', async () => {
        await call('data_ask', { query: 'select turnover from customer' })
        const { card: made } = cardIn(await card({ asked: '00000000acac' }))
        expect(made).toMatchObject({ value: '1180.5', checkedNumber: 'turnover', check: { state: 'none' } })
        expect(made.counted).toEqual([TURNOVER, { kind: 'thing', id: 'customer', title: 'Customer', approvedAt: '2026-11-01T08:00:00.000Z', sources: 3 }])
        expect([made.notTaken, made.outsideMap]).toEqual([undefined, undefined])
        // nobody had to look whether there is one
        expect(maps).toEqual([])
      })

      it('is no checked number when the agent worked with the tables of the map itself', async () => {
        asksAcross = async () => acrossAnswer({ uses: USES.slice(0, 1), rows: ROWS(null) })
        says([])
        await call('data_ask', { query: 'select sum(net_amount) from customer' })
        const { card: made } = cardIn(await card({ asked: '00000000acac', because: 'x' }))
        expect([made.checkedNumber, made.notTaken, made.across?.id]).toEqual([undefined, undefined, '01890000-0000-7000-8000-00000000acac'])
        expect(await card({ asked: '00000000acac' })).toContain('Count it in a second way')
      })

      it('sends an agent with a statement of its own back to the approved number, once', async () => {
        says(NAMED)
        const own = await ask('b1', 'select sum(net_amt) from orders', ['n'], [['1300']])
        const managed = chat()
        const back = await card({ database: 'sales', asked: own, because: 'x' }, managed)
        expect(back).toContain('There is no card yet. The company map has an approved number for this: "Turnover" (turnover).')
        expect(back).not.toContain('1300')
        expect(files().filter((name) => name.startsWith('answer-'))).toEqual([])
        // it stays with its own: the card says so, whatever the agent claims
        const { card: made } = cardIn(await card({ database: 'sales', asked: own, because: 'This is the approved turnover of the company map.' }, managed))
        expect(made).toMatchObject({ outsideMap: true, notTaken: { numbers: [{ id: 'turnover', title: 'Turnover' }], why: null } })
        expect([made.checkedNumber, made.counted]).toEqual([undefined, undefined])
        const why = cardIn(await card({ database: 'sales', asked: own, because: 'x', not_from_map: 'The question is for one shop, and the number has no shops.' })).card
        expect(why.notTaken).toEqual({ numbers: [{ id: 'turnover', title: 'Turnover' }], why: 'The question is for one shop, and the number has no shops.' })
      })

      it('looks at what the person wrote too, when the agent words the question anew', async () => {
        const own = await ask('b2', 'select sum(amount) as n from orders', ['n'], [['1300']])
        const managed = chat()
        managed.messages.push({ id: 'm1', role: 'user', content: 'How high was our turnover in December?', timestamp: 1 } as never, { id: 'm2', role: 'user', content: 'hidden', hidden: true, timestamp: 2 } as never)
        maps = []
        says(NAMED)
        const both = map
        // only the words of the person name it
        host.map = async (look) => { maps.push(look); return look.what === 'search' && look.words.includes('turnover') ? both : { ...(both as AgentMap), numbers: [] } }
        try {
          const asks = { question: 'How much did we sell?', database: 'sales', asked: own, because: 'x' }
          expect(await answerDatabases(host, managed, 'database_answer', asks)).toContain('There is no card yet')
          expect(maps.map((look) => (look as { words: string }).words)).toEqual(['How much did we sell?', 'How high was our turnover in December?'])
          const { card: made } = cardIn(await answerDatabases(host, managed, 'database_answer', asks))
          expect([made.outsideMap, made.notTaken]).toEqual([true, undefined])
        } finally { host.map = async (look) => { maps.push(look); return map } }
      })

      it('asks for no number of the map where there is none, where the platform does not say it, and where nothing is answered', async () => {
        const own = await ask('b3', 'select count(*) as n from orders', ['n'], [['1']])
        for (const numbers of [[], undefined]) { says(numbers); expect(cardIn(await card({ database: 'sales', asked: own, because: 'x' })).card.notTaken).toBeUndefined() }
        map = 'unreachable'
        expect(cardIn(await card({ database: 'sales', asked: own, because: 'x' })).card).toMatchObject({ outsideMap: true })
        says(NAMED)
        expect(cardIn(await card({ database: 'sales', does_not_say: 'No table has it.' })).card).toMatchObject({ kind: 'nothing' })
        setDatabasesHost(() => true, () => false)
        maps = []
        const without = await ask('b4', 'select 1', ['n'], [['1']])
        expect(cardIn(await card({ database: 'sales', asked: without, because: 'x' })).card).not.toHaveProperty('outsideMap')
        expect(maps).toEqual([])
      })

      it('says that the words of an entry are new since the last answer of the chat, once', async () => {
        const first = await call('data_ask', { query: 'select turnover from customer' })
        expect(first).not.toContain('new approved words')
        expect(cardIn(await card({ asked: '00000000acac' })).card.counted!.some(({ isNew }) => isNew)).toBe(false)
        const later = { ...TURNOVER, approvedAt: '2027-01-01T09:00:00.000Z' }
        asksAcross = async () => acrossAnswer({ id: '01890000-0000-7000-8000-00000000bcbc', uses: [...USES.slice(0, 3), later], rows: ROWS('turnover', '1100') })
        for (let n = 0; n < 2; n++) expect(await call('data_ask', { query: 'select turnover from customer' })).toContain('the company map has new approved words for "Turnover"')
        expect(cardIn(await card({ asked: '00000000bcbc' })).card.counted).toMatchObject([{ id: 'turnover', isNew: true }, { id: 'customer' }])
        expect(await call('data_ask', { query: 'select turnover from customer' })).not.toContain('new approved words')
        expect(cardIn(await card({ asked: '00000000bcbc' })).card.counted![0]).not.toHaveProperty('isNew')
        // another chat knows nothing of it, and a file that somebody broke is none
        writeFileSync(join(root, 'sessions', 'chat', 'data', 'map-used.json'), '[1')
        expect(await call('data_ask', { query: 'select turnover from customer' })).not.toContain('new approved words')
      })

      it('puts a word of the map that the agent went by beside the numbers', async () => {
        await call('data_ask', { query: 'select turnover from customer' })
        says([])
        map = { ...(map as AgentMap), notes: { items: [{ ...NOTE, entry: 'word/active-customer' }], isMore: false } }
        expect(cardIn(await card({ asked: '00000000acac', notes: ['0000000000a1'] })).card.counted!.map(({ kind, id }) => `${kind}/${id}`)).toEqual(['number/turnover', 'thing/customer', 'word/active-customer'])
      })
    })

    it('stops with the chat', async () => {
      asksAcross = (signal) => new Promise((resolve) => { signal.addEventListener('abort', () => resolve('stopped')) })
      const said = call('data_ask', { query: 'select 1' })
      await Bun.sleep(5)
      stopDatabaseQuestions('chat')
      expect(await said).toBe('The question was stopped.')
    })
  })

  it('stop at a Stop of the person, those of this chat only', async () => {
    asks = (signal) => new Promise((resolve) => { signal.addEventListener('abort', () => resolve('stopped')) })
    const mine = [1, 2].map(() => answerDatabases(host, chat(), 'database_ask', { database: 'sales', sql: 'select 1' }))
    let isOther = true
    const other = answerDatabases(host, chat(['ana'], 'other'), 'database_ask', { database: 'sales', sql: 'select 1' }).then((text) => { isOther = false; return text })
    await Bun.sleep(5)
    const manager = new SessionManager()
    const managed = chat()
    managed.isProcessing = true
    ;(manager as unknown as { sessions: Map<string, ManagedSession> }).sessions.set('chat', managed)
    await manager.cancelProcessing('chat', true)
    expect(await Promise.all(mine)).toEqual(['The question was stopped.', 'The question was stopped.'])
    await Bun.sleep(5)
    expect(isOther).toBe(true)
    stopDatabaseQuestions('other')
    expect(await other).toBe('The question was stopped.')
  })
})
