/** The made-up LinkedIn (APP-1, #2146). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/linkedin.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { DEV_LINKEDIN, type FakeApps, linkedInPage, linkedInPerson, linkedInToken, startFakeApps } from '../../fake-apps.ts'
import { LINKEDIN_SCOPES } from '../../fake-apps/linkedin.ts'
import { ask, form, notRefused, sentTo, type Wrong } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
let apps: FakeApps
let time = START
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = START
  apps.reset()
})

const [OURS, OUTDOOR] = [`urn:li:organization:${linkedInPage('fabrikam')}`, `urn:li:organization:${linkedInPage('outdoor')}`]
const ME = `urn:li:person:${linkedInPerson('member@acme.test')}`
const VERSION = { 'linkedin-version': '202611', 'x-restli-protocol-version': '2.0.0' }
const FINDS = { 'x-restli-method': 'FINDER' }
const does = (command: string, input: object = {}) => apps.do('linkedin', command, input)
const state = () => apps.state('linkedin') as any
const api = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}, person = 'mia') => ask(`${apps.at('api.linkedin.com')}/rest${path}`, method, body, { authorization: `Bearer ${linkedInToken(person)}`, ...VERSION, ...headers })
const code = async (answer: ReturnType<typeof api>) => { const { status, body } = await answer; return [status, body.code] }
const post = (more: object = {}) => ({ author: OURS, commentary: 'Hello', visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: 'PUBLISHED', ...more })
const makes = (more: object = {}, person = 'mia') => api('/posts', 'POST', post(more), {}, person)
const first = () => state().posts.find((one: any) => one.text.startsWith('Our new lamp'))
/** Brackets too: they are signs of the address. */
const enc = (text: string) => encodeURIComponent(text).replaceAll('(', '%28').replaceAll(')', '%29')

