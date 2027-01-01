/** USE-6 (#2470): the routes of the numbers that somebody watches: a watch is its person's alone, each field is checked, and what cannot be told to others is refused before it is kept. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { addMember, BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { hearingOf, hearingsOf } from '../hearing.ts'
import { DAY, dayOf, plus, SEVEN, START, type WatchedWorld, watchedWorld } from './watched-world.ts'

let m: WatchedWorld
let colleague: Person
const YESTERDAY = dayOf(SEVEN, -1)
beforeAll(async () => {
  m = await watchedWorld()
  colleague = await m.x.w.signIn('colleague@a.test')
  await addMember(m.x.w, m.x.A, colleague, 'editor')
}, 180_000)
afterAll(() => m?.close(), 60_000)
beforeEach(() => m.clear())

const code = async (who: Person | null, method: string, path: string, body?: unknown): Promise<string> => { const answer = await m.call(who, method, path, body); return `${answer.status} ${answer.body?.error?.code ?? ''}`.trim() }
const tryBody = (more: object = {}) => ({ numberId: 'on-time', days: 1, rule: { is: 'under', limit: '95' }, leastRows: null, isHourly: false, timeZone: 'Europe/Berlin', hasOthers: false, ...more })
const all = (id: string): Array<[string, string, unknown?]> => [
  ['GET', m.at()], ['GET', m.at('/people?numberId=on-time')], ['POST', m.at('/try'), tryBody()], ['POST', m.at(), m.body()], ['GET', m.at(`/${id}`)], ['PATCH', m.at(`/${id}`), { expectedVersion: 1, twice: true }], ['POST', m.at(`/${id}/looks`)], ['DELETE', m.at(`/${id}`)],
]

describe('whose it is', () => {
  test('a watch is there for whoever made it and for nobody else, also not for an owner', async () => {
    const one = await m.watch()
    for (const who of [m.owner, m.admin, colleague, m.viewer]) {
      const isViewer = who === m.viewer
      const said = []
      for (const [method, path, body] of all(one.id)) said.push(await code(who, method, path, body))
      expect([who.email, said]).toEqual([who.email, isViewer
        ? ['200', '403 forbidden', '403 forbidden', '403 forbidden', '404 not_found', '404 not_found', '403 forbidden', '404 not_found']
        : ['200', '200', '200', '201', '404 not_found', '404 not_found', '404 not_found', '404 not_found']])
    }
    expect((await m.must(m.owner, 'GET', m.at())).watches.map(({ id }: { id: string }) => id)).not.toContain(one.id)
    expect((await m.one(one.id)).watch.version).toBe(1)
  })
  test('another organisation gets 404 for every address, and nobody without a session gets in', async () => {
    const one = await m.watch()
    for (const [method, path, body] of all(one.id)) expect([method, path, await code(m.x.outsider, method, path, body), await code(null, method, path, body)]).toEqual([method, path, '404 not_found', '401 unauthenticated'])
  })
  test('a token has no watches', async () => {
    const one = await m.watch()
    const { body } = await m.call(m.editor, 'POST', `/api/v1/orgs/${m.x.A}/me/api-tokens`, { name: 'program', scopes: ['company_map:read'] })
    for (const [method, path, sent] of all(one.id)) { const answer = await m.call(null, method, path, sent, { authorization: `Bearer ${body.token}` }); expect([method, path, answer.status, answer.body.error.code]).toEqual([method, path, 401, 'unauthenticated']) }
  })
})

describe('what can be watched', () => {
  test('each wrong body is refused with the field that is wrong, and nothing is kept', async () => {
    const wrong: Array<[object, string]> = [
      [{ numberId: 'no-such-number' }, 'body.numberId'], [{ numberId: 'Turnover!' }, 'body.numberId'], [{ rule: { is: 'under' } }, 'body.rule.limit'], [{ rule: { is: 'under', limit: '9,5' } }, 'body.rule.limit'], [{ rule: { is: 'under', limit: 95 } }, 'body.rule.limit'],
      [{ rule: { is: 'under', limit: '1e5' } }, 'body.rule.limit'], [{ rule: { is: 'falls' } }, 'body.rule.is'], [{ rule: { is: 'changes', percent: 0 } }, 'body.rule.percent'], [{ rule: { is: 'changes', percent: 10.55 } }, 'body.rule.percent'],
      [{ rule: { is: 'no_value', limit: '5' } }, 'body.rule'], [{ days: 0 }, 'body.days'], [{ days: 367 }, 'body.days'], [{ days: undefined }, 'body.days'], [{ leastRows: 0 }, 'body.leastRows'], [{ quietDays: 0 }, 'body.quietDays'], [{ quietDays: 91 }, 'body.quietDays'],
      [{ twice: true, rule: { is: 'changes', percent: 5 } }, 'body.twice'], [{ when: { days: [] } }, 'body.when'], [{ when: { each: 'minute' } }, 'body.when'], [{ time: '7:00' }, 'body.time'], [{ timeZone: 'Mars/Base' }, 'body.timeZone'],
      [{ people: [m.editor.userId] }, 'body.people'], [{ people: [Bun.randomUUIDv7()] }, 'body.people.0'], [{ people: [colleague.userId, colleague.userId] }, 'body.people'], [{ people: [m.x.outsider.userId] }, 'body.people.0'],
      [{ rooms: [Bun.randomUUIDv7()] }, 'body.rooms.0'], [{ more: true }, 'body'], [{ me: 'yes' }, 'body.me'],
    ]
    for (const [more, path] of wrong) {
      const answer = await m.call(m.editor, 'POST', m.at(), { ...m.body(), ...more })
      expect([more, answer.status, String(answer.body.error?.details?.[0]?.path).startsWith(path)]).toEqual([more, 400, true])
    }
    for (const body of ['', '[]', '{', 'null']) expect([body, (await m.call(m.editor, 'POST', m.at(), body === '' ? undefined : JSON.parse(body === '{' ? '{}' : body))).status]).toEqual([body, 400])
    expect((await m.must(m.editor, 'GET', m.at())).total).toBe(0)
  })
  test('a body that is empty, broken, in another encoding, of another type or too large is refused, and nothing is kept', async () => {
    const one = await m.watch()
    const good = JSON.stringify(m.body())
    const utf16 = new Uint8Array(new Uint16Array([...good].map((letter) => letter.charCodeAt(0))).buffer)
    const wrong: Array<[string, string | Uint8Array<ArrayBuffer>, number, string?]> = [
      ['nothing', '', 400], ['half of it', good.slice(0, 40), 400], ['a list', '[]', 400], ['UTF-16', utf16, 400], ['bytes that are no text', new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]), 400],
      ['a form', 'numberId=on-time', 415, 'application/x-www-form-urlencoded'], ['5 MB', JSON.stringify({ ...m.body(), timeZone: 'x'.repeat(5_000_000) }), 413],
    ]
    for (const [method, path] of [['POST', m.at()], ['POST', m.at('/try')], ['PATCH', m.at(`/${one.id}`)]] as const) {
      for (const [what, body, status, type = 'application/json'] of wrong) {
        const res = await m.x.w.fetch(`${BASE}${path}`, { method, headers: { ...authHeaders(m.editor, new URL(BASE).origin), 'content-type': type }, body })
        const text = await res.text()
        expect([method, path, what, res.status, text.length < 4_000]).toEqual([method, path, what, status, true])
      }
    }
    expect([(await m.must(m.editor, 'GET', m.at())).total, (await m.one(one.id)).watch.version]).toEqual([1, 1])
  })
  test('a number without days of its own, and one of several tables, have no days and no rows to choose', async () => {
    const no = async (more: object) => (await m.call(m.editor, 'POST', m.at(), m.body({ numberId: 'complaints', days: null, rule: { is: 'over', limit: '5' }, ...more } as never))).body.error?.details?.[0]
    expect(await no({ days: 7 })).toMatchObject({ path: 'body.days', message: expect.stringContaining('cannot be chosen') })
    expect(await no({})).toBeUndefined()
    await m.write('number/ratio', { title: 'Euros for each complaint', thing: 'customer', formula: 'turnover / complaints', unit: 'EUR' })
    await m.approve('number/ratio')
    expect(await no({ numberId: 'ratio', leastRows: 5 })).toMatchObject({ path: 'body.leastRows' })
  })
  test('a draft and a number of a source that is not theirs cannot be watched, and are refused with the same words', async () => {
    await m.write('number/drafted', { title: 'Nobody approved it', object: 'complaint', formula: 'count()' })
    const said = async (who: Person, numberId: string) => (await m.call(who, 'POST', m.at(), m.body({ numberId }))).body.error.details
    const draft = await said(m.editor, 'drafted')
    await m.set(m.erp, { audience: { of: 'people', people: [m.admin.userId] } })
    expect(await said(m.editor, 'on-time')).toEqual(draft)
    expect(await said(m.editor, 'no-such-one')).toEqual(draft)
    expect((await m.call(m.editor, 'POST', m.at('/try'), tryBody())).body.error.details).toEqual(draft)
  })
  test('the same one sent twice is one, one after the other and at the same moment, and somebody else\'s id is refused', async () => {
    const body = m.body()
    const answers = await Promise.all([1, 2, 3].map(() => m.call(m.editor, 'POST', m.at(), body)))
    expect(answers.map(({ status }) => status)).toEqual([201, 201, 201])
    expect((await m.call(m.editor, 'POST', m.at(), body)).status).toBe(201)
    expect((await m.must(m.editor, 'GET', m.at())).total).toBe(1)
    expect((await m.audits()).filter(({ action, details }) => action === 'company_map.watch_added' && details.watch === body.id)).toHaveLength(1)
    expect(await code(colleague, 'POST', m.at(), body)).toBe('409 conflict')
  })
})

describe('trying it', () => {
  test('asks once, says what it would do, and keeps and tells nothing', async () => {
    await m.to(SEVEN)
    await m.day(YESTERDAY, 20, 19)
    const tried = async (more: object = {}) => m.must(m.editor, 'POST', m.at('/try'), tryBody(more))
    expect(await tried()).toMatchObject({ value: '95', unit: '%', from: YESTERDAY, to: YESTERDAY, sources: ['ERP'], holds: false, isFew: false, rows: null, no: null })
    expect(await tried({ rule: { is: 'under', limit: '95.1' } })).toMatchObject({ holds: true })
    expect(await tried({ leastRows: 21 })).toMatchObject({ holds: null, isFew: true, rows: 20 })
    expect(await tried({ rule: { is: 'changes', percent: 5 } })).toMatchObject({ holds: null })
    expect(await tried({ isHourly: true })).toMatchObject({ value: null, holds: false, from: dayOf(SEVEN), to: dayOf(SEVEN) })
    expect(await tried({ isHourly: true, rule: { is: 'no_value' } })).toMatchObject({ value: null, holds: true })
    expect(await m.told()).toEqual([])
    expect((await m.must(m.editor, 'GET', m.at())).total).toBe(0)
  })
  test('says why when nobody else could hear it, and when the source is closed', async () => {
    await m.to(SEVEN)
    await m.day(YESTERDAY, 20, 19)
    await m.set(m.erp, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'deliveries', sees: 'own', column: 'state', is: 'address', field: null }] } })
    const before = (await m.sql`select count(*)::int as n from data_questions`)[0]!.n
    expect(await m.must(m.editor, 'POST', m.at('/try'), tryBody({ hasOthers: true }))).toMatchObject({ value: null, holds: null, no: { isAway: false, message: expect.stringContaining('only you can be told') } })
    expect((await m.sql`select count(*)::int as n from data_questions`)[0]!.n).toBe(before)
  })
})

describe('changing it', () => {
  test('what was seen with another limit says nothing any more, and what does not change keeps it', async () => {
    const one = await m.watch({ quietDays: 7 })
    for (const day of [0, 1, 2]) await m.day(dayOf(YESTERDAY, day), 20, 10)
    await m.to(SEVEN)
    expect(await m.work()).toEqual(['told'])
    // another time of the day is no new watch: it is still quiet
    expect(await m.changeWatch(one.id, { time: '09:00', people: [colleague.userId] })).toMatchObject({ nextAt: plus(SEVEN, 2 * 3_600_000), toldAt: SEVEN, version: 2, people: [{ id: colleague.userId }] })
    await m.to(SEVEN, 2 * 3_600_000)
    expect(await m.work()).toEqual(['quiet'])
    expect(await m.changeWatch(one.id, { rule: { is: 'under', limit: '80' } })).toMatchObject({ toldAt: null, quietUntil: null, version: 3 })
    await m.to(SEVEN, DAY + 2 * 3_600_000)
    expect(await m.work()).toEqual(['told'])
    const changes = (await m.audits()).filter(({ action, details }) => action === 'company_map.watch_changed' && details.watch === one.id)
    expect(changes.map(({ details }) => details.fields)).toEqual([['time', 'people'], ['rule']])
    expect(JSON.stringify(changes)).not.toMatch(/"80"|"95"/)
  })
  test('the second of two people or tabs is told, nothing is overwritten, and a change that changes nothing keeps its version', async () => {
    const one = await m.watch()
    const patch = (body: object) => m.call(m.editor, 'PATCH', m.at(`/${one.id}`), { expectedVersion: 1, ...body })
    const answers = await Promise.all([patch({ twice: true }), patch({ quietDays: 9 })])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(answers.find(({ status }) => status === 409)!.body.error).toMatchObject({ code: 'conflict', details: { reason: 'version_conflict', currentVersion: 2 } })
    const { watch } = await m.one(one.id)
    expect((await m.changeWatch(one.id, { time: watch.time, people: [], twice: watch.twice })).version).toBe(2)
    for (const [body, path] of [[{}, null], [{ expectedVersion: 2, numberId: 'pieces' }, 'body'], [{ expectedVersion: 2, isRight: false }, 'body.isRight'], [{ expectedVersion: 2, rule: { is: 'changes', percent: 5 }, twice: true }, 'body.twice']] as const) {
      const answer = await m.call(m.editor, 'PATCH', m.at(`/${one.id}`), body)
      expect([body, answer.status, path === null || String(answer.body.error.details[0].path).startsWith(path)]).toEqual([body, 400, true])
    }
  })
  test('pausing leaves out what waits, going on starts at the next time, and looking now is refused meanwhile', async () => {
    const one = await m.watch()
    await m.day(YESTERDAY, 20, 10)
    await m.to(SEVEN)
    expect(await m.work(m.away())).toEqual(['waiting'])
    expect(await m.changeWatch(one.id, { isPaused: true })).toMatchObject({ paused: 'person', nextAt: null })
    expect(await m.states(one.id)).toEqual(['left_out'])
    expect(await code(m.editor, 'POST', m.at(`/${one.id}/looks`))).toBe('409 conflict')
    await m.to(SEVEN, 5 * DAY + 1)
    expect(await m.work()).toEqual([])
    expect(await m.changeWatch(one.id, { isPaused: false })).toMatchObject({ paused: null, nextAt: plus(SEVEN, 6 * DAY) })
    expect(await m.told()).toEqual([])
  })
  test('looking now is one look more, also when it is pressed twice, and it tells as the others do', async () => {
    const one = await m.watch()
    await m.to(SEVEN, -60_000)
    await m.day(YESTERDAY, 20, 10)
    const answers = await Promise.all([1, 2].map(() => m.call(m.editor, 'POST', m.at(`/${one.id}/looks`))))
    expect(answers.map(({ status }) => status)).toEqual([202, 202])
    expect(await m.work()).toEqual(['told'])
    await m.to(SEVEN)
    expect(await m.work()).toEqual(['quiet'])
    expect(await m.told()).toHaveLength(1)
    expect((await m.one(one.id)).watch.nextAt).toBe(plus(SEVEN, DAY))
  })
  test('taking it out takes its looks and its use with it, once', async () => {
    const one = await m.watch()
    await m.to(SEVEN)
    await m.work()
    const uses = async () => (await m.sql`select count(*)::int as n from company_map_uses where part = 'watch' and target_id = ${one.id}`)[0]!.n
    expect(await uses()).toBe(1)
    const answers = await Promise.all([1, 2].map(() => code(m.editor, 'DELETE', m.at(`/${one.id}`))))
    expect(answers.sort()).toEqual(['200', '404 not_found'])
    expect([(await m.sql`select count(*)::int as n from company_map_number_looks`)[0]!.n, await uses()]).toEqual([0, 0])
  })
})

describe('the lists', () => {
  test('are their own, by number, in pages of 50, the last one first', async () => {
    await m.to(START)
    const ids: string[] = []
    // The page makes the ids up, without a time in them.
    for (let count = 0; count < 50; count++) {
      await m.to(new Date(Date.parse(START) + count * 1_000).toISOString())
      ids.push((await m.watch({ id: crypto.randomUUID(), numberId: count === 7 ? 'pieces' : 'on-time' })).id)
    }
    const list = await m.must(m.editor, 'GET', m.at())
    expect([list.total, list.next, list.watches.map(({ id }: { id: string }) => id)]).toEqual([50, null, [...ids].reverse()])
    expect((await m.must(m.editor, 'GET', m.at(`?after=${ids[10]}`))).watches).toHaveLength(10)
    const pieces = await m.must(m.editor, 'GET', m.at('?numberId=pieces'))
    expect([pieces.total, pieces.watches.map(({ id }: { id: string }) => id)]).toEqual([1, [ids[7]]])
  }, 60_000)
  test('the map is opened once for all who may ask the same sources, however many people and numbers a page has', async () => {
    const people = [m.editor, colleague, m.admin, m.owner, m.viewer, m.x.outsider].map(({ userId }) => userId)
    const numbers = ['on-time', 'pieces', 'complaints', 'no-such']
    await m.x.env.db.withOrg(m.x.A, async (tx) => {
      const asked: string[] = []
      const counted = new Proxy(tx, { get: (target, key) => (key === 'named' ? (name: string) => { asked.push(name); return target.named(name) } : Reflect.get(target, key)) })
      const hearings = hearingsOf(m.x.env, counted, numbers)
      const said = new Map<string, boolean[]>()
      for (const id of [...people, ...people]) { const may = await hearings(id); said.set(id, numbers.map((number) => may(number) !== null)) }
      // one for the two editors, and one for whoever looks after the databases. The viewer may ask for nothing, and somebody of another organisation is nobody here
      expect(asked.filter((name) => name === 'company_map.head_that_counts')).toHaveLength(2)
      for (const id of people) for (const [at, number] of numbers.entries()) expect([id, number, said.get(id)![at]]).toEqual([id, number, (await hearingOf(m.x.env, tx, id, number)) !== null])
      expect([m.editor, m.admin, m.viewer, m.x.outsider].map(({ userId }) => said.get(userId))).toEqual([[true, true, true, false], [true, true, true, false], [false, false, false, false], [false, false, false, false]])
      // each of them as themselves, also where two have the same map
      expect((await hearings(colleague.userId))('pieces')!.who.userId).toBe(colleague.userId)
    })
    // two with the same role, of whom one may not ask the ERP any more: what the other one sees is not theirs
    await m.set(m.erp, { audience: { of: 'people', people: [colleague.userId] } })
    await m.x.env.db.withOrg(m.x.A, async (tx) => {
      for (const order of [[colleague, m.editor], [m.editor, colleague]]) {
        const hearings = hearingsOf(m.x.env, tx, numbers)
        const said = new Map<Person, boolean[]>()
        for (const who of order) { const may = await hearings(who.userId); said.set(who, numbers.map((number) => may(number) !== null)) }
        expect([said.get(colleague), said.get(m.editor)]).toEqual([[true, true, true, false], [false, false, true, false]])
      }
    })
  })
  test('people are found by name or address, and it stands beside each whether they may hear the value', async () => {
    const people = async (search: string) => (await m.must(m.editor, 'GET', m.at(`/people?numberId=on-time&search=${encodeURIComponent(search)}`))).people as Array<{ id: string; mayAsk: boolean }>
    expect(await people('colleague')).toMatchObject([{ id: colleague.userId, mayAsk: true }])
    expect((await people(m.viewer.email))[0]).toMatchObject({ id: m.viewer.userId, mayAsk: false })
    expect(await people('100%_')).toEqual([])
    const everybody = await people('')
    expect(everybody.map(({ id }) => id)).not.toContain(m.editor.userId)
    expect(everybody.map(({ id }) => id)).not.toContain(m.x.outsider.userId)
  })
})
