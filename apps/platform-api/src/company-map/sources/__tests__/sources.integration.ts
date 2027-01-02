/** CMP-3 (#2435): the list of sources, its rights, and two ways to one source. Against a real PostgreSQL. */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API_TOKEN_SCOPE_NAMES, type CompanySourceSide, type OrgRole } from '@nexgile/platform-client'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import { addMember } from '../../../../test/helpers/two-orgs.ts'
import { openShop } from '../../../data-connections/__tests__/data-world.ts'
import { openKeys } from '../store.ts'
import { waysTo } from '../ways.ts'
import { NETWORK, place, type SourcesWorld, sourcesWorld, USER } from './sources-world.ts'

setDefaultTimeout(60_000)
let m: SourcesWorld
let shop: Awaited<ReturnType<typeof openShop>>
beforeAll(async () => { [m, shop] = await Promise.all([sourcesWorld(), openShop()]) }, 120_000)
afterEach(async () => {
  await m.mapFlag(true)
  await m.x.flag(true)
  await m.clear()
})
afterAll(async () => {
  await m?.close()
  await shop?.close()
}, 60_000)

const ERP = place(`erp01.${NETWORK}`, 'erp', 'sqlserver')
const CRM = place(`crm.${NETWORK}`, 'crm')
const cowork = (connectionId: string): CompanySourceSide => ({ kind: 'cowork', connectionId })
const kinds = (ways: ReadonlyArray<{ kind: string; name: string; state: string }>) => ways.map(({ kind, name, state }) => `${kind} ${name} ${state}`)

