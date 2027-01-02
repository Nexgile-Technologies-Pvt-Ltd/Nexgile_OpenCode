/**
 * The company takes another sign-in service (docs/agents/change-sign-in.md, #2215): the program does not start before somebody has said whether the people are the
 * same, and whoever was here through the service of before goes on as the person they are, with their roles and their work.
 */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { closeAccount, giveRole, listAreaEvents } from '@nexgile/agent-runtime/store'
import { ManualClock, until } from '@nexgile/agent-runtime/testing'
import { startFakeSignIn, type FakeSignIn } from '../../../../infra/dev/fake-sign-in.ts'
import type { Program } from '../program.ts'
import { TestBrowser } from './browser.ts'
import { addPerson, call } from './callers.ts'
import { createInstallation, settingsError, type TestInstallation } from './test-program.ts'

const DAY = 86_400_000

/** What people open. Behind it stands the program that runs now. */
let proxy: ReturnType<typeof Bun.serve>
let address: string
let before: FakeSignIn
let now: FakeSignIn
let t: TestInstallation
let clock: ManualClock
let program: Program | undefined
/** What the new service says of somebody, beside what it says by itself. */
let claims: Record<string, unknown> = {}

const PEOPLE = ['lea', 'max', 'sam', 'tom', 'kim', 'eva', 'ben', 'pia', 'uwe', 'ida', 'jan'].map((name) => ({ email: `${name}@acme.test`, name: `${name[0]!.toUpperCase()}${name.slice(1)} Example` }))

beforeAll(async () => {
  before = await startFakeSignIn({ clientId: 'agents', clientSecret: 'hidden-word', license: null, users: PEOPLE.map((one) => ({ ...one, sub: `before-${one.email}` })) })
  now = await startFakeSignIn({ clientId: 'agents', clientSecret: 'hidden-word', license: null, users: PEOPLE.map((one) => ({ ...one, sub: `now-${one.email}` })) })
  clock = new ManualClock(new Date('2027-03-01T09:00:00Z'))
  for (const service of [before, now]) {
    service.tamperIdTokens((made) => {
      const iat = Math.floor(clock.now().getTime() / 1000)
      return { ...made, iat, exp: iat + 300, groups: [], ...(service === now && claims) }
    })
  }
  proxy = Bun.serve({
    port: 0,
    hostname: 'localhost',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      return fetch(`${program!.url}${pathname}${search}`, { method: request.method, headers: request.headers, body: await request.arrayBuffer().then((body) => (body.byteLength ? body : undefined)), redirect: 'manual', decompress: false })
    },
  })
  address = `http://localhost:${proxy.port}/agents`
  t = await createInstallation((text) => text.replace('https://tools.example.com/agents', address))
})
afterAll(async () => {
  await t.drop()
  await proxy.stop(true)
  await before.close()
  await now.close()
})
afterEach(() => void (claims = {}))

/** The settings with this sign-in service. `more`: lines under `signIn`. */
const settings = (service: FakeSignIn, more = '') => t.settings((text) => text.replace('issuer: https://sign-in.example.com', `issuer: ${service.issuer}${more.replace(/^/gm, '\n  ').replace(/^\n {2}$/, '')}`))
async function start(service: FakeSignIn, more = ''): Promise<Program> {
  await program?.stop()
  program = undefined
  program = await t.start({ clock, fetch, parts: () => [] }, settings(service, more))
  return program
}
const BY_ADDRESS = (until = '2027-05-31') => `formerly:\n  - { issuer: "${before.issuer}", people: address, until: ${until} }`

const newBrowser = () => new TestBrowser({}, () => clock.now().getTime())
async function signIn(service: FakeSignIn, name: string, browser = newBrowser()): Promise<TestBrowser> {
  const picked = (url: string) => url.startsWith(`${service.issuer}/authorize`)
  const { url } = await browser.open(`${address}/sign-in`, picked)
  await browser.open(picked(url) ? `${url}&login_hint=${encodeURIComponent(`${name}@acme.test`)}` : url)
  return browser
}
async function me(browser: TestBrowser): Promise<{ id: string; roles: string[] } | number> {
  const response = await browser.send(`${address}/api/v1/me`)
  if (response.status !== 200) return response.status
  const body = (await response.json()) as { id: string; areas: Array<{ id: string; roles: string[] }> }
  return { id: body.id, roles: body.areas.find(({ id }) => id === 'finance')?.roles.toSorted() ?? [] }
}
const idOf = async (browser: TestBrowser): Promise<string> => {
  const one = await me(browser)
  if (typeof one === 'number') throw new Error(`nobody is signed in: ${one}`)
  return one.id
}
const give = (person: string, role: 'auditor' | 'approver') => program!.runtime.store.inArea('finance', (tx) => giveRole(tx, { personId: person, role, by: 'test', at: clock.now() }))
const rows = async (name: string): Promise<Array<{ id: string; issuer: string; subject: string }>> => Array.from(await t.owner`select id, issuer, subject from people where email = ${`${name}@acme.test`} order by created_at, id`)
const askedFor = (service: FakeSignIn) => service.tokenRequests.filter((asked) => asked.get('grant_type') === 'refresh_token').length
/** What the program does by itself every half a minute. */
const aMinute = async () => {
  for (let n = 0; n < 2; n++) {
    await until('the program waits again', () => clock.open >= 2)
    await clock.advance(30_000)
  }
  await until('the program waits again', () => clock.open >= 2)
}

