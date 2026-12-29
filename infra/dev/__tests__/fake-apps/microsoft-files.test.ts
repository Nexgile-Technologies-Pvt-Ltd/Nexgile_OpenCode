/** OneDrive and SharePoint of the made-up Microsoft 365 (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/microsoft/files.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { graphOf, refusal } from './graph-help.ts'
import { ask, bearer, notRefused, startApp, type TestApp, type Wrong } from './help.ts'

let apps: FakeApps
let app: TestApp
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
const { asPerson, asApp, call } = graphOf(() => apps)
let mia = ''
beforeEach(async () => {
  apps.reset()
  app.seen.length = 0
  app.answers = null
  mia = await asPerson('mia', 'Files.ReadWrite.All')
})
const get = (path: string, access = mia, headers?: Record<string, string>) => call(access, 'GET', path, undefined, headers)
const post = (path: string, body?: unknown, access = mia) => call(access, 'POST', path, body)
const put = (path: string, text: string | Uint8Array, access = mia, headers: Record<string, string> = {}) => call(access, 'PUT', path, text, { 'content-type': 'text/plain', ...headers })
const file = (input: Record<string, unknown>) => apps.do('microsoft', 'file', { in: 'mia', ...input }) as Promise<any>
const names = (got: { body: any }) => got.body.value.map((i: any) => i.name)
const drive = (of: string) => (apps.state('microsoft').drives[of]?.items ?? []) as any[]
/** Reads a file as an app has to: a 302 to an address that wants no token. */
const read = async (path: string, access = mia) => {
  const first = await get(`${path}`, access)
  expect(first.status).toBe(302)
  return ask(first.headers.get('location')!)
}

