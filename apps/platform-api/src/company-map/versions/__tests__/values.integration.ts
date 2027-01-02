/** What a change of a number does: its value before and after, counted in a real database with the rights of whoever looks (CMP-7, `POST …/company-map/values`). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { askNumber, NoNumber, placeOfNumber, readNumber } from '../../numbers/value.ts'
import { type ValuesWorld, valuesWorld } from './values-world.ts'

let m: ValuesWorld
/** What counts now. */
const LATER = '2099-01-01T00:00:00.000Z'
let then: string
beforeAll(async () => {
  m = await valuesWorld({ withinMs: 4_000 })
  await m.add('object/invoice')
  await m.approve('object/invoice')
  await m.add('number/turnover')
  then = await m.approve('number/turnover')
}, 90_000)
afterAll(() => m?.close(), 60_000)

describe('the value of a number before and after a change', () => {
  test('is the one that somebody counts by hand, for the last whole month and the last whole year, by the clock of the company', async () => {
    const revision = await m.change('number/turnover', { where: "state != 'cancelled'" })
    const values = await m.values({ id: 'turnover', before: { at: then }, after: { revision } })
    // February in Berlin: 100.10 + 20.02 + 3.003 + 400.40, and without the cancelled one. 2026 in Berlin: 60000.06 + 700000.7
    expect(values.periods).toEqual([
      { period: 'month', from: '2027-02-01', until: '2027-02-28', before: { value: '523.523', unit: 'EUR', why: null, message: null }, after: { value: '123.123', unit: 'EUR', why: null, message: null } },
      { period: 'year', from: '2026-01-01', until: '2026-12-31', before: { value: '760000.76', unit: 'EUR', why: null, message: null }, after: { value: '60000.06', unit: 'EUR', why: null, message: null } },
    ])
    expect(values.isOwnRows).toBe(false)
    const byHand = await m.shop.admin.query(`select sum(amount)::text as sum from sales.invoices where paid_on between '2027-02-01' and '2027-02-28' and state <> 'cancelled'`)
    expect(Number(byHand.rows[0].sum)).toBe(123.123)
  })

  test('two versions are compared as well, and each question stands in the record of whoever looked', async () => {
    const now = await m.approve('number/turnover')
    const before = await m.asked()
    expect(await m.short({ id: 'turnover', before: { at: then }, after: { at: now } })).toEqual(['month 2027-02-01..2027-02-28: 523.523 -> 123.123', 'year 2026-01-01..2026-12-31: 760000.76 -> 60000.06'])
    expect(await m.asked()).toBe(before + 4)
    const rows = await m.x.w.t.admin`select user_id as who, title, state, row_count as rows from data_questions where org_id = ${m.x.A} order by asked_at desc, id desc limit 4`
    expect(rows.map((row: object) => ({ ...row }))).toEqual(Array.from({ length: 4 }, () => ({ who: m.admin.userId, title: 'Before and after: Turnover', state: 'ok', rows: 1 })))
  })

  test('where only words changed, the source is asked once for each period', async () => {
    const revision = await m.change('number/turnover', { description: 'Said in other words.' })
    const before = await m.asked()
    expect(await m.short({ id: 'turnover', before: { at: LATER }, after: { revision } })).toEqual(['month 2027-02-01..2027-02-28: 123.123 -> 123.123', 'year 2026-01-01..2026-12-31: 60000.06 -> 60000.06'])
    expect(await m.asked()).toBe(before + 2)
  })

  test('the known answer is held against the text that waits, for its own days, and against nothing that counted once', async () => {
    const known = (is: string, more: object = {}) => ({ known: { from: '2027-02-01', to: '2027-02-28', is, ...more } })
    const held = async (content: Record<string, unknown>) => (await m.values({ id: 'known', before: { at: LATER }, after: { revision: await m.change('number/known', content) } })).known
    const EUR = (value: string | null) => ({ value, unit: 'EUR', why: null, message: null })
    await m.add('number/known', { title: 'Known' })
    expect(await held({ description: 'Nobody has said one.' })).toBeNull()
    // as many digits as somebody wrote down have to be right
    expect(await held(known('523.52'))).toEqual({ from: '2027-02-01', until: '2027-02-28', is: '523.52', comesTo: EUR('523.523'), isRight: true })
    expect(await held({ where: "state != 'cancelled'" })).toEqual({ from: '2027-02-01', until: '2027-02-28', is: '523.52', comesTo: EUR('123.123'), isRight: false })
    expect(await held({ where: "country == 'XX'" })).toMatchObject({ comesTo: EUR('0'), isRight: false })
    expect(await held({ formula: 'sum(amount) / count()' })).toMatchObject({ comesTo: EUR(null), isRight: false })
    expect(await held({ ...known('523.523'), formula: 'sum(nothing_like_it)', where: undefined })).toBeNull()
    expect(await held({ formula: 'sum(amount)', known: { is: '8765524.863' } })).toMatchObject({ from: null, until: null, is: '8765524.863', isRight: true })
    // only some of the rows: the check of the map asks for these
    expect(await held(known('420.42', { where: "state == 'cancelled'" }))).toBeNull()
    await m.change('number/known', known('1'))
    expect((await m.values({ id: 'known', before: { at: LATER }, after: { at: await m.approve('number/known') } })).known).toBeNull()
  })

  test('a day that the source keeps without a time is that day, whatever clock the company has', async () => {
    const object = await m.entry('object/invoice')
    const fields = object.content.fields as Record<string, object>
    await m.change('object/invoice', { fields: { ...fields, paid_on: { type: 'string', format: 'date', description: 'On which day.', agents_may: ['show'] } } })
    await m.approve('object/invoice')
    const revision = await m.change('number/turnover', { day: 'paid_on' })
    expect(await m.short({ id: 'turnover', before: { at: LATER }, after: { revision } })).toEqual(['month 2027-02-01..2027-02-28: 123.123 -> 123.123', 'year 2026-01-01..2026-12-31: 60000.06 -> 60000.06'])
  })

  test('what is divided, counted or there is none of: a number with its digits, a 0, or no number and no reason', async () => {
    await m.add('number/average', { title: 'Average', formula: "average(amount, state == 'paid')" })
    await m.add('number/how-many', { title: 'How many', formula: "count(state == 'open')", unit: undefined })
    await m.add('number/share', { title: 'Share', formula: "count(state == 'open') / count(state == 'cancelled' and country == 'DE')", unit: undefined })
    const of = async (id: string) => m.short({ id, before: { at: LATER }, after: { revision: 1 } })
    expect(await of('average')).toEqual(['month 2027-02-01..2027-02-28: not_there -> 60.06', 'year 2026-01-01..2026-12-31: not_there -> 60000.06'])
    expect(await of('how-many')).toEqual(['month 2027-02-01..2027-02-28: not_there -> 1', 'year 2026-01-01..2026-12-31: not_there -> 0'])
    // February has no cancelled one in Germany
    expect(await of('share')).toEqual(['month 2027-02-01..2027-02-28: not_there -> none', 'year 2026-01-01..2026-12-31: not_there -> 0'])
  })

  test('a number without a day has one value over everything, and a change that gives it a day says what cannot be compared', async () => {
    await m.add('number/all', { title: 'All', day: undefined })
    expect(await m.short({ id: 'all', before: { at: LATER }, after: { revision: 1 } })).toEqual(['all ..: not_there -> 8765524.863'])
    const at = await m.approve('number/all')
    const revision = await m.change('number/all', { day: 'paid_at' })
    expect(await m.short({ id: 'all', before: { at }, after: { revision } })).toEqual(['month 2027-02-01..2027-02-28: no_day -> 523.523', 'year 2026-01-01..2026-12-31: no_day -> 760000.76'])
  })

  test('the object is the one that counted then, and the one that counts now for what waits', async () => {
    await m.add('object/receipt', { title: 'Receipt' })
    await m.approve('object/receipt')
    await m.add('number/receipts', { title: 'Receipts', object: 'receipt' })
    const at = await m.approve('number/receipts')
    // by the clock of Greenwich other days begin: 100.10 and 20.02 are of January, and 5000.5 is of February
    const object = await m.entry('object/receipt')
    await m.change('object/receipt', { questions: { ...(object.content.questions as object), time_zone: 'UTC' } })
    const { revision } = await m.entry('number/receipts')
    expect(await m.short({ id: 'receipts', before: { at }, after: { revision } })).toEqual(['month 2027-02-01..2027-02-28: 523.523 -> 523.523', 'year 2026-01-01..2026-12-31: 760000.76 -> 760000.76'])
    const later = await m.approve('object/receipt')
    expect(await m.short({ id: 'receipts', before: { at }, after: { at: later } })).toEqual(['month 2027-02-01..2027-02-28: 523.523 -> 5403.903', 'year 2026-01-01..2026-12-31: 760000.76 -> 700000.7'])
  })
})

