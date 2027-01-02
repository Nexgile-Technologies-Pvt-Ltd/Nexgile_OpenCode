/** Taking entries of the company map into a project of Studio, and their newer texts (CMP-5). Run by `bun run test:platform studio/company-map/__tests__/take`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { EVERYTHING } from '../../../company-map/access.ts'
import { textsFrom } from '../../../company-map/store.ts'
import type { StudioTakeEffect } from '@nexgile/platform-client'
import { from, WORDS } from '../../../company-map/__tests__/company-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { copiesWorld, fill, key, SMALL, type CopiesWorld } from './copies-world.ts'

setDefaultTimeout(60_000)

let t: CopiesWorld
let m: CopiesWorld['m']
beforeAll(async () => {
  t = await copiesWorld('map-take')
  ;({ m } = t)
}, 120_000)
beforeEach(async () => {
  await t.empty()
  await fill(t)
})
afterAll(async () => {
  closePackageReading()
  await t?.m.w.close()
})
const becomes = (entries: ReadonlyArray<{ kind: string; id: string; becomes: string }>) => entries.map((one) => `${one.kind}/${one.id} ${one.becomes}`).sort()

describe('taking from the company map', () => {
  test('a number brings its table along, each file says since when its text counted, and the connection to the source is there', async () => {
    const id = await t.project()
    expect(await t.ofProject(id)).toMatchObject({ version: 1, map: { number: null }, copyOf: null, copies: [], own: [], offers: [], may: { take: true, give: true } })
    const effect = await t.effect(id, ['number/turnover'], { rowsFor: 'role:sales' })
    expect(effect).toMatchObject({
      projectVersion: 1, conflicts: [], refused: [], sources: [{ key: 'erp', name: 'ERP', connection: 'erp', is: 'new' }], tests: { count: 0, otherCount: 0, unsureCount: 0 },
      entries: [{ kind: 'number', id: 'turnover', title: 'Turnover', becomes: 'new', chosen: true }, { kind: 'object', id: 'invoice', becomes: 'new', chosen: false }],
      // the map says for this table who sees which rows
      rows: { tables: 0 },
    })
    // looking has written nothing
    expect(await t.version(id)).toBe(1)

    const saved = await t.take(id, ['number/turnover'], { rowsFor: 'role:sales' })
    expect(saved).toMatchObject({ saved: true, version: { version: 2, message: 'From the company map: Turnover' } })
    const [number, object] = [await t.file(id, 'number/turnover'), await t.file(id, 'object/invoice')]
    const counts = new Map(effect.entries.map((one) => [one.id, one.at]))
    expect(number).toMatchObject({ id: 'turnover', title: 'Turnover', object: 'invoice', formula: 'sum(amount)', state: 'draft', company_map: counts.get('turnover') })
    expect(object).toMatchObject({ state: 'draft', company_map: counts.get('invoice'), questions: { connection: 'erp', rows: [{ who: 'role:sales', all: true }] } })
    // who approved it in the map is no approval here, and the owner is a person whom a package can name
    for (const file of [number, object]) { expect(file).not.toHaveProperty('approved'); expect(file.owner).toBe(`person:${m.editor.email.toLowerCase()}`) }
    expect(await t.file(id, 'connections.yaml')).toEqual({ connections: { erp: { kind: 'sql', title: 'ERP', access: 'person' } } })
    expect(await t.states(id)).toEqual(['number/turnover same', 'object/invoice same'])

    expect(await t.audits('studio.company_map.taken')).toEqual([
      { version: 2, map: expect.any(String), entries: ['number/turnover', 'object/invoice'], new: 2, newer: 0, joined: 0, same: 0, connections: ['erp'] },
    ])
    // once more nothing is different, and nothing is written
    expect(await t.take(id, ['number/turnover'])).toMatchObject({ saved: false })
    expect([await t.version(id), (await t.audits('studio.company_map.taken')).length]).toEqual([2, 1])
  })

  test('a number over a thing brings the thing and its tables along, also out of a map that has words and rules, and goes back the same way', async () => {
    const today = { valid: { from: '2026-01-01', until: null } }
    await m.addApproved('thing/client', {
      title: 'Client', in: { crm: { object: 'customer', key: 'number' }, erp: { object: 'invoice', key: 'customer' } }, leading: 'crm', leads: { amount: 'erp' }, source: [from('crm'), from('erp')], ...today,
    }, m.owner)
    await m.addApproved('number/per-client', { title: 'Turnover of clients', object: undefined, thing: 'client', day: undefined, formula: 'sum(amount)', source: [from('crm'), from('erp')], ...today }, m.owner)
    await m.addApproved('word/client', { title: 'Client', stands_for: { thing: 'client' }, ...today })
    await m.addApproved('rule/refund', { source: { kind: 'person', ref: 'The head of finance' }, ...today })
    const id = await t.project()
    const effect = await t.effect(id, ['number/per-client'], { rowsFor: 'role:sales' })
    expect({ entries: becomes(effect.entries), refused: effect.refused, sources: effect.sources.map((one) => one.key).sort() }).toEqual({
      entries: ['number/per-client new', 'object/customer new', 'object/invoice new', 'thing/client new'], refused: [], sources: ['crm', 'erp'],
    })
    expect(await t.take(id, ['number/per-client', 'word/client'], { rowsFor: 'role:sales' })).toMatchObject({ saved: true })
    expect(await t.states(id)).toEqual(['number/per-client same', 'object/customer same', 'object/invoice same', 'thing/client same', 'word/client same'])
    // the project has a word now too
    await t.edit(id, 'number/per-client', ['Turnover of clients', 'Turnover of our clients'])
    expect(becomes((await t.given(id, ['number/per-client'])).entries).map((one) => one.split(' ')[0])).toContain('number/per-client')
  })

  test('a thing brings the matches along that find the same ones in two of its lists, and no other one, and goes back with them', async () => {
    const today = { valid: { from: '2026-01-01', until: null } }
    const joined = (title: string) => ({ type: 'string', title, agents_may: ['show', 'join'] })
    const fields = { ...(WORDS.object('x').fields as object), number: joined('Number'), name: joined('Name') }
    for (const [id, source] of [['account', 'crm'], ['debtor', 'erp'], ['contact', 'crm']] as const) await m.addApproved(`object/${id}`, { source: from(source, `sales.${id}`), fields, ...today })
    const match = (title: string, to: string) => ({ title, from: { object: 'debtor' }, to: { object: to }, compare: [{ as: 'name', from: ['name'], to: ['name'] }], source: [from('crm'), from('erp')], ...today })
    await m.addApproved('match/by-name', match('Debtors by their name', 'account'))
    await m.addApproved('match/other', match('Debtors and contacts', 'contact'))
    const client = { title: 'Client', leading: 'crm', source: [from('crm'), from('erp')], ...today }
    await m.addApproved('thing/client', { ...client, in: { crm: { object: 'account', key: 'number' }, erp: { object: 'debtor', key: 'number' } } })
    // here a part names it, because that list has no number of an account at all
    await m.addApproved('thing/payer', { ...client, title: 'Payer', in: { crm: { object: 'account', key: 'number' }, erp: { object: 'debtor', key: 'number', match: 'by-name' } } })
    const id = await t.project()
    const all = ['match/by-name new', 'object/account new', 'object/debtor new']
    for (const thing of ['client', 'payer']) expect(becomes((await t.effect(id, [`thing/${thing}`], { rowsFor: 'role:sales' })).entries), thing).toEqual([...all, `thing/${thing} new`])
    await t.take(id, ['thing/client'], { rowsFor: 'role:sales' })
    expect(await t.states(id)).toEqual(['match/by-name same', 'object/account same', 'object/debtor same', 'thing/client same'])
    expect(await t.file(id, 'match/by-name')).toMatchObject({ compare: [{ as: 'name', from: ['name'], to: ['name'] }], state: 'draft' })
    // one that the project has written itself goes along, and what the map has already does not
    const own = (await t.files(id)).get('ontology/matches/by-name.yaml')!.replace(/^company_map: .*\n/m, '').replace('id: by-name', 'id: by-day').replace('Debtors by their name', 'Debtors by their day')
    await t.save(id, [{ path: 'ontology/matches/by-day.yaml', content: own }])
    expect(becomes((await t.given(id, ['thing/client'])).entries).map((one) => one.split(' ')[0])).toEqual(['match/by-day', 'thing/client'])
  })

  test('a number that looks into another thing brings the link along over which it finds that one', async () => {
    const today = { valid: { from: '2026-01-01', until: null } }
    const joined = (title: string) => ({ type: 'string', title, agents_may: ['show', 'join'] })
    const fields = { ...(WORDS.object('x').fields as object), number: joined('Number'), customer: joined('Customer') }
    await m.addApproved('object/account', { source: from('crm', 'sales.account'), fields, ...today })
    await m.addApproved('object/sale', { source: from('erp', 'sales.sale'), fields, ...today })
    await m.addApproved('thing/client', { title: 'Client', in: { crm: { object: 'account', key: 'number' } }, leading: 'crm', source: from('crm'), ...today })
    await m.addApproved('thing/order', { title: 'Order', in: { erp: { object: 'sale', key: 'number' } }, leading: 'erp', source: from('erp'), ...today })
    await m.addApproved('link/is-for', { title: 'is for', from: { object: 'sale', fields: ['customer'] }, to: { thing: 'client' }, source: from('erp'), ...today })
    const said = { kind: 'person', ref: `person:${m.editor.userId}` }
    await m.addApproved('number/of-clients', { title: 'Turnover of clients', object: undefined, thing: 'order', formula: 'sum(amount)', where: 'client.day > 2020-01-01', source: [from('crm'), from('erp'), said], ...today }, m.owner)
    const id = await t.project()
    expect(becomes((await t.effect(id, ['number/of-clients'], { rowsFor: 'role:sales' })).entries)).toEqual([
      'link/is-for new', 'number/of-clients new', 'object/account new', 'object/sale new', 'thing/client new', 'thing/order new',
    ])
    // nobody knows a person by the id that the map has of them, and the file says the sources as they were
    await t.take(id, ['number/of-clients'], { rowsFor: 'role:sales' })
    expect((await t.file(id, 'number/of-clients')).source).toEqual([from('crm'), from('erp'), { kind: 'person', ref: `person:${m.editor.email.toLowerCase()}` }])
    expect(await t.states(id)).not.toContain('number/of-clients newer')
  })

  test('a table whose rows everybody may see in the map: one role of the project gets all of them, or nobody until somebody says it', async () => {
    await m.addApproved('object/region', { source: from('crm', 'sales.region'), questions: { connection: 'crm', rows: [] }, valid: { from: '2026-01-01', until: null } })
    const [one, other] = [await t.project(), await t.project()]
    const effect = await t.effect(one, ['object/region'])
    // the roles that the project names, and the one that everybody has
    expect(effect.rows).toEqual({ tables: 1, roles: ['role:employee', 'role:customer-service-lead'], own: [] })
    await t.take(one, ['object/region'], { rowsFor: 'role:customer-service-lead' })
    expect((await t.file(one, 'object/region')).questions).toEqual({ connection: 'crm', rows: [{ who: 'role:customer-service-lead', all: true }] })
    await t.take(other, ['object/region'])
    expect((await t.file(other, 'object/region')).questions).toEqual({ connection: 'crm', rows: [] })
    // it is there now, and the project says it: a newer text of the map takes nothing of that away
    await t.change('object/region', { description: 'Where a customer is.' })
    expect((await t.effect(one, [])).rows.tables).toBe(0)
    await t.take(one, [])
    expect(await t.file(one, 'object/region')).toMatchObject({ description: 'Where a customer is.', questions: { rows: [{ who: 'role:customer-service-lead', all: true }] } })
  })

  test('a source that shows each person only their own rows is named before anything is taken, because this rule stands on its connection and does not come along', async () => {
    const sql = m.w.t.admin
    const org = m.c.orgA.id
    await m.addApproved('object/depot', { source: from('crm', 'sales.depot'), table: 'sales.depot', questions: { connection: 'crm', rows: [] }, valid: { from: '2026-01-01', until: null } })
    const [crm] = (await sql`select id from data_connections where org_id = ${org} and name = 'CRM'`) as unknown as Array<{ id: string }>
    const rules = (by: string, tables: object[] = []) => sql`update data_connections set row_rules = ${JSON.stringify({ by, tables })}::text::jsonb where org_id = ${org} and id = ${crm!.id}`
    const own = async () => (await t.effect(await t.project(), ['object/depot'])).rows.own
    const rule = { schema: 'sales', name: 'depot', column: null, is: null, field: null }
    await sql`insert into data_tables (org_id, connection_id, schema_name, name, kind, columns, state) values (${org}, ${crm!.id}, 'sales', 'depot', 'table', '[{"name": "region", "type": "text"}]'::text::jsonb, 'seen')`
    try {
      expect(await own()).toEqual([])
      await rules('column', [{ ...rule, sees: 'own', column: 'region', is: 'field', field: 'region' }])
      expect(await own()).toEqual(['CRM'])
      // the same rules open this table to everybody
      await rules('column', [{ ...rule, sees: 'all' }])
      expect(await own()).toEqual([])
      // nobody has said who sees it: closed there
      await rules('column')
      expect(await own()).toEqual(['CRM'])
      await rules('database', [{ ...rule, sees: 'own' }])
      expect(await own()).toEqual(['CRM'])
    } finally {
      await rules('everyone')
      await sql`delete from data_tables where org_id = ${org} and connection_id = ${crm!.id} and name = 'depot'`
    }
  })

  test('whoever wrote it in the map does not approve it in the project alone', async () => {
    const id = await t.project(SMALL, m.owner)
    await t.take(id, ['number/turnover'], {}, m.owner)
    const [version] = await m.w.t.admin`select created_by, written_by from studio_versions where project_id = ${id} and version = 2`
    expect([version!.created_by, version!.written_by]).toEqual([m.owner.userId, [m.editor.userId]])
  })

  test('what nobody has approved, what the map does not have, and what somebody may not ask cannot be taken', async () => {
    await m.add('number/draft', { title: 'A draft' })
    const id = await t.project()
    expect((await t.effect(id, ['number/draft', 'number/nothing', 'word/nothing'])).refused.map(({ id: entry, why }) => [entry, why])).toEqual([['draft', 'gone'], ['nothing', 'gone'], ['nothing', 'gone']])
    await t.refused(t.takeCall(id, ['number/turnover'], { entries: [...(await t.effect(id, ['number/turnover'])).entries.map(({ kind, id: entry, at }) => ({ kind, id: entry, at })), { ...key('number/nothing'), at: '2027-01-01T00:00:00.000Z' }] }), 409, { reason: 'newer_map' })
    // somebody who may ask the CRM only is told of the ERP what is told of something that nobody has
    const seen = await t.effect(id, ['number/turnover', 'number/nothing'], {}, t.other)
    expect([seen.entries, seen.refused.map(({ why, title }) => [why, title])]).toEqual([[], [['gone', null], ['gone', null]]])
    expect((await t.entries(id, '', t.other)).entries.map(({ kind, id: entry }) => `${kind}/${entry}`)).toEqual(['object/customer'])
    expect((await t.entries(id, '?source=erp', t.other)).entries).toEqual([])
    expect(await t.version(id)).toBe(1)
  })

  test('of a thing that somebody sees in part they hear it before they take it, and whoever loses a source in between takes no part of it unseen', async () => {
    const today = { valid: { from: '2026-01-01', until: null } }
    await m.addApproved('thing/debtor', { title: 'Debtor', in: { erp: { object: 'invoice', key: 'customer' }, crm: { object: 'customer', key: 'number' } }, source: [from('crm'), from('erp')], ...today }, m.owner)
    await m.addApproved('word/debtor', { title: 'Debtor', stands_for: { thing: 'debtor' }, source: from('crm'), ...today })
    const id = await t.project()
    const partOf = ({ entries }: { entries: ReadonlyArray<{ kind: string; id: string; inPart?: true | undefined }> }) => entries.map((one) => `${one.kind}/${one.id}${one.inPart ? ' in part' : ''}`).sort()
    expect(partOf(await t.effect(id, ['thing/debtor']))).toEqual(['object/customer', 'object/invoice', 'thing/debtor'])
    const seen = await t.effect(id, ['thing/debtor'], {}, t.other)
    expect(partOf(seen)).toEqual(['object/customer', 'thing/debtor in part'])
    // also when another entry brings it along, and never with a name of what is not for them
    expect(partOf(await t.effect(id, ['word/debtor'], {}, t.other))).toEqual(['object/customer', 'thing/debtor in part', 'word/debtor'])
    expect(JSON.stringify(seen)).not.toMatch(/erp|invoice/i)
    const entries = (effect: StudioTakeEffect) => effect.entries.map(({ kind, id: entry, at, inPart }) => ({ kind, id: entry, at, ...(inPart && { inPart }) }))
    const take = (body: object) => t.call(t.other, 'POST', `/projects/${id}/company-map/take`, { base: seen.projectVersion, ...body })
    await t.refused(take({ entries: entries(seen).map(({ inPart: _, ...one }) => one) }), 409, { reason: 'newer_map' })
    try {
      await m.openFor('erp', [m.editor, m.owner, t.other])
      const whole = await t.effect(id, ['thing/debtor'], {}, t.other)
      await t.refused(take({ entries: entries(seen) }), 409, { reason: 'newer_map' })
      await m.openFor('erp', [m.editor, m.owner])
      const closed = await take({ entries: entries(whole) })
      expect(closed.status).toBe(409)
      expect(closed.text).not.toMatch(/erp|invoice/i)
    } finally {
      await m.openFor('erp', [m.editor, m.owner])
    }
    expect(await t.version(id)).toBe(seen.projectVersion)
    expect(await t.take(id, ['thing/debtor'], {}, t.other)).toMatchObject({ saved: true })
    expect(Object.keys((await t.file(id, 'thing/debtor')).in)).toEqual(['crm'])
    expect(await t.states(id, t.other)).toEqual(['object/customer same', 'thing/debtor part'])
    // whoever may ask both sources gets all of it, once the part is out of the project
    expect(await t.states(id)).toEqual(['object/customer same', 'thing/debtor same changed'])
    await t.save(id, [], ['ontology/things/debtor.yaml'])
    expect(partOf(await t.effect(id, ['thing/debtor']))).toEqual(['object/invoice', 'thing/debtor'])
    expect(await t.take(id, ['thing/debtor'])).toMatchObject({ saved: true })
    expect(Object.keys((await t.file(id, 'thing/debtor')).in).sort()).toEqual(['crm', 'erp'])
  })

  test('the word for a number of a source that others may not ask is about this source too, also when the project has the number already', async () => {
    const id = await t.project()
    await m.addApproved('word/sales', { stands_for: { number: 'turnover' } })
    await m.addApproved('thing/client')
    await m.addApproved('word/client', { stands_for: { thing: 'client' } })
    await t.take(id, ['number/turnover', 'thing/client'])
    const closed = async (...names: string[]) => { const { entries, readers } = await t.effect(id, names); return [becomes(entries), readers.closed] }
    expect(await closed('word/sales')).toEqual([['word/sales new'], ['ERP']])
    // everybody may ask the CRM
    expect(await closed('word/client')).toEqual([['word/client new'], []])
    await t.m.openFor('crm', [m.editor])
    expect(await closed('word/client', 'link/belongs-to')).toEqual([['link/belongs-to new', 'word/client new'], ['CRM', 'ERP']])
    await t.m.openFor('crm', 'everyone')
  })

  test('a viewer looks and takes nothing, a stranger finds no project, and a wrong body is refused', async () => {
    const id = await t.project()
    await m.openFor('erp', [m.editor, m.owner, m.viewer])
    expect((await t.ofProject(id, m.viewer)).may).toEqual({ take: false, give: false })
    expect((await t.effect(id, ['number/turnover'], {}, m.viewer)).entries).toHaveLength(2)
    await t.refused(t.takeCall(id, ['number/turnover'], {}, m.viewer), 403)
    await t.refused(t.giveCall(id, ['number/turnover'], {}, m.viewer), 403)
    const stranger = m.c.members.B.owner
    for (const [method, rest, body] of [['GET', '', undefined], ['GET', '/entries', undefined], ['POST', '/effect', { entries: [key('number/turnover')] }], ['POST', '/take', { entries: [{ ...key('number/turnover'), at: '2027-01-01T00:00:00.000Z' }], base: 1 }], ['POST', '/given', { entries: [key('number/turnover')] }], ['POST', '/give', { entries: [key('number/turnover')], base: 1 }]] as const) {
      await t.refused(t.call(stranger, method, `/projects/${id}/company-map${rest}`, body), 404)
      await t.refused(t.call(stranger, method, `/projects/${id}/company-map${rest}`, body, m.c.orgB.id), 404)
    }
    await t.refused(t.call(m.editor, 'POST', `/projects/${id}/company-map/take`, { entries: [], base: 1 }), 400)
    await t.refused(t.call(m.editor, 'POST', `/projects/${id}/company-map/take`, { entries: [{ kind: 'action', id: 'x', at: '2027-01-01T00:00:00.000Z' }], base: 1 }), 400)
    await m.openFor('erp', [m.editor, m.owner])
  })

  test('whoever loses the source, the role or the organisation between the look and the press takes nothing, and gives nothing', async () => {
    const id = await t.project()
    await t.save(id, [{ path: 'ontology/words/ours.yaml', content: 'id: ours\ntitle: Ours\ndescription: What it means here.\nstate: draft\nsource: { kind: person, ref: "person:x@a.test" }\nowner: role:sales\nvalid: { from: 2026-01-01 }\n' }], [], t.other)
    await m.openFor('erp', [t.other])
    const seen = await t.effect(id, ['number/turnover'], {}, t.other)
    const take = () => t.call(t.other, 'POST', `/projects/${id}/company-map/take`, { entries: seen.entries.map(({ kind, id: entry, at }) => ({ kind, id: entry, at })), base: seen.projectVersion })
    const give = () => t.call(t.other, 'POST', `/projects/${id}/company-map/give`, { entries: [key('word/ours')], base: seen.projectVersion })
    const [org, user] = [m.c.orgA.id, t.other.userId]
    try {
      await m.openFor('erp', [])
      const closed = await take()
      expect(closed.status).toBeGreaterThanOrEqual(400)
      // not even that it is there
      expect(closed.text).not.toMatch(/turnover|invoice/i)
      await m.openFor('erp', [t.other])
      await m.w.t.admin`update memberships set role = 'viewer' where org_id = ${org} and user_id = ${user}`
      for (const call of [take, give]) await t.refused(call(), 403)
      await m.w.t.admin`delete from memberships where org_id = ${org} and user_id = ${user}`
      for (const call of [take, give]) await t.refused(call(), 404)
      expect(await t.version(id)).toBe(seen.projectVersion)
      expect(await t.audits('studio.company_map.given')).toEqual([])
    } finally {
      await m.w.t.admin`insert into memberships (org_id, user_id, role) values (${org}, ${user}, 'editor') on conflict (org_id, user_id) do update set role = 'editor'`
      await m.openFor('erp', [m.editor, m.owner])
    }
  })

  test('a package that is full takes no more, and the one that is not takes the last one', async () => {
    const id = await t.project()
    await m.w.t.admin`insert into studio_files (org_id, project_id, path, from_version, content, sha256, size_bytes) select ${m.c.orgA.id}, ${id}, 'ontology/numbers/n-' || i || '.yaml', 1, 'title: N', encode(sha256('title: N'), 'hex'), 8 from generate_series(1, 1000) i`
    await t.refused(t.takeCall(id, ['number/turnover']), 422, { limit: 'studio_package_entries', max: 1000 })
    expect(await t.version(id)).toBe(1)
    await m.w.t.admin`delete from studio_files where project_id = ${id} and path = 'ontology/numbers/n-1000.yaml'`
    expect(await t.take(id, ['number/turnover'])).toMatchObject({ saved: true })
  })

  test('with the switch off no route answers, and the project works on', async () => {
    const id = await t.project()
    await t.take(id, ['number/turnover'])
    const flag = async (on: boolean) => { await m.w.t.admin`update feature_flags set rules = ${{ enabled: on, percent: on ? 100 : 0 }} where key = 'cloud.company_map'`; await m.w.deps.flags.refresh() }
    await flag(false)
    try {
      const off = { flag: 'cloud.company_map' }
      for (const [method, rest, body] of [['GET', '', undefined], ['POST', '/effect', { entries: [key('number/turnover')] }], ['POST', '/give', { entries: [key('number/turnover')], base: 2 }]] as const) await t.refused(t.call(m.editor, method, `/projects/${id}/company-map${rest}`, body), 403, off)
      await t.refused(t.call(m.editor, 'GET', '/company-map/projects'), 403, off)
      expect(await t.edit(id, 'number/turnover', ['title: Turnover', 'title: Our turnover'])).toBe(3)
    } finally { await flag(true) }
    expect(await t.states(id)).toEqual(['number/turnover same changed', 'object/invoice same'])
  })
})

describe('a newer version', () => {
  test('a changed formula is said, with what is different, and comes in without losing what the project changed elsewhere', async () => {
    const id = await t.project()
    await t.take(id, ['number/turnover'], { rowsFor: 'role:sales' })
    await t.edit(id, 'number/turnover', ['also: [sales]', 'also: [sales, our sales]'])
    // another entry of the map changes nothing here: the project is a copy of the version after it as well
    await m.addApproved('word/old', { title: 'Old word', stands_for: { number: 'turnover' } })
    const before = await t.ofProject(id)
    expect(before.copyOf).toEqual(before.map)
    await t.change('number/turnover', { description: 'Without what was cancelled.' })
    expect(await t.states(id)).toEqual(['number/turnover newer changed', 'object/invoice same'])
    const [now, effect] = [await t.ofProject(id), await t.effect(id, [])]
    expect(now.copyOf!.at).toBe(before.map!.at)
    expect(now.map!.at > before.map!.at).toBe(true)
    expect(becomes(effect.entries)).toEqual(['number/turnover joined'])
    expect(effect.entries[0]!.changes.map(({ path }) => path.join('.'))).toContain('description')
    await t.take(id, [])
    expect(await t.file(id, 'number/turnover')).toMatchObject({ description: 'Without what was cancelled.', also: ['sales', 'our sales'], state: 'draft' })
    expect(await t.states(id)).toEqual(['number/turnover same changed', 'object/invoice same'])
    expect((await t.ofProject(id)).copyOf).toEqual((await t.ofProject(id)).map)
  })

  test('where both changed the same place, a person decides, and nothing is written before', async () => {
    const id = await t.project()
    await t.take(id, ['number/turnover'])
    await t.edit(id, 'number/turnover', ['The sum of all invoices.', 'What we write on invoices.'])
    await t.change('number/turnover', { description: 'The sum of all invoices, without tax.' })
    const effect = await t.effect(id, ['number/turnover'])
    expect(becomes(effect.entries)).toEqual(['number/turnover conflict'])
    expect(effect.conflicts).toMatchObject([{ file: 'ontology/numbers/turnover.yaml', what: 'value', path: ['description'], base: 'The sum of all invoices.', theirs: 'What we write on invoices.', mine: 'The sum of all invoices, without tax.' }])
    await t.refused(t.takeCall(id, ['number/turnover']), 409, { reason: 'same_place_changed', total: 1 })
    expect(await t.version(id)).toBe(3)
    const [{ file, path, what }] = effect.conflicts as [any]
    for (const [take, says] of [['here', 'What we write on invoices.'], ['map', 'The sum of all invoices, without tax.']] as const) {
      await t.take(id, ['number/turnover'], { decisions: [{ file, path, what, take }] })
      expect((await t.file(id, 'number/turnover')).description).toBe(says)
      if (take === 'here') await m.w.call(m.editor, 'POST', `/api/v1/orgs/${m.c.orgA.id}/studio/projects/${id}/versions/3/restore`, { base: 4 }).then(({ status }) => expect(status).toBe(200))
    }
  })

  // PostgreSQL takes the texts of a map that is new for very few, and then compares each with each: that was 1 s for 1,000 copies. Here it has no other way to join
  test('the texts of 5,000 copies are found in one pass, each at its own moment', async () => {
    const org = m.c.orgA.id
    const [{ at }] = await m.w.t.admin`select v.made_at as at from company_map_versions v join company_map_texts t on t.org_id = v.org_id and t.from_version = v.version where t.org_id = ${org} and t.entry_id = 'invoice'` as unknown as [{ at: Date }]
    await m.w.t.admin`
      insert into company_map_texts (org_id, kind, entry_id, from_version, state, revision, content, digest, about, title, owner, area, risk, rank, alone, sources, words, names, own, needs, changed, updated_at)
      select org_id, kind, entry_id || '-' || n, from_version, state, revision, content, digest, about, title, owner, area, risk, rank, alone, sources, words, names, own, needs, changed, updated_at
      from company_map_texts, generate_series(1, 5000) n where org_id = ${org} and entry_id = 'invoice'`
    const asked = Array.from({ length: 5_000 }, (_, n) => ({ kind: 'object' as const, id: `invoice-${n + 1}`, at: at.toISOString() }))
    const { found, ms } = await m.inA(async (tx) => {
      await tx.named('test.joins')`select set_config('enable_hashjoin', 'off', true), set_config('enable_mergejoin', 'off', true)`
      const started = performance.now()
      return { found: await textsFrom(tx, EVERYTHING, [...asked, { kind: 'object', id: 'invoice', at: '2020-01-01T00:00:00.000Z' }, { kind: 'number', id: 'invoice-1', at: at.toISOString() }]), ms: performance.now() - started }
    })
    expect(ms).toBeLessThan(1_000)
    // what began at no such moment, and another kind with the same name, is not among them
    expect(found.map(({ key: { kind, id } }) => `${kind}/${id}`).sort()).toEqual(asked.map(({ kind, id }) => `${kind}/${id}`).sort())
  })
})
