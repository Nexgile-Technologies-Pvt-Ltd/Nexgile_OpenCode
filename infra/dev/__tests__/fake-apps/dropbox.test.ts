/** The made-up Dropbox (CNX-9, #2017). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { contentHash, DEV_DROPBOX, dropboxToken, type FakeApps, startFakeApps } from '../../fake-apps.ts'
import { ask, bearer, form, notRefused, sentTo } from './help.ts'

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
type Item = { id: string; path: string; rev: string; versions: number; shared: string | null; members: Array<{ who: string; may: string }> }
const items = () => apps.state('dropbox').items as Item[]
const item = (path: string): Item => items().find((one) => one.path === path)!
const space = (): string => (apps.signIns('dropbox') as { team_space: string }).team_space
/** From the root of the team, where the folders of everybody stand. */
const fromTeam = () => ({ 'dropbox-api-path-root': JSON.stringify({ '.tag': 'root', root: space() }) })
const api = (route: string, body: unknown, token = dropboxToken('mia'), more: Record<string, string> = fromTeam()) => ask(`${apps.at('api.dropboxapi.com')}/2/${route}`, 'POST', body === null ? 'null' : body, { 'content-type': 'application/json', ...bearer(token), ...more })
const content = (route: string, arg: unknown, bytes?: string | Uint8Array, token = dropboxToken('mia'), more: Record<string, string> = {}) =>
  ask(`${apps.at('content.dropboxapi.com')}/2/${route}`, 'POST', bytes, { ...bearer(token), ...fromTeam(), 'dropbox-api-arg': JSON.stringify(arg), ...(bytes !== undefined && { 'content-type': 'application/octet-stream' }), ...more })
const agreed = async (scope: string, offline = true) => {
  const code = sentTo(await ask(`${apps.at('www.dropbox.com')}/oauth2/authorize?${new URLSearchParams({ client_id: DEV_DROPBOX.clientId, response_type: 'code', redirect_uri: BACK, state: 's', scope, as: 'mia', ...(offline && { token_access_type: 'offline' }) })}`)).get('code')!
  return (await tokenFor({ grant_type: 'authorization_code', code, redirect_uri: BACK })).body as { access_token: string; refresh_token?: string }
}
const tokenFor = (fields: Record<string, string>) => ask(`${apps.at('api.dropboxapi.com')}/oauth2/token`, 'POST', form({ client_id: DEV_DROPBOX.clientId, client_secret: DEV_DROPBOX.clientSecret, ...fields }))
const INVOICE = '/Finance/Invoices/2026/4711.pdf'
const mail = (email: string) => ({ '.tag': 'email', email })