test('the people of before sign in, get roles by hand, and one of them leaves', async () => {
  await start(before)
  for (const name of ['uwe', 'ida']) await signIn(before, name)
  // one was here 181 days before the others, one 179
  await t.owner`update people set last_seen_at = ${new Date(clock.now().getTime() - 181 * DAY)} where email = 'uwe@acme.test'`
  await t.owner`update people set last_seen_at = ${new Date(clock.now().getTime() - 179 * DAY)} where email = 'ida@acme.test'`
  for (const name of ['lea', 'max', 'sam', 'tom', 'kim', 'eva', 'ben', 'pia', 'jan']) await give(await idOf(await signIn(before, name)), 'auditor')
  const [tom] = await rows('tom')
  const admin = await addPerson(program!, 'Ada', { finance: ['administrator'] })
  expect((await call(program!, admin, 'DELETE', `/api/v1/areas/finance/people/${tom!.id}`, { reason: 'Left the company' })).status).toBeLessThan(300)
  // the service of before has closed this account
  const [kim] = await rows('kim')
  await program!.runtime.store.asAdministrator((tx) => closeAccount(tx, kim!.id, clock.now()))
  // two of them have one address there
  await t.owner`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values ('other-eva', ${before.issuer}, 'other-eva', 'eva@acme.test', 'Eva Other', ${new Date(clock.now().getTime() - DAY)}, ${clock.now()})`
})

test('with another service in its settings, the program does not start before somebody has said whether they are the same people', async () => {
  const people = await t.owner`select id, issuer, subject from people order by id`
  await program!.stop()
  const said = await settingsError(t.start({ clock, fetch, parts: () => [] }, settings(now)))
  expect(said).toContain(`signIn.issuer: is another sign-in service than the one through which the people of this Runtime came: ${before.issuer} (`)
  expect(said).toContain('people in the last 180 days). Nothing was changed.')
  expect(said).toContain('"signIn.formerly"')
  expect(said).toContain('"formerly: []"')
  // the one of before goes on as it was
  await start(before)
  expect(await t.owner`select id, issuer, subject from people order by id`).toEqual(people)
})

test('whoever comes through the new service is the person of before, with the roles that were given by hand, and their sessions of before are over', async () => {
  const old = await signIn(before, 'lea')
  const was = await me(old)
  expect(was).toMatchObject({ roles: ['auditor'] })
  const sent = now.tokenRequests.length
  await start(now, BY_ADDRESS())
  const lea = await signIn(now, 'lea')
  expect(await me(lea)).toEqual(was)
  expect(await me(old)).toBe(401)
  expect(await rows('lea')).toEqual([{ id: (was as { id: string }).id, issuer: now.issuer, subject: 'now-lea@acme.test' }])
  // a second time nothing is moved any more
  expect(await me(await signIn(now, 'lea'))).toEqual(was)
  const moved = await program!.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['person.moved'], limit: 10 }))
  expect(moved.map(({ details, actor }) => ({ details, actor }))).toEqual([{ actor: { kind: 'system' }, details: { person: (was as { id: string }).id, by: 'address', from: before.issuer, to: now.issuer } }])
  expect(t.lines.filter(({ event }) => event === 'person_moved')).toMatchObject([{ person: (was as { id: string }).id, by: 'address', from: before.issuer }])
  // two sign-ins with a code each, and nothing that the service of before gave
  expect(now.tokenRequests.slice(sent).map((asked) => asked.get('grant_type'))).toEqual(['authorization_code', 'authorization_code'])
})

test('the sessions of everybody else end too, and the new service is not asked for them', async () => {
  await start(before)
  const open = await signIn(before, 'max')
  await start(now, BY_ADDRESS())
  const asked = askedFor(now)
  await aMinute()
  expect(await me(open)).toBe(401)
  // also when they are so old that the service would be asked again
  await clock.advance(15 * 60_000)
  await aMinute()
  expect(askedFor(now)).toBe(asked)
  expect(t.lines.filter(({ event }) => event === 'sessions_of_before_ended').length).toBeGreaterThan(0)
  // their work waits for them: nobody counts as gone
  expect((await t.owner`select deactivated_at from people where email = 'max@acme.test'`)[0].deactivated_at).toBe(null)
})

