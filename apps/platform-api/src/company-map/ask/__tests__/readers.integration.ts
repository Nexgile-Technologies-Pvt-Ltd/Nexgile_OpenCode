/**
 * USE-4 (#2468): one question whose answer several people will read, such as everybody in a channel. What is counted is what each of them may see, whoever asks; the source itself is only there
 * when each of them may ask it; and what changes while it is counted holds the answer back.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { DataRowRules, MapAskLine } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import type { RowsPart } from '../../../data-connections/ask.ts'
import { dataEnv } from '../../../data-connections/env.ts'
import { askTheMap } from '../answer.ts'
import { type AskWorld, askWorld, count, first } from './ask-world.ts'

let w: AskWorld
let env: ReturnType<typeof dataEnv>
let north: Person
let both: Person
let south: Person
let nowhere: Person

const QUESTION = 'How many customers do we have?'
const all = (name: string): DataRowRules['tables'][number] => ({ schema: 'sales', name, sees: 'all', column: null, is: null, field: null })
const RULES = (): DataRowRules => ({ by: 'column', tables: [{ schema: 'sales', name: 'customers', sees: 'own', column: 'city', is: 'field', field: 'city' }, all('orders')] })
const ORDERS = count({ sql: 'select count(*) as n from sales.orders', check_sql: 'select sum(n) as n from (select customer_id, count(*) as n from sales.orders group by customer_id) by_customer' })

beforeAll(async () => {
  w = await askWorld()
  env = w.makeApp().env
  const member = async (name: string, cities: string[] | null): Promise<Person> => {
    const who = await w.w.signIn(`${name}@a.test`)
    await addMember(w.w, w.A, who, 'editor')
    if (cities) await w.w.t.admin`insert into data_people (org_id, user_id, fields, updated_at) values (${w.A}, ${who.userId}, ${JSON.stringify({ city: cities })}::text::jsonb, now())`
    return who
  }
  ;[north, both, south, nowhere] = [await member('north', ['Berlin']), await member('both', ['Berlin', 'K\u00f6ln']), await member('south', ['K\u00f6ln']), await member('nowhere', null)]
  await w.x.change(w.sales.id, { rows: RULES() })
}, 120_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(async () => {
  w.model.reset()
  w.w.clock.now += 61_000
  await w.w.t.admin`delete from company_map_asked`
  await w.w.t.admin`delete from data_questions`
})

interface Got { said: string; card: Extract<MapAskLine, { answer: unknown }>['answer']['card'] | null; no: string | null; part: readonly RowsPart[]; id: string }
async function ask(who: Person, readers: Person[] | null, { question = QUESTION, follows = null, id = Bun.randomUUIDv7(), isReadByAll = readers !== null }: { question?: string; follows?: string | null; id?: string; isReadByAll?: boolean } = {}): Promise<Got> {
  const lines: MapAskLine[] = []
  let part: readonly RowsPart[] = []
  await askTheMap(w.w.deps, env, {
    orgId: w.A, userId: who.userId, manages: who === w.P.admin, id, question, follows, timeZone: 'Europe/Berlin', isReadByAll, ...(readers && { readers: readers.map(({ userId }) => userId) }),
    mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) }, onPart: (to) => { part = to },
  })
  const last = lines.at(-1)!
  const answer = 'answer' in last ? last.answer : null
  return { said: answer?.result ?? ('error' in last ? last.error : '?'), card: answer?.card ?? null, no: answer?.no?.message ?? null, part, id }
}

test('the number is the one of the rows that everybody may see, whoever asks, and it is said which', async () => {
  for (const [who, readers] of [[both, [both, north]], [north, [north, both]], [north, [north]]] as const) {
    w.model.reset(first([count()]))
    const got = await ask(who, [...readers])
    expect([got.said, got.card?.value, got.part]).toEqual(['card', '100', [{ table: 'sales.customers', column: 'city', values: ['Berlin'] }]])
  }
  // the same person alone
  w.model.reset(first([count()]))
  expect((await ask(both, null)).card?.value).toBe('200')
})

test('with nothing in common there is no number and no model gets around it, also for whoever looks after the source', async () => {
  for (const [who, readers] of [[north, [north, south]], [both, [both, nowhere]], [w.P.admin, [w.P.admin, both]]] as const) {
    w.model.reset(first([count()], [count({ sql: 'select 200 as n', check_sql: null, no_check: 'none' })]))
    const got = await ask(who, [...readers])
    expect([got.said, got.card, w.model.asked.length]).toEqual(['no', null, 1])
    expect(got.no).toContain('no row that everybody who reads this answer may see')
  }
  // what is the same for everybody is there
  w.model.reset(first([ORDERS]))
  const open = await ask(north, [north, south, nowhere], { question: 'How many orders do we have?' })
  expect([open.said, open.part]).toEqual(['card', []])
})

test('a source is there only when each of them may ask it: one who may not, who left, or whose right is gone', async () => {
  const outsider = w.P.viewer
  await w.x.change(w.sales.id, { audience: { of: 'people', people: [north.userId, both.userId] } })
  w.model.reset(first([count()]))
  expect((await ask(both, [both, north])).card?.value).toBe('100')
  // whoever looks after the connections may ask it without being named
  w.model.reset(first([ORDERS]))
  expect((await ask(north, [north, w.P.admin], { question: 'How many orders do we have?' })).said).toBe('card')
  for (const one of [outsider, south, { ...south, userId: Bun.randomUUIDv7() }]) {
    w.model.reset(first([count()]))
    expect([(await ask(both, [both, one])).said, w.model.asked.length]).toEqual(['source', 0])
  }
  await w.x.change(w.sales.id, { audience: { of: 'everyone', people: [] } })
  const away = await w.w.signIn('away@a.test')
  await addMember(w.w, w.A, away, 'editor')
  w.model.reset(first([ORDERS]))
  expect((await ask(north, [north, away], { question: 'How many orders do we have?' })).said).toBe('card')
  await w.w.t.admin`update memberships set ends_at = now() - interval '1 minute' where org_id = ${w.A} and user_id = ${away.userId}`
  expect((await ask(north, [north, away], { question: 'How many orders are there?' })).said).toBe('source')
})

test('what somebody was told alone is no beginning for the answer to others, and a question of somebody else before it is', async () => {
  w.model.reset(first([count()]))
  await ask(both, null)
  w.model.reset(first([count()]))
  const shared = await ask(both, [both, north])
  expect([shared.card?.value, w.model.asked.length]).toEqual(['100', 1])
  w.model.reset(first([count({ sql: "select count(*) as n from sales.customers where city = 'Berlin'", check_sql: null, no_check: 'none' })]))
  const next = await ask(north, [both, north], { question: 'And only in Berlin?', follows: shared.id })
  expect(next.card?.value).toBe('100')
  expect(w.model.asked[0]!.instructions + w.model.asked[0]!.talk.join('\n')).toContain(QUESTION)
  // alone, the question of somebody else is not there
  w.model.reset(first([count()]))
  await ask(north, null, { question: 'And only in Berlin?', follows: shared.id })
  expect(w.model.asked[0]!.instructions + w.model.asked[0]!.talk.join('\n')).not.toContain(QUESTION)
})

test('a value that somebody loses while the question runs holds the answer back', async () => {
  let isTaken = false
  const { sessions } = env
  const read = sessions.read.bind(sessions)
  sessions.read = async (...args) => {
    const answer = await read(...args)
    if (!isTaken) { isTaken = true; await w.w.t.admin`update data_people set fields = ${JSON.stringify({ city: ['Hamburg'] })}::text::jsonb where org_id = ${w.A} and user_id = ${north.userId}` }
    return answer
  }
  try {
    w.model.reset(first([count()], [count()]))
    const got = await ask(both, [both, north])
    expect([isTaken, got.said, got.card, got.part]).toEqual([true, 'no', null, []])
    expect(got.no).toContain('changed')
  } finally {
    sessions.read = read
    await w.w.t.admin`update data_people set fields = ${JSON.stringify({ city: ['Berlin'] })}::text::jsonb where org_id = ${w.A} and user_id = ${north.userId}`
  }
})
