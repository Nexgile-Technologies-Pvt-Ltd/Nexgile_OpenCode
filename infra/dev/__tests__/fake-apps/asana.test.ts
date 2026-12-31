/** The made-up Asana (CNX-7, #2015). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, test } from 'bun:test'
import { asanaToken, DEV_ASANA, type FakeApps, startFakeApps } from '../../fake-apps.ts'
import { ask, bearer, form, notRefused, sentTo } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
const MINUTE = 60_000
let apps: FakeApps
let time = START
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => void (apps = await startFakeApps({ port: 0, now: () => time })))
afterAll(() => apps.stop())
beforeEach(() => {
  time = START
  apps.reset()
})

const S = 'asana' as const
const W = DEV_ASANA.workspace
const call = (method: string, path: string, data?: object, person = 'eddie') => ask(`${apps.at('app.asana.com')}/api/1.0${path}`, method, data && { data }, bearer(asanaToken(person)))
const get = (path: string, person?: string) => call('GET', path, undefined, person)
const list = async (path: string, person?: string) => (await get(path, person)).body.data as any[]
const names = async (path: string, person?: string) => (await list(path, person)).map((one) => one.name)
const there = (name: string) => apps.state(S).tasks.find((one: { name: string }) => one.name === name)
const projectOf = (name: string): string => apps.state(S).projects.find((one: { name: string; archived: boolean }) => one.name === name && !one.archived).gid
const sectionOf = (name: string): string => apps.state(S).sections.find((one: { name: string }) => one.name === name).gid
const MENU = 'The menu is broken on phones'
const menu = () => there(MENU)
const fieldsOf = async () => new Map((await list(`/projects/${projectOf('Website')}/custom_field_settings?limit=100`)).map(({ custom_field: field }) => [field.name as string, field]))

describe('signing in', () => {
  const BACK = 'http://127.0.0.1:4170/back'
  const trade = (fields: Record<string, string>) => ask(`${apps.at('app.asana.com')}/-/oauth_token`, 'POST', form({ client_id: DEV_ASANA.clientId, client_secret: DEV_ASANA.clientSecret, ...fields }))
  const agreed = async (scope: string) => sentTo(await ask(`${apps.at('app.asana.com')}/-/oauth_authorize?${new URLSearchParams({ response_type: 'code', client_id: DEV_ASANA.clientId, redirect_uri: BACK, state: 's-1', scope, as: 'mia' })}`)).get('code')!
  const who = (token: string, path = '/users/me') => ask(`${apps.at('app.asana.com')}/api/1.0${path}`, 'GET', undefined, bearer(token))
  it('gives a token of an hour, and the refresh token stays the same', async () => {
    const { body } = await trade({ grant_type: 'authorization_code', code: await agreed('users:read tasks:read'), redirect_uri: BACK })
    expect(body).toMatchObject({ token_type: 'bearer', expires_in: 3_600 })
    expect((await who(body.access_token)).body.data).toMatchObject({ name: 'Mia Member', email: 'member@acme.test' })
    later(61 * MINUTE)
    expect((await who(body.access_token)).status).toBe(401)
    for (let again = 0; again < 2; again++) {
      const next = (await trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).body
      expect((await who(next.access_token)).status).toBe(200)
    }
  })
  test('without the right token, or outside of what it may, there is no answer', async () => {
    const { body } = await trade({ grant_type: 'authorization_code', code: await agreed('users:read'), redirect_uri: BACK })
    expect(await notRefused([
      ['no token', () => ask(`${apps.at('app.asana.com')}/api/1.0/users/me`), 401, 'Not Authorized'],
      ['a wrong token', () => who('wrong'), 401, 'Not Authorized'],
      ['a scope that was not given', () => who(body.access_token, `/tasks/${menu().gid}`), 403, 'tasks:read'],
      ['a wrong secret', () => trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token, client_secret: 'wrong' }), 401, 'invalid_client'],
    ])).toEqual([])
  })
})

describe('what it refuses', () => {
  test('is told with the status and the field, and changes nothing', async () => {
    const [task, website, move] = [menu().gid, projectOf('Website'), projectOf('Office move')]
    const own = await fieldsOf()
    const id = (name: string): string => own.get(name)!.gid
    const old = own.get('Contract level')!.enum_options.find((one: { name: string }) => one.name === 'Old').gid
    const [first, second] = menu().comments
    const change = (data: object) => () => call('PUT', `/tasks/${task}`, data)
    const text = (html: string) => change({ html_notes: html })
    const field = (name: string, value: unknown) => change({ custom_fields: { [id(name)]: value } })
    const say = (data: object) => () => call('POST', `/tasks/${task}/stories`, data)
    const make = (data: object) => () => call('POST', '/tasks', data)
    const before = JSON.stringify(apps.state(S).tasks)
    expect(await notRefused([
      ['a path that is not there', () => get('/rules'), 404, 'No matching route'],
      ['a task that is not there', () => get('/tasks/12'), 404, 'Unknown object: 12'],
      ['a task that is no number', () => get('/tasks/abc'), 400, 'Not a recognized ID'],
      ['a private project', () => get(`/projects/${projectOf('Salaries')}`), 403, 'You do not have access'],
      ['a task in it', () => get(`/tasks/${there('Salaries of January').gid}`), 403, 'You do not have access'],
      ['a task into it', () => call('POST', `/tasks/${task}/addProject`, { project: projectOf('Salaries') }), 403, 'You do not have access'],
      ['another workspace', () => get('/tasks?assignee=me&workspace=12'), 404, 'workspace: Unknown object'],
      ['a list of nothing', () => get('/tasks'), 400, 'exactly one of project, section, or a'],
      ['a list of two things', () => get(`/tasks?project=${website}&assignee=me&workspace=${W}`), 400, 'exactly one of project, section, or a'],
      ['a list of a person without the workspace', () => get('/tasks?assignee=me'), 400, 'exactly one of project, section, or a'],
      ['101 on a page', () => get(`/tasks?project=${website}&limit=101`), 400, 'between 1 and 100'],
      ['an offset of no list', () => get(`/tasks?project=${website}&limit=5&offset=x`), 400, 'pagination token is invalid'],
      ['an offset without a limit', () => get(`/tasks?project=${website}&offset=x`), 400, 'offset with a limit'],
      ['a time that is none', () => get(`/tasks?project=${website}&modified_since=yesterday`), 400, 'Not a valid time'],
      ['a body without "data"', () => ask(`${apps.at('app.asana.com')}/api/1.0/tasks/${task}`, 'PUT', { name: 'x' }, bearer(asanaToken('eddie'))), 400, 'data: Missing input'],
      ['a form', () => ask(`${apps.at('app.asana.com')}/api/1.0/tasks/${task}`, 'PUT', form({ name: 'x' }), bearer(asanaToken('eddie'))), 400, 'Could not parse request data'],
      ['a task that stands nowhere', make({ name: 'x' }), 400, 'one of workspace, parent, projects'],
      ['a name of 1,025 characters', change({ name: 'x'.repeat(1_025) }), 400, 'at most 1024'],
      ['both texts', change({ notes: 'x', html_notes: '<body>x</body>' }), 400, 'cannot send both'],
      ['a text without a body', text('x'), 400, 'XML is invalid'],
      ['a tag that is not closed', text('<body><strong>x</body>'), 400, 'XML is invalid'],
      ['a tag that it does not know', text('<body><p>x</p></body>'), 400, '"p" is not supported'],
      ['a sign that is not escaped', text('<body>a & b</body>'), 400, 'XML is invalid'],
      ['a heading in a list', text('<body><ul><li><h1>x</h1></li></ul></body>'), 400, 'cannot stand in a list'],
      ['a quotation in a list', text('<body><ul><li><blockquote>x</blockquote></li></ul></body>'), 400, 'cannot stand in a list'],
      ['a list in a quotation', text('<body><blockquote><ul><li>x</li></ul></blockquote></body>'), 400, 'cannot stand in "blockquote"'],
      ['words in a link to a person', text(`<body><a data-asana-gid="${website}">Mia</a></body>`), 400, 'has no words of its own'],
      ['a table in a comment', say({ html_text: '<body><table><tr><td>x</td></tr></table></body>' }), 400, '"table" is not supported'],
      ['an own field of another project', () => call('POST', '/tasks', { name: 'x', projects: [move], custom_fields: { [id('Effort')]: 1 } }), 400, 'is not on given object'],
      ['a choice that is switched off', field('Contract level', old), 400, 'Not a recognized ID'],
      ['a word for a choice', field('Priority', 'High'), 400, 'Not a recognized ID'],
      ['a word for a number', field('Effort', 'much'), 400, 'a value of the wrong kind'],
      ['a field that a formula fills', field('Score', 1), 400, 'cannot be changed'],
      ['a start alone', change({ start_on: '2027-04-01' }), 400, 'must be present'],
      ['a start after the end', change({ start_on: '2027-05-01', due_on: '2027-04-01' }), 400, 'before the due date'],
      ['both ends', change({ due_on: '2027-04-01', due_at: '2027-04-01T08:00:00Z' }), 400, 'cannot send both'],
      ['a section of another project', () => call('POST', `/tasks/${task}/addProject`, { project: website, section: sectionOf('After') }), 400, 'not in the project'],
      ['a tag that is not there', () => call('POST', `/tasks/${task}/addTag`, { tag: '12' }), 404, 'tag: Unknown object'],
      ['a task below itself', () => call('POST', `/tasks/${task}/setParent`, { parent: task }), 400, 'subtask of itself'],
      ['an answer to an answer', say({ text: 'x', parent_comment: second.comment }), 400, 'Not a top-level comment'],
      ['a comment without words', say({ html_text: '<body> </body>' }), 400, 'text: Missing input'],
      ['both words', say({ text: 'x', html_text: '<body>x</body>' }), 400, 'either "text" or "html_text"'],
      ['the comment of somebody else', () => call('DELETE', `/stories/${first.gid}`), 403, 'only delete stories that you have created'],
      ['a file without a form', () => call('POST', '/attachments', { parent: task }), 400, 'multipart/form-data'],
      ['a search that knows no such word', () => get(`/workspaces/${W}/tasks/search?txt=x`), 400, 'no such parameter'],
    ])).toEqual([])
    expect(JSON.stringify(apps.state(S).tasks)).toBe(before)
  })
  test('on a free plan is the search, and everything about own fields', async () => {
    await apps.do(S, 'plan', { plan: 'free' })
    expect(await notRefused([
      ['the search', () => get(`/workspaces/${W}/tasks/search?text=menu`), 402, 'Payment Required: Search'],
      ['the fields of all', () => get(`/workspaces/${W}/custom_fields?limit=100`), 402, 'Payment Required: Custom fields'],
      ['the fields of a project', () => get(`/projects/${projectOf('Website')}/custom_field_settings`), 402, 'Payment Required: Custom fields'],
    ])).toEqual([])
    expect((await get(`/tasks/${menu().gid}`)).status).toBe(200)
  })
  test('is told after 1,500 calls in a minute, 150 on a free plan, and 60 of the search', async () => {
    const asked = async (times: number, path: string, person: string) => (await Promise.all(Array.from({ length: times }, () => get(path, person)))).filter(({ status }) => status === 429)
    expect(await asked(1_500, '/users/me', 'mia')).toHaveLength(0)
    const [late] = await asked(1, '/users/me', 'mia')
    expect([Number(late!.headers.get('retry-after')) > 0, late!.body.errors[0].message]).toEqual([true, expect.stringContaining('too many requests')])
    expect(await asked(61, `/workspaces/${W}/tasks/search?text=menu`, 'eddie')).toHaveLength(1)
    later(2 * MINUTE)
    await apps.do(S, 'plan', { plan: 'free' })
    expect(await asked(151, '/users/me', 'mia')).toHaveLength(1)
  }, 30_000)
  test('is a link of a file with a sign-in beside it, with another end, or after two minutes', async () => {
    const [{ gid }] = menu().files
    const { download_url: given, size } = (await get(`/attachments/${gid}`)).body.data
    const link = given.replace('https://', `${apps.url}/`)
    const got = await ask(link)
    expect([got.status, got.bytes.length, got.headers.get('content-type')]).toEqual([200, size, 'image/png'])
    expect(await notRefused([
      ['with a sign-in', () => ask(link, 'GET', undefined, bearer(asanaToken('eddie'))), 400, 'InvalidArgument'],
      ['with another end', () => ask(link.replace(/until=\d+/, `until=${time.getTime() + 9 * MINUTE}`)), 403, 'AccessDenied'],
      ['of another file', () => ask(link.replace(gid, '12')), 403, 'AccessDenied'],
    ])).toEqual([])
    later(2 * MINUTE + 1)
    expect((await ask(link)).status).toBe(403)
  })
})

describe('what it does', () => {
  test('a text comes back as Asana writes it, with the name of who is meant', async () => {
    const mia = (await list(`/workspaces/${W}/typeahead?resource_type=user&query=mia&opt_fields=email`))[0].gid
    const { body } = await call('POST', `/tasks?opt_fields=html_notes,notes`, { name: 'x', projects: [projectOf('Website')], html_notes: `<body>Ask <a data-asana-gid="${mia}"/>, &lt;now&gt;.<hr/></body>` })
    expect(body.data.html_notes).toBe(`<body>Ask <a href="https://app.asana.com/0/${mia}/list" data-asana-accessible="true" data-asana-dynamic="true" data-asana-type="user" data-asana-gid="${mia}">@Mia Member</a>, &lt;now&gt;.<hr/></body>`)
    expect(body.data.notes).toBe('Ask @Mia Member, <now>.')
  })
  test('an answer has only the fields that were asked for, and a comment tells its thread only then', async () => {
    const { gid } = menu()
    expect((await get(`/tasks/${gid}?opt_fields=name,assignee.name`)).body.data).toEqual({ gid, resource_type: 'task', name: MENU, assignee: { gid: expect.any(String), resource_type: 'user', name: 'Eddie Editor' } })
    expect((await get(`/tasks/${gid}`)).body.data).not.toContainKeys(['html_notes', 'created_by'])
    const story = (await list(`/tasks/${gid}/stories`)).at(-1)
    expect(story).not.toContainKeys(['comment_gid', 'anchor_gid'])
    expect((await list(`/tasks/${gid}/stories?opt_fields=comment_gid,anchor_gid&resource_subtype=comment_added`))[1]).toMatchObject({ comment_gid: menu().comments[1].comment, anchor_gid: menu().comments[0].comment })
  })
  test('a list goes on where the page before ended, and stops at its end', async () => {
    for (let more = 0; more < 8; more++) await apps.do(S, 'task', { name: `N ${more}`, project: 'Office move' })
    const seen: string[] = []
    let path: string | null = `/tasks?project=${projectOf('Office move')}&limit=4`
    let pages = 0
    while (path !== null) {
      const { body } = await get(path)
      seen.push(...body.data.map((one: { name: string }) => one.name))
      path = body.next_page === null ? null : body.next_page.path
      pages++
    }
    expect([pages, new Set(seen).size]).toEqual([3, 9])
  })
  test('the search knows a new task after a minute, sorts by what it is told, and needs every word', async () => {
    await apps.do(S, 'task', { name: 'Zebra crossing', project: 'Website' })
    const found = (words: string) => names(`/workspaces/${W}/tasks/search?text=${words}&sort_by=created_at&sort_ascending=true`)
    expect(await found('zebra')).toEqual([])
    later(MINUTE + 1)
    expect([await found('zebra'), await found('zebra%20menu'), await found('phone')]).toEqual([['Zebra crossing'], [], [MENU, 'Try it on Phone B']])
  })
  test('each change stands in the story, with what was there before, but not who had the task', async () => {
    const { gid } = menu()
    await apps.do(S, 'change', { task: gid, person: 'mia', name: 'New', assignee: 'mia', due: '2027-04-20', priority: 'Low', section: 'Done', done: true })
    const story = (await list(`/tasks/${gid}/stories?opt_fields=resource_subtype,created_by.name,old_name,new_name,assignee.name,old_dates,new_dates,old_enum_value.name,new_enum_value.name,old_section.name,new_section.name`)).filter((one) => one.created_by?.name === 'Mia Member')
    const of = (subtype: string) => story.findLast((one) => one.resource_subtype === subtype)
    expect(of('name_changed')).toMatchObject({ old_name: MENU, new_name: 'New' })
    expect(of('assigned')).toMatchObject({ assignee: { name: 'Mia Member' } })
    expect(of('due_date_changed')).toMatchObject({ old_dates: { due_on: '2027-04-14' }, new_dates: { due_on: '2027-04-20' } })
    expect(of('enum_custom_field_changed')).toMatchObject({ old_enum_value: { name: 'High' }, new_enum_value: { name: 'Low' } })
    expect(of('section_changed')).toMatchObject({ old_section: { name: 'Doing' }, new_section: { name: 'Done' } })
    expect(of('marked_complete')).toBeDefined()
  })
  test('a new place does not change the time of the last change, and a list since then holds the task all the same', async () => {
    const { gid } = menu()
    const at = async () => (await get(`/tasks/${gid}?opt_fields=modified_at`)).body.data.modified_at
    const before = await at()
    later(MINUTE)
    const since = time.toISOString()
    await apps.do(S, 'change', { task: gid, person: 'mia', section: 'Done' })
    expect(await at()).toBe(before)
    expect(await names(`/tasks?project=${projectOf('Website')}&limit=100&modified_since=${since}`)).toEqual([MENU])
  })
  test('a private project is there for its members, and a deleted task takes what is below with it', async () => {
    expect(await names(`/projects?workspace=${W}&archived=false`)).toEqual(['Website', 'Office move'])
    await apps.do(S, 'member', { people: ['olivia', 'eddie'], project: 'Salaries' })
    expect(await names(`/projects?workspace=${W}&archived=false`)).toContain('Salaries')
    await apps.do(S, 'member', { people: ['olivia'], project: 'Salaries' })
    expect(await names(`/projects?workspace=${W}&archived=false`)).not.toContain('Salaries')
    await call('DELETE', `/tasks/${menu().gid}`)
    expect(there('Try it on Phone B')).toBeUndefined()
  })
  test('people, projects and tags are found by the first letters of a word, people also by their mail', async () => {
    const typed = (type: string, query: string) => names(`/workspaces/${W}/typeahead?resource_type=${type}&query=${encodeURIComponent(query)}&count=20`)
    expect(await typed('user', 'mem')).toEqual(['Mia Member'])
    expect(await typed('user', 'member@acme.test')).toEqual(['Mia Member'])
    expect(await typed('project', 'mov')).toEqual(['Office move'])
    expect(await typed('tag', 'kunde')).toEqual(['customer: Kunde GmbH'])
  })
  test('a file is taken with its bytes and its name', async () => {
    const data = new FormData()
    data.set('parent', menu().gid)
    data.set('file', new File([new Uint8Array([1, 2, 3])], 'größe.bin', { type: 'application/octet-stream' }))
    const { body } = await ask(`${apps.at('app.asana.com')}/api/1.0/attachments`, 'POST', data, bearer(asanaToken('eddie')))
    const { download_url: link, name } = (await get(`/attachments/${body.data.gid}`)).body.data
    expect([name, [...(await ask(link.replace('https://', `${apps.url}/`))).bytes]]).toEqual(['größe.bin', [1, 2, 3]])
  })
})