describe('files', () => {
  it('are put, read, put again and found by path, by id and in a folder', async () => {
    const made = await put('/me/drive/root:/Invoices/2027/4711 ä.txt:/content', 'Total 120 €')
    expect(made).toMatchObject({ status: 201, body: { name: '4711 ä.txt', size: 13, file: { mimeType: 'text/plain' }, createdBy: { user: { email: 'member@acme.test' } }, parentReference: { path: expect.stringMatching(/\/root:\/Invoices\/2027$/) } } })
    const { id, eTag, parentReference } = made.body
    expect((await read(`/me/drive/items/${id}/content`)).text).toBe('Total 120 €')
    expect((await read(`/drives/${parentReference.driveId}/root:/invoices/2027/4711 Ä.txt:/content`)).text).toBe('Total 120 €')
    const url = (await get(`/me/drive/items/${id}`)).body['@microsoft.graph.downloadUrl']
    expect((await ask(url)).text).toBe('Total 120 €')
    // "Don't include an Authorization header": the address is enough, and lasts an hour
    expect((await ask(url, 'GET', undefined, bearer(mia))).status).toBe(401)
    expect(await ask(url, 'GET', undefined, { range: 'bytes=6-8' })).toMatchObject({ status: 206, text: '120' })
    await apps.forward(61 * 60_000)
    mia = await asPerson('mia', 'Files.ReadWrite.All')
    expect((await ask(url)).status).toBe(404)
    expect(await refusal(put(`/me/drive/items/${id}/content`, 'new', mia, { 'if-match': '"old"' }))).toEqual([412, 'resourceModified'])
    const again = await put(`/me/drive/items/${id}/content`, 'new', mia, { 'if-match': eTag })
    expect([again.status, again.body.id, again.body.eTag === eTag]).toEqual([200, id, false])
    expect((await get(`/me/drive/items/${id}`, mia, { 'if-none-match': again.body.eTag })).status).toBe(304)
    expect(names(await get('/me/drive/root:/Invoices:/children'))).toEqual(['2027'])
    expect((await get('/me/drive/root:/Invoices')).body).toMatchObject({ folder: { childCount: 1 }, size: 3 })
    expect((await get(`/me/drive/items/${parentReference.id}:/4711 ä.txt`)).body.id).toBe(id)
    expect(await refusal(get('/me/drive/root:/Invoices/nothing.txt'))).toEqual([404, 'itemNotFound'])
    expect(await refusal(get(`/me/drive/items/01NOTHING`))).toEqual([404, 'itemNotFound'])
  })

  it('with a name that is there: it says so, writes over it, or takes another one', async () => {
    const to = (conflict: string) => put(`/me/drive/root:/a.txt:/content?@microsoft.graph.conflictBehavior=${conflict}`, conflict)
    expect((await to('fail')).status).toBe(201)
    expect(await refusal(to('fail'))).toEqual([409, 'nameAlreadyExists'])
    expect((await to('rename')).body.name).toBe('a 1.txt')
    expect((await to('rename')).body.name).toBe('a 2.txt')
    expect((await put('/me/drive/root:/a.txt:/content', 'over')).status).toBe(200)
    expect(await refusal(to('later'))).toEqual([400, 'invalidRequest'])
    expect(await refusal(put('/me/drive/root:/b.txt:/content', 'x', mia, { 'if-none-match': '*' }).then(() => put('/me/drive/root:/b.txt:/content', 'x', mia, { 'if-none-match': '*' })))).toEqual([412, 'resourceModified'])
    for (const name of ['a%3Fb.txt', 'CON', '~$x.docx', 'x%22.txt', 'end.']) expect(await refusal(put(`/me/drive/root:/${name}:/content`, 'x'))).toEqual([400, 'invalidRequest'])
  })

  it('folders are made, renamed, moved and deleted with all that is in them', async () => {
    const folder = async (name: string, more = {}) => post('/me/drive/root/children', { name, folder: {}, ...more })
    const a = (await folder('A')).body
    expect(await refusal(folder('a'))).toEqual([409, 'nameAlreadyExists'])
    expect((await folder('A', { '@microsoft.graph.conflictBehavior': 'rename' })).body.name).toBe('A 1')
    expect((await folder('A', { '@microsoft.graph.conflictBehavior': 'replace' })).body.id).toBe(a.id)
    const b = (await folder('B')).body
    await put('/me/drive/root:/A/x.txt:/content', 'x')
    expect((await call(mia, 'PATCH', `/me/drive/items/${a.id}`, { name: 'C', parentReference: { id: b.id } })).body.parentReference.id).toBe(b.id)
    expect((await get('/me/drive/root:/B/C/x.txt')).status).toBe(200)
    expect(await refusal(call(mia, 'PATCH', `/me/drive/items/${b.id}`, { parentReference: { id: a.id } }))).toEqual([400, 'invalidRequest'])
    expect(await refusal(call(mia, 'PATCH', '/me/drive/root', { name: 'x' }))).toEqual([400, 'invalidRequest'])
    expect((await call(mia, 'DELETE', `/me/drive/items/${b.id}`)).status).toBe(204)
    expect(drive('mia').map(i => i.path)).toEqual(['A 1'])
    expect(await refusal(call(mia, 'DELETE', '/me/drive/root'))).toEqual([400, 'invalidRequest'])
  })

  it('a large one comes in parts, and the address of the upload is enough', async () => {
    const bytes = Buffer.alloc(700_000, 'abcdefg')
    const session = (name: string, more = {}, access = mia) => post(`/me/drive/root:/${name}:/createUploadSession`, more, access)
    const { status, body } = await session('film.mp4')
    expect([status, body.nextExpectedRanges]).toEqual([200, ['0-']])
    const part = (url: string, from: number, until: number, headers = {}) => ask(url, 'PUT', bytes.subarray(from, until), { 'content-range': `bytes ${from}-${until - 1}/${bytes.length}`, ...headers })
    expect((await part(body.uploadUrl, 0, 327_680, bearer(mia))).status).toBe(401)
    expect(await part(body.uploadUrl, 0, 327_680)).toMatchObject({ status: 202, body: { nextExpectedRanges: ['327680-699999'] } })
    expect((await part(body.uploadUrl, 0, 327_680)).status).toBe(416)
    expect((await ask(body.uploadUrl)).body.nextExpectedRanges).toEqual(['327680-699999'])
    expect(await part(body.uploadUrl, 327_680, bytes.length)).toMatchObject({ status: 201, body: { name: 'film.mp4', size: 700_000 } })
    expect(drive('mia')[0].sha256).toBe(new Bun.CryptoHasher('sha256').update(bytes).digest('hex'))
    expect(await refusal(session('film.mp4'))).toEqual([409, 'nameAlreadyExists'])
    const uneven = (await session('film.mp4', { item: { '@microsoft.graph.conflictBehavior': 'replace' } })).body.uploadUrl
    await part(uneven, 0, 1000)
    expect((await part(uneven, 1000, bytes.length)).status).toBe(400)
    // Somebody made the file while it was uploaded
    const late = (await session('late.bin')).body.uploadUrl
    await file({ path: 'late.bin', text: 'mine' })
    expect((await part(late, 0, bytes.length)).status).toBe(409)
    expect((await ask(late, 'DELETE')).status).toBe(204)
    expect((await ask(late)).status).toBe(404)
  })

  it('locked, on a full drive, too large, infected', async () => {
    const { id } = await file({ path: 'open.docx', text: 'x' })
    await apps.do('microsoft', 'open', { in: 'mia', path: 'open.docx' })
    expect(await refusal(put(`/me/drive/items/${id}/content`, 'y'))).toEqual([423, 'resourceLocked'])
    expect(await refusal(call(mia, 'DELETE', `/me/drive/items/${id}`))).toEqual([423, 'resourceLocked'])
    expect(await refusal(call(mia, 'PATCH', `/me/drive/items/${id}`, { name: 'z.docx' }))).toEqual([423, 'resourceLocked'])
    expect((await read(`/me/drive/items/${id}/content`)).text).toBe('x')
    await apps.do('microsoft', 'open', { in: 'mia', path: 'open.docx', on: false })
    expect((await put(`/me/drive/items/${id}/content`, 'y')).status).toBe(200)
    await file({ path: 'bad.exe', text: 'x', virus: true })
    expect(await refusal(get('/me/drive/root:/bad.exe:/content'))).toEqual([403, 'malwareDetected'])
    const bad = (await get('/me/drive/root:/bad.exe')).body
    expect([bad.malware, bad['@microsoft.graph.downloadUrl']]).toEqual([{ description: expect.any(String) }, undefined])
    await apps.do('microsoft', 'sharepoint', { full: 'mia' })
    expect(await refusal(put('/me/drive/root:/more.txt:/content', 'x'))).toEqual([507, 'quotaLimitReached'])
    expect(await refusal(post('/me/drive/root:/more.txt:/createUploadSession', {}))).toEqual([507, 'quotaLimitReached'])
    expect((await get('/me/drive')).body.quota).toMatchObject({ remaining: 0, state: 'exceeded' })
  })

  it('are found by the beginnings of words in the name and the text, some time after they came', async () => {
    await file({ path: 'Contracts/Offer Müller.txt', text: 'about the heat pump' })
    await file({ path: 'other.txt', text: 'nothing' })
    const search = (q: string, access = mia) => get(`/me/drive/root/search(q='${encodeURIComponent(q)}')`, access)
    expect(names(await search('müll'))).toEqual(['Offer Müller.txt'])
    expect(names(await search('pump'))).toEqual(['Offer Müller.txt'])
    expect(names(await search('ump'))).toEqual([])
    expect(names(await search("it''s"))).toEqual([])
    expect(names(await get("/me/drive/root:/Contracts:/search(q='offer')"))).toEqual(['Offer Müller.txt'])
    await apps.do('microsoft', 'sharepoint', { search_after: 30 })
    await file({ path: 'fresh.txt', text: 'x' })
    expect(names(await search('fresh'))).toEqual([])
    await apps.forward(30_000)
    expect(names(await search('fresh'))).toEqual(['fresh.txt'])
  })

  it('come in pages of 200, and small ones when that is ordered', async () => {
    for (let i = 0; i < 205; i++) await file({ path: `many/${String(i).padStart(3, '0')}.txt`, text: 'x' })
    const first = await get('/me/drive/root:/many:/children')
    expect(first.body.value).toHaveLength(200)
    expect(names(await get(first.body['@odata.nextLink']))).toEqual(['200.txt', '201.txt', '202.txt', '203.txt', '204.txt'])
    expect((await get('/me/drive/root:/many:/children?$top=3&$select=name')).body.value.map((i: any) => Object.keys(i).sort())[0]).toEqual(['@microsoft.graph.downloadUrl', 'id', 'name'])
  })
})

