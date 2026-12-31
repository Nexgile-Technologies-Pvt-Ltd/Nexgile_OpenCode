/** The made-up Contentful, one space with three languages and one that publishes them one by one (APP-3, #2148). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../fake-apps.ts'
import { contentfulId, contentfulToken, DEV_CONTENTFUL } from '../../fake-apps/contentful.ts'

let apps: FakeApps
let time = new Date('2027-03-31T09:00:00Z')
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => { time = new Date('2027-03-31T09:00:00Z'); apps.reset(); apps.limits(false) })
const does = (command: string, input: object) => apps.do('contentful', command, input as never) as Promise<any>
interface How { method?: string; body?: unknown; version?: number; kind?: string; token?: string | null; space?: 'fabrikam' | 'globex'; at?: 'api' | 'upload'; environment?: string; type?: string }
async function ask(path: string, { method = 'GET', body, version, kind, space = 'fabrikam', token = contentfulToken(space), at = 'api', environment = 'master', type = 'application/vnd.contentful.management.v1+json' }: How = {}) {
  const host = `${at}.${space === 'globex' ? 'eu.' : ''}contentful.com`
  const answer = await fetch(`${apps.at(host)}/spaces/${DEV_CONTENTFUL[space]}/environments/${environment}${path}`, {
    method, headers: { ...(token !== null && { authorization: `Bearer ${token}` }), ...(version !== undefined && { 'x-contentful-version': String(version) }), ...(kind && { 'x-contentful-content-type': kind }), ...(body !== undefined && { 'content-type': type }) },
    ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
  const text = await answer.text()
  return { status: answer.status, headers: answer.headers, body: text === '' ? null : JSON.parse(text) }
}
const refused = (status: number, id: string) => ({ status, body: { sys: { type: 'Error', id }, requestId: expect.any(String) } })
const [HOURS, TEAM, HOME, OLD, FRONT] = ['hours', 'team', 'home', 'old', 'shop-front'].map((key) => `/entries/${contentfulId(key)}`) as [string, string, string, string, string]
const fieldsOf = async (path: string, how?: How) => (await ask(path, how)).body.fields

it('takes no call without a token, with a wrong one, with one of the other part of the world, and no change from one that only reads', async () => {
  expect(await ask('/entries', { token: null })).toMatchObject(refused(401, 'AccessTokenInvalid'))
  expect(await ask('/entries', { token: 'CFPAT-nothing' })).toMatchObject(refused(401, 'AccessTokenInvalid'))
  expect(await ask('/entries', { token: contentfulToken('globex') })).toMatchObject(refused(401, 'AccessTokenInvalid'))
  const reads = contentfulToken('fabrikam', 'read')
  expect((await ask('/entries', { token: reads })).status).toBe(200)
  expect(await ask(`${HOURS}/published`, { token: reads, method: 'PUT', version: 6 })).toMatchObject(refused(403, 'AccessDenied'))
})
it('knows no space, no environment, no entry and no asset that is not there', async () => {
  expect(await ask('/entries/nothing')).toMatchObject({ ...refused(404, 'NotFound'), body: { details: { type: 'Entry', id: 'nothing' } } })
  expect(await ask('/assets/nothing')).toMatchObject(refused(404, 'NotFound'))
  expect(await ask('/entries', { environment: 'nothing' })).toMatchObject(refused(404, 'NotFound'))
  expect((await ask('/entries', { environment: 'staging' })).status).toBe(200)
  // the same environment under both of its names
  expect((await ask('/entries', { space: 'globex', environment: 'master-2027-01' })).body.total).toBe((await ask('/entries', { space: 'globex' })).body.total)
})
it('takes a change only with the version of now, and gives the next one', async () => {
  const fields = await fieldsOf(HOURS)
  expect(await ask(HOURS, { method: 'PUT', body: { fields } })).toMatchObject(refused(409, 'VersionMismatch'))
  expect(await ask(HOURS, { method: 'PUT', version: 5, body: { fields } })).toMatchObject(refused(409, 'VersionMismatch'))
  expect(await ask(HOURS, { method: 'PUT', version: 6, body: { fields: { ...fields, title: { 'en-US': 'Hours' } } } })).toMatchObject({ status: 200, body: { sys: { version: 7, publishedVersion: 3 }, fields: { title: { 'en-US': 'Hours' } } } })
  // what a change leaves out is gone
  expect(Object.keys((await fieldsOf(HOURS)).title)).toEqual(['en-US'])
  expect(await ask(`${HOURS}/published`, { method: 'PUT', version: 6 })).toMatchObject(refused(409, 'VersionMismatch'))
})
it('makes an entry under a number that somebody chooses, and not twice', async () => {
  const make = { method: 'PUT', kind: 'author', body: { fields: { name: { 'en-US': 'Alex Example' } } } }
  expect(await ask('/entries/ours-1', make)).toMatchObject({ status: 201, body: { sys: { id: 'ours-1', version: 1, contentType: { sys: { id: 'author' } } } } })
  expect(await ask('/entries/ours-1', make)).toMatchObject(refused(409, 'VersionMismatch'))
  expect(await ask('/entries/ours-2', { ...make, kind: undefined })).toMatchObject(refused(400, 'BadRequest'))
})
it('takes no field that is not there and no value of another kind, and a draft that lacks something', async () => {
  const put = (fields: object) => ask('/entries/ours', { method: 'PUT', kind: 'page', body: { fields } })
  expect(await put({ colour: { 'en-US': 'red' } })).toMatchObject({ ...refused(422, 'ValidationFailed'), body: { details: { errors: [{ name: 'unknown', path: ['fields', 'colour'] }] } } })
  expect(await put({ title: { 'it-IT': 'Ciao' } })).toMatchObject({ body: { details: { errors: [{ name: 'unknown', path: ['fields', 'title', 'it-IT'] }] } } })
  for (const [id, value] of Object.entries({ title: 5, place: 1.5, inMenu: 'yes', shownFrom: 'soon', shop: 'Berlin', picture: 'a picture', tags: 'news', body: { nodeType: 'paragraph', data: {}, content: [] } })) {
    expect([id, await put({ [id]: { 'en-US': value } })]).toMatchObject([id, { ...refused(422, 'ValidationFailed'), body: { details: { errors: [{ name: 'type', path: ['fields', id, 'en-US'] }] } } }])
  }
  expect((await put({ summary: { 'en-US': 'No title yet.' } })).status).toBe(201)
})
it('publishes nothing that lacks a needed field, breaks a rule or links to nothing, and keeps the words of before until then', async () => {
  expect(await ask(`${TEAM}/published`, { method: 'PUT', version: 2 })).toMatchObject({ ...refused(422, 'ValidationFailed'), body: { details: { errors: [{ name: 'required', path: ['fields', 'title', 'de-DE'] }] } } })
  const page = (more: object) => ({ title: { 'en-US': 'New', 'de-DE': 'Neu' }, slug: { 'en-US': 'new' }, ...more })
  const publish = async (id: string, fields: object) => { await ask(`/entries/${id}`, { method: 'PUT', kind: 'page', body: { fields } }); return ask(`/entries/${id}/published`, { method: 'PUT', version: 1 }) }
  expect(await publish('a', page({ slug: { 'en-US': 'home' } }))).toMatchObject({ status: 422, body: { details: { errors: [{ name: 'unique' }] } } })
  expect(await publish('b', page({ slug: { 'en-US': 'Not A Slug' } }))).toMatchObject({ status: 422, body: { details: { errors: [{ name: 'regexp' }] } } })
  expect(await publish('c', page({ tags: { 'en-US': ['sale'] } }))).toMatchObject({ status: 422, body: { details: { errors: [{ name: 'in' }] } } })
  expect(await publish('d', page({ author: { 'en-US': { sys: { type: 'Link', linkType: 'Entry', id: 'nobody' } } } }))).toMatchObject({ ...refused(422, 'UnresolvedLinks'), body: { details: { errors: [{ name: 'notResolvable', link: { id: 'nobody' } }] } } })
  const seen = async () => (await ask(`/public/entries?sys.id=${contentfulId('hours')}`)).body.items[0].fields.summary['en-US']
  expect(await seen()).toBe('Monday to Friday from 9 to 18.')
  expect(await ask(`${HOURS}/published`, { method: 'PUT', version: 6 })).toMatchObject({ status: 200, body: { sys: { version: 7, publishedVersion: 6 } } })
  expect(await seen()).toBe('Monday to Saturday from 9 to 18.')
})
it('publishes single languages only where that is turned on, and the main one first', async () => {
  const only = (action: 'add' | 'remove', ...codes: string[]) => ({ [action]: { fields: { '*': codes } } })
  expect(await ask(`${HOURS}/published`, { method: 'PUT', version: 6, body: only('add', 'de-DE') })).toMatchObject(refused(403, 'AccessDenied'))
  const at = { space: 'globex', method: 'PUT' } as const
  expect(await ask(`${HOURS}/published`, { ...at, version: 6, body: only('add', 'en-US') })).toMatchObject({ status: 200, body: { sys: { fieldStatus: { '*': { 'en-US': 'published' } } } } })
  expect(await ask(`${TEAM}/published`, { ...at, version: 2, body: only('add', 'de-DE') })).toMatchObject(refused(422, 'ValidationFailed'))
  expect(await ask(`${HOURS}/published`, { ...at, version: 7, body: only('remove', 'de-DE') })).toMatchObject({ body: { sys: { fieldStatus: { '*': { 'en-US': 'published', 'de-DE': 'draft' } } } } })
  expect(Object.keys((await ask(`/public/entries?sys.id=${contentfulId('hours')}`, { space: 'globex' })).body.items[0].fields.title)).toEqual(['en-US'])
})
it('takes nothing back that is not public, archives nothing that is, and changes nothing in the archive', async () => {
  expect(await ask(`${TEAM}/published`, { method: 'DELETE', version: 2 })).toMatchObject({ ...refused(400, 'BadRequest'), body: { message: 'Not published' } })
  expect(await ask(`${HOME}/archived`, { method: 'PUT', version: 4 })).toMatchObject({ ...refused(400, 'BadRequest'), body: { message: 'Cannot archive published' } })
  expect(await ask(OLD, { method: 'PUT', version: 3, body: { fields: {} } })).toMatchObject({ ...refused(400, 'BadRequest'), body: { message: 'Cannot edit archived' } })
  expect(await ask(`${OLD}/published`, { method: 'PUT', version: 3 })).toMatchObject(refused(400, 'BadRequest'))
  expect(await ask(HOME, { method: 'DELETE' })).toMatchObject({ ...refused(400, 'BadRequest'), body: { message: 'Cannot delete published' } })
  expect(await ask(`${OLD}/archived`, { method: 'DELETE', version: 3 })).toMatchObject({ status: 200, body: { sys: { version: 4 } } })
})
it('answers questions as its documents say, and refuses the others', async () => {
  expect(await ask('/entries?fields.slug=home')).toMatchObject(refused(400, 'InvalidQuery'))
  expect(await ask('/entries?content_type=recipe')).toMatchObject(refused(400, 'InvalidQuery'))
  expect(await ask('/entries?content_type=page&fields.summary=x')).toMatchObject(refused(400, 'InvalidQuery'))
  expect(await ask('/entries?content_type=page&fields.colour=red')).toMatchObject(refused(400, 'InvalidQuery'))
  expect(await ask('/entries?sys.nothing=1')).toMatchObject(refused(400, 'InvalidQuery'))
  expect(await ask('/entries?limit=1001')).toMatchObject(refused(400, 'BadRequest'))
  const ids = async (query: string) => (await ask(`/entries?${query}`)).body.items.map((one: any) => one.sys.id)
  expect(await ids('content_type=page&fields.slug=home')).toEqual([contentfulId('home')])
  expect(await ids('content_type=page&fields.title.de-DE=Willkommen')).toEqual([contentfulId('home')])
  expect(await ids(`links_to_asset=${contentfulId('shop-front')}`)).toEqual([contentfulId('hours')])
  const [{ fields, sys }] = (await ask('/entries?select=sys,fields._displayField&limit=1')).body.items
  expect([Object.keys(fields), sys.type]).toEqual([['title'], 'Entry'])
  await does('many', { entries: 1_200 })
  expect((await ask('/entries?content_type=page&limit=100&skip=1150')).body).toMatchObject({ total: 1_206, skip: 1_150, limit: 100, items: { length: 56 } })
  // the state shows the hundred that changed last, so a test finds the entry that it has just changed
  expect(apps.state('contentful').spaces.fabrikam.environments.master.map(({ id }: { id: string }) => id)).toContain(contentfulId('hours'))
})
it('reads a file in its own time, and takes no address for it before', async () => {
  const upload = await ask('/uploads', { at: 'upload', method: 'POST', body: 'a picture', type: 'application/octet-stream' })
  expect(upload).toMatchObject({ status: 201, body: { sys: { type: 'Upload' } } })
  expect((await ask('/uploads', { at: 'upload', method: 'POST', body: '{}', type: 'application/json' })).status).toBe(415)
  const file = { contentType: 'image/png', fileName: 'team 1.png', uploadFrom: { sys: { type: 'Link', linkType: 'Upload', id: upload.body.sys.id } } }
  expect((await ask('/assets/ours', { method: 'PUT', body: { fields: { title: { 'en-US': 'Team' }, file: { 'en-US': file } } } })).status).toBe(201)
  expect(await ask('/assets/ours/published', { method: 'PUT', version: 1 })).toMatchObject(refused(422, 'ValidationFailed'))
  expect((await ask('/assets/ours/files/en-US/process', { method: 'PUT' })).status).toBe(204)
  expect((await fieldsOf('/assets/ours')).file['en-US'].url).toBeUndefined()
  time = new Date(time.getTime() + 2_000)
  expect(await ask('/assets/ours')).toMatchObject({ body: { sys: { version: 2 }, fields: { file: { 'en-US': { url: expect.stringMatching(/^\/\/images\.ctfassets\.net\/.*team_1\.png$/), details: { size: 9 } } } } } })
  expect(await ask('/assets/ours/files/en-US/process', { method: 'PUT' })).toMatchObject({ ...refused(400, 'BadRequest'), body: { message: 'File has already been processed.' } })
  expect((await ask(`${FRONT.replace('entries', 'assets')}`)).status).toBe(200)
})
it('says "later" after seven calls in a second, with when that is over, and shows no token in its log', async () => {
  apps.limits(true)
  const all = []
  for (let call = 0; call < 8; call++) all.push(await ask('/locales'))
  expect(all.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 200, 200, 429])
  expect(all[7]).toMatchObject(refused(429, 'RateLimitExceeded'))
  expect(Number(all[7]!.headers.get('x-contentful-ratelimit-reset'))).toBeGreaterThan(0)
  expect(JSON.stringify(apps.log)).not.toContain(contentfulToken())
})
