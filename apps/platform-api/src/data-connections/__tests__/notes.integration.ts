/** WIS-5 (#2367): the notes on tables and words: who writes, changes and takes over, what an agent proposes and gets, and what is in the audit log and in the exports. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type DataConnection, DATA_NOTE_LIMITS, type DataNote, type DataNoteAbout } from '@nexgile/platform-client'
import { RunnerData, RunnerDataLine, RunnerDataProposed } from '@nexgile/platform-client/internal'
import { addMember, type Person } from '../../../test/helpers/two-orgs.ts'
import { type DataWorld, dataWorld, openShop } from './data-world.ts'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let sales: DataConnection
let board: DataConnection
let own: string
/** Another Editor, who is not in that workspace. */
let colleague: Person
const GONE = '0190a0a0-0000-7000-8000-00000000dead'
beforeAll(async () => {
  [x, shop] = await Promise.all([dataWorld(), openShop()])
  sales = await x.connected(shop.body({ name: 'sales' }), { seen: { schemas: ['sales'], tables: [] } })
  board = await x.connected(shop.body({ name: 'board room' }), { seen: { schemas: ['hr'], tables: [] }, audience: { of: 'people', people: [x.P.owner.userId] } })
  own = await x.workspace()
  colleague = await x.w.signIn('colleague@a.test')
  await addMember(x.w, x.A, colleague, 'editor')
}, 120_000)
afterAll(async () => {
  await x?.close()
  await shop?.close()
}, 60_000)

const ORDERS = { schema: 'sales', table: 'orders' }
const at = (id = '', connection = sales.id) => `${x.at(connection)}/notes${id && `/${id}`}`
const all = async (who: Person = x.P.editor, query = '', connection = sales.id) => (await x.call(who, 'GET', `${at('', connection)}?${query}`, undefined, 200)) as { items: DataNote[]; nextCursor: string | null; kept: number; proposed: number }
const add = async (about: DataNoteAbout, note: string, who: Person = x.P.editor): Promise<DataNote> => (await x.call(who, 'POST', at(), { about, note }, 201)).note
const status = async (who: Person, method: string, path: string, body?: unknown) => { const { status: code, body: said, text } = await x.api.call(who, method, path, body); return { code, said, text } }
const clear = () => x.w.t.admin`delete from data_notes`
const propose = async (body: object, { person = x.P.editor, workspace = own, orgId = x.A }: { person?: Person; workspace?: string; orgId?: string } = {}) => {
  const res = await x.runner(workspace, { orgId })('data/note', { personId: person.userId, sessionId: 'session-1', connection: 'sales', ...body })
  if (res.status !== 200) throw new Error(`data/note answered ${res.status} ${(await res.text()).slice(0, 500)}`)
  return RunnerDataProposed.parse(await res.json())
}
const given = async (body: object, person: Person = x.P.editor) => RunnerData.parse(await (await x.runner(own)('data', { personId: person.userId, connection: 'sales', ...body })).json()).notes

