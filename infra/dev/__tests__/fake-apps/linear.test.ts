/** The made-up Linear (CNX-7, #2015). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, test } from 'bun:test'
import { DEV_LINEAR, type FakeApps, linearKey, linearSignature, startFakeApps } from '../../fake-apps.ts'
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

const S = 'linear' as const
const graph = (query: string, variables: object = {}, authorization = linearKey('eddie')) => ask(`${apps.at('api.linear.app')}/graphql`, 'POST', { query, variables }, { authorization })
const issueOf = (key: string) => apps.state(S).issues.find((one: { issue: string }) => one.issue === key)
const idOf = async (question: string, authorization?: string): Promise<string> => /"id":"([^"]+)"/.exec((await graph(question, {}, authorization)).text)![1]!
const teamId = (key: string) => idOf(`{ teams(filter: { key: { eq: "${key}" } }) { nodes { id } } }`, linearKey('olivia'))
const labelId = (name: string) => idOf(`{ issueLabels(filter: { name: { eq: "${name}" } }) { nodes { id } } }`)
const stateId = (team: string, name: string) => idOf(`{ workflowStates(filter: { name: { eq: "${name}" }, team: { key: { eq: "${team}" } } }) { nodes { id } } }`)
const change = (issue: string, input: object, by?: string) => graph('mutation ($issue: String!, $input: IssueUpdateInput!) { issueUpdate(id: $issue, input: $input) { success issue { identifier } } }', { issue, input }, by)

const token = async (scope = 'read,write') => {
  const got = await ask(`${apps.at('api.linear.app')}/oauth/token`, 'POST', form({ grant_type: 'client_credentials', client_id: DEV_LINEAR.clientId, client_secret: DEV_LINEAR.clientSecret, scope }))
  return got.body as { access_token: string; expires_in: number; scope: string }
}

describe('signing in', () => {
  const BACK = 'http://127.0.0.1:4170/back'
  const trade = (fields: Record<string, string>) => ask(`${apps.at('api.linear.app')}/oauth/token`, 'POST', form({ client_id: DEV_LINEAR.clientId, client_secret: DEV_LINEAR.clientSecret, ...fields }))
  const agreed = async (scope = 'read,write') => sentTo(await ask(`${apps.at('linear.app')}/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: DEV_LINEAR.clientId, redirect_uri: BACK, state: 's-1', scope, as: 'mia' })}`)).get('code')!
  it('gives a person a token of a day, and a new pair for each refresh token', async () => {
    const { body } = await trade({ grant_type: 'authorization_code', code: await agreed(), redirect_uri: BACK })
    expect(body).toMatchObject({ token_type: 'bearer', expires_in: 86_400, scope: 'read write' })
    const who = async (given: string) => (await graph('{ viewer { email app } }', {}, `Bearer ${given}`))
    expect((await who(body.access_token)).body.data.viewer).toEqual({ email: 'member@acme.test', app: false })
    later(24 * 60 * MINUTE + 1_000)
    expect((await who(body.access_token)).status).toBe(401)
    const next = (await trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).body
    expect([(await who(next.access_token)).status, next.refresh_token === body.refresh_token]).toEqual([200, false])
    expect((await trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).status).toBe(400)
  })
  it('gives a program one of its own for 30 days, which is nobody of the company', async () => {
    const given = await token()
    expect(given).toMatchObject({ expires_in: 2_592_000, scope: 'read write' })
    expect((await graph('{ viewer { name app } }', {}, `Bearer ${given.access_token}`)).body.data.viewer).toEqual({ name: 'Acme Agents', app: true })
  })
  test('without the right token there is no answer, and a personal key has no word in front of it', async () => {
    const isThere = '{ viewer { id } }'
    expect(await notRefused([
      ['no token', () => ask(`${apps.at('api.linear.app')}/graphql`, 'POST', { query: isThere }), 401, 'AUTHENTICATION_ERROR'],
      ['a key with a word in front', () => graph(isThere, {}, `Bearer ${linearKey('eddie')}`), 401, 'AUTHENTICATION_ERROR'],
      ['a token without it', async () => graph(isThere, {}, (await token()).access_token), 401, 'AUTHENTICATION_ERROR'],
      ['a wrong secret', () => trade({ grant_type: 'client_credentials', client_secret: 'wrong', scope: 'read' }), 401, 'invalid_client'],
      ['a file', () => ask(`${apps.at('uploads.linear.app')}/a/b`), 401, 'authorization header'],
    ])).toEqual([])
  })
})

describe('what it refuses', () => {
  test('stands in a good answer when a field says so, and in a bad one when the question is none', async () => {
    const [bug, area, checkout, invoices, call] = [await labelId('Bug'), await labelId('Area'), await labelId('Checkout'), await labelId('Invoices'), await labelId('On call')]
    const [eng, waiting, issue] = [await teamId('ENG'), await stateId('OPS', 'Waiting'), issueOf('ENG-2')]
    const [first, second] = issue.comments
    const make = (input: object) => graph('mutation ($input: IssueCreateInput!) { issueCreate(input: $input) { success } }', { input: { teamId: eng, title: 'x', ...input } })
    const say = (input: object) => graph('mutation ($input: CommentCreateInput!) { commentCreate(input: $input) { success } }', { input: { issueId: issue.id, body: 'x', ...input } })
    const reader = `Bearer ${(await token('read')).access_token}`
    const before = JSON.stringify(apps.state(S).issues)
    expect(await notRefused([
      ['no question', () => graph(''), 400, 'errors'],
      ['a field that is not there', () => graph('{ viewer { salary } }'), 400, 'GRAPHQL_VALIDATION_FAILED'],
      ['a value of another kind', () => change('ENG-2', { priority: 'high' }), 400, 'BAD_USER_INPUT'],
      ['an issue that is not there', () => graph('{ issue(id: "ENG-99") { id } }'), 200, 'Entity not found: Issue'],
      ['an issue of a private team', () => graph('{ issue(id: "PAY-1") { id } }'), 200, 'Entity not found: Issue'],
      ['a private team', async () => make({ teamId: await teamId('PAY') }), 200, 'Entity not found: Team'],
      ['a comment that is not there', () => say({ parentId: '7c1a4f5e-0000-4000-8000-000000000000' }), 200, 'Entity not found: Comment'],
      ['a change with a token that may only read', () => change('ENG-2', { title: 'x' }, reader), 200, 'FORBIDDEN'],
      ['a state of another team', () => change('ENG-2', { stateId: waiting }), 200, 'INVALID_INPUT'],
      ['a label of another team', () => change('ENG-2', { labelIds: [call] }), 200, 'labelIds for incorrect team'],
      ['a group of labels', () => change('ENG-2', { labelIds: [area] }), 200, 'is a group'],
      ['two labels of one group', () => change('ENG-2', { labelIds: [checkout, invoices] }), 200, 'exclusive child labels'],
      ['all labels and more labels', () => change('ENG-2', { labelIds: [bug], addedLabelIds: [checkout] }), 200, 'cannot be combined'],
      ['a number that is there', () => make({ id: issue.id }), 200, 'already exists'],
      ['a number of version 1', () => make({ id: '7c1a4f5e-0000-1000-8000-000000000000' }), 200, 'INVALID_INPUT'],
      ['a second comment with a number', () => say({ id: first.id }), 200, 'already exists'],
      ['an answer to an answer', () => say({ parentId: second.id }), 200, 'first comment of a thread'],
      ['the comment of somebody else', () => graph('mutation ($id: String!) { commentUpdate(id: $id, input: { body: "x" }) { success } }', { id: first.id }), 200, 'FORBIDDEN'],
      ['251 on a page', () => graph('{ issues(first: 251) { nodes { id } } }'), 200, 'INVALID_INPUT'],
      ['a cursor of another list', () => graph('{ issues(after: "x") { nodes { id } } }'), 200, 'cursor'],
      ['too much at once', () => graph('{ issues(first: 250) { nodes { comments(first: 250) { nodes { body } } } } }'), 400, 'The most is 10000'],
    ])).toEqual([])
    expect(JSON.stringify(apps.state(S).issues)).toBe(before)
  })
  test('is told after 2,500 calls of a person in an hour, and a program has more', async () => {
    const asked = async (times: number, by: string) => {
      const all: number[] = []
      for (let left = times; left > 0; left -= 100) all.push(...(await Promise.all(Array.from({ length: Math.min(100, left) }, () => graph('{ viewer { id } }', {}, by)))).map(({ status }) => status))
      return all.filter((status) => status === 429).length
    }
    expect(await asked(2_500, linearKey('mia'))).toBe(0)
    const late = await graph('{ viewer { id } }', {}, linearKey('mia'))
    expect([late.status, late.headers.get('retry-after'), late.body.errors[0].extensions.code]).toEqual([429, '2', 'RATELIMITED'])
    expect(await asked(2_600, `Bearer ${(await token()).access_token}`)).toBe(0)
    later(3_000)
    expect(await asked(1, linearKey('mia'))).toBe(0)
  }, 30_000)
})

describe('what it does', () => {
  test('a change after three minutes stands in the history, with what was there before', async () => {
    const history = async (key: string) => (await graph(`{ issue(id: "${key}") { history(first: 9) { nodes { fromState { name } toState { name } fromPriority toPriority actor { displayName } } } } }`)).body.data.issue.history.nodes
    await apps.do(S, 'issue', { title: 'New', person: 'mia' })
    await apps.do(S, 'change', { issue: 'ENG-4', person: 'mia', priority: 1 })
    expect(await history('ENG-4')).toEqual([])
    later(3 * MINUTE + 1)
    await apps.do(S, 'change', { issue: 'ENG-4', person: 'mia', priority: 2, state: 'Done' })
    expect(await history('ENG-4')).toMatchObject([{ fromPriority: 1, toPriority: 2, toState: { name: 'Done' }, actor: { displayName: 'mia' } }])
  })
  test('the search knows a new text after a minute', async () => {
    await apps.do(S, 'issue', { title: 'Zebra crossing' })
    const found = async () => (await graph('{ searchIssues(term: "zebra") { nodes { identifier } } }')).body.data.searchIssues.nodes
    expect(await found()).toEqual([])
    later(MINUTE + 1)
    expect(await found()).toEqual([{ identifier: 'ENG-4' }])
  })
  test('a team is seen by its members, and a person who has left is not among the people', async () => {
    const teams = async () => (await graph('{ teams { nodes { key } } }')).body.data.teams.nodes.map((one: { key: string }) => one.key).toSorted()
    expect(await teams()).toEqual(['ENG', 'OPS'])
    await apps.do(S, 'member', { person: 'eddie', team: 'PAY' })
    expect(await teams()).toEqual(['ENG', 'OPS', 'PAY'])
    await apps.do(S, 'member', { person: 'eddie', team: 'PAY', in: false })
    expect(await teams()).toEqual(['ENG', 'OPS'])
    await apps.do(S, 'member', { person: 'mia', has_left: true })
    const people = async (all: string) => (await graph(`{ users${all} { nodes { displayName } } }`)).text.includes('"mia"')
    expect([await people(''), await people('(includeDisabled: true)')]).toEqual([false, true])
  })
  test('a link that is there already gets the new title, and no second one', async () => {
    const link = (title: string, id: string | null = null) => graph('mutation ($title: String, $id: String) { attachmentLinkURL(issueId: "ENG-3", url: "https://desk.acme.test/1", title: $title, id: $id) { attachment { id } } }', { title, id })
    const first = (await link('One')).body.data.attachmentLinkURL.attachment.id
    expect((await link('Two')).body.data.attachmentLinkURL.attachment.id).toBe(first)
    expect(issueOf('ENG-3').links).toEqual([{ id: first, url: 'https://desk.acme.test/1', title: 'Two' }])
  })
})

describe('a webhook', () => {
  const SECRET = 'a-secret-of-this-test'
  const hook = (team?: string) => apps.do(S, 'webhook', { request_url: `${app.url}/linear`, secret: SECRET, ...(team && { team }) })
  it('is signed over its bytes, tells when it was sent in the body, and what was there before', async () => {
    await hook()
    await apps.do(S, 'change', { issue: 'ENG-2', person: 'mia', state: 'Done' })
    await until(() => app.seen.length === 1, 'the message')
    const [{ headers, text, body }] = app.seen as [TestApp['seen'][number]]
    expect(headers.get('linear-signature')).toBe(linearSignature(SECRET, text))
    expect(body).toMatchObject({ action: 'update', type: 'Issue', webhookTimestamp: START.getTime(), actor: { type: 'user', email: 'member@acme.test' }, data: { identifier: 'ENG-2', state: { name: 'Done' } } })
    expect(body.updatedFrom.stateId).toBe(await stateId('ENG', 'Todo'))
    expect(headers.get('linear-event')).toBe('Issue')
  })
  it('for all public teams says nothing of a private one, and one for a team says nothing of the others', async () => {
    await hook()
    await apps.do(S, 'issue', { title: 'Secret', team: 'PAY', person: 'olivia' })
    await apps.do(S, 'comment', { issue: 'OPS-1', text: 'Seen', person: 'mia' })
    await until(() => app.seen.length === 1, 'the comment')
    expect(app.seen.map(({ body }) => [body.type, body.data.body])).toEqual([['Comment', 'Seen']])
    await apps.do(S, 'webhook', { request_url: '', secret: SECRET })
    await hook('PAY')
    await apps.do(S, 'issue', { title: 'Public', person: 'mia' })
    await apps.do(S, 'issue', { title: 'Secret again', team: 'PAY', person: 'olivia' })
    await until(() => app.seen.length === 2, 'the private issue')
    expect(app.seen.at(-1)!.body.data.title).toBe('Secret again')
  })
})

describe('what a tracker asks', () => {
  const MAKE = 'mutation ($input: WebhookCreateInput!) { webhookCreate(input: $input) { success webhook { id enabled } } }'
  const hookIn = async (more: object = {}) => ({ input: { url: `${app.url}/linear`, teamId: await teamId('ENG'), resourceTypes: ['Issue', 'Comment'], ...more } })
  const olivia = linearKey('olivia')

  test('a webhook is for administrators, and tells only what was asked for while it is on', async () => {
    const key = async (scopes: string[], teams?: string[]) => ((await apps.do(S, 'key', { person: 'olivia', scopes, ...(teams && { teams }) })) as { key: string }).key
    const made = async (authorization: string, more?: object) => graph(MAKE, await hookIn(more), authorization)
    expect(await notRefused([
      ['a person who is none', () => made(linearKey('eddie')), 200, 'FORBIDDEN'],
      ['a program', async () => made(`Bearer ${(await token()).access_token}`), 200, 'FORBIDDEN'],
      ['a key without the scope', async () => made(await key(['read', 'write'])), 200, 'FORBIDDEN'],
      ['a team that the key is not for', async () => made(await key(['read', 'admin'], ['OPS'])), 200, 'Entity not found: Team'],
      ['no team', () => made(olivia, { teamId: null }), 200, 'Either teamId or allPublicTeams'],
      ['an address without https', () => made(olivia, { url: 'http://nexgile.test/x' }), 200, 'https'],
      ['something that is not told', () => made(olivia, { resourceTypes: ['Weather'] }), 200, 'Weather'],
      ['one that is not there', () => graph('{ webhook(id: "7c1a4f5e-0000-4000-8000-000000000000") { id } }', {}, olivia), 200, 'Entity not found: Webhook'],
    ])).toEqual([])
    const { id } = (await made(olivia, { secret: 'mine', resourceTypes: ['Comment'] })).body.data.webhookCreate.webhook
    expect((await made(olivia)).text).toContain('not unique')
    await apps.do(S, 'change', { issue: 'ENG-2', title: 'Not told' })
    await apps.do(S, 'comment', { issue: 'ENG-2', text: 'Told', person: 'mia' })
    await until(() => app.seen.length === 1, 'the comment')
    expect(app.seen[0]!.headers.get('linear-signature')).toBe(linearSignature('mine', app.seen[0]!.text))
    expect(app.seen[0]!.body).toMatchObject({ type: 'Comment', webhookId: id, data: { issue: { identifier: 'ENG-2', team: { key: 'ENG' } }, user: { name: 'Mia Member' } } })
    await graph('mutation ($id: String!) { webhookUpdate(id: $id, input: { enabled: false }) { success } }', { id }, olivia)
    await apps.do(S, 'comment', { issue: 'ENG-2', text: 'Not told', person: 'mia' })
    expect((await graph('query ($id: String!) { webhook(id: $id) { enabled resourceTypes team { key } } }', { id }, olivia)).body.data.webhook).toEqual({ enabled: false, resourceTypes: ['Comment'], team: { key: 'ENG' } })
    expect((await graph('mutation ($id: String!) { webhookDelete(id: $id) { success } }', { id }, olivia)).body.data.webhookDelete.success).toBe(true)
    expect([app.seen.length, apps.state(S).webhooks]).toEqual([1, []])
  })

  test('without a secret of ours Linear thinks of one, and tells it to the administrator', async () => {
    const { secret } = (await apps.do(S, 'webhook', { request_url: `${app.url}/linear`, team: 'ENG' })) as { secret: string }
    expect(secret).toMatch(/^lin_wh_\w{24}$/)
    await apps.do(S, 'issue', { title: 'Told' })
    await until(() => app.seen.length === 1, 'the issue')
    expect(app.seen[0]!.headers.get('linear-signature')).toBe(linearSignature(secret, app.seen[0]!.text))
  })

  test('the first made comes first when that is asked for, and a cursor stays a place when its issue is not in the list any more', async () => {
    for (const title of ['A', 'B', 'C']) {
      later(1_000)
      await apps.do(S, 'issue', { title })
    }
    const ask = async (filter: object, after?: string) => (await graph('query ($filter: IssueFilter, $after: String) { issues(filter: $filter, first: 2, after: $after, includeArchived: true, sort: [{ createdAt: { order: Ascending } }]) { nodes { identifier } pageInfo { endCursor hasNextPage } } }', { filter: { team: { key: { eq: 'ENG' } }, ...filter }, after })).body.data.issues
    const open = { state: { type: { neq: 'completed' } } }
    const first = await ask(open)
    expect(first.nodes).toEqual([{ identifier: 'ENG-1' }, { identifier: 'ENG-2' }])
    await apps.do(S, 'change', { issue: 'ENG-2', state: 'Done' })
    expect((await ask(open, first.pageInfo.endCursor)).nodes).toEqual([{ identifier: 'ENG-4' }, { identifier: 'ENG-5' }])
    const { teams } = (await graph('{ teams(filter: { key: { eq: "ENG" } }) { nodes { issueCount all: issueCount(includeArchived: true) } } }')).body.data
    expect(teams.nodes).toEqual([{ issueCount: 6, all: 6 }])
    await apps.do(S, 'delete', { issue: 'ENG-4' })
    await apps.do(S, 'archive', { issue: 'ENG-5' })
    const count = async () => (await graph('{ teams(filter: { key: { eq: "ENG" } }) { nodes { issueCount all: issueCount(includeArchived: true) } } }')).body.data.teams.nodes[0]
    expect(await count()).toEqual({ issueCount: 4, all: 6 })
    await apps.do(S, 'restore', { issue: 'ENG-4' })
    expect(await count()).toEqual({ issueCount: 5, all: 6 })
  })

  test('an issue is found by a comment on it, by its agent, and by the key that its team had before', async () => {
    later(60_000)
    await apps.do(S, 'comment', { issue: 'ENG-3', text: 'Late', person: 'mia' })
    const found = async (filter: string) => (await graph(`{ issues(filter: ${filter}) { nodes { identifier } } }`)).body.data.issues.nodes.map((one: { identifier: string }) => one.identifier)
    expect(await found(`{ comments: { some: { updatedAt: { gte: "${time.toISOString()}" } } } }`)).toEqual(['ENG-3'])
    await token('read,write,app:assignable')
    await apps.do(S, 'change', { issue: 'ENG-1', agent: DEV_LINEAR.program })
    expect(await found('{ delegate: { null: false } }')).toEqual(['ENG-1'])
    await apps.do(S, 'rename_team', { team: 'ENG', to: 'PLAT', name: 'Platform' })
    expect((await graph('{ issue(id: "ENG-3") { identifier team { key name } previousIdentifiers } }')).body.data.issue).toEqual({ identifier: 'PLAT-3', team: { key: 'PLAT', name: 'Platform' }, previousIdentifiers: [] })
    later(60_000)
    await apps.do(S, 'change', { issue: 'PLAT-3', team: 'OPS' })
    expect((await graph('{ issue(id: "PLAT-3") { identifier previousIdentifiers addedToTeamAt } }')).body.data.issue).toEqual({ identifier: 'OPS-2', previousIdentifiers: ['PLAT-3'], addedToTeamAt: time.toISOString() })
    await apps.do(S, 'new_team', { key: 'WEB', name: 'Web' })
    expect((await apps.do(S, 'issue', { title: 'x', team: 'WEB' })) as object).toEqual({ issue: 'WEB-1' })
  })

  test('a label is made once', async () => {
    const label = (name: string, team: string | null) => graph('mutation ($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { success } }', { input: { name, teamId: team } })
    expect((await label('Pay', await teamId('ENG'))).body.data.issueLabelCreate.success).toBe(true)
    expect(await notRefused([
      ['twice in the team', async () => label('pay', await teamId('ENG')), 200, 'duplicate label name'],
      ['for all, when a team has it', () => label('Pay', null), 200, 'duplicate label name'],
      ['in a team, when all have it', async () => label('Bug', await teamId('OPS')), 200, 'duplicate label name'],
    ])).toEqual([])
    expect((await label('Pay', await teamId('OPS'))).body.data.issueLabelCreate.success).toBe(true)
  })

  test('a key can be for less than its person, and a program that is not allowed to signs in no more', async () => {
    const { key } = (await apps.do(S, 'key', { person: 'eddie', scopes: ['read'], teams: ['OPS'] })) as { key: string }
    expect((await graph('{ teams { nodes { key } } issues { nodes { identifier } } }', {}, key)).body.data).toEqual({ teams: { nodes: [{ key: 'OPS' }] }, issues: { nodes: [{ identifier: 'OPS-1' }] } })
    expect((await change('OPS-1', { title: 'x' }, key)).text).toContain('FORBIDDEN')
    const old = await token('read')
    const also = await token('read')
    const who = async (given: string) => (await graph('{ viewer { id } }', {}, `Bearer ${given}`)).status
    expect([await who(old.access_token), await who(also.access_token)]).toEqual([200, 200])
    const next = await token('read,write')
    expect([await who(old.access_token), await who(also.access_token), await who(next.access_token)]).toEqual([401, 401, 200])
    expect(await token('read,admin')).toMatchObject({ error: 'invalid_scope' })
    await apps.do(S, 'client_credentials', { on: false })
    expect(await token('read')).toMatchObject({ error: 'Error', error_description: 'Client does not support the client_credentials grant type' })
    expect(await who(next.access_token)).toBe(200)
  })
})

describe('an agent in an issue', () => {
  const PROFILE = `https://linear.app/acme/profiles/${DEV_LINEAR.program}`
  const agent = async (scope = 'read,write,app:assignable,app:mentionable') => `Bearer ${(await token(scope)).access_token}`
  const sessions = (of: string) => apps.state(S).sessions.filter((one: { issue: string }) => one.issue === of)
  const act = (by: string, agentSessionId: string, content: object, more: object = {}) => graph('mutation ($input: AgentActivityCreateInput!) { agentActivityCreate(input: $input) { success agentActivity { id sourceComment { body } } } }', { input: { agentSessionId, content, ...more } }, by)

  test('it is given an issue beside the person who has it, and gets a session with a thread', async () => {
    const by = await agent()
    const id = (await graph('{ viewer { id } }', {}, by)).body.data.viewer.id
    expect((await change('ENG-2', { assigneeId: id })).text).toContain('delegate')
    expect((await change('ENG-2', { delegateId: id })).body.data.issueUpdate.success).toBe(true)
    const issue = (await graph('{ issue(id: "ENG-2") { assignee { displayName } delegate { displayName app } comments { nodes { body agentSession { id status appUser { id } } } } } }')).body.data.issue
    expect(issue).toMatchObject({ assignee: { displayName: 'mia' }, delegate: { displayName: DEV_LINEAR.program, app: true } })
    const [{ body, agentSession }] = issue.comments.nodes.filter((one: { agentSession: unknown }) => one.agentSession)
    expect([body, agentSession.status, agentSession.appUser.id]).toEqual(['This thread is for an agent session with Acme Agents.', 'pending', id])

    expect((await act(by, agentSession.id, { type: 'thought', body: 'I look.' }, { ephemeral: true })).body.data.agentActivityCreate.success).toBe(true)
    await act(by, agentSession.id, { type: 'action', action: 'Read', parameter: 'src' })
    const asked = await act(by, agentSession.id, { type: 'elicitation', body: 'Which one?' }, { signal: 'select', signalMetadata: { options: [{ label: 'A', value: 'a' }] } })
    expect(asked.body.data.agentActivityCreate.agentActivity.sourceComment).toEqual({ body: 'Which one?' })
    expect(sessions('ENG-2')).toMatchObject([{ status: 'awaitingInput', activities: [{ type: 'action' }, { type: 'elicitation', signal: 'select' }] }])
    await apps.do(S, 'comment', { issue: 'ENG-2', text: 'A', person: 'mia', parent: sessions('ENG-2')[0].comment })
    expect(sessions('ENG-2')[0]).toMatchObject({ status: 'active' })
    expect(sessions('ENG-2')[0].activities.at(-1)).toMatchObject({ by: 'mia', type: 'prompt', body: 'A' })
    await act(by, agentSession.id, { type: 'response', body: 'Done.' })
    expect(sessions('ENG-2')[0].status).toBe('complete')
  })
  test('it is named by the address of its page, on a comment or in an answer, and says nothing for 30 minutes at most', async () => {
    const by = await agent()
    await apps.do(S, 'comment', { issue: 'ENG-3', text: `${PROFILE} please`, person: 'mia' })
    expect(sessions('ENG-3')).toMatchObject([{ status: 'pending' }])
    const [{ id }] = sessions('ENG-3')
    const status = async () => (await graph('query ($id: String!) { agentSession(id: $id) { status sourceComment { body } } }', { id }, by)).body.data.agentSession
    expect(await status()).toEqual({ status: 'pending', sourceComment: { body: `${PROFILE} please` } })
    later(30 * MINUTE + 1)
    expect((await status()).status).toBe('stale')
    await act(by, id, { type: 'thought', body: 'Here' })
    expect((await status()).status).toBe('active')
    later(1_000)
    await apps.do(S, 'stop', { issue: 'ENG-3' })
    expect((await status()).status).toBe('stopping')
    expect((await graph('{ agentSessions(first: 5) { nodes { activities { nodes { signal content { ... on AgentActivityPromptContent { body } } } } } } }', {}, by)).body.data.agentSessions.nodes[0].activities.nodes[0]).toEqual({ signal: 'stop', content: { body: 'Stop' } })
  })
  test('a plan and links are set whole, and links can come one by one', async () => {
    const by = await agent()
    const id = (await graph('mutation { agentSessionCreateOnIssue(input: { issueId: "ENG-1", externalUrls: [{ label: "Open", url: "https://x.test/1" }] }) { agentSession { id } } }', {}, by)).body.data.agentSessionCreateOnIssue.agentSession.id
    const update = (input: object, as = by) => graph('mutation ($id: String!, $input: AgentSessionUpdateInput!) { agentSessionUpdate(id: $id, input: $input) { success agentSession { plan externalLinks { label url } } } }', { id, input }, as)
    const plan = [{ content: 'One', status: 'completed' }, { content: 'Two', status: 'inProgress' }]
    expect((await update({ plan, addedExternalUrls: [{ label: 'PR', url: 'https://x.test/2' }] })).body.data.agentSessionUpdate.agentSession).toEqual({ plan, externalLinks: [{ label: 'Open', url: 'https://x.test/1' }, { label: 'PR', url: 'https://x.test/2' }] })
    const comments = issueOf('ENG-1').comments
    const reader = await apps.do(S, 'key', { person: 'mia', scopes: ['read', 'write'] }) as { key: string }
    expect(await notRefused([
      ['a plan that is none', () => update({ plan: [{ content: 'One', status: 'done' }] }), 200, 'plan is a list'],
      ['a plan of 101 steps', () => update({ plan: Array.from({ length: 101 }, () => plan[0]) }), 200, 'plan is a list'],
      ['a link twice', () => update({ addedExternalUrls: [{ label: 'Again', url: 'https://x.test/1' }] }), 200, 'stands there once'],
      ['both ways at once', () => update({ externalUrls: [], removedExternalUrls: ['https://x.test/1'] }), 200, 'cannot be combined'],
      ['a person', () => update({ plan }, reader.key), 200, 'FORBIDDEN'],
      ['words that are none', () => act(by, id, { type: 'thought' }), 200, 'content of'],
      ['a kind that is none', () => act(by, id, { type: 'song', body: 'x' }), 200, 'content.type'],
      ['a passing answer', () => act(by, id, { type: 'response', body: 'x' }, { ephemeral: true }), 200, 'ephemeral'],
      ['a choice without choices', () => act(by, id, { type: 'elicitation', body: 'x' }, { signal: 'select' }), 200, 'options'],
      ['a stop of its own', () => act(by, id, { type: 'thought', body: 'x' }, { signal: 'stop' }), 200, 'comes from a person'],
      ['a session at an answer', async () => graph('mutation ($input: AgentSessionCreateOnComment!) { agentSessionCreateOnComment(input: $input) { success } }', { input: { commentId: issueOf('ENG-2').comments[1].id } }, by), 200, 'first comment'],
      ['one that is not there', () => act(by, '7c1a4f5e-0000-4000-8000-000000000000', { type: 'thought', body: 'x' }), 200, 'Entity not found: AgentSession'],
    ])).toEqual([])
    expect(issueOf('ENG-1').comments).toEqual(comments)
  })
  test('without the scopes it is no agent: it cannot be given an issue, is not heard of, and has no session', async () => {
    const by = await agent('read,write')
    const id = (await graph('{ viewer { id } }', {}, by)).body.data.viewer.id
    expect((await change('ENG-2', { delegateId: id })).text).toContain('cannot be given issues')
    await expect(apps.do(S, 'change', { issue: 'ENG-2', agent: DEV_LINEAR.program })).rejects.toThrow('app:assignable')
    await apps.do(S, 'comment', { issue: 'ENG-2', text: PROFILE, person: 'mia' })
    expect(apps.state(S).sessions).toEqual([])
    expect((await graph('mutation { agentSessionCreateOnIssue(input: { issueId: "ENG-1" }) { success } }', {}, by)).text).toContain('FORBIDDEN')
  })
})

test('a command with something that is not there is told what is there', async () => {
  for (const [command, input, says] of [
    ['issue', { title: 'x', team: 'SALES' }, 'ENG, OPS, PAY'], ['issue', { title: 'x', state: 'Nowhere' }, 'Backlog'], ['change', { issue: 'ENG-99' }, 'one that is there'], ['state', { team: 'ENG', name: 'Nowhere', to: 'x' }, 'state of this team'], ['comment', { issue: 'ENG-2' }, 'text'],
  ] as const) await expect(apps.do(S, command, input)).rejects.toThrow(says)
})