describe('one list, whoever reaches them', () => {
  test('a database of Cowork is a source at once, and the same one of a Runtime becomes its second way when somebody says so', async () => {
    const connection = await m.connect('Sales database', CRM, { more: { about: 'Customers and offers' } })
    const first = await m.source('sales-database')
    expect(first).toMatchObject({ key: 'sales-database', otherKeys: [], name: 'Sales database', about: 'Customers and offers', system: 'postgresql', owner: null, state: 'ready', tables: 1, entries: 0, audience: 'cowork', version: 1, may: { manage: true } })
    expect(first.ways).toMatchObject([{ kind: 'cowork', name: 'Sales database', state: 'ready', connectionId: connection, tables: 1, runtime: null, part: null }])
    expect(await m.found()).toEqual([])

    const house = await m.runtime('House in Cologne')
    const told = await m.tells(house, 'crm-prod', CRM, { tables: [{ name: 'customers', rows: 1_200 }, { name: 'offers' }] })
    const [pair, ...others] = await m.found()
    expect(others).toEqual([])
    expect(pair).toMatchObject({ side: told, name: 'crm-prod', system: 'postgresql', state: 'ready', runtime: { id: house, name: 'House in Cologne', area: 'finance' }, fits: { side: { kind: 'source', key: 'sales-database' }, name: 'Sales database', how: 'sure' } })
    expect((await m.list()).waiting).toBe(1)

    const both = await m.join('sales-database', told)
    expect(kinds(both.ways)).toEqual(['cowork Sales database ready', 'runtime crm-prod ready'])
    const { items, total, waiting } = await m.list()
    expect([items.length, total, waiting, items[0]?.version]).toEqual([1, 1, 0, 2])
    // whoever may ask the database sees both, and decides nothing
    const seen = await m.source('sales-database', m.P.editor)
    expect([kinds(seen.ways), seen.may, seen.people, (await m.list(m.P.editor)).waiting]).toEqual([kinds(both.ways), { manage: false }, [], null])
  })

  test('two sources become one and two again, with their keys, names and ways', async () => {
    const [one, other] = [await m.connect('ERP', ERP), await m.connect('ERP Cologne', place(`erp02.${NETWORK}`, 'erp', 'sqlserver'))]
    const house = await m.runtime('House')
    await m.join('erp-cologne', await m.tells(house, 'erp-second', place(`erp02.${NETWORK}`, 'erp', 'sqlserver')))
    const joined = await m.join('erp', { kind: 'source', key: 'erp-cologne' })
    expect([joined.key, joined.otherKeys, joined.ways.length]).toEqual(['erp', ['erp-cologne'], 3])
    expect(joined.ways.filter(({ part }) => part).map(({ part }) => part)).toEqual([{ key: 'erp-cologne', name: 'ERP Cologne' }, { key: 'erp-cologne', name: 'ERP Cologne' }])
    // the key that entries have leads to it too
    expect((await m.source('erp-cologne')).key).toBe('erp')
    expect((await m.list()).total).toBe(1)
    await m.w.t.db.withOrg(m.A, async (tx) => expect((await openKeys(tx, { userId: m.P.editor.userId, manages: false })).sort()).toEqual(['erp', 'erp-cologne']))

    const apart = await m.separate('erp', ({ connectionId }) => connectionId === other)
    expect([apart.source.otherKeys, kinds(apart.source.ways), apart.back?.key, apart.back?.name, kinds(apart.back!.ways)]).toEqual([[], ['cowork ERP ready'], 'erp-cologne', 'ERP Cologne', ['cowork ERP Cologne ready', 'runtime erp-second ready']])
    expect(apart.source.ways[0]?.connectionId).toBe(one)
    expect((await m.source('erp-cologne')).key).toBe('erp-cologne')
  })

  test('one that came with one that had joined before goes back with it, and its name is free or gets a number', async () => {
    for (const [name, host] of [['A', 'a'], ['B', 'b'], ['C', 'c']] as const) await m.connect(name, place(`${host}.${NETWORK}`, 'x'))
    await m.join('b', { kind: 'source', key: 'c' })
    const all = await m.join('a', { kind: 'source', key: 'b' })
    expect([all.otherKeys, all.ways.map(({ part }) => part?.key ?? null)]).toEqual([['b', 'c'], [null, 'b', 'c']])
    // another source has the name meanwhile
    await m.call(m.P.admin, 'PATCH', m.sourcesAt('a'), { expectedVersion: all.version, name: 'B' }, 200)
    const { back } = await m.separate('a', ({ part }) => part?.key === 'c')
    expect([back?.key, back?.name, back?.otherKeys, back?.ways.length]).toEqual(['b', 'B (2)', ['c'], 2])
    const again = await m.separate('b', ({ part }) => part?.key === 'c')
    expect([again.back?.key, again.back?.name, (await m.list()).total]).toEqual(['c', 'C', 3])
  })

  test('what somebody took apart, or said is not the same, is not proposed again', async () => {
    await m.connect('ERP', ERP)
    const house = await m.runtime('House')
    const told = await m.tells(house, 'erp-prod', ERP)
    await m.join('erp', told)
    const { back } = await m.separate('erp', ({ kind }) => kind === 'runtime')
    expect(back).toBeNull()
    expect(await m.found()).toMatchObject([{ side: told, fits: null }])
    // and joined again all the same
    expect((await m.join('erp', told)).ways).toHaveLength(2)
    await m.separate('erp', ({ kind }) => kind === 'runtime')
    await m.tells(house, 'erp-copy', ERP)
    expect((await m.found()).find(({ name }) => name === 'erp-copy')?.fits).toMatchObject({ how: 'sure' })
    await m.call(m.P.admin, 'POST', m.sourcesAt('apart'), { one: { kind: 'source', key: 'erp' }, other: { ...told, connection: 'erp-copy' } }, 200)
    const fits = (await m.found()).map(({ name, fits: other }) => [name, other && ('connection' in other.side ? other.side.connection : other.name)])
    // the two of the Runtime can still be one
    expect(fits).toEqual([['erp-copy', 'erp-prod']])
  })

  test('a database of Cowork that seems to be there already waits for a word, and then it is one or the other', async () => {
    const house = await m.runtime('House')
    const told = await m.tells(house, 'erp-prod', ERP)
    expect((await m.call(m.P.admin, 'POST', m.sourcesAt('take-in'), { ways: [told] }, 200))).toEqual({ made: 1 })
    const connection = await m.connect('ERP for everybody', ERP)
    expect((await m.list()).items.map(({ key }) => key)).toEqual(['erp-prod'])
    expect(await m.found()).toMatchObject([{ side: cowork(connection), name: 'ERP for everybody', fits: { side: { kind: 'source', key: 'erp-prod' }, how: 'sure' } }])
    expect(await m.lookWhatIsNew()).toBe(0)
    await m.call(m.P.admin, 'POST', m.sourcesAt('apart'), { one: cowork(connection), other: { kind: 'source', key: 'erp-prod' } }, 200)
    expect((await m.list()).items.map(({ key }) => key)).toEqual(['erp-for-everybody', 'erp-prod'])
    expect(await m.found()).toEqual([])
  })

  test('two with the same name on two servers, one server with two names, and a copy for tests', async () => {
    await m.connect('ERP', ERP)
    const house = await m.runtime('House', ['finance', 'logistics'])
    await m.tells(house, 'erp', place(`erp77.${NETWORK}`, 'erp', 'sqlserver'), { area: 'logistics' })
    await m.tells(house, 'erp-short', place('ERP01', 'ERP', 'sqlserver'))
    await m.tells(house, 'erp-test', place(`erp01.${NETWORK}`, 'erp_test', 'sqlserver'))
    await m.tells(house, 'erp-alias', place(`erp.${NETWORK}`, 'erp', 'sqlserver'))
    const found = await m.found()
    expect(found.map(({ name, fits }) => [name, fits?.name ?? null, fits?.how ?? null])).toEqual([['erp-short', 'ERP', 'maybe'], ['erp', null, null], ['erp-alias', null, null], ['erp-test', null, null]])
    // nobody has to take the word of the marks: a person knows that the alias is the same machine
    expect((await m.join('erp', found.find(({ name }) => name === 'erp-alias')!.side)).ways).toHaveLength(2)
  })

  test('only what is one system can be one source, each way once, and not more than twenty', async () => {
    await m.connect('ERP', ERP)
    await m.connect('CRM', CRM)
    const house = await m.runtime('House')
    const refused = async (path: string, body: object) => { const res = await m.api.call(m.P.admin, 'POST', m.sourcesAt(path), body); return [res.status, res.body.error?.details?.reason ?? res.body.error?.details?.[0]?.path ?? res.body.error?.details?.limit] }
    expect(await refused('erp/join', { expectedVersion: 1, with: { kind: 'source', key: 'crm' } })).toEqual([409, 'other_system'])
    expect(await refused('erp/join', { expectedVersion: 1, with: { kind: 'source', key: 'erp' } })).toEqual([409, 'same_source'])
    expect(await refused('erp/join', { expectedVersion: 1, with: { kind: 'source', key: 'nowhere' } })).toEqual([400, 'body.with.key'])
    expect(await refused('erp/join', { expectedVersion: 1, with: { kind: 'runtime', runtimeId: house, area: 'finance', connection: 'nowhere' } })).toEqual([400, 'body.with'])
    const told = await m.tells(house, 'sql', ERP)
    await m.join('erp', told)
    expect(await refused('', { name: 'Second', ways: [told] })).toEqual([409, 'in_a_source'])
    expect(await refused('', { name: 'ERP', ways: [await m.tells(house, 'sql2', ERP)] })).toEqual([409, 'name_taken'])
    const many = await Promise.all(Array.from({ length: 19 }, (_, n) => m.tells(house, `more-${n}`, ERP)))
    for (const side of many.slice(0, 18)) await m.join('erp', side)
    expect(await refused('erp/join', { expectedVersion: (await m.source('erp')).version, with: many[18] })).toEqual([422, 'company_source_ways'])
    // MariaDB and MySQL are called by either name
    await m.call(m.P.admin, 'POST', m.sourcesAt(), { name: 'Shop', ways: [await m.tells(house, 'shop-a', place(`shop.${NETWORK}`, 'shop', 'mysql')), await m.tells(house, 'shop-b', { ...place(`shop.${NETWORK}`, 'shop', 'mysql'), system: 'mariadb' as 'mysql' })] }, 201)
  })
})

