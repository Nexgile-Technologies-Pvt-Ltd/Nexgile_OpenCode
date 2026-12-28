/** The made-up Jira of the cloud and of a data center (CNX-7, #2015). Each refusal of their guides has a test here; the documents are named in `infra/dev/fake-apps/atlassian.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, test } from 'bun:test'
import { DEV_JIRA, type FakeApps, JIRA_FIELDS, jiraSignature, jiraToken, startFakeApps } from '../../fake-apps.ts'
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

const GATE = () => `${apps.at('api.atlassian.com')}/ex/jira/${DEV_JIRA.cloud}`
const text = (words: string) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] })
const cloud = (path: string, method = 'GET', body?: unknown, token = jiraToken('mia'), headers = {}) => ask(`${GATE()}/rest/api/3${path}`, method, body, { ...bearer(token), ...headers })
const own = (path: string, method = 'GET', body?: unknown, token = jiraToken('mia', false), headers = {}) => ask(`${apps.at('jira.acme.test')}/jira/rest/api/2${path}`, method, body, { ...bearer(token), ...headers })
const issues = (service: 'jira' | 'jira_data_center' = 'jira') => apps.state(service).issues

describe('signing in to the cloud', () => {
  const BACK = 'http://127.0.0.1:4170/back'
  const login = () => apps.at('auth.atlassian.com')
  const page = (more: Record<string, string> = {}) => ask(`${login()}/authorize?${new URLSearchParams({ audience: 'api.atlassian.com', prompt: 'consent', client_id: DEV_JIRA.clientId, redirect_uri: BACK, response_type: 'code', scope: 'read:jira-work read:jira-user offline_access', state: 's-1', as: 'mia', ...more })}`)
  const trade = (fields: Record<string, string>) => ask(`${login()}/oauth/token`, 'POST', form({ client_id: DEV_JIRA.clientId, client_secret: DEV_JIRA.clientSecret, ...fields }))

  it('a person agrees, and gets a token that does what they agreed to and ends after an hour', async () => {
    const { verifier, challenge } = pkce()
    const back = sentTo(await page({ code_challenge: challenge, code_challenge_method: 'S256' }))
    expect(back.get('state')).toBe('s-1')
    const { body } = await trade({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: verifier })
    expect(body).toMatchObject({ expires_in: 3600, scope: 'read:jira-work read:jira-user offline_access' })
    expect((await cloud('/myself', 'GET', undefined, body.access_token)).body).toMatchObject({ displayName: 'Mia Member' })
    expect(await cloud('/issue/PAY-2/comment', 'POST', { body: text('x') }, body.access_token)).toMatchObject({ status: 401, body: { message: 'Unauthorized; scope does not match' } })
    later(61 * MINUTE)
    expect((await cloud('/myself', 'GET', undefined, body.access_token)).status).toBe(401)
    // a renewal replaces the refresh token, and the old one is worth nothing
    const next = await trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token })
    expect(next.status).toBe(200)
    expect(await trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).toMatchObject({ status: 403, body: { error: 'invalid_grant' } })
  })
  it('without "audience" or "prompt" there is no page to agree on', async () => {
    for (const more of [{ audience: '' }, { prompt: '' }]) expect((await page(more)).status).toBe(400)
  })
  it('a service account gets a token for an hour, and none for the next one', async () => {
    const { body } = await trade({ grant_type: 'client_credentials' })
    expect(body).toMatchObject({ expires_in: 3600 })
    expect(body.refresh_token).toBeUndefined()
    expect((await cloud('/myself', 'GET', undefined, body.access_token)).status).toBe(200)
    expect((await trade({ grant_type: 'client_credentials', client_secret: 'wrong' })).status).toBeGreaterThanOrEqual(400)
  })
})

test('what the cloud refuses', async () => {
  const kind = (await cloud('/issue/createmeta/PAY/issuetypes')).body.issueTypes.find(({ name }: { name: string }) => name === 'Bug').id
  const made = (fields: object) => () => cloud('/issue', 'POST', { fields: { project: { key: 'PAY' }, issuetype: { id: kind }, summary: 'x', ...fields } })
  const rows: Wrong[] = [
    ['an unknown token', () => cloud('/myself', 'GET', undefined, 'nonsense'), 401, ''],
    ['no condition', () => cloud('/search/jql', 'POST', { jql: 'ORDER BY created' }), 400, 'Unbounded JQL'],
    ['a text that is no document', () => cloud('/issue/PAY-2/comment', 'POST', { body: 'x' }), 400, ''],
    ['a document that does not hold', () => cloud('/issue/PAY-2/comment', 'POST', { body: { type: 'doc', version: 1, content: [{ type: 'text', text: 'x' }] } }), 400, 'Atlassian Document'],
    ['a field that is not on the screen', made({ [JIRA_FIELDS.urgency]: { id: '1' } }), 400, JIRA_FIELDS.urgency],
    ['a title that is missing', made({ summary: undefined }), 400, 'summary'],
    ['a way that is not there', () => cloud('/issue/PAY-2/transitions', 'POST', { transition: { id: '999' } }), 400, ''],
    ['an issue of others', () => cloud('/issue/STAFF-1'), 404, ''],
    ['an issue that is not there', () => cloud('/issue/PAY-999'), 404, ''],
    ['another site', () => ask(`${apps.at('api.atlassian.com')}/ex/jira/00000000-0000-4000-8000-000000000000/rest/api/3/myself`, 'GET', undefined, bearer(jiraToken('mia'))), 404, ''],
  ]
  expect(await notRefused(rows)).toEqual([])
  expect(apps.state('jira').changes).toEqual([])
})

test('what a data center refuses', async () => {
  const rows: Wrong[] = [
    ['an unknown token', () => own('/myself', 'GET', undefined, 'nonsense'), 401, ''],
    ['a name and a password', () => ask(`${apps.at('jira.acme.test')}/jira/rest/api/2/myself`, 'GET', undefined, { authorization: `Basic ${Buffer.from('mia:secret').toString('base64')}` }), 401, ''],
    ['a token of the cloud', () => own('/myself', 'GET', undefined, 'made-up-jira-token-of-nobody'), 401, ''],
    ['a title that is missing', () => own('/issue', 'POST', { fields: { project: { key: 'PAY' }, issuetype: { name: 'Bug' } } }), 400, 'summary'],
    ['a way that is not there', () => own('/issue/PAY-2/transitions', 'POST', { transition: { id: '999' } }), 400, ''],
    ['an issue of others', () => own('/issue/STAFF-1'), 404, ''],
  ]
  expect(await notRefused(rows)).toEqual([])
  expect(apps.state('jira_data_center').changes).toEqual([])
})

describe.each([['jira', cloud], ['jira_data_center', own]] as const)('%s', (service, api) => {
  it('takes twenty changes of one issue in two seconds, and then others wait too', async () => {
    const all = await Promise.all(Array.from({ length: 24 }, (_, index) => api('/issue/PAY-2', 'PUT', { fields: { labels: [`l${index}`] } })))
    expect(all.filter(({ status }) => status === 204)).toHaveLength(20)
    const [wait] = all.filter(({ status }) => status === 429)
    expect(Number(wait!.headers.get('retry-after'))).toBeGreaterThan(0)
    later(2_100)
    expect((await api('/issue/PAY-2', 'PUT', { fields: { labels: ['more'] } })).status).toBe(204)
  })
  it('takes a file only with the header against forged requests', async () => {
    const file = () => { const body = new FormData(); body.set('file', new Blob(['hello'], { type: 'text/plain' }), 'a.txt'); return body }
    expect((await api('/issue/PAY-3/attachments', 'POST', file())).status).toBe(403)
    expect((await api('/issue/PAY-3/attachments', 'POST', file(), undefined, { 'x-atlassian-token': 'no-check' })).body).toMatchObject([{ filename: 'a.txt', size: 5 }])
  })
  it('an account that only reads changes nothing', async () => {
    await apps.do(service, 'role', { person: 'mia', only_reads: true })
    expect((await api('/issue/PAY-2')).status).toBe(200)
    expect((await api('/issue/PAY-2', 'PUT', { fields: { summary: 'x' } })).status).toBeGreaterThanOrEqual(400)
    expect(apps.state(service).changes).toEqual([])
  })
  it('sends its events with a signature, and an administrator can enter an address without a secret', async () => {
    await apps.do(service, 'webhook', { request_url: `${app.url}/in`, secret: 'a secret for events that is long' })
    await apps.do(service, 'issue', { project: 'PAY', title: 'New', kind: 'Bug' })
    await until(() => app.seen.length === 1, 'the event')
    const [{ headers, body, text: raw }] = app.seen as [(typeof app.seen)[0]]
    expect(body).toMatchObject({ webhookEvent: 'jira:issue_created', issue: { key: 'PAY-5', fields: { summary: 'New' } } })
    expect(headers.get('x-hub-signature')).toBe(jiraSignature('a secret for events that is long', raw))
    await apps.do(service, 'webhook', { request_url: `${app.url}/in` })
    await apps.do(service, 'comment', { issue: 'PAY-2', text: 'Hi', person: 'kim' })
    // a comment changes its issue too
    await until(() => app.seen.length === 3, 'the events of the comment')
    expect(app.seen.slice(1).map((one) => [one.body.webhookEvent, one.headers.get('x-hub-signature')]).sort()).toEqual([['comment_created', null], ['jira:issue_updated', null]])
    await apps.do(service, 'webhook', { request_url: '' })
    await apps.do(service, 'change', { issue: 'PAY-2', state: 'Done' })
    expect(app.seen).toHaveLength(3)
  })
  it('what a person changes stands in the history, and somebody who may not see it does not', async () => {
    await apps.do(service, 'change', { issue: 'PAY-2', title: 'Other', state: 'Done', person: 'eddie' })
    const { body } = await api('/issue/PAY-2?expand=changelog')
    expect(body.changelog.histories.flatMap(({ items }: any) => items).map(({ field }: any) => field).sort()).toEqual(expect.arrayContaining(['status', 'summary']))
    await apps.do(service, 'readers', { project: 'PAY', people: ['eddie'] })
    expect((await api('/issue/PAY-2')).status).toBe(404)
    await apps.do(service, 'delete', { issue: 'PAY-2' })
    expect(issues(service).some(({ key }: { key: string }) => key === 'PAY-2')).toBeFalse()
  })
  it('a command that means nothing is refused', async () => {
    for (const [command, input] of [['issue', { project: 'NOPE', title: 'x' }], ['change', { issue: 'PAY-77' }], ['change', { issue: 'PAY-2', other: 1 }], ['workflow', { ways: [{}] }], ['webhook', { request_url: 'https://example.com' }]] as const) {
      await expect(Promise.resolve().then(() => apps.do(service, command, input))).rejects.toThrow()
    }
  })
})
