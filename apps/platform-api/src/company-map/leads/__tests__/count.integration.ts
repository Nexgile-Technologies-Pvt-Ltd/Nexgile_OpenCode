/** ONE-5 (#2445): how many records differ, counted over two real databases: the same numbers that were planted by hand, in whose name, when again, and what is kept. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ownProcess } from '@nexgile/agent-runtime/own-process'
import { DIFFER_PROCESS } from '@nexgile/data-across/differ'
import type { ClosedProcess } from '@nexgile/data-across/match'
import { CLIENTS, type ClientsWorld, clientsWorld, MAP, PLANTED } from './clients-world.ts'

let w: ClientsWorld
beforeAll(async () => { w = await clientsWorld() }, 120_000)
afterAll(async () => { await w?.close() }, 60_000)

const HOUR = 3_600_000
const inBoth = CLIENTS - PLANTED.onlyInCrm
const fieldsOf = async () => Object.fromEntries((await w.row())!.fields.fields.map((one: { field: string }) => [one.field, one]))

describe('the numbers', () => {
  test('are those that were planted, and what is only written in another way counts apart', async () => {
    expect(await w.count()).toBe('counted')
    const { fields, fields_at: at, fields_why: why, fields_next_at: next } = (await w.row())!
    expect([why, at.getTime(), next.getTime() > at.getTime()]).toEqual([null, w.a.x.w.clock.now, true])
    expect([fields.things, fields.part, fields.rows]).toEqual([CLIENTS, null, { crm: { all: CLIENTS + PLANTED.withoutKey, without: PLANTED.withoutKey, twice: 0 }, erp: { all: inBoth, without: 0, twice: 0 } }])
    const { name, country, in_charge: inCharge } = await fieldsOf()
    expect(name).toMatchObject({ beside: 'crm', compared: inBoth, differ: PLANTED.name, spelling: PLANTED.spelling, apart: 0 })
    expect(country).toMatchObject({ beside: 'erp', compared: inBoth - PLANTED.countryEmpty, differ: PLANTED.country, spelling: 0, parts: { erp: { there: inBoth, filled: inBoth - PLANTED.countryEmpty, missing: PLANTED.countryEmpty + PLANTED.onlyInCrm }, crm: { filled: inBoth, missing: 0 } } })
    // nobody has decided: the one that leads the thing is held beside the other
    expect(inCharge).toMatchObject({ beside: 'crm', differ: PLANTED.inCharge, parts: { crm: { newest: PLANTED.newerInCrm }, erp: { newest: PLANTED.inCharge - PLANTED.newerInCrm } } })
  }, 60_000)
  test('no value and no key of a source is kept, and the record of questions has every question', async () => {
    const all = JSON.stringify([await w.row(), await w.a.sql`select statement, title, message from data_questions`])
    expect(all).not.toMatch(/Client \d|Other \d|Person \d|Somebody else|K-\d{5}|\d{10}'/)
    const asked = await w.a.sql`select distinct user_id as "userId", connection_name as name, state, title, workspace_id as workspace from data_questions`
    expect((asked as unknown as Array<{ name: string }>).map((row) => ({ ...row })).toSorted((x, y) => (x.name < y.name ? -1 : 1))).toEqual(['CRM', 'ERP'].map((name) => ({ userId: w.a.owner.userId, name, state: 'ok', title: 'The map counts where systems do not say the same', workspace: null })))
  })
})

describe('when it is counted again', () => {
  const asked = async () => Number((await w.a.sql`select count(*)::int as n from data_questions`)[0]!.n)
  test('the next night nothing has changed, and no source is asked', async () => {
    const before = await asked()
    await w.pass(24 * HOUR)
    expect(await w.count()).toBe('still_right')
    expect(await asked()).toBe(before)
    expect((await w.row())!.fields_next_at.getTime()).toBeGreaterThan(w.a.x.w.clock.now)
  })
  test('another system that leads changes no number of two systems', async () => {
    const before = await asked()
    await w.a.change('thing/client', { leads: { name: 'erp', country: 'erp' } })
    // also before the clock has looked at the new text
    expect(await w.count()).toBe('still_right')
    await w.look()
    expect(await w.count()).toBe('still_right')
    expect([await asked(), (await w.row())!.fields.fields.length]).toEqual([before, 4])
  })
  test('after a week, and after another key', async () => {
    await w.pass(7 * 24 * HOUR)
    expect(await w.count()).toBe('counted')
    // without the rule for the leading text no number of the CRM is one of the ERP
    await w.a.change('thing/client', { in: { crm: { object: 'crm-client', key: 'no', zeros: 'none' }, erp: { object: 'erp-client', key: 'kunnr', zeros: 'none', fields: { name: 'name1' } } } })
    await w.look()
    expect(await w.count()).toBe('counted')
    expect((await fieldsOf()).name).toMatchObject({ compared: 0, differ: 0 })
    await w.a.change('thing/client', { in: { crm: { object: 'crm-client', key: 'no', strip: 'K-', zeros: 'none' }, erp: { object: 'erp-client', key: 'kunnr', zeros: 'none', fields: { name: 'name1' } } } })
    await w.look()
    expect(await w.count()).toBe('counted')
    expect((await fieldsOf()).name).toMatchObject({ differ: PLANTED.name })
  }, 60_000)
  test('another text of one of its objects is approved: it is counted after the next look, and not in its night', async () => {
    const isDue = async () => (await w.row())!.fields_next_at.getTime() <= w.a.x.w.clock.now
    await w.look()
    expect(await isDue()).toBe(false)
    await w.a.change('object/erp-client', { description: 'Who buys on account.' })
    await w.look()
    expect(await isDue()).toBe(true)
    expect(await w.count()).toBe('counted')
    expect([await isDue(), (await fieldsOf()).name.differ]).toEqual([false, PLANTED.name])
    // another entry of the same source is none of it
    await w.a.write('object/other', { title: 'Something else', table: 'sales.clients', key: ['no'], questions: MAP['object/crm-client']!.questions, fields: { no: (MAP['object/crm-client']!.fields as Record<string, unknown>).no } })
    await w.a.approve('object/other')
    await w.look()
    expect(await isDue()).toBe(false)
  })
  test('somebody says by which clock the ERP writes its times: that is counted again too', async () => {
    const due = async () => (await w.row())!.fields_next_at.getTime() <= w.a.x.w.clock.now
    const say = (clock: string | null) => w.a.sql`update data_connections set settings = case when ${clock}::text is null then settings - 'time_zone' else settings || jsonb_build_object('time_zone', ${clock}::text) end where org_id = ${w.a.x.A} and id = ${w.a.erp.id}`
    const [{ was }] = await w.a.sql`select settings->>'time_zone' as was from data_connections where org_id = ${w.a.x.A} and id = ${w.a.erp.id}` as unknown as [{ was: string | null }]
    await w.look()
    expect(await due()).toBe(false)
    await say('America/New_York')
    await w.look()
    expect(await due()).toBe(true)
    expect(await w.count()).toBe('counted')
    await say(was)
    await w.look()
    expect(await w.count()).toBe('counted')
    expect(await due()).toBe(false)
  })
})

describe('something happens while it is counted', () => {
  /** What is done when the lists are read and before the numbers are written, a second later. */
  const meanwhile = (does: () => Promise<unknown>): ClosedProcess => ({ async run(...given) { w.a.x.w.clock.now += 1_000; await does(); w.a.x.w.clock.now += 1_000; return ownProcess(DIFFER_PROCESS).run(...given) } })
  const isDue = async () => { const row = (await w.row())!; return [row.fields_asked_at !== null, row.fields_next_at.getTime() <= w.a.x.w.clock.now] }
  test('somebody wants new numbers: these are not theirs, and it is counted once more for them', async () => {
    await w.pass(7 * 24 * HOUR)
    expect(await w.count({ own: meanwhile(() => w.ask()) })).toBe('counted')
    expect(await isDue()).toEqual([true, true])
    expect(await w.count()).toBe('counted')
    expect(await isDue()).toEqual([false, false])
  })
  test('somebody waits, and another text is approved: they get numbers, and what the new text says is counted next', async () => {
    await w.ask()
    await w.a.change('thing/client', { leads: { name: 'crm', country: 'erp' } })
    expect(await w.count()).toBe('counted')
    expect(await isDue()).toEqual([false, false])
    await w.ask()
    expect(await w.count({ own: meanwhile(async () => { await w.a.change('thing/client', { leads: { name: 'crm', country: 'crm' } }); await w.look() }) })).toBe('counted')
    expect(await isDue()).toEqual([false, true])
    expect(await w.count()).toBe('still_right')
    await w.a.change('thing/client', { leads: { name: 'erp', country: 'erp' } })
  })
})