describe('where there is no value, it says why, and the other side still has its own', () => {
  const both = async (revision: number, who?: Parameters<ValuesWorld['values']>[1]) => {
    const { periods } = await m.values({ id: 'gaps', before: { at: LATER }, after: { revision } }, who)
    expect(periods.every(({ before, after }) => [before, after].every(({ value, why, message }) => (why === null) === (message === null) && (why === null || value === null)))).toBe(true)
    return [periods[0]!.before.value ?? periods[0]!.before.why, periods[0]!.after.why, periods[0]!.after.message]
  }
  beforeAll(async () => {
    await m.add('number/gaps', { title: 'Gaps' })
    await m.approve('number/gaps')
  })

  test('a text that is not complete, and a thing in two tables, whose number is asked once', async () => {
    expect(await both(await m.change('number/gaps', { formula: 'sum(nothing_like_it)' }))).toEqual(['523.523', 'not_complete', 'The formula does not fit the object "Invoice". This table has no column "nothing_like_it". It has no, amount, state, paid_at, country, paid_on.'])
    await m.add('object/posting', { title: 'Posting' })
    await m.add('thing/bill', { in: { crm: { object: 'invoice', key: 'no' }, second: { source: 'crm', object: 'posting', key: 'no', zeros: 'none' } } })
    expect(await both(await over('bill'))).toEqual(['523.523', null, null])
  })

  /** The number of this block, counted over a thing. */
  const over = async (thing: string, formula = 'sum(amount)') => {
    const { content, revision } = await m.entry('number/gaps')
    const { object: _object, thing: _thing, where: _where, ...rest } = content
    await m.ok(m.editor, 'PUT', '/entries/number/gaps', { revision, content: { ...rest, thing, formula } })
    return (await m.entry('number/gaps')).revision
  }
  test('a thing that lies in one source alone is counted there, by the names that the thing has for its fields', async () => {
    await m.add('thing/one-bill', { in: { crm: { object: 'invoice', key: 'no', fields: { total: 'amount', number: 'no' } } } })
    expect(await both(await over('one-bill', 'sum(total)'))).toEqual(['523.523', null, null])
    expect(await m.short({ id: 'gaps', before: { at: LATER }, after: { revision: (await m.entry('number/gaps')).revision } })).toEqual(['month 2027-02-01..2027-02-28: 523.523 -> 523.523', 'year 2026-01-01..2026-12-31: 760000.76 -> 760000.76'])
    // the name that the table has for it is none of the thing
    expect((await both(await over('one-bill', 'sum(amount)'))).slice(0, 2)).toEqual(['523.523', 'not_complete'])
    // a country has many invoices, and is counted once
    await m.add('thing/place', { in: { crm: { object: 'invoice', key: 'country' } } })
    expect(await m.short({ id: 'gaps', before: { at: LATER }, after: { revision: await over('place', 'count()') } })).toEqual(['month 2027-02-01..2027-02-28: 523.523 -> 2', 'year 2026-01-01..2026-12-31: 760000.76 -> 1'])
    await m.add('thing/away', { in: { crm: { object: 'posting', key: 'no' } } })
    expect(await both(await over('away'))).toEqual(['523.523', null, null])
    await m.approve('object/posting')
    await m.ok(m.admin, 'POST', '/entries/object/posting', { decision: 'stop', revision: (await m.entry('object/posting')).revision, note: 'Nobody needs it' })
    expect((await both(await over('away'))).slice(0, 2)).toEqual(['523.523', 'not_complete'])
  })

  test('a thing counts as it was written at that time', async () => {
    await m.add('thing/then', { in: { crm: { object: 'invoice', key: 'no', fields: { total: 'amount' } } } })
    await m.approve('thing/then')
    await m.add('number/then', { title: 'Then', object: undefined, thing: 'then', formula: 'sum(total)' })
    const at = await m.approve('number/then')
    await m.change('thing/then', { in: { crm: { object: 'invoice', key: 'no', fields: { whole: 'amount' } } } })
    const second = await m.approve('thing/then')
    const both = await m.short({ id: 'then', before: { at }, after: { at: second } })
    expect(both[0]).toBe('month 2027-02-01..2027-02-28: 523.523 -> not_complete')
  })

  test('an object that somebody stopped', async () => {
    await m.add('object/old', { title: 'Old' })
    await m.approve('object/old')
    await m.add('number/of-old', { title: 'Of old', object: 'old' })
    const at = await m.approve('number/of-old')
    const old = await m.entry('object/old')
    await m.ok(m.admin, 'POST', '/entries/object/old', { decision: 'stop', revision: old.revision, note: 'Nobody needs it' })
    const { revision } = await m.entry('number/of-old')
    expect(await m.short({ id: 'of-old', before: { at }, after: { revision } })).toEqual(['month 2027-02-01..2027-02-28: 523.523 -> not_complete', 'year 2026-01-01..2026-12-31: 760000.76 -> not_complete'])
    expect(await m.short({ id: 'of-old', before: { at }, after: { at: LATER } })).toEqual(['month 2027-02-01..2027-02-28: 523.523 -> not_complete', 'year 2026-01-01..2026-12-31: 760000.76 -> not_complete'])
    // what somebody has written since counts for nobody yet
    await m.change('object/old', { description: 'Written again.' })
    expect(await m.short({ id: 'of-old', before: { at }, after: { at: LATER } })).toEqual(['month 2027-02-01..2027-02-28: 523.523 -> not_complete', 'year 2026-01-01..2026-12-31: 760000.76 -> not_complete'])
  })

  test('a column that is hidden, a table that is gone, and a source that is closed for whoever looks', async () => {
    const ask = async (who?: typeof m.editor) => (await m.values({ id: 'gaps', before: { at: LATER }, after: { at: LATER } }, who)).periods.map(({ after: { why, message } }) => [why, message])[0]!
    await m.x.change(m.db.id, { hidden: [{ schema: null, table: null, column: 'amount', shown: 'nothing' }] })
    expect(await ask()).toEqual(['closed', expect.stringContaining('"amount"')])
    await m.x.change(m.db.id, { hidden: [] })
    await m.x.change(m.db.id, { seen: { schemas: [], tables: [{ schema: 'sales', name: 'orders' }] } })
    expect(await ask()).toEqual(['not_complete', '"CRM" shows no table "sales.invoices" that this number can be counted over. It was renamed or taken out, or it is not open.'])
    await m.x.change(m.db.id, { seen: { schemas: ['sales'], tables: [] } })
    await m.x.change(m.db.id, { audience: { of: 'people', people: [m.owner.userId] } })
    const asked = await m.asked()
    // what rests on a source that is not for them is not there for them
    expect((await m.send({ id: 'gaps', before: { at: LATER }, after: { at: LATER } }, m.editor)).status).toBe(404)
    expect(await m.asked()).toBe(asked)
    await m.x.change(m.db.id, { audience: { of: 'everyone', people: [] } })
    expect((await ask(m.editor))[0]).toBeNull()
  })

  test('questions to databases are switched off, and the map is', async () => {
    await m.flag('cloud.data_agent', false)
    expect((await m.values({ id: 'gaps', before: { at: LATER }, after: { at: LATER } })).periods.map(({ before, after }) => [before.why, after.why])).toEqual([['other', 'other']])
    await m.flag('cloud.data_agent', true)
    await m.flag('cloud.company_map', false)
    const off = await m.send({ id: 'gaps', before: { at: LATER }, after: { at: LATER } })
    await m.flag('cloud.company_map', true)
    expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
  })

  test('a source that is away, and one that takes too long: whoever waits hears it in time, and the source is not asked further', async () => {
    await m.shop.admin.query('begin; lock table sales.invoices in access exclusive mode')
    const began = performance.now()
    const late = await m.short({ id: 'turnover', before: { at: then }, after: { at: LATER } })
    expect(late).toEqual(['month 2027-02-01..2027-02-28: too_long -> too_long', 'year 2026-01-01..2026-12-31: too_long -> too_long'])
    expect(performance.now() - began).toBeLessThan(10_000)
    const waiting = async () => (await m.shop.admin.query(`select count(*)::int as n from pg_stat_activity where datname = current_database() and usename = $1 and state = 'active'`, [m.shop.reader])).rows[0].n as number
    for (let tries = 0; tries < 40 && (await waiting()) > 0; tries++) await m.shop.admin.query('select pg_stat_clear_snapshot()').then(() => Bun.sleep(50))
    const left = await waiting()
    await m.shop.admin.query('commit')
    expect(left).toBe(0)

    await m.shop.admin.query(`alter role ${m.shop.reader} connection limit 0; select pg_terminate_backend(pid) from pg_stat_activity where usename = '${m.shop.reader}'`)
    const askedBefore = await m.asked()
    const away = (await m.values({ id: 'turnover', before: { at: then }, after: { at: LATER } })).periods
    expect(away.flatMap(({ before, after }) => [before.why, after.why])).toEqual(['away', 'away', 'away', 'away'])
    expect(await m.asked()).toBe(askedBefore + 2)
    await m.shop.admin.query(`alter role ${m.shop.reader} connection limit -1`)
    await m.x.halfAMinute()
    expect(await m.short({ id: 'turnover', before: { at: then }, after: { at: LATER } })).toEqual(['month 2027-02-01..2027-02-28: 523.523 -> 123.123', 'year 2026-01-01..2026-12-31: 760000.76 -> 60000.06'])
  }, 60_000)
})