describe('who sees what', () => {
  const routes = (key: string): Array<[string, string, unknown, 'manage' | 'ask']> => [
    ['GET', m.sourcesAt(), undefined, 'ask'], ['GET', m.sourcesAt(key), undefined, 'ask'], ['GET', `${m.sourcesAt(key)}/tables`, undefined, 'ask'], ['GET', `${m.sourcesAt(key)}/table?schema=public&name=orders`, undefined, 'ask'],
    ['GET', m.sourcesAt('found'), undefined, 'manage'], ['POST', m.sourcesAt(), { name: 'x', ways: [{ kind: 'cowork', connectionId: Bun.randomUUIDv7() }] }, 'manage'], ['POST', m.sourcesAt('take-in'), { ways: [{ kind: 'cowork', connectionId: Bun.randomUUIDv7() }] }, 'manage'],
    ['POST', m.sourcesAt('apart'), { one: { kind: 'source', key }, other: { kind: 'source', key: 'nowhere' } }, 'manage'], ['PATCH', m.sourcesAt(key), { expectedVersion: 99, about: 'x' }, 'manage'], ['DELETE', m.sourcesAt('nowhere'), undefined, 'manage'],
    ['POST', m.sourcesAt(`${key}/join`), { expectedVersion: 99, with: { kind: 'source', key } }, 'manage'], ['POST', m.sourcesAt(`${key}/separate`), { expectedVersion: 99, wayId: Bun.randomUUIDv7() }, 'manage'],
  ]

  test('owners and admins look after the list, editors see what is open for them, viewers and other organisations nothing', async () => {
    await m.connect('CRM', CRM)
    const may: Record<OrgRole, ReadonlyArray<'manage' | 'ask'>> = { owner: ['manage', 'ask'], admin: ['manage', 'ask'], editor: ['ask'], viewer: [] }
    for (const [role, rights] of Object.entries(may) as Array<[OrgRole, readonly string[]]>) {
      for (const [method, path, body, right] of routes('crm')) {
        const { status, text } = await m.api.call(m.P[role], method, path, body)
        if (rights.includes(right)) expect([role, method, path, [200, 400, 404, 409].includes(status)], text.slice(0, 300)).toEqual([role, method, path, true])
        else expect([role, method, path, status]).toEqual([role, method, path, 403])
      }
    }
    for (const [method, path, body] of routes('crm')) {
      const res = await m.api.call(m.outsider, method, path, body)
      expect([method, path, res.status, res.text.includes('CRM')]).toEqual([method, path, 404, false])
      expect([method, path, (await m.api.call(null, method, path, body)).status]).toEqual([method, path, 401])
    }
  })

  test('a database that somebody may not ask is not there for them: no name, no count, no state', async () => {
    await m.connect('CRM', CRM)
    await m.connect('Payroll', place(`pay.${NETWORK}`, 'pay'), { people: [m.P.owner] })
    const house = await m.runtime('House')
    await m.join('payroll', await m.tells(house, 'pay-prod', place(`pay.${NETWORK}`, 'pay')))
    expect((await m.list()).total).toBe(2)
    const before = m.answers.length
    const { items, total } = await m.list(m.P.editor)
    expect([items.map(({ key }) => key), total]).toEqual([['crm'], 1])
    expect((await m.list(m.P.editor, 'query=pay')).total).toBe(0)
    for (const path of ['payroll', 'payroll/tables', 'payroll/table?schema=public&name=orders', 'nowhere', 'nowhere/tables']) {
      const res = await m.api.call(m.P.editor, 'GET', m.sourcesAt(path))
      const { requestId: _, ...error } = res.body.error as { requestId: string }
      expect([path, res.status, error]).toEqual([path, 404, { code: 'not_found', message: 'Not found.' }])
    }
    expect(m.answers.slice(before).filter((text) => /payroll|pay-prod/i.test(text))).toEqual([])
    await m.w.t.db.withOrg(m.A, async (tx) => {
      const editor = { userId: m.P.editor.userId, manages: false }
      expect([await waysTo(m.env, tx, 'payroll', editor), await waysTo(m.env, tx, 'nowhere', editor), await openKeys(tx, editor)]).toEqual([null, null, ['crm']])
      expect((await waysTo(m.env, tx, 'payroll', { userId: m.P.admin.userId, manages: true }))?.ways).toHaveLength(2)
    })
  })

  test('joining opens nothing: who may ask the one sees neither name, key nor tables of the other', async () => {
    await m.connect('Sales', CRM)
    const other = await m.connect('Board numbers', place(`board.${NETWORK}`, 'crm'), { people: [m.P.owner] })
    await m.w.t.admin`insert into data_tables (org_id, connection_id, schema_name, name, kind, columns, state) values (${m.A}, ${other}, 'public', 'bonuses', 'table', '[]'::jsonb, 'seen')`
    await m.join('board-numbers', { kind: 'source', key: 'sales' })
    const { items } = await m.list(m.P.editor)
    expect(items).toMatchObject([{ key: 'sales', otherKeys: [], name: 'Sales', ways: [{ name: 'Sales', part: null }], tables: 1 }])
    expect((await m.api.call(m.P.editor, 'GET', m.sourcesAt('board-numbers'))).status).toBe(404)
    expect((await m.api.call(m.P.editor, 'GET', m.sourcesAt('sales/table?schema=public&name=bonuses'))).status).toBe(404)
    expect((await m.list(m.P.editor, 'query=board')).items).toEqual([])
    expect((await m.source('board-numbers', m.P.owner)).ways).toHaveLength(2)
  })

  test('one system that Cowork has twice, once for one person: nobody else hears that there is a second way, and nobody is told that it is gone', async () => {
    await m.connect('CRM', CRM)
    const second = await m.connect('CRM with salaries', CRM, { people: [m.P.owner] })
    expect((await m.join('crm', cowork(second))).ways).toHaveLength(2)
    const before = m.answers.length
    expect(await m.source('crm', m.P.editor)).toMatchObject({ state: 'ready', tables: 1, ways: [{ name: 'CRM', state: 'ready' }] })
    expect((await m.list(m.P.editor)).items[0]!.ways).toHaveLength(1)
    expect(m.answers.slice(before).join()).not.toContain('salaries')
    expect((await m.source('crm', m.P.owner)).ways).toHaveLength(2)
  })

  test('what only a Runtime reaches is for those who look after the databases, until they open it, and closes when Cowork loses its way', async () => {
    const house = await m.runtime('House')
    const told = await m.tells(house, 'mes', place(`mes.${NETWORK}`, 'mes'))
    await m.call(m.P.admin, 'POST', m.sourcesAt(), { name: 'Machines', about: 'What they make', ways: [told] }, 201)
    const sees = async (who = m.P.editor) => (await m.list(who)).items.map(({ key }) => key)
    const patch = async (body: object) => m.call(m.P.admin, 'PATCH', m.sourcesAt('machines'), { expectedVersion: (await m.source('machines')).version, ...body }, 200)
    expect([await sees(), (await m.source('machines')).audience]).toEqual([[], 'managers'])
    await patch({ audience: { of: 'people', people: [m.P.editor.userId] } })
    expect([await sees(), (await m.source('machines')).people.map(({ id }) => id)]).toEqual([['machines'], [m.P.editor.userId]])
    await patch({ audience: { of: 'people', people: [m.P.owner.userId] } })
    expect(await sees()).toEqual([])
    await patch({ audience: { of: 'everyone' } })
    expect(await sees()).toEqual(['machines'])
    // a program is a part of everybody, and of no list of people
    const program = await m.token(['data:read'], 'editor')
    expect((await m.as(program, 'GET', m.sourcesAt('machines'))).status).toBe(200)
    await patch({ audience: { of: 'people', people: [m.P.editor.userId] } })
    expect((await m.as(program, 'GET', m.sourcesAt('machines'))).status).toBe(404)
    await patch({ audience: { of: 'everyone' } })
    // Cowork gets a way for one person only: its rule holds, and it stays closed when the database is deleted
    const connection = await m.connect('Machines database', place(`other.${NETWORK}`, 'mes'), { people: [m.P.owner] })
    await m.join('machines', { kind: 'source', key: 'machines-database' })
    expect([await sees(), (await m.source('machines')).audience]).toEqual([[], 'cowork'])
    expect((await m.api.call(m.P.admin, 'PATCH', m.sourcesAt('machines'), { expectedVersion: (await m.source('machines')).version, audience: { of: 'everyone' } })).body.error.details.reason).toBe('of_cowork')
    await m.call(m.P.admin, 'DELETE', m.at(connection), undefined, 200)
    expect([await sees(), kinds((await m.source('machines')).ways)]).toEqual([[], ['cowork Machines database gone', 'runtime mes ready']])
    await m.separate('machines', ({ kind }) => kind === 'cowork')
    expect([await sees(), (await m.source('machines')).audience]).toEqual([[], 'managers'])
  })

  test('tokens of people and programs read with their scope and change nothing', async () => {
    await m.connect('CRM', CRM)
    for (const who of [m.P.admin, 'admin'] as const) {
      const [right, without] = [await m.token(['data:read'], who), await m.token(API_TOKEN_SCOPE_NAMES.filter((name) => name !== 'data:read' && !name.startsWith('settings_tools')), who)]
      for (const [method, path, body] of routes('crm')) {
        const { status, text } = await m.as(right, method, path, body)
        if (method === 'GET' && path !== m.sourcesAt('found')) expect([path, status], text.slice(0, 200)).toEqual([path, 200])
        else expect([method, path, status === 401 || status === 403], text).toEqual([method, path, true])
        const no = await m.as(without, method, path, body)
        if (method === 'GET' && path !== m.sourcesAt('found')) expect([path, no.status, no.body.error.details]).toEqual([path, 403, { requiredScopes: ['data:read'] }])
      }
      expect((await m.as(right, 'GET', m.sourcesAt('crm'))).body.source.may).toEqual({ manage: false })
    }
    expect((await m.as(await m.token(['data:read'], m.P.viewer), 'GET', m.sourcesAt())).status).toBe(403)
  })

  test('who loses the right, leaves, or is signed out in the middle: from the next step on nothing is shown and nothing is done', async () => {
    const { admin } = m.w.t
    await m.connect('CRM', CRM)
    for (const [what, change, status] of [
      ['a role that only asks', (id: string) => admin`update memberships set role = 'editor' where org_id = ${m.A} and user_id = ${id}`, 403],
      ['gone from the organisation', (id: string) => admin`delete from memberships where org_id = ${m.A} and user_id = ${id}`, 404],
      ['signed out', (id: string) => admin`update user_sessions set revoked_at = now(), revoked_reason = 'sign_out' where user_id = ${id}`, 401],
    ] as const) {
      const who = await m.w.signIn(`${what.replaceAll(' ', '-')}@sources.test`)
      await addMember(m.w, m.A, who, 'admin')
      const { version } = await m.source('crm', who)
      const body = { expectedVersion: version, about: what }
      expect((await m.api.call(who, 'PATCH', m.sourcesAt('crm'), body)).status).toBe(200)
      await change(who.userId)
      expect([what, (await m.api.call(who, 'PATCH', m.sourcesAt('crm'), { ...body, expectedVersion: version! + 1, about: 'too late' })).status]).toEqual([what, status])
      const look = await m.api.call(who, 'GET', m.sourcesAt('crm'))
      expect([what, look.status]).toEqual([what, status === 403 ? 200 : status])
      if (status === 403) expect(look.body.source).toMatchObject({ may: { manage: false }, ways: [{ kind: 'cowork' }] })
      expect((await m.source('crm')).about).toBe(what)
    }
  })

  test('with the switch off every route says so, nothing is written, and Cowork is as before', async () => {
    await m.mapFlag(false)
    await m.connect('CRM', CRM)
    for (const [method, path, body] of routes('crm')) {
      const res = await m.api.call(m.P.owner, method, path, body)
      expect([method, path, res.status, res.body.error?.code]).toEqual([method, path, 403, 'feature_disabled'])
    }
    expect(await m.lookWhatIsNew()).toBe(0)
    const [{ n }] = (await m.w.t.admin`select (select count(*) from company_sources where org_id = ${m.A})::int + (select count(*) from company_source_ways where org_id = ${m.A})::int as n`) as [{ n: number }]
    expect(n).toBe(0)
    // what was connected meanwhile comes in by itself when it is on
    await m.mapFlag(true)
    await whileShut(m.w.t.admin, m.A, async () => expect(await m.lookWhatIsNew()).toBe(0))
    expect([await m.lookWhatIsNew(), await m.lookWhatIsNew()]).toEqual([1, 0])
    expect((await m.list()).items).toMatchObject([{ key: 'crm', name: 'CRM' }])
  })
})

