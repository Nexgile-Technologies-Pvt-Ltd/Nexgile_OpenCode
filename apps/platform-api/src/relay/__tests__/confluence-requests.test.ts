/** Which requests to a Confluence Data Center go through a relay to publish approved specs, and what becomes of one that asks for something else. Pure. */
import { describe, expect, test } from 'bun:test'
import { CONFLUENCE_BODY_BYTES, pictureOf, readConfluenceRequest } from '../confluence-requests.ts'

const bytes = (value: unknown) => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
const get = (path: string) => readConfluenceRequest('GET', path, null)
const send = (method: 'POST' | 'PUT', path: string, body: unknown) => readConfluenceRequest(method, path, bytes(body))
const storage = { storage: { value: '<p>Größe</p>', representation: 'storage' } }
const page = { type: 'page', title: 'Pay by card', space: { key: 'SPECS' }, ancestors: [{ id: '100' }], body: storage }
const change = { id: '100', type: 'page', title: 'Pay by card', body: storage, version: { number: 2, message: 'Nexgile' } }

describe('a Confluence through a relay: what is read', () => {
  test('of no space: whether the account is let in', () => {
    expect(get('/rest/api/user/current')).toEqual({ about: 'me', parent: null, changes: false, method: 'GET', path: '/rest/api/user/current', body: null, picture: false })
  })

  test('of a space, by its key, also of a person and with letters of another language', () => {
    expect(get('/rest/api/space/SPECS?expand=homepage')).toMatchObject({ about: { space: 'SPECS' }, changes: false, path: '/rest/api/space/SPECS?expand=homepage' })
    expect(get('/rest/api/space/~ada?expand=homepage')).toMatchObject({ about: { space: '~ada' }, path: '/rest/api/space/~ada?expand=homepage' })
    expect(get('/rest/api/space/Gr%C3%B6%C3%9Fe?expand=homepage')).toMatchObject({ about: { space: 'Größe' }, path: '/rest/api/space/Gr%C3%B6%C3%9Fe?expand=homepage' })
    expect(get('/rest/api/content?spaceKey=SPECS&title=Pay+by+card&type=page&limit=1')).toMatchObject({ about: { space: 'SPECS' }, path: '/rest/api/content?spaceKey=SPECS&title=Pay+by+card&type=page&limit=1' })
  })

  test('of a page, by its number: how new it is, its text, and an earlier one', () => {
    for (const query of ['expand=version', 'expand=version%2Cbody.storage', 'expand=version%2Cbody.storage&status=historical&version=3']) expect([query, get(`/rest/api/content/100?${query}`)]).toEqual([query, expect.objectContaining({ about: { page: '100' }, changes: false, path: `/rest/api/content/100?${query}` })])
  })
})

describe('a Confluence through a relay: what is changed', () => {
  test('a new page is about its space, and names the page that it goes under', () => {
    expect(send('POST', '/rest/api/content', page)).toEqual({ about: { space: 'SPECS' }, parent: '100', changes: true, method: 'POST', path: '/rest/api/content', body: JSON.stringify(page), picture: false })
    const { ancestors: _, ...top } = page
    expect(send('POST', '/rest/api/content', top)).toMatchObject({ parent: null, body: JSON.stringify(top) })
  })

  test('one without a title and a text, which Confluence never makes, asks whether the account may make pages', () => {
    expect(send('POST', '/rest/api/content', { type: 'page', space: { key: 'SPECS' } })).toMatchObject({ about: { space: 'SPECS' }, changes: true, body: '{"type":"page","space":{"key":"SPECS"}}' })
  })

  test('a page gets another title and text, or a picture', () => {
    expect(send('PUT', '/rest/api/content/100', change)).toMatchObject({ about: { page: '100' }, changes: true, body: JSON.stringify(change) })
    expect(readConfluenceRequest('POST', '/rest/api/content/100/child/attachment', new Uint8Array([1]))).toMatchObject({ about: { page: '100' }, changes: true, body: null, picture: true })
  })

  test('nothing else of it: another kind, a second parent, a macro of another form, who may read it, where it is', () => {
    for (const [method, path, body] of [
      ['POST', '/rest/api/content', { ...page, type: 'blogpost' }],
      ['POST', '/rest/api/content', { ...page, space: { key: 'SPECS', id: 98 } }],
      ['POST', '/rest/api/content', { ...page, space: { key: '../HR' } }],
      ['POST', '/rest/api/content', { ...page, ancestors: [{ id: '100' }, { id: '200' }] }],
      ['POST', '/rest/api/content', { ...page, ancestors: [] }],
      ['POST', '/rest/api/content', { ...page, ancestors: [{ id: '100', title: 'x' }] }],
      ['POST', '/rest/api/content', { ...page, status: 'draft' }],
      ['POST', '/rest/api/content', { ...page, restrictions: {} }],
      ['POST', '/rest/api/content', { ...page, body: { wiki: { value: 'x', representation: 'wiki' } } }],
      ['POST', '/rest/api/content', { type: 'page', space: { key: 'SPECS' }, title: 'Only a title' }],
      ['PUT', '/rest/api/content/100', { ...change, id: '200' }],
      ['PUT', '/rest/api/content/100', { ...change, ancestors: [{ id: '200' }] }],
      ['PUT', '/rest/api/content/100', { ...change, space: { key: 'HR' } }],
      ['PUT', '/rest/api/content/100', { ...change, version: { number: '2', message: '' } }],
      ['PUT', '/rest/api/content/100?status=draft', change],
      ['PUT', '/rest/api/content/100/child/attachment', change],
      ['POST', '/rest/api/content/100/restriction', []],
      ['POST', '/rest/api/space', { key: 'NEW', name: 'New' }],
    ] as const)
      expect([method, path, body, send(method, path, body)]).toEqual([method, path, body, null])
    for (const text of ['', '[]', '{"type":"page"', 'null']) expect([text, send('POST', '/rest/api/content', text)]).toEqual([text, null])
    expect(send('POST', '/rest/api/content', { ...page, body: { storage: { value: 'x'.repeat(CONFLUENCE_BODY_BYTES), representation: 'storage' } } })).toBeNull()
    expect(readConfluenceRequest('DELETE', '/rest/api/content/100', null)).toBeNull()
  })
})

