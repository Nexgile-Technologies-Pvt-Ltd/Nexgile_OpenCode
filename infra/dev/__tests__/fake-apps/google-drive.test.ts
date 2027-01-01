/** The files of the made-up Google Workspace (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/google/drive*.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { googleOf, refusal } from './google-help.ts'
import { ask, notRefused, startApp, type Got, type TestApp, type Wrong } from './help.ts'

let apps: FakeApps
let app: TestApp
let ahead = 0
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => new Date(Date.now() + ahead) })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
const { asPerson, asService, call } = googleOf(() => apps)
let mia = ''
beforeEach(async () => {
  ahead = 0
  apps.reset()
  app.seen.length = 0
  app.answers = null
  mia = await asPerson('mia', 'drive')
})
const V3 = 'www.googleapis.com/drive/v3'
const UPLOAD = 'www.googleapis.com/upload/drive/v3/files'
const FOLDER = 'application/vnd.google-apps.folder'
const SHORTCUT = 'application/vnd.google-apps.shortcut'
const ALL = 'supportsAllDrives=true'
const EVERY = `${ALL}&includeItemsFromAllDrives=true`
const get = (path: string, access = mia) => call(access, 'GET', `${V3}/${path}`)
const make = (body: Record<string, unknown>, query = '', access = mia) => call(access, 'POST', `${V3}/files${query}`, body)
const change = (id: string, body: unknown, query = '', access = mia) => call(access, 'PATCH', `${V3}/files/${id}${query}`, body)
const remove = (id: string, query = '', access = mia) => call(access, 'DELETE', `${V3}/files/${id}${query}`)
const share = (id: string, body: unknown, query = '', access = mia) => call(access, 'POST', `${V3}/files/${id}/permissions${query}`, body)
const find = async (q: string, more = '', access = mia): Promise<string[]> => {
  const got = await get(`files?q=${encodeURIComponent(q)}${more}`, access)
  if (got.status !== 200) throw new Error(got.text)
  return got.body.files.map((f: any) => f.name)
}
const order = (command: string, input: Record<string, unknown>) => apps.do('google', command, input)
const file = async (input: Record<string, unknown>): Promise<string> => (await order('file', { in: 'mia', ...input })).id
/** One request with a description and the bytes. */
const upload = (about: Record<string, unknown>, bytes: string | Uint8Array, type: string, query = '', access = mia) => {
  const body = Buffer.concat([Buffer.from(`--x\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(about)}\r\n--x\r\nContent-Type: ${type}\r\n\r\n`), Buffer.from(bytes), Buffer.from('\r\n--x--')])
  return call(access, 'POST', `${UPLOAD}?uploadType=multipart${query}`, body, { 'content-type': 'multipart/related; boundary=x' })
}

