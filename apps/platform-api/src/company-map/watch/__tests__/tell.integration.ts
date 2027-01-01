/** Who hears that a source has changed (CMP-8): the person who is responsible, once for each look, only of what they may see, and again when it is put right. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CompanyMapAnswerChanges, CompanyMapSourceChangesList } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { CUSTOMER, CUSTOMERS, INVOICE, INVOICES, type MadeUpTable, renamed, type WatchWorld, watchWorld, without } from './watch-world.ts'

let w: WatchWorld
let erp: string
let count = 0
const DAY = 86_400_000
const NOW = { invoices: INVOICES, customers: CUSTOMERS }
const tables = (changed: Partial<typeof NOW> & Record<string, Record<string, string>> = {}): MadeUpTable[] => Object.entries({ ...NOW, ...changed }).filter(([, columns]) => Object.keys(columns).length > 0).map(([name, columns]) => ({ name, columns }))
const responsible = (who: Person) => ({ owner: `person:${who.email}` })

beforeAll(async () => { w = await watchWorld('tell') }, 120_000)
afterAll(async () => { await w?.w.close() }, 60_000)
beforeEach(async () => {
  count += 1
  await w.clear()
  await w.sql`delete from notifications`
  await w.sql`delete from org_role_grants where org_id = ${w.A}`
  // the entries of the test before rest on a source that is gone
  erp = await w.source(`ERP ${count}`)
}, 60_000)

interface Told { type: string; who: string; payload: Record<string, unknown> }
const told = async (): Promise<Told[]> => {
  const names = new Map([['owner', w.owner], ['admin', w.admin], ['editor', w.editor], ['viewer', w.viewer]].map(([name, who]) => [(who as Person).userId, name as string]))
  const rows = (await w.sql`select type, user_id::text as "userId", payload from notifications where org_id = ${w.A} and type like 'company_map.%' order by created_at, type, user_id`) as unknown as Array<{ type: string; userId: string; payload: Record<string, unknown> }>
  return rows.map(({ type, userId, payload }) => ({ type: type.replace('company_map.', ''), who: names.get(userId) ?? userId, payload }))
}
const whoHeard = async () => (await told()).map(({ type, who, payload }) => `${who} ${type} ${payload.title}${payload.more ? ` +${payload.more}` : ''}`).sort()
const start = async () => { await w.tells(erp, tables()); await w.look(); w.pass(DAY) }
const answer = async (is: 'same' | 'right' | 'again', who: Person = w.admin) => {
  const list = (await w.w.call(who, 'GET', w.url('/source-changes'))).body as CompanyMapSourceChangesList
  const own = list.items.find(({ source }) => source === erp)!
  const answers: CompanyMapAnswerChanges['answers'] = own.changes.map(({ id }) => (is === 'same' ? { id, is, fit: 0 } : { id, is }))
  const said = await w.w.call(who, 'POST', w.url(`/source-changes/${erp}`), { mark: own.mark, answers })
  expect([said.status, said.text.slice(0, 400)]).toEqual([200, expect.any(String)])
}

describe('who hears it', () => {
  test('whoever is responsible, in one message about all of their entries, once, and again when somebody else has put it right', async () => {
    await w.addApproved(`object/invoice-${count}`, { ...INVOICE(erp), ...responsible(w.editor) })
    await w.addApproved(`object/customer-${count}`, { ...CUSTOMER(erp), ...responsible(w.viewer) })
    for (const one of ['turnover', 'average']) await w.addApproved(`number/${one}-${count}`, { title: one, object: `invoice-${count}`, formula: one === 'average' ? 'average(amount)' : 'sum(amount)', day: 'day', ...responsible(w.editor) })
    await start()
    expect(await told()).toEqual([])
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'total' }) }))
    await w.look()
    const all = await told()
    expect(all).toEqual([{
      type: 'source_changed', who: 'editor',
      payload: { source: erp, name: `ERP ${count}`, what: 'stopped', title: expect.any(String), more: 2, reason: expect.stringContaining('amount') },
    }])
    // the new name is a guess, and a guess can be a name that somebody may not hear of
    expect(JSON.stringify(all)).not.toContain('total')
    // the next looks find the same
    for (const _ of [1, 2, 3]) { w.pass(DAY); await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'total' }) })); await w.look() }
    expect(await told()).toHaveLength(1)
    await answer('same')
    expect((await told()).slice(1)).toEqual([{ type: 'source_repaired', who: 'editor', payload: { source: erp, name: `ERP ${count}`, title: expect.any(String), more: 2, actorName: expect.any(String) } }])
    w.pass(DAY)
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'total' }) }))
    await w.look()
    expect(await told()).toHaveLength(2)
  })
  test('who puts it right themselves is not told of it', async () => {
    await w.addApproved(`object/invoice-${count}`, { ...INVOICE(erp), ...responsible(w.admin) })
    await start()
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'total' }) }))
    await w.look()
    await answer('same')
    expect(await whoHeard()).toEqual(['admin source_changed Invoice'])
  })
  test('with nobody responsible, or a role, who approved it hears it; and when they have left, everybody who may approve', async () => {
    await w.addApproved(`object/invoice-${count}`, { ...INVOICE(erp), owner: 'role:finance' }, w.editor)
    await start()
    await w.tells(erp, tables({ invoices: without(INVOICES, 'amount') }))
    await w.look()
    expect(await whoHeard()).toEqual(['admin source_changed Invoice'])
    await w.sql`delete from notifications`
    await w.addApproved(`object/customer-${count}`, { ...CUSTOMER(erp), owner: 'role:sales' })
    w.pass(DAY)
    await w.tells(erp, tables({ invoices: without(INVOICES, 'amount') }))
    await w.look()
    await w.sql`update company_map_texts set about = jsonb_set(about::jsonb, '{approvers}', ${[crypto.randomUUID()]}::jsonb)::json where org_id = ${w.A} and entry_id = ${`customer-${count}`} and to_version is null`
    await w.tells(erp, tables({ invoices: without(INVOICES, 'amount'), customers: without(CUSTOMERS, 'country') }))
    await w.look()
    expect(await whoHeard()).toEqual(['admin source_changed Customer', 'owner source_changed Customer'])
  })
  test('one look finds changes of several kinds: what gives no answer any more comes first, and the rest is counted', async () => {
    await w.addApproved(`object/invoice-${count}`, { ...INVOICE(erp), ...responsible(w.editor) })
    await w.addApproved(`object/customer-${count}`, { ...CUSTOMER(erp), ...responsible(w.editor) })
    await start()
    await w.tells(erp, tables({ invoices: { ...INVOICES, paid: 'timestamp with time zone' }, customers: without(CUSTOMERS, 'country') }))
    await w.look()
    expect(await told()).toEqual([{ type: 'source_changed', who: 'editor', payload: { source: erp, name: `ERP ${count}`, what: 'stopped', title: 'Customer', more: 1, reason: expect.stringContaining('country') } }])
  })
  test('the source is as it was: they hear that one press lets it count again', async () => {
    await w.addApproved(`object/invoice-${count}`, { ...INVOICE(erp), ...responsible(w.editor) })
    await start()
    await w.tells(erp, tables({ invoices: without(INVOICES, 'amount') }))
    await w.look()
    w.pass(DAY)
    await w.tells(erp, tables())
    await w.look()
    expect((await told()).map(({ type, payload }) => [type, payload.what])).toEqual([['source_changed', 'stopped'], ['source_changed', 'back']])
    await answer('again')
    expect((await told()).map(({ type }) => type)).toEqual(['source_changed', 'source_changed', 'source_repaired'])
  })
  test('100 tables change at once: one message to each person', async () => {
    const many = Array.from({ length: 100 }, (_, i) => i)
    const made = (columns: Record<string, string>): MadeUpTable[] => many.map((i) => ({ name: `t${i}`, columns }))
    await w.give(w.viewer, ['data.ask'])
    for (const i of many) await w.addApproved(`object/many-${count}-${i}`, { ...CUSTOMER(erp, `t${i}`), title: `Thing ${i}`, ...responsible(i % 2 ? w.editor : w.viewer) })
    await w.tells(erp, made(CUSTOMERS))
    await w.look()
    await w.tells(erp, made(without(CUSTOMERS, 'country')))
    await w.look()
    const all = await told()
    expect(all.map(({ who, payload }) => [who, payload.more]).sort()).toEqual([['editor', 49], ['viewer', 49]])
  }, 120_000)
})

describe('nobody hears more than they may see', () => {
  test('a source that is not for the responsible person: who approved it hears it, and no name goes to the other one', async () => {
    await w.addApproved(`object/invoice-${count}`, { ...INVOICE(erp), ...responsible(w.editor) })
    await start()
    await w.openFor(erp, [w.admin])
    await w.tells(erp, tables({ invoices: without(INVOICES, 'amount') }))
    await w.look()
    expect(await whoHeard()).toEqual(['admin source_changed Invoice'])
  })
  test('a responsible person who may ask no database at all does not hear what is in one', async () => {
    await w.addApproved(`object/invoice-${count}`, { ...INVOICE(erp), ...responsible(w.viewer) })
    await start()
    await w.tells(erp, tables({ invoices: without(INVOICES, 'amount') }))
    await w.look()
    expect(await whoHeard()).toEqual(['admin source_changed Invoice'])
  })
  test('a responsible person who has left the organisation hears nothing', async () => {
    await w.give(w.viewer, ['data.ask'])
    const before = await w.sql`select * from memberships where org_id = ${w.A} and user_id = ${w.viewer.userId}`
    await w.addApproved(`object/invoice-${count}`, { ...INVOICE(erp), ...responsible(w.viewer) })
    await start()
    await w.sql`delete from memberships where org_id = ${w.A} and user_id = ${w.viewer.userId}`
    try {
      await w.tells(erp, tables({ invoices: without(INVOICES, 'amount') }))
      await w.look()
      expect(await whoHeard()).toEqual(['admin source_changed Invoice'])
    } finally {
      for (const row of before) await w.sql`insert into memberships ${w.sql(row)}`
    }
  })
})
