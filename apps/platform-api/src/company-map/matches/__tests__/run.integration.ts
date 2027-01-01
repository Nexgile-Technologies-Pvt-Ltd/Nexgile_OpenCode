/** ONE-3 (#2443): two lists out of two databases become pairs of keys: by the one way to a source, in portions, inside the limits, and with no value of a record on our side. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { cleanRecord, decide, RowsForMatch } from '@nexgile/data-across/match'
import { openList, readList, stateOf } from '../lists.ts'
import { type Before, type Ran, type RunOptions, runMatch, type Step } from '../run.ts'
import { NoMatch } from '../why.ts'
import { type ListsWorld, listsWorld, put } from './lists-world.ts'

let w: ListsWorld
beforeAll(async () => {
  w = await listsWorld({ seed: 11, left: 300, right: 300, both: 220 })
  await w.x.change(w.supportDb.id, { limits: { ...w.supportDb.limits, rows: 70 } })
}, 120_000)
afterAll(() => w?.close(), 60_000)

const never = new AbortController().signal
const run = (over: Partial<RunOptions> = {}, match = w.match, reader = w.editor): Promise<Ran> => runMatch(w.x.env, reader, match, { isKept: false, ...over }, never)
const whyNot = (run: Promise<unknown>): Promise<string> => run.then(() => 'it worked', (error: unknown) => { if (!(error instanceof NoMatch)) throw error; return `${error.reason}: ${error.message}` })
const questions = async (since: Date) => ((await w.x.w.t.admin`select title, statement, state, user_id as "userId", connection_name as at, row_count as rows from data_questions where asked_at >= ${since} order by id`) as Array<{ title: string; statement: string; state: string; userId: string; at: string; rows: number }>).map((row) => ({ ...row }))
/** The clock of this world stands still, so each test takes its own minute. */
const minute = (): Date => new Date((w.x.w.clock.now += 60_000))

