/** The people and the access keys of an area where thousands work: whoever looks for one of them finds them, page by page or by name (#1581). */
import { addAccessKey, giveRole, putPerson, revokeAccessKey, takeEveryRole } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let program: Program
let dora: TestCaller
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ parts: () => [] })
  dora = await addPerson(program, 'Dora', { finance: ['administrator'], sales: ['administrator'] })
}, 30_000)
afterAll(() => t?.drop())

const get = (path: string, area = 'finance', caller = dora) => call(program, caller, 'GET', `/api/v1/areas/${area}${path}`)

/** Every page of a list, from the first to the last. */
async function pagesOf<T>(list: 'people' | 'access-keys', query: string, area = 'finance'): Promise<T[][]> {
  const pages: T[][] = []
  for (let next = ''; ; ) {
    const { status, body } = await get(`/${list}?${query}${next}`, area)
    expect(status).toBe(200)
    pages.push(list === 'people' ? body.people : body.keys)
    expect(body.more).toBe(body.next !== null)
    if (body.next === null) return pages
    next = `&${list === 'people' ? 'after' : 'before'}=${encodeURIComponent(body.next)}`
  }
}

describe('people', () => {
  type Row = { id: string; name: string }
  /** Several have the same name, in other letters too. */
  const NAMES = ['ada', 'Ada', 'ADA', 'Ben 100%', 'Ben_1', 'Änne', 'Zoë مرحبا', "O'Hara", 'Dora']
  const add = async (id: string, name: string, roles: string[], area = 'finance', email: string | null = `${id}@acme.test`) => {
    await program.runtime.store.asAdministrator((tx) => putPerson(tx, { id, issuer: 'test', subject: id, email, name, at: new Date() }))
    await program.runtime.store.inArea(area, async (tx) => {
      for (const role of roles) await giveRole(tx, { personId: id, role, by: 'test', at: new Date() })
    })
  }
  beforeAll(async () => {
    for (const [i, name] of NAMES.slice(0, -1).entries()) await add(`p-${i}`, name, i % 2 === 0 ? ['approver', 'operator'] : ['finance-lead'], 'finance', i === 5 ? null : `P-${i}@Acme.test`)
    await add('p-sales', 'Ada of sales', ['approver'], 'sales')
  })
  const idsOf = (pages: Row[][]) => pages.map((page) => page.map(({ id }) => (id === dora.id ? 'dora' : id)))

  test('page after page has everybody once, by name in any letters', async () => {
    // as before, for whoever asks without a page. Where a name such as "Änne" stands, the database decides
    const [all, ...more] = idsOf(await pagesOf<Row>('people', ''))
    expect(more).toEqual([])
    expect(all!.toSorted()).toEqual(['dora', 'p-0', 'p-1', 'p-2', 'p-3', 'p-4', 'p-5', 'p-6', 'p-7'])
    expect(all!.filter((id) => ['p-0', 'p-1', 'p-2', 'dora', 'p-6'].includes(id))).toEqual(['p-0', 'p-1', 'p-2', 'dora', 'p-6'])
    for (const [limit, sizes] of [[1, Array(9).fill(1)], [2, [2, 2, 2, 2, 1]], [3, [3, 3, 3]]] as const) {
      const pages = idsOf(await pagesOf<Row>('people', `limit=${limit}`))
      expect(pages.map(({ length }) => length)).toEqual([...sizes])
      expect(pages.flat()).toEqual(all!)
    }
  })

  test('whoever stood last on a page loses their roles, and the page after it stays the same', async () => {
    const after = async () => ((await get('/people?limit=2&after=p-1')).body.people as Row[]).map(({ id }) => id)
    const before = await after()
    expect(before).toEqual(['p-2', expect.any(String)])
    await program.runtime.store.inArea('finance', (tx) => takeEveryRole(tx, 'p-1'))
    expect(await after()).toEqual(before)
    await add('p-1', NAMES[1]!, ['finance-lead'], 'finance', 'P-1@Acme.test')
    // somebody who was never there: nobody comes after them
    expect((await get('/people?after=nobody')).body).toEqual({ people: [], more: false, next: null })
  })

  test('a part of the name or of the address finds them, and no sign means anything but itself', async () => {
    const find = async (search: string, more = '') => idsOf(await pagesOf<Row>('people', `search=${encodeURIComponent(search)}${more}`)).flat()
    expect(await find('ADA')).toEqual(['p-0', 'p-1', 'p-2'])
    expect(await find('ada', '&limit=1')).toEqual(['p-0', 'p-1', 'p-2'])
    expect(await find(' äNNe ')).toEqual(['p-5'])
    // a directory that writes "Ä" in two signs, as a Mac does, and somebody without that letter on their keyboard
    for (const form of ['NFC', 'NFD']) {
      await t.owner`update people set name = ${NAMES[5]!.normalize(form)} where id = 'p-5'`
      for (const typed of ['änne', 'a\u0308nne', 'ANNE']) expect([form, typed, await find(typed)]).toEqual([form, typed, ['p-5']])
    }
    await t.owner`update people set name = ${NAMES[5]!} where id = 'p-5'`
    expect(await find('مرحبا')).toEqual(['p-6'])
    expect(await find("o'h")).toEqual(['p-7'])
    expect(await find('p-3@ACME')).toEqual(['p-3'])
    // one has no address
    expect((await find('acme.test')).toSorted()).toEqual(['dora', 'p-0', 'p-1', 'p-2', 'p-3', 'p-4', 'p-6', 'p-7'])
    for (const [sign, found] of [['%', ['p-3']], ['_', ['p-4']], ['\\', []], ['*', []]] as const) expect([sign, await find(sign)]).toEqual([sign, [...found]])
    expect(await find('ada', '&role=finance-lead')).toEqual(['p-1'])
    expect(await find('sales')).toEqual([])
  })

  test('one role alone, page after page, with all roles of each', async () => {
    const pages = await pagesOf<Row & { roles: Array<{ role: string }> }>('people', 'role=approver&limit=2')
    expect(idsOf(pages)).toEqual([['p-0', 'p-2'], ['p-4', 'p-6']])
    expect(pages[0]![0]!.roles.map(({ role }) => role)).toEqual(['approver', 'operator'])
  })

  test('who is gone is on no page, and what nobody can mean is refused', async () => {
    await program.runtime.store.asAdministrator((tx) => putPerson(tx, { id: 'p-new', issuer: 'test', subject: 'p-new', email: null, name: 'Ada who never had a role', at: new Date() }))
    expect(idsOf(await pagesOf<Row>('people', 'search=ada')).flat()).toEqual(['p-0', 'p-1', 'p-2'])
    for (const query of ['limit=0', 'limit=501', 'limit=x', 'search=', 'search=%20', 'search=%00', 'after=', 'role=A%20B']) expect([query, (await get(`/people?${query}`)).status]).toEqual([query, 400])
  })

  test('two thousand people: the last one is found by name and by going on', async () => {
    await t.owner`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) select 'many-' || n, 'test', 'many-' || n, 'many-' || n || '@acme.test', 'Many ' || lpad(n::text, 4, '0'), now(), now() from generate_series(1, 2000) n`
    await t.owner`insert into area_roles (area_id, person_id, role, source, given_by, given_at) select 'sales', 'many-' || n, 'operator', 'hand', 'test', now() from generate_series(1, 2000) n`
    const all = (await pagesOf<Row>('people', '', 'sales')).flat()
    expect(all).toHaveLength(2002)
    expect(new Set(all.map(({ id }) => id)).size).toBe(2002)
    expect((await get('/people?search=many%202000', 'sales')).body.people).toMatchObject([{ id: 'many-2000' }])
  })
})

