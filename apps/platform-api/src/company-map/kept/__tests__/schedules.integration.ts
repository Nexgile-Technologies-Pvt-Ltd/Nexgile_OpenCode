/** USE-3 (#2467): "each Monday at 8" over several sources. It waits for a source that does not answer, goes out whole or not at all, and once. A change of the company map is said in one message. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { DataPage } from '@nexgile/platform-client'
import { plant, plantedIn, plantedInDatabase } from '../../../../test/helpers/planted.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { accountNo, debtorNo } from '../../across/__tests__/across-world.ts'
import { COMPANY_MAP_FLAG } from '../../sources/env.ts'
import { BY_MONTH, type KeptWorld, keptWorld, MONDAY, NEXT_MONDAY, turnoverOf } from './kept-world.ts'

let k: KeptWorld
let colleague: Person
let page: DataPage
const [program, room] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
beforeAll(async () => {
  k = await keptWorld()
  colleague = await k.person('colleague@a.test')
  await k.a.flag('cloud.chat_programs', true)
  await k.a.flag('cloud.start_outside', true)
  await k.a.sql`insert into cowork_chat_programs (id, org_id, kind, outside_id, name, created_at, updated_at) values (${program}, ${k.a.x.A}, 'slack', 'T1', 'Made-up chat', now(), now())`
  await k.a.sql`insert into cowork_chat_rooms (id, org_id, program_id, outside_id, name, is_private, is_there, is_shared, created_at, updated_at) values (${room}, ${k.a.x.A}, ${program}, 'C1', 'numbers', false, true, false, now(), now())`
}, 180_000)
afterAll(() => k?.a.close(), 60_000)
beforeEach(async () => {
  await k.clean()
  page = await k.keep()
})
const MINUTE = 60_000
const HOUR = 60 * MINUTE

describe('each Monday at 8 over two sources', () => {
  test('asks both with the rights of whoever ordered it, and says the number once', async () => {
    const one = await k.order(page, {}, colleague)
    await k.to(MONDAY)
    expect([await k.work(), await k.work()]).toEqual([1, 0])
    const told = await k.told()
    expect(told).toEqual([{ type: 'data.answer', who: colleague.userId, payload: expect.objectContaining({ pageId: page.id, title: 'Turnover of the regions', value: turnoverOf(12), unit: 'EUR', period: 'Last month, 2026-12-01 to 2026-12-31', askedAt: MONDAY, ofMap: true, check: 'none', isChecked: true }) }])
    expect(JSON.stringify(told)).not.toMatch(/SELECT|sales\.|changes/)
    expect((await k.schedule(page, one.id, colleague)).runs).toEqual([expect.objectContaining({ dueAt: MONDAY, state: 'sent', reason: null, endedAt: MONDAY, mapVersion: { at: expect.any(String), number: null } })])
    expect(await k.a.sql<Array<{ id: string; isProgram: boolean }>>`select distinct user_id as id, is_program as "isProgram" from data_questions where asked_at = ${MONDAY}::timestamptz`).toEqual([{ id: colleague.userId, isProgram: true }])
    expect(await k.a.x.audits(k.a.crm.id)).toContainEqual(expect.objectContaining({ action: 'data.answer_sent', details: expect.objectContaining({ connection: 'CRM', sources: 2, page: page.id, person: colleague.userId, to: 'me' }) }))
  })

  test('in the nights in which the clocks change it is asked once, and on the first of a month "last month" is that of the place', async () => {
    const all = await k.keep({ question: BY_MONTH, title: 'Turnover by month' })
    // half past two is not there in the night to 28 March, and is there twice in the night to 31 October
    const nights = await k.order(all, { when: { days: [7] }, time: '02:30' })
    const first = await k.order(page, { when: { monthDay: 1 }, time: '00:30' })
    // the day before in London, and the new year in Berlin
    await k.to('2026-12-31T23:30:00.000Z')
    expect(await k.work()).toBe(1)
    expect((await k.told()).map(({ payload }) => payload)).toEqual([expect.objectContaining({ value: turnoverOf(12), period: 'Last month, 2026-12-01 to 2026-12-31' })])
    await k.a.x.call(k.a.editor, 'DELETE', k.at(page.id, `/schedules/${first.id}`), undefined, 200)
    for (const [due, wallAgain] of [['2027-03-28T01:30:00.000Z', '2027-03-28T00:30:00.000Z'], ['2027-10-31T00:30:00.000Z', '2027-10-31T01:30:00.000Z']] as const) {
      await k.a.x.w.t.admin`update data_schedules set next_at = ${due}::timestamptz where id = ${nights.id}`
      const before = (await k.told()).length
      const both = [due, wallAgain].toSorted()
      const asked: number[] = []
      for (const moment of both) { await k.to(moment); asked.push(await k.work()) }
      expect([due, asked.reduce((sum, one) => sum + one, 0), (await k.told()).length - before]).toEqual([due, 1, 1])
      expect((await k.schedule(all, nights.id)).nextAt).toBe(due.startsWith('2027-03') ? '2027-04-04T00:30:00.000Z' : '2027-11-07T01:30:00.000Z')
    }
  })

  test('one source does not answer at 8: it waits, says which one, and the whole answer comes later, once', async () => {
    const one = await k.order(page)
    await k.to(MONDAY)
    expect(await k.work(k.away(k.a.erp))).toBe(1)
    expect(await k.told()).toEqual([expect.objectContaining({ type: 'data.answer_missing', payload: { pageId: page.id, title: 'Turnover of the regions', why: 'later', message: null, source: 'ERP' } })])
    const waits = (await k.schedule(page, one.id)).runs[0]!
    expect([waits.state, waits.reason, waits.awaySource]).toEqual(['waiting', 'away', 'ERP'])
    // still away: nobody hears of it a second time
    await k.to(waits.nextTryAt!)
    expect(await k.work(k.away(k.a.erp))).toBe(1)
    expect(await k.told()).toHaveLength(1)
    const then = (await k.schedule(page, one.id)).runs[0]!.nextTryAt!
    await k.to(then)
    expect([await k.work(), await k.work()]).toEqual([1, 0])
    const told = await k.told()
    expect(told.map(({ type }) => type)).toEqual(['data.answer_missing', 'data.answer'])
    expect(told[1]!.payload).toMatchObject({ value: turnoverOf(12), askedAt: then })
    expect((await k.schedule(page, one.id)).runs).toEqual([expect.objectContaining({ state: 'sent', awaySource: 'ERP', endedAt: then })])
  })

  test('the other source is the one that is away: it has its own name', async () => {
    const one = await k.order(page, { whenAway: 'left_out' })
    await k.to(MONDAY)
    await k.work(k.away(k.a.crm))
    expect(await k.told()).toEqual([expect.objectContaining({ type: 'data.answer_missing', payload: expect.objectContaining({ why: 'left_out', source: 'CRM' }) })])
    expect((await k.schedule(page, one.id)).runs).toEqual([expect.objectContaining({ state: 'left_out', reason: 'away', awaySource: 'CRM' })])
    await k.to(MONDAY, 2 * HOUR)
    expect(await k.work()).toBe(0)
  })

  test('after twelve hours it is left out, and next Monday is asked as always', async () => {
    const one = await k.order(page)
    const gone = k.away(k.a.erp)
    for (let hours = 0; hours <= 13; hours++) {
      await k.to(MONDAY, hours * HOUR)
      await k.work(gone)
    }
    const told = await k.told()
    expect(told.map(({ payload }) => payload.why)).toEqual(['later', 'left_out'])
    const [run] = (await k.schedule(page, one.id)).runs
    expect(run).toMatchObject({ state: 'left_out', reason: 'away', awaySource: 'ERP' })
    expect(Date.parse(run!.endedAt!) - Date.parse(MONDAY)).toBeLessThanOrEqual(13 * HOUR)
    await k.to(NEXT_MONDAY)
    expect(await k.work()).toBe(1)
    expect((await k.told()).at(-1)).toMatchObject({ type: 'data.answer', payload: { value: turnoverOf(12) } })
  })

  test('in a channel: the number without the question, and no name of a source that is away', async () => {
    await k.order(page, { goesTo: { to: 'channel', roomId: room } })
    await k.to(MONDAY)
    await k.work(k.away(k.a.erp))
    await k.to(MONDAY, HOUR)
    await k.work()
    const said = await k.said()
    expect(said).toHaveLength(2)
    expect(said[0]!.text).not.toMatch(/ERP|CRM/)
    expect(said[1]!.text).toContain('Turnover of the regions')
    expect(said[1]!.text).not.toMatch(/SELECT|sales/)
  })

  test('an answer in which everybody gets their own rows goes to no channel: not when it is ordered, and not later', async () => {
    const before = await k.order(page, { goesTo: { to: 'channel', roomId: room } })
    const sees = (name: string, how: 'all' | 'own') => ({ schema: 'sales', name, sees: how, column: how === 'own' ? 'region' : null, is: how === 'own' ? 'field' as const : null, field: how === 'own' ? 'region' : null })
    await k.a.set(k.a.crm, { rows: { by: 'column', tables: [sees('accounts', 'own'), sees('complaints', 'all')] } })
    await k.a.fields(k.a.editor, { region: ['North'] })
    const refused = await k.status(k.a.editor, 'POST', k.at(page.id, '/schedules'), { id: Bun.randomUUIDv7(), when: { days: [1] }, time: '08:00', timeZone: 'Europe/Berlin', goesTo: { to: 'channel', roomId: room }, whenAway: 'later' })
    expect([refused.code, refused.text]).toEqual([400, expect.stringContaining('body.goesTo')])
    expect(refused.text).toContain('cannot be a channel')
    // for oneself it is as good as before
    await k.order(page)
    await k.to(MONDAY)
    await k.work()
    expect((await k.schedule(page, before.id)).runs[0]).toMatchObject({ state: 'failed' })
    const said = await k.said()
    expect(said.length).toBeLessThanOrEqual(1)
    for (const number of [turnoverOf(12), 'North']) expect(JSON.stringify(said)).not.toContain(number)
  })
})

describe('who gets it', () => {
  test('somebody who lost one of the two rights gets nothing more, and the order stops and says why', async () => {
    const one = await k.order(page, {}, colleague)
    const mine = await k.order(page)
    await k.a.set(k.a.erp, { audience: { of: 'people', people: [k.a.editor.userId] } })
    await k.to(MONDAY)
    await k.work()
    expect((await k.told()).map(({ who, type, payload }) => [who, type, payload.why ?? payload.value]).toSorted()).toEqual([[colleague.userId, 'data.answer_missing', 'no_right'], [k.a.editor.userId, 'data.answer', turnoverOf(12)]].toSorted())
    await k.a.set(k.a.erp, { audience: { of: 'everyone', people: [] } })
    expect((await k.schedule(page, one.id, colleague)).paused).toBe('no_right')
    expect((await k.schedule(page, mine.id)).paused).toBeNull()
  })

  test('somebody who is not in the organisation any more gets nothing', async () => {
    const left = await k.person('leaver@a.test')
    await k.order(page, {}, left)
    await k.a.sql`update memberships set status = 'deactivated' where user_id = ${left.userId}`.catch(() => k.a.sql`delete from memberships where user_id = ${left.userId}`)
    await k.to(MONDAY)
    await k.work()
    expect((await k.told()).filter(({ type }) => type === 'data.answer')).toEqual([])
  })

  test('while the company map is switched off nothing is asked and no order stops, and afterwards it goes on', async () => {
    const one = await k.order(page)
    await k.a.flag(COMPANY_MAP_FLAG, false)
    await k.to(MONDAY)
    expect(await k.work()).toBe(0)
    await k.a.flag(COMPANY_MAP_FLAG, true)
    await k.to(MONDAY, HOUR)
    expect(await k.work()).toBe(1)
    expect((await k.told()).map(({ type }) => type)).toEqual(['data.answer'])
    expect(await k.schedule(page, one.id)).toMatchObject({ paused: null, nextAt: NEXT_MONDAY })
  })

  test('switched off while it waits for a source: it stays and goes on later', async () => {
    await k.order(page)
    await k.to(MONDAY)
    await k.work(k.away(k.a.erp))
    await k.a.flag(COMPANY_MAP_FLAG, false)
    await k.to(MONDAY, HOUR)
    expect(await k.work()).toBe(0)
    await k.a.flag(COMPANY_MAP_FLAG, true)
    expect(await k.work()).toBe(1)
    expect((await k.told()).map(({ type }) => type)).toEqual(['data.answer_missing', 'data.answer'])
  })
})

describe('beside a release that does not know the map', () => {
  const db = () => k.a.x.w.t.db
  /** Its clock takes a run and then ends it, if the run is its own: the page it finds no more, so it stops the order for good. Answers whether it could take one. */
  async function takenByTheOneBefore(): Promise<boolean> {
    const holder = `data:${Bun.randomUUIDv7()}`
    return db().withOrg(k.a.x.A, async (tx) => {
      await tx.sql`update data_schedule_runs set held_by = ${holder}, held_until = now() + interval '5 minutes', tries = tries + 1, question_id = ${Bun.randomUUIDv7()}, check_question_id = ${Bun.randomUUIDv7()} where org_id = ${tx.orgId} and state = 'waiting'`
      return (await tx.sql`select 1 from data_schedule_runs where held_by = ${holder}`).length > 0
    })
  }

  test('an order over the map waits for one that knows it, and a question to one database goes on with both', async () => {
    const one = await k.order(page)
    await k.to(MONDAY)
    await k.a.x.due()
    expect(await takenByTheOneBefore()).toBe(false)
    expect((await k.schedule(page, one.id)).runs).toEqual([expect.objectContaining({ dueAt: MONDAY, state: 'waiting' })])
    expect(await k.work()).toBe(1)
    expect((await k.told()).map(({ type, payload }) => [type, payload.value])).toEqual([['data.answer', turnoverOf(12)]])
    expect(await k.schedule(page, one.id)).toMatchObject({ paused: null, nextAt: NEXT_MONDAY, runs: [{ state: 'sent' }] })

    await k.a.sql`update data_schedule_runs set state = 'waiting', next_try_at = now(), ended_at = null`
    expect(await takenByTheOneBefore()).toBe(false)
    await k.a.sql`update data_pages set connection_id = ${k.a.crm.id}, source_ids = '{}'`
    expect(await takenByTheOneBefore()).toBe(true)
  })

  test('after days with it alone the answers of those days do not come all at once', async () => {
    const one = await k.order(page)
    await k.to(MONDAY)
    await k.a.x.due()
    await k.to(MONDAY, 3 * 24 * HOUR)
    await k.work()
    expect(await k.told()).toEqual([])
    expect(await k.schedule(page, one.id)).toMatchObject({ paused: null, nextAt: NEXT_MONDAY, runs: [{ dueAt: MONDAY, state: 'left_out', reason: 'late' }] })
    await k.to(NEXT_MONDAY)
    await k.work()
    expect((await k.told()).map(({ type }) => type)).toEqual(['data.answer'])
  })
})