describe('a match of two sources', () => {
  test('finds what the method finds in the same lists, and reads each in portions through the one way to a source', async () => {
    const begun = minute()
    const steps: Step[] = []
    const ran = await run({ onStep: (step) => steps.push(step) })
    if (ran.kind !== 'all') throw new Error(ran.kind)
    const { left, right, truth } = w.lists
    const byHand = decide(left.toSorted((a, b) => Number(a[0]) - Number(b[0])).map(cleanRecord), right.toSorted((a, b) => (a[0] < b[0] ? -1 : 1)).map(cleanRecord))
    expect(ran.pairs.length).toBe(byHand.pairs.length)
    expect(ran.numbers).toMatchObject({ lefts: 300, rights: 300, without: { lefts: 0, rights: 0 }, none: 300 - byHand.pairs.length })
    const sure = ran.pairs.filter(({ result }) => result === 'same')
    expect(sure.length).toBeGreaterThan(180)
    expect(sure.filter(({ left, right }) => truth.get(left) === right).length / sure.length).toBeGreaterThan(0.97)
    expect(ran.states).toEqual({ from: { rows: 300, newest: { at: expect.any(String) as unknown as string, rows: 300 } }, to: { rows: 300, newest: { at: expect.any(String) as unknown as string, rows: 300 } } })

    const asked = await questions(begun)
    expect(new Set(asked.map(({ state }) => state))).toEqual(new Set(['ok']))
    expect(new Set(asked.map(({ userId }) => userId))).toEqual(new Set([w.editor.userId]))
    // 70 and then 69 new ones each time, because the last record comes once more
    expect(asked.filter(({ at, rows }) => at === 'Support' && rows > 1).map(({ rows }) => rows)).toEqual([70, 70, 70, 70, 24])
    expect(asked.filter(({ at, rows }) => at === 'CRM' && rows > 1)).toHaveLength(1)
    expect(asked.find(({ rows }) => rows === 24)).toMatchObject({ title: 'Match: Clients of Support, records from 277' })
    // no key and no value stands in what is written down of them
    for (const { statement } of asked) for (const row of [...left.slice(0, 20), ...right.slice(0, 20)]) for (const value of row) if (value !== null && value.length > 3) expect(statement).not.toContain(value)
    expect(steps[0]).toEqual({ at: 'looking' })
    expect(steps.at(-1)).toEqual({ at: 'matching' })
    expect(steps.filter((step) => step.at === 'reading').at(-1)).toEqual({ at: 'reading', from: 300, to: 300, of: 600 })
  }, 60_000)

  test('compares several columns as one field, and a key of two columns is one', async () => {
    const { support, x, editor, match } = w
    await support.admin.query(`create table sales.split ("Land" text, "No" int, first text, last text, mobile text, landline text, primary key ("Land", "No")); grant select on sales.split to ${support.reader};
      insert into sales.split values ('DE', 1, 'Anna', 'Example', '+49 170 5550001', null), ('DE', 2, ' ', null, null, null), ('FR', 1, 'Zoé', 'Exemple', null, '01 55 50 00 02'), ('F", "R', 1, 'x', null, '1', '2')`)
    await x.call(x.P.admin, 'POST', `${x.at(w.supportDb.id)}/check`, undefined, 202)
    await x.work()
    const open = await openList(x.env, editor, { ...match.from, table: 'sales.split', key: ['Land', 'No'], fields: [{ as: 'name', columns: ['first', 'last'] }, { as: 'phone', columns: ['mobile', 'landline'] }], changed: null })
    const into = new RowsForMatch()
    await readList(x.env, editor, open, into, { most: 10 }, never)
    const rows = new TextDecoder().decode(into.pieces[0]).trim().split('\n').map((line) => JSON.parse(line) as Array<string | null>)
    expect(rows.map(([key, name, , , , , phone]) => [key, name, phone])).toEqual([
      ['["DE","1"]', 'Anna Example', '+49 170 5550001'], ['["DE","2"]', null, null], ['["F\\", \\"R","1"]', 'x', '1, 2'], ['["FR","1"]', 'Zoé Exemple', '01 55 50 00 02'],
    ])
    into.forget()
    expect([into.pieces.length, into.count]).toEqual([0, 0])
  })
  test('names of tables and columns with capitals, spaces and words of SQL, and keys that look like a statement, are names and values', async () => {
    const { support, x, editor, match } = w
    const keys = ["'; DROP TABLE sales.clients; --", "O'Brien", 'a\\b', '/* x */', '$1', '顧客', ' ', '-0', '1900-01-01', '99999999999999999999999999999999999999'].sort()
    await support.admin.query(`create table sales."Order by Kunden" ("Primary" text primary key, "select" text, "Tel. 'mobil'" text); grant select on sales."Order by Kunden" to ${support.reader}`)
    await support.admin.query(`insert into sales."Order by Kunden" select k, k, k from jsonb_array_elements_text($1::jsonb) k`, [JSON.stringify(keys)])
    await x.call(x.P.admin, 'POST', `${x.at(w.supportDb.id)}/check`, undefined, 202)
    await x.work()
    const open = await openList(x.env, editor, { ...match.from, table: 'sales.Order by Kunden', key: ['Primary'], fields: [{ as: 'name', columns: ['select'] }, { as: 'phone', columns: ["Tel. 'mobil'"] }], changed: null })
    // three in each portion: the last key of each stands in the next statement
    const into = new RowsForMatch()
    await readList(x.env, editor, { ...open, portion: 3 }, into, { most: 10 }, never)
    const rows = into.pieces.flatMap((piece) => new TextDecoder().decode(piece).trim().split('\n').map((line) => JSON.parse(line) as Array<string | null>))
    expect(rows.map(([key]) => key).sort()).toEqual(keys)
    expect(rows.filter(([key, name]) => key !== ' ' && key !== name)).toEqual([])
    expect((await support.admin.query('select count(*)::int as n from sales.clients')).rows).toEqual([{ n: w.lists.left.length }])
  })
})

