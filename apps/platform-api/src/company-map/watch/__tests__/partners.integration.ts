/**
 * CMP-8 (#2440): which keys find their partner in another source is counted again each night, in two databases that answer. An ERP that begins to write its numbers in another way loses no column, and
 * still the map says so the next morning.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CompanyMapSourceChanges } from '@nexgile/platform-client'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import { COUNT_TITLE, countEntry } from '../count.ts'
import { lookAfterRead, lookAtWhatIsDue, orderCounts } from '../jobs.ts'
import { PARTNERS_GONE } from '../partners.ts'
import { DAY, inCrm, inErp, NUMBERS, partnersWorld, type PartnersWorld } from './partners-world.ts'

let w: PartnersWorld
beforeAll(async () => { w = await partnersWorld() }, 120_000)
afterAll(() => w?.close(), 60_000)
// from noon on, whenever this runs: the next night is far away, and a test that lets some minutes or hours pass does not reach it
beforeEach(() => w.pass(DAY - ((w.w.clock.now + DAY / 2) % DAY)))

/** Of the 989 customers in the ERP, so many have a number there that the CRM does not know. */
const erpWith = (strange: number): string[] => NUMBERS.slice(11).map((n, at) => (at < strange ? `K${n}X` : inErp(n)))
const only = (list: CompanyMapSourceChanges | undefined) => { expect(list?.changes).toHaveLength(1); return list!.changes[0]! }

describe('the keys of a thing', () => {
  test('from 98.9 % to 61 %: the thing gives no answer the next morning, says why, and comes back with one press', async () => {
    // eleven more customers that only the ERP has
    const at = await w.customers({ erp: [...NUMBERS.slice(11).map(inErp), ...Array.from({ length: 11 }, (_, n) => `00000000${10 + n}`)] })
    expect(await at.minute()).toEqual({ [at.name]: 'counted' })
    expect((await at.row())!.pairs).toMatchObject([{ keys: 1_000, share: 0.989, source: at.key.erp, to: { source: at.key.crm } }])
    expect([await at.state(), (await at.changes())!.changes]).toEqual(['approved', []])
    expect(await at.night()).toEqual({ [at.name]: 'counted' })
    expect(await at.state()).toBe('approved')

    await at.fill('erp', [...erpWith(379), ...Array.from({ length: 11 }, (_, n) => `00000000${10 + n}`)])
    await at.night()
    expect(await at.state()).toBe(PARTNERS_GONE)
    const change = only(await at.changes())
    expect(change).toMatchObject({
      code: 'partners', table: { schema: 'sales', name: at.tables.erp }, column: 'no', was: null, is: null, fits: [], state: 'stopped', answers: ['right'],
      partners: { source: at.key.crm, name: `CRM ${at.n}`, is: 0.61, was: 0.989, keys: 1_000 }, hits: { total: 1, entries: [{ kind: 'thing', id: at.thing, title: 'Customer' }] },
    })
    // the next nights say nothing new, whatever a customer more or less does to the number
    await at.fill('erp', erpWith(370))
    await at.night()
    const later = only(await at.changes())
    expect([later.id, later.state, later.partners!.is]).toEqual([change.id, 'stopped', 0.6259])
    const news = (await w.sql`select count(*)::int as n from notifications where type = 'company_map.source_changed' and payload->>'source' = ${at.key.erp}`)[0] as { n: number }
    expect(news.n).toBe(1)

    // the ERP is exactly as it was. Nothing counts again by itself
    await at.fill('erp', [...erpWith(0), ...Array.from({ length: 11 }, (_, n) => `00000000${10 + n}`)])
    await at.night()
    const back = (await at.changes())!
    expect(only(back)).toMatchObject({ state: 'back', answers: ['again'] })
    expect(await at.state()).toBe(PARTNERS_GONE)
    await w.call(w.P.admin, 'POST', `/source-changes/${at.key.erp}`, { mark: back.mark, answers: [{ id: back.changes[0]!.id, is: 'again' }] })
    expect([await at.state(), (await at.changes())!.changes]).toEqual(['approved', []])
    await at.night()
    expect(await at.state()).toBe('approved')
  }, 120_000)

  test('a small fall is asked about, and "it is right as it is" counts from then on', async () => {
    const at = await w.customers()
    await at.minute()
    await at.fill('erp', erpWith(80))
    await at.night()
    const asked = (await at.changes())!
    expect(only(asked)).toMatchObject({ state: 'asked', until: new Date(w.w.clock.now + 7 * DAY).toISOString(), partners: { was: 1, is: 0.9191 } })
    expect(await at.state()).toBe('approved')
    // a list of another night: the number is another one now
    await at.fill('erp', erpWith(100))
    await at.night()
    await expect(w.call(w.P.admin, 'POST', `/source-changes/${at.key.erp}`, { mark: asked.mark, answers: [{ id: asked.changes[0]!.id, is: 'right' }] })).rejects.toThrow('409')
    const now = (await at.changes())!
    await w.call(w.P.admin, 'POST', `/source-changes/${at.key.erp}`, { mark: now.mark, answers: [{ id: now.changes[0]!.id, is: 'right' }] })
    expect((await at.changes())!.changes).toEqual([])
    await at.night()
    expect((await at.changes())!.changes).toEqual([])
    await at.fill('erp', erpWith(160))
    await at.night()
    expect(only(await at.changes()).partners).toMatchObject({ was: 0.8989, is: 0.8382 })
  }, 120_000)

  test('no key stands in a table of ours, in an answer or in the log, and each question is one of the person who is responsible', async () => {
    // the guard of the tests looks for it in every line of the log, every answer, every job and every line of the audit log when this file ends
    const planted = guardedValue()
    const at = await w.customers({ owner: w.P.owner, crm: [...NUMBERS.map(inCrm), `C-${planted}`], erp: [...NUMBERS.slice(11).map(inErp), planted] })
    await at.minute()
    await at.fill('erp', [...erpWith(379), planted])
    await at.night()
    expect(await at.state()).toBe(PARTNERS_GONE)
    await at.changes()
    const questions = (await w.sql`select title, user_id as "userId", state from data_questions where connection_id in (${at.made.crm.id}, ${at.made.erp.id})`) as Array<{ title: string; userId: string; state: string }>
    expect(questions.length).toBeGreaterThan(3)
    for (const one of questions) expect(one).toMatchObject({ title: COUNT_TITLE, userId: w.P.owner.userId, state: 'ok' })
    const tables = (await w.sql`select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1`) as Array<{ name: string }>
    expect(tables.length).toBeGreaterThan(20)
    const withThis = async (name: string, what: string) => ((await w.sql`select count(*)::int as n from ${w.sql(name)} t where t::text ~ ${what}`) as Array<{ n: number }>)[0]!.n
    expect(await withThis('company_map_key_counts', at.thing)).toBe(1)
    for (const { name } of tables) expect([name, await withThis(name, `${planted}|C-77[34]|00007731`)]).toEqual([name, 0])
  }, 60_000)
})