describe('whose files', () => {
  it('a person reaches their own, their sites and what was shared; each right goes only so far', async () => {
    await file({ in: 'adam', path: 'private.txt', text: 'x' })
    const shared = await file({ in: 'adam', path: 'Team/plan.txt', text: 'plan' })
    await file({ in: 'HR', path: 'salaries.txt', text: 'x' })
    await file({ in: 'Finance', path: 'budget.txt', text: 'x' })
    expect(await refusal(get('/users/admin@acme.test/drive/root:/private.txt'))).toEqual([403, 'accessDenied'])
    // Whether something is there is not said either
    expect(await refusal(get('/users/admin@acme.test/drive/root:/nothing.txt'))).toEqual([403, 'accessDenied'])
    const adam = await asPerson('adam', 'Files.ReadWrite.All')
    expect((await post(`/me/drive/items/${shared.id}/invite`, { recipients: [{ email: 'member@acme.test' }], roles: ['read'], sendInvitation: true, message: 'look' }, adam)).status).toBe(200)
    expect((await read(`/drives/${shared.drive}/items/${shared.id}/content`)).text).toBe('plan')
    expect(await refusal(put(`/drives/${shared.drive}/items/${shared.id}/content`, 'y'))).toEqual([403, 'accessDenied'])
    expect(names(await get('/me/drive/sharedWithMe'))).toEqual(['plan.txt'])
    expect(apps.state('microsoft').mailboxes.mia.inbox[0].subject).toBe('Adam Admin shared "plan.txt" with you')
    const sites = await asPerson('mia', 'Sites.ReadWrite.All')
    const finance = (await get('/sites?search=finance', sites)).body.value[0].id
    expect(names(await get(`/sites/${finance}/drive/root/children`, sites))).toEqual(['budget.txt'])
    expect(names(await get('/sites/fabrikam.sharepoint.com:/sites/finance:/drive/root/children', sites))).toEqual(['budget.txt'])
    expect(await refusal(get('/sites/fabrikam.sharepoint.com:/sites/hr:/drive/root/children', sites))).toEqual([403, 'accessDenied'])
    expect((await get('/sites?search=*', sites)).body.value.map((s: any) => s.displayName)).toEqual(['Finance', 'Everybody'])
    expect(names(await get(`/sites/${finance}/drives`, sites))).toEqual(['Documents', 'Contracts'])
    // Files.Read is for the own files only, and for reading only
    const own = await asPerson('mia', 'Files.Read')
    await file({ path: 'mine.txt', text: 'x' })
    expect((await get('/me/drive/root:/mine.txt', own)).status).toBe(200)
    expect(await refusal(put('/me/drive/root:/mine.txt:/content', 'y', own))).toEqual([403, 'accessDenied'])
    expect(await refusal(get(`/sites/${finance}/drive/root/children`, own))).toEqual([403, 'accessDenied'])
    expect(await refusal(get(`/drives/${shared.drive}/items/${shared.id}`, own))).toEqual([403, 'accessDenied'])
    // Victor may only read in this site
    const victor = await asPerson('victor', 'Files.ReadWrite.All')
    expect((await get(`/sites/${finance}/drive/root:/budget.txt`, victor)).status).toBe(200)
    expect(await refusal(put(`/sites/${finance}/drive/root:/budget.txt:/content`, 'y', victor))).toEqual([403, 'accessDenied'])
  })

  it('an app with Sites.Selected reaches only the sites that said yes, and searches nowhere', async () => {
    await file({ in: 'Finance', path: 'budget.txt', text: 'x' })
    const selected = await asApp('Sites.Selected')
    const root = '/sites/fabrikam.sharepoint.com:/sites/finance:/drive/root'
    expect(await refusal(get(`${root}/children`, selected))).toEqual([403, 'accessDenied'])
    await apps.do('microsoft', 'site', { site: 'Finance', app: 'read' })
    expect(names(await get(`${root}/children`, selected))).toEqual(['budget.txt'])
    expect(await refusal(put(`${root}:/new.txt:/content`, 'x', selected))).toEqual([403, 'accessDenied'])
    await apps.do('microsoft', 'site', { site: 'Finance', app: 'write' })
    expect((await put(`${root}:/new.txt:/content`, 'x', selected)).status).toBe(201)
    expect((await post(`${root}:/big.bin:/createUploadSession`, {}, selected)).status).toBe(200)
    expect(await refusal(get(`${root}/search(q='budget')`, selected))).toEqual([403, 'accessDenied'])
    expect(await refusal(get('/sites?search=finance', selected))).toEqual([403, 'accessDenied'])
    expect(await refusal(get('/users/member@acme.test/drive/root/children', selected))).toEqual([403, 'accessDenied'])
    expect(await refusal(get('/sites/fabrikam.sharepoint.com:/sites/hr', selected))).toEqual([403, 'accessDenied'])
    const all = await asApp('Files.ReadWrite.All')
    expect((await get('/users/member@acme.test/drive/root/children', all)).status).toBe(200)
    // The page of this address names Sites.ReadWrite.All only
    expect(await refusal(post(`${root}:/big.bin:/createUploadSession`, {}, all))).toEqual([403, 'accessDenied'])
    expect(await refusal(get('/me/drive', all))).toEqual([400, 'BadRequest'])
    expect(await refusal(get('/users/invoices@fabrikam.test/drive', all))).toEqual([404, 'ResourceNotFound'])
  })

  it('a person with Sites.Selected reaches the sites that said yes and that this person may see', async () => {
    await file({ in: 'Finance', path: 'budget.txt', text: 'x' })
    const [selected, visitor, nora] = [await asPerson('mia', 'Sites.Selected'), await asPerson('victor', 'Sites.Selected'), await asPerson('nora', 'Sites.Selected')]
    const root = '/sites/fabrikam.sharepoint.com:/sites/finance:/drive/root'
    expect(await refusal(get(`${root}/children`, selected))).toEqual([403, 'accessDenied'])
    expect(await refusal(get('/sites/fabrikam.sharepoint.com:/sites/finance', selected))).toEqual([403, 'accessDenied'])
    await apps.do('microsoft', 'site', { site: 'Finance', app: 'write' })
    expect(names(await get(`${root}/children`, selected))).toEqual(['budget.txt'])
    expect((await get('/sites/fabrikam.sharepoint.com:/sites/finance', selected)).status).toBe(200)
    expect((await put(`${root}:/new.txt:/content`, 'x', selected)).status).toBe(201)
    // The smaller of both rights counts: Victor only reads there, and Nora is not in the site
    expect((await get(`${root}/children`, visitor)).status).toBe(200)
    expect(await refusal(put(`${root}:/more.txt:/content`, 'x', visitor))).toEqual([403, 'accessDenied'])
    expect(await refusal(get(`${root}/children`, nora))).toEqual([403, 'accessDenied'])
    // It opens neither the own OneDrive nor the search
    expect(await refusal(get('/me/drive/root/children', selected))).toEqual([403, 'accessDenied'])
    expect(await refusal(get(`${root}/search(q='budget')`, selected))).toEqual([403, 'accessDenied'])
    expect(await refusal(get(`${root}/search(q='budget')`, await asPerson('mia', 'Files.Read', 'Sites.Selected')))).toEqual([403, 'accessDenied'])
    expect(await refusal(get('/sites?search=finance', selected))).toEqual([403, 'accessDenied'])
    await apps.do('microsoft', 'site', { site: 'Finance', app: 'read' })
    expect(await refusal(put(`${root}:/more.txt:/content`, 'x', selected))).toEqual([403, 'accessDenied'])
  })
})