describe('says before it reads', () => {
  test('that a source is not open for this person, which is the same as no source', async () => {
    const { x, crmDb, match } = w
    await x.change(crmDb.id, { audience: { of: 'people', people: [x.P.admin.userId] } })
    try {
      const begun = minute()
      expect(await whyNot(run())).toBe('no_source: The source of “Customers of the CRM” is not there any more, or you may not ask it.')
      expect(await whyNot(run({}, { ...match, to: { ...match.to, connectionId: Bun.randomUUIDv7() } }))).toBe('no_source: The source of “Customers of the CRM” is not there any more, or you may not ask it.')
      expect(await questions(begun)).toEqual([])
      // somebody of another organisation has neither of them
      expect(await whyNot(run({}, match, { orgId: x.c.orgB.id, userId: x.outsider.userId, manages: true }))).toStartWith('no_source: ')
    } finally {
      await x.change(crmDb.id, { audience: { of: 'everyone', people: [] } })
    }
  })

  test('that a table or a column is gone, hidden or has no key', async () => {
    const { x, supportDb, match } = w
    const from = (over: Partial<typeof match.from>) => whyNot(run({}, { ...match, from: { ...match.from, ...over } }))
    const begun = minute()
    expect(await from({ table: 'sales.nowhere' })).toStartWith('no_table: The table sales.nowhere of “Clients of Support” cannot be asked')
    expect(await from({ table: 'hr.people' })).toStartWith('no_table: ')
    expect(await from({ key: [] })).toStartWith('no_key: ')
    expect(await from({ changed: 'since_when' })).toBe('no_column: The table of “Clients of Support” has no column “since_when” any more.')
    for (const shown of ['nothing', 'last_four'] as const) {
      await x.change(supportDb.id, { hidden: [{ schema: null, table: null, column: 'phone', shown }] })
      expect(await from({})).toBe('hidden_column: The column “phone” of “Clients of Support” is hidden from everybody who asks, so it cannot be compared. Take it out of the match, or show it under Settings, Databases.')
      expect(await from({ fields: [{ as: 'name', columns: ['name'] }], key: ['phone'] })).toStartWith('hidden_column: ')
    }
    await x.change(supportDb.id, { hidden: [] })
    expect(await questions(begun)).toEqual([])
  })

  test('that a list is too large, for the match, for this machine, and for the day of this person', async () => {
    const { x, supportDb, support, match } = w
    await support.admin.query(`create table sales.many as select n as "No", 'Client ' || n as name, timestamptz '2026-12-01' as changed_at from generate_series(1, 50001) n; create table sales.more as select n as "No", 'x'::text as name from generate_series(1, 200001) n; grant select on sales.many, sales.more to ${support.reader}; analyze sales.many`)
    await x.call(x.P.admin, 'POST', `${x.at(supportDb.id)}/check`, undefined, 202)
    await x.work()
    const large = { ...match, from: { ...match.from, table: 'sales.many', fields: [{ as: 'name' as const, columns: ['name'] }] } }
    expect(await whyNot(run({}, large))).toStartWith('too_many_anew: “Clients of Support” has 50,001 records. A match whose pairs are not kept is made for each question and takes at most 50,000 of each list. Keep the pairs')
    expect(await whyNot(run({ isKept: true }, large))).toStartWith('portions: Reading “Clients of Support” would take 725 questions, because this connection gives at most 70 rows in one answer, and a match asks at most 500.')
    expect(await whyNot(run({}, { ...large, from: { ...large.from, table: 'sales.more', changed: null } }))).toStartWith('too_many: “Clients of Support” has 200,001 records, and a match takes at most 200,000')
    expect(await whyNot(run({ room: async () => 100_000_000 }))).toBe('no_room: There is not enough memory at the moment for a match of 600 records. Nothing was read. Try it again later.')
    await x.change(supportDb.id, { limits: { ...supportDb.limits, rows: 1_000, bytes: 10_000_000, personDayBytes: 80_000_000 } })
    try {
      expect(await whyNot(run({ isKept: true }, large))).toMatch(/^day: Reading “Clients of Support” takes 51 questions, because this connection gives at most 1,000 rows in one answer\. Together they would read about .+, and you may read .+ more there today\. Nothing was read\.$/)
    } finally {
      await x.change(supportDb.id, { limits: { ...supportDb.limits, rows: 70 } })
    }
  }, 60_000)
})

describe('when something goes wrong in the middle', () => {
  test('a list that changes while it is read is read again, and after three times it says so', async () => {
    const { x, support, editor, match } = w
    const open = await openList(x.env, editor, match.from)
    const into = new RowsForMatch()
    let shifts = 1
    // a record before all others moves everything behind it by one place
    const shift = (rows: number) => { if (rows === 70 && shifts-- > 0) moved = support.admin.query(`insert into sales.clients ("No", name) values (${-(++count)}, 'Somebody new')`) }
    let moved: Promise<unknown> = Promise.resolve()
    let count = 0
    const env: typeof x.env = { ...x.env, db: Object.create(x.env.db, { withOrg: { value: async (...args: Parameters<typeof x.env.db.withOrg>) => { await moved; return x.env.db.withOrg(...args) } } }) as typeof x.env.db }
    await readList(env, editor, open, into, { most: 1_000, onRead: shift }, never)
    expect(into.count).toBe(301)
    shifts = 9
    expect(await whyNot(readList(env, editor, open, into, { most: 1_000, onRead: shift }, never))).toStartWith('moves: “Clients of Support” was changed again and again')
    expect([into.count, into.pieces.length]).toEqual([0, 0])
    await support.admin.query('delete from sales.clients where "No" < 0')
  }, 60_000)

  test('a list that is longer than it said is not read to its end', async () => {
    const { x, editor, match } = w
    const open = await openList(x.env, editor, match.from)
    expect(await whyNot(readList(x.env, editor, open, new RowsForMatch(), { most: 100 }, never))).toStartWith('too_many: “Clients of Support” has 139 records, and a match takes at most 100')
  })

  test('a source that is paused, away or refuses a table is named, and the other one is not read to its end', async () => {
    const { x, crm, crmDb } = w
    await x.change(crmDb.id, { isPaused: true })
    expect(await whyNot(run())).toBe('away: “Customers of the CRM” could not be read from CRM now. This connection is paused.')
    await x.change(crmDb.id, { isPaused: false })
    await x.work()
    await crm.admin.query(`revoke select on sales.customers_of_crm from ${crm.reader}`)
    expect(await whyNot(run())).toStartWith('not_asked: “Customers of the CRM” could not be read from CRM. ')
    await crm.admin.query(`grant select on sales.customers_of_crm to ${crm.reader}`)
    expect((await run()).kind).toBe('all')
  }, 60_000)

  test('somebody who stops it gets no pair, and both questions end', async () => {
    const stop = new AbortController()
    const begun = minute()
    const ran = runMatch(w.x.env, w.editor, w.match, { isKept: false, onStep: (step) => { if (step.at === 'reading' && step.from >= 70) stop.abort(new Error('enough')) } }, stop.signal)
    expect(await ran.then(() => 'it worked', (error: Error) => error.message)).toBe('enough')
    expect((await questions(begun)).filter(({ state }) => state === 'running')).toEqual([])
  })
})