describe('the map changed', () => {
  const note = 'Cancelled orders no longer count.'
  const mine = async (who: Person = k.a.editor) => (await k.pageOf(page.id, who)).changes

  test('the page says it with its version and the note, until this person has read it', async () => {
    await k.changeAt('2027-01-01T09:00:00.000Z', 'number/turnover', { formula: 'sum(amount) * 2' }, note)
    const [change, ...more] = (await mine())!
    expect(more).toEqual([])
    expect({ ...change }).toEqual({ kind: 'number', id: 'turnover', title: 'Turnover', became: 'changed', version: { at: expect.stringMatching(/^2027-01-01T09:00/), number: null }, note, isRead: false })
    const { page: read } = await k.a.x.call(k.a.editor, 'PUT', k.at(page.id, '/changes-read'), { upTo: change!.version.at }, 200)
    expect(read.changes).toEqual([{ ...change, isRead: true }])
    // what one has read is not read by another
    expect((await mine(colleague))![0]!.isRead).toBe(false)
    // and a later one is new for both
    await k.changeAt('2027-01-02T09:00:00.000Z', 'number/turnover', { formula: 'sum(amount)' }, 'Back again.')
    expect(await mine()).toBeUndefined()
    await k.changeAt('2027-01-03T09:00:00.000Z', 'number/turnover', { formula: 'sum(amount) * 3' }, 'Three times.')
    expect(await mine()).toEqual([expect.objectContaining({ note: 'Three times.', isRead: false })])
    await k.changeAt('2027-01-03T10:00:00.000Z', 'number/turnover', { formula: 'sum(amount)' }, '')
  })

  test('another word for the same number is no news, and a number stands before the table that it is counted over', async () => {
    await k.changeAt('2027-01-01T09:00:00.000Z', 'number/turnover', { description: 'What we have sold, without tax.' }, 'Only the words.')
    expect(await mine()).toBeUndefined()
    const { content } = await k.a.map(k.a.editor, 'GET', '/entries/object/invoice') as { content: { questions: Record<string, unknown> } }
    try {
      await k.changeAt('2027-01-01T10:00:00.000Z', 'object/invoice', { questions: { ...content.questions, time_zone: 'UTC' } }, 'The days of London.')
      await k.changeAt('2027-01-01T11:00:00.000Z', 'number/turnover', { formula: 'sum(amount) * 2' }, note)
      expect((await mine())!.map(({ kind, id }) => `${kind}/${id}`)).toEqual(['number/turnover', 'object/invoice'])
    } finally {
      await k.changeAt('2027-01-12T09:00:00.000Z', 'object/invoice', { questions: content.questions })
      await k.changeAt('2027-01-12T10:00:00.000Z', 'number/turnover', { formula: 'sum(amount)' })
    }
  })

  test('the message of the next Monday says it once, and the one after that does not', async () => {
    await k.order(page)
    await k.order(page, { goesTo: { to: 'channel', roomId: room } })
    await k.changeAt('2027-01-01T09:00:00.000Z', 'number/turnover', { formula: 'sum(amount) * 2' }, note)
    try {
      await k.to(MONDAY)
      await k.work()
      const [first] = await k.told()
      expect(first!.payload).toMatchObject({ value: String(Number(turnoverOf(12)) * 2), changes: [{ kind: 'number', title: 'Turnover', became: 'changed', at: expect.stringMatching(/^2027-01-/), note: 'Cancelled orders no longer count' }], moreChanges: 0 })
      const [text] = (await k.said()).map((one) => one.text)
      expect(text).toContain('changed in the company map')
      expect(text).not.toContain('Cancelled')
      await k.to(NEXT_MONDAY)
      await k.work()
      const [, second] = await k.told()
      expect(second!.payload).not.toHaveProperty('changes')
      expect((await k.said())[1]!.text).not.toContain('changed in')
    } finally {
      await k.changeAt('2027-01-12T09:00:00.000Z', 'number/turnover', { formula: 'sum(amount)' })
    }
  })

  test('a change that came while a source was away is said in the message that goes out, not in the one that it comes later', async () => {
    await k.order(page)
    await k.changeAt('2027-01-01T09:00:00.000Z', 'number/turnover', { formula: 'sum(amount) * 2' }, note)
    try {
      await k.to(MONDAY)
      await k.work(k.away(k.a.erp))
      await k.to(MONDAY, HOUR)
      await k.work()
      const told = await k.told()
      expect(told.map(({ type, payload }) => [type, 'changes' in payload])).toEqual([['data.answer_missing', false], ['data.answer', true]])
    } finally {
      await k.changeAt('2027-01-12T09:00:00.000Z', 'number/turnover', { formula: 'sum(amount)' })
    }
  })

  // the numbers that came out stand with the page, as of every kept answer: here it is about the rows that they are made of
  test('of the rows that were put together nothing stays: not in a table, a mail, a chat, the log of changes or a line of the logs', async () => {
    const [title, name, other] = [plant('Title'), plant(), plant('Sued')]
    const keys = [212, 213].flatMap((n) => [accountNo(n), debtorNo(n)])
    await k.a.crmShop.admin.query('update sales.accounts set name = case account_no when $1 then $2 else $3 end where account_no in ($1, $4)', [accountNo(212), name, other, accountNo(213)])
    try {
      const one = await k.keep({ title })
      await k.order(one, {}, colleague)
      await k.order(one, { goesTo: { to: 'channel', roomId: room } })
      await k.open(one.id)
      await k.to(MONDAY)
      await k.work(k.away(k.a.crm))
      await k.to(MONDAY, HOUR)
      expect(await k.work()).toBe(2)
      expect((await k.told()).map(({ type }) => type).toSorted()).toEqual(['data.answer', 'data.answer_missing'])
      // whoever looks there finds what does stand there
      expect(await plantedInDatabase(k.a.x.w.t.admin, [title])).toEqual(expect.arrayContaining([`data_pages.title: ${title} as it is`, `cowork_chat_messages.content: ${title} as it is`]))
      expect(await plantedInDatabase(k.a.x.w.t.admin, [name, other, ...keys])).toEqual([])
      expect(plantedIn('logs', [...k.a.x.w.logs(), ...k.a.x.api.logs()].map((line) => JSON.stringify(line)).join('\n'), [name, other, ...keys])).toEqual([])
    } finally {
      await k.a.crmShop.admin.query("update sales.accounts set name = 'Customer ' || right(account_no, 3) where account_no = any ($1)", [[accountNo(212), accountNo(213)]])
    }
  }, 60_000)

  test('a number that was stopped gives no answer, and it is said why', async () => {
    await k.order(page)
    await k.to('2027-01-01T09:00:00.000Z')
    const { revision } = await k.a.map(k.a.admin, 'GET', '/entries/number/turnover')
    await k.a.map(k.a.admin, 'POST', '/entries/number/turnover', { decision: 'stop', revision, note: 'It is wrong.' })
    try {
      const { card, no } = await k.open(page.id)
      expect(card).toBeNull()
      expect(no.why).toBe('stopped')
      await k.to(MONDAY)
      await k.work()
      expect((await k.told()).map(({ type, payload }) => [type, payload.why])).toEqual([['data.answer_missing', 'failed']])
    } finally {
      await k.to(MONDAY, HOUR)
      await k.a.approve('number/turnover')
    }
  })
})