test.each([
  ['tom', 'left', 'an administrator has said that they have left'],
  ['kim', 'left', 'the service of before had closed the account'],
  ['eva', 'several', 'two have the address'],
  ['uwe', 'long_ago', 'they were not here for 181 days'],
] as const)('%s is somebody new (%s): %s', async (name, reason) => {
  const were = await rows(name)
  const browser = await signIn(now, name)
  const one = await me(browser)
  expect(one).toMatchObject({ roles: [] })
  expect(were.map(({ id }) => id)).not.toContain((one as { id: string }).id)
  // whoever was here stays as they were
  expect((await rows(name)).filter(({ issuer }) => issuer === before.issuer)).toEqual(were)
  const line = t.lines.findLast(({ event }) => event === 'person_not_moved')
  expect(line).toMatchObject({ level: 'warn', reason, from: before.issuer, people: were.map(({ id }) => id).toSorted().join(', ') })
  expect(JSON.stringify(line)).not.toContain('@')
})

test('who was here 179 days ago is the same one', async () => {
  const [ida] = await rows('ida')
  expect(await idOf(await signIn(now, 'ida'))).toBe(ida!.id)
})

test('an address that the new service does not call verified finds nobody', async () => {
  const [sam] = await rows('sam')
  claims = { email_verified: false }
  expect(await idOf(await signIn(now, 'sam'))).not.toBe(sam!.id)
  expect((await t.owner`select issuer from people where id = ${sam!.id}`)[0].issuer).toBe(before.issuer)
})

test('two browsers of one person at the same moment are one person', async () => {
  const [ben] = await rows('ben')
  const both = await Promise.all([signIn(now, 'ben'), signIn(now, 'ben')])
  // the sessions of before have ended, and none of these two
  expect(await Promise.all(both.map(idOf))).toEqual([ben!.id, ben!.id])
  expect(await rows('ben')).toHaveLength(1)
})

test('an address counts on the last day that the settings name, and not on the day after it', async () => {
  const [pia, jan] = [(await rows('pia'))[0]!, (await rows('jan'))[0]!]
  const day = clock.now().toISOString().slice(0, 10)
  await start(now, BY_ADDRESS(day))
  expect(await idOf(await signIn(now, 'pia'))).toBe(pia.id)
  await start(now, BY_ADDRESS(new Date(clock.now().getTime() - DAY).toISOString().slice(0, 10)))
  expect(await idOf(await signIn(now, 'jan'))).not.toBe(jan.id)
})

test('the same service at another address: everybody is found by the number, whoever had left the service too', async () => {
  // the numbers are those of the service before, and max and kim come
  await start(now, `formerly:\n  - { issuer: "${before.issuer}", people: number }`)
  const [max] = await rows('max')
  claims = { sub: 'before-max@acme.test', email: 'max.new@acme.test' }
  expect(await me(await signIn(now, 'max'))).toEqual({ id: max!.id, roles: ['auditor'] })
  const kim = (await rows('kim')).find(({ issuer }) => issuer === before.issuer)
  claims = { sub: 'before-kim@acme.test' }
  expect(await idOf(await signIn(now, 'kim'))).toBe(kim!.id)
  // the number of nobody finds nobody, also with the address of somebody
  const [sam] = await rows('sam')
  claims = { sub: 'somebody-new', email: 'sam@acme.test' }
  expect(await idOf(await signIn(now, 'sam'))).not.toBe(sam!.id)
})

test('the company goes back to the service of before: who has moved is found there again, and who has not is there', async () => {
  await start(now, BY_ADDRESS())
  const [lea] = await rows('lea')
  expect(lea).toMatchObject({ issuer: now.issuer })
  const [sam] = (await rows('sam')).filter(({ issuer }) => issuer === before.issuer)
  await start(before, `formerly:\n  - { issuer: "${now.issuer}", people: address, until: 2027-05-31 }`)
  expect(await me(await signIn(before, 'lea'))).toEqual({ id: lea!.id, roles: ['auditor'] })
  expect(await idOf(await signIn(before, 'sam'))).toBe(sam!.id)
})

test('"formerly: []" says that they are other people', async () => {
  const own = await createInstallation((text) => text.replace('https://tools.example.com/agents', address))
  try {
    const of = (service: FakeSignIn, more = '') => own.settings((text) => text.replace('issuer: https://sign-in.example.com', `issuer: ${service.issuer}${more}`))
    const first = await own.start({ clock, fetch, parts: () => [] }, of(before))
    await addPerson(first, 'Mia', { finance: ['auditor'] })
    await first.stop()
    expect(await settingsError(own.start({ clock, fetch, parts: () => [] }, of(now)))).toContain(`${before.issuer} (1 person in the last 180 days)`)
    await (await own.start({ clock, fetch, parts: () => [] }, of(now, '\n  formerly: []'))).stop()
    // a machine that gives the Runtime its settings by itself starts, and says it in its log
    await (await own.start({ clock, fetch, parts: () => [], mayMove: true }, of(now))).stop()
    expect(own.lines.filter(({ event }) => event === 'people_of_another_sign_in_service')).toMatchObject([{ level: 'warn' }])
    // nobody was here for half a year: then there is nobody to ask for
    await own.owner`update people set last_seen_at = ${new Date(clock.now().getTime() - 181 * DAY)}, created_at = ${new Date(clock.now().getTime() - 400 * DAY)}`
    await (await own.start({ clock, fetch, parts: () => [] }, of(now))).stop()
  } finally {
    await own.drop()
  }
})