describe('a part of very many', () => {
  test('the first records of the leading system and the same ones of the other, and it is said', async () => {
    expect(await w.ask()).toBe(true)
    // a second time it is the same wish
    expect(await w.ask()).toBe(false)
    expect(await w.count({ most: { rows: 500, first: 200 } })).toBe('counted')
    const { fields, fields_asked_at: waits } = (await w.row())!
    expect([fields.part, waits]).toEqual([200, null])
    expect(fields.things).toBe(200)
    expect(fields.rows.erp.all).toBeLessThanOrEqual(200)
  }, 60_000)
})

describe('nobody and nothing to count with', () => {
  const again = async () => { await w.ask(); return w.count() }
  test('whoever is responsible gets only some rows of one of the systems, and a source is away', async () => {
    const before = (await w.row())!.fields_at
    await w.a.set(w.a.crm, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'clients', sees: 'own', column: 'name', is: 'address', field: null }] } })
    expect(await again()).toBe('nobody')
    expect((await w.row())!).toMatchObject({ fields_why: 'nobody', fields_at: before, fields_tries: 0 })
    await w.a.set(w.a.crm, { rows: { by: 'everyone', tables: [] } } as never)
    await w.a.erpShop.admin.query(`alter role ${w.a.erpShop.reader} nologin`)
    await w.a.erpShop.admin.query(`select pg_terminate_backend(pid) from pg_stat_activity where usename = '${w.a.erpShop.reader}'`)
    await w.pass(HOUR)
    // a question that finds nobody there has the connection checked, and soon after that it is known that the source is away
    expect(await again()).toBe('too_early')
    expect((await w.row())!.fields_next_at.getTime() - w.a.x.w.clock.now).toBe(20_000)
    await w.a.erpShop.admin.query(`alter role ${w.a.erpShop.reader} login`)
    await w.a.set(w.a.erp, { isPaused: true })
    await w.pass(HOUR)
    expect(await w.count()).toBe('away')
    const row = (await w.row())!
    expect([row.fields_why, row.fields_tries, row.fields_next_at.getTime() - w.a.x.w.clock.now]).toEqual(['away', 1, HOUR])
    // what was counted before is still there
    expect(row.fields.part).toBe(200)
    await w.a.set(w.a.erp, { isPaused: false })
    await w.pass(HOUR)
    await w.a.x.halfAMinute()
    expect(await w.count()).toBe('counted')
  }, 60_000)
})

describe('a system with one record, and with none', () => {
  const leave = async (crm: string, erp: string) => {
    await w.a.crmShop.admin.query(`delete from sales.clients where ${crm}`)
    await w.a.erpShop.admin.query(`delete from sales.debtors_of_clients where ${erp}`)
    await w.ask()
    expect(await w.count()).toBe('counted')
    return [(await w.row())!.fields.things, (await fieldsOf()).name] as const
  }
  test('the numbers are about what is there', async () => {
    expect(await leave(`no is distinct from 'K-00001'`, `kunnr <> '0000000001'`)).toMatchObject([1, { compared: 1, differ: 1, spelling: 0 }])
    expect(await leave('false', 'true')).toMatchObject([1, { compared: 0, differ: 0, parts: { erp: { there: 0, filled: 0, missing: 1 } } }])
    expect(await leave('true', 'true')).toMatchObject([0, { compared: 0, differ: 0 }])
  }, 60_000)
})