test('nothing beside them, and no way to say it otherwise', () => {
  for (const path of [
    '', '/', '/rest/api', '/rest/api/space', '/rest/api/space?limit=200&expand=homepage', '/rest/api/space/SPECS', '/rest/api/space/SPECS?expand=permissions', '/rest/api/space/SPECS/content?expand=homepage', '/rest/api/space/..%2Fuser%2Fcurrent?expand=homepage', '/rest/api/space/%E0%A4%A?expand=homepage',
    '/rest/api/user/current?expand=groups', '/rest/api/user?username=ada', '/rest/api/user/current/', '/rest/api/content', '/rest/api/content?type=page', '/rest/api/content?spaceKey=SPECS&title=x&type=page&limit=100', '/rest/api/content?spaceKey=SPECS&spaceKey=HR&title=x&type=page&limit=1',
    '/rest/api/content/100', '/rest/api/content/100?expand=version,ancestors', '/rest/api/content/100?expand=version&expand=version', '/rest/api/content/abc?expand=version', '/rest/api/content/100/child/attachment', '/rest/api/content/100/child/page', '/rest/api/content/100/restriction',
    '/rest/api/content/search?cql=type=page', '/rest/api/search?cql=type=page', '/rest/api/longtask', '/rest/api/group', '/rest/api/../../admin', '/admin/viewgeneralconfig.action', '/download/attachments/1/x.pdf', '//elsewhere.test/rest/api/user/current', 'https://elsewhere.test/rest/api/user/current',
  ]) expect([path, get(path)]).toEqual([path, null])
  // a question has nothing to send along
  expect(readConfluenceRequest('GET', '/rest/api/user/current', bytes({}))).toBeNull()
})

describe('a picture', () => {
  const packed = async (fields: Array<[string, string | File]>) => {
    const form = new FormData()
    for (const [name, value] of fields) form.append(name, value)
    const res = new Response(form)
    return [res.headers.get('content-type')!, await res.bytes()] as const
  }
  const picture = (name = 'plan-1.png', type = 'image/png') => new File([new Uint8Array([1, 2, 3])], name, { type })

  test('is packed again with its name, its type and its bytes, and nothing else', async () => {
    const [type, body] = await packed([['file', picture()], ['minorEdit', 'true']])
    const again = (await pictureOf(type, body))!
    expect(again.contentType).not.toBe(type)
    const form = await new Response(again.body, { headers: { 'content-type': again.contentType } }).formData()
    const file = form.get('file') as unknown as File
    expect([[...form.keys()], file.name, file.type, [...(await file.bytes())]]).toEqual([['file', 'minorEdit'], 'plan-1.png', 'image/png', [1, 2, 3]])
  })

  test('is none when it is another file, or has something else beside it', async () => {
    for (const fields of [
      [['file', picture('page.html', 'text/html')], ['minorEdit', 'true']],
      [['file', picture('../plan.png')], ['minorEdit', 'true']],
      [['file', picture('plan.png\r\nx: y')], ['minorEdit', 'true']],
      [['file', picture()], ['minorEdit', 'false']],
      [['file', picture()]],
      [['file', picture()], ['minorEdit', 'true'], ['comment', 'x']],
      [['file', picture()], ['file', picture()]],
      [['file', 'text'], ['minorEdit', 'true']],
    ] as Array<Array<[string, string | File]>>) expect(await pictureOf(...(await packed(fields)))).toBeNull()
    expect(await pictureOf('application/json', bytes({}))).toBeNull()
    expect(await pictureOf('', new Uint8Array())).toBeNull()
  })
})