describe('access keys', () => {
  type Row = { id: string; name: string }
  const DAY = 86_400_000
  const now = Date.now()
  beforeAll(async () => {
    await program.runtime.store.inArea('finance', async (tx) => {
      const add = (n: number, name: string, endsIn: number, at = now - 10 * DAY + n) => addAccessKey(tx, { id: `k-${n}`, name, hash: `hash-${n}`, start: `nxo_${n}`, role: 'operator', by: dora.id, at: new Date(at), endsAt: new Date(now + endsIn * DAY) })
      await add(1, 'Shop 100%', 30)
      await add(2, 'Build server', -1)
      await add(3, 'shop_of_tests', 30)
      // made in the same moment
      await add(4, 'Büro', 30, now - DAY)
      await add(5, 'Import', 30, now - DAY)
      await revokeAccessKey(tx, 'k-3', { by: dora.id, at: new Date(now) })
    })
    await addKey(program, 'sales', 'operator')
  })
  const idsOf = (pages: Row[][]) => pages.map((page) => page.map(({ id }) => id))

  test('page after page has each key once, the newest first', async () => {
    expect(idsOf(await pagesOf<Row>('access-keys', 'limit=2'))).toEqual([['k-5', 'k-4'], ['k-3', 'k-2'], ['k-1']])
    expect(idsOf(await pagesOf<Row>('access-keys', 'limit=1'))).toHaveLength(5)
    expect(idsOf(await pagesOf<Row>('access-keys', ''))).toEqual([['k-5', 'k-4', 'k-3', 'k-2', 'k-1']])
  })

  test('those that still work, and a search by a part of the name or the beginning of the key', async () => {
    const find = async (query: string) => idsOf(await pagesOf<Row>('access-keys', query)).flat()
    expect(await find('only=working')).toEqual(['k-5', 'k-4', 'k-1'])
    expect(await find('only=working&limit=1')).toEqual(['k-5', 'k-4', 'k-1'])
    expect(await find('search=SHOP')).toEqual(['k-3', 'k-1'])
    expect(await find('search=SHOP&only=working')).toEqual(['k-1'])
    expect(await find('search=b%C3%9Cro')).toEqual(['k-4'])
    expect(await find(`search=${encodeURIComponent('bu\u0308ro')}`)).toEqual(['k-4'])
    expect(await find('search=BURO')).toEqual(['k-4'])
    expect(await find('search=nxo_4')).toEqual(['k-4'])
    expect(await find('search=xo_4')).toEqual([])
    expect(await find('search=%25')).toEqual(['k-1'])
    expect(await find('search=operator')).toEqual([])
    for (const query of ['only=ended', 'limit=0', 'limit=501', 'before=x', 'before=2026-01-01T00:00:00Z', 'search=']) expect([query, (await get(`/access-keys?${query}`)).status]).toEqual([query, 400])
  })
})

test('the runs that ended within some hours, however long ago they began', async () => {
  for (const [query, status] of [['endedWithinHours=24', 200], ['endedWithinHours=168&state=failed,overdue&search=x', 200], ['endedWithinHours=0', 400], ['endedWithinHours=169', 400], ['endedWithinHours=1.5', 400]] as const) expect([query, (await get(`/runs?${query}`)).status]).toEqual([query, status])
})
