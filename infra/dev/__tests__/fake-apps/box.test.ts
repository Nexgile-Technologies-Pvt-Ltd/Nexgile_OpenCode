/** The made-up Box (CNX-9, #2017). Each refusal of its guide has a test here; the documents are named there. */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { boxToken, DEV_BOX, type FakeApps, startFakeApps } from '../../fake-apps.ts'
import { ask, basic, bearer, form, notRefused, sentTo } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
const BACK = 'http://127.0.0.1:4170/back'
let apps: FakeApps
let time = START
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = START
  apps.reset()
})
type Item = { type: string; id: string; name: string; path: string; etag: string; versions: number; trashed: boolean; by: string }
const items = () => apps.state('box').items as Item[]
const idOf = (path: string): string => items().find((one) => one.path === path)!.id
const api = (path: string, method = 'GET', body?: unknown, token = boxToken('mia'), more: Record<string, string> = {}) => ask(`${apps.at('api.box.com')}/2.0${path}`, method, body, { ...bearer(token), ...more })
const tokenFor = (fields: Record<string, string>, headers = {}) => ask(`${apps.at('api.box.com')}/oauth2/token`, 'POST', form(fields), headers)
const PROGRAM = { grant_type: 'client_credentials', client_id: DEV_BOX.clientId, client_secret: DEV_BOX.clientSecret, box_subject_type: 'enterprise', box_subject_id: DEV_BOX.enterprise }
const agreed = async (scope: string) => {
  const code = sentTo(await ask(`${apps.at('account.box.com')}/api/oauth2/authorize?${new URLSearchParams({ client_id: DEV_BOX.clientId, response_type: 'code', redirect_uri: BACK, state: 's', scope, as: 'mia' })}`)).get('code')!
  return (await tokenFor({ grant_type: 'authorization_code', code, redirect_uri: BACK, client_id: DEV_BOX.clientId, client_secret: DEV_BOX.clientSecret })).body as { access_token: string; refresh_token: string }
}
const upload = (path: string, parts: ReadonlyArray<readonly [string, string]>, token = boxToken('mia'), more: Record<string, string> = {}) => {
  const body = new FormData()
  for (const [name, value] of parts) body.append(name, name === 'file' ? new File([value], 'x.bin') : value)
  return ask(`${apps.at('upload.box.com')}/api/2.0${path}`, 'POST', body, { ...bearer(token), ...more })
}
const about = (name: string, folder = '0') => ['attributes', JSON.stringify({ name, parent: { id: folder } })] as const