describe('a file', () => {
  it('is put into a folder, read, changed, moved, copied, trashed and deleted', async () => {
    const folder = (await make({ name: 'Invoices', mimeType: FOLDER })).body
    // Without `fields` there is only this much
    expect(folder).toEqual({ kind: 'drive#file', id: folder.id, name: 'Invoices', mimeType: FOLDER })
    const { id } = (await upload({ name: 'Rechnung ä 🧾.txt', parents: [folder.id], appProperties: { run: 'r-1' } }, 'Total 10 €', 'text/plain')).body
    const full = (await get(`files/${id}?fields=*`)).body
    expect(full).toMatchObject({ name: 'Rechnung ä 🧾.txt', mimeType: 'text/plain', parents: [folder.id], size: '12', fileExtension: 'txt', ownedByMe: true, shared: false, trashed: false, version: '1', owners: [{ emailAddress: 'member@acme.test', me: true }], capabilities: { canDownload: true, canShare: true, canAddChildren: false } })
    expect(full.md5Checksum).toBe(new Bun.CryptoHasher('md5').update('Total 10 €').digest('hex'))
    const read = await get(`files/${id}?alt=media`)
    expect([read.text, read.headers.get('content-type')]).toEqual(['Total 10 €', 'text/plain'])
    const part = await call(mia, 'GET', `${V3}/files/${id}?alt=media`, undefined, { range: 'bytes=6-7' })
    expect([part.status, part.text, part.headers.get('content-range')]).toEqual([206, '10', 'bytes 6-7/12'])
    expect((await call(mia, 'GET', `${V3}/files/${id}?alt=media`, undefined, { range: 'bytes=50-' })).status).toBe(416)
    // The mark of a run finds its file again after a crash
    expect(await find('appProperties has { key=\'run\' and value=\'r-1\' }')).toHaveLength(1)
    const written = await call(mia, 'PATCH', `${UPLOAD}/${id}?uploadType=media&fields=version,size,headRevisionId`, Buffer.from('Total 12 €!'), { 'content-type': 'text/plain' })
    expect(written.body).toMatchObject({ version: '2', size: '13' })
    expect(written.body.headRevisionId).not.toBe(full.headRevisionId)
    const archive = (await make({ name: 'Archive', mimeType: FOLDER })).body.id
    expect((await change(id, {}, `?addParents=${archive}&removeParents=${folder.id}&fields=parents`)).body).toEqual({ parents: [archive] })
    const copied = (await call(mia, 'POST', `${V3}/files/${id}/copy?fields=name,parents,appProperties`, {})).body
    expect(copied).toEqual({ name: 'Copy of Rechnung ä 🧾.txt', parents: [archive], appProperties: { run: 'r-1' } })
    await change(id, { appProperties: { run: null, seen: 'yes' }, trashed: true })
    expect((await get(`files/${id}?fields=trashed,explicitlyTrashed,appProperties`)).body).toEqual({ trashed: true, explicitlyTrashed: true, appProperties: { seen: 'yes' } })
    // A list has what is in the trash too, unless the search says no
    expect(await find('mimeType = \'text/plain\'')).toHaveLength(2)
    expect(await find('mimeType = \'text/plain\' and trashed = false')).toHaveLength(1)
    // What is in a trashed folder is in the trash as well
    await change(archive, { trashed: true })
    expect(await find('mimeType = \'text/plain\' and trashed = false')).toHaveLength(0)
    expect((await remove(id)).status).toBe(204)
    expect(await refusal(get(`files/${id}`))).toEqual([404, 'notFound'])
    expect((await get('files/root?fields=id,name')).body.name).toBe('My Drive')
  })

  it('may have the name of another one in the same folder', async () => {
    await upload({ name: 'a.txt' }, '1', 'text/plain')
    await upload({ name: 'a.txt' }, '2', 'text/plain')
    expect(await find('name = \'a.txt\' and \'root\' in parents')).toEqual(['a.txt', 'a.txt'])
  })

  it('is made once with an id that was asked for before', async () => {
    const { ids } = (await get('files/generateIds?count=2')).body
    expect(ids).toHaveLength(2)
    expect((await upload({ id: ids[0], name: 'a.txt' }, '1', 'text/plain')).body.id).toBe(ids[0])
    expect(await refusal(upload({ id: ids[0], name: 'a.txt' }, '1', 'text/plain'))).toEqual([409, 'fileIdInUse'])
    await remove(ids[0])
    expect(await refusal(upload({ id: ids[0], name: 'a.txt' }, '1', 'text/plain'))).toEqual([409, 'fileIdInUse'])
    expect(await refusal(make({ id: ids[1], name: 'x', mimeType: 'application/vnd.google-apps.document' }))).toEqual([400, 'invalidArgument'])
    expect(await refusal(make({ id: 'mine', name: 'x' }))).toEqual([400, 'invalidArgument'])
  })

  it('refuses fields that nobody writes and names that are not there', async () => {
    const id = await file({ name: 'a.txt' })
    expect(await refusal(change(id, { parents: ['x'] }))).toEqual([403, 'fieldNotWritable'])
    expect(await refusal(change(id, { size: '1' }))).toEqual([403, 'fieldNotWritable'])
    expect(await refusal(change(id, { mimeType: 'text/csv' }))).toEqual([403, 'fieldNotWritable'])
    expect(await refusal(change(id, { title: 'v2' }))).toEqual([400, 'invalidArgument'])
    expect(await refusal(change(id, { properties: { a: 'x'.repeat(124) } }))).toEqual([400, 'propertyTooLong'])
    expect(await refusal(get(`files/${id}?fields=title`))).toEqual([400, 'invalidParameter'])
    expect(await refusal(get('files?fields=files(id,canAddChildren)'))).toEqual([400, 'invalidParameter'])
    expect((await get('files?fields=files(id,capabilities/canAddChildren)')).body.files[0].capabilities).toEqual({ canAddChildren: false })
    expect(await refusal(get('about'))).toEqual([400, 'required'])
    expect((await get('about?fields=user,canCreateDrives')).body).toMatchObject({ user: { emailAddress: 'member@acme.test' }, canCreateDrives: true })
  })

  it('larger than 5 MB takes a resumable upload', async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1)
    expect(await refusal(upload({ name: 'a.bin' }, big, 'application/octet-stream'))).toEqual([413, 'uploadTooLarge'])
    const started = await call(mia, 'POST', `${UPLOAD}?uploadType=resumable&fields=size`, { name: 'a.bin' }, { 'x-upload-content-type': 'application/octet-stream', 'x-upload-content-length': String(big.byteLength) })
    const done = await ask(started.headers.get('location')!, 'PUT', big)
    expect(done.body).toEqual({ size: String(big.byteLength) })
  })

  it('has one folder, and not itself', async () => {
    const [a, b] = [(await make({ name: 'a', mimeType: FOLDER })).body.id, (await make({ name: 'b', mimeType: FOLDER })).body.id]
    const id = await file({ name: 'a.txt', in: 'mia/a' })
    expect(await refusal(change(id, {}, `?addParents=${b}`))).toEqual([403, 'cannotAddParent'])
    expect(await refusal(change(id, {}, `?removeParents=${a}`))).toEqual([403, 'cannotAddParent'])
    await change(b, {}, `?addParents=${a}&removeParents=root`)
    expect(await refusal(change(a, {}, `?addParents=${b}&removeParents=root`))).toEqual([400, 'invalidArgument'])
    expect(await refusal(make({ name: 'x', parents: [id] }))).toEqual([403, 'parentNotAFolder'])
    expect(await refusal(make({ name: 'x', parents: ['nothing'] }))).toEqual([404, 'notFound'])
    let last = 'root'
    for (let i = 0; i < 99; i++) last = (await make({ name: `${i}`, mimeType: FOLDER, parents: [last] })).body.id
    expect((await make({ name: 'deep', mimeType: FOLDER, parents: [last] })).status).toBe(200)
    const deepest = (await get('files?q=name=\'deep\'')).body.files[0].id
    expect(await refusal(make({ name: 'deeper', parents: [deepest] }))).toEqual([403, 'myDriveHierarchyDepthLimitExceeded'])
  })

  it('may lie nowhere, may be harmful, and may forbid copies', async () => {
    const lost = await file({ name: 'lost.txt', nowhere: true })
    expect((await get(`files/${lost}?fields=parents,name`)).body).toEqual({ name: 'lost.txt' })
    expect(await find('name = \'lost.txt\'')).toEqual(['lost.txt'])
    const bad = await file({ name: 'bad.exe', text: 'x', abusive: true })
    expect(await refusal(get(`files/${bad}?alt=media`))).toEqual([403, 'cannotDownloadAbusiveFile'])
    expect((await get(`files/${bad}?alt=media&acknowledgeAbuse=true`)).text).toBe('x')
    const kept = await file({ in: 'eddie', name: 'kept.txt', text: 'x' })
    await order('share_file', { file: kept, with: 'mia' })
    await change(kept, { copyRequiresWriterPermission: true }, '', await asPerson('eddie', 'drive'))
    expect(await refusal(get(`files/${kept}?alt=media`))).toEqual([403, 'cannotDownloadFile'])
    expect(await refusal(call(mia, 'POST', `${V3}/files/${kept}/copy`, {}))).toEqual([403, 'cannotCopyFile'])
  })

  it('may be a shortcut, which has no content and leads nowhere when its target is gone', async () => {
    const target = await file({ in: 'eddie', name: 'plan.txt', text: 'x' })
    expect(await refusal(make({ name: 'x', mimeType: SHORTCUT, shortcutDetails: { targetId: target } }))).toEqual([404, 'notFound'])
    await order('share_file', { file: target, with: 'mia' })
    const { id } = (await make({ mimeType: SHORTCUT, shortcutDetails: { targetId: target } })).body
    const seen = () => get(`files/${id}?fields=name,shortcutDetails`)
    expect((await seen()).body).toEqual({ name: 'plan.txt', shortcutDetails: { targetId: target, targetMimeType: 'text/plain' } })
    expect(await find(`shortcutDetails.targetId = '${target}'`)).toEqual(['plan.txt'])
    expect(await refusal(get(`files/${id}?alt=media`))).toEqual([403, 'fileNotDownloadable'])
    expect(await refusal(share(id, { type: 'user', role: 'reader', emailAddress: 'viewer@acme.test' }))).toEqual([400, 'invalidSharingRequest'])
    await order('share_file', { file: target, with: 'mia', role: 'none' })
    expect((await seen()).body.shortcutDetails.targetId).toBe(target)
    expect(await refusal(get(`files/${target}`))).toEqual([404, 'notFound'])
    expect(await refusal(make({ name: 'x', mimeType: SHORTCUT }))).toEqual([400, 'shortcutTargetInvalid'])
  })
})