describe('signing in', () => {
  const SITE = () => apps.at('www.linkedin.com')
  const BACK = 'http://127.0.0.1:4150/connect/callback'
  const page = (more: Record<string, string> = {}) => ask(`${SITE()}/oauth/v2/authorization?${new URLSearchParams({ response_type: 'code', client_id: DEV_LINKEDIN.clientId, redirect_uri: BACK, state: 's', scope: LINKEDIN_SCOPES.join(' '), as: 'mia', ...more })}`)
  const token = (fields: Record<string, string>) => ask(`${SITE()}/oauth/v2/accessToken`, 'POST', form({ client_id: DEV_LINKEDIN.clientId, client_secret: DEV_LINKEDIN.clientSecret, ...fields }))
  it('gives a token for sixty days, and one for a year that a renewal gives back as it was', async () => {
    const back = sentTo(await page())
    expect(back.get('state')).toBe('s')
    const { status, body } = await token({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK })
    expect([status, body.refresh_token_expires_in, body.token_type]).toEqual([200, 365 * 86_400, undefined])
    later(10 * 86_400_000)
    const again = (await token({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).body
    expect([again.refresh_token, again.refresh_token_expires_in]).toEqual([body.refresh_token, 355 * 86_400])
    expect((await ask(`${apps.at('api.linkedin.com')}/v2/me`, 'GET', undefined, { authorization: `Bearer ${again.access_token}` })).body).toMatchObject({ localizedFirstName: 'Mia', id: linkedInPerson('member@acme.test') })
    // a code counts once
    expect((await token({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK })).status).toBe(400)
    later(355 * 86_400_000)
    expect((await token({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).status).toBe(400)
  })
  it('sends a person back with its own words when LinkedIn has not let the program in, or when they say no', async () => {
    await does('let_in', { scopes: ['r_basicprofile', 'w_member_social'] })
    expect(Object.fromEntries(sentTo(await page()))).toEqual({ error: 'unauthorized_scope_error', error_description: 'Scope "rw_organization_admin" is not authorized for your application', state: 's' })
    expect(sentTo(await page({ scope: 'r_basicprofile w_member_social' })).get('code')).toBeString()
    expect(Object.fromEntries(sentTo(await page({ scope: 'r_basicprofile', as: '' })))).toMatchObject({ error: 'user_cancelled_authorize', state: 's' })
  })
  it('takes no PKCE at the address for programs with a secret, and no wrong secret', async () => {
    expect((await page({ code_challenge: 'x', code_challenge_method: 'S256' })).status).toBe(400)
    const back = sentTo(await page())
    const fields = { grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK }
    expect((await token({ ...fields, code_verifier: 'x' })).status).toBe(400)
    expect(await token({ ...fields, client_secret: 'x' })).toMatchObject({ status: 401, body: { error_description: 'Client authentication failed' } })
  })
  it('knows no other token, and says of an old one that it has ended', async () => {
    const as = (authorization: string) => code(api('/organizationAcls?q=roleAssignee', 'GET', undefined, { authorization }))
    expect([await as(''), await as('Bearer x')]).toEqual([[401, 'EMPTY_ACCESS_TOKEN'], [401, 'REVOKED_ACCESS_TOKEN']])
    apps.fault({ fault: 'token_ended', service: 'linkedin' })
    expect(await code(api('/organizationAcls?q=roleAssignee'))).toEqual([401, 'EXPIRED_ACCESS_TOKEN'])
  })
})

it('wants a version of the last twelve months with every call', async () => {
  const of = (headers: Record<string, string>) => code(ask(`${apps.at('api.linkedin.com')}/rest/organizationAcls?q=roleAssignee`, 'GET', undefined, { authorization: `Bearer ${linkedInToken('mia')}`, 'x-restli-protocol-version': '2.0.0', ...headers }))
  expect(await of({})).toEqual([400, 'VERSION_MISSING'])
  for (const version of ['202602', '202704', '2026-11', '202613']) expect([version, ...(await of({ 'linkedin-version': version }))]).toEqual([version, 426, 'NONEXISTENT_VERSION'])
  for (const version of ['202603', '202703']) expect([version, (await of({ 'linkedin-version': version }))[0]]).toEqual([version, 200])
  expect(await of({ 'linkedin-version': '202611', 'x-restli-protocol-version': '1.0.0' })).toEqual([400, 'ILLEGAL_ARGUMENT'])
})

it('reads brackets, commas and colons of an address as signs of it, and the same signs in a value only when they are encoded', async () => {
  const [name, day] = [enc(OURS), 86_400_000]
  const range = `(timeRange:(start:${START.getTime() - 9 * day},end:${START.getTime() - 5 * day}),timeGranularityType:DAY)`
  const numbers = (times: string, page = name) => api(`/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${page}&timeIntervals=${times}`)
  expect((await numbers(range)).body.elements.length).toBeGreaterThan(2)
  expect(await notRefused([
    ['brackets that are encoded', () => numbers(enc(range)), 400, 'Invalid query parameters'],
    ['a name that is not encoded', () => numbers(range, OURS), 400, 'Invalid query parameters'],
    ['a name in the path that is not encoded', () => api(`/posts/${first().post}`), 400, 'Syntax exception in path variables'],
    ['days before the last year', () => numbers(`(timeRange:(start:${START.getTime() - 500 * day}),timeGranularityType:DAY)`), 400, 'the last 12 months'],
  ])).toEqual([])
  expect((await api(`/organizationsLookup?ids=List(${linkedInPage('northwind')},1)`)).body).toMatchObject({ statuses: { [linkedInPage('northwind')]: 200, 1: 404 }, results: { [linkedInPage('northwind')]: { localizedName: 'Northwind Lamps' } } })
})

describe('who may do what', () => {
  it('a page is written for by those who look after it, and its numbers are read by its administrators', async () => {
    const numbers = (person: string) => api(`/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${enc(OURS)}`, 'GET', undefined, {}, person)
    expect([(await numbers('mia')).status, (await numbers('victor')).status, (await numbers('nora')).status]).toEqual([200, 403, 403])
    expect(await code(makes({}, 'victor'))).toEqual([403, 'ACCESS_DENIED'])
    expect(await code(makes({ author: `urn:li:organization:${linkedInPage('northwind')}` }))).toEqual([403, 'ACCESS_DENIED'])
    expect((await makes({}, 'adam')).status).toBe(201)
    // nobody writes in the name of somebody else
    expect((await makes({ author: ME }, 'adam')).status).toBe(403)
    // the whole page is for its administrator, its name for everybody
    expect((await api(`/organizations/${linkedInPage('outdoor')}`)).body.message).toContain('ADMIN_ONLY')
    expect((await api(`/organizationsLookup?ids=List(${linkedInPage('outdoor')})`)).status).toBe(200)
  })
  it('the posts and the comments of a person are read by nobody', async () => {
    expect((await api(`/posts?author=${enc(ME)}&q=author`, 'GET', undefined, FINDS)).body.message).toContain('partnerApiPostsExternal.FINDER-author')
    const mine = state().posts.find((one: any) => one.by === 'mia')
    expect(await code(api(`/socialActions/${enc(mine.post)}/comments`))).toEqual([403, 'ACCESS_DENIED'])
  })
  it('a program has only what LinkedIn let it have, whatever its token once said', async () => {
    await does('let_in', { scopes: ['r_basicprofile', 'w_member_social'] })
    expect((await makes({ author: ME })).status).toBe(201)
    expect(await code(makes())).toEqual([403, 'ACCESS_DENIED'])
    expect(await code(api('/organizationAcls?q=roleAssignee'))).toEqual([403, 'ACCESS_DENIED'])
  })
})

describe('a post', () => {
  it('needs a stroke before every sign that means something', async () => {
    const wrong: Wrong[] = ['(', ')', '[', ']', '{', '}', '<', '>', '@', '|', '~', '_', '*', '\\'].map((sign) => [`${sign} alone`, () => makes({ commentary: `a ${sign} b` }), 400, 'reserved character is not escaped'] as const)
    expect(await notRefused(wrong)).toEqual([])
    expect((await makes({ commentary: 'a \\( b \\@c \\#1 {hashtag|\\#|Repair\\_Day} @[Fabrikam Outdoor]('.concat(`${OUTDOOR}) #lamps`) })).status).toBe(201)
    expect(state().posts.at(-1)).toMatchObject({ text: 'a ( b @c #1 #Repair_Day Fabrikam Outdoor #lamps', tags: ['Repair_Day', 'lamps'], names: ['outdoor'] })
    // a name that is not the one of the page is text and leads nowhere
    await makes({ commentary: `@[Outdoors](${OUTDOOR})` })
    expect(state().posts.at(-1)).toMatchObject({ text: 'Outdoors', names: [] })
  })
  it('refuses what is too long, half, wrong or there already', async () => {
    const image = async () => (await api('/images?action=initializeUpload', 'POST', { initializeUploadRequest: { owner: OURS } })).body.value
    const { image: empty } = await image()
    expect((await makes({ commentary: 'a'.repeat(3_000) })).status).toBe(201)
    await makes()
    expect(await notRefused([
      ['3,001 signs', () => makes({ commentary: 'b'.repeat(3_001) }), 400, 'FIELD_LENGTH_TOO_LONG'],
      ['the same again', () => makes(), 422, 'Content is a duplicate of urn:li:share:'],
      ['nothing', () => makes({ commentary: '' }), 400, 'INVALID_VALUE_BLANK_FIELD'],
      ['no visibility', () => makes({ visibility: undefined }), 400, 'visibility field is required'],
      ['a page for its contacts', () => makes({ visibility: 'CONNECTIONS' }), 400, 'visibility cannot be set'],
      ['a draft', () => makes({ lifecycleState: 'DRAFT' }), 400, 'lifecycleState cannot be set'],
      ['a field that is not known', () => makes({ mood: 'good' }), 403, 'Unpermitted fields present in REQUEST_BODY'],
      ['a link without a title', () => makes({ content: { article: { source: 'https://fabrikam.test' } } }), 400, 'content.article.title field is required'],
      ['a picture without its bytes', () => makes({ content: { media: { id: empty } } }), 422, 'is not available'],
      ['a picture that is not there', () => makes({ content: { media: { id: 'urn:li:image:x' } } }), 400, 'The URN ID provided is invalid'],
      ['a picture and a link', () => makes({ content: { media: { id: empty }, article: {} } }), 400, 'content cannot be set'],
      ['no list of LinkedIn', () => api(`/posts?author=${enc(OURS)}&q=author`), 400, 'Invalid query parameters'],
      ['too many on a page', () => api(`/posts?author=${enc(OURS)}&q=author&count=101`, 'GET', undefined, FINDS), 400, 'Invalid query parameters'],
    ])).toEqual([])
  })
  it('takes the bytes of a picture at an address of its own, and works on them for a while', async () => {
    const { image, uploadUrl: there } = (await api('/images?action=initializeUpload', 'POST', { initializeUploadRequest: { owner: OURS } })).body.value
    const uploadUrl = there.replace('https://www.linkedin.com', apps.at('www.linkedin.com'))
    const status = async () => (await api(`/images/${enc(image)}`)).body.status
    await does('reads_files_for', { seconds: 30 })
    expect(await status()).toBe('WAITING_UPLOAD')
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect((await ask(uploadUrl, 'PUT', png)).status).toBe(401)
    expect((await ask(uploadUrl, 'PUT', png, { authorization: `Bearer ${linkedInToken('mia')}` })).status).toBe(201)
    expect([await status(), (await makes({ content: { media: { id: image } } })).status]).toEqual(['PROCESSING', 422])
    later(31_000)
    expect([await status(), (await makes({ content: { media: { id: image, altText: 'A lamp' } } })).status]).toEqual(['AVAILABLE', 201])
    // a program that may only write in the name of a person does not hear how far a file is
    await does('let_in', { scopes: ['r_basicprofile', 'w_member_social'] })
    expect(await api(`/images/${enc(image)}`)).toMatchObject({ status: 403, body: { message: expect.stringContaining('Accessing this image resource is forbidden') } })
  })
  it('changes only with its own method, and is gone after the first delete, however often it is asked', async () => {
    const path = `/posts/${enc(first().post)}`
    const change = { patch: { $set: { commentary: 'New' } } }
    expect(await code(api(path, 'POST', change))).toEqual([400, 'ILLEGAL_ARGUMENT'])
    expect((await api(path, 'POST', change, { 'x-restli-method': 'PARTIAL_UPDATE' })).status).toBe(204)
    expect(state().posts.find((one: any) => one.text === 'New')).toMatchObject({ isEdited: true })
    for (let i = 0; i < 2; i++) expect((await api(path, 'DELETE')).status).toBe(204)
    expect(await code(api(path))).toEqual([404, 'NOT_FOUND'])
  })
})

describe('comments', () => {
  const comments = (urn: string) => `/socialActions/${enc(urn)}/comments`
  it('one step below a post and one below a comment, and no more', async () => {
    const { activity, comments: [one, below] } = first()
    const answer = (parent: string, more: object = {}) => api(comments(parent), 'POST', { actor: OURS, object: activity, message: { text: 'Yes' }, parentComment: parent, ...more })
    const made = await answer(one.comment)
    expect([made.status, made.headers.get('x-restli-id'), made.body.agent]).toEqual([201, made.body.id, ME])
    expect(await notRefused([
      ['below an answer', () => answer(below.comment), 400, 'parentComment cannot be set'],
      ['without the comment', () => answer(one.comment, { parentComment: undefined }), 400, 'parentComment cannot be set'],
      ['of another post', () => answer(one.comment, { object: 'urn:li:activity:1' }), 400, 'object cannot be set'],
      ['with a picture', () => answer(one.comment, { content: [] }), 403, 'Unpermitted fields present in REQUEST_BODY'],
      ['1,251 signs', () => answer(one.comment, { message: { text: 'a'.repeat(1_251) } }), 400, 'FIELD_LENGTH_TOO_LONG'],
    ])).toEqual([])
    expect((await api(comments(one.comment))).body.elements).toHaveLength(2)
    // somebody else's comment does not go, and with a comment its answers go too
    expect((await api(`${comments(activity)}/${one.comment.split(',')[1].slice(0, -1)}?actor=${enc(OURS)}`, 'DELETE')).status).toBe(403)
  })
  it('refuses somebody who writes many in a minute', async () => {
    const { activity, comments: [one] } = first()
    const all = await Promise.all(Array.from({ length: 21 }, (_, i) => api(comments(one.comment), 'POST', { actor: OURS, object: activity, message: { text: `Yes ${i}` }, parentComment: one.comment })))
    expect(all.filter(({ status }) => status === 429).map(({ body }) => body.message)).toEqual(['Comment create throttled: creation rate limit exceeded for member'])
  })
  it('tells an administrator what strangers have said, and not what the page has said itself', async () => {
    const { post: urn, activity, comments: [one] } = first()
    later(60_000)
    const { comment } = await does('say', { post: urn, text: 'How much?' }) as { comment: string }
    await api(comments(one.comment), 'POST', { actor: OURS, object: activity, message: { text: 'Yes' }, parentComment: one.comment })
    const told = (person?: string) => api(`/organizationalEntityNotifications?q=criteria&actions=List(COMMENT)&organizationalEntity=${enc(OURS)}&timeRange=(start:${START.getTime() + 1},end:${time.getTime() + 1})`, 'GET', undefined, {}, person)
    expect((await told()).body.elements).toMatchObject([{ generatedActivity: comment, action: 'COMMENT', sourcePost: activity }])
    expect((await told('victor')).status).toBe(403)
  })
})

it('has only so many calls for a day, and begins again at midnight in Greenwich, without saying when', async () => {
  await does('day_is_used_up')
  const no = await api('/organizationAcls?q=roleAssignee')
  expect([no.status, no.body.message, no.headers.get('retry-after')]).toEqual([429, 'Resource level throttle limit for calls to this resource is reached.', null])
  time = new Date('2027-03-31T23:59:59Z')
  expect((await api('/organizationAcls?q=roleAssignee')).status).toBe(429)
  later(1_000)
  expect((await api('/organizationAcls?q=roleAssignee')).status).toBe(200)
})

it('takes no command that it does not know, and no wrong value', async () => {
  for (const [command, input] of [['say', { post: 'x', text: 'y' }], ['say', { post: first().post, text: 'y', below: 'x' }], ['react', { post: first().post, kind: 'ANGRY' }], ['let_in', { scopes: ['r_member_social'] }], ['reads_files_for', { seconds: -1 }]] as const) {
    await expect(does(command, input)).rejects.toThrow()
  }
})