describe('what happens to a way', () => {
  test('a database that is paused, checked, deleted or off, a Runtime that is silent, lets an area go, or was removed', async () => {
    const connection = await m.connect('CRM', CRM)
    const house = await m.runtime('House', ['finance', 'sales'])
    const told = await m.tells(house, 'crm-prod', CRM, { area: 'sales' })
    await m.join('crm', told)
    const states = async () => { const { state, ways } = await m.source('crm'); return [state, ...ways.map((way) => way.state)] }
    const { admin } = m.w.t
    expect(await states()).toEqual(['ready', 'ready', 'ready'])
    await m.change(connection, { isPaused: true })
    expect(await states()).toEqual(['partly', 'paused', 'ready'])
    await m.tells(house, 'crm-prod', CRM, { area: 'sales', state: 'failing' })
    expect(await states()).toEqual(['not_ready', 'paused', 'failing'])
    await admin`update data_connections set is_paused = false, check_id = null, check_until = null, proof = ${JSON.stringify({ at: new Date().toISOString(), onlyReads: false, version: null, warnings: [], steps: [{ name: 'reach', state: 'no', code: 'not_reachable', message: 'x' }] })}::text::jsonb where id = ${connection}`
    expect((await states())[1]).toBe('failing')
    await m.x.flag(false)
    expect((await states())[1]).toBe('off')
    await m.x.flag(true)
    await m.tells(house, 'crm-prod', CRM, { area: 'sales', state: 'ready' })
    await admin`update studio_runtimes set last_seen_at = ${new Date(m.now().getTime() - 3 * 86_400_000)} where id = ${house}`
    expect((await states())[2]).toBe('silent')
    await admin`update studio_runtimes set last_seen_at = ${m.now()} where id = ${house}`
    await admin`delete from studio_runtime_sources where runtime_id = ${house} and name = 'crm-prod'`
    expect((await states())[2]).toBe('gone')
    await admin`delete from studio_runtime_source_areas where runtime_id = ${house} and area = 'sales'`
    expect((await states())[2]).toBe('off')
    await admin`delete from studio_runtimes where id = ${house}`
    expect((await states())[2]).toBe('gone')
    await m.call(m.P.admin, 'DELETE', m.at(connection), undefined, 200)
    expect(await states()).toEqual(['not_ready', 'gone', 'gone'])
    // whoever could ask it does not see it any more, and nothing else broke
    expect((await m.list(m.P.editor)).items).toEqual([])
    expect((await m.call(m.P.admin, 'GET', m.sourcesAt('crm/tables'), undefined, 200))).toMatchObject({ items: [], readAt: null })
  })

  test('that it is asked over a relay is said to who looks after the databases, and to nobody else', async () => {
    const id = await m.connect('ERP', ERP)
    const overRelay = async (who = m.P.admin) => [(await m.source('erp', who)).ways[0]!.overRelay, (await m.list(who)).items[0]!.ways[0]!.overRelay]
    expect(await overRelay()).toEqual([false, false])
    await m.w.t.admin`update data_connections set relay_system_id = ${Bun.randomUUIDv7()}, relay_digest = ${'d'.repeat(43)} where id = ${id}`
    expect(await overRelay()).toEqual([true, true])
    expect(await overRelay(m.P.editor)).toEqual([false, false])
  })

  test('a database that stops to answer is looked at again by the next question, so the source says it within a minute', async () => {
    const made = await m.connected(shop.body({ name: 'Shop' }))
    expect(await m.source('shop')).toMatchObject({ state: 'ready', ways: [{ state: 'ready' }] })
    await shop.admin.query(`alter role ${shop.reader} nologin`)
    try {
      m.x.env.sessions.forget(m.A, made.id)
      // also when it was looked at a moment ago, and was there then
      m.w.clock.now += 10_000
      expect((await m.ask(made.id, 'select count(*) as n from sales.orders')).reason).toBe('sign_in')
      expect((await m.get(made.id)).isChecking).toBe(true)
      // the list says it at once, and not only when the check is through, which waits for the next try
      expect(await m.source('shop')).toMatchObject({ state: 'not_ready', ways: [{ state: 'failing', share: { away: { since: expect.any(String) } } }] })
      // once, however many ask
      expect((await m.ask(made.id, 'select count(*) as n from sales.orders')).state).not.toBe('ok')
      await m.x.halfAMinute()
      expect(await m.work()).toBe(1)
      expect(await m.source('shop')).toMatchObject({ state: 'not_ready', ways: [{ state: 'failing' }] })
      expect((await m.ask(made.id, 'select count(*) as n from sales.orders')).state).not.toBe('ok')
      expect(await m.work()).toBe(0)
    } finally {
      await shop.admin.query(`alter role ${shop.reader} login`)
    }
  })

  test('and when it did not answer for a while and does again, the first question that gets through says it', async () => {
    const made = await m.connected(shop.body({ name: 'Shop' }))
    const before = m.now().toISOString()
    await m.w.t.admin`update data_connections set proof = ${JSON.stringify({ at: before, onlyReads: false, version: null, warnings: [], steps: [{ name: 'reach', state: 'no', code: 'not_reachable', message: 'x' }] })}::text::jsonb where id = ${made.id}`
    expect((await m.source('shop')).state).toBe('not_ready')
    m.w.clock.now += 10_000
    expect((await m.ask(made.id, 'select count(*) as n from sales.orders')).state).toBe('ok')
    expect(await m.work()).toBe(1)
    expect((await m.source('shop')).state).toBe('ready')
  })

  test('a source goes only when nothing stands on it, and its key is never given again', async () => {
    const connection = await m.connect('CRM', CRM)
    const refused = async () => (await m.api.call(m.P.admin, 'DELETE', m.sourcesAt('crm'))).body.error?.details
    expect(await refused()).toEqual({ reason: 'of_cowork' })
    await m.call(m.P.admin, 'DELETE', m.at(connection), undefined, 200)
    m.env.countEntries = (_tx, keys) => Promise.resolve(new Map(keys.map((key) => [key, 3])))
    expect((await m.source('crm')).entries).toBe(3)
    expect(await refused()).toEqual({ reason: 'has_entries', entries: 3 })
    m.env.countEntries = null
    await m.call(m.P.admin, 'DELETE', m.sourcesAt('crm'), undefined, 200)
    await m.connect('CRM', CRM)
    expect((await m.list()).items.map(({ key }) => key)).toEqual(['crm-2'])
  })
})