it('gives a token of four hours, and a refresh token only to an app that asks for one', async () => {
  const first = await agreed('account_info.read files.metadata.read')
  expect(first).toMatchObject({ expires_in: 14400, token_type: 'bearer', scope: 'account_info.read files.metadata.read', account_id: expect.stringMatching(/^dbid:.{32}$/) })
  expect((await tokenFor({ grant_type: 'refresh_token', refresh_token: first.refresh_token! })).body).toMatchObject({ access_token: expect.any(String) })
  expect(await agreed('account_info.read', false)).not.toHaveProperty('refresh_token')
  // an app alone sees no files of anybody
  expect((await tokenFor({ grant_type: 'client_credentials' })).status).toBe(400)
})
it('says who somebody is, and where the root of their team is', async () => {
  const { body } = await api('users/get_current_account', null)
  expect(body).toMatchObject({ email: 'member@acme.test', name: { display_name: 'Mia Member' }, team: { name: 'Acme' }, root_info: { '.tag': 'team', root_namespace_id: space(), home_path: '/Mia Member' } })
  const { root_info: alone, team } = (await api('users/get_current_account', null, dropboxToken('grace'), {})).body
  expect([alone.root_namespace_id === alone.home_namespace_id, alone['.tag'], team]).toEqual([true, 'user', undefined])
  // without a word about the body, there is none
  expect((await ask(`${apps.at('api.dropboxapi.com')}/2/users/get_current_account`, 'POST', undefined, bearer(dropboxToken('mia')))).status).toBe(200)
})
it('shows the folders of the team only from its root', async () => {
  const names = async (path: string, more: Record<string, string>, person = 'mia') => ((await api('files/list_folder', { path }, dropboxToken(person), more)).body.entries as Array<{ path_display: string }>).map(({ path_display: at }) => at)
  expect(await names('', {})).toEqual(['/Contracts', '/Meeting.paper', '/Notes.txt'])
  expect(await names('', fromTeam())).toEqual(['/Finance', '/Mia Member'])
  expect(await names('/mia member', fromTeam())).toEqual(['/Mia Member/Contracts', '/Mia Member/Meeting.paper', '/Mia Member/Notes.txt'])
  // what somebody has shared lies in the own folder of the other one
  expect(await names('/Eddie Editor', fromTeam(), 'eddie')).toEqual(['/Eddie Editor/Contracts'])
  expect((await api('files/get_metadata', { path: item(INVOICE).id }, undefined, {})).body).toMatchObject({ name: '4711.pdf', id: item(INVOICE).id })
  expect((await api('files/get_metadata', { path: item(INVOICE).id }, undefined, {})).body).not.toHaveProperty('path_display')
  expect(await api('files/list_folder', { path: '' }, undefined, { 'dropbox-api-path-root': JSON.stringify({ '.tag': 'root', root: '1' }) })).toMatchObject({ status: 422, body: { error: { '.tag': 'invalid_root', invalid_root: { root_namespace_id: space() } } } })
  expect((await api('files/list_folder', { path: '' }, undefined, { 'dropbox-api-path-root': JSON.stringify({ '.tag': 'namespace_id', namespace_id: '1' }) })).body.error).toEqual({ '.tag': 'no_permission' })
})
it('goes through a list with a cursor', async () => {
  const first = (await api('files/list_folder', { path: '/Finance/Invoices', recursive: true, limit: 2 })).body
  expect([first.entries.length, first.has_more]).toEqual([2, true])
  const second = (await api('files/list_folder/continue', { cursor: first.cursor })).body
  expect([second.entries.map(({ name }: { name: string }) => name), second.has_more]).toEqual([['4712.pdf', 'How we file invoices.txt'], false])
  expect((await api('files/list_folder/continue', { cursor: 'x.y' })).body.error_summary).toStartWith('reset/')
})
it('searches in names and in what stands in the files, also behind the newest ones', async () => {
  const names = async (query: string, options?: unknown) => ((await api('files/search_v2', { query, ...(options !== undefined && { options }) })).body.matches as Array<{ metadata: { metadata: { name: string } } }>).map((one) => one.metadata.metadata.name)
  expect(await names('northwind')).toEqual(['4712.pdf'])
  expect(await names('kunde')).toEqual(['4711.pdf', 'Kunde GmbH.txt'])
  expect(await names('invoice north', { path: '/Finance' })).toEqual(['4712.pdf'])
  expect(await names('kunde', { filename_only: true })).toEqual(['Kunde GmbH.txt'])
  await apps.do('dropbox', 'behind', { on: true })
  await apps.do('dropbox', 'put', { person: 'olivia', path: '/Finance/Northwind.txt', text: 'x' })
  expect(await names('northwind')).toEqual(['4712.pdf'])
  await apps.do('dropbox', 'behind', { on: false })
  expect(await names('northwind')).toEqual(['4712.pdf', 'Northwind.txt'])
  const { cursor } = (await api('files/search_v2', { query: 'invoice', options: { max_results: 1 } })).body
  expect((await api('files/search/continue_v2', { cursor })).body.matches).toHaveLength(1)
})
it('gives the bytes of a file, and a Paper document in another form', async () => {
  const got = await content('files/download', { path: INVOICE })
  expect(got.text).toBe('%PDF-1.7 Invoice 4711 of Kunde GmbH, 240.00 EUR')
  expect(JSON.parse(got.headers.get('dropbox-api-result')!)).toMatchObject({ name: '4711.pdf', rev: item(INVOICE).rev, size: 47, content_hash: contentHash(got.bytes) })
  expect((await ask(`${apps.at('content.dropboxapi.com')}/2/files/download`, 'GET', undefined, { ...bearer(dropboxToken('mia')), ...fromTeam(), 'dropbox-api-arg': JSON.stringify({ path: `rev:${item(INVOICE).rev}` }) })).status).toBe(200)
  const paper = { path: '/Mia Member/Meeting.paper' }
  expect((await api('files/get_metadata', paper)).body).toMatchObject({ is_downloadable: false, export_info: { export_as: 'markdown', export_options: ['markdown', 'html'] } })
  expect((await content('files/download', paper)).body.error).toEqual({ '.tag': 'unsupported_file' })
  const { text, headers } = await content('files/export', paper)
  expect([text, JSON.parse(headers.get('dropbox-api-result')!).export_metadata.name]).toEqual(['# Meeting\n\nKim wants the contract by Friday.', 'Meeting.md'])
  expect((await content('files/export', { path: INVOICE })).body.error['.tag']).toBe('non_exportable')
  expect((await content('files/export', { ...paper, export_format: 'docx' })).body.error['.tag']).toBe('invalid_export_format')
})
it('adds the sums of each 4 MB into one', () => {
  // https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/content-hash: the sum of nothing is the one of an empty text
  expect(contentHash(new Uint8Array())).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  expect(contentHash(new Uint8Array(5 * 1024 * 1024))).not.toBe(contentHash(new Uint8Array(4 * 1024 * 1024)))
})
it('takes a new file, and says what a conflict is', async () => {
  const path = '/Finance/Invoices/2026/4713 – Söhne.pdf'
  const safe = (arg: unknown) => ({ 'dropbox-api-arg': JSON.stringify(arg).replace(/[\u007f-\uffff]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`) })
  const sent = (arg: Record<string, unknown>, bytes: string) => content('files/upload', arg, bytes, undefined, safe(arg))
  const { status, body } = await sent({ path, content_hash: contentHash(Buffer.from('Invoice')) }, 'Invoice')
  expect([status, body]).toEqual([200, expect.objectContaining({ name: '4713 – Söhne.pdf', path_display: path, size: 7, server_modified: '2027-03-31T09:00:00Z' })])
  expect(body).not.toHaveProperty('.tag')
  // the same content again writes nothing and is no conflict, unless somebody wants to hear of it
  expect((await sent({ path }, 'Invoice')).body.rev).toBe(body.rev)
  expect((await sent({ path, strict_conflict: true }, 'Invoice')).body).toMatchObject({ error_summary: expect.stringMatching(/^path\/conflict\/file\/\.{0,3}$/), error: { '.tag': 'path', reason: { '.tag': 'conflict', conflict: { '.tag': 'file' } } } })
  expect((await sent({ path }, 'Another')).body.error_summary).toStartWith('path/conflict/file/')
  expect((await sent({ path, autorename: true }, 'Another')).body.name).toBe('4713 – Söhne (1).pdf')
  const changed = await sent({ path: body.id, mode: { '.tag': 'update', update: body.rev }, strict_conflict: true }, 'Invoice, changed')
  expect([changed.body.id, changed.body.rev === body.rev, item(path).versions]).toEqual([body.id, false, 2])
  expect((await sent({ path: body.id, mode: { '.tag': 'update', update: body.rev } }, 'Too late')).body.error_summary).toStartWith('path/conflict/file/')
  expect((await sent({ path: `${path}/x.txt` }, 'x')).body.error_summary).toStartWith('path/conflict/file_ancestor/')
  // folders on the way are made too
  expect((await sent({ path: '/Mia Member/New/Deep/x.txt' }, 'x')).status).toBe(200)
  expect(item('/Mia Member/New/Deep')).toBeDefined()
})
it('deletes, says what was there, and brings it back', async () => {
  const { id, rev } = item(INVOICE)
  expect((await api('files/delete_v2', { path: id, parent_rev: '0123456789' })).body.error_summary).toStartWith('path_write/conflict/file/')
  expect((await api('files/delete_v2', { path: id, parent_rev: rev })).body.metadata).toMatchObject({ '.tag': 'file', id, rev })
  expect((await api('files/get_metadata', { path: id })).body.error).toEqual({ '.tag': 'path', path: { '.tag': 'not_found' } })
  expect((await api('files/list_revisions', { path: INVOICE, limit: 1 })).body).toMatchObject({ is_deleted: true, server_deleted: '2027-03-31T09:00:00Z', entries: [{ id, rev, name: '4711.pdf' }], has_more: false })
  // the same place, asked from the folder of a person
  await api('files/delete_v2', { path: '/Notes.txt' }, undefined, {})
  expect((await api('files/list_revisions', { path: '/Mia Member/Notes.txt' })).body.entries).toHaveLength(1)
  expect((await api('files/restore', { path: INVOICE, rev: '0123456789' })).body.error['.tag']).toBe('invalid_revision')
  expect((await api('files/restore', { path: INVOICE, rev })).body).toMatchObject({ id, path_display: INVOICE })
  await api('files/delete_v2', { path: id })
  time = new Date(START.getTime() + 181 * 86_400_000)
  expect((await api('files/restore', { path: INVOICE, rev })).body.error['.tag']).toBe('invalid_revision')
  // a folder goes with all that is in it
  await api('files/delete_v2', { path: '/Mia Member/Contracts' })
  expect(item('/Mia Member/Contracts/Kunde GmbH.txt')).toBeUndefined()
})
it('gives a file to a person, tells them, and takes it back', async () => {
  const file = item('/Mia Member/Notes.txt').id
  expect((await api('sharing/add_file_member', { file, members: [mail('kim@kunde.test')], access_level: 'viewer' })).body).toEqual([{ member: mail('kim@kunde.test'), result: { '.tag': 'success', success: { '.tag': 'viewer' } } }])
  await api('sharing/add_file_member', { file, members: [mail('editor@acme.test')], access_level: { '.tag': 'editor' } })
  expect((apps.state('dropbox').mails as unknown[]).length).toBe(2)
  const { users, invitees, groups } = (await api('sharing/list_file_members', { file })).body
  expect([users.map((one: any) => [one.user.email, one.access_type['.tag'], one.is_inherited]), invitees[0].invitee, groups]).toEqual([[['editor@acme.test', 'editor', false], ['member@acme.test', 'owner', false]], mail('kim@kunde.test'), []])
  expect((await api('sharing/remove_file_member_2', { file, member: mail('kim@kunde.test') })).body['.tag']).toBe('success')
  expect((await api('sharing/remove_file_member_2', { file, member: mail('kim@kunde.test') })).body.error['.tag']).toBe('no_explicit_access')
  // what comes from a folder above says so
  const inside = (await api('sharing/list_file_members', { file: '/Mia Member/Contracts/Kunde GmbH.txt' })).body
  expect(inside.users.find((one: any) => one.user.email === 'editor@acme.test')).toMatchObject({ access_type: { '.tag': 'viewer' }, is_inherited: true })
  const first = (await api('sharing/list_file_members', { file: '/Mia Member/Contracts/Kunde GmbH.txt', limit: 1 })).body
  expect((await api('sharing/list_file_members/continue', { cursor: first.cursor })).body.users).toHaveLength(1)
})
it('shares a folder first, and then gives it to somebody', async () => {
  await apps.do('dropbox', 'folder', { path: '/Mia Member/Offers' })
  const shared = (await api('sharing/share_folder', { path: '/Mia Member/Offers' })).body
  expect(shared).toMatchObject({ '.tag': 'complete', shared_folder_id: item('/Mia Member/Offers').shared, name: 'Offers' })
  expect((await api('sharing/share_folder', { path: '/Mia Member/Offers' })).body.error).toMatchObject({ '.tag': 'bad_path', bad_path: { '.tag': 'already_shared', shared_folder_id: shared.shared_folder_id } })
  const { shared_folder_id: id } = shared
  expect(await api('sharing/add_folder_member', { shared_folder_id: id, members: [{ member: mail('editor@acme.test'), access_level: 'viewer' }] })).toMatchObject({ status: 200, body: null })
  expect((await api('files/get_metadata', { path: '/Eddie Editor/Offers' }, dropboxToken('eddie'))).body).toMatchObject({ sharing_info: { shared_folder_id: id, read_only: true } })
  const { async_job_id: job } = (await api('sharing/remove_folder_member', { shared_folder_id: id, member: mail('editor@acme.test'), leave_a_copy: false })).body
  expect((await api('sharing/check_remove_member_job_status', { async_job_id: job })).body).toEqual({ '.tag': 'complete' })
  expect((await api('files/get_metadata', { path: '/Eddie Editor/Offers' }, dropboxToken('eddie'))).status).toBe(409)
  // a large one takes its time
  await apps.do('dropbox', 'team', { slow: true })
  await apps.do('dropbox', 'folder', { path: '/Mia Member/Large' })
  const { async_job_id: long } = (await api('sharing/share_folder', { path: '/Mia Member/Large' })).body
  const states = []
  for (let time_ = 0; time_ < 3; time_++) states.push((await api('sharing/check_share_job_status', { async_job_id: long })).body['.tag'])
  expect(states).toEqual(['in_progress', 'in_progress', 'complete'])
})
it('makes one link of each person to a file, for whom they say', async () => {
  const path = '/Mia Member/Notes.txt'
  const { body } = await api('sharing/create_shared_link_with_settings', { path, settings: { audience: 'team', access: 'viewer' } })
  const { url } = body
  expect(body).toMatchObject({ '.tag': 'file', name: 'Notes.txt', url: expect.stringContaining('https://www.dropbox.com/scl/fi/'), link_permissions: { effective_audience: { '.tag': 'team' }, resolved_visibility: { '.tag': 'team_only' } } })
  expect((await api('sharing/create_shared_link_with_settings', { path, settings: { audience: 'team' } })).body.error).toMatchObject({ '.tag': 'shared_link_already_exists', shared_link_already_exists: { metadata: { url } } })
  expect((await api('sharing/create_shared_link_with_settings', { path, settings: { audience: 'public' } })).body.error).toEqual({ '.tag': 'shared_link_already_exists' })
  // without a word about it, everybody with the link can open it
  expect((await api('sharing/create_shared_link_with_settings', { path: INVOICE })).body.link_permissions.effective_audience).toEqual({ '.tag': 'public' })
  await apps.do('dropbox', 'link', { item: '/Mia Member', person: 'mia', audience: 'public' })
  const urls = async (more: Record<string, unknown>, person = 'mia') => (await api('sharing/list_shared_links', { path, ...more }, dropboxToken(person))).body.links?.length
  expect([await urls({}), await urls({ direct_only: true })]).toEqual([2, 1])
  expect((await api('sharing/modify_shared_link_settings', { url, settings: { audience: 'no_one' } })).body.link_permissions.effective_audience).toEqual({ '.tag': 'no_one' })
  expect((await api('sharing/revoke_shared_link', { url }, dropboxToken('eddie'))).body.error['.tag']).toBe('shared_link_access_denied')
  expect((await api('sharing/revoke_shared_link', { url })).body).toBeNull()
  expect((await api('sharing/revoke_shared_link', { url })).body.error['.tag']).toBe('shared_link_not_found')
  await apps.do('dropbox', 'team', { team_links: false })
  expect((await api('sharing/create_shared_link_with_settings', { path, settings: { audience: 'team' } })).body.link_permissions.effective_audience).toEqual({ '.tag': 'no_one' })
})
it('refuses what Dropbox refuses', async () => {
  const [note, contracts] = ['/Mia Member/Notes.txt', '/Mia Member/Contracts']
  const { access_token: reader } = await agreed('account_info.read files.metadata.read')
  await apps.do('dropbox', 'lock', { item: note, person: 'olivia' })
  const eddies = '/Eddie Editor/Contracts'
  expect(await notRefused([
    ['no token', () => ask(`${apps.at('api.dropboxapi.com')}/2/users/get_current_account`, 'POST'), 400, 'Must provide HTTP header "Authorization"'], ['a made-up token', () => api('users/get_current_account', null, 'x'), 401, 'invalid_access_token/'],
    ['a missing right', () => api('files/delete_v2', { path: note }, reader), 401, '"required_scope":"files.content.write"'], ['a missing right to load', () => content('files/download', { path: note }, undefined, reader), 401, '"required_scope":"files.content.read"'],
    ['a missing right to see who', () => api('sharing/list_file_members', { file: note }, reader), 401, 'sharing.read'], ['a missing right to share', () => api('sharing/add_file_member', { file: note, members: [mail('a@b.test')] }, reader), 401, 'sharing.write'],
    ['an unknown route', () => api('files/nothing', {}), 404, 'Unknown API function'], ['a route of the other host', () => api('files/download', { path: note }), 404, 'Unknown API function'], ['another method', () => ask(`${apps.at('api.dropboxapi.com')}/2/files/get_metadata`, 'GET', undefined, bearer(dropboxToken('mia'))), 405, ''],
    ['an unknown field', () => api('files/get_metadata', { path: note, fields: 'name' }), 400, "unknown field 'fields'"], ['no path', () => api('files/get_metadata', {}), 400, "missing required field 'path'"], ['the root', () => api('files/get_metadata', { path: '' }), 400, 'The root folder is unsupported'],
    ['a slash alone', () => api('files/list_folder', { path: '/' }), 400, 'as an empty string'], ['no slash', () => api('files/get_metadata', { path: 'Notes.txt' }), 400, 'did not match pattern'], ['a slash at the end', () => api('files/get_metadata', { path: `${contracts}/` }), 409, 'path/malformed_path/'],
    ['no JSON', () => api('files/get_metadata', 'x'), 400, 'could not decode input as JSON'], ['another type', () => ask(`${apps.at('api.dropboxapi.com')}/2/files/get_metadata`, 'POST', '{}', { ...bearer(dropboxToken('mia')), 'content-type': 'text/plain' }), 400, 'Bad HTTP "Content-Type" header'],
    ['a body where none goes', () => api('users/get_current_account', {}), 400, 'expected null'], ['a folder where nothing is', () => api('files/list_folder', { path: '/Nothing' }), 409, 'path/not_found/'], ['a file as a folder', () => api('files/list_folder', { path: note }), 409, 'path/not_folder/'],
    ['what the account does not see', () => api('files/get_metadata', { path: item('/Olivia Owner/Salaries').id }), 409, 'path/not_found/'], ['a folder that is there', () => api('files/create_folder_v2', { path: contracts.toUpperCase() }), 409, 'path/conflict/folder/'], ['a folder like a file', () => api('files/create_folder_v2', { path: note }), 409, 'path/conflict/file/'],
    ['a folder by the id of another', () => api('files/create_folder_v2', { path: `${item(contracts).id}/x` }), 400, 'did not match pattern'], ['a folder beside those of the team', () => api('files/create_folder_v2', { path: '/Mine' }), 409, 'path/no_write_permission/'], ['a name with a backslash', () => api('files/create_folder_v2', { path: `${contracts}/a\\b` }), 409, 'path/disallowed_name/'],
    ['a change by a reader', () => api('files/create_folder_v2', { path: `${eddies}/x` }, dropboxToken('eddie')), 409, 'path/no_write_permission/'], ['a file of a reader', () => content('files/upload', { path: `${eddies}/x.txt` }, 'x', dropboxToken('eddie')), 409, 'path/no_write_permission/'],
    ['an argument that is not ASCII', () => content('files/download', { path: '/ü' }), 400, 'could not decode input as JSON'], ['no argument', () => ask(`${apps.at('content.dropboxapi.com')}/2/files/download`, 'POST', undefined, bearer(dropboxToken('mia'))), 400, 'Must provide HTTP header "Dropbox-API-Arg"'],
    ['an upload as JSON', () => content('files/upload', { path: '/Mia Member/x' }, 'x', undefined, { 'content-type': 'application/json' }), 400, 'Bad HTTP "Content-Type" header'], ['another sum', () => content('files/upload', { path: '/Mia Member/x', content_hash: contentHash(Buffer.from('y')) }, 'x'), 409, 'content_hash_mismatch/'],
    ['a locked file', () => api('files/delete_v2', { path: note }), 409, 'path_lookup/locked/'], ['the folder of the team', () => api('files/delete_v2', { path: '/Finance' }), 409, 'path_write/team_folder/'], ['a version of a folder', () => api('files/delete_v2', { path: contracts, parent_rev: '0123456789' }), 409, 'path_write/conflict/folder/'],
    ['a file as a folder to share', () => api('sharing/share_folder', { path: note }), 409, 'bad_path/is_file/'], ['a folder as a file to share', () => api('sharing/add_file_member', { file: contracts, members: [mail('a@b.test')] }), 409, 'access_error/is_folder/'], ['somebody in a folder of the team', () => api('sharing/add_folder_member', { shared_folder_id: item('/Finance').shared, members: [{ member: mail('a@b.test') }] }), 409, 'team_folder/'],
    ['the owner of a folder', () => api('sharing/remove_folder_member', { shared_folder_id: item(contracts).shared, member: mail('member@acme.test'), leave_a_copy: false }), 409, 'folder_owner/'], ['somebody who is not there', () => api('sharing/remove_folder_member', { shared_folder_id: item(contracts).shared, member: mail('a@b.test'), leave_a_copy: false }), 409, 'member_error/not_a_member/'],
    ['a link of the team without one', () => api('sharing/create_shared_link_with_settings', { path: '/x.txt', settings: { audience: 'team' } }, dropboxToken('grace'), {}), 409, 'path/not_found/'], ['nothing to look for', () => api('files/search_v2', { query: ' ' }), 409, 'invalid_argument/'], ['too many at once', () => api('files/search_v2', { query: 'x', options: { max_results: 1001 } }), 400, 'max_results'],
  ])).toEqual([])
  expect((await api('sharing/add_file_member', { file: note, members: [mail('nobody')] })).body[0].result).toEqual({ '.tag': 'member_error', member_error: { '.tag': 'invalid_member' } })
  await apps.do('dropbox', 'put', { person: 'grace', path: '/Grace Globex Owner/x.txt', text: 'x' })
  expect((await api('sharing/create_shared_link_with_settings', { path: '/x.txt', settings: { audience: 'team' } }, dropboxToken('grace'), {})).body.error_summary).toStartWith('settings_error/not_authorized/')
})
it('holds what the administrators of the team have set', async () => {
  await apps.do('dropbox', 'team', { full: true, outside: false })
  expect((await content('files/upload', { path: '/Mia Member/x' }, 'x')).body.error_summary).toStartWith('path/insufficient_space/')
  expect((await api('sharing/add_folder_member', { shared_folder_id: item('/Mia Member/Contracts').shared, members: [{ member: mail('kim@kunde.test') }] })).body.error['.tag']).toBe('cant_share_outside_team')
  expect((await api('sharing/add_file_member', { file: '/Mia Member/Notes.txt', members: [mail('kim@kunde.test')] })).body[0].result.member_error['.tag']).toBe('no_permission')
  await apps.do('dropbox', 'busy', { times: 1 })
  const { status, headers, body } = await api('files/create_folder_v2', { path: '/Mia Member/A' })
  expect([status, headers.get('retry-after'), body.error.reason]).toEqual([429, '1', { '.tag': 'too_many_write_operations' }])
  expect((await api('files/create_folder_v2', { path: '/Mia Member/A' })).status).toBe(200)
})
it('takes only so many requests, and tells when it goes on', async () => {
  let last = await api('users/get_current_account', null)
  for (let count = 0; count < 650 && last.status === 200; count++) last = await api('users/get_current_account', null)
  expect([last.status, last.headers.get('retry-after'), last.body.error]).toEqual([429, expect.any(String), { reason: { '.tag': 'too_many_requests' }, retry_after: expect.any(Number) }])
})
