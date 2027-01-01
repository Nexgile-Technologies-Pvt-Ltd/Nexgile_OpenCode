/** LST: an event stream that is open ends once a request of its caller would be refused, and nobody else's does. With real requests and a real database. */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, BASE, type OrgsWorld, orgsWorld, type Person, type TwoOrgContext, twoOrgs } from '../../../../test/helpers/two-orgs.ts'
import { disableUser } from '../../identity/disable.ts'
import { MEMBERSHIP_CHANGED_CHANNEL } from '../../orgs/store.ts'

setDefaultTimeout(30_000)

const EMAIL = 'both@open-streams.test'
let w: OrgsWorld
let c: TwoOrgContext
let who: Person
const projects = new Map<string, string>()
const over: Array<() => Promise<unknown>> = []

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'streams')
  who = await w.signIn(EMAIL)
  for (const { id } of [c.orgA, c.orgB]) {
    await addMember(w, id, who, 'editor')
    const made = await w.call(who, 'POST', `/api/v1/orgs/${id}/spec-projects`, { name: 'Streams', key: 'STRM', visibility: 'organisation' })
    expect(made.status).toBe(201)
    projects.set(id, made.body.id as string)
  }
})
afterEach(async () => {
  for (const one of over.splice(0)) await one()
  // streams are opened so many a minute
  w.clock.now += 61_000
})
afterAll(async () => {
  await w?.deps.notificationStreams.close()
  await w?.close()
})

const ofOrg = (orgId: string) => `/api/v1/orgs/${orgId}/spec-projects/${projects.get(orgId)}/events`
const OF_PERSON = '/api/v1/me/notifications/stream'

/** An open stream, read as it comes. */
async function open(person: Person, path: string) {
  const res = await w.fetch(`${BASE}${path}`, { headers: { cookie: person.cookie, accept: 'text/event-stream' } })
  expect(res.status).toBe(200)
  const reader = res.body!.getReader()
  const stream = { isOver: false }
  void (async () => {
    while (!(await reader.read()).done);
    stream.isOver = true
  })()
  over.push(() => reader.cancel().catch(() => undefined))
  return stream
}
type Stream = Awaited<ReturnType<typeof open>>

/** These end within two seconds, and the others are open a moment after that. */
async function end(these: Stream[], others: Stream[]) {
  const until = Date.now() + 2000
  while (these.some(({ isOver }) => !isOver) && Date.now() < until) await Bun.sleep(10)
  expect(these.map(({ isOver }) => isOver)).toEqual(these.map(() => true))
  await Bun.sleep(200)
  expect(others.map(({ isOver }) => isOver)).toEqual(others.map(() => false))
}

describe('the session is over', () => {
  test.each(['signed out', 'signed out from another device', 'every other device signed out', 'the person is disabled'] as const)('%s: the streams of that session end', async (how) => {
    const [here, there] = [await w.signIn(EMAIL), await w.signIn(EMAIL)]
    const theirs = [await open(there, OF_PERSON), await open(there, ofOrg(c.orgA.id))]
    const others = [await open(here, OF_PERSON), await open(here, ofOrg(c.orgA.id))]
    if (how === 'signed out') expect((await w.call(there, 'POST', '/api/v1/auth/sign-out')).status).toBeLessThan(300)
    else if (how === 'signed out from another device') expect((await w.call(here, 'DELETE', `/api/v1/me/sessions/${there.sessionId}`)).status).toBe(204)
    else if (how === 'every other device signed out') expect((await w.call(here, 'POST', '/api/v1/me/sessions/revoke-others')).status).toBeLessThan(300)
    else {
      await disableUser(w.deps, who.userId, 'test')
      over.push(() => w.t.admin`update users set disabled_at = null where id = ${who.userId}`)
    }
    await end(how === 'the person is disabled' ? [...theirs, ...others] : theirs, how === 'the person is disabled' ? [] : others)
  })

  test.each([
    ['not used for a week', 'idle_expires_at'],
    ['thirty days old', 'absolute_expires_at'],
  ] as const)('%s, and nobody says so: the next look ends the streams of that session', async (_, limit) => {
    const [here, there] = [await w.signIn(EMAIL), await w.signIn(EMAIL)]
    const theirs = [await open(there, OF_PERSON), await open(there, ofOrg(c.orgA.id))]
    const others = [await open(here, OF_PERSON), await open(here, ofOrg(c.orgA.id))]
    await w.deps.openStreams.endsWhatRanOut(new Date(w.clock.now))
    await end([], [...theirs, ...others])
    await w.t.admin`update user_sessions set ${w.t.admin(limit)} = ${new Date(w.clock.now - 1000)} where id = ${there.sessionId}`
    await w.deps.openStreams.endsWhatRanOut(new Date(w.clock.now))
    await end(theirs, others)
  })

  test('signed out while the stream was on its way, 20 rounds: it does not stay open', async () => {
    for (let i = 0; i < 20; i++) {
      const there = await w.signIn(EMAIL)
      const [res] = await Promise.all([
        w.fetch(`${BASE}${OF_PERSON}`, { headers: { cookie: there.cookie, accept: 'text/event-stream' } }),
        Bun.sleep(i % 10).then(() => w.call(there, 'POST', '/api/v1/auth/sign-out')),
      ])
      if (res.status !== 200) continue
      const reader = res.body!.getReader()
      const isOver = (async () => {
        while (!(await reader.read()).done);
        return true
      })()
      expect(await Promise.race([isOver, Bun.sleep(2000).then(() => `open in round ${i}`)])).toBe(true)
    }
  })
})

describe('the organisation is halted', () => {
  test.each([
    ['suspended', 'suspended_at', `suspended_reason = 'test', suspended_by = 'operator@nexgile.test'`],
    ['its own key taken away', 'key_locked_at', null],
    ['deleted', 'deleted_at', null],
  ] as const)('%s: its streams end, those of another organisation and of the person go on', async (_, column, more) => {
    const me = await w.signIn(EMAIL)
    const [theirs, ...others] = [await open(me, ofOrg(c.orgA.id)), await open(me, ofOrg(c.orgB.id)), await open(me, OF_PERSON)]
    const set = (to: 'now()' | 'null') => w.t.admin.unsafe(`update organizations set ${column} = ${to}${more && to === 'now()' ? `, ${more}` : more ? ', suspended_reason = null, suspended_by = null' : ''} where id = '${c.orgA.id}'`)
    over.push(() => set('null'))
    await set('now()')
    await w.t.admin`select pg_notify(${MEMBERSHIP_CHANGED_CHANNEL}, ${JSON.stringify({ org_id: c.orgA.id, user_id: null })})`
    await end([theirs!], others)
  })
})
