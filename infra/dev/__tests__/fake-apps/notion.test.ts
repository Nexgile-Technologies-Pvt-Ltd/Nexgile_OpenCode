/** The made-up Notion (CNX-7, #2015, and ACT-11, #2145). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, test } from 'bun:test'
import { DEV_NOTION, type FakeApps, madeUpAddress, notionSignature, notionToken, startFakeApps } from '../../fake-apps.ts'
import { type Block, readMarkdown, writeMarkdown } from '../../fake-apps/notion-text.ts'
import { ask, basic, bearer, notRefused, sentTo, startApp, type TestApp, until } from './help.ts'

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

const S = 'notion' as const
const [MENU, MAKERS, PAY] = ['The menu is broken on phones', 'Ask the makers of Phone B', 'Pay of January']
const API = () => `${apps.at('api.notion.com')}/v1`
const HEADERS = { 'notion-version': '2026-12-01' }
const call = (method: string, path: string, data?: unknown, person = 'eddie') => ask(`${API()}${path}`, method, data, { ...HEADERS, ...bearer(notionToken(person)) })
const get = (path: string, person?: string) => call('GET', path, undefined, person)
const post = (path: string, data: unknown, person?: string) => call('POST', path, data, person)
const there = (title: string) => apps.state(S).pages.find((one: { title: string }) => one.title === title)
const source = (title = 'Tasks: Tasks'): string => apps.state(S).databases.find((one: { title: string }) => one.title === title).id
const file = (link: string) => madeUpAddress(apps.url, link)
const titled = (text: string) => ({ Name: { title: [{ text: { content: text } }] } })
const titles = (got: { body: any }): string[] => got.body.results.filter((one: any) => one.object === 'page').map((one: any) => (Object.values(one.properties) as any[]).find(({ type }) => type === 'title').title.map(({ plain_text: text }: any) => text).join(''))
const query = (filter?: unknown, more: object = {}) => post(`/data_sources/${source()}/query`, { ...(filter !== undefined && { filter }), ...more })
const markdown = async (id: string, person?: string): Promise<string> => (await get(`/pages/${id}/markdown`, person)).body.markdown
const replace = (id: string, text: string, more: object = {}, person?: string) => call('PATCH', `/pages/${id}/markdown`, { type: 'replace_content', replace_content: { new_str: text, ...more } }, person)
const append = (id: string, text: string) => call('PATCH', `/pages/${id}/markdown`, { type: 'insert_content', insert_content: { content: text } })

describe('signing in', () => {
  const BACK = 'http://127.0.0.1:4170/back'
  const page = (more: Record<string, string> = {}) => ask(`${API()}/oauth/authorize?${new URLSearchParams({ client_id: DEV_NOTION.clientId, redirect_uri: BACK, response_type: 'code', owner: 'user', state: 's-1', as: 'mia', ...more })}`)
  const trade = (fields: unknown, secret = DEV_NOTION.clientSecret as string) => ask(`${API()}/oauth/token`, 'POST', fields, basic(DEV_NOTION.clientId, secret))
  const byCode = (code: string) => trade({ grant_type: 'authorization_code', code, redirect_uri: BACK })
  it('gives a token, and a new one for each renewal', async () => {
    const back = sentTo(await page())
    expect(back.get('state')).toBe('s-1')
    const { body } = await byCode(back.get('code')!)
    expect(body).toMatchObject({ token_type: 'bearer', workspace_name: 'Acme', owner: { user: { person: { email: 'member@acme.test' } } } })
    expect(body).not.toHaveProperty('expires_in')
    const me = (token: string) => ask(`${API()}/users/me`, 'GET', undefined, { ...HEADERS, ...bearer(token) })
    expect((await me(body.access_token)).body).toMatchObject({ type: 'bot', bot: { owner: { type: 'user', user: { name: 'Mia Member' } } } })
    const next = (await trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token })).body
    expect((await me(next.access_token)).status).toBe(200)
    expect(await notRefused([
      ['the token before', () => me(body.access_token), 401, 'unauthorized'],
      ['the refresh token before', () => trade({ grant_type: 'refresh_token', refresh_token: body.refresh_token }), 400, 'invalid_grant'],
    ])).toEqual([])
    apps.do(S, 'revoke', { person: 'mia' })
    expect((await me(next.access_token)).status).toBe(401)
  })
  test('without the right one there is no answer', async () => {
    const code = sentTo(await page()).get('code')!
    await byCode(code)
    expect(await notRefused([
      ['nothing', () => ask(`${API()}/users/me`, 'GET', undefined, HEADERS), 401, 'API token is invalid'],
      ['a wrong token', () => ask(`${API()}/users/me`, 'GET', undefined, { ...HEADERS, ...bearer('ntn_wrong') }), 401, 'unauthorized'],
      ['no version', () => ask(`${API()}/users/me`, 'GET', undefined, bearer(notionToken('eddie'))), 400, 'missing_version'],
      ['another version', () => ask(`${API()}/users/me`, 'GET', undefined, { 'notion-version': '2022-06-28', ...bearer(notionToken('eddie')) }), 400, '2026-12-01'],
      ['a code that was used', () => byCode(code), 400, 'invalid_grant'],
      ['a form', () => trade(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: BACK })), 400, 'invalid_json'],
      ['a field that is not known', () => trade({ grant_type: 'authorization_code', code, redirect_uri: BACK, code_verifier: 'x' }), 400, 'code_verifier'],
      ['a wrong secret', () => trade({ grant_type: 'authorization_code', code, redirect_uri: BACK }, 'wrong'), 401, 'invalid_client'],
      ['an unknown program', () => page({ client_id: 'another' }), 400, 'Unknown connection'],
      ['another address', () => page({ redirect_uri: 'https://elsewhere.example.com/back' }), 400, 'Unknown address'],
    ])).toEqual([])
    expect(sentTo(await page({ as: '' })).get('error')).toBe('access_denied')
    expect(sentTo(await page({ owner: 'workspace' })).get('error')).toBe('invalid_request')
  })
})

describe('what it refuses', () => {
  test('is told with a code and words, and changes nothing', async () => {
    const [menu, pay, handbook, plan, rules] = [there(MENU).id, there(PAY).id, there('Handbook').id, there('Plan').id, there('Rules of the group').id]
    const tasks = source()
    const nobody = crypto.randomUUID()
    const change = (properties: unknown, person?: string) => () => call('PATCH', `/pages/${menu}`, { properties }, person)
    const make = (data: object, person?: string) => () => post('/pages', { parent: { data_source_id: tasks }, ...data }, person)
    const say = (data: object, person?: string) => () => post('/comments', data, person)
    const mias = there(MENU).comments[0].id
    const trashed = (await make({ properties: titled('Gone') })()).body.id
    await call('PATCH', `/pages/${trashed}`, { in_trash: true })
    const pending = (await post('/file_uploads', { filename: 'a.txt' })).body.id
    const attach = (id: string) => () => call('PATCH', `/blocks/${menu}/children`, { children: [{ type: 'file', file: { type: 'file_upload', file_upload: { id } } }] })
    const before = JSON.stringify(apps.state(S))
    expect(await notRefused([
      ['a page that is not there', () => get(`/pages/${nobody}`), 404, 'object_not_found'],
      ['a page that somebody may not see', () => get(`/pages/${pay}`), 404, 'object_not_found'],
      ['a page that nobody shared with the connection', () => get(`/pages/${pay}`, 'connection'), 404, 'shared with your connection'],
      ['a number that is none', () => get('/pages/12'), 400, 'valid uuid'],
      ['a database as a page', () => get(`/pages/${tasks}`), 400, 'is a database'],
      ['a database that is not there', () => get(`/databases/${nobody}`), 404, 'object_not_found'],
      ['a database that somebody may not see', () => get(`/data_sources/${source('Pay: Pay')}`), 404, 'data source'],
      ['a page that is not there, with a comment', say({ parent: { page_id: nobody }, markdown: 'Hi' }), 404, 'object_not_found'],
      ['a change by somebody who only reads', change(titled('Another'), 'victor'), 403, 'restricted_resource'],
      ['a new page by somebody who only reads', make({ properties: titled('Another') }, 'victor'), 403, 'restricted_resource'],
      ['a comment by somebody who only reads', say({ parent: { page_id: menu }, markdown: 'Hi' }, 'victor'), 403, 'restricted_resource'],
      ['the list of people with a personal token', () => get('/users'), 403, 'Personal access tokens'],
      ['a body that is no JSON', () => ask(`${API()}/pages`, 'POST', new URLSearchParams({ a: 'b' }), { ...HEADERS, ...bearer(notionToken('eddie')) }), 400, 'invalid_json'],
      ['a field of the body that is not known', make({ properties: titled('Another'), archived: true }), 400, 'should be not present'],
      ['a query that is not known', () => get(`/pages/${menu}/markdown?version=2`), 400, 'should be not present'],
      ['the old Markdown', () => get(`/pages/${menu}/markdown?markdown_version=v1`), 400, 'not supported'],
      ['an unknown path', () => get('/tasks'), 400, 'invalid_request_url'],
      ['a field that the database does not have', change({ Colour: { select: { name: 'red' } } }), 400, 'is not a property that exists'],
      ['a value of another kind', change({ Effort: { rich_text: [] } }), 400, 'not present'],
      ['a text where a number belongs', change({ Effort: { number: '3' } }), 400, 'should be a number'],
      ['a state that is not there', change({ Status: { status: { name: 'Waiting' } } }), 400, 'does not exist'],
      ['a choice with a comma', change({ Area: { select: { name: 'Shop, Blog' } } }), 400, 'commas not allowed'],
      ['a day that is none', change({ Due: { date: { start: 'soon' } } }), 400, 'ISO 8601'],
      ['an end before the start', change({ Due: { date: { start: '2027-04-02', end: '2027-04-01' } } }), 400, 'not before its start'],
      ['a field that Notion fills', change({ Number: { unique_id: { number: 9 } } }), 400, 'cannot be written'],
      ['somebody who is not there', change({ Responsible: { people: [{ id: nobody }] } }), 404, 'user'],
      ['a page of another database', change({ 'Blocked by': { relation: [{ id: handbook }] } }), 400, 'not in the related database'],
      ['an empty address', change({ Page: { url: '' } }), 400, 'or null'],
      ['a long piece of text', change({ 'Order number': { rich_text: [{ text: { content: 'a'.repeat(2_001) } }] } }), 400, '≤ `2000`'],
      ['many pieces of text', say({ parent: { page_id: menu }, rich_text: Array.from({ length: 101 }, () => ({ text: { content: 'a' } })) }), 400, '≤ `100`'],
      ['a filter with two conditions', () => query({ property: 'Effort', number: { greater_than: 1, less_than: 3 } }), 400, 'one condition'],
      ['a condition of another kind', () => query({ property: 'Status', status: { contains: 'Do' } }), 400, 'not a condition'],
      ['a filter by a field that is not there', () => query({ property: 'Colour', select: { equals: 'red' } }), 400, 'Could not find property'],
      ['a filter by a state that is not there', () => query({ property: 'Status', status: { equals: 'Waiting' } }), 400, 'not found'],
      ['a field that is not there, in a list', () => post(`/data_sources/${tasks}/query?filter_properties=Colour`, {}), 400, 'Could not find property'],
      ['a page of a list that is too large', () => query(undefined, { page_size: 101 }), 400, 'between 1 and 100'],
      ['an image inside a line of text', () => replace(menu, 'See ![this](https://a.test/x.png) here'), 400, 'Markdown errors blocked parsing'],
      ['a tag that is not closed', () => append(menu, '<callout>\nText'), 400, 'is not closed'],
      ['a text without the pages below', () => replace(handbook, 'New'), 400, 'allow_deleting_content'],
      ['a new text for a page that is kept in another place', () => append(rules, 'New'), 400, 'Synced pages'],
      ['a change of a page in the trash', () => call('PATCH', `/pages/${trashed}`, { properties: titled('Back') }), 400, 'archived'],
      ['a text for a page in the trash', () => append(trashed, 'New'), 400, 'archived'],
      ['a page below itself', () => post(`/pages/${handbook}/move`, { parent: { page_id: plan } }), 400, 'below itself'],
      ['a comment of somebody else', () => call('DELETE', `/comments/${mias}`), 404, 'object_not_found'],
      ['a comment with two texts', say({ parent: { page_id: menu }, markdown: 'Hi', rich_text: [{ text: { content: 'Hi' } }] }), 400, 'exactly one'],
      ['a comment for two places', say({ parent: { page_id: menu }, discussion_id: nobody, markdown: 'Hi' }), 400, 'exactly one'],
      ['a comment without a text', say({ parent: { page_id: menu }, markdown: ' ' }), 400, 'needs a text'],
      ['an answer to nothing', say({ discussion_id: nobody, markdown: 'Hi' }), 404, 'discussion'],
      ['a file that was not sent yet', attach(pending), 400, 'not "uploaded"'],
      ['a file that is not there', attach(nobody), 404, 'file upload'],
    ])).toEqual([])
    expect(JSON.stringify(apps.state(S))).toBe(before)
  })
  test('more than 180 calls in a minute, and more than a few questions to a database in a second', async () => {
    let got = await get('/users/me')
    for (let count = 0; got.status === 200 && count < 200; count++) got = await get('/users/me')
    expect(got.status).toBe(429)
    expect(got.body).toMatchObject({ code: 'rate_limited', additional_data: { rate_limit_reason: 'public_api_request_rate_limit' } })
    expect(Number(got.headers.get('retry-after'))).toBeGreaterThan(0)
    later(MINUTE)
    let asked = await query()
    for (let count = 0; asked.status === 200 && count < 20; count++) asked = await query()
    expect(asked.body.additional_data.rate_limit_reason).toBe('public_api_endpoint_rate_limit')
    // everything else goes on
    expect((await get('/users/me')).status).toBe(200)
  })
})

describe('pages and databases', () => {
  it('finds by the title, a while after a page was made', async () => {
    const find = (text: string, value = 'page', person?: string) => post('/search', { query: text, filter: { property: 'object', value } }, person)
    expect(titles(await find('MENU'))).toEqual([MENU])
    expect(titles(await find('Pay'))).toEqual([])
    expect(titles(await find('Pay', 'page', 'adam'))).toEqual([PAY])
    const [found] = (await find('task', 'data_source')).body.results
    expect(found).toMatchObject({ object: 'data_source', id: source(), title: [{ plain_text: 'Tasks' }], properties: { Status: { type: 'status', status: { options: [{ name: 'Not started' }, { name: 'In progress' }, { name: 'Done' }] } } } })
    apps.do(S, 'page', { title: 'A new one' })
    expect(titles(await find('new one'))).toEqual([])
    later(MINUTE)
    expect(titles(await find('new one'))).toEqual(['A new one'])
    apps.do(S, 'trash', { page: 'A new one' })
    expect(titles(await find('new one'))).toEqual([])
  })
  it('gives the times to the minute, and in a list the title alone', async () => {
    later(42_000)
    const { body } = await get(`/pages/${there(MENU).id.replaceAll('-', '')}`)
    expect(body.created_time).toMatch(/:\d\d:00\.000Z$/)
    expect(body.created_by).toEqual({ object: 'user', id: expect.any(String) })
    expect(body.properties).toMatchObject({ Status: { status: { name: 'In progress' } }, 'Double effort': { formula: { number: 3 } }, Responsible: { people: [{ object: 'user' }] }, 'Order number': { rich_text: [{ plain_text: 'A-100, ' }, { plain_text: 'urgent', annotations: { bold: true } }] }, 'Blocked by': { relation: [{ id: there(MAKERS).id }], has_more: false } })
    const [first] = (await query({ property: 'Name', title: { contains: 'menu' } })).body.results
    expect(Object.keys(first.properties)).toEqual(['Name'])
    const [more] = (await post(`/data_sources/${source()}/query?filter_properties=Name&filter_properties=Status`, { filter: { property: 'Name', title: { contains: 'menu' } } })).body.results
    expect(Object.keys(more.properties).toSorted()).toEqual(['Name', 'Status'])
  })
  it('compares each kind of field in its own way', async () => {
    const eddie = there(MENU).id && (await get('/users/me')).body.bot.owner.user.id
    const of = async (filter: unknown) => titles(await query(filter)).toSorted()
    expect(await of({ property: 'Status', status: { equals: 'In progress' } })).toEqual([MENU])
    expect(await of({ property: 'Area', select: { is_empty: true } })).toEqual([MAKERS, 'Choose a colour'].toSorted())
    expect(await of({ property: 'Channels', multi_select: { contains: 'Phone' } })).toEqual([MENU])
    expect(await of({ property: 'Effort', number: { greater_than: 1 } })).toEqual([MENU])
    later(5_000)
    expect(await of({ property: 'Checked by legal', checkbox: { equals: false } })).toHaveLength(3)
    expect(await of({ property: 'Responsible', people: { contains: eddie } })).toEqual([MENU])
    expect(await of({ property: 'Blocked by', relation: { contains: there(MAKERS).id } })).toEqual([MENU])
    expect(await of({ and: [{ property: 'Due', date: { on_or_after: '2027-04-14' } }, { property: 'Due', date: { before: '2027-04-20' } }] })).toEqual([MENU])
    later(5_000)
    expect(await of({ or: [{ property: 'Due', date: { equals: '2027-04-20' } }, { property: 'Order number', rich_text: { contains: 'a-1' } }] })).toHaveLength(2)
    expect(await of({ timestamp: 'created_time', created_time: { on_or_after: '2027-03-24T00:00:00Z' } })).toEqual(['Write the page about prices'])
    later(5_000)
    const { number } = (await get(`/pages/${there(MENU).id}`)).body.properties.Number.unique_id
    expect(await of({ property: 'Number', unique_id: { equals: number } })).toEqual([MENU])
    const byDue = await query(undefined, { sorts: [{ property: 'Due', direction: 'descending' }] })
    expect(titles(byDue).slice(0, 2)).toEqual(['Write the page about prices', MENU])
  })
  it('pages through a list', async () => {
    const first = await query(undefined, { page_size: 3 })
    expect(first.body).toMatchObject({ has_more: true, request_status: { type: 'complete' } })
    const rest = await query(undefined, { page_size: 3, start_cursor: first.body.next_cursor })
    expect([...titles(first), ...titles(rest)]).toHaveLength(4)
    expect(rest.body).toMatchObject({ has_more: false, next_cursor: null })
  })
  it('makes a row with its values and a text, changes, moves and trashes it', async () => {
    const got = await post('/pages', { parent: { data_source_id: source() }, properties: { ...titled('New'), Status: { status: { name: 'Done' } }, Area: { select: { name: 'Shop' } }, Channels: { multi_select: [{ name: 'Web' }] }, Due: { date: { start: '2027-05-01T10:00:00Z' } }, Contact: { email: 'kim@kunde.test' } }, markdown: '# One\n\nText' })
    expect(got.body).toMatchObject({ object: 'page', in_trash: false, parent: { type: 'data_source_id' }, properties: { Due: { date: { start: '2027-05-01T10:00:00.000+00:00', end: null } }, Number: { unique_id: { prefix: 'TASK', number: 5 } } } })
    const { id } = got.body
    expect(await markdown(id)).toBe('# One\n\nText')
    await call('PATCH', `/pages/${id}`, { properties: { Area: { select: null }, Channels: { multi_select: [] }, ...titled('Newer') } })
    expect(there('Newer').values).toMatchObject({ Status: 'Done', Contact: 'kim@kunde.test' })
    expect(there('Newer').values).not.toHaveProperty('Area')
    // a choice that nobody knew is one from now on
    await call('PATCH', `/pages/${id}`, { properties: { Area: { select: { name: 'Cellar' } } } })
    expect((await get(`/data_sources/${source()}`)).body.properties.Area.select.options.map(({ name }: { name: string }) => name)).toEqual(['Shop', 'Blog', 'Help', 'Cellar'])
    await post(`/pages/${id}/move`, { parent: { data_source_id: source('Office: Rooms') }, missing_properties: 'omit' })
    expect(there('Newer')).toMatchObject({ parent: 'Office: Rooms', values: { Area: 'Cellar' } })
    await post(`/pages/${id}/move`, { parent: { page_id: there('Handbook').id } })
    expect(await markdown(there('Handbook').id)).toContain('Newer\n</page>')
    await call('PATCH', `/pages/${id}`, { in_trash: true })
    expect((await get(`/pages/${id}`)).body.in_trash).toBe(true)
    expect(await markdown(there('Handbook').id)).not.toContain('Newer')
    await call('PATCH', `/pages/${id}`, { in_trash: false })
    expect((await get(`/blocks/${there('Handbook').id}/children`)).body.results.at(-1)).toMatchObject({ type: 'child_page', child_page: { title: 'Newer' } })
  })
  it('gives more than 25 pages of a field only one by one', async () => {
    const ids: string[] = []
    for (let count = 0; count < 30; count++) ids.push((await (async () => { later(1_000); return post('/pages', { parent: { data_source_id: source() }, properties: titled(`Row ${count}`) }) })()).body.id)
    const { body } = await call('PATCH', `/pages/${ids[0]}`, { properties: { 'Blocked by': { relation: ids.map((id) => ({ id })) } } })
    const { id, relation, has_more } = body.properties['Blocked by']
    expect([relation.length, has_more]).toEqual([25, true])
    const all = await get(`/pages/${ids[0]}/properties/${id}`)
    expect(all.body.results.map((one: any) => one.relation.id)).toEqual(ids)
  })
  it('says which databases have more than one source', async () => {
    const { database } = apps.state(S).databases.find((one: any) => one.title === 'Office: Keys')
    expect((await get(`/databases/${database}`)).body).toMatchObject({ title: [{ plain_text: 'Office' }], data_sources: [{ name: 'Rooms' }, { name: 'Keys' }] })
  })
})

describe('texts', () => {
  const again = (text: string) => writeMarkdown(readMarkdown(text).blocks, (one: Block) => one.data.source ?? one.data.url ?? '')
  it('writes its own Markdown, and reads the usual one', () => {
    expect(again('**bold** and *it*, ~~no~~ `a<b` <u>u</u>\nsame block\n\n\n* a\n* b\n    1) c\n\n> q')).toBe('<b>bold</b> and <i>it</i>, <s>no</s> <code>a<b</code> <u>u</u> same block\n\n- a\n- b\n  1. c\n\n> q')
    expect(again('a \\* b \\<c> 5$ snake_case_x')).toBe('a \\* b \\<c> 5\\$ snake_case_x')
    expect(again('a  \nb')).toBe('a b')
    expect(again('a\\\nb<br>c')).toBe('a<br />b<br />c')
    expect(again('###### Six')).toBe('#### Six')
  })
  it('comes back the same', () => {
    for (const text of [
      '- [x] done\n- [ ] open', '1. one\n2. two\n   - under', '```ts\nconst a = "<b>"\n```', '````txt\n```\n````', '$$\nx^2\n$$', '| A | B |\n| --- | --- |\n| 1 \\| 2 | <b>x</b> |', '<p />',
      '<table header-row="false">\n<tr>\n<td>\nx\n</td>\n<td>\n</td>\n</tr>\n</table>', '<callout icon="💡" color="yellow_bg">\nTitle\n\n- child\n</callout>', '<toggle heading="h2">\nTitle\n\nInside\n</toggle>', '<columns>\n<column ratio="50">\nleft\n</column>\n<column>\nright\n</column>\n</columns>',
      '<ul>\n<li color="blue">\nItem\n\nmore\n</li>\n</ul>', '<mention url="user://1" /> <date start="2027-01-01" /> $E=mc^2$ <span color="red" discussion-urls="discussion://1">red</span>', '![Menu](https://f.test/a.png)', '<file source="https://f.test/a.pdf">\nReport\n</file>', '\\# no heading', '1\\. no list',
    ]) expect(again(text)).toBe(text)
  })
  it('keeps files and names, and says what somebody may not see', async () => {
    const id = there(MENU).id
    const text = await markdown(id)
    const [link] = /https:[^)]+/.exec(text.slice(text.indexOf('![')))!
    expect((await ask(file(link))).bytes.byteLength).toBeGreaterThan(50)
    await replace(id, text.replace('Phone A', 'Phone C'))
    expect(there(MENU).text).toContain('- Phone C\n- Phone B')
    expect(there(MENU).text).toContain('![](file or page ')
    expect((await append(id, 'Hello <big>x</big>')).body.warnings).toEqual([{ code: 'unsupported_tag', message: expect.stringContaining('big') }, { code: 'unsupported_tag', message: expect.any(String) }].slice(0, 1))
    const product = await get(`/pages/${there('Handbook').id}/markdown`)
    expect(product.body).toMatchObject({ truncated: false, unknown_block_ids: [] })
    expect(product.body.markdown).toContain('<mention url="user://')
    expect(await notRefused([
      ['a sign-in beside a link', () => ask(file(link), 'GET', undefined, bearer(notionToken('eddie'))), 400, 'InvalidArgument'],
      ['a link after an hour', () => (later(61 * MINUTE), ask(file(link))), 403, 'AccessDenied'],
    ])).toEqual([])
  })
  it('deletes the pages below only when somebody says so', async () => {
    await replace(there('Handbook').id, 'New', { allow_deleting_content: true })
    expect([there('Plan').trashed, there('Handbook').text]).toEqual([true, 'New'])
  })
})

describe('comments and files', () => {
  it('gives the comments of a page, and those on its words only by their block', async () => {
    const { body } = await get(`/comments?block_id=${there(MENU).id}`)
    expect(body.results).toHaveLength(2)
    expect(body.results[0]).toMatchObject({ parent: { type: 'page_id' }, display_name: { resolved_name: 'Mia Member' }, rich_text: [{ plain_text: 'Since the last release, ' }, { type: 'mention', plain_text: '@Eddie Editor' }, { plain_text: '.' }] })
    expect(body.results[1].discussion_id).toBe(body.results[0].discussion_id)
    expect((await get(`/comments?block_id=${there('Handbook').id}`)).body.results).toEqual([])
    const made = await post('/comments', { discussion_id: body.results[0].discussion_id, markdown: 'It is **done**.' })
    expect(made.body.rich_text[1]).toMatchObject({ plain_text: 'done', annotations: { bold: true } })
    expect((await call('DELETE', `/comments/${made.body.id}`)).body.id).toBe(made.body.id)
    expect(there(MENU).comments).toHaveLength(2)
  })
  it('takes a file, which has to be used within an hour', async () => {
    const upload = async () => {
      const { id } = (await post('/file_uploads', { mode: 'single_part', filename: 'a.txt', content_type: 'text/plain' })).body
      const data = new FormData()
      data.set('file', new File(['Hello'], 'a.txt', { type: 'text/plain' }))
      expect((await ask(`${API()}/file_uploads/${id}/send`, 'POST', data, { ...HEADERS, ...bearer(notionToken('eddie')) })).body).toMatchObject({ status: 'uploaded', content_length: 5 })
      return id
    }
    const attach = async (id: string) => call('PATCH', `/blocks/${there(MENU).id}/children`, { children: [{ type: 'file', file: { type: 'file_upload', file_upload: { id }, caption: [{ text: { content: 'Look' } }] } }] })
    const { body } = await attach(await upload())
    expect(body.results[0]).toMatchObject({ type: 'file', file: { type: 'file', name: 'a.txt' }, has_children: false })
    expect((await ask(file(body.results[0].file.file.url))).text).toBe('Hello')
    // a block goes with its number, and only for whoever may change the page
    const block = body.results[0].id
    const gone = (id: string, person?: string) => call('DELETE', `/blocks/${id}`, undefined, person)
    expect(await notRefused([['a reader', () => gone(block, 'victor'), 403, 'restricted_resource']])).toEqual([])
    expect((await gone(block)).body).toMatchObject({ id: block, in_trash: true })
    expect(await notRefused([['a block that is gone', () => gone(block), 404, 'object_not_found']])).toEqual([])
    const late = await upload()
    later(61 * MINUTE)
    expect(await notRefused([['a file after an hour', () => attach(late), 400, 'expired']])).toEqual([])
  })
})

describe('events', () => {
  it('sends a token once, and then signs with it', async () => {
    apps.do(S, 'webhook', { request_url: `${hook.url}/notion` })
    await until(() => hook.seen.length === 1, 'the verification')
    const token = hook.seen[0]!.body.verification_token
    expect([Object.keys(hook.seen[0]!.body), hook.seen[0]!.headers.has('x-notion-signature')]).toEqual([['verification_token'], false])
    apps.do(S, 'page', { title: 'Before', database: 'Tasks' })
    apps.do(S, 'verify', { token })
    apps.do(S, 'page', { title: 'After', database: 'Tasks' })
    await until(() => hook.seen.length === 2, 'the event')
    const [, event] = hook.seen
    expect(event!.body).toMatchObject({ type: 'page.created', entity: { id: there('After').id, type: 'page' }, data: { parent: { type: 'database', data_source_id: source() } } })
    expect(event!.headers.get('x-notion-signature')).toBe(notionSignature(token, event!.text))
    expect(() => apps.do(S, 'verify', { token: 'another' })).toThrow('not the one')
  })
  it('tells of changes, moves and comments, and nothing of what was not shared', async () => {
    apps.do(S, 'webhook', { request_url: `${hook.url}/notion`, secret: 'secret_of_the_subscription' })
    apps.do(S, 'change', { page: MENU, values: { Status: 'Done' } })
    apps.do(S, 'change', { page: MENU, text: 'New' })
    apps.do(S, 'comment', { page: MENU, text: 'Good.' })
    apps.do(S, 'trash', { page: 'Salaries' })
    apps.do(S, 'trash', { page: 'Travel' })
    await until(() => hook.seen.length === 4, 'the events')
    expect(hook.seen.map(({ body }) => body.type).toSorted()).toEqual(['comment.created', 'page.content_updated', 'page.deleted', 'page.properties_updated'])
    expect(hook.seen.find(({ body }) => body.type === 'comment.created')!.body.data.page_id).toBe(there(MENU).id)
  })
})

describe('databases with their columns, templates and blocks (ACT-11)', () => {
  const patch = (path: string, data: unknown, person?: string) => call('PATCH', path, data, person)
  const columns = (properties: Record<string, unknown>) => patch(`/data_sources/${source()}`, { properties })
  const paragraph = (content: string, children?: unknown[]) => ({ type: 'paragraph', paragraph: { rich_text: [{ text: { content } }], ...(children && { children }) } })
  const children = (page: string, blocks: unknown[], more: object = {}) => patch(`/blocks/${page}/children`, { children: blocks, ...more })
  const make = (more: object = {}) => post('/databases', { parent: { page_id: there('Handbook').id }, title: [{ text: { content: 'Suppliers' } }], initial_data_source: { properties: { Name: { title: {} }, Country: { select: { options: [{ name: 'France' }, { name: 'Spain' }] } }, 'Checked on': { date: {} }, Contact: { people: {} } } }, ...more })

  test('are made below a page, with every kind of column that a person sees there', async () => {
    const { status, body } = await make()
    expect({ status, body }).toMatchObject({ status: 200, body: { object: 'database', title: [{ plain_text: 'Suppliers' }], parent: { page_id: there('Handbook').id } } })
    const made = await get(`/data_sources/${body.data_sources[0].id}`)
    expect(Object.fromEntries(Object.entries(made.body.properties as Record<string, { type: string }>).map(([name, { type }]) => [name, type]))).toEqual({ Name: 'title', Country: 'select', 'Checked on': 'date', Contact: 'people' })
    expect(made.body.properties.Country.select.options.map(({ name }: { name: string }) => name)).toEqual(['France', 'Spain'])
  })
  test('get a column, another name and another kind for it, and lose it, with its values', async () => {
    const before = (await get(`/data_sources/${source()}`)).body.properties
    const { id } = (await columns({ Weight: { number: { format: 'number' } } })).body.properties.Weight
    await patch(`/pages/${there(MENU).id}`, { properties: { Weight: { number: 7 } } })
    const renamed = (await columns({ [id]: { name: 'Mass' } })).body.properties
    expect([renamed.Mass.id, renamed.Weight]).toEqual([id, undefined])
    expect((await columns({ Mass: { rich_text: {} } })).body.properties.Mass.type).toBe('rich_text')
    expect((await get(`/pages/${there(MENU).id}`)).body.properties.Mass.rich_text.map(({ plain_text }: { plain_text: string }) => plain_text)).toEqual(['7'])
    expect((await columns({ Mass: null })).body.properties).toEqual(before)
  })
  test('refuse a column that cannot be, and nothing changes', async () => {
    const before = JSON.stringify(apps.state(S))
    const wrong = (properties: Record<string, unknown>) => () => columns(properties)
    expect(await notRefused([
      ['a new database without a title among its columns', () => make({ initial_data_source: { properties: { Country: { select: {} } } } }), 400, 'Title is not provided'],
      ['a new database by somebody who only reads', () => post('/databases', { parent: { page_id: there('Handbook').id }, initial_data_source: { properties: { Name: { title: {} } } } }, 'victor'), 403, 'restricted_resource'],
      ['a name that is there', wrong({ Effort: { name: 'Status' } }), 400, 'exists already'],
      ['two kinds at once', wrong({ Weight: { number: {}, date: {} } }), 400, 'settings of one type'],
      ['a column to delete that is not there', wrong({ Weight: null }), 400, 'is not a property that exists'],
      ['no title any more', wrong({ [Object.entries((await get(`/data_sources/${source()}`)).body.properties as Record<string, { type: string }>).find(([, { type }]) => type === 'title')![0]]: null }), 400, 'The title property cannot be removed'],
      ['a second title', wrong({ Weight: { title: {} } }), 400, 'There is a title property already'],
      ['a choice with a comma', wrong({ Weight: { select: { options: [{ name: 'a, b' }] } } }), 400, 'commas not allowed'],
      ['more than 1,000 choices', wrong({ Weight: { select: { options: Array.from({ length: 1_001 }, (_, index) => ({ name: `${index}` })) } } }), 400, 'at most 1000'],
      ['a format that is none', wrong({ Weight: { number: { format: 'stones' } } }), 400, 'no format of a number'],
      ['a formula with a column that is not there', wrong({ Weight: { formula: { expression: 'prop("Colour") + 1' } } }), 400, 'does not exist'],
      ['a formula that cannot be read', wrong({ Weight: { formula: { expression: '1 +' } } }), 400, 'cannot be parsed'],
      ['a sum over a relation that is not there', wrong({ Weight: { rollup: { relation_property_name: 'Colour', rollup_property_name: 'Name', function: 'count' } } }), 400, 'Could not find relation property'],
    ])).toEqual([])
    expect(JSON.stringify(apps.state(S))).toBe(before)
  })
  test('fill a new page from a template, which stays blank until Notion is ready with it', async () => {
    const { template } = (await apps.do(S, 'template', { title: 'A new task', database: 'Tasks', text: 'What to do:', is_default: true })) as { template: string }
    expect((await get(`/data_sources/${source()}/templates`)).body.templates).toMatchObject([{ id: template, name: 'A new task', is_default: true }])
    await apps.do(S, 'slow', { looks: 1 })
    const { body: { id } } = await post('/pages', { parent: { data_source_id: source() }, template: { type: 'template_id', template_id: template } })
    expect(await markdown(id)).toBe('')
    expect((await markdown(id)).trim()).toBe('What to do:')
    const from = (more: object) => () => post('/pages', { parent: { data_source_id: source() }, ...more })
    expect(await notRefused([
      ['a template that is not there', from({ template: { type: 'template_id', template_id: crypto.randomUUID() } }), 400, 'is not one that this connection can read'],
      ['a text beside a template', from({ template: { type: 'default' }, markdown: 'x' }), 400, 'not present beside a template'],
      ['the default one of a database without one', () => post('/pages', { parent: { data_source_id: source('Pay: Pay') }, template: { type: 'default' } }, 'olivia'), 400, 'no default template'],
    ])).toEqual([])
  })
  test('blocks are put in where the call says, changed and thrown away, and come back', async () => {
    const page = (await post('/pages', { parent: { page_id: there('Handbook').id }, properties: { title: { title: [{ text: { content: 'Notes' } }] } } })).body.id as string
    const { results: [one, two] } = (await children(page, [paragraph('One'), paragraph('Two', [paragraph('Inside')])])).body
    const { results: [between] } = (await children(page, [{ type: 'to_do', to_do: { rich_text: [{ text: { content: 'Between' } }], checked: false } }], { position: { type: 'after_block', after_block: { id: one.id } } })).body
    const listed = async (id = page) => (await get(`/blocks/${id}/children`)).body.results.map((each: any) => each[each.type].rich_text[0].plain_text)
    expect([await listed(), await listed(two.id)]).toEqual([['One', 'Between', 'Two'], ['Inside']])
    expect((await patch(`/blocks/${between.id}`, { to_do: { checked: true } })).body.to_do).toMatchObject({ checked: true, rich_text: [{ plain_text: 'Between' }] })
    expect((await call('DELETE', `/blocks/${between.id}`)).body.in_trash).toBe(true)
    expect(await listed()).toEqual(['One', 'Two'])
    const many = (count: number) => Array.from({ length: count }, (_, index) => paragraph(`${index}`))
    expect(await notRefused([
      ['a change of a block in the trash', () => patch(`/blocks/${between.id}`, { to_do: { checked: false } }), 404, 'object_not_found'],
      ['a block as one of another kind', () => patch(`/blocks/${one.id}`, { heading_1: { rich_text: [] } }), 400, 'its type cannot change'],
      ['more than 100 at once', () => children(page, many(101)), 400, '100'],
      ['three levels at once', () => children(page, [paragraph('1', [paragraph('2', [paragraph('3', [paragraph('4')])])])]), 400, 'two levels of nesting'],
      ['a language that is not known', () => children(page, [{ type: 'code', code: { rich_text: [], language: 'klingon' } }]), 400, 'languages of Notion'],
      ['behind a block of another page', () => children(page, many(1), { position: { type: 'after_block', after_block: { id: crypto.randomUUID() } } }), 400, 'is not a child of this parent'],
      ['the old way to say where', () => children(page, many(1), { after: one.id }), 400, 'deprecated'],
    ])).toEqual([])
    expect((await patch(`/blocks/${between.id}`, { in_trash: false })).status).toBe(200)
    expect(await listed()).toHaveLength(3)
  })
  test('the connection reads who is there, and a page that lies in the trash takes no block', async () => {
    const people = (await get('/users', 'connection')).body.results as Array<{ type: string; name: string }>
    expect(new Set(people.map(({ type }) => type))).toEqual(new Set(['person', 'bot']))
    const page = there('Plan').id
    await patch(`/pages/${page}`, { in_trash: true })
    expect((await children(page, [paragraph('x')])).body.message).toContain('archived')
  })
})
