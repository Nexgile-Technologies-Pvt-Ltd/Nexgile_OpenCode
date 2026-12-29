/**
 * What somebody may do in a project also changes without a change of the project: their role in the organisation decides too. The project's
 * event stream tells the open pages of that person, and nobody else's, within a second; it says nothing twice; and it ends at once when
 * the project is lost with it.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { notifyMembershipChanged } from '../../../modules/orgs/store.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

setDefaultTimeout(60_000)

interface Stream {
  text(): string
  /** How often it said that the person's own access is another one. */
  own(): number
  /** Changes of members that the project itself recorded. */
  given(): number
  isOver(): boolean
  close(): Promise<void>
}

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let shared = ''
let closed = ''
const P = {} as Record<'owner' | 'ed' | 'eva' | 'chief', Person>
const open: Stream[] = []

const at = (projectId: string, rest = '') => `/api/v1/orgs/${A}/spec-projects/${projectId}${rest}`
const inA = <T>(fn: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId }) as Promise<T>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'access')
  A = c.orgA.id
  P.owner = c.members.A.owner
  for (const [who, role] of [['ed', 'editor'], ['eva', 'editor'], ['chief', 'admin']] as const) {
    P[who] = await w.signIn(uniqueEmail(who))
    await addMember(w, A, P[who], role)
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const by = { userId: P.owner.userId, source: 'person' as const }
  shared = await inA(async (tx) => {
    const project = await createProject(tx, sctx, by, { name: 'Shop', key: 'SHOP', visibility: 'organisation' })
    for (const who of ['ed', 'eva'] as const) await putMember(tx, sctx, by, project.id, P[who].userId, 'editor')
    return project.id
  })
  // nobody but its Owner has a role here; an Admin of the organisation is Admin of it too
  closed = await inA(async (tx) => (await createProject(tx, sctx, by, { name: 'Till', key: 'TILL', visibility: 'private' })).id)
}, 120_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

// each test has its own minute, which the limits on calls count in, and no stream of the one before
beforeEach(async () => {
  w.clock.now += 61_000
  await Promise.all(open.splice(0).map((s) => s.close()))
})

async function stream(who: Person, projectId: string, query = ''): Promise<Stream> {
  const res = await w.fetch(`http://platform.test${at(projectId, `/events${query}`)}`, { headers: { cookie: who.cookie, accept: 'text/event-stream' } })
  expect(res.status).toBe(200)
  const reader = (res.body as ReadableStream<Uint8Array | string>).getReader()
  const decoder = new TextDecoder()
  let text = ''
  let over = false
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
      if (done) return void (over = true)
      text += typeof value === 'string' ? value : decoder.decode(value, { stream: true })
    }
  })()
  const own = `"verb":"specs.member.access_changed","objectType":"member","objectId":"${who.userId}"`
  const one: Stream = {
    text: () => text,
    own: () => text.split(own).length - 1,
    given: () => text.split(`"verb":"specs.member.role_changed","objectType":"member","objectId":"${who.userId}"`).length - 1,
    isOver: () => over,
    close: () => reader.cancel().catch(() => undefined),
  }
  open.push(one)
  return one
}

/** Within a second: the read every five seconds would be too late. */
async function soon(holds: () => boolean, what: string): Promise<void> {
  const t0 = performance.now()
  while (!holds()) {
    if (performance.now() - t0 > 1_000) throw new Error(`not within a second: ${what}`)
    await Bun.sleep(10)
  }
}

