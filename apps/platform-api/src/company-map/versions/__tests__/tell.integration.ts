/** Who uses an entry of the company map hears of a change that alters numbers, once (CMP-7, docs/cloud/company-map-versions.md; docs/security/company-map.md: S1, S6). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CompanyMapKey } from '@nexgile/platform-client'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { from } from '../../__tests__/company-world.ts'
import { reportUse, type UsingPart } from '../uses.ts'
import { REST_MS, type TellEnv, tellDue, tellEnv, WAIT_MS } from '../tell.ts'
import { versionsWorld, type VersionsWorld } from './versions-world.ts'

let m: VersionsWorld
let env: TellEnv
const key = (name: string): CompanyMapKey => ({ kind: name.split('/')[0] as CompanyMapKey['kind'], id: name.split('/')[1]! })

/** A place of somebody that works with these entries. */
async function uses(part: UsingPart, title: string, by: Person, entries: string[], version: string | null = null): Promise<string> {
  const id = await m.place(part, title, { by })
  await m.inA((tx) => reportUse(tx, { part, id, entries: entries.map(key), version: version === null ? null : { at: version, number: null }, at: m.w.clock.now }))
  return id
}
/** Versions that are made in the same millisecond are a millisecond apart, so there is a second more than it takes. */
const wait = (ms = REST_MS + 1_000) => { m.w.clock.now += ms }
const tell = () => tellDue(env)
interface Told { who: string; payload: { kind: string; id: string; title: string; became: string; more: number; places: string[]; morePlaces: number; since: string | null; at: string }; actor: string | null }
/** What everybody has been told since the last look, by name. */
async function told(): Promise<Record<string, string[]>> {
  const rows = (await m.w.t.admin`
    with seen as (update notifications set archived_at = now() where org_id = ${m.c.orgA.id} and type = 'company_map.changed' and archived_at is null returning user_id as who, payload, created_at, id)
    select who, payload from seen order by created_at, id`) as unknown as Told[]
  const names = new Map([[m.owner.userId, 'owner'], [m.admin.userId, 'admin'], [m.editor.userId, 'editor'], [m.viewer.userId, 'viewer']])
  const by: Record<string, string[]> = {}
  for (const { who, payload: p } of rows) (by[names.get(who)!] ??= []).push(`${p.title} ${p.became}${p.more > 0 ? ` +${p.more}` : ''} in ${p.places.join(', ')}${p.morePlaces > 0 ? ` +${p.morePlaces}` : ''}`)
  return by
}

beforeAll(async () => {
  m = await versionsWorld('tell')
  env = tellEnv(m.w.deps)
  await m.source('CRM')
  await m.source('ERP')
  await m.addApproved('object/invoice', { source: from('crm', 'crm.invoices') })
  await m.addApproved('object/cost', { source: from('erp', 'erp.costs') })
  await m.addApproved('number/turnover', { title: 'Turnover', source: from('crm') })
  await m.addApproved('number/orders', { title: 'Orders', formula: 'count()', unit: undefined, source: from('crm') })
  await m.addApproved('number/costs', { title: 'Costs', object: 'cost', source: from('erp') })
}, 60_000)
afterAll(async () => { await m?.w.close() }, 60_000)
beforeEach(async () => {
  await m.w.t.admin`delete from company_map_uses where org_id = ${m.c.orgA.id}`
  wait()
  await tell()
  await told()
})