describe('a search', () => {
  it('finds the beginning of words in names, and whole words in texts', async () => {
    await file({ name: 'HelloWorld report_2026.txt', text: 'The invoices of Hello_there world' })
    expect(await find('name contains \'hello\'')).toHaveLength(1)
    expect(await find('name contains \'world\'')).toHaveLength(0)
    expect(await find('name contains \'rep\'')).toHaveLength(1)
    expect(await find('fullText contains \'invoices\'')).toHaveLength(1)
    expect(await find('fullText contains \'invoice\'')).toHaveLength(0)
    expect(await find('fullText contains \'"hello there"\'')).toHaveLength(1)
    expect(await find('fullText contains \'"hello world"\'')).toHaveLength(0)
  })

  it('goes from the left to the right, with brackets and quotes', async () => {
    await file({ name: 'Mia\'s plan.txt' })
    await file({ name: 'b.pdf' })
    await file({ name: 'c', type: 'folder' })
    expect(await find('name = \'Mia\\\'s plan.txt\'')).toHaveLength(1)
    expect(await find('mimeType = \'text/plain\' or mimeType = \'application/pdf\' and name contains \'b\'')).toEqual(['b.pdf'])
    expect((await find('mimeType = \'text/plain\' or (mimeType = \'application/pdf\' and name contains \'b\')', '&orderBy=name'))).toEqual(['b.pdf', 'Mia\'s plan.txt'])
    expect(await find('not mimeType contains \'application\'')).toEqual(['Mia\'s plan.txt'])
    expect(await find('\'me\' in owners and modifiedTime > \'2020-01-01T00:00:00\'', '&orderBy=folder,name desc')).toEqual(['c', 'Mia\'s plan.txt', 'b.pdf'])
    for (const q of ['name = \'Mia\'s\'', 'title = \'x\'', 'name > \'x\'', 'name = x', 'modifiedTime > \'yesterday\'', 'trashed = \'no\'', '(name = \'x\'', 'name = \'x\' name = \'y\'']) expect(await refusal(get(`files?q=${encodeURIComponent(q)}`))).toEqual([400, 'invalid'])
    expect(await refusal(get('files?q=fullText%20contains%20\'x\'&orderBy=name'))).toEqual([400, 'badRequest'])
    expect(await refusal(get('files?orderBy=title'))).toEqual([400, 'invalid'])
  })

  it('comes in pages of at most 1,000', async () => {
    for (let i = 0; i < 1001; i++) await file({ name: `${i}.txt` })
    expect((await get('files')).body.files).toHaveLength(100)
    const first = (await get('files?pageSize=5000')).body
    expect(first.files).toHaveLength(1000)
    expect((await get(`files?pageSize=5000&pageToken=${first.nextPageToken}`)).body).toMatchObject({ kind: 'drive#fileList', incompleteSearch: false, files: [{ kind: 'drive#file' }] })
    expect(await refusal(get('files?pageToken=x'))).toEqual([400, 'invalidArgument'])
  })
})

describe('sharing', () => {
  it('gives one right after the other, with a mail or without', async () => {
    const id = await file({ name: 'plan.txt', text: 'x' })
    const eddie = await asPerson('eddie', 'drive')
    expect(await refusal(get(`files/${id}`, eddie))).toEqual([404, 'notFound'])
    const given = (await share(id, { type: 'user', role: 'reader', emailAddress: 'editor@acme.test' }, '?emailMessage=Please%20read')).body
    expect(given).toEqual({ kind: 'drive#permission', id: given.id, type: 'user', role: 'reader' })
    expect(apps.state('google').mailboxes.eddie.messages[0]).toMatchObject({ subject: expect.stringContaining('plan.txt') })
    expect(await find('sharedWithMe', '', eddie)).toEqual(['plan.txt'])
    // The folder of the other person is not named
    expect((await get(`files/${id}?fields=parents,ownedByMe,owners(emailAddress)`, eddie)).body).toEqual({ ownedByMe: false, owners: [{ emailAddress: 'member@acme.test' }] })
    expect(await refusal(change(id, { name: 'x' }, '', eddie))).toEqual([403, 'insufficientFilePermissions'])
    // Once more is no second right, and changes it
    expect((await share(id, { type: 'user', role: 'writer', emailAddress: 'editor@acme.test' }, '?sendNotificationEmail=false')).body.id).toBe(given.id)
    expect(apps.state('google').drive_mails).toHaveLength(1)
    expect((await get(`files/${id}/permissions?fields=permissions(emailAddress,role,deleted)`)).body.permissions).toEqual([{ emailAddress: 'member@acme.test', role: 'owner', deleted: false }, { emailAddress: 'editor@acme.test', role: 'writer', deleted: false }])
    expect((await change(id, { name: 'y' }, '', eddie)).body.name).toBe('y')
    // Whoever may write does not own it
    expect(await refusal(change(id, { trashed: true }, '', eddie))).toEqual([403, 'insufficientFilePermissions'])
    expect(await refusal(remove(id, '', eddie))).toEqual([403, 'insufficientFilePermissions'])
    expect((await call(mia, 'PATCH', `${V3}/files/${id}/permissions/${given.id}?fields=role`, { role: 'commenter' })).body).toEqual({ role: 'commenter' })
    expect((await call(mia, 'DELETE', `${V3}/files/${id}/permissions/${given.id}`)).status).toBe(204)
    expect(await refusal(get(`files/${id}`, eddie))).toEqual([404, 'notFound'])
    expect(await refusal(call(mia, 'DELETE', `${V3}/files/${id}/permissions/${given.id}`))).toEqual([404, 'notFound'])
  })

  it('goes down from a folder, to a group, a domain, everybody with the link, and for a time', async () => {
    const folder = await file({ name: 'Team', type: 'folder' })
    const id = await file({ in: 'mia/Team', name: 'a.txt', text: 'x' })
    await share(folder, { type: 'group', role: 'writer', emailAddress: 'accounting@fabrikam.test' })
    const eddie = await asPerson('eddie', 'drive')
    expect(await find('mimeType = \'text/plain\'', '', eddie)).toEqual(['a.txt'])
    const inherited = (await get(`files/${id}/permissions`)).body.permissions.find((p: any) => p.type === 'group').id
    expect(await refusal(call(mia, 'PATCH', `${V3}/files/${id}/permissions/${inherited}`, { role: 'reader' }))).toEqual([403, 'cannotModifyInheritedPermission'])
    expect(await refusal(call(mia, 'DELETE', `${V3}/files/${id}/permissions/${inherited}`))).toEqual([403, 'cannotModifyInheritedPermission'])
    // Eddie puts something into Mia's folder: it is his, and she may change it
    const his = (await upload({ name: 'b.txt', parents: [folder] }, 'x', 'text/plain', '', eddie)).body.id
    expect((await get(`files/${his}?fields=ownedByMe,owners(emailAddress),capabilities(canEdit,canTrash)`)).body).toEqual({ ownedByMe: false, owners: [{ emailAddress: 'editor@acme.test' }], capabilities: { canEdit: true, canTrash: false } })
    // She deletes the folder: his file lies nowhere then
    await remove(folder)
    expect((await get(`files/${his}?fields=name,parents`, eddie)).body).toEqual({ name: 'b.txt' })

    const plan = await file({ name: 'plan.txt', text: 'x' })
    const victor = await asPerson('victor', 'drive')
    expect(await refusal(share(plan, { type: 'domain', role: 'reader', domain: 'acme.test' }, '?sendNotificationEmail=true'))).toEqual([403, 'sendNotificationEmail'])
    expect(await refusal(share(plan, { type: 'user', role: 'reader', emailAddress: 'viewer@acme.test' }, '?sendNotificationEmail=false&emailMessage=x'))).toEqual([403, 'emailMessage'])
    await share(plan, { type: 'domain', role: 'reader', domain: 'acme.test' })
    // With the link, but no search finds it
    expect((await get(`files/${plan}`, victor)).status).toBe(200)
    expect(await find('name = \'plan.txt\'', '', victor)).toEqual([])
    expect(await find('visibility = \'domainWithLink\'')).toEqual(['plan.txt'])
    expect(await find('name = \'plan.txt\'', '&corpora=domain', victor)).toEqual(['plan.txt'])
    await order('change_file', { file: plan, by: 'victor', opened: true })
    expect(await find('name = \'plan.txt\'', '', victor)).toEqual(['plan.txt'])
    const open = await file({ name: 'open.txt', text: 'x' })
    await share(open, { type: 'anyone', role: 'reader' })
    expect((await get(`files/${open}?fields=permissionIds`, eddie)).body.permissionIds).toContain('anyoneWithLink')
    const soon = new Date(Date.now() + 3_600_000).toISOString()
    const short = await file({ name: 'short.txt', text: 'x' })
    await share(short, { type: 'user', role: 'reader', emailAddress: 'viewer@acme.test', expirationTime: soon })
    expect((await get(`files/${short}`, victor)).status).toBe(200)
    expect(await refusal(share(short, { type: 'anyone', role: 'reader', expirationTime: soon }))).toEqual([403, 'invalidExpirationTime'])
    ahead = 3_700_000
    expect(await refusal(get(`files/${short}`, await asPerson('victor', 'drive')))).toEqual([404, 'notFound'])
  })

  it('is refused by the administrator, for an address without an account, and when the mail fails', async () => {
    const id = await file({ name: 'plan.txt', text: 'x' })
    const otto = { type: 'user', role: 'reader', emailAddress: 'otto@northwind.test' }
    expect(await refusal(share(id, { ...otto, emailAddress: 'nobody@elsewhere.test' }, '?sendNotificationEmail=false'))).toEqual([400, 'invalidSharingRequest'])
    await order('drive_policy', { outside: false })
    for (const body of [otto, { type: 'anyone', role: 'reader' }, { type: 'domain', role: 'reader', domain: 'northwind.test' }]) expect(await refusal(share(id, body))).toEqual([400, 'invalidSharingRequest'])
    await order('drive_policy', { outside: true, mails: false })
    // The answer is an error, and the file is shared all the same
    const got = await share(id, otto)
    expect([got.status, got.body.error.message]).toEqual([400, 'Bad Request. User message: "Sorry, the items were successfully shared but emails could not be sent to otto@northwind.test."'])
    expect((await get(`files/${id}/permissions`)).body.permissions).toHaveLength(2)
    expect(await refusal(share(id, { role: 'reader' }))).toEqual([400, 'required'])
    expect(await refusal(share(id, { type: 'user', emailAddress: 'viewer@acme.test' }))).toEqual([400, 'required'])
    expect(await refusal(share(id, { type: 'user', role: 'editor', emailAddress: 'viewer@acme.test' }))).toEqual([400, 'invalid'])
    expect(await refusal(share(id, { type: 'user', role: 'reader', emailAddress: 'accounting@fabrikam.test' }))).toEqual([400, 'invalid'])
  })

  it('hands a file over only when the call says so', async () => {
    const id = await file({ name: 'plan.txt', text: 'x' })
    const eddie = { type: 'user', role: 'owner', emailAddress: 'editor@acme.test' }
    expect(await refusal(share(id, eddie))).toEqual([403, 'forbidden'])
    expect((await share(id, eddie, '?transferOwnership=true&fields=role')).body).toEqual({ role: 'owner' })
    expect((await get(`files/${id}?fields=ownedByMe,owners(emailAddress)`)).body).toEqual({ ownedByMe: false, owners: [{ emailAddress: 'editor@acme.test' }] })
    // The owner leaves: the file stays, and its owner has neither a name nor an address
    await order('leave', { person: 'eddie' })
    expect((await get(`files/${id}/permissions?fields=permissions(role,deleted,emailAddress)`)).body.permissions).toContainEqual({ role: 'owner', deleted: true })
  })
})