describe('the question itself, for whoever asks without this page', () => {
  const reader = (who: { userId: string } = m.admin, manages = true) => ({ orgId: m.x.A, userId: who.userId, manages })
  const asks = (statement: string, { id = m.db.id as string, signal = new AbortController().signal, isLate = false } = {}) =>
    askNumber(m.env, reader(), { connection: { id, system: 'postgresql', name: 'CRM', settings: {} }, statement, read: () => null }, { title: 'Made up', signal, isLate: () => isLate })
      .catch((error: unknown) => (error instanceof NoNumber ? error.why : String(error)))

  test('each reason of a source has its own word', async () => {
    expect(await asks('select 1')).toBeNull()
    expect(await asks('select amount from sales.nothing_like_it')).toBe('not_complete')
    expect(await asks('select nothing_like_it from sales.invoices')).toBe('not_complete')
    // a connection that was taken away a moment ago is not one that is out of reach: to ask once more does not help
    expect(await asks('select 1', { id: crypto.randomUUID() })).toBe('closed')
    // over, before a place at the connection was free: whoever waits hears that it took too long, and whoever left nothing
    const over = AbortSignal.abort(new Error('over'))
    expect(await asks('select 1', { signal: over, isLate: true })).toBe('too_long')
    expect(await asks('select 1', { signal: over })).not.toBe('too_long')
    expect(await asks('select 1', { id: crypto.randomUUID(), isLate: true })).toBe('too_long')
  })

  test('a source that stops a question by itself after the time that a question may take', async () => {
    const { limits } = await m.x.get(m.db.id)
    await m.x.change(m.db.id, { limits: { ...limits, seconds: 5 } })
    await m.shop.admin.query('begin; lock table sales.invoices in access exclusive mode')
    expect(await asks('select amount from sales.invoices').finally(() => m.shop.admin.query('commit'))).toBe('too_long')
    await m.x.change(m.db.id, { limits })
  }, 30_000)

  test('a source that is closed for somebody says so, and not that it is away', async () => {
    await m.x.change(m.db.id, { audience: { of: 'people', people: [m.owner.userId] } })
    const number = (await m.entry('number/turnover')).content as EntryContent
    const object = (await m.entry('object/invoice')).content as EntryContent
    const place = (who: { userId: string }) => m.env.db.withOrg(m.x.A, (tx) => placeOfNumber(m.env, tx, reader(who, false), readNumber({ number, object })), { name: 'test', userId: who.userId }).then(() => 'open', (error: unknown) => (error instanceof NoNumber ? error.why : String(error)))
    expect([await place(m.owner), await place(m.editor)]).toEqual(['open', 'closed'])
    await m.x.change(m.db.id, { audience: { of: 'everyone', people: [] } })
  })
})

