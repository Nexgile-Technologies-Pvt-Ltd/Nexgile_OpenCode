/**
 * Who uses an entry of the company map (CMP-7, docs/cloud/company-map-versions.md): every place that reported it is in the list with its name of today, and one that somebody may not see is "others",
 * with a number only for whoever may write in the map (docs/security/company-map.md: S1, S6).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { COMPANY_MAP_USE_PARTS, type CompanyMapKey, type CompanyMapUses } from '@nexgile/platform-client'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { privateAreaKey } from '../../../specs/private-areas/keys.ts'
import { from } from '../../__tests__/company-world.ts'
import { PLACES } from '../places.ts'
import { endUse, reportUse, type UsingPart } from '../uses.ts'
import { usedVersions } from '../store.ts'
import { versionsWorld, type VersionsWorld } from './versions-world.ts'

let m: VersionsWorld
const key = (name: string): CompanyMapKey => ({ kind: name.split('/')[0] as CompanyMapKey['kind'], id: name.split('/')[1]! })
const report = (part: UsingPart, id: string, entries: string[], more: { version?: string; adds?: boolean } = {}) =>
  m.inA((tx) => reportUse(tx, { part, id, entries: entries.map(key), version: more.version ? { at: more.version, number: null } : null, at: m.w.clock.now, ...(more.adds && { adds: true }) }))
/** Of an answer only what a failure needs to say. */
const ofUses = ({ uses, ...rest }: CompanyMapUses) => ({ uses: uses.map(({ part, title }) => `${part} ${title}`), ...rest })
const named = ({ uses }: CompanyMapUses) => uses.map(({ part, title, about, path, entries, isBehind }) => ({ part, title, about, path, entries: entries.map(({ kind, id }) => `${kind}/${id}`), isBehind }))

beforeAll(async () => {
  m = await versionsWorld('uses')
  await m.source('CRM')
  await m.source('ERP', [])
  await m.addApproved('object/invoice', { source: from('crm', 'crm.invoices') })
  await m.addApproved('number/turnover', { title: 'Turnover', source: from('crm') })
  await m.addApproved('number/orders', { title: 'Orders', formula: 'count()', unit: undefined, source: from('crm') })
}, 60_000)
afterAll(async () => { await m?.w.close() }, 60_000)