describe('shared drives', () => {
  let finance = ''
  let report = ''
  beforeEach(async () => {
    finance = (await order('shared_drive', { name: 'Finance', by: 'adam', members: { mia: 'writer', eddie: 'fileOrganizer', victor: 'reader' } })).id
    report = await file({ in: 'Finance/2026', name: 'report.txt', text: 'x', by: 'adam' })
  })

  it('are only there for a call that knows them', async () => {
    expect(await refusal(get(`files/${report}`))).toEqual([404, 'notFound'])
    expect(await refusal(change(report, { name: 'x' }))).toEqual([404, 'notFound'])
    const seen = (await get(`files/${report}?${ALL}&fields=*`)).body
    expect(seen).toMatchObject({ driveId: finance, capabilities: { canEdit: true, canTrash: false, canDelete: false } })
    // It belongs to nobody
    expect([seen.owners, seen.ownedByMe, seen.shared, seen.permissions]).toEqual([undefined, undefined, undefined, undefined])
    expect(await find('name = \'report.txt\'')).toEqual([])
    // Mia is a member, but never opened it
    expect(await find('name = \'report.txt\'', `&${EVERY}`)).toEqual([])
    expect(await find('name = \'report.txt\'', `&${EVERY}&corpora=allDrives`)).toEqual(['report.txt'])
    expect(await find('name = \'report.txt\'', `&${EVERY}&corpora=drive&driveId=${finance}`)).toEqual(['report.txt'])
    expect(await refusal(get('files?corpora=drive'))).toEqual([400, 'invalid'])
    expect(await refusal(get('files?includeItemsFromAllDrives=true'))).toEqual([400, 'invalid'])
    expect(await refusal(get(`files?${EVERY}&corpora=drive&driveId=nothing`))).toEqual([404, 'notFound'])
    await order('drive_policy', { incomplete: true })
    expect((await get(`files?${EVERY}&corpora=allDrives`)).body.incompleteSearch).toBe(true)
    expect((await get('drives')).body.drives).toEqual([{ kind: 'drive#drive', id: finance, name: 'Finance' }])
    expect((await get('drives', await asPerson('grace', 'drive'))).body.drives).toEqual([])
    expect(await refusal(get(`drives/${finance}`, await asPerson('grace', 'drive')))).toEqual([404, 'notFound'])
  })

  it('let each role do its part', async () => {
    const [victor, eddie, adam] = [await asPerson('victor', 'drive'), await asPerson('eddie', 'drive'), await asPerson('adam', 'drive')]
    const folder = (await get(`files/${report}?${ALL}&fields=parents`)).body.parents[0]
    expect(await refusal(make({ name: 'x', parents: [finance] }, `?${ALL}`, victor))).toEqual([403, 'insufficientParentPermissions'])
    const mine = (await upload({ name: 'mine.txt', parents: [finance] }, 'x', 'text/plain', `&${ALL}`)).body.id
    expect(await refusal(change(mine, { trashed: true }, `?${ALL}`))).toEqual([403, 'insufficientFilePermissions'])
    expect(await refusal(change(mine, {}, `?${ALL}&addParents=${folder}&removeParents=${finance}`))).toEqual([403, 'insufficientFilePermissions'])
    expect(await refusal(change(mine, {}, `?${ALL}&addParents=${folder}`, eddie))).toEqual([403, 'teamDrivesParentLimit'])
    expect((await change(mine, {}, `?${ALL}&addParents=${folder}&removeParents=${finance}`, eddie)).status).toBe(200)
    expect((await change(mine, { trashed: true }, `?${ALL}`, eddie)).status).toBe(200)
    expect(await refusal(remove(mine, `?${ALL}`, eddie))).toEqual([403, 'insufficientFilePermissions'])
    expect((await remove(mine, `?${ALL}`, adam)).status).toBe(204)
    const right = (await get(`files/${report}/permissions?${ALL}&fields=permissions(id,role,permissionDetails)`)).body.permissions.find((p: any) => p.role === 'reader')
    expect(right.permissionDetails).toEqual([{ permissionType: 'member', role: 'reader', inherited: true, inheritedFrom: finance }])
    expect(await refusal(call(adam, 'DELETE', `${V3}/files/${report}/permissions/${right.id}?${ALL}`))).toEqual([403, 'cannotModifyInheritedTeamDrivePermission'])
    expect(await refusal(share(report, { type: 'user', role: 'owner', emailAddress: 'viewer@acme.test' }, `?${ALL}&transferOwnership=true`))).toEqual([403, 'ownerOnTeamDriveItemNotSupported'])
    expect(await refusal(share(folder, { type: 'user', role: 'reader', emailAddress: 'owner@acme.test' }, `?${ALL}`))).toEqual([403, 'insufficientFilePermissions'])
    expect((await share(folder, { type: 'user', role: 'reader', emailAddress: 'owner@acme.test' }, `?${ALL}`, adam)).status).toBe(200)
  })

  it('take files in, but no folders, and give them back only to an organizer', async () => {
    const mine = await file({ name: 'mine.txt', text: 'x' })
    const into = `?${ALL}&addParents=${finance}&removeParents=root`
    expect(await refusal(change(await file({ name: 'f', type: 'folder' }), {}, into))).toEqual([403, 'teamDrivesFolderMoveInNotSupported'])
    const graces = await file({ in: 'grace/Shared', name: 'grace.txt', text: 'x' })
    await order('share_file', { file: 'Shared', with: 'mia', role: 'writer' })
    const shared = (await get(`files/${graces}?fields=parents`)).body.parents[0]
    expect(await refusal(change(graces, {}, `?${ALL}&addParents=${finance}&removeParents=${shared}`))).toEqual([403, 'fileOwnerNotMemberOfTeamDrive'])
    expect((await change(mine, {}, `${into}&fields=driveId,owners`)).body).toEqual({ driveId: finance })
    expect(await refusal(change(mine, {}, `?${ALL}&addParents=root&removeParents=${finance}`))).toEqual([403, 'insufficientFilePermissions'])
  })

  it('are where the service account puts its files', async () => {
    const service = await asService(null, 'drive')
    expect(await refusal(upload({ name: 'a.txt' }, 'x', 'text/plain', '', service))).toEqual([403, 'storageQuotaExceeded'])
    expect(await refusal(upload({ name: 'a.txt', parents: [finance] }, 'x', 'text/plain', `&${ALL}`, service))).toEqual([404, 'notFound'])
    await order('share_file', { file: 'Finance', with: 'nexgile-agents@fabrikam-agents.iam.gserviceaccount.com', role: 'writer' })
    expect((await upload({ name: 'a.txt', parents: [finance] }, 'x', 'text/plain', `&${ALL}`, service)).status).toBe(200)
    expect((await get('about?fields=storageQuota', service)).body.storageQuota.limit).toBe('0')
    // In the name of a person it is their file
    expect((await upload({ name: 'a.txt' }, 'x', 'text/plain', '&fields=owners(emailAddress)', await asService('member@acme.test', 'drive'))).body.owners[0].emailAddress).toBe('member@acme.test')
  })

  it('are made once, keep their rules, and are deleted when they are empty', async () => {
    const create = () => call(mia, 'POST', `${V3}/drives?requestId=r-1`, { name: 'Projects' })
    const { id } = (await create()).body
    expect(await refusal(create())).toEqual([409, 'duplicate'])
    expect(await refusal(call(mia, 'POST', `${V3}/drives`, { name: 'Projects' }))).toEqual([400, 'required'])
    const kept = (await make({ name: 'x', parents: [id] }, `?${ALL}`)).body.id
    await call(mia, 'PATCH', `${V3}/drives/${id}`, { restrictions: { domainUsersOnly: true } })
    expect(await refusal(share(kept, { type: 'user', role: 'reader', emailAddress: 'otto@northwind.test' }, `?${ALL}`))).toEqual([403, 'teamDriveDomainUsersOnlyRestriction'])
    await call(mia, 'PATCH', `${V3}/drives/${id}`, { restrictions: { domainUsersOnly: false, driveMembersOnly: true } })
    expect(await refusal(share(kept, { type: 'user', role: 'reader', emailAddress: 'viewer@acme.test' }, `?${ALL}`))).toEqual([403, 'teamDriveTeamMembersOnlyRestriction'])
    expect(await refusal(call(mia, 'DELETE', `${V3}/drives/${id}`))).toEqual([403, 'forbidden'])
    await remove(kept, `?${ALL}`)
    expect((await call(mia, 'DELETE', `${V3}/drives/${id}`)).status).toBe(204)
    expect(await refusal(call(mia, 'PATCH', `${V3}/drives/${finance}`, { name: 'x' }))).toEqual([403, 'insufficientFilePermissions'])
  })
})

