/** The made-up Confluence of the cloud and of a data center (CNX-7, #2015). Each refusal of their guides has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { confluenceToken, DEV_CONFLUENCE, DEV_JIRA, type FakeApps, jiraToken, startFakeApps } from '../../fake-apps.ts'
import { ask, bearer, form, notRefused, pkce, sentTo, startApp, type TestApp, until, type Wrong } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
const MINUTE = 60_000
let apps: FakeApps
let app: TestApp
let time = START
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => time })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
beforeEach(() => {
  time = START
  apps.reset()
  app.answers = null
  app.seen.length = 0
})

type Service = 'confluence' | 'confluence_data_center'
type Way = (path: string, method?: string, body?: unknown, token?: string, headers?: Record<string, string>) => ReturnType<typeof ask>
const GATE = () => `${apps.at('api.atlassian.com')}/ex/confluence/${DEV_CONFLUENCE.cloud}/wiki`
const cloud: Way = (path, method = 'GET', body, token = confluenceToken('mia'), headers = {}) => ask(`${GATE()}${path}`, method, body, { ...bearer(token), ...headers })
const own: Way = (path, method = 'GET', body, token = confluenceToken('mia', false), headers = {}) => ask(`${apps.at('confluence.acme.test')}/confluence${path}`, method, body, { ...bearer(token), ...headers })
const pageOf = (title: string, service: Service = 'confluence') => apps.state(service).pages.find((one: { title: string }) => one.title === title)
const doc = (words: string) => JSON.stringify({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] })
const adf = (words: string) => ({ representation: 'atlas_doc_format', value: doc(words) })
const storage = (value: string) => ({ storage: { value, representation: 'storage' } })
const aFile = (name = 'a.txt', text = 'hello') => { const body = new FormData(); body.set('file', new Blob([text], { type: 'text/plain' }), name); return body }
const NO_CHECK = { 'x-atlassian-token': 'nocheck' }

describe('signing in to the cloud', () => {
  const BACK = 'http://127.0.0.1:4170/back'
  const login = () => apps.at('auth.atlassian.com')
  const trade = (fields: Record<string, string>) => ask(`${login()}/oauth/token`, 'POST', form({ client_id: DEV_CONFLUENCE.clientId, client_secret: DEV_CONFLUENCE.clientSecret, ...fields }))
  it('gives a token that does what a person agreed to, for an hour', async () => {
    const { verifier, challenge } = pkce()
    const back = sentTo(await ask(`${login()}/authorize?${new URLSearchParams({
      audience: 'api.atlassian.com', prompt: 'consent', client_id: DEV_CONFLUENCE.clientId, redirect_uri: BACK, response_type: 'code', scope: 'read:page:confluence offline_access', state: 's-1', as: 'mia', code_challenge: challenge, code_challenge_method: 'S256',
    })}`))
    const { body } = await trade({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: verifier })
    const price = `/api/v2/pages/${pageOf('Price list 2027').id}`
    expect((await cloud(price, 'GET', undefined, body.access_token)).body).toMatchObject({ title: 'Price list 2027' })
    expect(await cloud('/api/v2/spaces', 'GET', undefined, body.access_token)).toMatchObject({ status: 401, body: { message: expect.stringContaining('scope does not match') } })
    later(61 * MINUTE)
    expect((await cloud(price, 'GET', undefined, body.access_token)).status).toBe(401)
    expect((await trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).status).toBe(200)
    expect((await trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).status).toBe(403)
  })
  it('shares its hosts with Jira, and neither takes the token of the other', async () => {
    expect((await cloud('/api/v2/spaces', 'GET', undefined, jiraToken('mia'))).status).toBe(401)
    expect((await ask(`${apps.at('api.atlassian.com')}/ex/jira/${DEV_JIRA.cloud}/rest/api/3/myself`, 'GET', undefined, bearer(confluenceToken('mia')))).status).toBe(401)
    expect((await trade({ grant_type: 'client_credentials' })).body).toMatchObject({ expires_in: 3600 })
    expect((await trade({ grant_type: 'client_credentials', client_id: DEV_JIRA.clientId })).status).toBeGreaterThanOrEqual(400)
  })
})

test('what the cloud refuses', async () => {
  const [prices, keys] = [pageOf('Price list 2027'), pageOf('Office keys')]
  const [question] = prices.comments
  const space = (await cloud('/api/v2/spaces?keys=OPS')).body.results[0].id
  const make = (more: object) => () => cloud('/api/v2/pages', 'POST', { spaceId: space, status: 'current', title: 'New', body: adf('x'), ...more })
  const change = (more: object, page = keys.id) => () => cloud(`/api/v2/pages/${page}`, 'PUT', { id: page, status: 'current', title: 'Office keys', body: adf('x'), version: { number: 2 }, ...more })
  const files = `/rest/api/content/${prices.id}/child/attachment`
  const rows: Wrong[] = [
    ['an unknown token', () => cloud('/api/v2/spaces', 'GET', undefined, 'nonsense'), 401, ''],
    ['a token with scopes at the address of the site', () => ask(`${apps.at('acme.atlassian.net')}/wiki/api/v2/spaces`, 'GET', undefined, bearer(confluenceToken('mia'))), 401, ''],
    ['another site', () => ask(`${apps.at('api.atlassian.com')}/ex/confluence/00000000-0000-4000-8000-000000000000/wiki/api/v2/spaces`, 'GET', undefined, bearer(confluenceToken('mia'))), 404, ''],
    ['a text that is no document', make({ body: { representation: 'atlas_doc_format', value: 'x' } }), 400, 'Invalid document'],
    ['a document that does not hold', make({ body: { representation: 'atlas_doc_format', value: JSON.stringify({ type: 'doc', version: 1, content: [{ type: 'text', text: 'x' }] }) } }), 400, 'Invalid document'],
    ['a storage format that is not well formed', make({ body: { representation: 'storage', value: '<p>x' } }), 400, ''],
    ['a title that is there', make({ title: 'Office keys' }), 400, 'already exists'],
    ['a title that is there, by a change', change({ title: 'Operations' }), 400, 'already exists'],
    ['a page of another space above it', make({ parentId: prices.id }), 400, 'does not exist in this space'],
    ['the version that it has', change({ version: { number: 1 } }), 409, 'Version must be incremented'],
    ['a version that comes later', change({ version: { number: 3 } }), 409, 'Current version is: 1'],
    ['a comment with a page and a comment', () => cloud('/api/v2/footer-comments', 'POST', { pageId: prices.id, parentCommentId: question.id, body: adf('x') }), 400, ''],
    ['a file without the header', () => cloud(files, 'POST', aFile()), 403, 'XSRF'],
    ['a file with a name that is there', () => cloud(files, 'POST', aFile('prices.csv'), undefined, NO_CHECK), 400, 'same file name'],
    ['a page of others', () => cloud(`/api/v2/pages/${pageOf('Salaries').id}`), 404, ''],
    ['a page that is not there', () => cloud('/api/v2/pages/999999'), 404, ''],
    ['a field that the search does not have', () => cloud(`/rest/api/content/search?cql=${encodeURIComponent('colour = red')}`), 400, 'No field exists'],
    ['a question that is not closed', () => cloud(`/rest/api/content/search?cql=${encodeURIComponent('title ~ "x')}`), 400, ''],
    ['a file with our sign-in where the files lie', () => ask(`${apps.at('api.media.atlassian.com')}/file/1/binary?token=x`, 'GET', undefined, bearer(confluenceToken('mia'))), 400, 'Only one auth'],
  ]
  expect(await notRefused(rows)).toEqual([])
  expect([pageOf('Price list 2027'), pageOf('Office keys'), apps.state('confluence').pages.length]).toEqual([prices, keys, 8])
})

test('what a data center refuses', async () => {
  const [prices, keys] = [pageOf('Price list 2027', 'confluence_data_center'), pageOf('Office keys', 'confluence_data_center')]
  const make = (more: object) => () => own('/rest/api/content', 'POST', { type: 'page', title: 'New', space: { key: 'OPS' }, body: storage('<p>x</p>'), ...more })
  const files = `/rest/api/content/${prices.id}/child/attachment`
  const rows: Wrong[] = [
    ['an unknown token', () => own('/rest/api/space', 'GET', undefined, 'nonsense'), 401, ''],
    ['a token of the cloud', () => own('/rest/api/space', 'GET', undefined, confluenceToken('mia')), 401, ''],
    ['a name and a password', () => ask(`${apps.at('confluence.acme.test')}/confluence/rest/api/space`, 'GET', undefined, { authorization: `Basic ${Buffer.from('mia:secret').toString('base64')}` }), 401, ''],
    ['a storage format that is not well formed', make({ body: storage('<p>x') }), 400, ''],
    ['a document of the cloud', make({ body: { atlas_doc_format: { value: doc('x'), representation: 'atlas_doc_format' } } }), 400, ''],
    ['a title that is there', make({ title: 'Office keys' }), 400, 'already exists'],
    ['the version that it has', () => own(`/rest/api/content/${keys.id}`, 'PUT', { id: keys.id, type: 'page', title: 'Office keys', body: storage('<p>x</p>'), version: { number: 1 } }), 409, 'Version must be incremented'],
    ['a file without the header', () => own(files, 'POST', aFile()), 403, 'XSRF'],
    ['a file with a name that is there', () => own(files, 'POST', aFile('prices.csv'), undefined, NO_CHECK), 400, 'same file name'],
    ['a page of others', () => own(`/rest/api/content/${pageOf('Salaries', 'confluence_data_center').id}`), 404, ''],
    ['a field that the search does not have', () => own(`/rest/api/content/search?cql=${encodeURIComponent('colour = red')}`), 400, ''],
  ]
  expect(await notRefused(rows)).toEqual([])
  expect([pageOf('Price list 2027', 'confluence_data_center'), pageOf('Office keys', 'confluence_data_center')]).toEqual([prices, keys])
})

test('a page goes to the trash first, and is gone for good only with "purge=true"', async () => {
  const path = `/api/v2/pages/${pageOf('Office keys').id}`
  expect((await cloud(path, 'DELETE')).status).toBe(204)
  expect([(await cloud(path, 'DELETE')).status, pageOf('Office keys').status]).toEqual([404, 'trashed'])
  expect((await cloud(`${path}?purge=true`, 'DELETE')).status).toBe(204)
  expect(pageOf('Office keys')).toBeUndefined()
})

test('a hundred calls at once, and then it says when to come again', async () => {
  const all = await Promise.all(Array.from({ length: 110 }, () => cloud('/api/v2/spaces')))
  const late = all.filter(({ status }) => status === 429)
  expect([all.filter(({ status }) => status === 200).length, late.length]).toEqual([100, 10])
  expect(Number(late[0]!.headers.get('retry-after'))).toBeGreaterThan(0)
  // another person has limits of their own
  expect((await cloud('/api/v2/spaces', 'GET', undefined, confluenceToken('adam'))).status).toBe(200)
  later(5_000)
  expect((await cloud('/api/v2/spaces')).status).toBe(200)
})

describe.each([['confluence', cloud], ['confluence_data_center', own]] as const)('%s', (service, api) => {
  const isCloud = service === 'confluence'
  const at = (title: string) => pageOf(title, service)
  it('an account that only reads changes nothing', async () => {
    const page = at('Office keys')
    await apps.do(service, 'role', { person: 'mia', only_reads: true })
    const change = isCloud
      ? () => api(`/api/v2/pages/${page.id}`, 'PUT', { id: page.id, status: 'current', title: 'x', body: adf('x'), version: { number: 2 } })
      : () => api(`/rest/api/content/${page.id}`, 'PUT', { id: page.id, type: 'page', title: 'x', body: storage('<p>x</p>'), version: { number: 2 } })
    expect(await notRefused([
      ['a change', change, isCloud ? 404 : 403, ''],
      ['a label', () => api(`/rest/api/content/${page.id}/label`, 'POST', [{ prefix: 'global', name: 'x' }]), 403, ''],
      ['a file', () => api(`/rest/api/content/${page.id}/child/attachment`, 'POST', aFile(), undefined, NO_CHECK), 403, ''],
      ['a comment', () => isCloud ? api('/api/v2/footer-comments', 'POST', { pageId: page.id, body: adf('x') }) : api('/rest/api/content', 'POST', { type: 'comment', container: { id: page.id, type: 'page' }, body: storage('<p>x</p>') }), isCloud ? 404 : 403, ''],
    ])).toEqual([])
    expect(at('Office keys')).toEqual(page)
  })
  it('does what people do, and shows it to whoever may see it', async () => {
    const { page } = await apps.do(service, 'page', { space: 'SALES', title: 'Spring sale', text: 'All <b> & more', below: 'Sales', labels: ['sale'], person: 'adam' })
    await apps.do(service, 'change', { page: 'Spring sale', text: 'Over', note: 'It ended', person: 'olivia' })
    const { comment } = await apps.do(service, 'comment', { page: 'Spring sale', text: 'Really?' })
    await apps.do(service, 'edit_comment', { comment, text: 'Really!' })
    await apps.do(service, 'comment', { page: 'Spring sale', text: 'Yes', answers: comment, person: 'adam' })
    await apps.do(service, 'file', { page: 'Spring sale', name: 'a.txt', text: 'one' })
    await apps.do(service, 'file', { page: 'Spring sale', name: 'a.txt', text: 'two' })
    await apps.do(service, 'label', { page: 'Spring sale', label: 'over' })
    await apps.do(service, 'label', { page: 'Spring sale', label: 'sale', on: false })
    expect(at('Spring sale')).toMatchObject({ id: page, text: 'Over', by: 'Olivia Owner', version: 2, message: 'It ended', labels: ['over'], files: [{ name: 'a.txt', version: 2 }], comments: [{ text: 'Really!' }, { text: 'Yes', answers: comment }] })
    const read = (token?: string) => api(isCloud ? `/api/v2/pages/${page}` : `/rest/api/content/${page}`, 'GET', undefined, token)
    expect((await read()).body.title).toBe('Spring sale')
    await apps.do(service, 'readers', { page: 'Spring sale', people: ['adam'] })
    expect([(await read()).status, (await read(confluenceToken('adam', isCloud))).status]).toEqual([404, 200])
    await apps.do(service, 'readers', { page: 'Spring sale', people: null })
    await apps.do(service, 'state', { page: 'Spring sale', to: 'trashed' })
    if (!isCloud) expect((await read()).status).toBe(404)
    await apps.do(service, 'state', { page: 'Spring sale', to: 'current' })
    expect((await read()).status).toBe(200)
    await apps.do(service, 'delete', { page: 'Spring sale' })
    expect([(await read()).status, at('Spring sale')]).toEqual([404, undefined])
  })
  it('a command that means nothing is refused', async () => {
    for (const [command, input] of [
      ['page', { space: 'NOPE', title: 'x' }], ['change', { page: 'Nothing' }], ['change', { page: 'Sales', other: 1 }], ['comment', { page: 'Sales', text: 'x', answers: '1' }], ['edit_comment', { comment: '1', text: 'x' }], ['state', { page: 'Sales', to: 'burnt' }],
      ['readers', { page: 'Sales', people: ['nina'] }], ['approvals', { space: 'NOPE' }], ...(isCloud ? [] : [['webhook', { request_url: 'https://example.com' }]] as const),
    ] as const) await expect(Promise.resolve().then(() => apps.do(service, command, input as never))).rejects.toThrow()
  })
})

test('a space of the cloud can want an approval for each page', async () => {
  await apps.do('confluence', 'approvals', { space: 'OPS' })
  const { id } = pageOf('Office keys')
  const change = () => cloud(`/api/v2/pages/${id}`, 'PUT', { id, status: 'current', title: 'Office keys', body: adf('x'), version: { number: 2 } })
  expect(await change()).toMatchObject({ status: 409, body: { errors: [{ title: expect.stringContaining('approval') }] } })
  await apps.do('confluence', 'approvals', { space: 'OPS', on: false })
  expect((await change()).status).toBe(200)
})

test('a data center sends its events with a signature, and only those that were asked for', async () => {
  const SECRET = 'a secret for events that is long'
  await apps.do('confluence_data_center', 'webhook', { request_url: `${app.url}/in`, secret: SECRET })
  const { page } = await apps.do('confluence_data_center', 'page', { space: 'OPS', title: 'New' })
  await until(() => app.seen.length === 1, 'the event')
  const [{ headers, body, text }] = app.seen as [(typeof app.seen)[0]]
  expect(body).toMatchObject({ event: 'page_created', page: { id: Number(page) } })
  expect(headers.get('x-hub-signature')).toBe(`sha256=${createHmac('sha256', SECRET).update(text).digest('hex')}`)
  await apps.do('confluence_data_center', 'webhook', { request_url: `${app.url}/in`, events: ['comment_created'] })
  await apps.do('confluence_data_center', 'change', { page: 'New', text: 'x' })
  await apps.do('confluence_data_center', 'comment', { page: 'New', text: 'Hi' })
  await until(() => app.seen.length === 2, 'the event of the comment')
  expect([app.seen[1]!.body.event, app.seen[1]!.headers.get('x-hub-signature')]).toEqual(['comment_created', null])
  await apps.do('confluence_data_center', 'webhook', { request_url: '' })
  await apps.do('confluence_data_center', 'comment', { page: 'New', text: 'Hi' })
  expect(app.seen).toHaveLength(2)
})
