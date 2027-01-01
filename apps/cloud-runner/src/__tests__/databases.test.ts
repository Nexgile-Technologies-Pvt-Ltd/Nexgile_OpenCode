/** The databases of an organisation, the runner's half (WIS-4): when it asks whether there are any, and what a question hears when a line breaks. Over real connections. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { areDatabasesOffered, isCompanyMapOffered } from '@nexgile/shared/databases/offered'
import { COMPANY_MAP_FEATURE, createDatabases, DATABASES_FEATURE, DATABASES_KNOWN_MS, DATABASES_UNREACHABLE_MS, type RunnerDatabases } from '../databases.ts'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import { setLogWriters } from '../log.ts'
import { createPlatformApi } from '../platform-api.ts'

const ANA = '01890000-0000-7000-8000-00000000000a'
const BEN = '01890000-0000-7000-8000-00000000000b'
const DATABASE = { name: 'sales', about: 'secret words', system: 'postgresql', state: 'ready', tables: 1, readAt: null, limits: { seconds: 60, rows: 10, bytes: 1e9, dayBytes: 2e9, usedToday: 0 } }
const SEEN = { databases: [DATABASE], tables: null, named: null, notes: null, map: null }
const NONE = { databases: [], tables: null, named: null, notes: null, map: null }
const ANSWER = { line: 'answer', answer: { id: 'q', state: 'ok', reason: null, message: null, statedBytes: 1, readBytes: 1, usd: null, ms: 1, at: '2026-12-31T08:00:00.000Z', rows: { columns: [{ name: 'n', kind: 'integer' }], rows: [['42']], isCut: false, notes: [] }, tables: ['sales.orders'], notes: [] } }
const QUESTION = { personId: ANA, sessionId: 'chat', id: '01890000-0000-7000-8000-0000000000ff', connection: 'sales', statement: 'select 42 as n', isEstimate: false }

describe('the databases of a workspace', () => {
  let clock: number
  let asked: Array<{ path: string; body: Record<string, unknown>; authorization: string | null }>
  let answer: (body: Record<string, unknown>, req: Request) => Response | Promise<Response>
  let lines: string[]
  let restoreLog: () => void
  let server: ReturnType<typeof Bun.serve>
  let databases: RunnerDatabases
  const make = (more: { againMs?: number[]; silenceMs?: number; baseUrl?: string } = {}): RunnerDatabases => {
    databases?.stop()
    const { baseUrl = `http://127.0.0.1:${server.port}`, ...rest } = more
    return databases = createDatabases({ api: createPlatformApi({ baseUrl, retries: 0, timeoutMs: 2_000 }), token: () => 'nrs_session', now: () => clock, againMs: [5, 5], ...rest })
  }
  /** Lines with a pause between them, and what happens after them. */
  const streams = (parts: Array<string | number>, end: 'close' | 'break' | 'silent' = 'close', onGone?: () => void) => new Response(new ReadableStream({
    async start(to) {
      for (const part of parts) typeof part === 'number' ? await Bun.sleep(part) : to.enqueue(new TextEncoder().encode(part))
      if (end === 'close') to.close()
      if (end === 'break') to.error(new Error('gone'))
    },
    cancel() { onGone?.() },
  }))
  const json = (line: unknown) => `${JSON.stringify(line)}\n`

  beforeEach(() => {
    clock = Date.parse('2026-01-05T09:00:00Z')
    asked = []
    answer = () => Response.json(SEEN)
    lines = []
    restoreLog = setLogWriters({ info: line => lines.push(line), warn: line => lines.push(line), error: line => lines.push(line) })
    server = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      error: () => new Response(null, { status: 500 }),
      async fetch(req) {
        const body = await req.json() as Record<string, unknown>
        asked.push({ path: new URL(req.url).pathname, body, authorization: req.headers.get('authorization') })
        return answer(body, req)
      },
    })
    make()
  })
  afterEach(async () => {
    databases.stop()
    await server.stop(true)
    resetDisabledFeatures()
    restoreLog()
    expect(lines.join('\n')).not.toMatch(/secret words|select 42|nrs_session/)
  })

  it('are offered while somebody may ask one, and each person is looked up once a minute', async () => {
    expect(areDatabasesOffered()).toBe(false)
    answer = (body) => Response.json(body.personId === ANA ? SEEN : NONE)
    await databases.look(BEN)
    expect(areDatabasesOffered()).toBe(false)
    await Promise.all([databases.look(ANA), databases.look(ANA), databases.look(ANA)])
    expect(areDatabasesOffered()).toBe(true)
    expect(asked).toEqual([BEN, ANA].map((personId) => ({ path: '/internal/v1/runner/data', body: { what: 'list', personId }, authorization: 'Bearer nrs_session' })))
    clock += DATABASES_KNOWN_MS
    answer = () => Response.json(NONE)
    await databases.look(ANA)
    expect(asked).toHaveLength(3)
    expect(areDatabasesOffered()).toBe(false)
  })

  it('the switch closes them at once, and a platform of before or one that is away has none', async () => {
    await databases.look(ANA)
    expect(areDatabasesOffered()).toBe(true)
    setDisabledFeatures([DATABASES_FEATURE])
    expect(areDatabasesOffered()).toBe(false)
    expect(await databases.see({ what: 'list', personId: ANA })).toBe('off')
    expect(await databases.ask(QUESTION, new AbortController().signal)).toBe('off')
    await databases.look(ANA)
    expect(asked).toHaveLength(1)
    setDisabledFeatures([])
    expect(areDatabasesOffered()).toBe(true)

    answer = () => Response.json({ error: { code: 'not_found', message: 'Not found.' } }, { status: 404 })
    expect(await databases.see({ what: 'list', personId: ANA })).toEqual(NONE)
    expect(await databases.ask(QUESTION, new AbortController().signal)).toBe('no_connection')
    answer = () => new Response(null, { status: 503 })
    expect(await databases.see({ what: 'list', personId: ANA })).toBe('unreachable')
    const before = asked.length
    await databases.look(BEN)
    await databases.look(BEN)
    expect(asked.length).toBe(before + 1)
    clock += DATABASES_UNREACHABLE_MS
    await databases.look(BEN)
    expect(asked.length).toBe(before + 2)
  })

  it('an answer comes after lines that say wait, in pieces, also a long one', async () => {
    const long = { ...ANSWER, answer: { ...ANSWER.answer, rows: { ...ANSWER.answer.rows, rows: Array.from({ length: 5_000 }, (_, n) => [`🦊 ${n} ${'x'.repeat(500)}`]) } } }
    const text = json(long)
    answer = () => streams([json({ line: 'wait' }), 10, '{"line":', '"wait"}\n', 10, text.slice(0, 700), 5, text.slice(700, 900_000), 5, text.slice(900_000)])
    const said = await databases.ask(QUESTION, new AbortController().signal)
    expect(said).toEqual({ answer: long.answer } as never)
    expect(asked).toEqual([{ path: '/internal/v1/runner/data/ask', body: QUESTION, authorization: 'Bearer nrs_session' }])
    answer = () => streams([json({ line: 'estimate', estimate: { reason: null, message: null, statedBytes: 5, usd: null, tables: [] } })])
    expect(await databases.ask({ ...QUESTION, isEstimate: true }, new AbortController().signal)).toMatchObject({ estimate: { statedBytes: 5 } })
    for (const why of ['no_connection', 'no_right', 'off', 'failed'] as const) {
      answer = () => streams([json({ line: 'no', why })])
      expect(await databases.ask(QUESTION, new AbortController().signal)).toBe(why)
    }
  })

  it('says for which chat and from where a question comes, and a platform of before ACR-5 is asked without that', async () => {
    const question = { ...QUESTION, chatId: 'above', from: ['door:slack'] }
    answer = () => streams([json(ANSWER)])
    expect(await databases.ask(question, new AbortController().signal)).toHaveProperty('answer')
    expect(asked.map(({ body }) => body)).toEqual([question])
    asked = []
    answer = (body) => ('chatId' in body || 'from' in body ? Response.json({ error: { code: 'invalid_request', message: 'Unknown keys.' } }, { status: 400 }) : streams([json(ANSWER)]))
    expect(await databases.ask(question, new AbortController().signal)).toHaveProperty('answer')
    expect(asked.map(({ body }) => body)).toEqual([question, QUESTION])
    // one that is wrong in another way is not asked for ever
    asked = []
    answer = () => Response.json({ error: { code: 'invalid_request', message: 'No.' } }, { status: 400 })
    expect(await databases.ask(question, new AbortController().signal)).toBe('failed')
    expect(asked).toHaveLength(2)
  })

  it('a line that breaks, that ends early or that falls silent gives nothing, and is not asked again', async () => {
    make({ silenceMs: 150 })
    const half = json(ANSWER).slice(0, 80)
    for (const parts of [[json({ line: 'wait' }), 20], [json({ line: 'wait' }), 20, half, 5]]) {
      for (const end of ['close', 'break', 'silent'] as const) {
        asked = []
        answer = () => streams(parts, end)
        expect([end, await databases.ask(QUESTION, new AbortController().signal)]).toEqual([end, 'lost'])
        expect(asked).toHaveLength(1)
      }
    }
    // a slow one that goes on talking is waited for
    answer = () => streams([...Array.from({ length: 6 }, () => [json({ line: 'wait' }), 60]).flat(), json(ANSWER)])
    expect(await databases.ask(QUESTION, new AbortController().signal)).toHaveProperty('answer')
    // words that this runner does not know
    for (const strange of ['not json\n', json({ line: 'other' }), json({ ...ANSWER, answer: { id: 1 } })]) {
      answer = () => streams([strange])
      expect(await databases.ask(QUESTION, new AbortController().signal)).toBe('failed')
    }
  })

  it('a platform that is away when it begins is tried again with the same id, and then said', async () => {
    let tries = 0
    answer = () => (++tries < 3 ? new Response(null, { status: tries === 1 ? 502 : 429 }) : streams([json(ANSWER)]))
    expect(await databases.ask(QUESTION, new AbortController().signal)).toHaveProperty('answer')
    expect(asked.map(({ body }) => body.id)).toEqual([QUESTION.id, QUESTION.id, QUESTION.id])
    tries = -10
    asked = []
    expect(await databases.ask(QUESTION, new AbortController().signal)).toBe('unreachable')
    expect(asked).toHaveLength(3)
    // nobody at the other end at all, and then somebody
    const port = server.port!
    await server.stop(true)
    make({ againMs: [50, 100, 200, 400], baseUrl: `http://127.0.0.1:${port}` })
    const said = databases.ask(QUESTION, new AbortController().signal)
    await Bun.sleep(80)
    server = Bun.serve({ port, hostname: '127.0.0.1', fetch: () => streams([json(ANSWER)]) })
    expect(await said).toHaveProperty('answer')
  })

  it('notes are read and proposed, also with a platform that does not know them yet', async () => {
    const note = { id: 'a1', kind: 'term', about: 'secret words', note: 'Without tests', by: 'Ana', at: '2026-12-01T08:00:00.000Z', fits: true }
    const look = { what: 'notes', personId: ANA, connection: 'sales', question: 'How many secret words?' } as const
    answer = () => Response.json({ ...SEEN, notes: { items: [note], isMore: false } })
    expect(await databases.see(look)).toMatchObject({ notes: { items: [note], isMore: false } })
    expect(asked[0]).toEqual({ path: '/internal/v1/runner/data', body: look, authorization: 'Bearer nrs_session' })
    // from before WIS-5: it says no to the question, so the name is looked up in the old way, and nobody has notes
    answer = (body) => (body.what === 'notes' ? Response.json({ error: { code: 'validation_failed', message: 'No.' } }, { status: 400 }) : Response.json({ databases: [DATABASE], tables: null, named: null }))
    expect(await databases.see(look)).toEqual({ ...SEEN, notes: null } as never)
    expect(asked.at(-1)!.body).toEqual({ what: 'describe', personId: ANA, connection: 'sales' })

    const proposal = { personId: ANA, sessionId: 'chat', connection: 'sales', about: { term: 'secret words' }, note: 'Without tests' }
    asked = []
    for (const result of ['proposed', 'there', 'full', 'several_tables'] as const) {
      answer = () => Response.json({ result })
      expect(await databases.propose(proposal)).toBe(result)
    }
    expect(asked[0]).toEqual({ path: '/internal/v1/runner/data/note', body: proposal, authorization: 'Bearer nrs_session' })
    for (const [status, result] of [[404, 'off'], [400, 'refused'], [503, 'unreachable'], [429, 'unreachable']] as const) {
      answer = () => Response.json({ error: { code: 'x', message: 'No.' } }, { status })
      expect(await databases.propose(proposal)).toBe(result)
    }
    answer = () => Response.json({ result: 'something new' })
    expect(await databases.propose(proposal)).toBe('unreachable')
    asked = []
    setDisabledFeatures([DATABASES_FEATURE])
    expect([await databases.propose(proposal), await databases.see(look)]).toEqual(['off', 'off'])
    expect(asked).toEqual([])
  })

  const MAP = { tables: 2, rules: 'One SELECT.', text: 'customer: secret words', unknown: [], notes: { items: [], isMore: false }, away: [{ tables: ['invoice'], why: 'It lies in a source of its own.' }] }
  const ACROSS = { personId: ANA, sessionId: 'chat', id: '01890000-0000-7000-8000-0000000000fe', question: 'select 42 as n from customer' }
  const ACROSS_ANSWER = { line: 'answer', answer: { id: 'q', state: 'ok', reason: null, message: null, ms: 1, at: '2027-01-01T08:00:00.000Z', parts: [{ source: 'sales', about: 'customer', state: 'ok', rows: 1, bytes: 10, usd: null, ms: 1 }], plan: ['sales gives customer.'], uses: [], mapAt: null, rows: { columns: [{ name: 'n', kind: 'decimal', unit: 'EUR' }], rows: [['42.5']], isCut: false, facts: [], notes: [] } } }

  it('the company map is offered with its own word and its own switch, and one person who has it is enough (ACR-3)', async () => {
    await databases.look(ANA)
    expect([areDatabasesOffered(), isCompanyMapOffered()]).toEqual([true, false])
    answer = () => Response.json({ ...SEEN, map: { tables: 2 } })
    await databases.look(BEN)
    expect(isCompanyMapOffered()).toBe(true)
    setDisabledFeatures([COMPANY_MAP_FEATURE])
    expect([areDatabasesOffered(), isCompanyMapOffered()]).toEqual([true, false])
    expect(await databases.map({ personId: ANA, what: 'search', words: 'turnover' })).toBe('off')
    expect(await databases.askAcross(ACROSS, new AbortController().signal)).toBe('off')
    // the databases themselves go on
    answer = () => streams([json(ANSWER)])
    expect(await databases.ask(QUESTION, new AbortController().signal)).toHaveProperty('answer')
    // and without the databases there is no map either
    setDisabledFeatures([DATABASES_FEATURE])
    expect([areDatabasesOffered(), isCompanyMapOffered()]).toEqual([false, false])
    expect(await databases.askAcross(ACROSS, new AbortController().signal)).toBe('off')
    setDisabledFeatures([])
    expect(isCompanyMapOffered()).toBe(true)
    // a map in which nothing is theirs, and a platform that says nothing of one
    for (const map of [{ tables: 0 }, null, undefined]) {
      clock += DATABASES_KNOWN_MS
      answer = () => Response.json({ ...SEEN, map })
      await databases.look(BEN)
      expect(isCompanyMapOffered()).toBe(false)
    }
    databases.stop()
    expect([areDatabasesOffered(), isCompanyMapOffered()]).toEqual([false, false])
  })

  it('the map is read, and a platform of before has none (ACR-3)', async () => {
    answer = () => Response.json(MAP)
    for (const look of [{ personId: ANA, what: 'search', words: 'secret words' }, { personId: ANA, what: 'read', names: ['customer'] }] as const) expect(await databases.map(look)).toEqual(MAP)
    expect(asked).toEqual([{ what: 'search', words: 'secret words' }, { what: 'read', names: ['customer'] }].map((body) => ({ path: '/internal/v1/runner/data/map', body: { personId: ANA, ...body }, authorization: 'Bearer nrs_session' })))
    for (const [status, end] of [[404, { ...MAP, tables: 0, rules: '', text: '', away: [] }], [503, 'unreachable'], [429, 'unreachable'], [401, 'unreachable']] as const) {
      answer = () => Response.json({ error: { code: 'x', message: 'No.' } }, { status })
      expect([status, await databases.map({ personId: ANA, what: 'search', words: 'x' })]).toEqual([status, end as never])
    }
    answer = () => Response.json({ tables: 'two' })
    expect(await databases.map({ personId: ANA, what: 'search', words: 'x' })).toBe('unreachable')
  })

  it('which words mean several things is looked up and kept, and a platform of before knows of none (USE-1)', async () => {
    const SEVERAL = { several: [{ word: 'turnover', means: ['north', 'south'].map((one) => ({ key: `number/turnover-${one}`, name: `turnover_${one}`, title: 'Turnover', about: `Of the ${one}.`, kind: 'number' })) }], kept: false }
    const asks = [{ what: 'look', personId: ANA, said: 'What was our turnover?' }, { what: 'keep', personId: ANA, word: 'turnover', means: 'number/turnover-south' }] as const
    answer = () => Response.json(SEVERAL)
    for (const ask of asks) expect(await databases.words(ask)).toEqual(SEVERAL as never)
    expect(asked).toEqual(asks.map((body) => ({ path: '/internal/v1/runner/data/map-words', body, authorization: 'Bearer nrs_session' })))
    for (const [status, end] of [[404, { several: [], kept: false }], [400, { several: [], kept: false }], [503, 'unreachable'], [401, 'unreachable']] as const) {
      answer = () => Response.json({ error: { code: 'x', message: 'No.' } }, { status })
      expect([status, await databases.words(asks[0])]).toEqual([status, end as never])
    }
    answer = () => Response.json({ several: 'turnover' })
    expect(await databases.words(asks[0])).toBe('unreachable')
    setDisabledFeatures([COMPANY_MAP_FEATURE])
    asked.length = 0
    expect([await databases.words(asks[0]), asked]).toEqual(['off', []])
    setDisabledFeatures([])
  })

  it('a question over several sources goes as one line, and ends as one to one database does (ACR-3)', async () => {
    const ask = () => databases.askAcross({ ...ACROSS, chatId: 'above', from: ['door:slack'], title: 'How many' }, new AbortController().signal)
    answer = () => streams([json({ line: 'wait' }), 10, json(ACROSS_ANSWER)])
    expect(await ask()).toEqual({ answer: ACROSS_ANSWER.answer } as never)
    expect(asked).toEqual([{ path: '/internal/v1/runner/data/ask-across', body: { ...ACROSS, chatId: 'above', from: ['door:slack'], title: 'How many' }, authorization: 'Bearer nrs_session' }])
    for (const why of ['no_right', 'off', 'failed'] as const) {
      answer = () => streams([json({ line: 'no', why })])
      expect(await ask()).toBe(why)
    }
    // an older platform has no such route
    answer = () => Response.json({ error: { code: 'not_found', message: 'Not found.' } }, { status: 404 })
    expect(await ask()).toBe('off')
    for (const strange of ['not json\n', json({ line: 'no', why: 'no_connection' }), json(ANSWER)]) {
      answer = () => streams([strange])
      expect(await ask()).toBe('failed')
    }
    for (const end of ['close', 'break'] as const) {
      asked = []
      answer = () => streams([json({ line: 'wait' }), 20, json(ACROSS_ANSWER).slice(0, 60), 5], end)
      expect([end, await ask(), asked.length]).toEqual([end, 'lost', 1])
    }
    // away in the beginning: the same id again
    let tries = 0
    asked = []
    answer = () => (++tries < 3 ? new Response(null, { status: 503 }) : streams([json(ACROSS_ANSWER)]))
    expect(await ask()).toHaveProperty('answer')
    expect(asked.map(({ body }) => body.id)).toEqual([ACROSS.id, ACROSS.id, ACROSS.id])
    const stop = new AbortController()
    let isGone = false
    answer = () => streams([json({ line: 'wait' })], 'silent', () => { isGone = true })
    const said = databases.askAcross(ACROSS, stop.signal)
    await Bun.sleep(40)
    stop.abort()
    expect(await said).toBe('stopped')
    for (let n = 0; n < 100 && !isGone; n++) await Bun.sleep(10)
    expect(isGone).toBe(true)
  })

  it('a Stop ends it at both ends, while it runs and while it is tried again', async () => {
    const stop = new AbortController()
    let isGone = false
    answer = () => streams([json({ line: 'wait' })], 'silent', () => { isGone = true })
    const said = databases.ask(QUESTION, stop.signal)
    while (asked.length === 0) await Bun.sleep(5)
    await Bun.sleep(20)
    stop.abort()
    expect(await said).toBe('stopped')
    for (let n = 0; n < 100 && !isGone; n++) await Bun.sleep(10)
    expect(isGone).toBe(true)

    make({ againMs: [60_000] })
    const again = new AbortController()
    answer = () => new Response(null, { status: 503 })
    const other = databases.ask(QUESTION, again.signal)
    await Bun.sleep(50)
    again.abort()
    expect(await other).toBe('stopped')
    expect(await databases.ask(QUESTION, again.signal)).toBe('stopped')
  })

  it('a number of the company map that measures a goal: its value with what it means, and why there is none (#2470)', async () => {
    const goal = { projectId: 'p1', goalId: 'g1', version: 2, by: ANA, now: { workstream: 'Less returns', slug: 'less-returns', way: 'over' as const, target: 95, until: null, unit: '%', isPaused: false, numbers: [{ id: 'on-time', days: 7, isMain: true }] } }
    const question = { personId: ANA, projectId: 'p1', number: 'on-time', days: 7, timeZone: 'Europe/Berlin', goal }
    const ask = () => databases.numbers.ask(question, new AbortController().signal)
    answer = () => streams([json({ line: 'wait' }), 10, json({ line: 'answer', value: '91.4', meaning: 'm1' })])
    expect(await ask()).toEqual({ value: 91.4, meaning: 'm1' })
    const { by: _by, ...told } = goal
    expect(asked).toEqual([{ path: '/internal/v1/runner/data/number', body: { ...question, goal: told }, authorization: 'Bearer nrs_session' }])
    expect(lines.at(-1)).toContain('runner.goal_number_asked')
    expect(lines.join('')).not.toMatch(/91\.4|Less returns|on-time/)
    for (const [line, end] of [
      [{ line: 'no', why: 'away', message: 'ERP does not answer.' }, { no: 'ERP does not answer.', isAway: true }],
      [{ line: 'no', why: 'failed' }, { no: 'The number could not be asked.', isAway: true }],
      [{ line: 'no', why: 'closed', message: 'Ben may not ask for it.' }, { no: 'Ben may not ask for it.', isAway: false }],
      [{ line: 'no', why: 'none', message: 'Nothing counts.' }, { no: 'Nothing counts.', isAway: false }],
      [{ line: 'no', why: 'off' }, 'off'],
      // no zero for what is no number
      ...['', ' ', 'many', 'NaN', '1e999'].map((value) => [{ line: 'answer', value, meaning: 'm1' }, { no: 'What the sources gave is no number.', isAway: false }]),
    ] as Array<[object, unknown]>) {
      answer = () => streams([json(line)])
      expect(await ask()).toEqual(end as never)
    }
    answer = () => streams(['no json\n'])
    expect(await ask()).toMatchObject({ isAway: true })
    // an older platform has no such route
    answer = () => Response.json({ error: { code: 'not_found', message: 'Not found.' } }, { status: 404 })
    expect(await ask()).toBe('off')
    setDisabledFeatures([COMPANY_MAP_FEATURE])
    const before = asked.length
    expect([databases.numbers.isOn(), await ask(), await databases.numbers.find(ANA, '')]).toEqual([false, 'off', 'off'])
    expect(asked.length).toBe(before)
  })

  it('the numbers that a person may choose from, and a platform that is gone (#2470)', async () => {
    const found = { numbers: [{ id: 'on-time', title: 'Delivered on time', unit: '%', noDays: null }], isMore: false }
    answer = () => Response.json(found)
    expect(await databases.numbers.find(ANA, 'on time')).toEqual(found)
    expect(asked).toEqual([{ path: '/internal/v1/runner/data/map-numbers', body: { personId: ANA, words: 'on time' }, authorization: 'Bearer nrs_session' }])
    answer = () => Response.json({ error: { code: 'not_found', message: 'Not found.' } }, { status: 404 })
    expect(await databases.numbers.find(ANA, '')).toEqual({ numbers: [], isMore: false })
    answer = () => new Response(null, { status: 503 })
    expect(await databases.numbers.find(ANA, '')).toBe('unreachable')
  })
})
