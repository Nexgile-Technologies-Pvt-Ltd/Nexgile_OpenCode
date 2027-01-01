/** ACR-3 (#2458): how an answer over several sources was worked out, for whoever looks: whose it is, who is beside them, and who may not ask one of the sources. Two real databases. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type ApiTokenScope, DataAcross, DataQuestion } from '@nexgile/platform-client'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { DATA_FLAG } from '../../../data-connections/env.ts'
import { COMPANY_MAP_FLAG } from '../../sources/env.ts'
import { type AcrossWorld, acrossWorld, BY_REGION, COMPLAINTS, CUSTOMERS, ONE_SOURCE, TURNOVER_OF_OPEN } from './across-world.ts'

let a: AcrossWorld
/** A workspace of the editor, into which Mia was let as well. */
let own: string
let mia: Person
let ben: Person
beforeAll(async () => {
  a = await acrossWorld()
  own = await a.x.workspace()
  mia = await a.x.w.signIn('mia@acme.test')
  ben = await a.x.w.signIn('ben@acme.test')
  for (const who of [mia, ben]) await addMember(a.x.w, a.x.A, who, 'editor')
  await a.sql`insert into workspace_access (workspace_id, org_id, user_id, role) values (${own}, ${a.x.A}, ${mia.userId}, 'viewer')`
}, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

const at = (id: string, rest = '', orgId = a.x.A) => `/api/v1/orgs/${orgId}/data-questions-across/${id}${rest}`
const list = (query = '', workspace = own, orgId = a.x.A) => `/api/v1/orgs/${orgId}/workspaces/${workspace}/data-questions-across${query}`
const get = (who: Person | null, path: string) => a.x.api.call(who, 'GET', path)
const ofOne = async (who: Person, id: string): Promise<DataAcross> => DataAcross.parse((await a.x.call(who, 'GET', at(id), undefined, 200)).question)
const sent = async (who: Person, id: string, part: string): Promise<DataQuestion[]> => (await a.x.call(who, 'GET', at(id, `/parts/${part}/questions`), undefined, 200)).items.map((one: unknown) => DataQuestion.parse(one))
const inChat = (question: string, more: object = {}) => a.ask(question, { workspaceId: own, sessionId: 'chat-1', ...more })
const statuses = async (who: Person | null, id: string) => [(await get(who, at(id))).status, (await get(who, at(id, '/parts/p0/questions'))).status]

describe('the plan of an answer', () => {
  test('names each source, what it was asked about, for how many, and what was put together here', async () => {
    const { question: { id } } = await inChat(TURNOVER_OF_OPEN)
    const res = await get(a.editor, at(id))
    expect(res.headers.get('cache-control')).toBe('no-store')
    const seen = await ofOne(a.editor, id)
    expect(seen).toMatchObject({ id, state: 'ok', reason: null, message: null, question: TURNOVER_OF_OPEN, person: { id: a.editor.userId }, workspace: { id: own }, sessionId: 'chat-1', rows: 1, together: { ms: expect.any(Number), bytes: expect.any(Number), memoryBytes: expect.any(Number) } })
    const open = new Set(COMPLAINTS.filter(({ state }) => state === 'open').map(({ customer }) => customer)).size
    const [first, second] = [seen.parts[0]!, seen.parts.find(({ connection }) => connection?.name === 'ERP')!]
    expect(first).toMatchObject({ connection: { id: a.crm.id, name: 'CRM' }, title: 'Complaint', waitsFor: null, by: null, keys: null, state: 'ok', questions: 1 })
    // the number of the customers, and never one of them
    expect([second.waitsFor, second.keys, second.state]).toEqual([expect.stringMatching(/^p\d$/), open, 'ok'])
    expect(second.by).toBe('account_no')
    // what one may read there in a day has as many zeros as one of their numbers
    expect(JSON.stringify(seen, (key, value) => (key === 'dayBytes' ? null : value))).not.toMatch(/C-0000|00000000\d\d/)
    expect(seen.map.uses.map(({ kind, id: one }) => `${kind}/${one}`)).toEqual(expect.arrayContaining(['thing/customer', 'object/invoice', 'link/complaint-account']))
  })
  test('of one source alone has one part, and nothing was put together', async () => {
    const { question: { id } } = await inChat(ONE_SOURCE)
    expect(await ofOne(a.editor, id)).toMatchObject({ together: null, parts: [{ id: 'p0', waitsFor: null, by: null }] })
  })
  test('opens to what was sent to a source, with the number of the keys in their place', async () => {
    const { question: { id } } = await inChat(TURNOVER_OF_OPEN)
    const { parts } = await ofOne(a.editor, id)
    for (const part of parts) {
      const all = await sent(a.editor, id, part.id)
      expect([part.id, all.length]).toEqual([part.id, part.questions])
      for (const one of all) {
        expect(one).toMatchObject({ connection: part.connection!, state: 'ok', person: { id: a.editor.userId } })
        expect(one.statement).toMatch(/^select /i)
        expect(one.statement).not.toMatch(/C-0000|00000000\d\d/)
      }
    }
    expect(JSON.stringify(await sent(a.editor, id, parts.find(({ waitsFor }) => waitsFor !== null)!.id))).toMatch(/\d+ keys|\d+ values/)
    for (const part of ['p9', 'p19']) expect((await get(a.editor, at(id, `/parts/${part}/questions`))).status).toBe(404)
  })
  test('in portions stand in the order in which they were asked', async () => {
    await a.limits(a.crm, { rows: 150 })
    const { question: { id } } = await inChat('select name, region from customer')
    const { parts } = await ofOne(a.editor, id)
    const many = parts.find(({ questions }) => questions > 1)!
    const all = await sent(a.editor, id, many.id)
    expect(all.length).toBe(many.questions)
    expect(all.map(({ at: when }) => when)).toEqual(all.map(({ at: when }) => when).toSorted())
    expect(all.reduce((sum, { rows }) => sum + (rows ?? 0), 0)).toBe(CUSTOMERS)
  })
  test('of one that is refused says why, and has no parts', async () => {
    const { question: { id } } = await inChat('select secret from customer')
    expect(await ofOne(a.editor, id)).toMatchObject({ state: 'refused', reason: 'not_understood', message: expect.stringContaining('secret'), parts: [], together: null })
  })
  test('while it runs says what has come and what waits', async () => {
    const release = await a.hold(a.erpShop)
    const id = Bun.randomUUIDv7()
    const answer = inChat(TURNOVER_OF_OPEN, { id })
    await a.runsIn(id, 'ERP')
    await Bun.sleep(600)
    const now = await ofOne(a.editor, id)
    expect([now.state, now.parts.find(({ connection }) => connection?.name === 'CRM')?.state, now.parts.find(({ connection }) => connection?.name === 'ERP')?.state]).toEqual(['running', 'ok', 'running'])
    await release()
    await answer
    expect((await ofOne(a.editor, id)).state).toBe('ok')
  }, 30_000)
})

describe('who sees it', () => {
  test('whose it is, whoever looks after the databases, and who was let into the workspace', async () => {
    const { question: { id } } = await inChat(TURNOVER_OF_OPEN)
    for (const who of [a.editor, a.admin, a.owner, mia]) expect([who.email, await statuses(who, id)]).toEqual([who.email, [200, 200]])
    // an editor who was not let into it, somebody without the right to ask, another organisation, and nobody
    expect(await statuses(ben, id)).toEqual([404, 404])
    expect(await statuses(a.viewer, id)).toEqual([403, 403])
    expect(await statuses(a.x.outsider, id)).toEqual([404, 404])
    expect((await get(a.x.outsider, at(id, '', a.x.c.orgB.id))).status).toBe(404)
    expect(await statuses(null, id)).toEqual([401, 401])
    // one that was asked in no workspace is for nobody beside its person
    const { question: { id: alone } } = await a.ask(TURNOVER_OF_OPEN)
    expect([await statuses(mia, alone), await statuses(a.editor, alone), await statuses(a.admin, alone)]).toEqual([[404, 404], [200, 200], [200, 200]])
    for (const wrong of ['not-an-id', '01890000-0000-7000-8000-00000000000g']) expect([400, 404, 422]).toContain((await get(a.editor, at(wrong))).status)
    expect((await get(a.editor, at(Bun.randomUUIDv7()))).status).toBe(404)
  })

  test('whoever may ask one of the sources only hears nothing of what somebody else asked both', async () => {
    const { question: { id } } = await inChat(TURNOVER_OF_OPEN)
    const { question: { id: ofCrm } } = await inChat("select count(*) from complaint where state = 'open'")
    await a.set(a.erp, { audience: { of: 'people', people: [a.editor.userId] } })
    expect(await statuses(mia, id)).toEqual([404, 404])
    expect((await a.x.call(mia, 'GET', list(), undefined, 200)).items.map((one: DataAcross) => one.id)).toEqual([ofCrm])
    const all = await Promise.all([get(mia, list()), get(mia, at(id)), get(mia, at(id, '/parts/p1/questions'))])
    expect(all.map(({ text }) => text).join('\n')).not.toMatch(/ERP|nvoice|turnover|debtor/i)
    // their own stays theirs, without the source that is closed
    const mine = (await a.ask(BY_REGION)).question.id
    const customerIn = async () => (await ofOne(a.editor, mine)).map.uses.find(({ kind }) => kind === 'thing')
    expect(await customerIn()).toMatchObject({ id: 'customer', sources: 2, approvedAt: expect.any(String) })
    await a.set(a.erp, { audience: { of: 'people', people: [mia.userId] } })
    const less = await ofOne(a.editor, mine)
    const closed = less.parts.find(({ connection }) => connection === null)!
    // in how many sources it lies is said of those that they may ask
    expect(await customerIn()).toMatchObject({ sources: 1 })
    expect(closed).toMatchObject({ title: null, by: null, rows: null, keys: null, questions: 0, bytes: null, ms: null, message: null })
    expect((await get(a.editor, at(mine, `/parts/${closed.id}/questions`))).status).toBe(404)
    expect((await get(a.editor, at(mine, `/parts/${less.parts.find(({ connection }) => connection !== null)!.id}/questions`))).status).toBe(200)
  })
  test('why one of somebody else was refused is not said to others: it speaks of what its person may ask', async () => {
    const { question: { id } } = await inChat('select secret from customer')
    expect([await statuses(mia, id), (await statuses(a.admin, id))[0]]).toEqual([[404, 404], 200])
    expect((await a.x.call(mia, 'GET', list(), undefined, 200)).items).toEqual([])
    expect((await a.x.call(a.editor, 'GET', list(), undefined, 200)).items).toHaveLength(1)
  })
  test('a source that was taken out keeps its name for whoever looks after the databases, and has no address any more', async () => {
    const third = await a.source(a.erpShop, 'Third')
    const { question: { id } } = await inChat(TURNOVER_OF_OPEN)
    await a.sql`update data_questions_across set parts = replace(parts::text, ${a.erp.id}, ${third.id})::json where id = ${id}`
    await a.x.call(a.admin, 'DELETE', a.x.at(third.id), undefined, 200)
    expect((await ofOne(a.admin, id)).parts.find(({ connection }) => connection?.name === 'ERP')?.connection).toEqual({ id: null, name: 'ERP' })
    expect((await ofOne(a.editor, id)).parts.filter(({ connection }) => connection === null).length).toBeGreaterThan(0)
  })

  test('a token needs the scope, and a program sees what nobody is named for', async () => {
    const { question: { id } } = await inChat(TURNOVER_OF_OPEN)
    const now = new Date(a.x.w.clock.now)
    const token = async (scopes: ApiTokenScope[], who: Person | null) => (await a.x.w.t.db.withOrg(a.x.A, (tx) => insertToken(tx, {
      kind: who ? 'personal' : 'service', userId: who?.userId ?? null, name: 'a program', scopes, serviceRole: who ? null : 'editor', createdBy: a.owner.userId, createdAt: now, expiresAt: new Date(now.getTime() + 86_400_000),
    }))).token
    const as = async (bearer: string, path: string) => a.x.api.call(null, 'GET', path, undefined, { authorization: `Bearer ${bearer}` })
    const mine = await token(['data:read'], a.editor)
    expect([(await as(mine, at(id))).status, (await as(mine, at(id, '/parts/p0/questions'))).status]).toEqual([200, 200])
    const without = await as(await token(['workspaces:read'], a.editor), at(id))
    expect([without.status, without.text]).toEqual([403, expect.stringContaining('data:read')])
    expect((await as(await token(['data:read'], null), at(id))).status).toBe(404)
    // the list beside a chat is for people
    expect([401, 403]).toContain((await as(mine, list())).status)
  })
  test('with one of the two switches off every route says so, and the record is there again with them', async () => {
    const { question: { id } } = await inChat(TURNOVER_OF_OPEN)
    for (const flag of [DATA_FLAG, COMPANY_MAP_FLAG]) {
      await a.flag(flag, false)
      for (const path of [at(id), at(id, '/parts/p0/questions'), list()]) {
        const res = await get(a.editor, path)
        expect([flag, res.status, res.body.error?.code]).toEqual([flag, 403, 'feature_disabled'])
      }
      await a.flag(flag, true)
    }
    expect((await ofOne(a.owner, id)).state).toBe('ok')
  })
})

describe('the list beside a chat', () => {
  test('has the newest first, in pages, for one chat with those who worked for it, and nothing twice', async () => {
    const ids: string[] = []
    for (const more of [{}, { sessionId: 'helper-1', chatId: 'chat-1' }, { sessionId: 'chat-2' }, {}, { sessionId: 'chat-2' }]) ids.unshift((await inChat(ONE_SOURCE, more)).question.id)
    const read = async (query: string) => (await a.x.call(a.editor, 'GET', list(query), undefined, 200)) as { items: DataAcross[]; nextCursor: string | null }
    const all = await read('')
    expect([all.items.map(({ id }) => id).toSorted(), all.nextCursor]).toEqual([ids.toSorted(), null])
    expect((await read('?sessionId=chat-1')).items.map(({ id }) => id).toSorted()).toEqual([ids[1]!, ids[3]!, ids[4]!].toSorted())
    expect((await read('?sessionId=nowhere')).items).toEqual([])
    const paged: string[] = []
    for (let cursor: string | null = ''; cursor !== null;) {
      const page: { items: DataAcross[]; nextCursor: string | null } = await read(`?limit=2${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)
      paged.push(...page.items.map(({ id }) => id))
      cursor = page.nextCursor
    }
    expect(paged).toEqual(all.items.map(({ id }) => id))
    for (const wrong of ['?cursor=x', '?limit=0', '?what=x', '?sessionId=']) expect([wrong, (await get(a.editor, list(wrong))).status]).toEqual([wrong, 400])
  })
  test('is for who was let into the workspace, and who may ask', async () => {
    await inChat(ONE_SOURCE)
    expect([(await get(mia, list())).status, (await get(a.x.outsider, list())).status, (await get(null, list())).status]).toEqual([200, 404, 401])
    expect([403, 404]).toContain((await get(ben, list())).status)
    await a.sql`insert into workspace_access (workspace_id, org_id, user_id, role) values (${own}, ${a.x.A}, ${a.viewer.userId}, 'viewer') on conflict do nothing`
    expect((await get(a.viewer, list())).status).toBe(403)
  })
})
