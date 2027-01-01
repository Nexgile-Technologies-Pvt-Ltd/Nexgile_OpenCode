/**
 * USE-2 (#2466): a program on somebody's computer asks as they do, over HTTP on a real PostgreSQL: with the sign-in of `nexgile login cloud`, and with a token. What holds for the person in
 * the browser holds for it too: rights, hidden sources, switches, limits and the record. A token is moreover kept out where an administrator keeps other programs out.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { FIRST_PARTY_CLIENT_ID, MapAnswer, MapAskLine, type MapPlace, MapPlaces, type ApiTokenScope, type OAuthScope } from '@nexgile/platform-client'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { type AskWorld, askWorld, count, first } from './ask-world.ts'

const PLACES = '/api/v1/company-map/places'
const QUESTION = 'How many customers do we have?'
let w: AskWorld
/** The other organisation */
const B = (): string => w.x.c.orgB.id
/** The editor's computer after `nexgile login cloud`, and the same of the viewer. */
let computer: string
let ofViewer: string

const signedIn = async (of: Person, scopes: OAuthScope[] = ['data:read']): Promise<string> =>
  (await issueTestGrant({ db: w.w.t.db, userId: of.userId, scopes, resources: ['/api'], clientId: FIRST_PARTY_CLIENT_ID, now: new Date(w.w.clock.now) })).accessToken
async function token(of: Person, scopes: ApiTokenScope[] = ['data:read'], { kind = 'personal', orgId = w.A, name = 'build' }: { kind?: 'personal' | 'service'; orgId?: string; name?: string } = {}): Promise<string> {
  const at = new Date(w.w.clock.now)
  return (await w.w.t.db.withOrg(orgId, (tx) => insertToken(tx, { kind, userId: kind === 'personal' ? of.userId : null, name, scopes, serviceRole: kind === 'service' ? 'admin' : null, createdBy: of.userId, createdAt: at, expiresAt: new Date(at.getTime() + 300 * 86_400_000) }))).token
}
const call = (bearer: string, method: string, path: string, body?: unknown) => w.app.call(null, method, path, body, { authorization: `Bearer ${bearer}` })
const places = async (bearer: string): Promise<MapPlaces> => { const { status, body, text } = await call(bearer, 'GET', PLACES); if (status !== 200) throw new Error(`${status} ${text}`); return MapPlaces.parse(body) }
const where = async (bearer: string): Promise<Record<string, MapPlace['refused']>> => Object.fromEntries((await places(bearer)).items.map(({ organisation, refused }) => [organisation.slug, refused]))
async function ask(bearer: string, { orgId = w.A, question = QUESTION, id = Bun.randomUUIDv7() }: { orgId?: string; question?: string; id?: string } = {}) {
  const { status, text } = await call(bearer, 'POST', w.at('', orgId), { id, question })
  const lines = status === 200 ? text.split('\n').filter(Boolean).map((line) => MapAskLine.parse(JSON.parse(line))) : []
  return { status, id, text, error: status === 200 ? undefined : (JSON.parse(text).error as { code: string; message: string; details?: { reason?: string; requiredScopes?: string[] } }), answer: lines.flatMap((line) => ('answer' in line ? [MapAnswer.parse(line.answer)] : []))[0] }
}
const letsIn = async (others: boolean) => expect((await w.app.call(w.P.admin, 'PATCH', `/api/v1/orgs/${w.A}/company-map`, { otherTools: others })).status).toBe(200)
/** Who the audit log says asked a source last. */
const byWhom = async () => { const [row] = await w.w.t.admin`select actor_type, actor_id from audit_events where action = 'data.asked' and org_id = ${w.A} order by occurred_at desc, id desc limit 1`; return [row!.actor_type, row!.actor_id] }
const slugOf = async (orgId: string) => (await w.w.t.admin`select slug from organizations where id = ${orgId}`)[0]!.slug as string