async function inOrganisation(who: Person, role: 'viewer' | 'editor' | 'admin'): Promise<void> {
  const res = await w.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/members/${who.userId}`, { role })
  expect([res.status, res.body?.error?.code]).toEqual([200, undefined])
}

const inProject = (who: Person, role: 'viewer' | 'editor') => w.call(P.owner, 'PUT', at(shared, `/members/${who.userId}`), { role }).then((res) => expect(res.status).toBe(200))

describe('another role in the organisation', () => {
  test('is told to every open page of that person within a second, down and up again, and to nobody else', async () => {
    const [ed, second, eva, owner] = await Promise.all([stream(P.ed, shared), stream(P.ed, shared), stream(P.eva, shared), stream(P.owner, shared)])
    for (const [n, role] of (['viewer', 'editor', 'admin', 'editor'] as const).entries()) {
      await inOrganisation(P.ed, role)
      await soon(() => ed.own() === n + 1 && second.own() === n + 1, `the word of ${role}`)
      const answer = await w.call(P.ed, 'GET', at(shared))
      expect([role, answer.body.myRole]).toEqual([role, role])
    }
    await Bun.sleep(300)
    expect([ed.own(), second.own()]).toEqual([4, 4])
    // not even that something happened
    for (const other of [eva, owner]) expect(other.text()).not.toContain('data: ')
  })

  test('that changes nothing in the project is not told', async () => {
    // they are the project's Owner whatever they are in the organisation, as long as they may write there
    const { id } = await inA<{ id: string }>((tx) => createProject(tx, sctx, { userId: P.eva.userId, source: 'person' }, { name: 'Own', key: 'OWN', visibility: 'private' }))
    const eva = await stream(P.eva, id)
    const before = await w.call(P.eva, 'GET', at(id))
    await inA((tx) => notifyMembershipChanged(tx, P.eva.userId))
    await Bun.sleep(500)
    expect((await w.call(P.eva, 'GET', at(id))).body.allowed).toEqual(before.body.allowed)
    expect(eva.text()).not.toContain('data: ')
  })

  test('a role in the project is told once, by its own change', async () => {
    const ed = await stream(P.ed, shared)
    for (const [n, role] of (['viewer', 'editor'] as const).entries()) {
      await inProject(P.ed, role)
      await soon(() => ed.given() === n + 1, `the project's word of ${role}`)
    }
    await Bun.sleep(300)
    expect([ed.given(), ed.own()]).toEqual([2, 0])
    // and the one of the organisation after it is another change
    await inOrganisation(P.ed, 'viewer')
    await soon(() => ed.own() === 1, 'the word of the organisation')
    await inOrganisation(P.ed, 'editor')
    await soon(() => ed.own() === 2, 'the word of the way back')
  })
})

describe('a role that changed after the page read the project and before its stream was open', () => {
  test('is told at the opening, and only to a page that knows another one', async () => {
    const [wrong, right, silent] = [await stream(P.ed, shared, '?role=viewer'), await stream(P.ed, shared, '?role=editor'), await stream(P.ed, shared)]
    await soon(() => wrong.own() === 1, 'the word at the opening')
    // the read every five seconds does not say it again
    await Bun.sleep(5_500)
    expect([wrong.own(), right.text().includes('data: '), silent.text().includes('data: ')]).toEqual([1, false, false])
    // each of them hears of the next change
    await inOrganisation(P.ed, 'viewer')
    await soon(() => wrong.own() === 2 && right.own() === 1 && silent.own() === 1, 'the word of the change')
    await inOrganisation(P.ed, 'editor')
  })

  test('also for a stream that goes on where another one ended; a role that there is not is refused', async () => {
    const first = await stream(P.ed, shared)
    await inProject(P.ed, 'viewer')
    await soon(() => first.given() === 1, 'the change of the project')
    const id = first.text().match(/^id: (\d+)$/m)![1]!
    await first.close()
    const next = await stream(P.ed, shared, `?lastEventId=${id}&role=editor`)
    await soon(() => next.own() === 1, 'the word at the opening')
    expect(next.given()).toBe(0)
    await inProject(P.ed, 'editor')
    await soon(() => next.given() === 1, 'the way back')
    expect((await w.call(P.ed, 'GET', at(shared, '/events?role=king'))).status).toBe(400)
  })
})

describe('the project is lost with the role', () => {
  test('an Admin of the organisation who had no other role on it: the stream ends at once, and opens no more', async () => {
    const chief = await stream(P.chief, closed)
    await inOrganisation(P.chief, 'editor')
    await soon(() => chief.isOver(), 'the end of the stream')
    // what they are now is not told either: the project is hidden from them
    expect(chief.text()).not.toContain('data: ')
    expect((await w.call(P.chief, 'GET', at(closed, '/events'))).status).toBe(404)
  })

  test('somebody who is removed from the organisation', async () => {
    const [eva, ed] = await Promise.all([stream(P.eva, shared), stream(P.ed, shared)])
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/members/${P.eva.userId}`)).status).toBe(204)
    await soon(() => eva.isOver(), 'the end of the stream')
    expect([ed.isOver(), ed.own()]).toEqual([false, 0])
  })
})