describe('the places that use an entry', () => {
  test('thirty of them, in every part of the product, and none is missing', async () => {
    const parts: UsingPart[] = ['studio', 'answer', 'schedule', 'automation', 'term', 'document', 'program']
    const made: Array<{ part: UsingPart; id: string; title: string }> = []
    for (let n = 0; n < 30; n++) {
      const part = parts[n % parts.length]!
      const title = `${part} ${n} <b>Ä</b> 🧾`
      made.push({ part, title, id: await m.place(part, title) })
      await report(part, made.at(-1)!.id, n % 2 === 0 ? ['number/turnover'] : ['number/turnover', 'number/orders'])
    }
    const uses = await m.uses('number/turnover')
    expect(uses.uses.map(({ part, id, title }) => `${part} ${id} ${title}`).sort()).toEqual(made.map(({ part, id, title }) => `${part} ${id} ${title}`).sort())
    expect([uses.more, uses.hasOthers, uses.others, uses.uses.every(({ part, path }) => (part === 'term' ? path === null : path?.startsWith('/'))), uses.uses.every(({ lastUsedAt, version, isBehind }) => lastUsedAt !== null && version === null && !isBehind)]).toEqual([0, false, 0, true, true])
    expect((await m.uses('number/orders')).uses.length).toBe(15)
    // of two entries together each place is there once, with both
    const both = await m.uses('number/orders,number/turnover')
    expect([both.uses.length, both.uses.filter(({ entries }) => entries.length === 2).length]).toEqual([30, 15])
    await m.inA(async (tx) => { for (const { part, id } of made) await endUse(tx, part, id) })
    expect((await m.uses('number/turnover')).uses).toEqual([])
  }, 30_000)

  test('another entry that names it is one of them, and an entry that nobody uses has none', async () => {
    expect(named(await m.uses('object/invoice'))).toEqual([
      { part: 'map', title: 'Orders', about: null, path: '/map/entries?entry=number%2Forders', entries: ['object/invoice'], isBehind: false }, { part: 'map', title: 'Turnover', about: null, path: '/map/entries?entry=number%2Fturnover', entries: ['object/invoice'], isBehind: false },
    ])
    expect(ofUses(await m.uses('number/turnover'))).toEqual({ uses: [], more: 0, hasOthers: false, others: 0 })
  })

  test('a table whose amount gets its currency from another one is one of them, for a thing of that name as for the table, and nobody has to write that one first', async () => {
    const fields = { line_no: { type: 'integer', agents_may: ['show'] }, net: { type: 'string', format: 'decimal', currency_field: 'sale.currency', agents_may: ['show', 'add_up'] } }
    await m.add('object/sale-line', { title: 'Lines of a sale', key: ['line_no'], fields, source: from('crm', 'crm.sale_lines') })
    await m.addApproved('object/sale', { title: 'Sale', source: from('crm', 'crm.sales') })
    await m.addApproved('thing/sale', { title: 'Sale', in: { crm: { object: 'sale', key: 'number' } }, source: undefined })
    const ofLines = { part: 'map' as const, title: 'Lines of a sale', about: null, path: '/map/entries?entry=object%2Fsale-line', isBehind: false }
    for (const key of ['object/sale', 'thing/sale']) expect(named(await m.uses(key)).filter(({ path }) => path === ofLines.path)).toEqual([{ ...ofLines, entries: [key] }])
    // of a table that has no currency of it, nobody hears
    expect((await m.uses('object/invoice')).uses.map(({ title }) => title)).not.toContain('Lines of a sale')
  })

  test('with the version of then it is behind as soon as the entry, or what it rests on, says something else', async () => {
    const then = await m.now()
    const [page, always] = [await m.place('answer', 'Turnover of October'), await m.place('answer', 'Turnover today')]
    await report('answer', page, ['number/turnover'], { version: then })
    await report('answer', always, ['number/turnover'])
    const state = async () => Object.fromEntries((await m.uses('number/turnover')).uses.map(({ title, version, isBehind }) => [title, [version?.at ?? null, isBehind]]))
    expect(await state()).toEqual({ 'Turnover of October': [then, false], 'Turnover today': [null, false] })
    await m.alter('number/orders', { description: 'Another sentence.' })
    expect((await state())['Turnover of October']).toEqual([then, false])
    const table = await m.alter('object/invoice', { description: 'All invoices, also those that were cancelled.' })
    expect(await state()).toEqual({ 'Turnover of October': [then, true], 'Turnover today': [null, false] })
    await report('answer', page, ['number/turnover'], { version: table })
    expect((await state())['Turnover of October']).toEqual([table, false])
    expect(await m.inA((tx) => usedVersions(tx, 'answer', [page, always]))).toEqual(new Map([[page, table]]))
    await m.inA((tx) => endUse(tx, 'answer', page, always))
  })

  test('the page of a kept answer says its version, and nothing of it while the map is switched off', async () => {
    const page = await m.place('answer', 'Kept')
    await report('answer', page, ['number/turnover'], { version: await m.now() })
    await m.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.data_agent', ${{ enabled: true, percent: 100 }}, now(), 'test') on conflict (key) do update set rules = excluded.rules`
    await m.w.deps.flags.refresh()
    const open = async () => { const answer = await m.w.call(m.owner, 'GET', `/api/v1/orgs/${m.c.orgA.id}/data-pages/${page}`); expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)]); return (answer.body as { page: { mapVersion?: { at: string; number: number } } }).page }
    expect((await open()).mapVersion).toEqual((await m.versions('?limit=1')).versions[0]!.version as { at: string; number: number })
    const set = async (isOn: boolean) => { await m.w.t.admin`update feature_flags set rules = ${{ enabled: isOn, percent: 100 }} where key = 'cloud.company_map'`; await m.w.deps.flags.refresh() }
    await set(false)
    try { expect('mapVersion' in (await open())).toBe(false) } finally { await set(true) }
    await m.inA((tx) => endUse(tx, 'answer', page))
  })

  test('what it reported before and does not use any more is over, unless it adds', async () => {
    const [project, program] = [await m.place('studio', 'Invoices at work'), await m.place('program', 'A till')]
    await report('studio', project, ['number/turnover', 'number/orders'])
    await report('studio', project, ['number/orders'])
    await report('program', program, ['number/turnover'], { adds: true })
    await report('program', program, ['number/orders'], { adds: true })
    expect(named(await m.uses('number/turnover')).map(({ title }) => title)).toEqual(['A till'])
    expect(named(await m.uses('number/orders')).map(({ title }) => title).sort()).toEqual(['A till', 'Invoices at work'])
    await report('studio', project, [])
    expect(named(await m.uses('number/orders')).map(({ title }) => title)).toEqual(['A till'])
    // the same one twice at the same moment is one
    await Promise.all([1, 2, 3].map(() => report('studio', project, ['number/turnover', 'number/orders'])))
    expect(named(await m.uses('number/turnover')).map(({ title }) => title).sort()).toEqual(['A till', 'Invoices at work'])
    await m.inA(async (tx) => { await endUse(tx, 'studio', project); await endUse(tx, 'program', program) })
  })

  test('a place that was renamed has its new name, and one that is gone is in no list and no count', async () => {
    const [term, page] = [await m.place('term', 'Turnover'), await m.place('answer', 'Old')]
    for (const [part, id] of [['term', term], ['answer', page]] as const) await report(part, id, ['number/turnover'])
    await m.w.t.admin`update data_pages set title = 'New' where id = ${page}`
    expect(named(await m.uses('number/turnover')).map(({ title }) => title).sort()).toEqual(['New', 'Turnover'])
    await m.w.t.admin`delete from data_pages where id = ${page}`
    await m.w.t.admin`delete from spec_terms where id = ${term}`
    expect(ofUses(await m.uses('number/turnover'))).toEqual({ uses: [], more: 0, hasOthers: false, others: 0 })
    const program = await m.place('program', 'A till')
    await report('program', program, ['number/turnover'])
    expect(named(await m.uses('number/turnover')).map(({ title }) => title)).toEqual(['A till'])
    await m.w.t.admin`update api_tokens set revoked_at = now(), revoked_reason = 'revoked' where id = ${program}`
    expect(ofUses(await m.uses('number/turnover'))).toEqual({ uses: [], more: 0, hasOthers: false, others: 0 })
  })

  test('a part whose places nobody can name yet cannot report one', async () => {
    // a new one, before somebody wrote its row. Every part that the product has today has one
    await expect(report('something_new' as never, 'x', ['number/turnover'])).rejects.toThrow('company-map/versions/places.ts')
    expect(COMPANY_MAP_USE_PARTS.filter((part) => part !== 'map' && !PLACES[part as UsingPart])).toEqual([])
  })

  test('two hundred places at once: all of them are there, and it is fast', async () => {
    const ids: string[] = []
    for (let n = 0; n < 200; n++) ids.push(await m.place('answer', `Answer ${n}`))
    for (const id of ids) await report('answer', id, ['number/turnover'])
    const from = performance.now()
    const { uses } = await m.uses('number/turnover')
    expect([uses.length, performance.now() - from < 1_000]).toEqual([200, true])
    await m.inA((tx) => endUse(tx, 'answer', ...ids))
  }, 30_000)
})