describe('whose rights count', () => {
  test('whoever gets only their own rows gets their own value, and is told that it is theirs', async () => {
    await m.x.w.t.admin`insert into data_people (org_id, user_id, fields, updated_by, updated_at) values (${m.x.A}, ${m.editor.userId}, ${JSON.stringify({ country: ['AT'] })}::text::jsonb, ${m.editor.userId}, now())`
    await m.x.change(m.db.id, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'invoices', sees: 'own', column: 'country', is: 'field', field: 'country' }] } })
    const mine = await m.values({ id: 'turnover', before: { at: then }, after: { at: LATER } }, m.editor)
    // of the three in February only these two are from Austria
    expect([mine.isOwnRows, mine.periods[0]!.before.value, mine.periods[0]!.after.value]).toEqual([true, '403.403', '3.003'])
    // their rows come to something else than the known answer of the company, and nothing is wrong with that
    await m.add('number/own', { title: 'Own', known: { from: '2027-02-01', to: '2027-02-28', is: '523.523' } })
    expect(await m.values({ id: 'own', before: { at: LATER }, after: { revision: 1 } }, m.editor)).toMatchObject({ isOwnRows: true, known: null })
    // nobody has said from which country the admin is, and a 0 would look like an answer
    const none = await m.values({ id: 'turnover', before: { at: then }, after: { at: LATER } })
    expect([none.isOwnRows, none.periods[0]!.after.value, none.periods[0]!.after.why]).toEqual([true, null, 'closed'])
    await m.x.change(m.db.id, { rows: { by: 'everyone', tables: [] } })
    expect((await m.values({ id: 'turnover', before: { at: then }, after: { at: LATER } }, m.editor)).isOwnRows).toBe(false)
  })

  test('who may not ask databases, somebody of another organisation, and a number that is not there', async () => {
    const body = { id: 'turnover', before: { at: then }, after: { at: LATER } }
    expect((await m.send(body, m.viewer)).status).toBe(403)
    expect((await m.send(body, m.outsider)).status).toBe(404)
    expect((await m.send({ ...body, id: 'no-such' })).status).toBe(404)
    expect((await m.send({ ...body, before: { at: '2020-01-01T00:00:00.000Z' }, after: { at: '2021-01-01T00:00:00.000Z' } })).status).toBe(404)
  })

  test('a text that somebody changed meanwhile is not counted as if it were the one on the page', async () => {
    const { revision } = await m.entry('number/turnover')
    const answer = await m.send({ id: 'turnover', before: { at: then }, after: { revision: revision + 1 } })
    expect([answer.status, answer.body.error.details.reason]).toEqual([409, 'changed'])
  })

  test('a body that says too much or too little is refused', async () => {
    for (const body of [{}, { id: 'turnover' }, { id: '', before: { at: then }, after: { at: then } }, { id: 'turnover', before: { at: 'yesterday' }, after: { at: then } }, { id: 'turnover', before: { at: then, revision: 1 }, after: { at: then } }, { id: 'turnover', before: { at: then }, after: { revision: 0 } }, { id: 'turnover', before: { at: then }, after: { at: then }, statement: 'select 1' }]) {
      expect([body, (await m.send(body as never)).status]).toEqual([body, 400])
    }
  })

  test('nothing of a value is kept: not in the record of questions, the audit log or a job', async () => {
    const everywhere = await m.x.w.t.admin`
      select (select string_agg(q::text, ' ') from data_questions q) as questions, (select string_agg(a::text, ' ') from audit_events a) as audits, (select coalesce(string_agg(j::text, ' '), '') from jobs j) as jobs`
    const text = JSON.stringify(everywhere)
    expect(text).toContain('sales')
    for (const value of ['523.523', '123.123', '760000.76', '403.403']) expect([value, text.includes(value)]).toEqual([value, false])
  })
})

describe('a connection that names its clock', () => {
  test('a time that the source keeps without a zone is read by the clock that the connection names', async () => {
    const { fields } = (await m.entry('object/invoice')).content as { fields: Record<string, object> }
    await m.change('object/invoice', { fields: { ...fields, paid_then: { type: 'string', format: 'date-time', description: 'By the clock on the wall.', agents_may: ['show'] } } })
    await m.approve('object/invoice')
    const revision = await m.change('number/turnover', { day: 'paid_then', where: undefined })
    const after = async () => (await m.short({ id: 'turnover', before: { at: then }, after: { revision } })).map((period) => period.split(' -> ')[1])
    // taken as UTC, the last hour of a month in Berlin is in the next one
    expect(await after()).toEqual(['123.123', '8060000.14'])
    const { settings } = await m.x.get(m.db.id)
    const { sign_in: _, ...place } = settings as Record<string, string | number>
    await m.x.change(m.db.id, { place: { way: 'password', settings: { ...place, time_zone: 'Europe/Berlin' }, relaySystemId: null } })
    expect(await after()).toEqual(['523.523', '760000.76'])
  })
})