describe('people', () => {
  test('who may ask write notes, read them and change their own; who looks after the database changes all', async () => {
    await clear()
    const mine = await add(ORDERS, '  Use this one, never orders_old.  ')
    expect(mine).toEqual({
      id: mine.id, about: ORDERS, note: 'Use this one, never orders_old.', state: 'kept', person: { id: x.P.editor.userId, name: expect.any(String) }, isFromAgent: false, keptBy: null, isAway: false, others: 0, version: 1,
      createdAt: expect.any(String), updatedAt: expect.any(String), may: { change: true, keep: false },
    })
    const theirs = await add({ term: 'active customer' }, 'One with an order in the last 90 days.', x.P.admin)
    const { items, kept, proposed, nextCursor } = await all()
    expect([items.map(({ id, may }) => [id, may.change]), kept, proposed, nextCursor]).toEqual([[[theirs.id, false], [mine.id, true]], 2, 0, null])

    expect(await status(x.P.editor, 'PATCH', at(theirs.id), { expectedVersion: 1, note: 'Mine now' })).toMatchObject({ code: 403 })
    expect(await status(x.P.editor, 'DELETE', at(theirs.id))).toMatchObject({ code: 403 })
    const { note: changed } = await x.call(x.P.admin, 'PATCH', at(mine.id), { expectedVersion: 1, note: 'Use this one.' }, 200)
    expect([changed.note, changed.version, changed.person.id]).toEqual(['Use this one.', 2, x.P.editor.userId])
    // the page of the editor is behind
    expect(await status(x.P.editor, 'PATCH', at(mine.id), { expectedVersion: 1, note: 'Something else' })).toMatchObject({ code: 409, said: { error: { details: { reason: 'version_conflict', currentVersion: 2 } } } })
    // the same once more changes nothing
    expect((await x.call(x.P.editor, 'PATCH', at(mine.id), { expectedVersion: 2, note: 'Use this one.' }, 200)).note.version).toBe(2)
    const { note: moved } = await x.call(x.P.editor, 'PATCH', at(mine.id), { expectedVersion: 2, about: { term: 'order' } }, 200)
    expect(moved.about).toEqual({ term: 'order' })
    await x.call(x.P.editor, 'DELETE', at(mine.id), undefined, 200)
    expect((await status(x.P.editor, 'DELETE', at(mine.id))).code).toBe(404)
    expect((await all()).items.map(({ id }) => id)).toEqual([theirs.id])

    const audits = (await x.audits(sales.id)).filter(({ action }) => action.startsWith('data.note'))
    expect(audits.map(({ action, details }) => [action, details])).toEqual([
      ['data.note_added', { connection: 'sales', note: mine.id, about: 'table', from_agent: false }],
      ['data.note_added', { connection: 'sales', note: theirs.id, about: 'term', from_agent: false }],
      ['data.note_changed', { connection: 'sales', note: mine.id, fields: ['note'] }],
      ['data.note_changed', { connection: 'sales', note: mine.id, fields: ['about'] }],
      ['data.note_deleted', { connection: 'sales', note: mine.id, about: 'term', was: 'kept' }],
    ] as never)
    expect(JSON.stringify(audits)).not.toContain('90 days')
  })

  test('a Viewer, another organisation and somebody for whom it is not open get nothing', async () => {
    await clear()
    const note = await add(ORDERS, 'Made up')
    for (const [method, path, body] of [['GET', at(), undefined], ['POST', at(), { about: ORDERS, note: 'x' }], ['PATCH', at(note.id), { expectedVersion: 1, note: 'x' }], ['DELETE', at(note.id), undefined]] as const) {
      expect([method, (await status(x.P.viewer, method, path, body)).code]).toEqual([method, 403])
      expect([method, (await status(x.outsider, method, path, body)).code]).toEqual([method, 404])
      expect([method, (await status(x.P.editor, method, path.replace(sales.id, board.id), body)).code]).toEqual([method, 404])
    }
    // a note of another connection has no address here
    expect((await status(x.P.owner, 'PATCH', at(note.id, board.id), { expectedVersion: 1, note: 'x' })).code).toBe(404)
    expect((await status(x.P.owner, 'DELETE', at(GONE))).code).toBe(404)
    await x.flag(false)
    try {
      expect((await status(x.P.owner, 'GET', at())).said).toMatchObject({ error: { code: 'feature_disabled' } })
      expect((await status(x.P.owner, 'POST', at(), { about: ORDERS, note: 'x' })).said).toMatchObject({ error: { code: 'feature_disabled' } })
    } finally {
      await x.flag(true)
    }
    expect((await all()).items.map(({ note: text }) => text)).toEqual(['Made up'])
  })

  test('a note on a table that may not be seen is there for who looks after it, and for nobody else', async () => {
    await clear()
    const people = { schema: 'hr', table: 'people' }
    expect(await status(x.P.editor, 'POST', at(), { about: people, note: 'Everybody who works here.' })).toMatchObject({ code: 400, said: { error: { details: [{ path: 'body.about.table' }] } } })
    expect((await status(x.P.admin, 'POST', at(), { about: { schema: 'sales', table: 'orders_of_1998' }, note: 'x' })).code).toBe(400)
    const hidden = await add(people, 'Everybody who works here.', x.P.admin)
    expect(hidden.isAway).toBe(true)
    expect([(await all()).items, (await all()).kept]).toEqual([[], 0])
    expect((await status(x.P.editor, 'DELETE', at(hidden.id))).code).toBe(404)
    expect((await all(x.P.admin)).items.map(({ id }) => id)).toEqual([hidden.id])
    expect(await given({ what: 'notes', question: 'How many people work here?' })).toEqual({ items: [], isMore: false })
    expect(await given({ what: 'notes', question: 'How many people work here?' }, x.P.admin).then((notes) => notes?.items ?? [])).toEqual([])
  })

  test('each field is looked at', async () => {
    await clear()
    for (const [body, path] of [
      [{}, 'body.about'], [{ about: ORDERS }, 'body.note'], [{ about: ORDERS, note: '   ' }, 'body.note'], [{ about: ORDERS, note: 'x'.repeat(DATA_NOTE_LIMITS.noteChars + 1) }, 'body.note'],
      [{ about: ORDERS, note: 'two\nlines' }, 'body.note'], [{ about: ORDERS, note: 'a\u202Eb' }, 'body.note'], [{ about: { term: '' }, note: 'x' }, 'body.about'], [{ about: { term: 'x'.repeat(81) }, note: 'x' }, 'body.about'],
      [{ about: { ...ORDERS, term: 'both' }, note: 'x' }, 'body.about'], [{ about: ORDERS, note: 'x', state: 'proposed' }, 'body'],
    ] as Array<[object, string]>) {
      const { code, said, text } = await status(x.P.editor, 'POST', at(), body)
      expect([JSON.stringify(body).slice(0, 60), code, (said.error.details as Array<{ path: string }>).some((one) => one.path.startsWith(path))], text).toEqual([JSON.stringify(body).slice(0, 60), 400, true])
    }
    const strange = 'Größe <b>x</b> 🧮 שלום; drop table data_notes'
    expect((await add({ term: strange }, strange)).note).toBe(strange)
    expect((await all(x.P.editor, `query=${encodeURIComponent('🧮 GRÖSSE'.replace('SS', 'ß'))}`)).items).toHaveLength(1)
    expect((await all(x.P.editor, `query=${encodeURIComponent('100%_')}`)).items).toHaveLength(0)
  })

  test('two people write about the same: both notes stand beside each other, and each says so', async () => {
    await clear()
    const [one, two] = await Promise.all([add({ term: 'Active customer' }, 'An order in the last 90 days.'), add({ term: 'active  customer ' }, 'A sign-in in the last 30 days.', x.P.admin)])
    await add({ term: 'active' }, 'Something else')
    const { items } = await all()
    expect(items.map(({ id, others }) => [id, others]).slice(1).sort()).toEqual([[one.id, 1], [two.id, 1]].sort() as never)
    const notes = await given({ what: 'notes', question: 'How many active customers are there?' })
    expect(notes!.items.filter(({ about }) => about.toLowerCase() === 'active customer').map(({ note, fits, by }) => [note, fits, by !== null]).sort()).toEqual([['A sign-in in the last 30 days.', true, true], ['An order in the last 90 days.', true, true]])
  })

  test('1,000 of them come page by page, are searched, and none twice', async () => {
    await clear()
    await x.w.t.admin`
      insert into data_notes (org_id, id, connection_id, term, note, state, person_id, created_at, updated_at)
      select ${x.A}, gen_random_uuid(), ${sales.id}, 'word ' || (n / 3), 'Note ' || n, 'kept', ${x.P.editor.userId}, now(), now() from generate_series(1, 1000) n`
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page: Awaited<ReturnType<typeof all>> = await all(x.P.editor, `limit=90${cursor ? `&cursor=${cursor}` : ''}`)
      seen.push(...page.items.map(({ id }) => id))
      cursor = page.nextCursor
    } while (cursor)
    expect([seen.length, new Set(seen).size]).toEqual([1_000, 1_000])
    expect((await all(x.P.editor, 'query=note%20777')).items.map(({ note }) => note)).toEqual(['Note 777'])
    const notes = await given({ what: 'notes', question: 'What is word 100?' })
    expect([notes!.items.length, notes!.isMore, notes!.items.slice(0, 3).map(({ about, fits }) => [about, fits])]).toEqual([40, true, [['word 100', true], ['word 100', true], ['word 100', true]]])
    expect((await status(x.P.editor, 'GET', `${at()}?cursor=nonsense`)).code).toBe(400)
  })

  test('no more than the limit, also with two at the same moment', async () => {
    await clear()
    await x.w.t.admin`
      insert into data_notes (org_id, id, connection_id, term, note, state, person_id, created_at, updated_at)
      select ${x.A}, gen_random_uuid(), ${sales.id}, 'word', 'Note ' || n, 'kept', ${x.P.editor.userId}, now(), now() from generate_series(1, ${DATA_NOTE_LIMITS.notes - 1}) n`
    const codes = await Promise.all([1, 2, 3].map(async (n) => (await status(x.P.editor, 'POST', at(), { about: ORDERS, note: `More ${n}` })).code))
    expect(codes.sort()).toEqual([201, 422, 422])
    await clear()
  })
})

