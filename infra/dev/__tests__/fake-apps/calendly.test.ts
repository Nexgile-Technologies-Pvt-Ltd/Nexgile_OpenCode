/** The made-up Calendly (CNX-6, #2014). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { calendlyToken, calendlyUser, DEV_CALENDLY, type FakeApps, PEOPLE, startFakeApps } from '../../fake-apps.ts'
import { ask, basic, bearer, form, pkce, sentTo } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
const BACK = 'http://127.0.0.1:4170/back'
let apps: FakeApps
let time = START
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = START
  apps.reset()
})
const api = (path: string, body?: unknown, token = calendlyToken('mia')) => ask(`${apps.at('api.calendly.com')}${path}`, body === undefined ? 'GET' : 'POST', body, bearer(token))
const user = (key: string) => encodeURIComponent(calendlyUser(PEOPLE.find(one => one.key === key)!))
const dates = () => apps.state('calendly').dates as Array<{ uri: string; owner: string; canceled: unknown }>
const pathOf = (uri: string) => new URL(uri).pathname
const agreed = async (scope: string, more: Record<string, string>) => ask(`${apps.at('auth.calendly.com')}/oauth/authorize?${new URLSearchParams({ client_id: DEV_CALENDLY.clientId, response_type: 'code', redirect_uri: BACK, scope, as: 'mia', ...more })}`)

it('gives a person who agrees a token of two hours for what was asked, and needs PKCE', async () => {
  const { verifier, challenge } = pkce()
  expect((await agreed('users:read', {})).status).toBe(400)
  const code = sentTo(await agreed('users:read scheduled_events:write', { code_challenge: challenge, code_challenge_method: 'S256' })).get('code')!
  const { body } = await ask(`${apps.at('auth.calendly.com')}/oauth/token`, 'POST', form({ grant_type: 'authorization_code', code, redirect_uri: BACK, code_verifier: verifier }), basic(DEV_CALENDLY.clientId, DEV_CALENDLY.clientSecret))
  expect(body).toMatchObject({ expires_in: 7200, scope: 'users:read scheduled_events:write' })
  expect((await api('/users/me', undefined, body.access_token)).body.resource).toMatchObject({ name: 'Mia Member', email: 'member@acme.test' })
  // "A :write scope implicitly includes the corresponding :read scope"
  expect((await api(`/scheduled_events?user=${user('mia')}`, undefined, body.access_token)).status).toBe(200)
  expect(await api(`/event_types?user=${user('mia')}`, undefined, body.access_token)).toMatchObject({ status: 403, body: { title: 'Insufficient scope', required_scopes: ['event_types:read'] } })
  expect(await api('/users/me', undefined, 'other')).toMatchObject({ status: 401, body: { title: 'Unauthenticated' } })
})
it('shows a person their own kinds and dates, and an administrator those of the company', async () => {
  const company = encodeURIComponent((await api('/users/me')).body.resource.current_organization)
  expect((await api(`/event_types?user=${user('mia')}&active=true`)).body.collection.map(({ name }: { name: string }) => name)).toEqual(['First talk', 'Repair at your place', null])
  expect((await api(`/scheduled_events?user=${user('mia')}`)).body.collection.length).toBe(2)
  for (const query of [`user=${user('eddie')}`, `organization=${company}`]) expect((await api(`/scheduled_events?${query}`)).status).toBe(403)
  expect((await api('/scheduled_events')).status).toBe(400)
  expect((await api(`/scheduled_events?organization=${company}`, undefined, calendlyToken('olivia'))).body.collection.length).toBe(3)
  expect((await api(pathOf(dates().find(({ owner }) => owner === 'eddie')!.uri))).status).toBe(404)
})
it('gives pages with a token for the next one', async () => {
  const first = (await api(`/event_types?user=${user('mia')}&count=3`)).body
  expect([first.collection.length, first.pagination.next_page_token === null]).toEqual([3, false])
  const second = (await api(`/event_types?user=${user('mia')}&count=3&page_token=${first.pagination.next_page_token}`)).body
  expect([second.collection.length, second.pagination.next_page_token]).toEqual([1, null])
  expect((await api(`/event_types?user=${user('mia')}&count=101`)).status).toBe(400)
})
it('knows the free times of the next 31 days, and none that are over or taken', async () => {
  const type = apps.state('calendly').kinds[0].uri as string
  const free = (from: string, until: string) => api(`/event_type_available_times?${new URLSearchParams({ event_type: type, start_time: from, end_time: until })}`)
  const day = (await free('2027-04-01T00:00:00Z', '2027-04-02T00:00:00Z')).body.collection.map(({ start_time: at }: { start_time: string }) => at)
  // 9:00 is taken by the date that stands there
  expect([day.length, day[0]]).toEqual([7, '2027-04-01T10:00:00Z'])
  for (const [from, until] of [['2027-03-31T09:00:00Z', '2027-04-02T00:00:00Z'], ['2027-04-02T00:00:00Z', '2027-04-01T00:00:00Z'], ['2027-04-01T00:00:00Z', '2027-05-03T00:00:00Z']]) expect(await free(from!, until!)).toMatchObject({ status: 400, body: { title: 'Invalid Argument' } })
})
it('makes a link that is good for one date', async () => {
  const owner = apps.state('calendly').kinds[0].uri as string
  const { status, body } = await api('/scheduling_links', { max_event_count: 1, owner, owner_type: 'EventType' })
  expect(status).toBe(201)
  await apps.do('calendly', 'book', { link: body.resource.booking_url, guest: 'kim' })
  await expect(apps.do('calendly', 'book', { link: body.resource.booking_url, guest: 'kim' })).rejects.toThrow('one date')
  const again = await api('/scheduling_links', { max_event_count: 1, owner, owner_type: 'EventType' })
  const { uri } = await apps.do('calendly', 'book', { link: again.body.resource.booking_url, guest: 'otto', as: 'Nexgile check' }) as { uri: string }
  expect((await api(`${new URL(uri).pathname}/invitees`)).body.collection).toMatchObject([{ name: 'Nexgile check' }])
  expect((await api('/scheduling_links', { max_event_count: 2, owner, owner_type: 'EventType' })).status).toBe(400)
})
it('cancels a date once, writes to the guests, and leaves alone what is over', async () => {
  const [first, second] = dates()
  expect(await api(`${pathOf(first!.uri)}/cancellation`, { reason: 'The hall is closed' })).toMatchObject({ status: 201, body: { resource: { canceled_by: 'Mia Member', reason: 'The hall is closed' } } })
  expect(await api(`${pathOf(first!.uri)}/cancellation`, {})).toMatchObject({ status: 403, body: { message: 'Event is already canceled' } })
  expect(apps.state('calendly').mails).toEqual([{ to: 'kim@kunde.test', about: 'First talk', reason: 'The hall is closed' }])
  expect((await api(pathOf(first!.uri))).body.resource).toMatchObject({ status: 'canceled', cancellation: { reason: 'The hall is closed' } })
  time = new Date('2027-04-10T00:00:00Z')
  expect(await api(`${pathOf(second!.uri)}/cancellation`, {})).toMatchObject({ status: 403, body: { message: 'Event in the past' } })
})
it('limits the calls of a person, and says in a header of its own how long', async () => {
  const all = await Promise.all(Array.from({ length: 501 }, () => api('/users/me')))
  const busy = all.filter(({ status }) => status === 429)
  expect(busy.length).toBeGreaterThan(0)
  expect([busy[0]!.headers.get('retry-after'), busy[0]!.headers.get('x-ratelimit-remaining'), Number(busy[0]!.headers.get('x-ratelimit-reset')) > 0]).toEqual([null, '0', true])
})
