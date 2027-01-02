/** USE-10 (#2474): the same question twice and by two copies of the service, one that was lost, what ends it on the way, wrong requests, and the list of what somebody asked. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { MapAskStart } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { MESSAGE_RULES_FLAG } from '../../../modules/message-rules/switch.ts'
import { BUDGETS_FLAG } from '../../../modules/usage/budgets.ts'
import { type AskWorld, askWorld, CHECK, COUNT, count, first } from './ask-world.ts'

const QUESTION = 'How many customers do we have?'
let w: AskWorld
let colleague: Person

beforeAll(async () => {
  w = await askWorld()
  colleague = await w.w.signIn('colleague@a.test')
  await addMember(w.w, w.A, colleague, 'editor')
}, 120_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(async () => {
  w.model.reset()
  w.w.clock.now += 61_000
  await w.w.t.admin`delete from company_map_asked`
  await w.w.t.admin`delete from data_notes`
})
const start = async (who: Person = w.P.editor, by = w.app) => MapAskStart.parse((await by.call(who, 'GET', w.at())).body)
const plan = (statement = COUNT) => JSON.stringify({ statement, checkStatement: CHECK, look: { question: QUESTION, unit: 'customers', period: null, dataUntil: null, why: null, valueColumn: null, labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: null, because: null }, noteIds: [] })
/** One that another copy was answering when it went away. */
async function lost(o: { plan?: string; heldFor?: number } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const now = new Date(w.w.clock.now)
  const { createHash } = await import('node:crypto')
  const notes = createHash('sha256').update('[]').digest('hex')
  await w.w.t.admin`
    insert into company_map_asked (org_id, id, person_id, question, question_key, state, connection_id, plan, plan_notes, held_by, held_until, created_at)
    values (${w.A}, ${id}, ${w.P.editor.userId}, ${QUESTION}, ${'1'.repeat(64)}, 'running', ${o.plan ? w.sales.id : null}, ${o.plan ?? null}::text::jsonb, ${o.plan ? notes : null}, ${Bun.randomUUIDv7()}, ${new Date(now.getTime() + (o.heldFor ?? -1_000))}, ${now})`
  return id
}