describe('what changed', () => {
  const token = async (more = '') => (await get(`changes/startPageToken${more}`)).body.startPageToken
  const news = async (from: string, more = '') => (await get(`changes?pageToken=${from}${more}`)).body
  const brief = (got: any) => got.changes.map((c: any) => [c.file?.name ?? c.drive?.name ?? c.fileId ?? c.driveId, c.removed])

  it('is said once for each file, with what is gone, and shared drives have a list of their own', async () => {
    const start = await token()
    const a = await file({ name: 'a.txt', text: 'x' })
    await order('change_file', { file: a, text: 'y' })
    const b = await file({ in: 'eddie', name: 'b.txt', text: 'x' })
    expect(brief(await news(start))).toEqual([['a.txt', false]])
    await order('share_file', { file: b, with: 'mia' })
    const first = await news(start, '&pageSize=1')
    expect([brief(first), first.newStartPageToken]).toEqual([[['a.txt', false]], undefined])
    const second = await news(first.nextPageToken)
    expect(brief(second)).toEqual([['b.txt', false]])
    // Taken away looks the same as deleted
    await order('share_file', { file: b, with: 'mia', role: 'none' })
    await order('change_file', { file: a, delete: true })
    const third = await news(second.newStartPageToken)
    expect(brief(third)).toEqual([[b, true], [a, true]])
    expect(brief(await news(second.newStartPageToken, '&includeRemoved=false'))).toEqual([])
    expect(brief(await news(third.newStartPageToken))).toEqual([])

    const drive = (await order('shared_drive', { name: 'Finance', members: { eddie: 'reader' } })).id
    const inside = await token(`?driveId=${drive}&${ALL}`)
    const c = await file({ in: 'Finance', name: 'c.txt', text: 'x' })
    // The own list tells that the drive is there, and nothing of what happens in it
    expect(brief(await news(third.newStartPageToken))).toEqual([])
    expect(brief(await news(third.newStartPageToken, `&${EVERY}`))).toEqual([['Finance', false]])
    expect(brief(await news(inside, `&driveId=${drive}&${EVERY}`))).toEqual([['c.txt', false]])
    await order('change_file', { file: c, delete: true })
    expect(brief(await news(inside, `&driveId=${drive}&${EVERY}`))).toEqual([[c, true]])
    expect(await refusal(get('changes?pageToken=soon'))).toEqual([400, 'invalid'])
    expect(await refusal(get('changes?pageToken=999999'))).toEqual([400, 'invalid'])
    expect(await refusal(get('changes'))).toEqual([400, 'required'])
  })

  it('is announced on a channel for a file or for everything', async () => {
    const id = await file({ name: 'a.txt', text: 'x' })
    const body = (name: string) => ({ id: name, type: 'web_hook', address: `${app.url}/drive`, token: 'made-up' })
    const one = (await call(mia, 'POST', `${V3}/files/${id}/watch`, body('one'))).body
    // A file is watched for an hour, or a day at most; everything for a week
    expect(Number(one.expiration) - Date.now()).toBeWithin(3_500_000, 3_600_001)
    const all = (await call(mia, 'POST', `${V3}/changes/watch?pageToken=${await token()}`, { ...body('all'), expiration: Date.now() + 30 * 86_400_000 })).body
    expect(Number(all.expiration) - Date.now()).toBeWithin(6.9 * 86_400_000, 7 * 86_400_000 + 1)
    await apps.settle()
    app.seen.length = 0
    await order('change_file', { file: id, text: 'y' })
    await apps.settle()
    const heads = () => app.seen.map(s => ['x-goog-channel-id', 'x-goog-resource-state', 'x-goog-changed'].map(h => s.headers.get(h)))
    expect(heads().toSorted()).toEqual([['all', 'change', null], ['one', 'update', 'content']])
    app.seen.length = 0
    await order('change_file', { file: id, trash: true })
    await apps.settle()
    expect(heads().toSorted()).toEqual([['all', 'change', null], ['one', 'trash', null]])
    expect((await call(mia, 'POST', `${V3}/channels/stop`, { id: 'one', resourceId: one.resourceId })).status).toBe(204)
  })
})