describe('what is in a source', () => {
  test('tables, columns, keys and references as Cowork read them, and of what is hidden only what a question sees', async () => {
    await shop.admin.query('alter table sales.orders add constraint orders_customer foreign key (customer_id) references sales.customers (id); create table hr.notes (id int primary key, person int references hr.people (id)); create table sales.reviews (id int primary key, person int references hr.people (id)); grant select on hr.notes, sales.reviews to public')
    await m.connected(shop.body({ name: 'Shop' }), { seen: { schemas: ['sales'], tables: [] }, hidden: [{ schema: 'sales', table: 'customers', column: 'email', shown: 'whether' }] })
    const table = async (name: string, who = m.P.editor, schema = 'sales') => (await m.api.call(who, 'GET', m.sourcesAt(`shop/table?schema=${schema}&name=${name}`))).body.table
    expect(await table('orders')).toMatchObject({ kind: 'table', about: 'One row for each order. Paid ones have a date.', primaryKey: ['id'], references: [{ columns: ['customer_id'], to: { schema: 'sales', name: 'customers' }, toColumns: ['id'] }] })
    expect((await table('customers')).columns.map(({ name, shown }: { name: string; shown: string }) => `${name} ${shown}`)).toEqual(expect.arrayContaining(['name all', 'email whether']))
    // where it leads is not for a member: that table was not chosen
    expect([(await table('reviews')).references, (await table('reviews', m.P.admin)).references]).toEqual([[], [{ columns: ['person'], to: { schema: 'hr', name: 'people' }, toColumns: ['id'] }]])
    expect([await table('people', m.P.editor, 'hr'), (await table('people', m.P.admin, 'hr')).state]).toEqual([undefined, 'not_chosen'])
    const page = await m.call(m.P.editor, 'GET', m.sourcesAt('shop/tables'), undefined, 200)
    expect([page.schemas.map(({ name }: { name: string }) => name), page.items.every(({ schema }: { schema: string }) => schema === 'sales')]).toEqual([['sales'], true])
    await shop.admin.query('drop table hr.notes, sales.reviews; alter table sales.orders drop constraint orders_customer')
  })

  test('of a table of which each person sees only their own rows, nobody but who looks after it hears how many there are', async () => {
    const all = (name: string) => ({ schema: 'sales', name, sees: 'all', column: null, is: null, field: null }) as const
    await m.connected(shop.body({ name: 'Shop' }), { seen: { schemas: ['sales'], tables: [] }, rows: { by: 'column', tables: [all('orders'), { schema: 'sales', name: 'customers', sees: 'own', column: 'city', is: 'field', field: 'city' }] } })
    const rowsOf = async (who: typeof m.P.editor) => {
      const { items } = await m.call(who, 'GET', m.sourcesAt('shop/tables'), undefined, 200)
      const one = (await m.api.call(who, 'GET', m.sourcesAt('shop/table?schema=sales&name=customers'))).body.table
      // a view for which nobody has said whose rows it has is not named to them
      return [items.map(({ name, rows }: { name: string; rows: number | null }) => `${name} ${rows === null ? 'not said' : rows > 0}`), one.rows === null, one.columns.length > 0]
    }
    expect(await rowsOf(m.P.editor)).toEqual([['customers not said', 'orders true'], true, true])
    const [forManagers, isNotSaid] = await rowsOf(m.P.admin)
    expect([forManagers, isNotSaid]).toEqual([expect.arrayContaining(['customers true', 'orders true']), false])
    expect((await m.api.call(m.P.editor, 'GET', m.sourcesAt('shop/table?schema=sales&name=contact_list'))).status).toBe(404)
  })

  test('of a Runtime, when Cowork has no way there, and of Cowork as soon as it has one', async () => {
    const house = await m.runtime('House')
    const told = await m.tells(house, 'mes', CRM, { tables: [
      { name: 'machines', rows: 40, about: 'Every machine', columns: [{ name: 'id', type: 'int', about: null }, { name: 'hall', type: 'varchar(20)', about: 'Where it stands' }], primaryKey: ['id'], references: [] },
      { name: 'loads', kind: 'view', columns: [{ name: 'machine', type: 'int', about: null }] },
    ] })
    await m.call(m.P.admin, 'POST', m.sourcesAt(), { name: 'Machines', ways: [told] }, 201)
    const { items, schemas, readAt } = await m.call(m.P.admin, 'GET', m.sourcesAt('machines/tables'), undefined, 200)
    expect([items, schemas, readAt]).toMatchObject([[{ schema: 'dbo', name: 'loads', kind: 'view', columns: 1 }, { schema: 'dbo', name: 'machines', rows: 40, columns: 2, about: 'Every machine' }], [{ name: 'dbo', tables: 2 }], m.now().toISOString()])
    expect((await m.call(m.P.admin, 'GET', m.sourcesAt('machines/table?schema=dbo&name=machines'), undefined, 200)).table).toMatchObject({ primaryKey: ['id'], references: [], columns: [{ name: 'id', shown: 'all' }, { name: 'hall', about: 'Where it stands' }] })
    await m.connect('MES', CRM)
    await m.call(m.P.admin, 'POST', m.sourcesAt('machines/join'), { expectedVersion: 1, with: (await m.found())[0]!.side }, 200)
    expect((await m.call(m.P.editor, 'GET', m.sourcesAt('machines/tables'), undefined, 200)).items.map(({ name }: { name: string }) => name)).toEqual(['orders'])
  })

  test('a name whose small letters the database and JavaScript write in two ways is there once, and so is what stands beside it', async () => {
    const house = await m.runtime('House')
    const names = ['İNSAN', 'ISIK', 'IZGARA', 'ΟΔΟΣ', 'ΟΔΟΣ 2', 'ΟΔΟΤ', 'ÄRZTE', 'Zoo']
    for (const [n, name] of names.entries()) await m.call(m.P.admin, 'POST', m.sourcesAt(), { name, ways: [await m.tells(house, `db-${n}`, place(`db-${n}.${NETWORK}`, 'x'))] }, 201)
    const shown: string[] = []
    for (let cursor: string | null = ''; cursor !== null && shown.length <= 2 * names.length; ) {
      const page: Awaited<ReturnType<typeof m.list>> = await m.list(m.P.admin, `limit=1${cursor && `&cursor=${cursor}`}`)
      shown.push(...page.items.map(({ name }) => name))
      cursor = page.nextCursor
    }
    expect(shown.sort()).toEqual([...names].sort())
  })

  test('300 sources, one with 10,000 tables: pages, a search, and an answer in time', async () => {
    const house = await m.runtime('House')
    const tables = Array.from({ length: 10_000 }, (_, n) => ({ schema: `s${n % 20}`, name: `table_${String(n).padStart(5, '0')}`, columns: [{ name: 'id', type: 'int', about: null }] }))
    const big = await m.tells(house, 'big', place(`big.${NETWORK}`, 'big'), { tables })
    const sides = [big]
    for (let n = 1; n < 300; n++) sides.push(await m.tells(house, `db-${n}`, place(`db-${n}.${NETWORK}`, 'x')))
    const timed = async <T>(run: () => Promise<T>): Promise<[T, number]> => { const begun = performance.now(); return [await run(), performance.now() - begun] }
    const [found, foundMs] = await timed(() => m.call(m.P.admin, 'GET', m.sourcesAt('found'), undefined, 200))
    expect([found.items.length, found.total]).toEqual([200, 300])
    await m.call(m.P.admin, 'POST', m.sourcesAt('take-in'), { ways: sides.slice(0, 200) }, 200)
    await m.call(m.P.admin, 'POST', m.sourcesAt('take-in'), { ways: sides.slice(200) }, 200)
    const keys: string[] = []
    let slowest = 0
    for (let cursor: string | null = null, pages = 0; pages === 0 || cursor !== null; pages++) {
      const [page, ms]: [Awaited<ReturnType<typeof m.list>>, number] = await timed(() => m.list(m.P.admin, `limit=100${cursor ? `&cursor=${cursor}` : ''}`))
      keys.push(...page.items.map(({ key }) => key))
      cursor = page.nextCursor
      slowest = Math.max(slowest, ms)
      expect(page.total).toBe(300)
    }
    expect([keys.length, new Set(keys).size]).toEqual([300, 300])
    expect((await m.list(m.P.admin, 'query=db-29')).items.map(({ name }) => name)).toEqual(['db-29', 'db-290', 'db-291', 'db-292', 'db-293', 'db-294', 'db-295', 'db-296', 'db-297', 'db-298', 'db-299'])
    const [page, tablesMs] = await timed(() => m.call(m.P.admin, 'GET', m.sourcesAt('big/tables?limit=50&schema=s3&query=table_0'), undefined, 200))
    expect([page.items.length, page.items[0].name, page.schemas.length, page.nextCursor !== null]).toEqual([50, 'table_00003', 20, true])
    expect((await m.source('big')).tables).toBe(10_000)
    expect(Math.max(slowest, foundMs, tablesMs)).toBeLessThan(1_500)
    console.log(`300 sources: a page in ${Math.round(slowest)} ms, what waits in ${Math.round(foundMs)} ms, tables in ${Math.round(tablesMs)} ms`)
  })
})

