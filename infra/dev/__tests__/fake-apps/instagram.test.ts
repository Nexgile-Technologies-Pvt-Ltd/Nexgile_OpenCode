/** The made-up Instagram (APP-2, #2147). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/instagram.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { DEV_INSTAGRAM, type FakeApps, INSTAGRAM_PEOPLE, INSTAGRAM_SCOPES, instagramAccount, instagramPerson, instagramToken, jpegOf, startFakeApps } from '../../fake-apps.ts'
import { fieldsIn } from '../../fake-apps/instagram.ts'
import { ask, bearer, form, sentTo, startApp, type TestApp } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000]
let apps: FakeApps
let store: TestApp
let time = START
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
const FILES: Record<string, Uint8Array> = {
  '/lamp.jpg': jpegOf(1_080, 1_350), '/wide.jpg': jpegOf(2_000, 1_000), '/big.jpg': jpegOf(1_080, 1_080, 8 * 1024 * 1024 + 1), '/no.jpg': Buffer.from('no picture'), '/lamp.png': Buffer.from('iVBORw0KGgoAAAANSUhEUg==', 'base64'),
  '/film.mp4': Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42')]),
}
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => time })
  store = startApp()
  store.answers = ({ path }) => (FILES[path] ? new Response(new Uint8Array(FILES[path])) : new Response(null, { status: 404 }))
})
afterAll(() => { apps.stop(); store.stop() })
beforeEach(() => {
  time = START
  apps.reset()
})

const does = (command: string, input: object = {}) => apps.do('instagram', command, input) as any
const state = () => apps.state('instagram') as any
const api = (path: string, method = 'GET', body?: unknown, person = 'mia') => ask(`${apps.at('graph.instagram.com')}/v27.0${path}`, method, body, bearer(instagramToken(person)))
const no = async (answer: ReturnType<typeof api>) => { const { status, body } = await answer; return [status, body.error.code, body.error.error_subcode] }
const post = (words: string): string => state().posts.find((one: any) => one.text.startsWith(words)).post
const comment = (words: string): string => state().comments.find((one: any) => one.text.includes(words)).comment
const [OURS, KIM] = [instagramAccount('fabrikam_lamps'), instagramPerson('fabrikam_lamps', 'kim_kunde')]
const makes = (body: object, person = 'mia') => api('/me/media', 'POST', body, person)
const file = (name: string) => `${store.url}/${name}`

describe('signing in', () => {
  const BACK = 'http://127.0.0.1:4150/connect/callback'
  const page = (more: Record<string, string> = {}) => ask(`${apps.at('www.instagram.com')}/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: DEV_INSTAGRAM.clientId, redirect_uri: BACK, state: 's', scope: INSTAGRAM_SCOPES.join(','), as: 'mia', ...more })}`)
  const token = (code: string, secret: string = DEV_INSTAGRAM.clientSecret) => ask(`${apps.at('api.instagram.com')}/oauth/access_token`, 'POST', form({ grant_type: 'authorization_code', code, redirect_uri: BACK, client_id: DEV_INSTAGRAM.clientId, client_secret: secret }))
  const long = (query: Record<string, string>, what = 'access_token') => ask(`${apps.at('graph.instagram.com')}/${what}?${new URLSearchParams(query)}`)
  const signIn = async (more: Record<string, string> = {}): Promise<any> => (await token(sentTo(await page(more)).get('code')!)).body.data[0]

  it('gives an access for an hour, which becomes one for 60 days, and that is renewed with itself after a day', async () => {
    const said = await signIn()
    expect(said).toMatchObject({ permissions: INSTAGRAM_SCOPES.join(','), user_id: expect.stringMatching(/^\d+$/) })
    const change = { grant_type: 'ig_exchange_token', client_secret: DEV_INSTAGRAM.clientSecret, access_token: said.access_token }
    expect(await long({ ...change, client_secret: 'x' })).toMatchObject({ status: 400, body: { error: { code: 101 } } })
    const { body } = await long(change)
    expect(body).toMatchObject({ token_type: 'bearer', expires_in: 5_183_944 })
    const renew = (access_token: string) => long({ grant_type: 'ig_refresh_token', access_token }, 'refresh_access_token')
    expect((await renew(body.access_token)).status).toBe(400)
    later(DAY + MINUTE)
    // the first one has ended, and the long one has not
    expect((await renew(said.access_token)).body.error).toMatchObject({ code: 190, error_subcode: 463 })
    const again = await renew(body.access_token)
    expect(again.body.expires_in).toBe(5_183_944)
    expect((await ask(`${apps.at('graph.instagram.com')}/v27.0/me?fields=username`, 'GET', undefined, bearer(again.body.access_token))).body.data[0].username).toBe('fabrikam_lamps')
  })
  it('a code counts once, with the secret of the program and at the place where it came', async () => {
    const code = sentTo(await page()).get('code')!
    expect((await token(code, 'x')).status).toBe(400)
    const other = sentTo(await page()).get('code')!
    expect((await token(other)).status).toBe(200)
    expect((await token(other)).body).toMatchObject({ error_type: 'OAuthException', code: 400 })
  })
  it('says no to a right that the sign-in does not have, to no sign-in, and to one that was taken away', async () => {
    const { access_token } = await signIn({ scope: 'instagram_business_basic' })
    expect(await no(ask(`${apps.at('graph.instagram.com')}/v27.0/me/insights?metric=views&period=day&metric_type=total_value`, 'GET', undefined, bearer(access_token)))).toEqual([403, 10, undefined])
    expect(await no(ask(`${apps.at('graph.instagram.com')}/v27.0/me`))).toEqual([400, 190, undefined])
    expect(await no(ask(`${apps.at('graph.instagram.com')}/v27.0/me`, 'GET', undefined, bearer('IGAA-nobody')))).toEqual([400, 190, 460])
  })
  it('an account of a person alone is none for a program', async () => {
    expect(await no(api('/me', 'GET', undefined, 'eddie'))).toEqual([400, 10, undefined])
    expect(INSTAGRAM_PEOPLE).toContain('mia')
  })
})

describe('asking', () => {
  it('reads the fields that somebody names, also those of what lies below, and no unknown one', async () => {
    expect(fieldsIn('id,replies.limit(5){id,text}')).toMatchObject([{ name: 'id' }, { name: 'replies', limit: 5, fields: [{ name: 'id' }, { name: 'text' }] }])
    const { body } = await api('/me/media?fields=caption,comments.limit(1){text,replies{text}}&limit=1&since=0')
    expect(body.data[0]).toMatchObject({ caption: 'Ten seconds, one new bulb.', comments: { data: [{ text: 'مرحبا, how much is the bulb?' }] } })
    for (const fields of ['id,likes', 'id,', 'comments{id', 'comments{id}}']) expect(await no(api(`/me/media?fields=${encodeURIComponent(fields)}`))).toEqual([400, 100, undefined])
    expect(await no(api('/me/media?fields=id&sort=new'))).toEqual([400, 100, undefined])
  })
  it('only this version of the interface, and nothing of another account', async () => {
    expect((await ask(`${apps.at('graph.instagram.com')}/v19.0/me`, 'GET', undefined, bearer(instagramToken('mia')))).body.error.code).toBe(2635)
    for (const path of [`/${post('Nobody at Fabrikam')}`, `/${instagramAccount('globex_shop')}`, '/12345', '/media/x/y']) expect((await api(path)).status).toBe(400)
    expect(await no(api('/12345'))).toEqual([400, 100, 33])
  })
  it('gives page after page, with an address for the next one', async () => {
    await does('post', { text: 'News', times: 7 })
    const first = (await api('/me/media?fields=id&limit=5')).body
    expect([first.data.length, first.paging.next]).toEqual([5, expect.stringContaining('after=')])
    const rest = (await api(`/me/media?fields=id&limit=50&after=${first.paging.cursors.after}`)).body
    expect([rest.data.length, rest.paging.next]).toEqual([6, undefined])
    expect((await api('/me/media?after=x')).status).toBe(400)
  })
  it('conversations twice in a second', async () => {
    const asks = () => api('/me/conversations?platform=instagram')
    expect([(await asks()).status, (await asks()).status]).toEqual([200, 200])
    expect(await asks()).toMatchObject({ status: 400, body: { error: { code: 4, is_transient: true } } })
    later(1_000)
    expect((await asks()).status).toBe(200)
  })
})

describe('publishing', () => {
  it('is done in two steps, and a container counts once', async () => {
    const { body: { id } } = await makes({ image_url: file('lamp.jpg'), caption: 'New #lamps', alt_text: 'A lamp' })
    expect((await api(`/${id}?fields=status_code`)).body.status_code).toBe('FINISHED')
    const publish = () => api('/me/media_publish', 'POST', { creation_id: id })
    const { body: made } = await publish()
    expect(state().posts.at(-1)).toMatchObject({ post: made.id, by: 'fabrikam_lamps', text: 'New #lamps', kind: 'IMAGE', files: [{ shows: 'A lamp' }] })
    expect(await no(publish())).toEqual([400, 24, 2207008])
    expect((await api(`/${id}?fields=status_code`)).body.status_code).toBe('PUBLISHED')
    expect((await api('/me/content_publishing_limit?fields=quota_usage,config')).body.data).toEqual([{ quota_usage: 1, config: { quota_total: 100, quota_duration: 86_400 } }])
  })
  it('fetches a JPEG of 4:5 to 1.91:1 with at most 8 MiB, from an address that answers', async () => {
    for (const [name, is] of [['lamp.png', [400, 36001, 2207005]], ['no.jpg', [400, 36001, 2207005]], ['big.jpg', [400, 36000, 2207004]], ['wide.jpg', [400, 36003, 2207009]], ['gone.jpg', [400, 9004, 2207052]]] as const) expect({ name, is: await no(makes({ image_url: file(name) })) }).toEqual({ name, is: [...is] })
    // Meta does not come into a house: only this machine plays the world outside
    expect(await no(makes({ image_url: 'https://files.fabrikam.test/lamp.jpg' }))).toEqual([400, 9004, 2207052])
    expect(await no(makes({ caption: 'Only text' }))).toEqual([400, 100, undefined])
  })
  it('a text has at most 2,200 signs, 30 words with # and 20 names', async () => {
    const wants = (caption: string) => no(makes({ image_url: file('lamp.jpg'), caption }))
    expect([await wants('a'.repeat(2_201)), await wants('#a '.repeat(31)), await wants('@ab '.repeat(21))]).toEqual([[400, 36004, 2207010], [400, 100, undefined], [400, 100, 2207040]])
  })
  it('a row has 2 to 10 pictures, each made for it and used once', async () => {
    const part = async () => (await makes({ image_url: file('lamp.jpg'), is_carousel_item: true, alt_text: 'One' })).body.id
    const row = (children: string[]) => makes({ media_type: 'CAROUSEL', children: children.join(','), caption: 'Row' })
    const [one, two] = [await part(), await part()]
    expect(await no(row([one]))).toEqual([400, 100, 2207028])
    const single = (await makes({ image_url: file('lamp.jpg') })).body.id
    expect(await no(row([one, single]))).toEqual([400, 24, 2207006])
    const { body } = await row([one, two])
    expect(await no(row([one, two]))).toEqual([400, 24, 2207006])
    // a part alone is no post
    expect(await no(api('/me/media_publish', 'POST', { creation_id: one }))).toEqual([400, 24, 2207008])
    await api('/me/media_publish', 'POST', { creation_id: body.id })
    expect(state().posts.at(-1)).toMatchObject({ kind: 'CAROUSEL_ALBUM', files: [{ shows: 'One' }, { shows: 'One' }] })
  })
  it('a video is worked on first, and one that cannot be used never becomes a post', async () => {
    await does('works_on_videos_for', { seconds: 30 })
    const film = { media_type: 'REELS', video_url: file('film.mp4'), caption: 'Film', share_to_feed: true }
    expect(await no(makes({ ...film, media_type: 'VIDEO' }))).toEqual([400, 100, 2207023])
    const { body: { id } } = await makes(film)
    const publish = () => api('/me/media_publish', 'POST', { creation_id: id })
    expect(await no(publish())).toEqual([400, 9007, 2207027])
    later(31_000)
    expect((await publish()).status).toBe(200)
    await does('videos_break', { with: '2207026' })
    const broken = (await makes(film)).body.id
    later(31_000)
    expect((await api(`/${broken}?fields=status_code,status`)).body).toMatchObject({ status_code: 'ERROR', status: '2207026' })
    expect((await no(api('/me/media_publish', 'POST', { creation_id: broken })))[2]).toBe(2207032)
  })
  it('a container is gone after a day, 100 posts are a day, and an account can be held back', async () => {
    const { body: { id } } = await makes({ image_url: file('lamp.jpg') })
    later(DAY + MINUTE)
    expect((await api(`/${id}?fields=status_code`)).body.status_code).toBe('EXPIRED')
    await does('posts_left', { left: 0 })
    const next = (await makes({ image_url: file('lamp.jpg') })).body.id
    expect(await no(api('/me/media_publish', 'POST', { creation_id: next }))).toEqual([400, 9, 2207042])
    await does('restrict', { account: 'mia' })
    expect(await no(makes({ image_url: file('lamp.jpg') }))).toEqual([400, 25, 2207050])
  })
  it('no program deletes or changes a post', async () => {
    for (const method of ['DELETE', 'POST']) expect(await no(api(`/${post('Our lamp Luna')}`, method))).toEqual([400, 100, 33])
  })
})

describe('comments and messages', () => {
  it('an answer to an answer stands below the first comment, and has at most 300 signs', async () => {
    const top = comment('Does it also fit')
    const says = (id: string, message: string) => api(`/${id}/replies?${new URLSearchParams({ message })}`, 'POST')
    const { body } = await says(comment('Yes, every Luna'), 'And the one of 2010 too.')
    expect((await api(`/${top}/replies?fields=text,parent_id`)).body.data).toMatchObject([{ text: 'Yes, every Luna has the same ring.' }, { id: body.id, text: 'And the one of 2010 too.', parent_id: top }])
    expect(await no(says(top, 'a'.repeat(301)))).toEqual([400, 100, undefined])
    expect(await no(says(top, ' '))).toEqual([400, 100, undefined])
  })
  it('one that is hidden takes no answer, an own one is never hidden, and a deleted one takes its answers with it', async () => {
    const [bad, top, ours] = [comment('You are all'), comment('Does it also fit'), comment('Yes, every Luna')]
    expect((await api(`/${bad}?hide=true`, 'POST')).body).toEqual({ success: true })
    expect((await api(`/${bad}?fields=hidden`)).body.hidden).toBeTrue()
    expect(await no(api(`/${bad}/replies?message=No`, 'POST'))).toEqual([400, 100, undefined])
    await api(`/${ours}?hide=true`, 'POST')
    expect((await api(`/${ours}?fields=hidden`)).body.hidden).toBeFalse()
    await api(`/${top}`, 'DELETE')
    for (const gone of [top, ours]) expect(await no(api(`/${gone}`))).toEqual([400, 100, 33])
  })
  it('a message is an answer within 24 hours, with at most 1,000 bytes, or a picture that can be fetched', async () => {
    const says = (message: object, to = KIM, more: object = {}) => api('/me/messages', 'POST', { recipient: { id: to }, message, ...more })
    expect((await says({ text: 'It is on its way' })).body).toMatchObject({ recipient_id: KIM, message_id: expect.any(String) })
    expect((await says({ attachments: { type: 'image', payload: { url: file('lamp.png') } } })).status).toBe(200)
    expect(await no(says({ text: 'ä'.repeat(501) }))).toEqual([400, 100, undefined])
    expect(await no(says({ attachments: { type: 'image', payload: { url: file('gone.jpg') } } }))).toEqual([400, 9004, 2207052])
    expect(await no(says({ text: 'Hello' }, instagramPerson('fabrikam_lamps', 'una_oneill')))).toEqual([403, 10, 2534022])
    expect(await no(says({ text: 'Hello' }, instagramPerson('fabrikam_lamps', 'percy_100')))).toEqual([400, 100, 2534014])
    later(4 * HOUR)
    expect(await no(says({ text: 'Too late' }))).toEqual([403, 10, 2534022])
    // the longer time for a person needs a look of Meta at the program
    expect(await no(says({ text: 'Too late' }, KIM, { tag: 'HUMAN_AGENT' }))).toEqual([403, 10, 2018278])
  })
  it('shows the last 20 messages of a talk', async () => {
    await does('message', { text: 'Hello?', times: 30 })
    const { body } = await api(`/me/conversations?platform=instagram&user_id=${KIM}&fields=${encodeURIComponent('messages.limit(50){message}')}`)
    expect(body.data[0].messages.data).toHaveLength(20)
  })
})

describe('numbers', () => {
  it('those of a post are for its kind', async () => {
    const asks = (words: string, metric: string) => api(`/${post(words)}/insights?metric=${metric}`)
    expect((await asks('Our lamp Luna', 'views,profile_visits')).body.data.map((one: any) => one.name)).toEqual(['views', 'profile_visits'])
    expect(await no(asks('Ten seconds', 'profile_visits'))).toEqual([400, 100, undefined])
    expect(await no(asks('Our lamp Luna', 'impressions'))).toEqual([400, 100, undefined])
  })
  it('those of an account are for at most 30 days', async () => {
    const until = Math.floor(time.getTime() / 1_000)
    const asks = (days: number, more = '&metric_type=total_value') => api(`/${OURS}/insights?metric=reach&period=day&since=${until - days * 86_400}&until=${until}${more}`)
    expect((await asks(30)).body.data[0].total_value).toEqual({ value: 6_900 })
    expect(await no(asks(31))).toEqual([400, 100, undefined])
    expect(await no(asks(7, ''))).toEqual([400, 100, undefined])
  })
})

it('a command with a mistake does nothing and says why', () => {
  for (const [command, input] of [['post', { text: 'x', as: 'nobody' }], ['comment', { post: '12', text: 'x' }], ['comment', { post: 'Our lamp Luna', text: 'x', times: 0 }], ['message', { text: 'x', to: 'nobody' }], ['works_on_videos_for', { seconds: 1.5 }], ['posts_left', { left: -1 }], ['delete_post', { post: '12' }], ['flat_answers', { off: true }]] as const) expect(() => does(command, input)).toThrow()
})