describe('the same question twice', () => {
  test('at the same moment, in two copies of the service: the model works it out once, both get the same number, and there is one question in the list', async () => {
    const other = w.makeApp().app
    let free: () => void = () => undefined
    const waits = new Promise<void>((resolve) => { free = resolve })
    w.model.reset(async () => { await waits; return { calls: [count()] } })
    const id = Bun.randomUUIDv7()
    const all = [w.ask(QUESTION, { id }), w.ask(QUESTION, { id, by: other }), w.ask(QUESTION, { id })]
    while (w.model.asked.length === 0) await Bun.sleep(10)
    await Bun.sleep(600)
    free()
    const got = await Promise.all(all)
    expect(got.map(({ answer }) => answer?.card?.value)).toEqual(['200', '200', '200'])
    expect(got.filter(({ steps }) => steps.includes('wait'))).toHaveLength(2)
    expect(w.model.asked).toHaveLength(1)
    expect(await w.rows()).toHaveLength(1)
  })
  test('ten times after one another: never two numbers, and one question to the model', async () => {
    w.model.reset(first([count()]))
    const values: unknown[] = []
    for (let n = 0; n < 10; n += 1) values.push((await w.ask(QUESTION)).answer?.card?.value)
    expect(new Set(values)).toEqual(new Set(['200']))
    expect(w.model.asked).toHaveLength(1)
  })
  test('one whose copy is gone is taken over: with a plan it is only counted, without one it is worked out', async () => {
    const counted = await w.ask(QUESTION, { id: await lost({ plan: plan() }) })
    expect(counted.answer).toMatchObject({ result: 'card', card: { value: '200' } })
    expect(w.model.asked).toHaveLength(0)
    await w.w.t.admin`delete from company_map_asked`
    w.model.reset(first([count()]))
    expect((await w.ask(QUESTION, { id: await lost() })).answer).toMatchObject({ result: 'card', card: { value: '200' } })
    expect(w.model.asked).toHaveLength(1)
    expect((await w.rows()).map(({ state }) => state)).toEqual(['card'])
  })
  test('one that another copy still has is not worked out a second time; when that copy goes, it goes on here', async () => {
    const id = await lost({ plan: plan(), heldFor: 15_000 })
    const waiting = w.ask(QUESTION, { id })
    await Bun.sleep(700)
    expect(w.model.asked).toHaveLength(0)
    w.w.clock.now += 16_000
    const got = await waiting
    expect(got.steps).toEqual(['wait', 'count'])
    expect(got.answer?.card?.value).toBe('200')
  })
  test('somebody who closes the page: the question ends, and the next time it is answered', async () => {
    w.model.reset(() => ({ text: 'It is', hangs: true }))
    const id = Bun.randomUUIDv7()
    const stop = new AbortController()
    const res = await w.app.request(w.at(), { method: 'POST', headers: { ...authHeaders(w.P.editor, w.w.config.publicOrigin), 'content-type': 'application/json' }, body: JSON.stringify({ id, question: QUESTION }), signal: stop.signal })
    const reader = res.body!.getReader()
    while (w.model.asked.length === 0) await Bun.sleep(10)
    stop.abort()
    await reader.cancel().catch(() => undefined)
    for (let n = 0; n < 100 && (await w.rows())[0]?.state === 'running'; n += 1) await Bun.sleep(20)
    expect((await w.rows())[0]).toMatchObject({ state: 'failed' })
    w.model.reset(first([count()]))
    expect((await w.ask(QUESTION, { id })).answer?.card?.value).toBe('200')
    expect((await w.list()).items).toMatchObject([{ id, result: 'card' }])
  })
  test('one that is deleted while it is answered stays deleted, and nobody gets its number', async () => {
    w.model.reset(async () => { await w.app.call(w.P.editor, 'DELETE', w.at('/questions')); return { calls: [count()] } })
    const got = await w.ask(QUESTION)
    expect(got.error).toBe('gone')
    expect(got.answer).toBeUndefined()
    expect(await w.rows()).toEqual([])
  })
})