describe('an agent', () => {
  test('proposes a note, which nobody gets before a person took it over', async () => {
    await clear()
    expect(await propose({ about: { table: 'ORDERS' }, note: 'Test orders have the city "Nowhere".' })).toEqual({ result: 'proposed', state: 'proposed' })
    expect(await propose({ about: { table: 'sales.orders' }, note: 'test orders have the city "nowhere".' })).toEqual({ result: 'there', state: 'proposed' })
    expect(await given({ what: 'notes', question: 'How many orders?' })).toEqual({ items: [], isMore: false })
    const { items: [note], proposed, kept } = await all()
    expect([proposed, kept, note!.isFromAgent, note!.person.id, note!.keptBy, note!.may]).toEqual([1, 0, true, x.P.editor.userId, null, { change: true, keep: true }])
    // somebody else may take it over, in other words, but may not change it and leave it as it is
    expect((await all(colleague)).items[0]!.may).toEqual({ change: false, keep: true })
    expect((await status(colleague, 'PATCH', at(note!.id), { expectedVersion: 1, note: 'Other words' })).code).toBe(403)
    const { note: taken } = await x.call(colleague, 'PATCH', at(note!.id), { expectedVersion: 1, note: 'Orders of a test have the city "Nowhere".', keep: true }, 200)
    expect([taken.state, taken.note, taken.keptBy.id, taken.may]).toEqual(['kept', 'Orders of a test have the city "Nowhere".', colleague.userId, { change: false, keep: false }])
    const notes = await given({ what: 'notes', question: 'How many orders?' })
    expect(notes!.items).toEqual([{ id: note!.id, kind: 'table', about: 'sales.orders', note: 'Orders of a test have the city "Nowhere".', by: taken.keptBy.name, at: expect.any(String), fits: true }])
    expect((await x.audits(sales.id)).filter(({ details }) => (details as { note?: string }).note === note!.id).map(({ action, details }) => [action, details])).toEqual([
      ['data.note_added', { connection: 'sales', note: note!.id, about: 'table', from_agent: true }], ['data.note_changed', { connection: 'sales', note: note!.id, fields: ['note', 'kept'] }],
    ] as never)
  })

  test('is told why it could not, and everybody who could take one over can say no to it', async () => {
    await clear()
    expect((await propose({ about: { table: 'people' }, note: 'x' })).result).toBe('no_table')
    expect((await propose({ about: { table: 'nothing_like_it' }, note: 'x' })).result).toBe('no_table')
    expect((await propose({ connection: 'board room', about: { term: 'x' }, note: 'x' })).result).toBe('no_connection')
    expect((await propose({ about: { term: 'x' }, note: 'x' }, { person: x.P.viewer })).result).toBe('no_right')
    // not in this workspace, and a workspace of another organisation
    expect((await propose({ about: { term: 'x' }, note: 'x' }, { person: colleague })).result).toBe('no_right')
    expect((await propose({ about: { term: 'x' }, note: 'x' }, { orgId: x.c.orgB.id })).result).toMatch(/off|no_right/)
    expect((await all()).items).toEqual([])
    await propose({ about: { term: 'x' }, note: 'Wrong' })
    const { items: [note] } = await all(colleague)
    await x.call(colleague, 'DELETE', at(note!.id), undefined, 200)
    expect((await all()).items).toEqual([])
    await x.w.t.admin`
      insert into data_notes (org_id, id, connection_id, term, note, state, person_id, is_from_agent, created_at, updated_at)
      select ${x.A}, gen_random_uuid(), ${sales.id}, 'word', 'Note ' || n, 'proposed', ${x.P.editor.userId}, true, now(), now() from generate_series(1, ${DATA_NOTE_LIMITS.proposed}) n`
    expect((await propose({ about: { term: 'x' }, note: 'One more' })).result).toBe('full')
    await clear()
  })

  test('gets with a table its notes, and with an answer those on what was asked', async () => {
    await clear()
    await add(ORDERS, 'In euros.')
    await add({ term: 'revenue' }, 'The sum of paid orders.')
    await add({ schema: 'sales', table: 'customers' }, 'One row for each person.')
    const texts = (notes: { items: Array<{ note: string }> } | null) => notes!.items.map(({ note }) => note)
    expect(texts(await given({ what: 'describe', table: 'orders' }))).toEqual(['In euros.'])
    expect(texts(await given({ what: 'describe' }))).toHaveLength(3)
    expect((await given({ what: 'describe', query: 'revenue' }))!.items.map(({ note, fits }) => [note, fits])[0]).toEqual(['The sum of paid orders.', true])
    const res = await x.runner(own)('data/ask', { personId: x.P.editor.userId, id: Bun.randomUUIDv7(), sessionId: 's', connection: 'sales', title: 'The revenue', statement: 'select sum(total) as revenue from sales.orders', isEstimate: false })
    const last = RunnerDataLine.parse(JSON.parse((await res.text()).trimEnd().split('\n').at(-1)!))
    expect(last.line === 'answer' && [last.answer.state, last.answer.notes.map(({ note }) => note).sort()]).toEqual(['ok', ['In euros.', 'The sum of paid orders.']])
  })
})

test('a note stays when the tables are read anew, goes away with its table and comes back with it', async () => {
  await clear()
  const note = await add(ORDERS, 'In euros.')
  await x.call(x.P.admin, 'POST', `${x.at(sales.id)}/check`, undefined, 202)
  await x.work()
  expect((await all()).items.map(({ id, isAway }) => [id, isAway])).toEqual([[note.id, false]])
  await x.change(sales.id, { seen: { schemas: [], tables: [{ schema: 'sales', name: 'customers' }] } })
  expect((await all()).items).toEqual([])
  expect((await all(x.P.admin)).items.map(({ id, isAway }) => [id, isAway])).toEqual([[note.id, true]])
  await x.change(sales.id, { seen: { schemas: ['sales'], tables: [] } })
  expect((await all()).items.map(({ id }) => id)).toEqual([note.id])
})
