/** The made-up Todoist (CNX-3, #2011). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/todoist.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { DEV_TODOIST, PEOPLE, startFakeApps, todoistSignature, todoistUser, type FakeApps } from '../../fake-apps.ts'
import { ask, bearer, form, pkce, sentTo, startApp, type TestApp } from './help.ts'

let apps: FakeApps
let app: TestApp
let time = new Date('2027-03-31T09:00:00Z')
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => time })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
beforeEach(() => {
  time = new Date('2027-03-31T09:00:00Z')
  apps.reset()
  app.answers = null
  app.seen.length = 0
})

const MIA = DEV_TODOIST.personalToken('mia')
const api = (path: string, token = MIA) => ask(`${apps.at('api.todoist.com')}/api/v1${path}`, 'GET', undefined, bearer(token))
const commands = (list: unknown, token = MIA) => ask(`${apps.at('api.todoist.com')}/api/v1/sync`, 'POST', form({ commands: typeof list === 'string' ? list : JSON.stringify(list) }), bearer(token))
const one = async (type: string, args: Record<string, unknown>, { uuid = crypto.randomUUID(), token = MIA, temp = uuid }: { uuid?: string; token?: string; temp?: string } = {}) => {
  const { status, body } = await commands([{ type, uuid, temp_id: temp, args }], token)
  return { status, said: body.sync_status?.[uuid] ?? body, id: body.temp_id_mapping?.[temp] as string }
}
const tasksOf = (person = 'member@acme.test') => apps.state('todoist').tasks.filter((task: any) => task.person === person)
const titles = (got: Awaited<ReturnType<typeof api>>) => got.body.results.map((task: any) => task.content)
const find = (query: string, more = '') => api(`/tasks/filter?query=${encodeURIComponent(query)}${more}`)

const BACK = 'http://127.0.0.1:4170/back'
const page = (more: Record<string, string> = {}, without: string[] = []) => {
  const query = new URLSearchParams({ client_id: DEV_TODOIST.clientId, redirect_uri: BACK, response_type: 'code', scope: 'data:read_write,data:delete', state: 's-1', as: 'mia', ...more })
  for (const name of without) query.delete(name)
  return ask(`${apps.at('app.todoist.com')}/oauth/authorize?${query}`)
}
const trade = (fields: Record<string, string>) => ask(`${apps.at('api.todoist.com')}/oauth/access_token`, 'POST', form({ client_id: DEV_TODOIST.clientId, client_secret: DEV_TODOIST.clientSecret, ...fields }))
const connect = async (more: Record<string, string> = {}) => (await trade({ grant_type: 'authorization_code', code: sentTo(await page(more)).get('code')!, redirect_uri: BACK })).body as { access_token: string; refresh_token: string; scope: string; expires_in: number }
const renew = (refresh: string, more: Record<string, string> = {}) => trade({ grant_type: 'refresh_token', refresh_token: refresh, ...more })

describe('signing in', () => {
  it('gives a code, and for it tokens that end, with the rights that a comma separates', async () => {
    const { verifier, challenge } = pkce()
    const back = sentTo(await page({ code_challenge: challenge, code_challenge_method: 'S256' }))
    expect(back.get('state')).toBe('s-1')
    expect((await trade({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: 'x'.repeat(43) })).body).toEqual({ error: 'bad_authorization_code' })
    const got = await trade({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: verifier })
    expect(got.body).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'data:read_write,data:delete' })
    expect((await api('/user', got.body.access_token)).body).toMatchObject({ full_name: 'Mia Member', email: 'member@acme.test', id: todoistUser(PEOPLE.find(({ key }) => key === 'mia')!) })
    // a code is good once
    expect((await trade({ grant_type: 'authorization_code', code: back.get('code')!, redirect_uri: BACK, code_verifier: verifier })).body).toEqual({ error: 'bad_authorization_code' })
  })

  it.each([
    [{ as: '' }, [], 'access_denied'],
    [{ scope: 'data:read data:delete' }, [], 'invalid_scope'],
    [{ scope: 'data:everything' }, [], 'invalid_scope'],
    [{}, ['scope'], 'invalid_scope'],
    [{ response_type: 'token' }, [], 'unsupported_response_type'],
    [{ code_challenge: 'short', code_challenge_method: 'S256' }, [], 'invalid_request'],
    [{}, ['state'], 'invalid_request'],
  ] as Array<[Record<string, string>, string[], string]>)('sends the person back without a code: %j %j', async (more, without, error) => {
    const back = sentTo(await page(more, without))
    expect([back.get('error'), back.get('code')]).toEqual([error, null])
  })

  it('asks who it is, and sends nobody to an address that is not entered', async () => {
    const asks = await page({}, ['as'])
    expect([asks.status, asks.text.includes('Mia Member'), asks.text.includes('data:read_write data:delete')]).toEqual([200, true, true])
    expect((await page({ redirect_uri: 'https://example.com/back' })).status).toBe(400)
    expect((await page({ client_id: 'other' })).status).toBe(400)
  })

  it('refuses a wrong secret, and a code that is late or for another address', async () => {
    const code = sentTo(await page()).get('code')!
    expect((await trade({ code, redirect_uri: BACK, client_secret: 'wrong' })).body).toEqual({ error: 'incorrect_application_credentials' })
    expect((await renew('x', { client_secret: 'wrong' })).body).toEqual({ error: 'invalid_client' })
    expect((await trade({ code, redirect_uri: `${BACK}/other` })).body).toEqual({ error: 'bad_authorization_code' })
    time = new Date(time.getTime() + 61_000)
    expect((await trade({ code, redirect_uri: BACK })).body).toEqual({ error: 'bad_authorization_code' })
  })

  it('renews once with each token: a second time within 60 seconds gives the same access, and later everything ends', async () => {
    const first = await connect()
    const second = (await renew(first.refresh_token)).body
    expect(second.refresh_token).not.toBe(first.refresh_token)
    const again = await renew(first.refresh_token)
    expect([again.status, again.body.access_token, 'refresh_token' in again.body]).toEqual([200, second.access_token, false])
    expect((await api('/user', second.access_token)).status).toBe(200)
    time = new Date(time.getTime() + 61_000)
    expect((await renew(first.refresh_token)).body).toEqual({ error: 'invalid_grant' })
    expect((await renew(second.refresh_token)).body).toEqual({ error: 'invalid_grant' })
    const lost = await api('/user', second.access_token)
    expect([lost.status, lost.body.error_tag, lost.headers.get('www-authenticate')?.includes('invalid_token')]).toEqual([401, 'UNAUTHORIZED', true])
  })

  it('gives a new token fewer rights when it is asked, and never more', async () => {
    const { refresh_token: refresh } = await connect({ scope: 'data:read_write' })
    expect((await renew(refresh, { scope: 'data:delete' })).body).toEqual({ error: 'invalid_scope' })
    expect((await renew(refresh, { scope: 'data:read_write' })).body.scope).toBe('data:read_write')
  })

  it('ends a token after an hour, and at once when the person takes the access away', async () => {
    const { access_token: token, refresh_token: refresh } = await connect()
    time = new Date(time.getTime() + 3_600_000)
    expect((await api('/user', token)).status).toBe(401)
    const { access_token: next } = (await renew(refresh)).body
    expect((await api('/user', next)).status).toBe(200)
    await apps.do('todoist', 'revoke', { person: 'mia' })
    expect((await api('/user', next)).status).toBe(401)
    expect((await api('/user', '')).status).toBe(401)
    expect((await api('/user')).status).toBe(200)
  })

  it('holds a token to its rights', async () => {
    const reader = (await connect({ scope: 'data:read' })).access_token
    expect((await api('/user', reader)).status).toBe(200)
    expect(await one('item_add', { content: 'x' }, { token: reader })).toMatchObject({ status: 403, said: { error_tag: 'AUTH_INSUFFICIENT_TOKEN_SCOPE' } })
    const writer = (await connect({ scope: 'data:read_write' })).access_token
    const { id } = await one('item_add', { content: 'x' }, { token: writer })
    expect(await one('item_delete', { id }, { token: writer })).toMatchObject({ status: 403 })
    const adder = (await connect({ scope: 'task:add' })).access_token
    expect((await one('item_add', { content: 'y' }, { token: adder })).said).toBe('ok')
    expect((await api('/user', adder)).status).toBe(403)
  })
})

describe('the lists', () => {
  it('show each person their own, and nothing of anybody else', async () => {
    expect(titles(await find('all'))).toEqual(['Call the supplier', 'Räder & Reifen bestellen 🚲', 'Private note of Mia Member'])
    const [mine] = tasksOf()
    expect((await api(`/tasks/${mine.id}`)).body).toMatchObject({ content: 'Call the supplier', priority: 4, labels: ['Phone'], checked: false, due: { date: '2027-03-31' } })
    expect((await api(`/tasks/${mine.id}`, DEV_TODOIST.personalToken('adam'))).status).toBe(404)
    expect((await one('item_close', { id: mine.id }, { token: DEV_TODOIST.personalToken('adam') })).said).toMatchObject({ error_tag: 'ITEM_NOT_FOUND', http_code: 404 })
    expect((await api('/projects')).body.results.map((project: any) => project.name)).toEqual(['Inbox', 'Purchasing'])
  })

  it('come page by page, with a cursor', async () => {
    const page1 = await find('all', '&limit=2')
    expect(titles(page1)).toHaveLength(2)
    const page2 = await find('all', `&limit=2&cursor=${page1.body.next_cursor}`)
    expect([titles(page2).length, page2.body.next_cursor]).toEqual([1, null])
    for (const wrong of ['&limit=201', '&limit=0', '&limit=x', '&cursor=abc']) expect((await find('all', wrong)).body.error_tag, wrong).toBe('INVALID_ARGUMENT_VALUE')
    apps.fault({ fault: 'small_pages', service: 'todoist' })
    expect(titles(await find('all', '&limit=200'))).toHaveLength(1)
  })

  it.each([
    ['today', ['Call the supplier']],
    ['overdue', ['Räder & Reifen bestellen 🚲']],
    ['today | overdue', ['Call the supplier', 'Räder & Reifen bestellen 🚲']],
    ['no date', ['Private note of Mia Member']],
    ['p1', ['Call the supplier']],
    ['#Purchasing & !@phone', ['Räder & Reifen bestellen 🚲']],
    ['search: räder', ['Räder & Reifen bestellen 🚲']],
    ['(today | no date) & p4', ['Private note of Mia Member']],
    ['7 days', ['Call the supplier']],
    ['tomorrow', []],
  ])('are filtered by "%s"', async (query, expected) => {
    expect(titles(await find(query))).toEqual(expected)
  })

  it.each([['today, overdue', ','], ['invoice', 'invoice'], ['#Nothing', '#Nothing'], ['(today', undefined], ['today |', undefined], ['today )', undefined], ['', null]])('refuse a filter that they do not understand: "%s"', async (query, token) => {
    const { status, body } = await find(query)
    expect(status).toBe(400)
    expect([body.error_tag, body.error_extra.unrecognized_token]).toEqual(token === null ? ['INVALID_ARGUMENT_VALUE', undefined] : ['INVALID_SEARCH_QUERY', token])
  })

  it('show what was finished in a time: from the first moment on, and not the last one', async () => {
    const { id } = await one('item_add', { content: 'Done soon' })
    await one('item_close', { id })
    const between = (since: string, until: string) => api(`/tasks/completed/by_completion_date?since=${since}&until=${until}`)
    expect((await between('2027-03-31T09:00:00Z', '2027-03-31T09:00:01Z')).body.items.map((task: any) => [task.id, task.checked, task.completed_at])).toEqual([[id, true, '2027-03-31T09:00:00.000000Z']])
    expect((await between('2027-03-31T08:00:00Z', '2027-03-31T09:00:00Z')).body.items).toEqual([])
    expect((await api(`/tasks/${id}`)).status).toBe(404)
    for (const [since, until] of [['x', '2027-03-31T09:00:00Z'], ['2027-03-31T09:00:00Z', '2027-03-30T09:00:00Z'], ['2026-01-01T00:00:00Z', '2027-03-31T09:00:00Z']] as const) expect((await between(since, until)).status).toBe(400)
  })
})

describe('the commands', () => {
  it('make, change, finish, open again, comment on and delete a task', async () => {
    const { id, said } = await one('item_add', { content: 'Buy paper', description: 'A4', due: { string: 'tomorrow' }, priority: 3, labels: ['Office'] })
    expect(said).toBe('ok')
    await one('item_update', { id, content: 'Buy more paper', due: { string: 'every friday' } })
    expect((await api(`/tasks/${id}`)).body).toMatchObject({ content: 'Buy more paper', description: 'A4', priority: 3, due: { date: '2027-04-02', is_recurring: true } })
    // one that comes again goes on to its next day
    await one('item_close', { id })
    expect((await api(`/tasks/${id}`)).body).toMatchObject({ checked: false, due: { date: '2027-04-09' } })
    await one('item_update', { id, due: null })
    await one('item_close', { id })
    expect((await api(`/tasks/${id}`)).status).toBe(404)
    await one('item_uncomplete', { id })
    expect((await one('note_add', { item_id: id, content: 'The shop is closed' })).id).toMatch(/^6X/)
    expect((await api(`/tasks/${id}`)).body).toMatchObject({ checked: false, note_count: 1 })
    await one('item_delete', { id })
    expect([(await api(`/tasks/${id}`)).status, apps.state('todoist').comments]).toEqual([404, []])
  })

  it('are done once for each number, also when the answer was lost, and with the id of the first time', async () => {
    const uuid = crypto.randomUUID()
    apps.fault({ fault: 'lost_answer', service: 'todoist' })
    await expect(one('item_add', { content: 'Only once' }, { uuid })).rejects.toThrow()
    const [again, other] = [await one('item_add', { content: 'Only once' }, { uuid }), await one('item_add', { content: 'Only once' }, { uuid, token: DEV_TODOIST.personalToken('adam') })]
    expect(tasksOf().filter((task: any) => task.content === 'Only once').map((task: any) => task.id)).toEqual([again.id])
    // the number of one person says nothing about the command of another
    expect(other.id).not.toBe(again.id)
    // one that failed is tried again
    const next = crypto.randomUUID()
    expect((await one('item_add', { content: ' ' }, { uuid: next })).said).toMatchObject({ error_tag: 'INVALID_ARGUMENT_VALUE' })
    expect((await one('item_add', { content: 'Now right' }, { uuid: next })).said).toBe('ok')
  })

  it('of one request run one after the other, and a wrong one stops nothing', async () => {
    const { body } = await commands([
      { type: 'item_add', uuid: 'a', temp_id: 'new', args: { content: 'First' } },
      { type: 'item_close', uuid: 'b', args: { id: 'nothing' } },
      { type: 'note_add', uuid: 'c', args: { item_id: 'new', content: 'On the first' } },
      { type: 'item_fly', uuid: 'd', args: {} },
    ])
    expect([body.sync_status.a, body.sync_status.b.error_tag, body.sync_status.c, body.sync_status.d.http_code]).toEqual(['ok', 'ITEM_NOT_FOUND', 'ok', 400])
    expect(apps.state('todoist').comments).toMatchObject([{ task: body.temp_id_mapping.new, content: 'On the first' }])
  })

  it('are refused as a whole when the request is wrong, and none of them runs', async () => {
    const add = (uuid?: string) => ({ type: 'item_add', ...(uuid !== undefined && { uuid }), args: { content: 'Too many' } })
    const before = tasksOf().length
    expect((await commands([add('a'), add()])).status).toBe(400)
    expect((await commands(Array.from({ length: 101 }, (_, n) => add(String(n))))).body).toMatchObject({ http_code: 400, error_extra: { max_count: 100 } })
    expect((await commands('{"no":"list"}')).status).toBe(400)
    expect((await ask(`${apps.at('api.todoist.com')}/api/v1/sync`, 'POST', { commands: [add('a')] }, bearer(MIA))).status).toBe(400)
    expect((await commands(`[${JSON.stringify({ ...add('a'), args: { content: 'x'.repeat(1024 * 1024) } })}]`)).status).toBe(413)
    expect(tasksOf()).toHaveLength(before)
  })

  it.each([
    [{ content: 'x'.repeat(501) }, 'content'], [{}, 'content'], [{ content: 'x', due: { string: 'some day' } }, 'due'], [{ content: 'x', due: '2027-01-01' }, 'due'], [{ content: 'x', due: { string: '2027-02-30' } }, 'due'], [{ content: 'x', priority: 5 }, 'priority'],
    [{ content: 'x', labels: 'Food' }, 'labels'], [{ content: 'x', description: 'x'.repeat(16_384) }, 'description'], [{ content: 'x', color: 'red' }, 'color'],
  ])('refuse a wrong value: %#', async (args, argument) => {
    expect((await one('item_add', args)).said).toMatchObject({ error_tag: 'INVALID_ARGUMENT_VALUE', http_code: 400, error_extra: { argument } })
    expect((await one('item_add', { content: 'x', project_id: 'nothing' })).said).toMatchObject({ error_tag: 'PROJECT_NOT_FOUND' })
  })

  it('say when there are too many of them', async () => {
    const answers = await Promise.all(Array.from({ length: 1005 }, () => api('/user')))
    const late = answers.filter(({ status }) => status === 429)
    expect(late.length).toBeGreaterThan(0)
    expect(Number(late[0]!.headers.get('retry-after'))).toBeGreaterThan(0)
    // the limit is for each user
    expect((await api('/user', DEV_TODOIST.personalToken('adam'))).status).toBe(200)
  })
})

describe('the events', () => {
  beforeEach(() => apps.do('todoist', 'app', { request_url: `${app.url}/todoist` }))

  it('come signed, for people who have agreed to the app, and for nobody else', async () => {
    await apps.do('todoist', 'finish_task', { person: 'mia', task: 'Call the supplier' })
    expect(app.seen).toEqual([])
    await connect()
    await apps.do('todoist', 'add_task', { person: 'mia', title: 'Order bolts', project: 'Purchasing', due: 'tomorrow' })
    await apps.do('todoist', 'finish_task', { person: 'mia', task: 'Order bolts' })
    await apps.do('todoist', 'finish_task', { person: 'adam', task: 'Call the supplier' })
    expect(app.seen.map(({ body }) => body.event_name)).toEqual(['item:added', 'item:completed'])
    const [, seen] = app.seen
    expect(seen!.headers.get('x-todoist-hmac-sha256')).toBe(todoistSignature(seen!.text, DEV_TODOIST.clientSecret))
    expect(seen!.body).toMatchObject({ user_id: todoistUser(PEOPLE.find(({ key }) => key === 'mia')!), event_data: { content: 'Order bolts', checked: true, completed_at: '2027-03-31T09:00:00.000000Z' }, version: '10' })
    apps.fault({ fault: 'wrong_signature' })
    await apps.do('todoist', 'add_task', { person: 'mia', title: 'Not from Todoist' })
    expect(app.seen[2]!.headers.get('x-todoist-hmac-sha256')).not.toBe(todoistSignature(app.seen[2]!.text, DEV_TODOIST.clientSecret))
  })

  it('come again after 15 minutes with the same number, three times', async () => {
    await connect()
    app.answers = () => new Response(null, { status: 202 })
    await apps.do('todoist', 'add_task', { person: 'mia', title: 'Order bolts' })
    for (let n = 0; n < 5; n++) await apps.forward(15 * 60_000)
    expect(app.seen).toHaveLength(4)
    expect(new Set(app.seen.map(({ headers }) => headers.get('x-todoist-delivery-id'))).size).toBe(1)
  })

  it('go only to this machine', async () => {
    await expect(apps.do('todoist', 'app', { request_url: 'https://example.com/hook' })).rejects.toThrow('address of this machine')
  })
})

describe('a world for one test of a package', () => {
  it('begins with its own tasks, gives the access of a person, and lets one call go wrong', async () => {
    const made = await ask(`${apps.url}/_dev/worlds`, 'POST', { start: { todoist: { tasks: [{ id: 't-1', person: 'mia', title: 'Call the supplier', due: '2027-03-31' }, { person: 'adam', title: 'Of Adam' }] } } })
    expect([made.status, made.body.urls.todoist]).toEqual([201, made.body.url])
    const { url } = made.body
    const given = (await ask(`${url}/_dev/accounts`, 'POST', { system: 'todoist', account: 'mia' })).body
    const read = (path: string) => ask(`${url}/api.todoist.com/api/v1${path}`, 'GET', undefined, bearer(given.access_token))
    expect((await read('/tasks/filter?query=all')).body.results.map((task: any) => task.id)).toEqual(['t-1'])
    await ask(`${url}/_dev/faults`, 'POST', { system: 'todoist', fault: 'error_500', times: 1, method: 'GET', pattern: '/api.todoist.com/api/v1/tasks/{task}' })
    // "filter" is no task
    expect([(await read('/user')).status, (await read('/tasks/filter?query=all')).status, (await read('/tasks/t-1')).status, (await read('/tasks/t-1')).status]).toEqual([200, 200, 500, 200])
    expect((await ask(`${url}/_dev/state`)).body.todoist.tasks).toHaveLength(2)
    // not in the first one
    expect(tasksOf().map((task: any) => task.id)).not.toContain('t-1')
  })

  it.each([[{ start: { slack: {} } }, 'slack begins with { "did"'], [{ start: { slack: { did: [{ text: 'x' }] } } }, 'slack begins with { "did"'], [{ start: { slack: { did: [{ command: 'fly' }] } } }, 'no command'], [{ start: { todoist: { tasks: [{ title: 1 }] } } }, 'title is a text'], [{ start: { todoist: { tasks: [{ title: 'x', due: 'some day' }] } } }, 'is not understood'], [{ start: { todoist: { task: [] } } }, 'begins with'], [{ begin: {} }, 'the body is']])('refuses a start that it cannot hold: %j', async (body, says) => {
    const { status, body: answer } = await ask(`${apps.url}/_dev/worlds`, 'POST', body)
    expect([status, answer.error]).toEqual([400, expect.stringContaining(says)])
  })
})