describe('sharing', () => {
  it('a link for the company opens the file for whoever has it, and a link for anyone only when that is allowed', async () => {
    const { id } = await file({ path: 'plan.txt', text: 'the plan' })
    const link = (body: Record<string, unknown>) => post(`/me/drive/items/${id}/createLink`, body)
    const made = await link({ type: 'view', scope: 'organization' })
    expect(made).toMatchObject({ status: 201, body: { roles: ['read'], link: { type: 'view', scope: 'organization' } } })
    expect((await link({ type: 'view' })).body.id).toBe(made.body.id)
    const share = `u!${Buffer.from(made.body.link.webUrl).toString('base64url')}`
    const adam = await asPerson('adam', 'Files.Read.All')
    expect((await get(`/shares/${share}/driveItem`, adam)).body.name).toBe('plan.txt')
    expect((await read(`/shares/${share}/driveItem/content`, adam)).text).toBe('the plan')
    expect(await refusal(get('/shares/u!bm90aGluZw/driveItem', adam))).toEqual([404, 'itemNotFound'])
    expect(await refusal(link({ type: 'view', scope: 'anonymous' }))).toEqual([403, 'accessDenied'])
    expect(await refusal(link({ type: 'embed' }))).toEqual([400, 'invalidRequest'])
    await apps.do('microsoft', 'sharepoint', { links_for_anyone: true })
    expect((await link({ type: 'view', scope: 'anonymous' })).status).toBe(201)
    expect((await get(`/me/drive/items/${id}/permissions`)).body.value).toHaveLength(2)
    expect((await call(mia, 'DELETE', `/me/drive/items/${id}/permissions/${made.body.id}`)).status).toBe(204)
    expect(await refusal(get(`/shares/${share}/driveItem`, adam))).toEqual([404, 'itemNotFound'])
  })

  it('with somebody from outside is refused, alone or in part', async () => {
    const { id } = await file({ path: 'plan.txt', text: 'x' })
    const invite = (...addresses: string[]) => post(`/me/drive/items/${id}/invite`, { recipients: addresses.map(email => ({ email })), roles: ['write'] })
    expect(await refusal(invite('otto@northwind.test'))).toEqual([403, 'accessDenied'])
    expect(await refusal(invite('nobody@fabrikam.test'))).toEqual([400, 'invalidRequest'])
    const partly = await invite('admin@acme.test', 'otto@northwind.test')
    expect([partly.status, partly.body.value.map((v: any) => v.error?.code)]).toEqual([207, [undefined, 'accessDenied']])
    expect(drive('mia')[0].shared).toEqual([{ with: 'adam', roles: ['write'] }])
    expect((await put(`/users/member@acme.test/drive/items/${id}/content`, 'by adam', await asPerson('adam', 'Files.ReadWrite.All'))).status).toBe(200)
    expect(await refusal(post(`/me/drive/items/${id}/invite`, { recipients: [], roles: ['write'] }))).toEqual([400, 'invalidRequest'])
  })
})