describe('a link to a thing, and a match', () => {
  test('a link: the keys of its own side in the thing. What falls there stops the link and not the thing', async () => {
    const at = await w.customers({ erp: NUMBERS.map(inErp) })
    await w.shops.erp.admin.query(`create table sales.invoices_${at.n} (id int primary key, customer text); insert into sales.invoices_${at.n} select row_number() over (), no from sales.${at.tables.erp}; grant select on sales.invoices_${at.n} to ${w.shops.erp.reader}`)
    await w.x.call(w.P.admin, 'POST', w.x.x.at(`${at.made.erp.id}/check`), {}, undefined)
    await w.work()
    const source = { kind: 'database', ref: at.key.erp, place: `sales.invoices_${at.n}` }
    await w.approved('object', {
      id: `invoice-${at.n}`, title: 'Invoice', table: `sales.invoices_${at.n}`, key: ['id'], source, questions: { connection: at.key.erp, rows: [{ who: 'role:sales', all: true }] },
      fields: { id: { type: 'integer', title: 'Id' }, customer: { type: 'string', title: 'Customer' } },
    })
    await w.approved('link', { id: `invoice-customer-${at.n}`, title: 'went to', from: { object: `invoice-${at.n}`, fields: ['customer'], key_rule: { zeros: 'none' } }, to: { thing: at.thing }, many: 'from', source })
    const link = `link/invoice-customer-${at.n}`
    await w.pass(6 * 60_000)
    expect(await at.minute()).toMatchObject({ [link]: 'counted' })
    expect((await at.row('link', `invoice-customer-${at.n}`))!.pairs).toMatchObject([{ share: 1, source: at.key.erp, table: { name: `invoices_${at.n}` }, column: 'customer', to: { source: at.key.crm } }])
    await w.shops.erp.admin.query(`update sales.invoices_${at.n} set customer = 'X' || id where id % 2 = 0`)
    await at.night()
    expect([await at.state(link), await at.state()]).toEqual([PARTNERS_GONE, 'approved'])
    expect(only(await at.changes())).toMatchObject({ table: { name: `invoices_${at.n}` }, column: 'customer', hits: { entries: [{ kind: 'link' }] }, partners: { is: 0.5, was: 1 } })
  }, 120_000)

  test('a match: the numbers of its night, and no source is asked for them', async () => {
    const at = await w.customers()
    await at.minute()
    const match = { id: `both-${at.n}`, title: 'The same customers', from: { object: `erp-customer-${at.n}` }, to: { object: `crm-customer-${at.n}` }, compare: [{ as: 'name', from: ['name'], to: ['name'] }], source: { kind: 'person', ref: 'The head of sales' } }
    await w.approved('match', match)
    await w.pass(6 * 60_000)
    // nobody has the pairs kept, so there is nothing to count
    expect(await at.minute()).toEqual({ [`match/${match.id}`]: 'nothing' })
    const numbers = (lefts: number, same: number) => ({ lefts, rights: 1_000, without: { lefts: 0, rights: 0 }, same, look: 0, none: lefts - same, ms: 5 })
    const nightly = async (lefts: number, same: number) => {
      await w.pass(1_000)
      await w.sql`update company_match_keeps set numbers = ${numbers(lefts, same)}, matched_at = ${new Date(w.w.clock.now)} where org_id = ${w.A} and entry_id = ${match.id}`
      await w.sql`update company_map_key_counts set next_at = ${new Date(w.w.clock.now)} where org_id = ${w.A} and entry_id = ${match.id}`
      const asked = await w.asked()
      const said = await at.minute()
      expect(await w.asked()).toBe(asked)
      return said
    }
    await w.sql`
      insert into company_match_keeps (org_id, entry_id, gist, from_connection_id, to_connection_id, person_id, since, next_at)
      values (${w.A}, ${match.id}, ${'0'.repeat(64)}, ${at.made.erp.id}, ${at.made.crm.id}, ${w.P.admin.userId}, ${new Date(w.w.clock.now)}, ${new Date(w.w.clock.now + 3_600_000)})`
    expect(await nightly(900, 810)).toEqual({ [`match/${match.id}`]: 'counted' })
    // an hour after its next night
    expect((await at.row('match', match.id))!.next_at.getTime()).toBe(w.w.clock.now - 1_000 + 2 * 3_600_000)
    await nightly(900, 405)
    expect(await at.state(`match/${match.id}`)).toBe(PARTNERS_GONE)
    expect(only(await at.changes())).toMatchObject({ table: { schema: 'sales', name: at.tables.erp }, column: null, partners: { was: 0.9, is: 0.45, keys: 900, source: at.key.crm }, hits: { entries: [{ kind: 'match' }] } })
  }, 60_000)
})