describe('whoever uses an entry', () => {
  test('hears once that it gives other numbers, where they use it, and which two versions are compared', async () => {
    const before = await m.now()
    await uses('answer', 'Weekly turnover', m.owner, ['number/turnover'])
    await uses('schedule', 'Each Monday', m.owner, ['number/turnover'])
    await uses('answer', 'Of the editor', m.editor, ['number/orders'])
    const now = await m.alter('number/turnover', { formula: 'sum(amount) * 2' })
    wait()
    expect(await tell()).toEqual({ organisations: 1, people: 1 })
    const [row] = (await m.w.t.admin`select user_id as who, payload, actor_id as actor from notifications where org_id = ${m.c.orgA.id} and type = 'company_map.changed' and archived_at is null`) as unknown as Told[]
    expect([row!.who, row!.payload]).toEqual([m.owner.userId, { kind: 'number', id: 'turnover', title: 'Turnover', became: 'changed', more: 0, places: expect.any(Array), morePlaces: 0, since: before, at: now }])
    expect([...row!.payload.places].sort()).toEqual(['Each Monday', 'Weekly turnover'])
    expect(await tell()).toEqual({ organisations: 0, people: 0 })
    wait(WAIT_MS)
    expect(await tell()).toEqual({ organisations: 0, people: 0 })
    expect(Object.keys(await told())).toEqual(['owner'])
    // in the app alone, as long as they do not want more
    expect((await m.w.t.admin`select 1 from email_outbox where org_id = ${m.c.orgA.id} and template = 'company_map.changed'`).length).toBe(0)
  })

  test('gets an email as well when they want that', async () => {
    await uses('answer', 'Weekly turnover', m.owner, ['number/turnover'])
    const set = await m.w.call(m.owner, 'PUT', '/api/v1/me/notification-preferences', { items: [{ orgId: m.c.orgA.id, type: 'company_map.changed', channel: 'email', enabled: true }] })
    expect([set.status, set.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    await m.alter('number/turnover', { formula: 'sum(amount) * 3' })
    wait()
    await tell()
    await tell()
    expect((await m.w.t.admin`select to_address::text as address from email_outbox where org_id = ${m.c.orgA.id} and template = 'company_map.changed'`).length).toBe(1)
    await m.w.call(m.owner, 'PUT', '/api/v1/me/notification-preferences', { items: [{ orgId: m.c.orgA.id, type: 'company_map.changed', channel: 'email', enabled: false }] })
  })

  test('hears of ten approvals in a row once, when it is quiet, and after a quarter of an hour at the latest', async () => {
    await uses('answer', 'Board numbers', m.owner, ['number/turnover', 'number/orders'])
    for (let n = 4; n < 13; n++) await m.alter('number/turnover', { formula: `sum(amount) * ${n}` })
    await m.alter('number/orders', { formula: 'count() + 1' })
    wait(REST_MS - 10_000)
    expect(await tell()).toEqual({ organisations: 0, people: 0 })
    wait(11_000)
    expect(await tell()).toEqual({ organisations: 1, people: 1 })
    expect(await told()).toEqual({ owner: ['Orders changed +1 in Board numbers'] })
    // somebody works on it without a rest
    for (let n = 0; n < 16; n++) {
      await m.alter('number/turnover', { formula: `sum(amount) * ${n + 20}` })
      wait(60_000)
      expect([n, (await tell()).people]).toEqual([n, n === 14 ? 1 : 0])
    }
    expect(await told()).toEqual({ owner: ['Turnover changed in Board numbers'] })
  }, 30_000)

  test('hears nothing of a change that was taken back, of other words, and of an entry that is new', async () => {
    await uses('answer', 'Board numbers', m.owner, ['number/turnover'])
    const { content } = await m.entry('number/turnover')
    await m.alter('number/turnover', { formula: 'sum(amount) * 77' })
    await m.alter('number/turnover', { formula: content.formula })
    await m.alter('number/turnover', { description: 'In other words.', also: ['revenue'] })
    await m.addApproved('number/average', { title: 'Average', formula: 'average(amount)', source: from('crm') })
    wait()
    expect(await tell()).toEqual({ organisations: 1, people: 0 })
    expect(await told()).toEqual({})
  })

  test('hears of the table under a number, of one that was stopped, taken out, and that counts again', async () => {
    await uses('answer', 'Board numbers', m.owner, ['number/turnover'])
    await m.alter('object/invoice', { table: 'crm.other_invoices' })
    wait()
    await tell()
    expect(await told()).toEqual({ owner: ['Object invoice changed in Board numbers'] })
    const then = await m.now()
    const turnover = await m.entry('number/turnover')
    await m.decide('number/turnover', { decision: 'stop', revision: turnover.revision, note: 'Wrong' })
    wait()
    await tell()
    expect(await told()).toEqual({ owner: ['Turnover outdated in Board numbers'] })
    await m.decide('number/turnover', { decision: 'take_out', revision: (await m.entry('number/turnover')).revision })
    wait()
    await tell()
    // it gave no answers before either
    expect(await told()).toEqual({})
    await m.back({ to: then, seen: await m.now() })
    await uses('schedule', 'Each Monday', m.editor, ['number/turnover'], then)
    wait()
    await tell()
    expect(await told()).toEqual({})
  })
})

describe('who is told goes by what they may see now', () => {
  test('whoever decided it is not told of it, and is told of what somebody else did', async () => {
    for (const [by, title] of [[m.admin, 'Of the admin'], [m.owner, 'Of the owner'], [m.editor, 'Of the editor']] as const) await uses('answer', title, by, ['number/turnover', 'number/orders'])
    await m.alter('number/turnover', { formula: 'sum(amount) * 5' }, { approver: m.admin })
    await m.alter('number/orders', { formula: 'count() + 5' }, { approver: m.owner })
    wait()
    await tell()
    expect(await told()).toEqual({ admin: ['Orders changed in Of the admin'], owner: ['Turnover changed in Of the owner'], editor: ['Orders changed +1 in Of the editor'] })
  })

  test('nothing of a source that is closed for them by now, of a place that they may not see any more, or after they have left', async () => {
    await uses('answer', 'Costs of the editor', m.editor, ['number/costs', 'number/turnover'])
    await uses('answer', 'Costs of the owner', m.owner, ['number/costs'])
    await uses('answer', 'Costs of the viewer', m.viewer, ['number/costs'])
    await m.openFor('erp', [m.viewer])
    await m.alter('number/costs', { formula: 'sum(amount) * 5' }, { by: m.owner })
    await m.takeRights(m.viewer)
    wait()
    expect((await tell()).people).toBe(1)
    // whoever looks after the databases may ask all of them
    expect(await told()).toEqual({ owner: ['Costs changed in Costs of the owner'] })
    await m.give(m.viewer, ['data.ask'])
    await m.alter('number/costs', { formula: 'sum(amount) * 6' }, { by: m.owner })
    await m.alter('number/turnover', { formula: 'sum(amount) * 6' })
    wait()
    await tell()
    expect(await told()).toEqual({ owner: ['Costs changed in Costs of the owner'], viewer: ['Costs changed in Costs of the viewer'], editor: ['Turnover changed in Costs of the editor'] })
    await m.alter('number/costs', { formula: 'sum(amount) * 7' }, { by: m.owner })
    await m.w.t.admin`update memberships set ends_at = now() - interval '1 minute' where org_id = ${m.c.orgA.id} and user_id = ${m.viewer.userId}`
    wait()
    await tell()
    await m.w.t.admin`update memberships set ends_at = null where org_id = ${m.c.orgA.id} and user_id = ${m.viewer.userId}`
    expect(await told()).toEqual({ owner: ['Costs changed in Costs of the owner'] })
    await m.openFor('erp', 'everyone')
  })

  test('a thing of which the part that changed is not for them is the same one for them', async () => {
    const part = (key: string) => ({ object: key === 'crm' ? 'invoice' : 'cost', key: 'number' })
    await m.addApproved('thing/deal', { title: 'Deal', in: { crm: part('crm'), erp: part('erp') }, leading: 'crm', source: [from('crm'), from('erp', 'erp.costs')] })
    await m.openFor('erp', [m.viewer])
    await uses('answer', 'Of the editor', m.editor, ['thing/deal'])
    await uses('answer', 'Of the owner', m.owner, ['thing/deal'])
    wait()
    await tell()
    await told()
    await m.alter('thing/deal', { in: { crm: part('crm'), erp: { ...part('erp'), key: 'customer' } } }, { by: m.owner, approver: m.admin })
    wait()
    await tell()
    expect(await told()).toEqual({ owner: ['Deal changed in Of the owner'] })
    await m.openFor('erp', 'everyone')
  })

  test('what begins to count is no change for a place that waited for it', async () => {
    await uses('answer', 'Of the owner', m.owner, ['number/turnover', 'number/margin'])
    await m.addApproved('number/margin', { title: 'Margin', formula: 'average(amount)', source: from('crm') })
    wait()
    expect(await tell()).toEqual({ organisations: 1, people: 0 })
    expect(await told()).toEqual({})
  })

  test('what is new, is used at once and then gets another text, all before anybody is told, is a change for whoever used it', async () => {
    await uses('answer', 'Waited for it', m.owner, ['number/rebate'])
    wait(1_000)
    await m.addApproved('number/rebate', { title: 'Rebate', formula: 'average(amount)', source: from('crm') })
    wait(1_000)
    await uses('answer', 'Used the first text', m.viewer, ['number/rebate'])
    wait(1_000)
    await m.alter('number/rebate', { formula: 'average(amount) * 2' })
    wait(1_000)
    await uses('answer', 'Used the second text', m.editor, ['number/rebate'])
    wait()
    await tell()
    expect(await told()).toEqual({ viewer: ['Rebate changed in Used the first text'] })
  })

  test('a place that stays with one version hears of what changed since, and one that was made with the text of now hears nothing', async () => {
    const then = await m.now()
    await uses('answer', 'Of before', m.owner, ['number/turnover'], then)
    const now = await m.alter('number/turnover', { formula: 'sum(amount) * 8' })
    await uses('answer', 'Of now', m.owner, ['number/turnover'], now)
    await uses('answer', 'Of now as well', m.editor, ['number/turnover'], now)
    wait()
    await tell()
    expect(await told()).toEqual({ owner: ['Turnover changed in Of before'] })
  })

  test('while the map is switched off nobody hears anything, and afterwards they do', async () => {
    await uses('answer', 'Board numbers', m.owner, ['number/turnover'])
    await m.alter('number/turnover', { formula: 'sum(amount) * 9' })
    const set = async (isOn: boolean) => { await m.w.t.admin`update feature_flags set rules = ${{ enabled: isOn, percent: 100 }} where key = 'cloud.company_map'`; await m.w.deps.flags.refresh(); await m.w.deps.flags.refresh() }
    await set(false)
    wait()
    const off = await tell().finally(() => set(true))
    expect([off, await told()]).toEqual([{ organisations: 0, people: 0 }, {}])
    await tell()
    expect(await told()).toEqual({ owner: ['Turnover changed in Board numbers'] })
  })
  test('of an organisation that is suspended, deleted or without its own key nobody hears anything, and afterwards they do', async () => {
    await uses('answer', 'Numbers of March', m.owner, ['number/turnover'])
    await m.alter('number/turnover', { formula: 'sum(amount) * 11' })
    wait()
    await whileShut(m.w.t.admin, m.c.orgA.id, async () => expect(await tell()).toEqual({ organisations: 0, people: 0 }))
    expect(await told()).toEqual({})
    await tell()
    expect(await told()).toEqual({ owner: ['Turnover changed in Numbers of March'] })
  })
})

describe('once', () => {
  test('a change that touches 200 places is one message to each person, with three of them by name', async () => {
    for (let n = 0; n < 200; n++) await uses('term', `Word ${String(n).padStart(3, '0')}`, n % 2 === 0 ? m.owner : m.editor, ['number/turnover'])
    await m.alter('number/turnover', { formula: 'sum(amount) * 10' })
    wait()
    const began = performance.now()
    expect((await tell()).people).toBe(2)
    expect(performance.now() - began).toBeLessThan(5_000)
    const all = await told()
    expect(Object.keys(all).sort()).toEqual(['editor', 'owner'])
    for (const messages of Object.values(all)) expect(messages).toEqual([expect.stringMatching(/^Turnover changed in Word \d{3}, Word \d{3}, Word \d{3} \+97$/)])
  }, 60_000)

  test('500 people who use it: each of them hears it once, also with two workers at the same moment, and nobody waits long', async () => {
    const mark = Date.now().toString(36)
    await m.w.t.admin.unsafe(`
      insert into users (id, primary_email, display_name, last_sign_in_at) select gen_random_uuid(), 'many-${mark}-' || i || '@load.test', i::text, now() from generate_series(1, 500) i;
      insert into memberships (org_id, user_id, role, invited_by, created_at, signed_in_on, signed_in_by, used_on)
        select '${m.c.orgA.id}', id, 'editor', '${m.owner.userId}', now(), current_date, 'account', current_date from users where primary_email like 'many-${mark}-%';`)
    const many = (await m.w.t.admin`select id from users where primary_email like ${`many-${mark}-%`}`) as unknown as Array<{ id: string }>
    try {
      for (const { id } of many) await uses('answer', 'My turnover', { ...m.editor, userId: id }, ['number/turnover'])
      await m.alter('number/turnover', { formula: 'sum(amount) * 500' })
      wait()
      const began = performance.now()
      const told = await Promise.all([tell(), tell()])
      expect(performance.now() - began).toBeLessThan(10_000)
      expect(told.reduce((sum, { people }) => sum + people, 0)).toBe(500)
      const heard = (await m.w.t.admin`select user_id, count(*)::int as n from notifications where org_id = ${m.c.orgA.id} and type = 'company_map.changed' and archived_at is null group by user_id`) as unknown as Array<{ user_id: string; n: number }>
      expect(heard.map(({ user_id }) => user_id).sort()).toEqual(many.map(({ id }) => id).sort())
      expect(heard.filter(({ n }) => n !== 1)).toEqual([])
    } finally {
      await m.w.t.admin`delete from notifications where org_id = ${m.c.orgA.id}`
      await m.w.t.admin`delete from memberships where org_id = ${m.c.orgA.id} and user_id in (select id from users where primary_email like ${`many-${mark}-%`})`
    }
  }, 120_000)

  test('with several workers at the same moment, and after one that broke in the middle', async () => {
    await uses('answer', 'Of the owner', m.owner, ['number/turnover'])
    await uses('answer', 'Of the editor', m.editor, ['number/turnover'])
    await m.alter('number/turnover', { formula: 'sum(amount) * 11' })
    wait()
    let count = 0
    const broken: TellEnv = { ...env, notifier: { notify: async (tx, input) => { if (++count === 2) throw new Error('the worker is gone'); return env.notifier.notify(tx, input) } } }
    await expect(tellDue(broken)).rejects.toThrow('the worker is gone')
    expect(await told()).toEqual({})
    const people = await Promise.all([1, 2, 3, 4].map(() => tell()))
    expect(people.reduce((sum, one) => sum + one.people, 0)).toBe(2)
    expect(await told()).toEqual({ owner: ['Turnover changed in Of the owner'], editor: ['Turnover changed in Of the editor'] })
  })

  test('what is approved while somebody is being told is told the next time', async () => {
    await uses('answer', 'Of the owner', m.owner, ['number/turnover', 'number/orders'])
    await m.alter('number/turnover', { formula: 'sum(amount) * 12' })
    wait()
    let between: Promise<unknown> | null = null
    await tellDue({ ...env, notifier: { notify: (tx, input) => { between ??= m.alter('number/orders', { formula: 'count() + 12' }); return env.notifier.notify(tx, input) } } })
    await between
    expect(await told()).toEqual({ owner: ['Turnover changed in Of the owner'] })
    wait()
    await tell()
    expect(await told()).toEqual({ owner: ['Orders changed in Of the owner'] })
  })
})