describe('changes', () => {
  test('name, sentence, and who is responsible, on the version that somebody saw', async () => {
    await m.connect('CRM', CRM)
    const patch = (body: object, who = m.P.admin) => m.api.call(who, 'PATCH', m.sourcesAt('crm'), body)
    const name = 'Kunden & „Angebote“ <b>größer</b> 🏭 العملاء'.padEnd(200, 'x')
    const changed = await patch({ expectedVersion: 1, name, about: 'Everything about customers', ownerId: m.P.editor.userId })
    expect([changed.status, changed.body.source]).toMatchObject([200, { key: 'crm', name, about: 'Everything about customers', owner: { id: m.P.editor.userId }, version: 2 }])
    const late = await patch({ expectedVersion: 1, name: 'Late' }, m.P.owner)
    expect([late.status, late.body.error.details]).toEqual([409, { reason: 'version_conflict', currentVersion: 2 }])
    expect((await patch({ expectedVersion: 2, name })).body.source.version).toBe(2)
    await m.connect('Second', place(`second.${NETWORK}`, 'x'))
    expect((await patch({ expectedVersion: 2, name: 'SECOND' })).body.error.details.reason).toBe('name_taken')
    for (const ownerId of [m.P.viewer.userId, m.outsider.userId]) expect((await patch({ expectedVersion: 2, ownerId })).status).toBe(400)
    expect((await patch({ expectedVersion: 2, ownerId: null })).body.source.owner).toBeNull()
  })

  test('every change stands in the audit log with who did it, and never with an address', async () => {
    const before = (await m.audits()).length
    await m.connect('ERP', ERP)
    const house = await m.runtime('House')
    const told = await m.tells(house, 'erp-prod', ERP)
    await m.join('erp', told)
    await m.separate('erp', ({ kind }) => kind === 'runtime')
    await m.call(m.P.owner, 'POST', m.sourcesAt('apart'), { one: { kind: 'source', key: 'erp' }, other: told }, 200)
    await m.call(m.P.admin, 'PATCH', m.sourcesAt('erp'), { expectedVersion: (await m.source('erp')).version, about: 'New' }, 200)
    await m.call(m.P.admin, 'POST', m.sourcesAt(), { name: 'Other', ways: [told] }, 201)
    await m.call(m.P.admin, 'DELETE', m.sourcesAt('other'), undefined, 200)
    const rows = (await m.audits()).slice(before)
    expect(rows.map(({ action, details }) => [action.slice('company_source.'.length), details])).toEqual([
      ['created', { source: 'erp', ways: ['cowork'] }], ['joined', { source: 'erp', with: null, ways: ['runtime'] }], ['separated', { source: 'erp', back: null, ways: ['runtime'] }], ['kept_apart', { one: 'erp', other: 'runtime' }],
      ['changed', { source: 'erp', fields: ['about'] }], ['created', { source: 'other', ways: ['runtime'] }], ['deleted', { source: 'other', ways: ['runtime'] }],
    ])
    expect(rows.every(({ actor, who }) => actor === 'user' && (who === m.P.admin.userId || who === m.P.owner.userId))).toBe(true)
    // what the platform took in by itself is its own word
    await m.w.t.admin`delete from company_sources where org_id = ${m.A}`
    await m.lookWhatIsNew()
    expect((await m.audits()).at(-1)).toMatchObject({ action: 'company_source.created', actor: 'system', who: null })
  })

  test('the same twice at the same moment, over two copies of the service: one result', async () => {
    const house = await m.runtime('House')
    const told = await m.tells(house, 'erp-prod', ERP)
    const { app } = m.makeApp()
    const both = (method: string, path: string, body: unknown) => Promise.all([m.api, app, m.api, app].map((copy) => copy.call(m.P.admin, method, path, body)))
    const statuses = (all: ReadonlyArray<{ status: number }>) => all.map(({ status }) => status).sort()
    expect(statuses(await both('POST', m.sourcesAt(), { name: 'ERP', ways: [told] }))).toEqual([201, 409, 409, 409])
    const second = await m.tells(house, 'erp-second', ERP)
    expect(statuses(await both('POST', m.sourcesAt('erp/join'), { expectedVersion: 1, with: second }))).toEqual([200, 409, 409, 409])
    const way = (await m.source('erp')).ways.find(({ name }) => name === 'erp-second')!.id
    expect(statuses(await both('POST', m.sourcesAt('erp/separate'), { expectedVersion: 2, wayId: way }))).toEqual([200, 409, 409, 409])
    expect(statuses(await both('PATCH', m.sourcesAt('erp'), { expectedVersion: 3, about: 'One of us' }))).toEqual([200, 409, 409, 409])
    await m.mapFlag(false)
    for (let n = 0; n < 5; n++) await m.connect(`Old ${n}`, place(`old-${n}.${NETWORK}`, 'x'))
    await m.mapFlag(true)
    expect((await Promise.all([m.lookWhatIsNew(), m.lookWhatIsNew(), m.lookWhatIsNew()])).reduce((sum, n) => sum + n, 0)).toBe(5)
    expect((await m.list()).total).toBe(6)
    expect(statuses(await both('DELETE', m.sourcesAt('erp'), undefined))).toEqual([200, 404, 404, 404])
  })

  test('a wrong body, an unknown field and a wrong address are said, with the field', async () => {
    await m.connect('CRM', CRM)
    const cases: Array<[string, string, unknown, string]> = [
      ['POST', '', {}, 'body.name'], ['POST', '', { name: ' ', ways: [] }, 'body.name'], ['POST', '', { name: 'a\nb', ways: [] }, 'body.name'], ['POST', '', { name: 'a\u202eb', ways: [] }, 'body.name'], ['POST', '', { name: 'x'.repeat(201), ways: [] }, 'body.name'],
      ['POST', '', { name: 'x', ways: [] }, 'body.ways'], ['POST', '', { name: 'x', ways: [{ kind: 'cowork' }] }, 'body.ways.0.connectionId'], ['POST', '', { name: 'x', ways: [{ kind: 'cowork', connectionId: Bun.randomUUIDv7() }], host: 'x' }, 'body.host'],
      ['POST', '', { name: 'x', ways: [{ kind: 'cowork', connectionId: Bun.randomUUIDv7() }] }, 'body.ways.0'], ['POST', 'take-in', { ways: [] }, 'body.ways'], ['POST', 'apart', { one: { kind: 'source', key: 'crm' } }, 'body.other'],
      ['PATCH', 'crm', { name: 'x' }, 'body.expectedVersion'], ['PATCH', 'crm', { expectedVersion: 1, system: 'oracle' }, 'body.system'], ['PATCH', 'crm', { expectedVersion: 1, audience: { of: 'nobody' } }, 'body.audience.of'],
      ['POST', 'crm/join', { expectedVersion: 1, with: { kind: 'house' } }, 'body.with.kind'], ['POST', 'crm/separate', { expectedVersion: 1, wayId: Bun.randomUUIDv7() }, 'body.wayId'], ['GET', '?cursor=nothing', undefined, 'query.cursor'], ['GET', '?limit=0', undefined, 'query.limit'],
      ['GET', 'crm/tables?cursor=x', undefined, 'query.cursor'], ['GET', 'crm/table?schema=x', undefined, 'query.name'], ['GET', 'CRM', undefined, 'params.source'],
    ]
    for (const [method, path, body, field] of cases) {
      const url = path.startsWith('?') ? `${m.sourcesAt()}${path}` : m.sourcesAt(path)
      const res = await m.api.call(m.P.admin, method, url, body)
      expect([method, path, JSON.stringify(body)?.slice(0, 80), res.status, res.body.error?.details?.[0]?.path]).toEqual([method, path, JSON.stringify(body)?.slice(0, 80), 400, field])
    }
  })

  test('nothing that came out of a route, a log line or the audit log holds an address or an account', async () => {
    await m.connect('ERP', ERP)
    const house = await m.runtime('House')
    await m.tells(house, 'erp-prod', ERP)
    await m.list()
    await m.found()
    expect(m.answers.length).toBeGreaterThan(300)
    const audit = ((await m.w.t.admin`select row_to_json(a)::text as t from audit_events a where action like 'company_source.%'`) as Array<{ t: string }>).map(({ t }) => t)
    const logs = m.api.logs().map((line) => JSON.stringify(line))
    const marks = ((await m.w.t.admin`select unnest(marks_exact || marks_short) as mark from studio_runtime_sources`) as Array<{ mark: string }>).map(({ mark }) => mark)
    expect([audit.length > 10, logs.length > 10, marks.length > 0]).toEqual([true, true, true])
    for (const [name, texts] of Object.entries({ answers: m.answers, audit, logs })) {
      for (const word of [NETWORK, USER, 'made-up', ...marks]) expect([name, word, texts.filter((text) => text.includes(word)).slice(0, 2)]).toEqual([name, word, []])
    }
  })
})