describe('rights and limits', () => {
  it('drive.file reaches only what the app made, or what a person opened with it', async () => {
    const app1 = await asPerson('mia', 'drive.file')
    const theirs = await file({ name: 'theirs.txt', text: 'x' })
    const { id } = (await upload({ name: 'ours.txt' }, 'x', 'text/plain', '', app1)).body
    expect(await find('', '', app1)).toEqual(['ours.txt'])
    expect((await get(`files/${id}?alt=media`, app1)).text).toBe('x')
    expect(await refusal(get(`files/${theirs}`, app1))).toEqual([404, 'notFound'])
    expect(await refusal(change(theirs, { name: 'x' }, '', app1))).toEqual([403, 'appNotAuthorizedToFile'])
    await order('change_file', { file: theirs, for_the_app: true })
    expect((await get(`files/${theirs}`, app1)).status).toBe(200)
  })

  it('the names of files are not their content', async () => {
    const id = await file({ name: 'a.txt', text: 'x' })
    const names = await asPerson('mia', 'drive.metadata.readonly')
    expect((await get(`files/${id}`, names)).status).toBe(200)
    expect(await refusal(get(`files/${id}?alt=media`, names))).toEqual([403, 'insufficientPermissions'])
    expect(await refusal(change(id, { name: 'x' }, '', await asPerson('mia', 'drive.readonly')))).toEqual([403, 'insufficientPermissions'])
  })

  it('a minute has 325,000 units, and other refusals are ordered', async () => {
    const id = await file({ name: 'a.txt', text: 'x' })
    const answers = []
    for (let i = 0; i < 17; i++) answers.push(...await Promise.all(Array.from({ length: 100 }, () => get(`files/${id}?alt=media`))))
    const no = answers.filter(a => a.status !== 200)
    expect(no.length).toBeWithin(1, 76)
    expect([no[0]!.status, no[0]!.body.error.errors[0].reason]).toEqual([403, 'userRateLimitExceeded'])
    apps.reset()
    mia = await asPerson('mia', 'drive')
    for (const [reason, status] of [['domainPolicy', 403], ['dailyLimitExceeded', 403], ['rateLimitExceeded', 429], ['storageQuotaExceeded', 403], ['activeItemCreationLimitExceeded', 403], ['numChildrenInNonRootLimitExceeded', 403], ['teamDriveFileLimitExceeded', 403]] as const) {
      await order('drive_refuses', { reason })
      expect(await refusal(make({ name: 'x' }))).toEqual([status, reason])
    }
    const x = (await make({ name: 'x' })).body.id
    await order('drive_refuses', { reason: 'sharingRateLimitExceeded', times: 2 })
    expect((await get(`files/${x}`)).status).toBe(200)
    for (let i = 0; i < 2; i++) expect(await refusal(share(x, { type: 'anyone', role: 'reader' }))).toEqual([403, 'sharingRateLimitExceeded'])
    expect((await share(x, { type: 'anyone', role: 'reader' })).status).toBe(200)
  })
})