it('gives a person who agrees a token of one hour, and a refresh token that works once', async () => {
  const first = await agreed('root_readonly')
  expect(first).toMatchObject({ expires_in: 3600, token_type: 'bearer', restricted_to: [] })
  expect((await api('/users/me', 'GET', undefined, first.access_token)).body).toMatchObject({ type: 'user', name: 'Mia Member', login: 'member@acme.test' })
  const renew = () => tokenFor({ grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: DEV_BOX.clientId, client_secret: DEV_BOX.clientSecret })
  expect([(await renew()).status, await renew()]).toEqual([200, expect.objectContaining({ status: 400, body: expect.objectContaining({ error: 'invalid_grant' }) })])
})
it('gives the program a token of its own only for the company that has allowed it', async () => {
  const { body } = await tokenFor(PROGRAM)
  expect((await api('/users/me', 'GET', undefined, body.access_token)).body).toMatchObject({ name: 'Nexgile Agents', login: expect.stringContaining('AutomationUser_') })
  // it sees what somebody has shared with it, and nothing else
  expect((await api('/folders/0/items', 'GET', undefined, body.access_token)).body.entries.map(({ name }: Item) => name)).toEqual(['Invoices'])
  const { box_subject_id: _, ...withoutCompany } = PROGRAM
  for (const fields of [withoutCompany, { ...PROGRAM, box_subject_id: '1' }, { ...PROGRAM, box_subject_type: 'user' }]) expect(await tokenFor(fields as Record<string, string>)).toMatchObject({ status: 400, body: { error: 'invalid_grant', error_description: 'Grant credentials are invalid' } })
  expect((await tokenFor({ ...PROGRAM, client_secret: 'x' })).status).toBe(401)
  await apps.do('box', 'company', { app: false })
  expect(await tokenFor(PROGRAM)).toMatchObject({ status: 400, body: { error: 'unauthorized_client' } })
  expect((await tokenFor({ grant_type: 'client_credentials' }, basic(DEV_BOX.clientId, DEV_BOX.clientSecret))).status).toBe(400)
})
it('shows somebody only what they may see, with the way to it', async () => {
  expect((await api('/folders/0/items')).body).toMatchObject({ total_count: 3, entries: [{ name: 'Contracts' }, { name: 'Invoices' }, { name: 'Notes.txt', type: 'file' }] })
  const { body } = await api(`/files/${idOf('Invoices/2026/4711.pdf')}`)
  expect(body).toMatchObject({ name: '4711.pdf', etag: '0', size: 47, item_status: 'active', path_collection: { total_count: 3, entries: [{ id: '0', name: 'All Files' }, { name: 'Invoices' }, { name: '2026' }] }, parent: { name: '2026' }, owned_by: { login: 'owner@acme.test' }, created_at: '2027-03-31T01:00:00-08:00' })
  expect((await api(`/files/${idOf('Invoices/2026/4711.pdf')}?fields=name,lock,size`)).body).toEqual({ type: 'file', id: idOf('Invoices/2026/4711.pdf'), etag: '0', name: '4711.pdf', lock: null, size: 47 })
  expect((await api(`/folders/${idOf('Salaries')}`)).body).toMatchObject({ type: 'error', status: 404, code: 'not_found' })
  expect((await api('/folders/abc')).status).toBe(405)
})
it('goes through a list with a marker or with an offset', async () => {
  const first = (await api(`/folders/0/items?usemarker=true&limit=2&fields=name`)).body
  expect([first.entries.length, first.total_count]).toEqual([2, undefined])
  const second = (await api(`/folders/0/items?usemarker=true&limit=2&marker=${first.next_marker}`)).body
  expect([second.entries.length, second.next_marker]).toEqual([1, null])
  expect((await api('/folders/0/items?limit=1&offset=2')).body).toMatchObject({ total_count: 3, offset: 2, entries: [{ name: 'Notes.txt' }] })
  for (const query of ['limit=1001', 'marker=x', 'offset=-1', 'usemarker=true&marker=other']) expect((await api(`/folders/0/items?${query}`)).status).toBe(400)
})
it('searches in names and in what stands in the files', async () => {
  const names = async (query: string) => ((await api(`/search?${query}`)).body.entries as Item[]).map(({ name }) => name)
  expect(await names('query=northwind')).toEqual(['4712.pdf'])
  expect(await names('query=kunde&type=file')).toEqual(['4711.pdf', 'Kunde GmbH.txt'])
  expect(await names(`query=invoice&ancestor_folder_ids=${idOf('Invoices/2026')}`)).toEqual(['4711.pdf', '4712.pdf'])
  expect(await names('query=invoice%20NOT%20northwind&type=file')).toEqual(['4711.pdf', 'How we file invoices.txt'])
  // one of several words is enough, when no sign stands between them
  expect([await names('query=repairs%20northwind'), await names('query=repairs%20AND%20northwind')]).toEqual([['4712.pdf', 'Kunde GmbH.txt'], []])
  expect(await names('query=%22Kunde%20GmbH%22&updated_at_range=2027-04-01T00:00:00Z,')).toEqual([])
  expect(await notRefused([
    ['without words', () => api('/search'), 400, 'missing_parameter'], ['a quote without its end', () => api('/search?query=%22a'), 400, 'invalid_parameter'], ['too many at once', () => api('/search?query=a&limit=201'), 400, 'limit'],
    ['too far', () => api('/search?query=a&offset=10001'), 400, 'offset'], ['in a folder that is not seen', () => api(`/search?query=a&ancestor_folder_ids=${idOf('Salaries')}`), 404, 'not_found'],
  ])).toEqual([])
})
it('gives the bytes of a file at an address that holds the right by itself', async () => {
  const id = idOf('Invoices/2026/4711.pdf')
  const { status, headers } = await api(`/files/${id}/content`)
  expect(status).toBe(302)
  const link = headers.get('location')!
  expect((await ask(link)).text).toBe('%PDF-1.7 Invoice 4711 of Kunde GmbH, 240.00 EUR')
  expect((await ask(link, 'GET', undefined, bearer(boxToken('mia')))).status).toBe(400)
  time = new Date(START.getTime() + 20 * 60_000)
  expect((await ask(link)).status).toBe(404)
  await apps.do('box', 'not_ready', { item: id, times: 1 })
  expect((await api(`/files/${id}/content`)).status).toBe(202)
  expect((await api(`/files/${id}/content`)).status).toBe(302)
  const { access_token: reader } = await agreed('root_readonly')
  expect(await api(`/files/${id}/content`, 'GET', undefined, reader)).toMatchObject({ status: 403, body: { code: 'insufficient_scope' } })
})
it('takes a new file and a new version', async () => {
  const year = idOf('Invoices/2026')
  const sum = createHash('sha1').update('Invoice').digest('hex')
  const { status, body } = await upload('/files/content', [about('4713.pdf', year), ['file', 'Invoice']], undefined, { 'content-md5': sum })
  expect([status, body.total_count, body.entries[0]]).toEqual([201, 1, expect.objectContaining({ name: '4713.pdf', sha1: sum, etag: '0', created_by: expect.objectContaining({ login: 'member@acme.test' }) })])
  const { id } = body.entries[0]
  expect((await upload(`/files/${id}/content`, [['file', 'Invoice, changed']], undefined, { 'if-match': '0' })).body.entries[0]).toMatchObject({ id, etag: '1' })
  expect(items().find((one) => one.id === id)).toMatchObject({ versions: 2, path: 'Invoices/2026/4713.pdf' })
})
it('puts something into the bin, and takes it out again', async () => {
  const [file, year] = [idOf('Invoices/2026/4711.pdf'), idOf('Invoices/2026')]
  expect((await api(`/files/${file}`, 'DELETE', undefined, undefined, { 'if-match': '0' })).status).toBe(204)
  expect(await api(`/files/${file}`)).toMatchObject({ status: 404, body: { code: 'trashed' } })
  expect((await api(`/folders/${year}/items`)).body.total_count).toBe(1)
  expect(await api(`/files/${file}`, 'POST', {})).toMatchObject({ status: 201, body: { item_status: 'active', etag: '1' } })
  expect(await api(`/files/${file}`, 'POST', {})).toMatchObject({ status: 404, body: { code: 'not_trashed' } })
  await apps.do('box', 'bin', { keeps: false })
  await api(`/files/${file}`, 'DELETE')
  expect((await api(`/files/${file}`, 'POST', {})).body.code).toBe('not_found')
})
it('gives a right to a person, tells them, and takes it back', async () => {
  const item = { type: 'folder', id: idOf('Contracts') }
  const given = await api('/collaborations', 'POST', { item, accessible_by: { type: 'user', login: 'editor@acme.test' }, role: 'viewer' })
  expect([given.status, given.body]).toEqual([201, expect.objectContaining({ role: 'viewer', status: 'accepted', accessible_by: expect.objectContaining({ login: 'editor@acme.test' }) })])
  expect((await api('/collaborations?notify=false', 'POST', { item, accessible_by: { type: 'user', login: 'new@acme.test' }, role: 'editor' })).body).toMatchObject({ status: 'pending', accessible_by: null, invite_email: 'new@acme.test' })
  expect(apps.state('box').mails).toEqual([{ to: 'editor@acme.test', about: 'Contracts', role: 'viewer' }])
  expect((await api(`/folders/${item.id}/collaborations`)).body.entries.length).toBe(2)
  expect((await api(`/files/${idOf('Contracts/Kunde GmbH.txt')}`, 'GET', undefined, boxToken('eddie'))).status).toBe(200)
  expect((await api(`/collaborations/${given.body.id}`, 'DELETE')).status).toBe(204)
  expect((await api(`/files/${idOf('Contracts/Kunde GmbH.txt')}`, 'GET', undefined, boxToken('eddie'))).status).toBe(404)
  expect((await api(`/collaborations/${given.body.id}`, 'DELETE')).status).toBe(404)
})
it('makes a link, and says what the company allows of it', async () => {
  const file = idOf('Notes.txt')
  const link = (shared_link: unknown) => api(`/files/${file}?fields=shared_link`, 'PUT', { shared_link })
  expect((await link({ access: 'company', permissions: { can_download: true } })).body).toMatchObject({ id: file, shared_link: { access: 'company', effective_access: 'company', effective_permission: 'can_download', url: expect.stringContaining('https://app.box.com/s/') } })
  await apps.do('box', 'company', { company_links: false })
  expect((await link({ access: 'company' })).body.shared_link).toMatchObject({ access: 'company', effective_access: 'collaborators' })
  expect((await link(null)).body.shared_link).toBeNull()
  expect((await link({ access: 'collaborators', permissions: { can_download: true } })).status).toBe(400)
})
it('refuses what Box refuses', async () => {
  const [year, file, notes, contracts] = [idOf('Invoices/2026'), idOf('Invoices/2026/4711.pdf'), idOf('Notes.txt'), idOf('Contracts')]
  const { access_token: reader } = await agreed('root_readonly')
  const eddie = boxToken('eddie')
  const folder = (name: string, parent = '0', token?: string) => api('/folders', 'POST', { name, parent: { id: parent } }, token)
  const invite = (login: string, id = contracts, role = 'viewer', token?: string) => api('/collaborations', 'POST', { item: { type: 'folder', id }, accessible_by: { type: 'user', login }, role }, token)
  await apps.do('box', 'lock', { item: '4712.pdf', person: 'olivia' })
  expect(await notRefused([
    ['no sign-in', () => ask(`${apps.at('api.box.com')}/2.0/users/me`), 401, 'unauthorized'],
    ['another token', () => api('/users/me', 'GET', undefined, 'other'), 401, 'invalid_token'],
    ['a change without the right for it', () => folder('New', '0', reader), 403, 'insufficient_scope'],
    ['a folder of somebody who may only look', () => folder('New', year, eddie), 403, 'access_denied_insufficient_permissions'],
    ['a deletion by them', () => api(`/files/${file}`, 'DELETE', undefined, eddie), 403, 'access_denied_insufficient_permissions'],
    ['who can open it, for them', () => api(`/files/${file}/collaborations`, 'GET', undefined, eddie), 403, 'access_denied_insufficient_permissions'],
    ['the same name', () => folder('contracts'), 409, 'item_name_in_use'],
    ['the same name of a file', () => upload('/files/content', [about('Notes.txt'), ['file', 'x']]), 409, notes],
    ['a name with a slash', () => folder('a/b'), 400, 'item_name_invalid'],
    ['a name with a space at its end', () => folder('a '), 400, 'item_name_invalid'],
    ['a name that is too long', () => folder('a'.repeat(256)), 400, 'item_name_too_long'],
    ['no folder for it', () => api('/folders', 'POST', { name: 'New' }), 400, 'parent'],
    ['bytes in front of the name', () => upload('/files/content', [['file', 'x'], about('New.txt')]), 400, 'metadata_after_file_contents'],
    ['no bytes', () => upload('/files/content', [about('New.txt')]), 400, "'file' is required"],
    ['a sum of something else', () => upload('/files/content', [about('New.txt'), ['file', 'x']], undefined, { 'content-md5': 'a'.repeat(40) }), 400, 'bad_digest'],
    ['a version that is over', () => upload(`/files/${file}/content`, [['file', 'x']], undefined, { 'if-match': '7' }), 412, 'precondition_failed'],
    ['a deletion of a version that is over', () => api(`/files/${file}`, 'DELETE', undefined, undefined, { 'if-match': '7' }), 412, 'precondition_failed'],
    ['a file that somebody has locked', () => upload(`/files/${idOf('Invoices/2026/4712.pdf')}/content`, [['file', 'x']]), 403, 'access_denied_item_locked'],
    ['a folder with something in it', () => api(`/folders/${contracts}`, 'DELETE'), 400, 'folder_not_empty'],
    ['a right for the first folder', () => invite('editor@acme.test', '0'), 400, 'collaborations_not_available_on_root_folder'],
    ['a role that is none', () => invite('editor@acme.test', contracts, 'boss'), 400, 'boss'],
    ['a right for the owner', () => invite('member@acme.test'), 400, 'user_already_collaborator'],
    ['a right that somebody gives who may only look', () => invite('viewer@acme.test', idOf('Invoices'), 'viewer', eddie), 403, 'access_denied_insufficient_permissions'],
    ['another way to change', () => api(`/files/${file}`, 'PATCH', {}), 404, 'not_found'],
  ])).toEqual([])
  await apps.do('box', 'company', { full: true, outside: false })
  await apps.do('box', 'busy', { name: 'Taken', folder: year })
  expect(await notRefused([
    ['no room', () => upload('/files/content', [about('New.txt'), ['file', 'x']]), 403, 'storage_limit_exceeded'],
    ['somebody outside', () => invite('otto@northwind.test'), 403, 'forbidden_by_policy'],
    ['a name that is just being taken', () => folder('taken'), 409, 'name_temporarily_reserved'],
    ['a folder that is just being moved', () => folder('New', year), 409, 'operation_blocked_temporary'],
  ])).toEqual([])
})
it('takes a large file in parts, and refuses each that is not as the session wants it', async () => {
  const MB = 1024 * 1024
  const bytes = new Uint8Array(20 * MB).map((_, at) => at % 251)
  const sum = (data: Uint8Array) => `sha=${createHash('sha1').update(data).digest('base64')}`
  const at = `${apps.at('upload.box.com')}/api/2.0/files`
  const begin = (body: object, path = '/upload_sessions') => ask(`${at}${path}`, 'POST', body, bearer(boxToken('mia')))
  const whole = { folder_id: idOf('Contracts'), file_size: bytes.length, file_name: 'Plans.zip' }
  expect(await notRefused([
    ['a small file', () => begin({ ...whole, file_size: 20 * MB - 1 }), 400, 'file_size_too_small'],
    ['no size', () => begin({ ...whole, file_size: undefined }), 400, 'missing_file_size'],
    ['a size that is none', () => begin({ ...whole, file_size: '1' }), 400, 'invalid_file_size'],
    ['no name', () => begin({ ...whole, file_name: undefined }), 400, 'missing_file_name'],
    ['no folder', () => begin({ ...whole, folder_id: undefined }), 400, 'missing_destination'],
    ['a folder that is no number', () => begin({ ...whole, folder_id: 7 }), 400, 'invalid_folder_id'],
    ['a name that is there', () => begin({ ...whole, file_name: 'kunde gmbh.TXT' }), 409, 'item_name_in_use'],
    ['more than 50 MB in one request', () => upload('/files/content', [about('Large.bin'), ['file', 'x'.repeat(50 * MB + 1)]]), 403, 'file_size_limit_exceeded'],
  ])).toEqual([])
  const { status, body: session } = await begin(whole)
  expect([status, session.part_size, session.total_parts]).toEqual([201, 8 * MB, 3])
  const part = (from: number, to: number, data = bytes.subarray(from, to), more: Record<string, string> = {}, token = boxToken('mia')) =>
    ask(`${at}/upload_sessions/${session.id}`, 'PUT', data, { ...bearer(token), 'content-type': 'application/octet-stream', digest: sum(data), 'content-range': `bytes ${from}-${to - 1}/${bytes.length}`, ...more })
  const commit = (parts: unknown, digest = sum(bytes)) => ask(`${at}/upload_sessions/${session.id}/commit`, 'POST', { parts }, { ...bearer(boxToken('mia')), digest })
  const first = (await part(0, 8 * MB)).body.part
  expect(first).toMatchObject({ offset: 0, size: 8 * MB })
  // the same part once more is the one that is there
  expect((await part(0, 8 * MB)).body.part).toEqual(first)
  expect(await notRefused([
    ['a part that is too small', () => part(8 * MB, 9 * MB), 416, 'range_not_satisfiable'],
    ['a part at a place where none begins', () => part(MB, 9 * MB), 416, 'range_not_satisfiable'],
    ['fewer bytes than it says', () => part(8 * MB, 16 * MB, bytes.subarray(0, 5)), 416, 'range_not_satisfiable'],
    ['the sum of something else', () => part(8 * MB, 16 * MB, undefined, { digest: sum(new Uint8Array(1)) }), 412, 'precondition_failed'],
    ['no sum', () => part(8 * MB, 16 * MB, undefined, { digest: '' }), 400, 'digest'],
    ['another type', () => part(8 * MB, 16 * MB, undefined, { 'content-type': 'application/zip' }), 415, 'unsupported_media_type'],
    ['another part at a place that has one', () => part(0, 8 * MB, new Uint8Array(8 * MB)), 409, 'conflict'],
    ['a part of somebody else', () => part(8 * MB, 16 * MB, undefined, {}, boxToken('olivia')), 404, 'not_found'],
    ['an end before all parts are there', () => commit([first]), 400, 'Not all parts'],
  ])).toEqual([])
  const parts = [first, (await part(8 * MB, 16 * MB)).body.part, (await part(16 * MB, 20 * MB)).body.part]
  expect(await notRefused([
    ['an end that names not all parts', () => commit(parts.slice(1)), 400, 'not the ones'],
    ['an end with the sum of something else', () => commit(parts, sum(new Uint8Array(1))), 412, 'precondition_failed'],
  ])).toEqual([])
  expect(items().some(({ name }) => name === 'Plans.zip')).toBeFalse()
  await apps.do('box', 'assembling', { times: 1 })
  const late = await commit(parts)
  expect([late.status, late.headers.get('retry-after')]).toEqual([202, '1'])
  const { status: made, body } = await commit(parts)
  expect([made, body.entries[0].name, body.entries[0].sha1]).toEqual([201, 'Plans.zip', createHash('sha1').update(bytes).digest('hex')])
  expect((await commit(parts)).status).toBe(404)
  time = new Date(START.getTime() + 60_000)
  const { body: old } = await begin({ ...whole, file_name: 'Later.zip' })
  time = new Date(START.getTime() + 8 * 86_400_000)
  expect((await ask(`${at}/upload_sessions/${old.id}`, 'PUT', bytes.subarray(0, 8 * MB), { ...bearer(boxToken('mia')), 'content-type': 'application/octet-stream', digest: sum(bytes.subarray(0, 8 * MB)), 'content-range': `bytes 0-${8 * MB - 1}/${bytes.length}` })).status).toBe(404)
})
it('takes 1,000 requests, 240 uploads and 60 searches a minute', async () => {
  const until = async (call: () => ReturnType<typeof ask>, most: number) => {
    for (let count = 0; count <= most; count++) {
      const { status, headers, body } = await call()
      if (status === 429) return [count, body.code, Number(headers.get('retry-after')) > 0]
    }
    return null
  }
  expect(await until(() => api('/search?query=kunde&limit=1'), 61)).toEqual([60, 'rate_limit_exceeded', true])
  expect(await until(() => upload('/files/content', [about('Notes.txt'), ['file', 'x']], boxToken('olivia'), { 'content-md5': 'no' }), 241)).toEqual([240, 'rate_limit_exceeded', true])
})
it('says what time it is there, for whoever wants to know what came later', async () => {
  expect((await api('/users/me')).headers.get('date')).toBe('Wed, 31 Mar 2027 09:00:00 GMT')
})