describe('in whose name, and who sees it', () => {
  test('who may not ask both sources counts nothing, and the next one who is responsible does', async () => {
    const at = await w.customers({ owner: w.P.owner })
    const whoAsked = async () => ((await w.sql`select distinct user_id as id from data_questions where connection_id in (${at.made.crm.id}, ${at.made.erp.id}) and asked_at >= ${new Date(w.w.clock.now)}`) as Array<{ id: string }>).map(({ id }) => id)
    // the owner and the admin look after the databases, so they may always. An editor is responsible now, for whom the CRM is closed
    await w.sql`update company_map_texts set owner = ${`person:${w.P.editor.userId}`}, content = jsonb_set(content::jsonb, '{owner}', to_jsonb(${`person:${w.P.editor.userId}`}::text))::json where org_id = ${w.A} and entry_id = ${at.thing}`
    await w.pass(1_000)
    expect(await at.minute()).toEqual({ [at.name]: 'counted' })
    expect(await whoAsked()).toEqual([w.P.editor.userId])
    await w.grantsOf(at.made.crm, [w.P.owner])
    await at.night()
    expect(await whoAsked()).toEqual([w.P.admin.userId])
    // and with nobody left who may, nothing is counted, and it is no change
    await w.sql`update company_map_texts set about = jsonb_set(about::jsonb, '{approvers}', '[]')::json where org_id = ${w.A} and entry_id = ${at.thing}`
    expect(await at.night()).toEqual({ [at.name]: 'nobody' })
    expect(await at.row()).toMatchObject({ why: 'nobody', tries: 0, pairs: [{ share: 1 }] })
    expect(await at.state()).toBe('approved')
  }, 60_000)

  test('whoever gets only some rows of a table counts for nobody, and sees no share', async () => {
    const at = await w.customers({ owner: w.P.owner })
    await at.minute()
    await at.fill('erp', erpWith(400))
    await at.night()
    expect(only(await at.changes(w.P.editor)).partners).toMatchObject({ is: 0.5956 })
    await w.change(at.made.crm.id, { rows: { by: 'column', tables: [{ schema: 'sales', name: at.tables.crm, sees: 'own', column: 'name', is: 'address', field: null }] } } as never)
    expect(only(await at.changes(w.P.editor)).partners).toBeNull()
    expect(await at.night()).toEqual({ [at.name]: 'nobody' })
  }, 60_000)

  test('who may ask the ERP alone hears that keys find no partner any more, and not where, how many, or that there is a CRM', async () => {
    const at = await w.customers()
    await at.minute()
    await at.fill('erp', erpWith(400))
    await w.grantsOf(at.made.crm, [w.P.owner])
    await at.night()
    const seen = (await at.changes(w.P.editor))!
    expect(only(seen)).toMatchObject({ code: 'partners', partners: null, table: { name: at.tables.erp } })
    expect(JSON.stringify(seen)).not.toMatch(new RegExp(`CRM|crm|${at.tables.crm}|0\\.59`))
    expect(await at.changes(w.P.editor, at.key.crm)).toBeUndefined()
    const entry = await at.entry(at.name, w.P.editor)
    // they see a part of the thing, and why it gives no answer is about all of it
    expect([entry.state, entry.outdated!.reason]).toEqual(['outdated', ''])
    const shown = JSON.stringify(entry)
    expect(shown).not.toMatch(new RegExp(`${at.key.crm}|${at.tables.crm}`))
  }, 60_000)

  test('a source that gives few rows in one answer is counted with fewer keys', async () => {
    const at = await w.customers()
    for (const { id } of Object.values(at.made)) await w.change(id, { limits: { ...at.made.crm.limits, rows: 100 } })
    expect(await at.minute()).toEqual({ [at.name]: 'counted' })
    expect((await at.row())!.pairs).toMatchObject([{ share: 1 }])
    await at.fill('erp', erpWith(500))
    await at.night()
    expect(only(await at.changes()).partners!.is).toBeLessThan(0.7)
  }, 60_000)
})

