/** The made-up GitHub for agents (CNX-7, #2015). Each refusal of its guide has a test here; the documents are named there. What it shares with the one for the platform is tested in `apps/platform-api/test/github-fakes.test.ts` too. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, test } from 'bun:test'
import { createHmac, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import { DEV_GITHUB, type FakeApps, githubToken, startFakeApps } from '../../fake-apps.ts'
import { ask, bearer, form, notRefused, sentTo, startApp, type TestApp, until } from './help.ts'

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

const S = 'github' as const
const AGENT = { 'user-agent': 'tests' }
const api = (path: string, method = 'GET', body?: unknown, token = githubToken('eddie'), headers: Record<string, string> = {}) => ask(`${apps.at('api.github.com')}${path}`, method, body, { ...AGENT, ...bearer(token), ...headers })
const SHOP = '/repos/acme/shop'
const base64 = (text: string) => Buffer.from(text).toString('base64')
const issueOf = (ref: string) => apps.state(S).issues.find((one: { issue: string }) => one.issue === ref)
const graph = (query: string, variables: object = {}, token?: string) => api('/graphql', 'POST', { query, variables }, token)

describe('signing in', () => {
  const BACK = 'http://127.0.0.1:4170/back'
  const login = () => `${apps.at('github.com')}/login/oauth`
  const trade = (fields: Record<string, string>, headers: Record<string, string> = { accept: 'application/json' }) =>
    ask(`${login()}/access_token`, 'POST', form({ client_id: DEV_GITHUB.clientId, client_secret: DEV_GITHUB.clientSecret, ...fields }), headers)
  const agreed = async () => sentTo(await ask(`${login()}/authorize?${new URLSearchParams({ client_id: DEV_GITHUB.clientId, redirect_uri: BACK, state: 's-1', as: 'mia' })}`)).get('code')!
  it('gives a token of eight hours, and a new pair for each refresh token, once', async () => {
    const { body } = await trade({ code: await agreed(), redirect_uri: BACK })
    expect(body).toMatchObject({ expires_in: 28_800, token_type: 'bearer', scope: '' })
    expect((await api('/user', 'GET', undefined, body.access_token)).body.login).toBe('mia')
    later(8 * 60 * MINUTE + 1_000)
    expect((await api('/user', 'GET', undefined, body.access_token)).status).toBe(401)
    const next = (await trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).body
    expect((await api('/user', 'GET', undefined, next.access_token)).status).toBe(200)
    // a form, when nobody asks for JSON
    expect((await trade({ code: 'no-code' }, {})).text).toContain('error=bad_verification_code')
  })
  it('answers 200 to what it refuses', async () => {
    const code = await agreed()
    const { body } = await trade({ code, redirect_uri: BACK })
    await trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token })
    expect(await notRefused([
      ['a code that was used', () => trade({ code, redirect_uri: BACK }), 200, '"error":"bad_verification_code"'],
      ['a refresh token that was used', () => trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token }), 200, '"error":"bad_refresh_token"'],
      ['a wrong secret', () => trade({ code: 'x', client_secret: 'wrong' }), 200, '"error":"incorrect_client_credentials"'],
    ])).toEqual([])
  })
})

describe('the installed app', () => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const seconds = () => Math.floor(time.getTime() / 1000)
  let key: string
  beforeEach(async () => { key = ((await apps.do(S, 'app_key')) as { private_key: string }).private_key })
  const statement = (claims: object = {}, by = key) => {
    const text = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: DEV_GITHUB.clientId, iat: seconds() - 30, exp: seconds() + 500, ...claims })}`
    return `${text}.${sign('sha256', Buffer.from(text), createPrivateKey(by)).toString('base64url')}`
  }
  const access = (token = statement(), installation = DEV_GITHUB.installation) => ask(`${apps.at('api.github.com')}/app/installations/${installation}/access_tokens`, 'POST', undefined, { ...AGENT, ...bearer(token) })
  it('gets a token for an hour, and works as itself in the repositories that it was given', async () => {
    const { status, body } = await access()
    expect([status, body.expires_at]).toEqual([201, '2027-03-31T10:00:00Z'])
    expect((await api('/installation/repositories', 'GET', undefined, body.token)).body.repositories.map((one: { full_name: string }) => one.full_name).sort()).toEqual(['acme/handbook', 'acme/shop', 'acme/tools'])
    await api(`${SHOP}/issues/2/comments`, 'POST', { body: 'From the app' }, body.token)
    expect(issueOf('acme/shop#2').comments.at(-1).by).toBe(DEV_GITHUB.login)
    later(60 * MINUTE + 1_000)
    expect((await api(SHOP, 'GET', undefined, body.token)).status).toBe(401)
  })
  test('is refused with a statement that is not right, and has no list of a person', async () => {
    const { body: { token } } = await access()
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    expect(await notRefused([
      ['no statement', () => access('x'), 401, 'could not be decoded'],
      ['another key', () => access(statement({}, other)), 401, 'could not be decoded'],
      ['another app', () => access(statement({ iss: 'somebody' })), 401, "'Issuer' claim"],
      ['longer than ten minutes', () => access(statement({ exp: seconds() + 700 })), 401, 'too far in the future'],
      ['over', () => access(statement({ exp: seconds() - 1 })), 401, "'Expiration time' claim"],
      ['made by a clock that is ahead', () => access(statement({ iat: seconds() + 20 })), 401, "'Issued at' claim"],
      ['an installation that is not there', () => access(statement(), '77'), 404, 'Not Found'],
      ['the list of a person', () => api('/user/repos', 'GET', undefined, token), 403, 'Resource not accessible by integration'],
    ])).toEqual([])
  })
})

test('what it refuses', async () => {
  const file = (path: string, body: object, repository = SHOP, token?: string) => () => api(`${repository}/contents/${path}`, 'PUT', { message: 'x', content: base64('x'), ...body }, token)
  const { sha } = (await api(`${SHOP}/contents/README.md`)).body
  const search = (q: string, token?: string) => () => api(`/search/issues?q=${encodeURIComponent(q)}&advanced_search=true`, 'GET', undefined, token)
  expect(await notRefused([
    ['an unknown token', () => api(SHOP, 'GET', undefined, 'github_pat_unknown'), 401, 'Bad credentials'],
    ['no name of a program', () => ask(`${apps.at('api.github.com')}${SHOP}`, 'GET', undefined, { ...bearer(githubToken('eddie')), 'user-agent': '' }), 403, 'User-Agent'],
    ['a repository that the account may not see', () => api('/repos/acme/payroll'), 404, 'Not Found'],
    ['an issue there', () => api('/repos/acme/payroll/issues/1'), 404, 'Not Found'],
    ['a file by somebody who may only read', file('new.md', {}, SHOP, githubToken('victor')), 404, 'Not Found'],
    ['a change by somebody who has not made the issue', () => api(`${SHOP}/issues/2`, 'PATCH', { title: 'x' }, githubToken('victor')), 403, ''],
    ['a type that is not there', () => api(`${SHOP}/issues`, 'POST', { title: 'x', type: 'Story' }), 422, 'Validation Failed'],
    ['a milestone that is not there', () => api(`${SHOP}/issues`, 'POST', { title: 'x', milestone: 99 }), 422, 'milestone'],
    ['a status that is not there', () => api(`${SHOP}/issues`, 'POST', { title: 'x', status: 'Doing' }), 422, 'status'],
    ['the value of a field that is not there', () => api(`${SHOP}/issues`, 'POST', { title: 'x', issue_field_values: [{ field_id: 501, value: 'Huge' }] }), 422, 'Validation Failed'],
    ['no title', () => api(`${SHOP}/issues`, 'POST', { body: 'x' }), 422, 'title'],
    ['a file that is there without the one that it replaces', file('README.md', {}), 422, "\"sha\" wasn't supplied"],
    ['a file that somebody has changed', file('README.md', { sha: 'a'.repeat(40) }), 409, 'does not match'],
    ['a branch that takes a pull request only', file('new.md', {}, '/repos/acme/handbook'), 409, 'pull request'],
    ['a content that is no Base64', file('new.md', { content: '***' }), 422, 'Base64'],
    ['a long search', search(`is:issue repo:acme/shop ${'x'.repeat(260)}`), 422, 'longer than 256 characters'],
    ['many words between the conditions', search(`is:issue (${Array.from({ length: 7 }, () => 'repo:acme/shop').join(' OR ')})`), 422, 'More than five'],
    ['a search in a place that the account may not see', search('is:issue repo:acme/payroll'), 422, 'cannot be searched'],
  ])).toEqual([])
  expect((await api(`${SHOP}/contents/README.md`)).body.sha).toBe(sha)
  expect(apps.state(S).issues.filter((one: { title: string }) => one.title === 'x')).toEqual([])
})

test('an account without the role leaves things out, and says yes', async () => {
  const { status, body } = await api(`${SHOP}/issues`, 'POST', { title: 'From Victor', labels: ['bug'], assignees: ['mia'], milestone: 1, type: 'Bug', status: 'Todo' }, githubToken('victor'))
  expect([status, body.labels, body.assignees, body.milestone, body.type]).toEqual([201, [], [], null, null])
  // with it they are there, and a label that nobody has made yet is made
  expect((await api(`${SHOP}/issues`, 'POST', { title: 'From Gus', labels: ['brand new'], assignees: ['mia'] }, githubToken('gus'))).body).toMatchObject({ labels: [{ name: 'brand new' }], assignees: [{ login: 'mia' }] })
})

test('a right that the app does not have is refused, for a read, a change and each kind of thing', async () => {
  await apps.do(S, 'rights', { issues: 'read', contents: 'none', pulls: 'none', checks: 'none' })
  expect((await api(`${SHOP}/issues/2`)).status).toBe(200)
  expect(await notRefused([
    ['a comment', () => api(`${SHOP}/issues/2/comments`, 'POST', { body: 'x' }), 403, 'Resource not accessible'],
    ['a file', () => api(`${SHOP}/contents/README.md`), 403, 'Resource not accessible'],
    ['a pull request', () => api(`${SHOP}/pulls/5`), 403, 'Resource not accessible'],
    ['the checks', () => api(`${SHOP}/commits/round/check-runs`), 403, 'Resource not accessible'],
  ])).toEqual([])
})

describe('the limits', () => {
  it('are thirty searches in a minute, and the header says when the minute ends', async () => {
    const search = () => api(`/search/issues?q=${encodeURIComponent('is:issue repo:acme/shop')}`)
    for (let more = 0; more < 30; more++) expect((await search()).status).toBe(200)
    later(20_000)
    const refused = await search()
    expect([refused.status, refused.headers.get('x-ratelimit-remaining'), refused.headers.has('retry-after')]).toEqual([403, '0', false])
    expect(Number(refused.headers.get('x-ratelimit-reset')) * 1000).toBe(START.getTime() + MINUTE)
    // the other calls have limits of their own
    expect((await api(`${SHOP}/issues`)).status).toBe(200)
    later(41_000)
    expect((await search()).status).toBe(200)
  })
  it('are eighty changes in a minute, and then it says how long to wait', async () => {
    const comment = (index: number) => api(`${SHOP}/issues/2/comments`, 'POST', { body: `Number ${index}` })
    for (let more = 0; more < 80; more++) expect((await comment(more)).status).toBe(201)
    const refused = await comment(80)
    expect([refused.status, Number(refused.headers.get('retry-after')) > 0]).toEqual([403, true])
    expect(refused.body.message).toContain('secondary rate limit')
    expect(issueOf('acme/shop#2').comments).toHaveLength(82)
  })
})

describe('the search', () => {
  const found = async (q: string, token?: string) => (await api(`/search/issues?q=${encodeURIComponent(q)}&advanced_search=true`, 'GET', undefined, token)).body.items.map((one: { title: string }) => one.title)
  it('knows something new after a while, and the list at once', async () => {
    await apps.do(S, 'issue', { title: 'The printer is on fire' })
    expect(await found('is:issue repo:acme/shop printer')).toEqual([])
    expect((await api(`${SHOP}/issues`)).body[0].title).toBe('The printer is on fire')
    later(2 * MINUTE)
    expect(await found('is:issue repo:acme/shop printer')).toEqual(['The printer is on fire'])
  })
  it('stays with what an account may see, in the language of the vendor', async () => {
    expect(await found('is:issue user:acme salaries')).toEqual([])
    expect(await found('is:issue user:acme salaries', githubToken('olivia'))).toEqual(['Salaries of January'])
    expect(await found('is:issue repo:acme/shop label:bug assignee:mia is:open type:"Bug" milestone:"Spring"')).toEqual(['A payment over 1,000 € fails'])
    expect((await found('is:issue repo:acme/shop (type:Feature OR is:closed) -label:bug')).length).toBe(3)
  })
})

describe('the messages of a webhook', () => {
  it('are signed over the body, have a number each, and come for issues, comments and pull requests', async () => {
    await apps.do(S, 'webhook', { request_url: `${app.url}/hook`, secret: 'a-secret-of-the-hook' })
    await apps.do(S, 'issue', { title: 'New', person: 'mia' })
    await apps.do(S, 'comment', { issue: 'acme/shop#2', text: 'Hello' })
    await apps.do(S, 'change', { issue: 'acme/shop#2', state: 'completed', person: 'mia' })
    await apps.do(S, 'pull', { title: 'Again', from: 'round' })
    await until(() => app.seen.length >= 4, 'the four messages')
    const names = app.seen.map(({ headers, body }) => `${headers.get('x-github-event')}/${body.action}`)
    for (const name of ['issues/opened', 'issue_comment/created', 'issues/closed', 'pull_request/opened']) expect(names).toContain(name)
    for (const { headers, text } of app.seen) expect(headers.get('x-hub-signature-256')).toBe(`sha256=${createHmac('sha256', 'a-secret-of-the-hook').update(text).digest('hex')}`)
    expect(new Set(app.seen.map(({ headers }) => headers.get('x-github-delivery'))).size).toBe(app.seen.length)
  })
  it('come from no other repository, and not after somebody has taken the webhook away', async () => {
    await apps.do(S, 'webhook', { request_url: `${app.url}/hook`, secret: 'a-secret-of-the-hook' })
    await apps.do(S, 'issue', { title: 'Elsewhere', repository: 'mia/notes', person: 'mia' })
    await apps.do(S, 'webhook', { request_url: '', secret: 'a-secret-of-the-hook' })
    await apps.do(S, 'issue', { title: 'Nobody hears of it' })
    await apps.settle(0)
    expect(app.seen).toEqual([])
  })
})

test('what somebody does with an order is there, for every kind of order', async () => {
  const { issue } = await apps.do(S, 'issue', { title: 'By hand', person: 'mia', kind: 'Task', labels: ['bug'], fields: { Points: 3 }, parent: 'acme/shop#1' }) as { issue: string }
  expect(issueOf(issue)).toMatchObject({ title: 'By hand', by: 'mia', type: 'Task', labels: ['bug'], fields: { Points: 3 }, parent: 'acme/shop#1' })
  await apps.do(S, 'comment', { issue, text: 'Hello' })
  expect(issueOf(issue).comments).toMatchObject([{ body: 'Hello', by: 'mia' }])
  await apps.do(S, 'delete', { issue })
  expect(issueOf(issue)).toBeUndefined()
  await apps.do(S, 'file', { path: 'a.md', text: 'A' })
  expect((await api(`${SHOP}/contents/a.md`)).body.content.trim()).toBe(base64('A'))
  await apps.do(S, 'file', { path: 'a.md', text: null })
  expect((await api(`${SHOP}/contents/a.md`)).status).toBe(404)
  await apps.do(S, 'review', { pull: 'acme/shop#5', verdict: 'APPROVED', text: 'Good' })
  expect((await api(`${SHOP}/pulls/5/reviews`)).body.map((one: { state: string }) => one.state)).toContain('APPROVED')
  await apps.do(S, 'merge', { pull: 'acme/shop#5' })
  expect((await api(`${SHOP}/pulls/5`)).body).toMatchObject({ state: 'closed', merged: true, merged_by: { login: 'adam' } })
  await apps.do(S, 'role', { person: 'victor', role: null })
  expect((await api(SHOP, 'GET', undefined, githubToken('victor'))).status).toBe(404)
  await apps.do(S, 'guard', { repository: 'acme/shop' })
  expect((await api(`${SHOP}/contents/b.md`, 'PUT', { message: 'x', content: base64('x') })).status).toBe(409)
  for (const [command, input] of [['issue', {}], ['issue', { title: 'x', repository: 'acme/nothing' }], ['change', { issue: 'acme/shop#2', state: 'gone' }], ['change', { issue: 'acme/shop#99', title: 'x' }], ['pull', { title: 'x', from: 'nothing' }], ['role', { role: 'KING' }], ['issue', { title: 'x', colour: 'red' }]] as const) {
    await expect(Promise.resolve().then(() => apps.do(S, command, input))).rejects.toThrow()
  }
})

test('GraphQL refuses inside of an answer with 200', async () => {
  const gone = await graph('query ($o: String!, $n: String!) { repository(owner: $o, name: $n) { nameWithOwner } }', { o: 'acme', n: 'payroll' })
  expect([gone.status, gone.body.data.repository, gone.body.errors[0].type]).toEqual([200, null, 'NOT_FOUND'])
  const odd = await graph('{ viewer { login colour } }')
  expect([odd.status, odd.body.errors[0].message]).toEqual([200, expect.stringContaining('"colour"') as unknown as string])
  expect((await graph('{ viewer { login } }')).body).toEqual({ data: { viewer: { login: 'eddie' } } })
})