describe('the night after', () => {
  const first = async (): Promise<Before> => {
    const ran = await run({ isKept: true })
    if (ran.kind !== 'all') throw new Error(ran.kind)
    return { ...ran.states, learned: ran.learned }
  }

  test('nothing is read when nothing changed', async () => {
    const before = await first()
    const begun = minute()
    expect(await run({ isKept: true, before })).toEqual({ kind: 'nothing', news: { from: 0, to: 0 }, states: { from: before.from, to: before.to } })
    expect((await questions(begun)).filter(({ title }) => title.includes('records from'))).toEqual([])
  })

  test('only the new clients are read and matched, with what was learned before', async () => {
    const { support, lists, match } = w
    const before = await first()
    // two who have a partner, one of them was there already, and one who is nobody's
    const [known, other] = lists.left.filter(([key]) => lists.truth.has(key) && lists.traps.get(key) === 'plain')
    await put(support, 'clients', [known!, ['70001', ...other!.slice(1)] as unknown as typeof known & object, ['70002', 'Somebody Else Entirely', 'Nowhere 1', '99999', 'Nowhere', 'DE', null, null, null, null]], '2026-12-02 03:04:05.678+02')
    const ran = await run({ isKept: true, before })
    if (ran.kind !== 'new') throw new Error(ran.kind)
    expect(ran.news).toEqual({ from: 3, to: 0 })
    // all others have the time of the first day, so they are asked for once more
    expect(ran.states.from).toMatchObject({ rows: 302, newest: { rows: 3 } })
    expect(ran.again.size).toBe(302)
    expect(ran.pairs.find(({ left }) => left === '70001')).toMatchObject({ right: lists.truth.get(other![0]), result: 'same' })
    expect(ran.pairs.some(({ left }) => left === '70002')).toBe(false)

    const begun = minute()
    await put(support, 'clients', [['70003', ...known!.slice(1)] as unknown as typeof known & object], '2026-12-03 00:00:00+00')
    const next = await run({ isKept: true, before: { ...ran.states, learned: ran.learned } })
    if (next.kind !== 'new') throw new Error(next.kind)
    expect([...next.again].toSorted()).toEqual([known![0], '70001', '70002', '70003'].toSorted())
    expect(next.news).toEqual({ from: 1, to: 0 })
    expect(next.pairs.find(({ left }) => left === '70003')).toMatchObject({ right: lists.truth.get(known![0]), result: 'same' })
    expect((await questions(begun)).filter(({ at, title }) => at === 'Support' && title.includes('records from')).map(({ rows }) => rows)).toEqual([4])
    expect(match.from.changed).toBe('changed_at')
  }, 60_000)

  test('everything is read again when a customer changed, when records are gone, and when the time of a change does not say everything', async () => {
    const { crm, support, lists, match } = w
    let before = await first()
    await put(crm, 'customers_of_crm', [lists.right[0]!], '2026-12-04 00:00:00+00')
    expect(await run({ isKept: true, before })).toMatchObject({ kind: 'all', news: { from: 0, to: 1 } })
    before = await first()
    await support.admin.query('delete from sales.clients where "No" = 70001')
    expect(await run({ isKept: true, before })).toMatchObject({ kind: 'all', news: null })
    before = await first()
    await put(support, 'clients', [['70004', ...lists.left[0]!.slice(1)] as never, ['70005', ...lists.left[1]!.slice(1)] as never], '2020-01-01 00:00:00+00')
    expect(await run({ isKept: true, before })).toMatchObject({ kind: 'all', news: null })
    const without = { ...match, from: { ...match.from, changed: null } }
    expect((await stateOf(w.x.env, w.editor, await openList(w.x.env, w.editor, without.from), never)).newest).toBeNull()
    expect(await run({ isKept: true, before: await first() }, without)).toMatchObject({ kind: 'all', news: null })
  }, 60_000)
})