describe('what ends it on the way', () => {
  test('a model that refuses, answers too often, breaks, is cut or says nothing: a reason, the question stays, and it can be asked once more with the same id', async () => {
    for (const [says, error] of [[{ status: 401 }, 'credentials'], [{ status: 429 }, 'limited'], [{ status: 500 }, 'provider'], [{ status: 402 }, 'balance'], [{ text: 'I', breaks: true }, 'provider'], [{ text: 'I', isCut: true }, 'too_long']] as const) {
      w.model.reset(() => says)
      const got = await w.ask(QUESTION)
      expect([says, got.error, got.answer]).toEqual([says, error, undefined])
      expect((await w.rows()).at(-1)).toMatchObject({ id: got.id, state: 'failed', plan: null })
      w.model.reset(first([count()]))
      expect((await w.ask(QUESTION, { id: got.id })).answer?.card?.value).toBe('200')
      await w.w.t.admin`delete from company_map_asked`
    }
  }, 30_000)
  test('a new model that thinks until its answer is full gets more room once, and no more than that', async () => {
    const thinks = { isCut: true, usage: { in: 100, out: 4_000 } } as const
    w.model.reset((got, n) => (n === 1 ? thinks : first([count()])(got, n - 1)))
    expect((await w.ask(QUESTION)).answer?.card?.value).toBe('200')
    expect(w.model.asked.map(({ room }) => room)).toEqual([4_000, 16_000])
    expect(w.model.asked[1]!.talk.at(-1)).toContain('Think briefly this time')
    await w.w.t.admin`delete from company_map_asked`
    w.model.reset(() => thinks)
    expect((await w.ask(QUESTION)).error).toBe('provider')
    expect(w.model.asked.map(({ room }) => room)).toEqual([4_000, 16_000])
    await w.w.t.admin`delete from company_map_asked`
  })
  test('nobody has a model: the page knows before, and a question says so', async () => {
    await w.w.t.admin`update org_ai_connections set preset_id = 'nowhere' where org_id = ${w.A}`
    try {
      expect(await start()).toMatchObject({ waits: 'model', may: { connect: false, setModel: false } })
      expect(await start(w.P.owner)).toMatchObject({ waits: 'model', may: { connect: true, setModel: true } })
      expect((await w.ask(QUESTION)).error).toBe('no_model')
    } finally {
      await w.w.t.admin`update org_ai_connections set preset_id = 'deepseek' where org_id = ${w.A}`
    }
  })
  test('a budget that is used up says whose it was, and nothing is asked', async () => {
    await w.flag(BUDGETS_FLAG, true)
    try {
      expect((await w.app.call(w.P.owner, 'POST', `/api/v1/orgs/${w.A}/budgets`, { scope: 'each_person', period: 'month', amountUsd: 1 })).status).toBe(200)
      w.model.reset(() => ({ calls: [['find_tables', { source: 'shop', words: 'customer' }]], usage: { in: 9_000_000, out: 10 } }))
      const got = await w.ask(QUESTION)
      expect(got.error).toBe('budget')
      expect(got.lines.at(-1)).toMatchObject({ end: { limitKey: 'budget', scope: 'person' } })
      const before = w.model.asked.length
      expect((await w.ask('How many orders?')).error).toBe('budget')
      expect(w.model.asked).toHaveLength(before)
      // another person has a budget of their own
      w.model.reset(first([count()]))
      expect((await w.ask(QUESTION, { who: colleague })).answer?.card?.value).toBe('200')
    } finally {
      for (const table of ['spend_requests', 'spend_notices', 'spend_budgets', 'spend_entries', 'spend_buckets', 'spend_purses']) await w.w.t.admin.unsafe(`delete from ${table}`)
      await w.flag(BUDGETS_FLAG, false)
    }
  })
  test('the limit of a day at the source ends it with its words, and not with a number', async () => {
    await w.x.change(w.sales.id, { limits: { ...w.sales.limits, personDayBytes: 1_000_000 } })
    const now = new Date(w.w.clock.now)
    await w.w.t.admin`
      insert into data_questions (org_id, id, connection_id, connection_name, user_id, title, statement, state, read_bytes, asked_at, seen_at)
      values (${w.A}, ${Bun.randomUUIDv7()}, ${w.sales.id}, 'shop', ${w.P.editor.userId}, 'Much', 'select 1', 'ok', 1000000, ${now}, ${now})`
    try {
      w.model.reset(first([count()]))
      const got = await w.ask(QUESTION)
      expect(got.answer).toMatchObject({ result: 'no', card: null, no: { why: 'limit' } })
      // it does not go round and round against a limit
      expect(w.model.asked).toHaveLength(1)
      w.model.reset(first([count()]))
      expect((await w.ask(QUESTION, { who: colleague })).answer?.card?.value).toBe('200')
    } finally {
      await w.w.t.admin`delete from data_questions where title = 'Much'`
      await w.x.change(w.sales.id, { limits: w.sales.limits })
    }
  })
  test('what a rule of the organisation hides from models: the model sees a sign, the source gets the value, and the list has the sign', async () => {
    await w.flag(MESSAGE_RULES_FLAG, true)
    try {
      const made = await w.app.call(w.P.owner, 'POST', `/api/v1/orgs/${w.A}/message-rules`, { name: 'No addresses', what: { kind: 'personal', kinds: ['email'] }, then: 'hide' })
      expect(made.status).toBe(201)
      w.model.reset((got) => {
        const sign = /\[email 1 \w{5}\]/.exec(got.talk[0]!)![0]
        return { calls: [count({ sql: `select count(*) as n from sales.customers where email = '${sign}'`, check_sql: `select count(id) as n from sales.customers where email = '${sign}'` })] }
      })
      // the statement that is sent to the shop holds the address that the person named, and stands beside the question for the one who asked
      w.x.wrote.push('data_questions.statement')
      const got = await w.ask('How many customers have the address hidden-7@acme.test?')
      expect(JSON.stringify(w.model.asked)).not.toContain('hidden-7@')
      expect(got.answer?.card?.value).toBe('1')
      expect((await w.list()).items[0]!.question).toMatch(/^How many customers have the address \[email 1 \w{5}\]\?$/)
      // and what stands in a note, in the statement of the question before and in the rows that it looks at
      await w.x.call(w.P.editor, 'POST', `${w.x.at(w.sales.id)}/notes`, { about: { term: 'test customer' }, note: 'The one of hidden-3@acme.test.' }, 201)
      w.model.reset(first([['look_at_rows', { source: 'shop', title: 'Addresses', sql: 'select email from sales.customers order by id limit 9' }]], [count()]))
      expect((await w.ask('And all of them?', { follows: got.id })).answer?.card?.value).toBe('200')
      expect(w.told()).toMatch(/\[email \d+ \w{5}\]/)
      expect(JSON.stringify(w.model.asked)).toContain('test customer')
      expect(JSON.stringify(w.model.asked)).not.toMatch(/hidden-\d+@/)
    } finally {
      await w.w.t.admin`delete from message_rule_hits`
      await w.w.t.admin`delete from org_message_rules`
      await w.flag(MESSAGE_RULES_FLAG, false)
    }
  })
})