describe('what is wrong in a call', () => {
  const text = (body: string, type = 'text/plain') => ({ body: Buffer.from(body), headers: { 'content-type': type } })
  const row = (what: string, body: Record<string, unknown>, says: string, query = '', status = 400): Wrong => [what, () => make({ name: 'x', ...body }, query), status, says]

  it('is named for a file', async () => {
    const id = await file({ name: 'a.txt', text: 'a' })
    const doc = await file({ name: 'Offer', type: 'document', text: 'Dear customer' })
    const link = (await make({ name: 'Link', mimeType: SHORTCUT, shortcutDetails: { targetId: id } })).body.id
    const root = (await get('files/root?fields=id')).body.id
    const folder = (await make({ name: 'F', mimeType: FOLDER })).body.id
    const other = (await make({ name: 'G', mimeType: FOLDER })).body.id
    const media = (file: string) => () => call(mia, 'PATCH', `${UPLOAD}/${file}?uploadType=media`, text('x').body, text('x').headers)
    expect(await notRefused([
      row('a name that is a number', { name: 7 }, 'file.name'),
      row('a flag that is a text', { starred: 'yes' }, 'file.starred'),
      row('marks that are a text', { appProperties: 'run' }, 'file.appProperties'),
      row('a mark that is a number', { appProperties: { run: 1 } }, 'TYPE_STRING'),
      row('a time that is none', { modifiedTime: 'yesterday' }, 'TYPE_DATETIME'),
      row('a folder that is a text', { parents: folder }, 'file.parents'),
      row('two folders', { parents: [folder, other] }, 'teamDrivesParentLimit', '', 403),
      row('a number that is a number', { id: 7 }, 'file.id'),
      row('a form', { mimeType: 'application/vnd.google-apps.form' }, 'does not make'),
      row('a shortcut to a shortcut', { mimeType: SHORTCUT, shortcutDetails: { targetId: link } }, 'shortcutTargetInvalid'),
      ['a document out of a picture', () => upload({ name: 'x', mimeType: 'application/vnd.google-apps.document' }, 'x', 'image/png'), 400, 'conversionUnsupportedConversionPath'],
      ['a folder with bytes', () => upload({ name: 'x', mimeType: FOLDER }, 'x', 'text/plain'), 400, 'has no content'],
      ['a change of the whole Drive', () => change(root, { name: 'x' }), 403, 'insufficientFilePermissions'],
      ['bytes into a folder', media(folder), 400, 'has no content'],
      ['a document that becomes a sheet', () => call(mia, 'POST', `${V3}/files/${doc}/copy`, { mimeType: 'application/vnd.google-apps.spreadsheet' }), 400, 'conversionUnsupportedConversionPath'],
    ])).toEqual([])
  })

  it('is named for an export', async () => {
    const adam = await asPerson('adam', 'drive')
    const id = await file({ name: 'a.txt', text: 'a' })
    const doc = await file({ name: 'Offer', type: 'document', text: 'Dear customer' })
    const large = await file({ name: 'Large', type: 'spreadsheet', text: Array.from({ length: 280 }, () => 'x'.repeat(40_000)).join('\n') })
    await share(doc, { type: 'user', role: 'reader', emailAddress: 'admin@acme.test' })
    await change(doc, { copyRequiresWriterPermission: true })
    const out = (file: string, type: string, access = mia) => () => get(`files/${file}/export${type && `?mimeType=${encodeURIComponent(type)}`}`, access)
    expect(await notRefused([
      ['without a type', out(doc, ''), 400, 'Required parameter: mimeType'],
      ['of a file with bytes', out(id, 'text/plain'), 403, 'fileNotExportable'],
      ['by somebody who may only look', out(doc, 'text/plain', adam), 403, 'cannotExportFile'],
      ['into a type that is not there', out(doc, 'image/gif'), 400, 'conversion is not supported'],
      ['of more than 10 MB', out(large, 'text/csv'), 403, 'exportSizeLimitExceeded'],
    ])).toEqual([])
  })

  it('is named for a list, a search and the changes', async () => {
    const drive = (await order('shared_drive', { name: 'Team', by: 'adam', members: { mia: 'reader' } })).id
    const token = (await get('changes/startPageToken')).body.startPageToken
    const row = (what: string, path: string, says: string, status = 400): Wrong => [what, () => get(path), status, says]
    const search = (what: string, q: string) => row(what, `files?q=${encodeURIComponent(q)}`, '"location":"q"')
    expect(await notRefused([
      row('a flag that is none', 'files?includeItemsFromAllDrives=yes', 'includeItemsFromAllDrives'),
      row('files of nowhere', 'files?corpora=world', 'corpora'),
      row('another space', 'files?spaces=photos', 'spaces'),
      row('a drive without its corpora', `files?driveId=${drive}&${EVERY}`, 'driveId'),
      row('the corpora without a drive', `files?corpora=drive&${EVERY}`, 'driveId'),
      search('a day in words', "modifiedTime > 'yesterday'"),
      search('a year', "modifiedTime > '2026'"),
      search('a relation that is not there', "'me' in friends"),
      search('a field that is not there', 'colour ='),
      search('a day that is not there', "modifiedTime > '2026-13-40'"),
      search('a visibility that is not there', "visibility = 'secret'"),
      row('changes of a drive without the flags', `changes?driveId=${drive}&pageToken=${token}`, 'driveId'),
      row('the start of a drive without the flag', `changes/startPageToken?driveId=${drive}`, 'notFound', 404),
      row('changes in pages of nothing', `changes?pageToken=${token}&pageSize=0`, 'pageSize'),
      row('drives by what they have not', "drives?q=owner%3D'mia'", '"q"'),
      ['a drive without its number of a request', () => call(mia, 'POST', `${V3}/drives`, { name: 'x' }), 400, 'requestId'],
      ['a drive without a name', () => call(mia, 'POST', `${V3}/drives?requestId=r1`, {}), 400, 'needs a name'],
      row('no number for a new file', 'files/generateIds?count=0', 'count'),
      ['the trash of a drive that one may only read', () => call(mia, 'DELETE', `${V3}/files/trash?driveId=${drive}`), 403, 'insufficientFilePermissions'],
    ])).toEqual([])
  })

  it('is named for who may see a file', async () => {
    const adam = await asPerson('adam', 'drive')
    const id = await file({ name: 'a.txt', text: 'a' })
    const [own] = (await get(`files/${id}/permissions`)).body.permissions
    const victor = (await share(id, { type: 'user', role: 'reader', emailAddress: 'viewer@acme.test' })).body.id
    await share(id, { type: 'user', role: 'reader', emailAddress: 'admin@acme.test' })
    const drive = (await order('shared_drive', { name: 'Team' })).id
    await order('policy', { internal: false })
    const otto = await asPerson('otto', 'drive')
    const row = (what: string, body: Record<string, unknown>, says: string, status = 400, query = ''): Wrong => [what, () => share(id, { role: 'reader', type: 'user', emailAddress: 'editor@acme.test', ...body }, query), status, says]
    expect(await notRefused([
      row('an end that is no time', { expirationTime: 'soon' }, 'TYPE_DATETIME'),
      row('a role of shared drives', { role: 'organizer' }, 'invalidRole'),
      row('a person without an address', { emailAddress: 'eddie' }, 'emailAddress is invalid'),
      row('a company without a name', { type: 'domain', emailAddress: undefined }, 'domain is invalid'),
      row('an owner from outside', { role: 'owner', emailAddress: 'otto@northwind.test' }, "can't yet change the owner", 400, '?transferOwnership=true'),
      ['an owner by a change', () => call(mia, 'PATCH', `${V3}/files/${id}/permissions/${victor}`, { role: 'owner' }), 403, 'transferOwnership'],
      ['the right of somebody else, taken by a reader', () => call(adam, 'DELETE', `${V3}/files/${id}/permissions/${victor}`), 403, 'insufficientFilePermissions'],
      ['out of a folder where it is not', () => call(mia, 'PATCH', `${V3}/files/${id}?removeParents=nowhere`, {}), 404, 'nowhere'],
      ['an upload of another kind', () => call(mia, 'POST', `${UPLOAD}?uploadType=stream`, 'x', { 'content-type': 'text/plain' }), 400, 'uploadType is media, multipart or resumable'],
      ['the right of the owner', () => call(mia, 'DELETE', `${V3}/files/${id}/permissions/${own.id}`), 403, 'insufficientFilePermissions'],
      ['who else may see it, asked by a reader', () => get(`files/${id}/permissions`, adam), 403, 'insufficientFilePermissions'],
      ['a whole shared drive for the company', () => share(drive, { type: 'domain', role: 'reader', domain: 'fabrikam.test' }, `?${ALL}`), 400, 'ACL change not allowed'],
      ['a limit of a shared drive that is not there', () => call(mia, 'PATCH', `${V3}/drives/${drive}`, { restrictions: { nobody: true } }), 400, 'drive.restrictions'],
      ['a shared drive by somebody from outside', () => call(otto, 'POST', `${V3}/drives?requestId=r2`, { name: 'x' }), 403, 'userCannotCreateTeamDrives'],
    ])).toEqual([])
  })

  it('is named for the editors, and for a deep shared drive', async () => {
    const own = await asService(null, 'drive', 'documents')
    expect(await notRefused([
      ['a document that is not there', () => call(mia, 'GET', 'docs.googleapis.com/v1/documents/nothing'), 404, 'NOT_FOUND'],
      ['a document of the service account', () => call(own, 'POST', 'docs.googleapis.com/v1/documents', { title: 'x' }), 403, 'PERMISSION_DENIED'],
    ])).toEqual([])
    const drive = (await order('shared_drive', { name: 'Deep', members: { mia: 'organizer' } })).id
    apps.limits(false)
    let last: Got | null = null
    for (let i = 0, parent = drive; i <= 101 && (last === null || last.status === 200); i++) {
      last = await make({ name: `${i}`, mimeType: FOLDER, parents: [parent] }, `?${ALL}`)
      parent = last.body.id
    }
    expect(last!.text).toContain('teamDriveHierarchyTooDeep')
  })

  it('is named for an upload', async () => {
    const send = (query: string, body: unknown, headers: Record<string, string>, access = mia) => call(access, 'POST', `${UPLOAD}?${query}`, body, headers)
    const begin = async (length?: number): Promise<string> => (await send('uploadType=resumable', { name: 'x' }, length === undefined ? {} : { 'x-upload-content-length': String(length) })).headers.get('location')!
    const put = (address: string, bytes: number, range?: string, method = 'PUT') => ask(address, method, new Uint8Array(bytes), range ? { 'content-range': range } : {})
    const [open, ten] = [await begin(), await begin(10)]
    const json = { 'content-type': 'application/json' }
    const mail = await asPerson('mia', 'gmail.send')
    const mails = 'gmail.googleapis.com/upload/gmail/v1/users/me/messages/send'
    const MOST = 35 * 1024 * 1024
    const large = new Uint8Array(MOST + 1)
    const both = (size: number) => Buffer.concat([Buffer.from('--x\r\nContent-Type: application/json\r\n\r\n{}\r\n--x\r\nContent-Type: message/rfc822\r\n\r\n'), new Uint8Array(size), Buffer.from('\r\n--x--')])
    const begun = (await call(mail, 'POST', `${mails}?uploadType=resumable`, {})).headers.get('location')!
    expect(await notRefused([
      ['one part in place of two', () => send('uploadType=multipart', '--x\r\nContent-Type: application/json\r\n\r\n{}\r\n--x--', { 'content-type': 'multipart/related; boundary=x' }), 400, 'with two parts'],
      ['a description that is no JSON', () => send('uploadType=multipart', '--x\r\nContent-Type: application/json\r\n\r\n[]\r\n--x\r\n\r\na\r\n--x--', { 'content-type': 'multipart/related; boundary=x' }), 400, 'Expected an object'],
      ['a body of another type', () => call(mia, 'POST', `${V3}/files`, 'name=x', { 'content-type': 'text/plain' }), 400, 'a body is JSON'],
      ['a length that is none', () => send('uploadType=resumable', {}, { ...json, 'x-upload-content-length': 'much' }), 400, 'number of bytes'],
      ['a length above the most', () => send('uploadType=resumable', {}, { ...json, 'x-upload-content-length': String(6 * 1024 ** 4) }), 413, 'uploadTooLarge'],
      ['bytes with POST', () => put(open, 1, undefined, 'POST'), 405, 'come with PUT'],
      ['a range that is none', () => put(open, 1, 'bytes=0-0'), 400, 'Content-Range is'],
      ['another length than was named', () => put(ten, 5, 'bytes 0-4/5'), 400, 'another size'],
      ['more bytes than the range says', () => put(ten, 5, 'bytes 0-9/10'), 400, 'and 5 came'],
      ['a range above the most', () => put(open, 1, `bytes 0-0/${6 * 1024 ** 4}`), 413, 'uploadTooLarge'],
      ['a mail above 35 MB', () => call(mail, 'POST', `${mails}?uploadType=media`, large, { 'content-type': 'message/rfc822' }), 413, `Request is too large: at most ${MOST} bytes`],
      ['a mail above 35 MB with a description', () => call(mail, 'POST', `${mails}?uploadType=multipart`, both(MOST + 1), { 'content-type': 'multipart/related; boundary=x' }), 413, `Request is too large: at most ${MOST} bytes`],
      ['a mail above 35 MB in parts', () => ask(begun, 'PUT', large, { 'content-range': `bytes 0-${MOST}/*` }), 413, `Request is too large: at most ${MOST} bytes`],
      ['a batch without parts', () => call(mia, 'POST', 'www.googleapis.com/batch/drive/v3', 'x', { 'content-type': 'text/plain' }), 400, 'multipart/mixed'],
      ['fields that are cut off', () => get('files?fields=files('), 400, 'Invalid field selection'],
      ['fields with an end too many', () => get('files?fields=files)'), 400, 'Invalid field selection'],
    ])).toEqual([])
  })
})