describe('what is no change', () => {
  test('a source that is away is asked again three times, and then in the next night', async () => {
    const at = await w.customers()
    await at.minute()
    await w.change(at.made.crm.id, { isPaused: true })
    expect(await at.night()).toEqual({ [at.name]: 'away' })
    for (const tries of [2, 3]) {
      await w.pass(3_600_000)
      expect(await at.minute()).toEqual({ [at.name]: 'away' })
      expect(await at.row()).toMatchObject({ why: 'away', tries, pairs: [{ share: 1 }] })
    }
    await w.pass(3_600_000)
    expect(await at.minute()).toEqual({ [at.name]: 'away' })
    await w.pass(3_600_000)
    expect([await at.minute(), await at.row(), await at.state()]).toMatchObject([{}, { tries: 0 }, 'approved'])
    await w.change(at.made.crm.id, { isPaused: false })
    await at.night()
    expect(await at.row()).toMatchObject({ why: null, pairs: [{ share: 1 }] })
  }, 60_000)

  test('an empty table, and a table that is gone: nobody could count, and the map says the other thing', async () => {
    const at = await w.customers()
    await at.minute()
    await at.fill('crm', [])
    expect(await at.night()).toEqual({ [at.name]: 'away' })
    expect(await at.state()).toBe('approved')
  }, 60_000)

  test('"Look again": the keys are counted when the tables were read, and a wish that comes in the middle of a count is not lost', async () => {
    const at = await w.customers()
    await at.minute()
    await at.fill('erp', erpWith(379))
    const press = async () => { await w.pass(1_000); await w.call(w.P.admin, 'POST', `/source-changes/${at.key.erp}/look`, {}) }
    const asked = async () => ((await w.sql`select count(*)::int as n from data_questions where title = ${COUNT_TITLE}`)[0] as { n: number }).n
    const before = await asked()
    await press()
    // the check is still at it, and the list of the tables can be an old one
    expect(await at.minute()).toEqual({ [at.name]: 'too_early' })
    expect([await asked(), (await at.row())!.tries]).toEqual([before, 0])
    await w.work()
    await w.pass(30_000)
    expect(await at.minute()).toEqual({ [at.name]: 'counted' })
    expect(await at.state()).toBe(PARTNERS_GONE)

    // somebody puts the ERP right and presses, while a count goes on that began before
    await w.pass(60_000)
    await press()
    await w.work()
    await lookAtWhatIsDue(w.env)
    await whileShut(w.w.t.admin, w.A, async () => expect(await orderCounts(w.env)).toBe(0))
    await orderCounts(w.env)
    const key = (await w.ordered()).find(({ id }) => id === at.thing)!
    await at.fill('erp', erpWith(0))
    await w.pass(60_000)
    await press()
    await w.work()
    await countEntry(w.env, w.A, key, AbortSignal.timeout(30_000))
    expect(await at.minute()).toEqual({ [at.name]: 'counted' })
    expect(only(await at.changes())).toMatchObject({ state: 'back' })
  }, 120_000)

  test('an object that gives answers again: the keys are counted over it at once, and not in the night', async () => {
    const at = await w.customers()
    await at.minute()
    const { admin } = w.shops.erp
    const check = async () => { await w.call(w.P.admin, 'POST', `/source-changes/${at.key.erp}/look`, {}); await w.work(); await lookAfterRead(w.env, w.A, at.made.erp.id); await w.pass(30_000) }
    await admin.query(`alter table sales.${at.tables.erp} rename column name to title`)
    await admin.query(`update sales.${at.tables.erp} set no = 'K-' || no where no like '%1' or no like '%3' or no like '%5' or no like '%7'`)
    await check()
    // over an object that gives no answer nobody can count
    expect(await at.minute()).toEqual({ [at.name]: 'away' })
    expect([await at.state(`object/erp-customer-${at.n}`), await at.state()]).toEqual(['The column "name" of the table "sales.' + at.tables.erp + '" is gone.', 'approved'])
    await w.pass(1_000)
    const now = (await at.changes())!
    await w.call(w.P.admin, 'POST', `/source-changes/${at.key.erp}`, { mark: now.mark, answers: [{ id: now.changes[0]!.id, is: 'same', fit: 0 }] })
    expect(await at.minute()).toEqual({ [at.name]: 'counted' })
    expect([await at.state(`object/erp-customer-${at.n}`), await at.state()]).toEqual(['approved', PARTNERS_GONE])
  }, 120_000)

  test('a key whose column gets a name that is SQL, and then a word of SQL: it is counted under that name or not asked at all, and nothing of it runs', async () => {
    const at = await w.customers()
    expect(await at.minute()).toEqual({ [at.name]: 'counted' })
    const { admin } = w.shops.erp
    await admin.query('create table if not exists sales.victim (n int)')
    const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`
    const object = `object/erp-customer-${at.n}`
    let before = 'no'
    for (const name of ['no"; drop table sales.victim; --', "/* ' */ or 1=1", 'Select', 'Customer No']) {
      await admin.query(`alter table sales.${at.tables.erp} rename column ${quoted(before)} to ${quoted(name)}`)
      before = name
      await w.pass(DAY)
      await w.call(w.P.admin, 'POST', `/source-changes/${at.key.erp}/look`, {})
      await w.work()
      for (const { id } of [at.made.crm, at.made.erp]) await lookAfterRead(w.env, w.A, id)
      const seen = (await at.changes())!
      expect([name, seen.changes.length, seen.changes[0]?.fits[0]?.column, await at.state(object)]).toEqual([name, 1, name, expect.stringContaining('is gone.')])
      await w.call(w.P.admin, 'POST', `/source-changes/${at.key.erp}`, { mark: seen.mark, answers: [{ id: seen.changes[0]!.id, is: 'same', fit: 0 }] })
      // no source is ever asked with a name that has a quote in it
      const isAsked = !name.includes('"')
      expect([name, await at.minute(), await at.state(), await at.state(object)]).toEqual([name, { [at.name]: isAsked ? 'counted' : 'away' }, 'approved', 'approved'])
      if (isAsked) expect((await at.row())!.pairs).toMatchObject([{ column: name, keys: 989, share: 1 }])
      else expect((await w.sql`select state from data_questions where connection_id = ${at.made.erp.id} order by id desc limit 1`)[0]!.state).toBe('refused')
      expect((await admin.query("select to_regclass('sales.victim') is not null as there")).rows).toEqual([{ there: true }])
    }
  }, 120_000)

  test('a number over the thing stops with the column that it adds up, and no number over several sources keeps anybody from looking', async () => {
    const at = await w.customers()
    const number = (id: string, formula: string) => w.approved('number', { id: `${id}-${at.n}`, title: id, thing: at.thing, formula, unit: 'customers', source: { kind: 'person', ref: 'The head of sales' } })
    await number('customers', 'count()')
    await number('names', `count_different(erp_customer_${at.n}.name)`)
    // the clock stands still here, and the source is read after they were approved
    await w.pass(1_000)
    const { admin } = w.shops.erp
    await admin.query(`alter table sales.${at.tables.erp} rename column name to title`)
    await w.call(w.P.admin, 'POST', `/source-changes/${at.key.erp}/look`, {})
    await w.work()
    for (const { id } of [at.made.crm, at.made.erp]) expect(await lookAfterRead(w.env, w.A, id)).not.toBeNull()
    const gone = `The column "name" of the table "sales.${at.tables.erp}" is gone.`
    expect([await at.state(`number/customers-${at.n}`), await at.state(`number/names-${at.n}`), await at.state(`object/erp-customer-${at.n}`)]).toEqual(['approved', gone, gone])
  }, 60_000)

  test('another text is counted anew, and what was counted before says nothing about it', async () => {
    const at = await w.customers()
    await at.minute()
    const one = await at.entry()
    const { entry: made } = await w.call<{ entry: { digest: string; revision: number } }>(w.P.editor, 'PUT', `/entries/${at.name}`, { content: { ...one.content, in: { ...(one.content.in as object), erp: { ...((one.content.in as Record<string, object>).erp), strip: 'K' } } }, revision: one.revision })
    await w.call(w.P.admin, 'POST', `/entries/${at.name}`, { decision: 'approve', seen: made.digest, revision: made.revision })
    await at.fill('erp', erpWith(500))
    await w.pass(6 * 60_000)
    expect(await at.minute()).toEqual({ [at.name]: 'counted' })
    expect([await at.state(), (await at.changes())!.changes, (await at.row())!.pairs]).toMatchObject(['approved', [], [{ share: 0.4944 }]])
  }, 60_000)

  test('with the switch off nothing is counted, and an entry that is taken out is forgotten', async () => {
    const at = await w.customers()
    await w.flag('cloud.company_map', false)
    try { expect(await at.night()).toEqual({}) } finally { await w.flag('cloud.company_map', true) }
    const one = await at.entry()
    await at.minute()
    await w.call(w.P.admin, 'POST', `/entries/${at.name}`, { decision: 'take_out', revision: one.revision })
    expect(await at.night()).toEqual({ [at.name]: 'gone' })
    expect(await at.row()).toBeUndefined()
  }, 60_000)
})

describe('programs that stop, and two of them', () => {
  test('one that is stopped while it counts has counted nothing, and the order is given again after an hour', async () => {
    const at = await w.customers()
    await w.pass(1_000)
    await lookAtWhatIsDue(w.env)
    await orderCounts(w.env)
    const key = (await w.ordered()).find(({ id }) => id === at.thing)
    const stop = new AbortController()
    const counting = countEntry({ ...w.env, data: { ...w.env.data, db: new Proxy(w.env.data.db, { get: (db, name) => { stop.abort(new Error('stopped')); return Reflect.get(db, name) } }) } }, w.A, key!, stop.signal)
    await expect(counting).rejects.toThrow()
    expect(await at.row()).toMatchObject({ pairs: null, counted_at: null })
    expect(await at.minute()).toEqual({})
    await w.pass(3_600_000)
    expect(await at.minute()).toEqual({ [at.name]: 'counted' })
  }, 60_000)

  test('two copies of the service give one order, and two that count the same entry say it once', async () => {
    const at = await w.customers()
    await at.minute()
    await at.fill('erp', erpWith(400))
    await w.pass(DAY)
    await Promise.all([orderCounts(w.env), orderCounts(w.env), orderCounts(w.env)])
    const own = (await w.ordered()).filter(({ id }) => id === at.thing)
    expect(own).toHaveLength(1)
    expect(await Promise.all([1, 2, 3].map(() => countEntry(w.env, w.A, own[0]!, AbortSignal.timeout(30_000))))).toEqual(['counted', 'counted', 'counted'])
    const news = (await w.sql`select count(*)::int as n from notifications where type = 'company_map.source_changed' and payload->>'source' = ${at.key.erp}`)[0] as { n: number }
    expect([news.n, await at.state()]).toEqual([1, PARTNERS_GONE])
  }, 60_000)
})
