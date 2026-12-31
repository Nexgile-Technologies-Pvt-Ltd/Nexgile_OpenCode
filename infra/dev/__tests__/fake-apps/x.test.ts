/** The made-up X (APP-2, #2147). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/x.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { DEV_X, type FakeApps, startFakeApps, X_SCOPES, xAccount, xSigns, xToken } from '../../fake-apps.ts'
import { X_PEOPLE } from '../../fake-apps/x.ts'
import { ask, basic, bearer, form, pkce, sentTo } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
const [MINUTE, DAY] = [60_000, 86_400_000]
let apps: FakeApps
let time = START
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = START
  apps.reset()
})

const does = (command: string, input: object = {}) => apps.do('x', command, input) as any
const state = () => apps.state('x') as any
const api = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}, person = 'mia') => ask(`${apps.at('api.x.com')}/2${path}`, method, body, { ...bearer(xToken(person)), ...headers })
const kind = async (answer: ReturnType<typeof api>) => { const { status, body } = await answer; return [status, String(body.type).split('/').at(-1)] }
const own = (words: string) => state().posts.find((one: any) => one.text.includes(words)).post
const writes = (body: object, headers: Record<string, string> = {}, person = 'mia') => api('/tweets', 'POST', body, headers, person)
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

describe('signing in', () => {
  const BACK = 'http://127.0.0.1:4150/connect/callback'
  const page = (more: Record<string, string> = {}) => ask(`${apps.at('x.com')}/i/oauth2/authorize?${new URLSearchParams({ response_type: 'code', client_id: DEV_X.clientId, redirect_uri: BACK, state: 's', scope: X_SCOPES.join(' '), code_challenge_method: 'S256', as: 'mia', ...more })}`)
  const token = (fields: Record<string, string>, secret: string = DEV_X.clientSecret) => ask(`${apps.at('api.x.com')}/2/oauth2/token`, 'POST', form(fields), basic(DEV_X.clientId, secret))
  it('gives a token for two hours, and another one to stay signed in with, which counts once', async () => {
    const { verifier, challenge } = pkce()
    const back = sentTo(await page({ code_challenge: challenge }))
    const fields = { grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK }
    expect((await token({ ...fields, code_verifier: `${verifier}x` })).status).toBe(400)
    const again = sentTo(await page({ code_challenge: challenge }))
    const { status, body } = await token({ ...fields, code: again.get('code')!, code_verifier: verifier })
    expect([status, body.expires_in, body.token_type]).toEqual([200, 7_200, 'bearer'])
    const second = (await token({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).body
    expect(second.refresh_token).not.toBe(body.refresh_token)
    expect((await token({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).status).toBe(400)
    expect((await ask(`${apps.at('api.x.com')}/2/users/me`, 'GET', undefined, bearer(second.access_token))).body).toEqual({ data: { id: xAccount('fabrikam'), name: 'Fabrikam', username: 'fabrikam' } })
  })
  it('without PKCE there is no page, and with a wrong secret no token', async () => {
    expect(Object.fromEntries(sentTo(await page()))).toEqual({ error: 'invalid_request', state: 's' })
    const { verifier, challenge } = pkce()
    const back = sentTo(await page({ code_challenge: challenge }))
    expect((await token({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: verifier }, 'x')).status).toBe(401)
  })
  it('everybody who can sign in has an account there, and nobody else', () => {
    expect(X_PEOPLE).toContain('mia')
    for (const person of X_PEOPLE) expect(xToken(person)).toBeString()
  })
  it('says no to a right that the sign-in does not have, and to no sign-in at all', async () => {
    const { verifier, challenge } = pkce()
    const back = sentTo(await page({ code_challenge: challenge, scope: 'tweet.read users.read' }))
    const { body } = await token({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: verifier })
    const { status, body: no } = await ask(`${apps.at('api.x.com')}/2/tweets`, 'POST', { text: 'x' }, bearer(body.access_token))
    expect([status, no.type, no.missing_scopes]).toEqual([403, 'https://api.x.com/2/problems/missing-scopes', ['tweet.write']])
    expect(await ask(`${apps.at('api.x.com')}/2/users/me`)).toMatchObject({ status: 401, body: { title: 'Unauthorized', type: 'about:blank' } })
  })
})

describe('reading', () => {
  it('a post that is gone, and one of an account that shows them to some, is no failure: 200 and the reason', async () => {
    expect(await api('/tweets/12')).toMatchObject({ status: 200, body: { errors: [{ type: 'https://api.x.com/2/problems/resource-not-found', resource_id: '12' }] } })
    const { status, body } = await api(`/tweets?ids=${own('Nobody else')},${own('Our lamp')}`)
    expect([status, body.data.length, body.errors[0].type]).toEqual([200, 1, 'https://api.x.com/2/problems/not-authorized-for-resource'])
  })
  it('writes "&", "<" and ">" as HTML does, and a short address in place of each link', async () => {
    const { body } = await api(`/tweets/${own('My lamp arrived')}`)
    expect(body.data.text).toBe('@fabrikam My lamp arrived broken &amp; nobody answers 😡 &lt;3 weeks')
    const { data } = (await api(`/tweets/${own('Our lamp')}?post.fields=entities`)).body
    expect(data.text).toMatch(/: https:\/\/t\.co\/\w{10} #lamps$/)
    expect(data.entities.urls[0].expanded_url).toBe('https://fabrikam.test/luna/repair?from=x&lang=en')
  })
  it('searches seven days, and takes no end that lies less than ten seconds back', async () => {
    const at = (ms: number) => new Date(time.getTime() + ms).toISOString().replace('.000', '')
    expect((await api('/tweets/search/recent?query=%23lamps')).body.meta.result_count).toBe(3)
    for (const more of [`start_time=${at(-8 * DAY)}`, `end_time=${at(-5_000)}`, 'max_results=5', 'max_results=101', 'start_time=yesterday']) expect({ more, is: await kind(api(`/tweets/search/recent?query=lamps&${more}`)) }).toEqual({ more, is: [400, 'invalid-request'] })
    // an operator that only narrows cannot stand alone
    expect(await kind(api('/tweets/search/recent?query=-is%3Aretweet'))).toEqual([400, 'invalid-request'])
  })
  it('knows its own fields and no others, once each, and none that is empty', async () => {
    for (const more of ['tweet=1', 'user.fields=mail', 'user.fields=']) expect(await kind(api(`/users/me?${more}`))).toEqual([400, 'invalid-request'])
  })
  it('gives page after page, and a last one without a way on', async () => {
    await does('post', { text: '@fabrikam Hello', times: 7 })
    const path = `/users/${xAccount('fabrikam')}/mentions?max_results=5`
    const first = (await api(path)).body
    const second = (await api(`${path}&pagination_token=${first.meta.next_token}`)).body
    expect([first.data.length, second.data.length, second.meta.next_token]).toEqual([5, 4, undefined])
    expect(await kind(api(`${path}&pagination_token=x`))).toEqual([400, 'invalid-request'])
  })
  it('clicks are for whoever has written the post, and for 30 days', async () => {
    const { body } = await api(`/tweets?ids=${own('Our lamp')},${own('Old news')},${own('My lamp')}&post.fields=non_public_metrics`)
    expect(body.data.map((one: any) => one.non_public_metrics?.url_link_clicks)).toEqual([77, undefined, undefined])
    expect(body.errors).toHaveLength(2)
  })
})

describe('writing a post', () => {
  it('more than 280 signs, counted as X does, only from an account that pays', async () => {
    const text = `${'a'.repeat(256)} 💡 https://fabrikam.test/x`
    expect(xSigns(text)).toBe(283)
    expect(await kind(writes({ text }))).toEqual([400, 'invalid-request'])
    expect((await writes({ text }, {}, 'adam')).status).toBe(201)
  })
  it('the same text again within a day, an answer to somebody who has not named the account, and a post that is gone', async () => {
    expect((await writes({ text: 'Once' })).status).toBe(201)
    expect(await writes({ text: 'Once' })).toMatchObject({ status: 403, body: { type: 'about:blank', detail: 'You are not allowed to create a Tweet with duplicate content.' } })
    later(DAY + MINUTE)
    expect((await writes({ text: 'Once' })).status).toBe(201)
    const answers = (post: string) => writes({ text: `To ${post}`, reply: { in_reply_to_tweet_id: post } })
    expect((await answers(own('My lamp arrived'))).status).toBe(201)
    expect(await answers(own('Lamps for every room'))).toMatchObject({ status: 403, body: { detail: expect.stringContaining('not been mentioned') } })
    expect((await answers('12')).status).toBe(403)
  })
  it('a key against repeats gives the first answer again, and with another post it is a mistake', async () => {
    const key = { 'idempotency-key': 'run-1/make-1-0' }
    const [first, second] = [await writes({ text: 'Keyed' }, key), await writes({ text: 'Keyed' }, key)]
    expect([second.body, second.headers.get('idempotency-replayed')]).toEqual([first.body, 'true'])
    expect(await kind(writes({ text: 'Another' }, key))).toEqual([422, 'idempotency-key-mismatch'])
    await does('forgets_keys', { on: true })
    expect((await writes({ text: 'Keyed' }, key)).status).toBe(403)
  })
  it('takes a file of the account that is ready, and no other', async () => {
    const { data: { id } } = (await api('/media/upload', 'POST', { media: PNG, media_category: 'tweet_image' })).body
    expect((await writes({ text: 'Look', media: { media_ids: [id] } }, {}, 'adam')).status).toBe(400)
    expect((await writes({ text: 'Look', media: { media_ids: [id] } })).status).toBe(201)
    expect(await kind(api('/media/upload', 'POST', { media: 'bm8=', media_category: 'tweet_image' }))).toEqual([400, 'invalid-request'])
    await does('works_on_videos_for', { seconds: 30 })
    const film = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42')])
    const video = (await api('/media/upload/initialize', 'POST', { media_type: 'video/mp4', total_bytes: film.length, media_category: 'tweet_video' })).body.data.id
    // a part that is missing
    expect(await kind(api(`/media/upload/${video}/finalize`, 'POST'))).toEqual([400, 'invalid-request'])
    for (let count = 0; count < 2; count++) await api(`/media/upload/${video}/append`, 'POST', { media: film.toString('base64'), segment_index: 0 })
    expect((await api(`/media/upload/${video}/finalize`, 'POST')).body.data.processing_info.state).toBe('in_progress')
    expect(await writes({ text: 'Film', media: { media_ids: [video] } })).toMatchObject({ status: 400, body: { errors: [{ message: 'Your media IDs are invalid.' }] } })
    later(31_000)
    expect((await api(`/media/upload?command=STATUS&media_id=${video}`)).body.data.processing_info.state).toBe('succeeded')
    expect((await writes({ text: 'Film', media: { media_ids: [video] } })).status).toBe(201)
  })
  it('costs credits, and without them nothing goes', async () => {
    await does('credits', { left: 5 })
    expect((await writes({ text: 'Three' })).status).toBe(201)
    expect(await kind(writes({ text: 'Two are left' }))).toEqual([402, 'credits-depleted'])
    expect(await kind(api(`/tweets?ids=${own('Our lamp')},${own('Old news')},${own('My lamp')}`))).toEqual([402, 'credits-depleted'])
  })
  it('a program that may write and not read, and an account that is closed', async () => {
    await does('only_writes', { on: true })
    expect((await writes({ text: 'Written' })).status).toBe(201)
    expect((await api('/users/me')).status).toBe(200)
    expect(await api('/tweets/12')).toMatchObject({ status: 403, body: { type: 'https://api.x.com/2/problems/client-forbidden', reason: 'client-not-enrolled' } })
    expect(await kind(writes({ text: 'x' }, {}, 'victor'))).toEqual([403, 'user-suspended'])
  })
  it('a hundred posts in a quarter of an hour, and then a time to wait for', async () => {
    let answer = await writes({ text: 'Post 0' })
    for (let count = 1; count <= 100; count++) answer = await writes({ text: `Post ${count}` })
    expect([answer.status, Number(answer.headers.get('retry-after')) > 0, answer.headers.get('x-rate-limit-remaining')]).toEqual([429, true, '0'])
    expect(Number(answer.headers.get('x-rate-limit-reset')) * 1_000).toBeGreaterThan(time.getTime())
  })
  it('an account that calls itself something else, and a post that somebody deletes in the app', async () => {
    await does('renamed', { as: 'mia', name: 'Fabrikam Lamps' })
    expect((await api('/users/me')).body.data).toMatchObject({ name: 'Fabrikam Lamps', username: 'fabrikam' })
    const { post } = (await does('post', { text: 'Hello', as: 'kim' })) as { post: string }
    await does('delete_post', { post })
    expect((await api(`/tweets/${post}`)).body.data).toBeUndefined()
    expect(await kind(api('/tweets', 'POST', { text: 'Hi', reply: { in_reply_to_tweet_id: post } }))).toEqual([403, 'about:blank'])
  })
  it('only an own post is deleted, and once', async () => {
    const post = own('Our lamp')
    expect((await api(`/tweets/${own('My lamp')}`, 'DELETE')).status).toBe(403)
    expect((await api(`/tweets/${post}`, 'DELETE')).body).toEqual({ data: { deleted: true } })
    expect(await kind(api(`/tweets/${post}`, 'DELETE'))).toEqual([404, 'resource-not-found'])
  })
})

describe('messages and lists', () => {
  it('a message goes to whoever takes one, and the others have a reason of their own', async () => {
    const to = (handle: string) => api(`/dm_conversations/with/${xAccount(handle)}/messages`, 'POST', { text: 'Hello' })
    expect((await to('kim_kunde')).status).toBe(201)
    expect([await kind(to('una_oneill')), await kind(to('percy_100')), await kind(to('victor_views'))]).toEqual([[403, 'dm-recipient-not-accepting'], [403, 'dm-recipient-blocks-sender'], [404, 'dm-recipient-not-found']])
    // whoever has written first can be answered
    await does('message', { text: 'Hello', as: 'una' })
    expect((await to('una_oneill')).status).toBe(201)
  })
  it('shows the messages of 30 days', async () => {
    const texts = async () => ((await api('/dm_events?event_types=MessageCreate')).body.data ?? []).map((one: any) => one.text)
    expect(await texts()).toEqual(['Hello, where is my order?'])
    later(31 * DAY)
    expect(await texts()).toEqual([])
  })
  it('only its owner puts somebody on a list, and a private one is there for nobody else', async () => {
    const [press, theirs, secret] = [['fabrikam', 'Press'], ['northwind_lamps', 'Lamps'], ['northwind_lamps', 'Secret']].map(([by, name]) => state().lists.find((one: any) => one.by === by && one.name === name).list)
    const puts = (list: string) => api(`/lists/${list}/members`, 'POST', { user_id: xAccount('kim_kunde') })
    for (let count = 0; count < 2; count++) expect((await puts(press)).body).toEqual({ data: { is_member: true } })
    expect((await api(`/lists/${press}/members`)).body.meta.result_count).toBe(2)
    expect([(await puts(theirs)).status, (await puts(secret)).status, (await api(`/lists/${secret}`)).body.data]).toEqual([403, 404, undefined])
    expect((await api(`/lists/${press}/members/${xAccount('kim_kunde')}`, 'DELETE')).body).toEqual({ data: { is_member: false } })
  })
})

it('a command with a mistake does nothing and says why', () => {
  for (const [command, input] of [['post', { text: 'x', as: 'nobody' }], ['post', { text: 'x', times: 0 }], ['post', { text: 'x', answers: '12' }], ['credits', { left: -1 }], ['renamed', { as: 'nobody', name: 'x' }], ['renamed', { as: 'mia' }], ['delete_post', { post: '12' }], ['lists_are_behind', { seconds: 1.5 }], ['only_writes', { off: true }]] as const) expect(() => does(command, input)).toThrow()
})
