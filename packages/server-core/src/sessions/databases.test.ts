/** The databases of the organisation in a chat (WIS-4): in whose name one is asked, what the agent hears, the file with the rows, and a Stop. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createManagedSession, SessionManager } from './SessionManager.ts'
import { answerDatabases, type DatabaseAsked, type DatabaseQuestion, type DatabasesHost, type DatabasesLook, type DatabasesSeen, lookForDatabases, stopDatabaseQuestions } from './session-manager/databases'
import type { ManagedSession } from './session-manager/managed-session'

const DATABASE = { name: 'sales', about: '', system: 'postgresql', state: 'ready' as const, tables: 1, readAt: null, limits: { seconds: 60, rows: 10, bytes: 1e9, dayBytes: 2e9, usedToday: 0 } }
const ORDERS = { schema: 'sales', name: 'orders', kind: 'table' as const, about: null, rows: 3, hidden: 0 }
const answer = (more: object = {}): DatabaseAsked => ({ answer: { id: '01890000-0000-7000-8000-00000000abcd', state: 'ok', reason: null, message: null, statedBytes: 1, readBytes: 1, usd: null, ms: 1, at: '2026-12-31T08:00:00.000Z', rows: { columns: [{ name: 'n', kind: 'integer' }], rows: [['42']], isCut: false, notes: [] }, ...more } })

describe('the databases in a chat', () => {
  let root: string
  let looks: string[]
  let seen: DatabasesLook[]
  let questions: DatabaseQuestion[]
  let sees: DatabasesSeen | 'off' | 'unreachable'
  let asks: (signal: AbortSignal) => Promise<DatabaseAsked>
  const host: DatabasesHost = {
    look: async (person) => { looks.push(person) },
    see: async (question) => { seen.push(question); return sees },
    ask: async (question, signal) => { questions.push(question); return asks(signal) },
  }
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'databases-'))
    looks = []
    seen = []
    questions = []
    sees = { databases: [DATABASE], tables: { schemas: [{ name: 'sales', tables: 1 }], items: [{ ...ORDERS, columns: 1 }], isMore: false }, named: null }
    asks = async () => answer()
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function chat(persons: Array<string | null> = ['ana'], id = 'chat'): ManagedSession {
    const managed = createManagedSession({ id, name: 'Numbers' }, { id: 'ws', name: 'WS', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    managed.turnPersons = new Set(persons)
    return managed
  }
  const files = (id = 'chat') => { const folder = join(root, 'sessions', id, 'data'); return existsSync(folder) ? readdirSync(folder) : [] }

  it('are asked for the person of the turn, and never for nobody or for several', async () => {
    for (const persons of [[], [null], ['ana', 'ben'], ['ana', null]] as Array<Array<string | null>>) {
      const managed = chat(persons)
      await lookForDatabases(host, managed)
      for (const tool of ['database_list', 'database_describe', 'database_estimate', 'database_ask']) expect(await answerDatabases(host, managed, tool, { database: 'sales', sql: 'select 1' })).toContain('only asked in the name of one person')
    }
    expect([looks, seen, questions]).toEqual([[], [], []])
    await lookForDatabases(host, chat())
    expect(looks).toEqual(['ana'])
    expect(await answerDatabases(host, chat(), 'database_list', {})).toContain('- sales (PostgreSQL)')
    expect(seen).toEqual([{ what: 'list', personId: 'ana' }])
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
    const [file] = files()
    expect(files()).toEqual(['database-00000000abcd.json'])
    expect(text).toContain(join(root, 'sessions', 'chat', 'data', file!))
    expect(JSON.parse(readFileSync(join(root, 'sessions', 'chat', 'data', file!), 'utf8'))).toEqual({ title: 'How many', columns: [{ key: 'n', label: 'n', type: 'number' }], rows: [{ n: 42 }] })
    // an estimate reads nothing and keeps nothing
    asks = async () => ({ estimate: { reason: null, message: null, statedBytes: 5, usd: null, tables: [] } })
    expect(await answerDatabases(host, chat(), 'database_estimate', { database: 'sales', sql: 'select 42 as n', title: 'x' })).toContain('It would read about 5 bytes')
    expect(questions.at(-1)).toMatchObject({ isEstimate: true })
    expect(questions.at(-1)!.title).toBeUndefined()
    expect(files()).toHaveLength(1)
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