describe('who may ask, and what a request has to say', () => {
  test('whoever only reads, somebody outside, a token and nobody: refused, and the switch ends all of it', async () => {
    const body = { id: Bun.randomUUIDv7(), question: QUESTION }
    const calls: Array<[string, string, unknown?]> = [['POST', w.at(), body], ['GET', w.at('/questions')], ['DELETE', w.at('/questions')], ['DELETE', w.at(`/questions/${body.id}`)]]
    // one that may ask the databases, and one that may not: what somebody asked is theirs alone, so no program reads it.
    // A program asks with the first one as its person does (`programs.integration.ts`), and hears with the second one that the right for it is missing.
    const tokens = [await mintToken(w.w, w.A, w.P.editor, ['org:read', 'data:read']), await mintToken(w.w, w.A, w.P.editor, ['org:read'])]
    for (const [method, path, sent] of calls) {
      expect([method, path, (await w.app.call(w.P.viewer, method, path, sent)).status]).toEqual([method, path, 403])
      expect([method, path, (await w.app.call(w.outsider, method, path, sent)).status]).toEqual([method, path, 404])
      for (const [at, token] of tokens.entries()) if (method !== 'POST' || at === 1) expect([method, path, (await callWith(w.app, token, method, path, sent)).status]).toEqual([method, path, method === 'POST' ? 403 : 401])
      expect([method, path, (await w.app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(sent ? { body: JSON.stringify(sent) } : {}) })).status]).toEqual([method, path, 401])
    }
    expect((await w.app.call(w.outsider, 'GET', w.at())).status).toBe(404)
    await w.flag('cloud.company_map', false)
    try {
      for (const [method, path, sent] of [...calls, ['GET', w.at()] as [string, string]]) {
        const { status, body: said } = await w.app.call(w.P.owner, method, path, sent)
        expect([method, path, status, said.error.code]).toEqual([method, path, 403, 'feature_disabled'])
      }
    } finally {
      await w.flag('cloud.company_map', true)
    }
    expect(w.model.asked).toHaveLength(0)
    expect(await w.rows()).toEqual([])
  })
  test('the start says what is missing, to each what they can do about it', async () => {
    expect(await start(w.P.viewer)).toEqual({ waits: 'right', may: { connect: false, setModel: false }, sources: [], examples: [] })
    expect(await start()).toMatchObject({ waits: null, sources: [{ name: 'shop', about: 'Customers and orders' }] })
    await w.flag('cloud.data_agent', false)
    expect(await start()).toMatchObject({ waits: 'off', sources: [] })
    expect((await w.ask(QUESTION)).error).toBe('off')
    await w.flag('cloud.data_agent', true)
    await w.w.t.admin`update data_connections set is_paused = true`
    expect(await start(w.P.owner)).toMatchObject({ waits: 'ready', may: { connect: true } })
    expect((await w.ask(QUESTION)).error).toBe('source')
    await w.w.t.admin`update data_connections set is_paused = false, audience = 'people'`
    expect(await start()).toMatchObject({ waits: 'source', sources: [], examples: [] })
    await w.w.t.admin`update data_connections set audience = 'everyone'`
  })
  test('the first page offers Ask only to who has an answer there, and says nothing of it to anybody else', async () => {
    const offered = async (who = w.P.editor) => {
      const { status, body } = await w.app.call(who, 'GET', `/api/v1/orgs/${w.A}/home`)
      expect(status).toBe(200)
      return 'asks' in body ? body.asks : 'not said'
    }
    expect([await offered(), await offered(w.P.owner)]).toEqual([true, true])
    expect(await offered(w.P.viewer)).toBe('not said')
    for (const key of ['cloud.company_map', 'cloud.data_agent']) {
      await w.flag(key, false)
      try { expect([key, await offered(w.P.owner)]).toEqual([key, 'not said']) } finally { await w.flag(key, true) }
    }
    for (const [off, on] of [["is_paused = true", "is_paused = false"], ["audience = 'people'", "audience = 'everyone'"]] as const) {
      await w.w.t.admin.unsafe(`update data_connections set ${off}`)
      try { expect([off, await offered()]).toEqual([off, 'not said']) } finally { await w.w.t.admin.unsafe(`update data_connections set ${on}`) }
    }
    // without a model nobody would answer
    await w.w.t.admin`update org_ai_connections set preset_id = 'nowhere' where org_id = ${w.A}`
    try { expect(await offered()).toBe('not said') } finally { await w.w.t.admin`update org_ai_connections set preset_id = 'deepseek' where org_id = ${w.A}` }
    expect(await offered()).toBe(true)
  })
  test('examples are what fits this person: kept pages and words first, then tables that nobody warns of', async () => {
    expect((await start()).examples.map(({ kind }) => kind)).toEqual(['table', 'table', 'table', 'table'])
    const note = (about: object, text: string) => w.x.call(w.P.editor, 'POST', `${w.x.at(w.sales.id)}/notes`, { about, note: text }, 201)
    await note({ term: 'turnover' }, 'Paid orders, without tax.')
    for (const table of ['big', 'contact_list', 'totals']) await note({ schema: 'sales', table }, 'Never use this one.')
    expect((await start()).examples).toEqual([{ kind: 'term', text: 'turnover', connection: 'shop' }, { kind: 'table', text: 'sales.customers', connection: 'shop' }, { kind: 'table', text: 'sales.orders', connection: 'shop' }])
    // a table that somebody says something about, as the company map does, comes before one that nobody knows
    await note({ schema: 'sales', table: 'orders' }, 'One row for each order.')
    expect((await start()).examples.map(({ text }) => text)).toEqual(['turnover', 'sales.orders', 'sales.customers'])
    // what a word counts that no table has is not to be seen: it comes after the words about different tables
    for (const term of ['late', 'order value', 'open orders', 'customers from Berlin']) await note({ term }, 'Made up for this test.')
    expect((await start()).examples.map(({ text }) => text)).toEqual(['customers from Berlin', 'open orders', 'order value', 'late'])
  })
  test.each([
    ['question', { question: '' }], ['question', { question: '   ' }], ['question', { question: 'x'.repeat(4_001) }], ['question', { question: null }], ['question', { question: 7 }], ['id', { id: 'not-an-id' }], ['id', { id: undefined }], ['follows', { follows: 'x' }], ['timeZone', { timeZone: 'Mars/Base' }],
  ])('a wrong %s is named: %j', async (field, over) => {
    const res = await w.app.call(w.P.editor, 'POST', w.at(), { id: Bun.randomUUIDv7(), question: QUESTION, ...over })
    expect(res.status).toBe(400)
    expect(res.body.error.details.map(({ path }: { path: string }) => path)).toEqual([`body.${field}`])
  })
  test('a field that nobody knows, one that is too much, a wrong list and a wrong address', async () => {
    expect((await w.app.call(w.P.editor, 'POST', w.at(), { id: Bun.randomUUIDv7(), question: QUESTION, sql: 'select 1' })).status).toBe(400)
    expect((await w.app.call(w.P.editor, 'POST', w.at(), { id: Bun.randomUUIDv7(), question: 'x'.repeat(70_000) })).status).toBe(413)
    for (const query of ['cursor=x', 'limit=0', 'limit=1000', `query=${'x'.repeat(201)}`]) expect([query, (await w.app.call(w.P.editor, 'GET', `${w.at('/questions')}?${query}`)).status]).toEqual([query, 400])
    expect((await w.app.call(w.P.editor, 'DELETE', w.at('/questions/x'))).status).toBe(400)
    expect((await w.app.call(w.P.editor, 'DELETE', w.at(`/questions/${Bun.randomUUIDv7()}`))).status).toBe(404)
  })
  test('4,000 characters, other scripts and markup are a question like any other', async () => {
    for (const question of ['ż'.repeat(4_000), 'كم عدد العملاء؟', '<b>How many</b> customers? \'; drop table sales.customers; --', 'Ilu mamy klientów?']) {
      w.model.reset(first([count()]))
      const got = await w.ask(question)
      expect(got.answer?.card?.value).toBe('200')
      expect(got.answer?.question).toBe(question)
      expect(got.answer?.card?.question).toBe(question.slice(0, 300))
    }
  })
})

