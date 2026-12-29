/** The lists of SharePoint in the made-up Microsoft 365 (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/microsoft/lists.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { graphOf, refusal } from './graph-help.ts'
import { startApp, type TestApp } from './help.ts'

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
const LIST = '/sites/fabrikam.sharepoint.com:/sites/finance:/lists/Approvals'
let mia = ''
beforeEach(async () => {
  apps.reset()
  app.seen.length = 0
  app.answers = null
  mia = await asPerson('mia', 'Sites.ReadWrite.All')
})
const get = (rest: string, access = mia, headers?: Record<string, string>) => call(access, 'GET', `${LIST}${rest}`, undefined, headers)
const post = (fields: Record<string, unknown>, access = mia) => call(access, 'POST', `${LIST}/items`, { fields })
const patch = (rest: string, body: unknown, access = mia, headers?: Record<string, string>) => call(access, 'PATCH', `${LIST}${rest}`, body, headers)
const lines = (got: { body: any }) => got.body.value.map((i: any) => i.fields)

describe('a list', () => {
  it('is found in its site beside the libraries, with its columns', async () => {
    const all = (await call(mia, 'GET', '/sites/fabrikam.sharepoint.com:/sites/finance:/lists')).body.value
    expect(all.map((l: any) => [l.displayName, l.list.template])).toEqual([['Documents', 'documentLibrary'], ['Contracts', 'documentLibrary'], ['Approvals', 'genericList']])
    const { id, parentReference } = all[2]
    expect((await call(mia, 'GET', `/sites/${parentReference.siteId}/lists/${id}`)).body.name).toBe('Approvals')
    const every = (await get('/columns')).body.value
    // The columns of SharePoint stand behind those of the list. Nothing marks them but their names and what may be written
    expect(every.slice(6).map((c: any) => c.name)).toContain('LinkTitle')
    expect(every.slice(6).filter((c: any) => !c.readOnly).map((c: any) => c.name)).toEqual(['ContentType', 'Attachments'])
    const columns = every.slice(0, 6)
    expect(columns.map((c: any) => [c.name, c.indexed, ['text', 'number', 'choice', 'dateTime', 'boolean'].find(kind => kind in c)])).toEqual([['Title', false, 'text'], ['Invoice', true, 'text'], ['Amount', false, 'number'], ['Status', false, 'choice'], ['Due', false, 'dateTime'], ['Paid', false, 'boolean']])
    expect(columns[3].choice.choices).toEqual(['Open', 'Approved', 'Rejected'])
    expect(await refusal(call(mia, 'GET', `/sites/${parentReference.siteId}/lists/Nothing`))).toEqual([404, 'itemNotFound'])
  })

  it('takes a line, gives it with the columns that were asked for, changes and deletes it', async () => {
    const made = await post({ Title: 'Northwind', Invoice: '4711', Amount: 120.5, Status: 'Open', Paid: false })
    expect(made).toMatchObject({ status: 201, body: { id: '1', fields: { Title: 'Northwind', Amount: 120.5 }, createdBy: { user: { displayName: 'Mia Member' } } } })
    // Without `expand` a list gives no columns
    expect((await get('/items')).body.value[0].fields).toBeUndefined()
    expect(lines(await get('/items?expand=fields(select=Title,Amount)'))).toEqual([{ '@odata.etag': made.body.eTag, Title: 'Northwind', Amount: 120.5 }])
    expect(lines(await get('/items?$expand=fields($select=Status)'))[0].Status).toBe('Open')
    expect(lines(await get('/items?$expand=fields'))[0]).toMatchObject({ id: '1', Invoice: '4711', ContentType: 'Item' })
    // An empty column is not there
    expect(Object.keys((await get('/items/1')).body.fields)).not.toContain('Due')
    const changed = await patch('/items/1/fields', { Status: 'Approved', Amount: null })
    expect([changed.status, changed.body.Status, 'Amount' in changed.body]).toEqual([200, 'Approved', false])
    expect(await refusal(patch('/items/1/fields', { Status: 'Rejected' }, mia, { 'if-match': made.body.eTag }))).toEqual([412, 'resourceModified'])
    expect((await patch('/items/1', { fields: { Status: 'Rejected' } }, mia, { 'if-match': changed.body['@odata.etag'] })).body.fields.Status).toBe('Rejected')
    expect(await refusal(call(mia, 'DELETE', `${LIST}/items/1`, undefined, { 'if-match': made.body.eTag }))).toEqual([412, 'resourceModified'])
    expect((await call(mia, 'DELETE', `${LIST}/items/1`)).status).toBe(204)
    expect(await refusal(get('/items/1'))).toEqual([404, 'itemNotFound'])
    // A number is never given twice
    expect((await post({ Title: 'next' })).body.id).toBe('2')
  })

  it('refuses columns that it does not have and values of another kind, and then changes nothing', async () => {
    for (const fields of [{ status: 'Open' }, { Colour: 'red' }, { Amount: '120' }, { Paid: 'yes' }, { Due: 'soon' }, { Title: 5 }, { Title: 'x'.repeat(256) }]) expect(await refusal(post(fields))).toEqual([400, 'invalidRequest'])
    expect(await refusal(call(mia, 'POST', `${LIST}/items`, { Title: 'x' }))).toEqual([400, 'invalidRequest'])
    await post({ Title: 'a' })
    expect(await refusal(patch('/items/1/fields', { Title: 'b', Colour: 'red' }))).toEqual([400, 'invalidRequest'])
    expect(apps.state('microsoft').lists.Approvals.items).toEqual([{ id: '1', Title: 'a', changed_by: 'mia' }])
  })

  it('filters by a column with an index; by another one only when the app says that it knows', async () => {
    for (let i = 1; i <= 5; i++) await post({ Title: `T${i}`, Invoice: `47${i}`, Amount: i * 100 })
    expect(lines(await get("/items?$filter=fields/Invoice eq '472'&$expand=fields")).map((f: any) => f.Title)).toEqual(['T2'])
    expect(await refusal(get('/items?$filter=fields/Amount gt 300&$expand=fields'))).toEqual([400, 'invalidRequest'])
    expect(await refusal(get('/items?$orderby=fields/Amount desc'))).toEqual([400, 'invalidRequest'])
    expect(await refusal(get("/items?$filter=fields/Colour eq 'red'"))).toEqual([400, 'invalidRequest'])
    const prefer = { prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' }
    expect(lines(await get('/items?$filter=fields/Amount gt 300&$expand=fields', mia, prefer)).map((f: any) => f.Title)).toEqual(['T4', 'T5'])
    expect(lines(await get('/items?$orderby=fields/Amount desc&$expand=fields(select=Title)&$top=2', mia, prefer)).map((f: any) => f.Title)).toEqual(['T5', 'T4'])
    const first = await get('/items?$top=2&$expand=fields')
    expect(lines(await call(mia, 'GET', first.body['@odata.nextLink'])).map((f: any) => f.Title)).toEqual(['T3', 'T4'])
  })

  it('has columns for days, moments, several choices, people and what is calculated', async () => {
    const made = (await apps.do('microsoft', 'list', { site: 'Finance', name: 'Visits', columns: { 'Visit day': 'dateTime', 'Begins': 'moment', 'Topics': 'choices: Price, Quality, Delivery', 'Host': 'person', 'Notes': 'long', 'Label': 'calculated', 'Place': 'text, indexed, required' } })) as any
    const at = `/sites/${made.site}/lists/Visits`
    const columns = (await call(mia, 'GET', `${at}/columns`)).body.value
    expect(columns.slice(1, 8).map((c: any) => [c.name, c.displayName, c.required, c.readOnly])).toEqual([['Visit_x0020_day', 'Visit day', false, false], ['Begins', 'Begins', false, false], ['Topics', 'Topics', false, false], ['Host', 'Host', false, false], ['Notes', 'Notes', false, false], ['Label', 'Label', false, true], ['Place', 'Place', true, false]])
    expect([columns[1].dateTime.format, columns[2].dateTime.format, columns[3].choice.displayAs, columns[5].text.allowMultipleLines]).toEqual(['dateOnly', 'dateTime', 'checkBoxes', true])
    const add = (fields: unknown) => call(mia, 'POST', `${at}/items`, { fields })
    // "Collections need the @odata.type annotation"
    expect(await refusal(add({ Title: 'a', Topics: ['Price'] }))).toEqual([400, 'invalidRequest'])
    expect(await refusal(add({ Title: 'a', Label: 'x' }))).toEqual([400, 'invalidRequest'])
    expect(await refusal(add({ Title: 'a', Host: 'Mia Member' }))).toEqual([400, 'invalidRequest'])
    expect(await refusal(add({ Title: 'a', HostLookupId: '999' }))).toEqual([400, 'invalidRequest'])
    const got = await add({ 'Title': 'a', 'Visit_x0020_day': '2027-01-05T10:00:00Z', 'Topics@odata.type': 'Collection(Edm.String)', 'Topics': ['Price', 'Delivery'], 'HostLookupId': 10, 'Notes': 'x'.repeat(5000) })
    expect(got.body.fields).toMatchObject({ Topics: ['Price', 'Delivery'], HostLookupId: '10', Label: 'a' })
    // The name of a person comes only for a column that was asked for by its name
    expect('Host' in got.body.fields).toBe(false)
    const one = (await call(mia, 'GET', `${at}/items/1?$expand=fields($select=Host,Author,Title)`)).body.fields
    expect(one).toMatchObject({ Author: 'Mia Member', Title: 'a' })
    expect(one.Host).toBeString()
  })

  it('says what changed since a token, and when the token is too old', async () => {
    await post({ Title: 'before' })
    const latest = await get('/items/delta?token=latest')
    expect(latest.body.value).toEqual([])
    const since = latest.body['@odata.deltaLink']
    expect((await call(mia, 'GET', since)).body.value).toEqual([])
    await post({ Title: 'after' })
    await post({ Title: 'gone' })
    await call(mia, 'DELETE', `${LIST}/items/3`)
    const changed = await call(mia, 'GET', `${since}&$expand=fields`)
    expect(changed.body.value.map((i: any) => [i.id, i.fields?.Title, i.deleted?.state])).toEqual([['2', 'after', undefined], ['3', undefined, 'deleted']])
    expect((await call(mia, 'GET', changed.body['@odata.deltaLink'])).body.value).toEqual([])
    // Without a token everything that is there, and nothing of what is gone
    expect((await get('/items/delta')).body.value.map((i: any) => i.id)).toEqual(['1', '2'])
    await apps.do('microsoft', 'list', { forget_changes: true })
    expect(await refusal(call(mia, 'GET', since))).toEqual([410, 'resyncChangesApplyDifferences'])
  })

  it('opens for a person with the right for chosen sites only where the administrator said so', async () => {
    const chosen = await asPerson('mia', 'Sites.Selected')
    expect(await refusal(get('/items', chosen))).toEqual([403, 'accessDenied'])
    await apps.do('microsoft', 'site', { site: 'Finance', app: 'read' })
    expect((await get('/items', chosen)).status).toBe(200)
    expect(await refusal(post({ Title: 'x' }, chosen))).toEqual([403, 'accessDenied'])
    await apps.do('microsoft', 'site', { site: 'Finance', app: 'write' })
    expect((await post({ Title: 'x' }, chosen)).status).toBe(201)
    expect(await refusal(post({ Title: 'x' }, await asPerson('victor', 'Sites.Selected')))).toEqual([403, 'accessDenied'])
  })

  it('opens for the members of the site only, and for an app with a right for sites', async () => {
    await post({ Title: 'a' })
    const victor = await asPerson('victor', 'Sites.ReadWrite.All')
    expect((await get('/items', victor)).status).toBe(200)
    expect(await refusal(post({ Title: 'x' }, victor))).toEqual([403, 'accessDenied'])
    expect(await refusal(get('/items', await asPerson('nora', 'Sites.ReadWrite.All')))).toEqual([403, 'accessDenied'])
    expect(await refusal(get('/items', await asPerson('mia', 'Files.ReadWrite.All')))).toEqual([403, 'accessDenied'])
    expect(await refusal(post({ Title: 'x' }, await asPerson('mia', 'Sites.Read.All')))).toEqual([403, 'accessDenied'])
    expect(await refusal(get('/items', await asApp('Files.ReadWrite.All')))).toEqual([403, 'accessDenied'])
    const selected = await asApp('Sites.Selected')
    expect(await refusal(get('/items', selected))).toEqual([403, 'accessDenied'])
    await apps.do('microsoft', 'site', { site: 'Finance', app: 'write' })
    expect((await post({ Title: 'by the app' }, selected)).body.createdBy.user.displayName).toBe('SharePoint App')
  })

  it('tells an app that something changed, and not what', async () => {
    app.answers = seen => new Response(new URL(`http://x${seen.path}`).searchParams.get('validationToken') ?? '', { headers: { 'content-type': 'text/plain' } })
    const { id, parentReference } = (await get('')).body
    expect((await call(mia, 'POST', '/subscriptions', { changeType: 'updated', notificationUrl: `${app.url}/n`, resource: `sites/${parentReference.siteId}/lists/${id}`, expirationDateTime: new Date(Date.now() + 30_000 * 60_000).toISOString(), clientState: 's' })).status).toBe(201)
    await apps.do('microsoft', 'list_item', { list: 'Approvals', fields: { Title: 'by hand' }, by: 'adam' })
    await apps.settle()
    expect(app.seen.at(-1)!.body.value).toMatchObject([{ changeType: 'updated', clientState: 's', resource: `sites/${parentReference.siteId}/lists/${id}` }])
  })

  it('is made by a command, with a thousand lines', async () => {
    const made = (await apps.do('microsoft', 'list', { site: 'Everybody', name: 'Suppliers', columns: { Country: 'text, indexed', Kind: 'choice: A, B' }, items: Array.from({ length: 1000 }, (_x, i) => ({ Title: `S${i}`, Country: i % 2 ? 'DE' : 'IN' })) })) as any
    const got = await call(mia, 'GET', `/sites/${made.site}/lists/Suppliers/items?$expand=fields&$filter=fields/Country eq 'DE'&$count=true`)
    expect([got.body['@odata.count'], got.body.value.length]).toEqual([500, 200])
    for (const input of [{ site: 'X', name: 'a' }, { site: 'HR', name: 'a', columns: { a: 'colour' } }, { site: 'HR', name: 'a', columns: { Title: 'text' } }, { site: 'HR', name: 'a', items: [{ b: 1 }] }]) await expect(apps.do('microsoft', 'list', input)).rejects.toThrow()
    await expect(apps.do('microsoft', 'list_item', { list: 'Nothing', fields: {} })).rejects.toThrow('there is no list')
    await expect(apps.do('microsoft', 'list_item', { list: 'Suppliers', id: 5000, fields: {} })).rejects.toThrow('there is no line')
  })
})

it('names a field that cannot be opened beside a line', async () => {
  const made = await post({ Title: 'x' })
  const got = await get(`/items/${made.body.id}?$expand=author`)
  expect([got.status, got.body.error.code, got.body.error.message]).toEqual([400, 'invalidRequest', "Could not expand 'author'."])
})