it('a person gives a file the number that a test wants, and no second one can have it', async () => {
  const id = '1Contract_of_the_test_0123456789abcd'
  expect(await file({ name: 'Contract', type: 'document', text: 'One', id })).toBe(id)
  expect((await get(`files/${id}?fields=name`)).body).toEqual({ name: 'Contract' })
  for (const other of [id, 'short', '../../../../../../../../etc/passwd']) await expect(file({ name: 'Other', text: 'x', id: other })).rejects.toThrow('id is a new number')
})

describe('the revisions of a file', () => {
  const versions = (id: string, access = mia, more = '') => get(`files/${id}/revisions?fields=nextPageToken,revisions(id,mimeType,modifiedTime,lastModifyingUser(emailAddress,me))${more}`, access)

  it('say who has changed what is in it, the oldest first', async () => {
    const id = await file({ name: 'Plan', type: 'document', text: 'One' })
    await order('share_file', { file: id, with: 'olivia', role: 'writer' })
    ahead = 60_000
    await order('type_in_document', { document: id, text: ' two', at: 'end', by: 'olivia' })
    const { revisions } = (await versions(id)).body
    expect(revisions.map((one: any) => [one.lastModifyingUser.emailAddress.split('@')[0], one.lastModifyingUser.me, one.mimeType])).toEqual([['member', true, 'application/vnd.google-apps.document'], ['owner', false, 'application/vnd.google-apps.document']])
    expect(Date.parse(revisions[1].modifiedTime) - Date.parse(revisions[0].modifiedTime)).toBeGreaterThanOrEqual(60_000)
    // Another name is no other content
    await change(id, { name: 'Plan 2' })
    expect((await versions(id)).body.revisions).toHaveLength(2)
    const first = (await versions(id, mia, '&pageSize=1')).body
    expect([first.revisions.length, (await versions(id, mia, `&pageSize=1&pageToken=${first.nextPageToken}`)).body.revisions[0].id]).toEqual([1, revisions[1].id])
  })

  it('are only for those who may write, and no folder has any', async () => {
    const id = await file({ name: 'Plan', type: 'document', text: 'One' })
    await order('share_file', { file: id, with: 'olivia', role: 'commenter' })
    const olivia = await asPerson('olivia', 'drive')
    expect(await refusal(versions(id, olivia))).toEqual([403, 'insufficientFilePermissions'])
    expect(await refusal(versions(id, await asPerson('eddie', 'drive')))).toEqual([404, 'notFound'])
    const folder = (await make({ name: 'Folder', mimeType: FOLDER })).body.id
    expect((await versions(folder)).status).toBe(403)
  })
})