describe('what somebody asked', () => {
  const some = async (n: number, who: Person = w.P.editor) => {
    await w.w.t.admin`
      insert into company_map_asked (org_id, id, person_id, question, question_key, state, reasons, created_at, ended_at)
      select ${w.A}, gen_random_uuid(), ${who.userId}, 'Question ' || n || ' about 100% of a_b', lpad(n::text, 64, '0'), 'none', '[]'::jsonb, ${new Date(w.w.clock.now - 3_600_000)}::timestamptz + n * interval '1 second', ${new Date(w.w.clock.now)} from generate_series(1, ${n}) n`
  }
  test('pages of it, the newest first, and a search that takes its words as they are', async () => {
    await some(120)
    await some(3, colleague)
    const seen: string[] = []
    for (let cursor: string | null = ''; cursor !== null; ) {
      const page = await w.list(w.P.editor, `limit=50${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)
      seen.push(...page.items.map(({ question }) => question))
      cursor = page.nextCursor
    }
    expect(seen).toHaveLength(120)
    expect(seen[0]).toBe('Question 120 about 100% of a_b')
    expect(new Set(seen).size).toBe(120)
    // each of the words is somewhere in it, also inside of another
    expect((await w.list(w.P.editor, 'query=question%2012')).items.map(({ question }) => question.split(' ')[1])).toEqual(['120', '112', '12'])
    expect((await w.list(w.P.editor, 'query=100%25%20of%20a_b')).items).toHaveLength(25)
    expect((await w.list(w.P.editor, 'query=12%25')).items).toEqual([])
    expect((await w.list(w.P.editor, 'query=axb')).items).toEqual([])
  })
  test('goes by the person: one, all, after 90 days, with them and with the source', async () => {
    w.model.reset(first([count()]))
    const one = await w.ask(QUESTION)
    await some(4)
    expect((await w.app.call(w.P.editor, 'DELETE', w.at(`/questions/${one.id}`))).body).toEqual({ forgotten: 1 })
    expect((await w.list()).items).toHaveLength(4)
    // what the source was asked stays in its record
    expect(await w.asked()).toBeGreaterThan(0)
    expect((await w.app.call(w.P.editor, 'DELETE', w.at('/questions'))).body).toEqual({ forgotten: 4 })
    await some(2)
    await w.w.t.admin`update company_map_asked set created_at = ${new Date(w.w.clock.now - 89 * 86_400_000)}`
    await some(1, colleague)
    await w.w.t.admin`update company_map_asked set created_at = ${new Date(w.w.clock.now - 91 * 86_400_000)} where person_id = ${colleague.userId}`
    await w.due()
    expect((await w.rows()).map(({ person_id }) => person_id)).toEqual([w.P.editor.userId, w.P.editor.userId])
  })
  test('the same words stand there once, with the last time, and go for each time that they were asked', async () => {
    w.model.reset(first([count()], [count()], [count()], [count()], [count()]))
    await w.app.call(w.P.editor, 'DELETE', w.at('/questions'))
    const one = await w.ask(QUESTION)
    const other = await w.ask('How many orders do we have?')
    const after = await w.ask('And in Berlin?', { follows: one.id })
    // typed in another way, and after another question
    const last = await w.ask(`  ${QUESTION.toUpperCase().replace(/[?!.]+$/, '')} `)
    const alone = await w.ask('And in Berlin?')
    const mine = async (query = '') => (await w.list(w.P.editor, query)).items.map(({ id }) => id)
    expect(await mine()).toEqual([alone.id, last.id, after.id, other.id])
    // page by page too, and nothing stands on two of them
    const [begin, seen] = [await w.list(w.P.editor, 'limit=2'), [] as string[]]
    for (let page = begin; ; page = await w.list(w.P.editor, `limit=2&cursor=${encodeURIComponent(page.nextCursor!)}`)) {
      seen.push(...page.items.map(({ id }) => id))
      if (page.nextCursor === null) break
    }
    expect(seen).toEqual([alone.id, last.id, after.id, other.id])
    // a colleague asks the same: each has their own, and one that is gone for somebody stays for the other
    await w.ask(QUESTION, { who: colleague })
    expect((await w.app.call(colleague, 'DELETE', w.at(`/questions/${last.id}`))).status).toBe(404)
    expect((await w.app.call(w.P.editor, 'DELETE', w.at(`/questions/${last.id}`))).body).toEqual({ forgotten: 2 })
    expect(await mine()).toEqual([alone.id, after.id, other.id])
    expect((await w.app.call(w.P.editor, 'DELETE', w.at(`/questions/${one.id}`))).status).toBe(404)
    expect((await w.list(colleague)).items).toHaveLength(1)
    await w.app.call(colleague, 'DELETE', w.at('/questions'))
  })
  test('the question that another one went on from can go, and the other one stays', async () => {
    w.model.reset(first([count()], [count()]))
    const one = await w.ask(QUESTION)
    const two = await w.ask('And in Berlin?', { follows: one.id })
    await w.app.call(w.P.editor, 'DELETE', w.at(`/questions/${one.id}`))
    expect((await w.list()).items).toMatchObject([{ id: two.id, follows: null }])
  })
  test('a source that is deleted takes along how it was counted', async () => {
    const other = await w.x.connected(w.shop.body({ name: 'second shop' }), { seen: { schemas: ['sales'], tables: [] } })
    w.model.reset(first([count({ source: 'second shop' })]))
    expect((await w.ask(QUESTION)).answer?.connection?.name).toBe('second shop')
    await w.x.call(w.P.admin, 'DELETE', w.x.at(other.id))
    expect(await w.rows()).toEqual([])
  })
})