beforeAll(async () => {
  w = await askWorld()
  computer = await signedIn(w.P.editor)
  ofViewer = await signedIn(w.P.viewer)
}, 120_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(async () => { w.model.reset(first([count()])); w.w.clock.now += 61_000 })
afterEach(async () => { await w.flag('cloud.company_map', true); await w.flag('cloud.data_agent', true) })

describe('the sign-in of a computer', () => {
  test('asks as the person does, and the record, the audit log and their list say so', async () => {
    const before = await w.asked()
    const got = await ask(computer)
    expect(got).toMatchObject({ status: 200, answer: { result: 'card', question: QUESTION, card: { value: '200', connection: 'shop', check: { state: 'same' } } } })
    expect(await w.asked()).toBe(before + 2)
    expect((await w.w.t.admin`select user_id, workspace_id, session_id from data_questions order by asked_at desc, id desc limit 1`)[0]).toEqual({ user_id: w.P.editor.userId, workspace_id: null, session_id: null } as never)
    expect(await byWhom()).toEqual(['user', w.P.editor.userId])
    expect((await w.list()).items.map(({ id }) => id)).toContain(got.id)
    // the words and nothing of the answer
    expect(JSON.stringify((await w.rows()).filter((row) => row.id === got.id))).not.toContain('"200"')
    // the same question of theirs in the browser is the same one
    expect((await w.ask(undefined, { id: got.id })).answer?.card?.value).toBe('200')
  })

  test('goes no further than its person: another source, another organisation, the question of somebody else', async () => {
    const hr = await w.connected(w.shop.body({ name: 'board room', about: 'What the board knows' }), { seen: { schemas: ['hr'], tables: [] }, audience: { of: 'people', people: [w.P.owner.userId] } })
    w.model.reset(first([count({ source: 'board room', sql: 'select count(*) as n from hr.people', check_sql: null, no_check: 'one table' })], [['cannot_answer', { reasons: [{ why: 'missing' }], closest: [] }]]))
    const got = await ask(computer, { question: 'How many people does the board know?' })
    expect(got.answer?.result).toBe('none')
    expect(got.text).not.toMatch(/board room|hr\.people/)
    await w.change(hr.id, { audience: { of: 'people', people: [] } } as never)
    expect(await ask(computer, { orgId: B() })).toMatchObject({ status: 404 })
    const theirs = await w.ask(QUESTION, { who: w.P.admin })
    expect(await ask(computer, { id: theirs.id })).toMatchObject({ status: 409, error: { details: { reason: 'id_taken' } } })
    expect(await ask(ofViewer)).toMatchObject({ status: 403, error: { code: 'forbidden' } })
  })

  test('one without the right for it hears which one it needs', async () => {
    const old = await signedIn(w.P.editor, ['specs:read'])
    expect(await ask(old)).toMatchObject({ status: 403, error: { details: { requiredScopes: ['data:read'] } } })
    expect((await call(old, 'GET', PLACES)).status).toBe(403)
    expect((await call('ngat_nobody', 'GET', PLACES)).status).toBe(401)
  })

  test('the desktop app of before the map hears where one more sign-in is worth it, and nothing where it is not', async () => {
    const [slug, old, viewers] = [await slugOf(w.A), await signedIn(w.P.editor, ['workspaces:connect', 'skills:read']), await signedIn(w.P.viewer, ['workspaces:connect'])]
    expect(await where(old)).toEqual({ [slug]: 'sign_in' })
    expect(await where(viewers)).toEqual({ [slug]: 'rights' })
    expect(await ask(old)).toMatchObject({ status: 403, error: { details: { requiredScopes: ['data:read'] } } })
    await w.flag('cloud.company_map', true, { enabled: false })
    expect(await where(old)).toEqual({ [slug]: 'off' })
  })

  test('the other routes of Ask stay with the browser', async () => {
    for (const [method, rest] of [['GET', ''], ['GET', '/questions'], ['DELETE', '/questions'], ['DELETE', `/questions/${Bun.randomUUIDv7()}`]] as const) expect([method, rest, (await call(computer, method, w.at(rest))).status]).toEqual([method, rest, 401])
  })
})

describe('where a program can ask', () => {
  test('names each organisation of the person, and why it cannot be asked there', async () => {
    const two = await w.w.signIn('two@a.test')
    await Promise.all([addMember(w.w, w.A, two, 'editor'), addMember(w.w, B(), two, 'viewer')])
    const bearer = await signedIn(two)
    const [a, b] = await Promise.all([slugOf(w.A), slugOf(B())])
    expect(await places(bearer)).toMatchObject({ as: { kind: 'person', name: expect.stringMatching(/./) }, onlyNumbers: false, items: expect.arrayContaining([{ organisation: { id: w.A, slug: a, name: expect.any(String) }, refused: null }]) })
    expect(await where(bearer)).toEqual({ [a]: null, [b]: 'rights' })
    expect(await where(ofViewer)).toEqual({ [a]: 'rights' })
    await w.flag('cloud.company_map', true, { enabled: false })
    expect(await where(bearer)).toEqual({ [a]: 'off', [b]: 'rights' })
    expect(await ask(bearer)).toMatchObject({ status: 403, error: { code: 'feature_disabled' } })
    await w.flag('cloud.company_map', true)
    await w.flag('cloud.data_agent', true, { enabled: false })
    expect((await where(bearer))[a]).toBe('off')
    await w.flag('cloud.data_agent', true)
    // gone from there: it is not named any more
    await w.w.t.admin`delete from memberships where org_id = ${w.A} and user_id = ${two.userId}`
    expect(await where(bearer)).toEqual({ [b]: 'rights' })
    expect((await ask(bearer)).status).toBe(404)
  })

  test('a suspended organisation says so', async () => {
    const slug = await slugOf(w.A)
    await w.w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'abuse', suspended_by = 'ops@nexgile.test' where id = ${w.A}`
    try { expect(await where(computer)).toEqual({ [slug]: 'suspended' }) } finally { await w.w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${w.A}` }
    expect(await where(computer)).toEqual({ [slug]: null })
  })
})