describe('places that somebody may not see', () => {
  test('are "others": a number for whoever may write, and only that there are some for everybody else', async () => {
    const mine = { studio: await m.place('studio', 'Secret project', { private: true }), automation: await m.place('automation', 'Secret automation', { private: true }), term: await m.place('term', 'secret term', { private: true }), document: await m.place('document', 'Secret document', { private: true }), schedule: await m.place('schedule', 'Secret schedule'), program: await m.place('program', 'Secret token'), answer: await m.place('answer', 'Secret answer', { connection: 'erp' }) }
    const open = await m.place('answer', 'For everybody')
    for (const [part, id] of Object.entries(mine)) await report(part as UsingPart, id, ['number/turnover'])
    await report('answer', open, ['number/turnover'])
    expect((await m.uses('number/turnover')).uses.length).toBe(8)
    const [editor, viewer] = [await m.uses('number/turnover', m.editor), await m.uses('number/turnover', m.viewer)]
    expect([named(editor).map(({ title }) => title), editor.hasOthers, editor.others]).toEqual([['For everybody'], true, 7])
    expect([named(viewer).map(({ title }) => title), viewer.hasOthers, viewer.others]).toEqual([['For everybody'], true, null])
    expect(JSON.stringify([editor, viewer])).not.toMatch(/secret/i)
    for (const id of Object.values(mine)) expect(JSON.stringify([editor, viewer])).not.toContain(id)
    await m.inA(async (tx) => { for (const [part, id] of Object.entries(mine)) await endUse(tx, part as UsingPart, id) })
    expect(await m.uses('number/turnover', m.viewer)).toMatchObject({ hasOthers: false, others: null })
    await m.inA((tx) => endUse(tx, 'answer', open))
  })

  test("a file of somebody's private area is for them alone: for everybody else there is no other place, also not as a number", async () => {
    const beside = await m.place('document', 'Handbook')
    const [id, area] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const sql = m.w.t.admin
    const [file] = await sql`select org_id, project_id from knowledge_files where id = ${beside}`
    await sql`
      insert into spec_projects (id, org_id, key, name, visibility, created_by, created_at, updated_at, kind, private_of, private_to)
      values (${area}, ${file!.org_id as string}, ${privateAreaKey()}, 'Mine', 'private', ${m.owner.userId}, now(), now(), 'private', ${file!.project_id as string}, ${m.owner.userId})`
    await sql`insert into knowledge_files (id, org_id, project_id, name, kind, status, created_by) values (${id}, ${file!.org_id as string}, ${area}, 'My notes', 'note', 'ready', ${m.owner.userId})`
    await report('document', id, ['number/turnover'])
    for (const who of [m.editor, m.viewer]) expect(await m.uses('number/turnover', who)).toMatchObject({ uses: [], hasOthers: false })
    expect(named(await m.uses('number/turnover')).map(({ title }) => title)).toEqual(['My notes'])
    await m.inA((tx) => endUse(tx, 'document', id))
  })

  test('an answer is not named for somebody who may not ask databases, also where the word that it uses is for everybody', async () => {
    await m.addApproved('word/customer', { title: 'Customer', stands_for: undefined, source: { kind: 'person', ref: 'Adam' } })
    const page = await m.place('answer', 'Who buys most')
    await report('answer', page, ['word/customer'])
    expect(named(await m.uses('word/customer', m.viewer)).map(({ title }) => title)).toEqual(['Who buys most'])
    await m.takeRights(m.viewer)
    try {
      expect(ofUses(await m.uses('word/customer', m.viewer))).toEqual({ uses: [], more: 0, hasOthers: true, others: null })
    } finally {
      await m.give(m.viewer, ['data.ask'])
      await m.inA((tx) => endUse(tx, 'answer', page))
    }
  })

  test('a token that may read the map reads no name of a place outside of it, whoever it works for', async () => {
    const places = await Promise.all((['studio', 'answer', 'schedule', 'automation', 'term', 'document', 'program'] as const).map(async (part) => ({ part, id: await m.place(part, `Secret ${part}`) })))
    for (const { part, id } of places) await report(part, id, ['object/invoice'])
    expect((await m.uses('object/invoice')).uses.filter(({ part }) => part !== 'map').length).toBe(7)
    const at = new Date(m.w.clock.now)
    const { token } = await m.inA((tx) => insertToken(tx, { kind: 'personal', userId: m.owner.userId, name: 'reads', scopes: ['company_map:read'], serviceRole: null, createdBy: m.owner.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }))
    const answer = await m.w.call(null, 'GET', m.url('/uses?entries=object/invoice'), undefined, { authorization: `Bearer ${token}` })
    expect([answer.status, ofUses(answer.body), answer.text.match(/secret/i)]).toEqual([200, { uses: ['map Orders', 'map Turnover'], more: 0, hasOthers: true, others: null }, null])
    await m.inA(async (tx) => { for (const { part, id } of places) await endUse(tx, part, id) })
  })

  test('an entry of the map that is not for them is one of the others', async () => {
    await m.addApproved('object/wages', { title: 'Wages', source: from('erp', 'erp.wages') }, m.owner)
    await m.addApproved('link/pay', { from: { object: 'invoice', fields: ['customer'] }, to: { object: 'wages', fields: ['number'] }, source: from('erp') }, m.owner)
    expect(named(await m.uses('object/invoice')).map(({ title }) => title)).toContain('Object invoice belongs to pay Wages')
    const uses = await m.uses('object/invoice', m.editor)
    expect([named(uses).map(({ title }) => title).sort(), uses.hasOthers, uses.others]).toEqual([['Orders', 'Turnover'], true, 1])
    expect(await m.uses('object/invoice', m.viewer)).toMatchObject({ hasOthers: true, others: null })
  })

  test('another organisation has places of its own', async () => {
    const id = await m.place('answer', 'Of A')
    await report('answer', id, ['number/turnover'])
    expect((await m.w.call(m.c.members.B.owner, 'GET', m.url('/uses?entries=number/turnover', m.c.orgB.id))).body).toEqual({ uses: [], more: 0, hasOthers: false, others: 0 })
  })
})