describe('what changed', () => {
  it('gives everything once, then what is new, renamed or gone; an old token starts again', async () => {
    const a = await file({ path: 'a.txt', text: 'a' })
    const start = (await get('/me/drive/root/delta')).body
    expect(start.value.map((i: any) => i.name)).toEqual(['root', 'a.txt'])
    const latest = (await get('/me/drive/root/delta?token=latest')).body
    expect(latest.value).toEqual([])
    await file({ path: 'b.txt', text: 'b' })
    await call(mia, 'DELETE', `/me/drive/items/${a.id}`)
    const next = (await get(start['@odata.deltaLink'])).body
    expect(next.value.map((i: any) => [i.name, i.deleted?.state])).toEqual([['b.txt', undefined], ['a.txt', 'deleted']])
    expect((await get(next['@odata.deltaLink'])).body.value).toEqual([])
    expect((await get(latest['@odata.deltaLink'])).body.value).toHaveLength(2)
    apps.fault({ fault: 'small_pages', service: 'microsoft' })
    const small = (await get(start['@odata.deltaLink'])).body
    expect(small['@odata.deltaLink']).toBeUndefined()
    expect((await get(small['@odata.nextLink'])).body.value.map((i: any) => i.name)).toEqual(['a.txt'])
    await apps.do('microsoft', 'sharepoint', { forget_changes: true })
    const old = await get(next['@odata.deltaLink'])
    expect([old.status, old.body.error.code, old.headers.get('location')]).toEqual([410, 'resyncRequired', `${apps.at('graph.microsoft.com')}/v1.0/me/drive/root/delta`])
  })

  it('is told to an app that asked', async () => {
    app.answers = seen => new Response(new URL(`http://x${seen.path}`).searchParams.get('validationToken') ?? '', { headers: { 'content-type': 'text/plain' } })
    const subscribe = (resource: string, access: string, changeType = 'updated') => post('/subscriptions', { changeType, notificationUrl: `${app.url}/n`, resource, expirationDateTime: new Date(Date.now() + 40_000 * 60_000).toISOString(), clientState: 's' }, access)
    expect((await subscribe('/me/drive/root', mia)).status).toBe(201)
    expect(await refusal(subscribe('/me/drive/root', mia, 'created'))).toEqual([400, 'ValidationError'])
    const all = await asApp('Files.Read.All')
    const { drive: id } = await file({ in: 'Finance', path: 'x.txt', text: 'x' })
    expect((await subscribe(`/drives/${id}/root`, all)).status).toBe(201)
    await file({ path: 'a.txt', text: 'a' })
    await file({ in: 'Finance', path: 'x.txt', text: 'y' })
    await apps.settle()
    expect(app.seen.filter(s => s.body?.value).map(s => [s.body.value[0].changeType, s.body.value[0].resource])).toEqual([['updated', expect.stringMatching(/^users\/.*\/drive\/root$/)], ['updated', `drives/${id}/root`]])
  })
})