describe('a token', () => {
  test('of a person asks in their name in its own organisation, until an administrator keeps other programs out', async () => {
    const [mine, slug] = [await token(w.P.editor), await slugOf(w.A)]
    expect(await places(mine)).toEqual({ as: { kind: 'token', name: 'build' }, onlyNumbers: false, items: [{ organisation: { id: w.A, slug, name: expect.any(String) }, refused: null }] })
    expect((await ask(mine)).answer?.card?.value).toBe('200')
    expect(await byWhom()).toEqual(['user', w.P.editor.userId])
    expect((await ask(mine, { orgId: B() })).status).toBe(404)
    await letsIn(false)
    try {
      expect(await where(mine)).toEqual({ [slug]: 'closed' })
      const before = [await w.asked(), w.model.asked.length]
      expect(await ask(mine)).toMatchObject({ status: 403, error: { details: { reason: 'closed' }, message: expect.stringContaining('nexgile login cloud') } })
      expect([await w.asked(), w.model.asked.length]).toEqual(before)
      // our own program on the person's computer is none of them
      expect(await where(computer)).toEqual({ [slug]: null })
      w.model.reset(first([count()]))
      expect((await ask(computer)).answer?.card?.value).toBe('200')
    } finally { await letsIn(true) }
  })

  test('of a service has no person, so it asks nothing in words', async () => {
    const service = await token(w.P.admin, ['data:read'], { kind: 'service', name: 'nightly' })
    const before = w.model.asked.length
    expect(await ask(service)).toMatchObject({ status: 403, error: { details: { reason: 'no_person' } } })
    expect(w.model.asked).toHaveLength(before)
  })

  test('that asks numbers hears where, and that it asks nothing else', async () => {
    const numbers = await token(w.P.editor, ['company_map:ask'], { name: 'numbers' })
    expect(await places(numbers)).toMatchObject({ as: { kind: 'token', name: 'numbers' }, onlyNumbers: true, items: [{ refused: null }] })
    expect(await ask(numbers)).toMatchObject({ status: 403, error: { details: { requiredScopes: ['data:read'] } } })
    // what an administrator says about AI tools is not about it: a person chose its numbers
    await letsIn(false)
    try { expect((await places(numbers)).items[0]!.refused).toBeNull() } finally { await letsIn(true) }
  })
})
