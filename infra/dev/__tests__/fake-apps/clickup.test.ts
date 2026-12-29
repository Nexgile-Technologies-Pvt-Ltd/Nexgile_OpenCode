/** The made-up ClickUp (CNX-7, #2015). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, test } from 'bun:test'
import { CLICKUP_OTHER_WORKSPACE, CLICKUP_WORKSPACE, clickupSignature, clickupToken, DEV_CLICKUP, type FakeApps, startFakeApps } from '../../fake-apps.ts'
import { ask, bearer, form, notRefused, sentTo, startApp, type TestApp, until } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
const MINUTE = 60_000
let apps: FakeApps
let hook: TestApp
let time = START
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => time })
  hook = startApp()
})
afterAll(() => {
  hook.stop()
  return apps.stop()
})
beforeEach(() => {
  time = START
  apps.reset()
  hook.seen.length = 0
})

const S = 'clickup' as const
const [MENU, SUBTASK, JANUARY] = ['The menu is broken on phones', 'Ask the makers of Phone B', 'Salaries of January']
const API = () => `${apps.at('api.clickup.com')}/api`
const call = (method: string, path: string, data?: unknown, person = 'eddie') => ask(`${API()}${path}`, method, data, { authorization: clickupToken(person) })
const get = (path: string, person?: string) => call('GET', path, undefined, person)
const there = (name: string) => apps.state(S).tasks.find((one: { name: string }) => one.name === name)
const listOf = (name: string, space = 'Product'): string => apps.state(S).lists.find((one: { name: string; space: string }) => one.name === name && one.space === space).id
const names = (got: { body: any }): string[] => got.body.tasks.map((one: { name: string }) => one.name)
const fieldsOf = async (list = listOf('Shop')) => new Map((await get(`/v2/list/${list}/field`)).body.fields.map((one: any) => [one.name as string, one])) as Map<string, any>
const task = async (name = MENU) => (await get(`/v2/task/${there(name).id}?include_markdown_description=true`)).body
const TEAM = `/v2/team/${CLICKUP_WORKSPACE}`

describe('signing in', () => {
  const BACK = 'http://127.0.0.1:4170/back'
  const page = (more: Record<string, string> = {}) => ask(`${apps.at('app.clickup.com')}/api?${new URLSearchParams({ client_id: DEV_CLICKUP.clientId, redirect_uri: BACK, state: 's-1', as: 'mia', ...more })}`)
  const trade = (fields: Record<string, string>) => ask(`${API()}/v2/oauth/token`, 'POST', form({ client_id: DEV_CLICKUP.clientId, client_secret: DEV_CLICKUP.clientSecret, ...fields }))
  it('gives a token without an end, and asks for no rights', async () => {
    const back = sentTo(await page())
    expect(back.get('state')).toBe('s-1')
    const { body } = await trade({ code: back.get('code')! })
    expect(Object.keys(body).toSorted()).toEqual(['access_token', 'token_type'])
    later(400 * 86_400_000)
    expect((await ask(`${API()}/v2/user`, 'GET', undefined, bearer(body.access_token))).body.user).toMatchObject({ username: 'Mia Member', email: 'member@acme.test' })
    apps.do(S, 'revoke', { person: 'mia' })
    expect(await notRefused([['access that was taken away', () => ask(`${API()}/v2/user`, 'GET', undefined, bearer(body.access_token)), 401, 'OAUTH_025']])).toEqual([])
  })
  test('without the right one there is no answer', async () => {
    const code = sentTo(await page()).get('code')!
    await trade({ code })
    expect(await notRefused([
      ['nothing', () => ask(`${API()}/v2/user`), 400, 'OAUTH_017'],
      ['a wrong token', () => ask(`${API()}/v2/user`, 'GET', undefined, { authorization: 'pk_wrong' }), 401, 'Token invalid'],
      ['a personal token as a bearer', () => ask(`${API()}/v2/user`, 'GET', undefined, bearer(clickupToken('eddie'))), 401, 'OAUTH_025'],
      ['a code that was used', () => trade({ code }), 400, 'Code invalid'],
      ['a wrong secret', () => trade({ code, client_secret: 'wrong' }), 401, 'OAUTH_010'],
      ['an unknown program', () => page({ client_id: 'another' }), 400, 'Unknown app'],
      ['another address', () => page({ redirect_uri: 'https://elsewhere.example.com/back' }), 400, 'Unknown address'],
    ])).toEqual([])
    expect(sentTo(await page({ as: '' })).get('error')).toBe('access_denied')
  })
})

describe('what it refuses', () => {
  test('is told with a code and words, and changes nothing', async () => {
    const [menu, subtask, january] = [there(MENU).id, there(SUBTASK).id, there(JANUARY).id]
    const [shop, ideas, office] = [listOf('Shop'), listOf('Ideas'), listOf('Tasks', 'Office')]
    const fields = await fieldsOf()
    const make = (data: object, list = shop, person?: string) => () => call('POST', `/v2/list/${list}/task`, data, person)
    const change = (data: object, person?: string) => () => call('PUT', `/v2/task/${menu}`, data, person)
    const set = (name: string, value: unknown) => () => call('POST', `/v2/task/${menu}/field/${fields.get(name).id}`, { value })
    const say = (data: object) => () => call('POST', `/v2/task/${menu}/comment`, { notify_all: false, ...data })
    const move = (id: string, list: string, data: object = {}) => () => call('PUT', `/v3/workspaces/${CLICKUP_WORKSPACE}/tasks/${id}/home_list/${list}`, data)
    const comment = there(MENU).comments.find((one: { by: string }) => one.by === 'mia').id
    const before = JSON.stringify(apps.state(S))
    expect(await notRefused([
      ['another workspace', () => get('/v2/team/9010000009/task'), 401, 'OAUTH_027'],
      ['a list of a private space', () => get(`/v2/list/${listOf('January', 'Salaries')}`), 401, 'Team not authorized'],
      ['a task of a private space', () => get(`/v2/task/${january}`), 401, 'Team not authorized'],
      ['a task that is not there', () => get('/v2/task/86nothing'), 401, 'OAUTH_027'],
      ['a list that is none', () => get('/v2/list/shop'), 400, 'List ID invalid'],
      ['a change by somebody who only looks', change({ name: 'x' }, 'victor'), 401, 'ACCESS_083'],
      ['the comment of somebody else', () => call('DELETE', `/v2/comment/${comment}`), 401, 'ACCESS_083'],
      ['no name', make({ name: ' ' }), 400, 'Task name invalid'],
      ['an unknown state', make({ name: 'x', status: 'done' }), 400, 'Status not found'],
      ['a priority of 5', change({ priority: 5 }), 400, 'Priority invalid'],
      ['somebody unknown', make({ name: 'x', assignees: [1] }), 400, 'Assignee invalid'],
      ['a list that is put away', make({ name: 'x' }, listOf('Old')), 400, 'List is archived'],
      ['a subtask in another list', make({ name: 'x', parent: menu }, ideas), 400, 'Parent not child of list'],
      ['a subtask that becomes a task', () => call('PUT', `/v2/task/${subtask}`, { parent: null }), 400, 'Parent invalid'],
      ['a form', () => ask(`${API()}/v2/task/${menu}`, 'PUT', form({ name: 'x' }), { authorization: clickupToken('eddie') }), 400, 'application/json'],
      ['a field that is not known', change({ title: 'x' }), 400, 'knows no "title"'],
      ['a filter that is not known', () => get(`/v2/list/${shop}/task?state=open`), 400, 'knows no "state"'],
      ['words for a number', set('Effort', '1.5'), 400, 'Value is not a valid number'],
      ['a choice by its name', set('Area', 'Shop'), 400, 'option index or uuid'],
      ['six of five stars', set('Stars', 6), 400, 'not a valid rating'],
      ['a phone number without its country', () => call('POST', `/v2/task/${menu}/field/${fields.get('Page').id}`, { value: 'acme.test' }), 400, 'not a valid URL'],
      ['a field by its name', () => call('POST', `/v2/task/${menu}/field/Effort`, { value: 1 }), 400, 'valid UUID'],
      ['a field that the list does not have', () => call('POST', `/v2/task/${there('Order boxes').id}/field/${fields.get('Effort').id}`, { value: 1 }), 400, 'not enabled'],
      ['a subtask that moves', move(subtask, ideas), 400, 'Subtasks cannot be moved'],
      ['a state that the new list does not have', move(menu, office), 400, 'is not available in the new List'],
      ['a look that comments do not have', say({ comment: [{ text: 'x', attributes: { header: 1 } }] }), 400, 'knows no look "header"'],
      ['a list in the middle of a line', say({ comment: [{ text: 'x', attributes: { list: { list: 'bullet' } } }] }), 400, 'at the end of the line'],
      ['nobody behind a tag', say({ comment: [{ type: 'tag', user: { id: 1 } }] }), 400, 'User invalid'],
      ['two kinds of text', say({ comment_text: 'x', comment_markdown: 'x' }), 400, 'Comment text required'],
      ['half of a place in the comments', () => get(`/v2/task/${menu}/comment?start=1`), 400, 'go together'],
      ['a file as JSON', () => call('POST', `/v2/task/${menu}/attachment`, { name: 'x' }), 400, 'multipart/form-data'],
      ['a tag that is not on it', () => call('DELETE', `/v2/task/${menu}/tag/internal`), 404, 'Tag not found'],
      ['an unknown address', () => get('/v2/tasks'), 404, 'Route not found'],
    ])).toEqual([])
    apps.do(S, 'times', { on: false })
    expect(await notRefused([['how long it has its state, when that is switched off', () => get(`/v2/task/bulk_time_in_status/task_ids?task_ids=${menu}`), 400, 'not enabled']])).toEqual([])
    expect(JSON.stringify(apps.state(S))).toBe(before)
  })
  test('more than 100 calls in a minute, and says when it goes on', async () => {
    for (let at = 0; at < 100; at++) await get('/v2/user')
    const got = await get('/v2/user')
    expect(got).toMatchObject({ status: 429, body: { ECODE: 'APP_002' } })
    const until_ = Number(got.headers.get('x-ratelimit-reset'))
    expect(until_ * 1_000).toBeGreaterThan(time.getTime())
    expect((await get('/v2/user', 'mia')).status).toBe(200)
    later(MINUTE)
    expect((await get('/v2/user')).status).toBe(200)
  })
})

describe('tasks', () => {
  it('has a text, a state, people, tags, own fields and files, and says when somebody has touched it', async () => {
    const found = await task()
    expect(found).toMatchObject({ custom_id: 'ACME-1', status: { status: 'in progress', type: 'custom' }, priority: { id: '2', priority: 'high' }, list: { name: 'Shop' }, folder: { name: 'Website', hidden: false }, due_date: String(Date.parse('2027-04-14T15:00:00Z')), parent: null })
    expect([found.assignees[0].email, found.tags[0].name, found.attachments[0].title, found.markdown_description.includes('- Phone A')]).toEqual(['editor@acme.test', 'urgent', 'menu.png', true])
    // a choice is told by its place, labels by their numbers
    expect(found.custom_fields.find((one: any) => one.name === 'Area').value).toBe(2)
    expect(found.custom_fields.find((one: any) => one.name === 'Cost')).not.toHaveProperty('value')
    expect((await get(`/v2/task/ACME-1?custom_task_ids=true&team_id=${CLICKUP_WORKSPACE}`)).body.id).toBe(found.id)
    later(1_000)
    await call('PUT', `/v2/task/${found.id}`, { priority: 1, assignees: { add: [found.creator.id], rem: [found.assignees[0].id] } })
    expect(await task()).toMatchObject({ date_updated: String(time.getTime()), priority: { priority: 'urgent' }, assignees: [{ username: 'Mia Member' }] })
  })
  it('gives a list without subtasks and closed ones, until somebody asks for them', async () => {
    const path = `/v2/list/${listOf('Shop')}/task`
    expect(names(await get(path))).toEqual(['Write the page about prices', MENU])
    expect(names(await get(`${path}?include_closed=true&subtasks=true&reverse=true`))).toEqual(['Choose a colour', MENU, SUBTASK, 'Write the page about prices'])
    expect(names(await get(`${path}?tags[]=urgent`))).toEqual([MENU])
    expect(names(await get(`${path}?date_created_gt=${time.getTime() - 6 * 86_400_000}`))).toEqual(['Write the page about prices'])
    expect(names(await get(`${TEAM}/task?statuses[]=before`))).toEqual(['Order boxes'])
    expect(names(await get(`${TEAM}/task`, 'adam'))).toContain(JANUARY)
    expect(names(await get(`${TEAM}/task`))).not.toContain(JANUARY)
    apps.fault({ fault: 'small_pages', service: S, size: 1 })
    const page = await get(`${path}?page=0`)
    expect([names(page).length, page.body.last_page]).toEqual([1, false])
  })
  it('makes one with everything, and empties a day with nothing', async () => {
    const fields = await fieldsOf()
    const made = (await call('POST', `/v2/list/${listOf('Shop')}/task`, { name: 'New', markdown_content: '* one\n* two', tags: ['New tag'], status: 'to do', due_date: START.getTime(), custom_fields: [{ id: fields.get('Checked by legal').id, value: true }] })).body
    expect(await task('New')).toMatchObject({ markdown_description: '- one\n- two', tags: [{ name: 'new tag' }] })
    expect(there('New')).toMatchObject({ by: 'eddie', values: { 'Checked by legal': 'true' } })
    await call('PUT', `/v2/task/${made.id}`, { due_date: null, description: ' ' })
    expect(there('New')).toMatchObject({ due: null, text: '' })
    expect((await call('DELETE', `/v2/task/${made.id}`)).status).toBe(204)
    expect(await notRefused([['a deleted task', () => get(`/v2/task/${made.id}`), 404, 'ITEM_013']])).toEqual([])
  })
  it('moves to another list, where fields that are not there stay behind', async () => {
    const { id } = there(MENU)
    const moved = await call('PUT', `/v3/workspaces/${CLICKUP_WORKSPACE}/tasks/${id}/home_list/${listOf('Tasks', 'Office')}`, { status_mappings: [{ source_status: 'in progress', destination_status: 'before' }] })
    expect(moved.body).toEqual({ data: { task_id: id, new_list_id: listOf('Tasks', 'Office') } })
    expect(there(MENU)).toMatchObject({ list: 'Tasks', space: 'Office', status: 'before', values: {} })
  })
  it('has a second workspace, which one token reaches too, and where not everybody is', async () => {
    const OTHER = `/v2/team/${CLICKUP_OTHER_WORKSPACE}`
    const [theirs, ours, outside] = [there('A task of the partners'), there(MENU), listOf('Outside', 'Partners')]
    expect((await get('/v2/team')).body.teams.map((one: { name: string }) => one.name)).toEqual(['Acme', 'Partners'])
    expect((await get('/v2/team', 'mia')).body.teams.map((one: { name: string }) => one.name)).toEqual(['Acme'])
    expect((await get(`${OTHER}/space`)).body.spaces.map((one: { name: string }) => one.name)).toEqual(['Partners'])
    expect([names(await get(`${OTHER}/task`)), names(await get(`${TEAM}/task`)).includes('A task of the partners')]).toEqual([['A task of the partners'], false])
    expect((await get(`/v2/task/${theirs.id}`)).body).toMatchObject({ team_id: CLICKUP_OTHER_WORKSPACE, custom_id: theirs.number })
    const move = (team: string, id: string, list: string) => () => call('PUT', `/v3/workspaces/${team}/tasks/${id}/home_list/${list}`, {})
    expect(await notRefused([
      ['somebody who is not there', () => get(`${OTHER}/task`, 'mia'), 401, 'OAUTH_027'],
      ['their task', () => get(`/v2/task/${theirs.id}`, 'mia'), 401, 'OAUTH_027'],
      ['their number in our workspace', () => get(`/v2/task/${theirs.number}?custom_task_ids=true&team_id=${CLICKUP_WORKSPACE}`), 401, 'OAUTH_027'],
      ['our task into their list', move(CLICKUP_WORKSPACE, ours.id, outside), 404, 'Not found in this workspace'],
      ['their task from our workspace', move(CLICKUP_WORKSPACE, theirs.id, listOf('Shop')), 404, 'Not found in this workspace'],
    ])).toEqual([])
  })
  it('says since when a task has its state', async () => {
    const { id } = there(MENU)
    later(MINUTE)
    await call('PUT', `/v2/task/${id}`, { status: 'In Review' })
    const { body } = await get(`/v2/task/bulk_time_in_status/task_ids?task_ids=${id}&task_ids=${there(SUBTASK).id}`)
    expect(body[id].current_status).toMatchObject({ status: 'in review', total_time: { since: String(time.getTime()) } })
    expect(Object.keys(body).length).toBe(2)
  })
  it('keeps files, and opens one with its link alone', async () => {
    const { id } = there(MENU)
    const sent = new FormData()
    sent.append('attachment', new File(['What we saw'], 'Notes of today.txt', { type: 'text/plain' }))
    const made = await ask(`${API()}/v2/task/${id}/attachment`, 'POST', sent, { authorization: clickupToken('eddie') })
    expect(made.body).toMatchObject({ title: 'Notes of today.txt', extension: 'txt' })
    const link = new URL(made.body.url)
    const at = (headers = {}) => ask(`${apps.at(link.host)}${link.pathname}`, 'GET', undefined, headers)
    expect((await at()).text).toBe('What we saw')
    expect(await notRefused([['a sign-in beside the link', () => at({ authorization: clickupToken('eddie') }), 400, 'no sign-in']])).toEqual([])
    expect((await call('DELETE', `/v3/workspaces/${CLICKUP_WORKSPACE}/attachments/${made.body.id}`)).status).toBe(204)
    expect(await notRefused([['a deleted file', () => at(), 404, 'Not Found'], ['a second time', () => call('DELETE', `/v3/workspaces/${CLICKUP_WORKSPACE}/attachments/${made.body.id}`), 404, 'Attachment not found']])).toEqual([])
  })
})

describe('comments', () => {
  it('come newest first in pages, with their answers apart', async () => {
    const { id } = there(MENU)
    for (let at = 0; at < 30; at++) apps.do(S, 'comment', { task: MENU, text: `Number ${at}` })
    const first = (await get(`/v2/task/${id}/comment`)).body.comments
    const last = first.at(-1)
    const second = (await get(`/v2/task/${id}/comment?start=${last.date}&start_id=${last.id}`)).body.comments
    expect([first.length, second.length, first[0].comment_text, second.at(-1).reply_count, second.at(-2).reply_count]).toEqual([25, 7, 'Number 29', '0', '1'])
    expect((await get(`/v2/comment/${second.at(-2).id}/reply`)).body.comments[0].comment_text).toBe('Thank you.')
  })
  it('tells whoever is named', async () => {
    const mia = (await task()).creator.id
    const made = await call('POST', `/v2/task/${there(MENU).id}/comment`, { notify_all: false, comment: [{ text: 'Ask ' }, { type: 'tag', user: { id: mia } }, { text: ' in ' }, { text: 'code', attributes: { code: true } }, { text: '\n', attributes: { list: { list: 'bullet' } } }] })
    expect(there(MENU).comments.at(-1)).toMatchObject({ id: String(made.body.id), by: 'eddie', notifies: ['mia'], text: 'Ask @Mia Member in code\n' })
    expect((await call('DELETE', `/v2/comment/${made.body.id}`)).status).toBe(200)
    expect(there(MENU).comments.length).toBe(3)
  })
})

describe('webhooks', () => {
  const events = () => hook.seen.map(({ body }) => body.event as string)
  it('are made with a request, and each message is signed with the secret of its own', async () => {
    const { body } = await call('POST', `${TEAM}/webhook`, { endpoint: `${hook.url}/events`, events: ['taskCreated', 'taskCommentPosted'], list_id: Number(listOf('Shop')) })
    expect(body.webhook).toMatchObject({ id: body.id, events: ['taskCreated', 'taskCommentPosted'], health: { status: 'active' } })
    expect(await notRefused([['a second one with the same address', () => call('POST', `${TEAM}/webhook`, { endpoint: `${hook.url}/events`, events: '*' }), 400, 'OAUTH_171']])).toEqual([])
    apps.do(S, 'task', { name: 'New' })
    apps.do(S, 'task', { name: 'Elsewhere', list: 'Ideas' })
    apps.do(S, 'comment', { task: 'New', text: 'Hello' })
    await until(() => hook.seen.length === 2, 'two events')
    for (const { text, headers, body: event } of hook.seen) expect([headers.get('x-signature'), event.task_id, event.webhook_id]).toEqual([clickupSignature(body.webhook.secret, text), there('New').id, body.id])
    expect(hook.seen.find((one) => one.body.event === 'taskCommentPosted')!.body.history_items[0].comment).toMatchObject({ text_content: 'Hello\n', user: { username: 'Mia Member' } })
    expect((await get(`${TEAM}/webhook`)).body.webhooks.length).toBe(1)
    await call('DELETE', `/v2/webhook/${body.id}`)
    apps.do(S, 'task', { name: 'Not told' })
    expect((await get(`${TEAM}/webhook`)).body.webhooks).toEqual([])
    expect(hook.seen.length).toBe(2)
  })
  it('tell a change with its own event and with one for any change', async () => {
    apps.do(S, 'webhook', { request_url: `${hook.url}/events`, secret: 'a secret of ours for ClickUp' })
    apps.do(S, 'change', { task: MENU, status: 'in review' })
    apps.do(S, 'move', { task: MENU, list: 'Ideas' })
    await until(() => hook.seen.length === 6, 'six events')
    expect(events().toSorted()).toEqual(['taskMoved', 'taskStatusUpdated', 'taskStatusUpdated', 'taskUpdated', 'taskUpdated', 'taskUpdated'])
    apps.do(S, 'webhook', { request_url: '' })
    apps.do(S, 'delete', { task: MENU })
    expect(hook.seen.length).toBe(6)
  })
})