it('1,250 units in a minute, where a list costs two and a permission five', async () => {
  const calm = await startFakeApps({ port: 0, now: () => new Date('2026-12-28T10:00:00Z') })
  try {
    const all = graphOf(() => calm)
    const access = await all.asApp('Files.Read.All')
    const batch = { requests: Array.from({ length: 20 }, (_x, i) => ({ id: String(i), method: 'GET', url: '/users/member@acme.test/drive/root/permissions' })) }
    const answers = []
    for (let i = 0; i < 13; i++) answers.push(...(await all.call(access, 'POST', '/$batch', batch)).body.responses)
    // The batch itself is answered with 200: each call has its own status, and its own time to wait
    expect(answers.map((a: any) => a.status).filter(s => s === 200)).toHaveLength(250)
    expect(answers.at(-1)).toMatchObject({ status: 429, headers: { 'retry-after': '1' } })
  } finally {
    await calm.stop()
  }
})

it('says what is wrong in a call', async () => {
  const at = '/me/drive/root:'
  const [a, b, held, his] = [await file({ path: 'a.txt', text: 'a' }), await file({ path: 'b.txt', text: 'b' }), await file({ path: 'held.txt', text: 'x' }), await file({ in: 'eddie', path: 'his.txt', text: 'x' })]
  await apps.do('microsoft', 'open', { in: 'mia', path: 'held.txt' })
  const folder = (await post('/me/drive/root/children', { name: 'F', folder: {} })).body.id
  const sites = await asPerson('mia', 'Sites.ReadWrite.All')
  const row = (what: string, method: string, path: string, body: unknown, says: string, status = 400, access = mia): Wrong => [what, () => call(access, method, path, body), status, says]
  const share = (path: string) => `/shares/u!${Buffer.from(path).toString('base64url')}/driveItem`
  const address = (await get(`/users/editor@acme.test/drive/items/${his.id}`, await asPerson('eddie', 'Files.ReadWrite.All'))).body.webUrl
  const company = (await post(`/me/drive/items/${a.id}/createLink`, { type: 'view', scope: 'organization' })).body.link.webUrl
  await apps.do('microsoft', 'guest', { person: 'otto' })
  const otto = await asPerson('otto', 'Files.ReadWrite.All')
  expect(await notRefused([
    row('a site that is not there', 'GET', '/sites/fabrikam.sharepoint.com:/sites/nothing', undefined, 'itemNotFound', 404, sites),
    row('a drive that is not there', 'GET', '/drives/nothing/root', undefined, 'itemNotFound', 404),
    row('the drive of a site that is not there', 'GET', '/sites/nothing/drive/root', undefined, 'itemNotFound', 404, sites),
    row('the drive of somebody else', 'GET', '/users/editor@acme.test/drive', undefined, 'accessDenied', 403),
    row('a file where a folder is', 'PUT', `${at}/F:/content`, 'x', 'There is a folder with this name', 409),
    row('a file in a file', 'PUT', `${at}/a.txt/b.txt:/content`, 'x', 'A file has no files in it'),
    row('a folder in a file', 'POST', `/me/drive/items/${a.id}/children`, { name: 'x', folder: {} }, 'A file has no files in it'),
    row('a folder without a name', 'POST', '/me/drive/root/children', { folder: {} }, 'A folder is made with'),
    row('the bytes of a folder', 'GET', `/me/drive/items/${folder}/content`, undefined, 'A folder has no content'),
    row('a file as PDF', 'GET', `/me/drive/items/${a.id}/content?format=pdf`, undefined, 'does not make a file of another format', 406),
    row('to upload to somebody else', 'POST', '/users/editor@acme.test/drive/root:/x.txt:/createUploadSession', {}, 'accessDenied', 403),
    row('to upload over a file that is held', 'POST', `/me/drive/items/${held.id}/createUploadSession`, { item: { '@microsoft.graph.conflictBehavior': 'replace' } }, 'resourceLocked', 423),
    row('to move into another drive', 'PATCH', `/me/drive/items/${a.id}`, { parentReference: { driveId: 'another', id: folder } }, 'cannot be moved between Drives'),
    row('a name with a sign that is not allowed', 'PATCH', `/me/drive/items/${a.id}`, { name: 'a?.txt' }, 'The provided name cannot contain'),
    row('the name of another file', 'PATCH', `/me/drive/items/${a.id}`, { name: 'B.txt' }, 'nameAlreadyExists', 409),
    row('to take back a right that is not there', 'DELETE', `/me/drive/items/${b.id}/permissions/nothing`, undefined, 'itemNotFound', 404),
    row('a link for the world', 'POST', `/me/drive/items/${a.id}/createLink`, { type: 'view', scope: 'world' }, "'scope' is"),
    row('a long letter with it', 'POST', `/me/drive/items/${a.id}/invite`, { recipients: [{ email: 'editor@acme.test' }], roles: ['read'], message: 'x'.repeat(2001) }, 'at most 2,000 characters'),
    row('to search the sites for nothing', 'GET', '/sites', undefined, "'search' is required", 400, sites),
    row('a guest with a link for the company', 'GET', share(company), undefined, 'accessDenied', 403, otto),
    row('the address of a file of somebody else', 'GET', share(address), undefined, 'accessDenied', 403),
  ])).toEqual([])
  expect(drive('mia').map((i: any) => i.path ?? i.name).sort()).toEqual(['F', 'a.txt', 'b.txt', 'held.txt'])
  // More than 250 MB in one call
  const large = await put(`${at}/large.bin:/content`, new Uint8Array(250 * 1024 * 1024 + 1))
  expect([large.status, large.body.error.message]).toEqual([413, 'This method only supports files up to 250 MB in size.'])
})
