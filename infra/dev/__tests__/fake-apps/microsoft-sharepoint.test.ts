/**
 * SharePoint's own interface, its pages, its bin, versions and check-out in the made-up Microsoft 365 (ACT-3, #2137): what the real one refuses, this one
 * refuses with the same code. The documents are named in `infra/dev/fake-apps/microsoft/{sharepoint,pages,files}.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { madeUpCertificate, signedInWith } from '../../../../apps/platform-api/test/fakes/certificate.ts'
import { DEV_ENTRA, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { graphOf, refusal } from './graph-help.ts'
import { ask as post, form } from './help.ts'

let apps: FakeApps
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
})
afterAll(() => apps.stop())
const { accountOf, asPerson, call } = graphOf(() => apps)
const HERE = 'https://fabrikam.sharepoint.com/.default'
const FULL = 'SharePoint:AllSites.FullControl'
const LIBRARY = 'b!d8aaeff9-f248-486a-adb0-9654574d8bdf'
let site = ''
/** The token of a person for SharePoint itself, with this right and no larger one. */
const atSharepoint = async (key: string, right = FULL): Promise<string> => (await accountOf(key, 'User.Read', right)).tokenFor(right === FULL ? HERE : right.replace('SharePoint:', 'https://fabrikam.sharepoint.com/'))
let mia = ''
beforeEach(async () => {
  apps.reset()
  await apps.do('microsoft', 'app', { agreed_for_everybody: [FULL] })
  await apps.do('microsoft', 'site', { site: 'Finance', owners: ['mia'], members: ['eddie', 'adam'], visitors: ['victor'] })
  mia = await atSharepoint('mia')
  site = `/sites/${(await call(await asPerson('mia', 'Sites.Read.All'), 'GET', '/sites/fabrikam.sharepoint.com:/sites/finance')).body.id}`
})
const ask = (method: string, path: string, { as = mia, body, headers, of = 'finance' }: { as?: string; body?: unknown; headers?: Record<string, string>; of?: string } = {}) =>
  call(as, method, `${apps.at('fabrikam.sharepoint.com')}/sites/${of}/_api${path}`, body, { accept: 'application/json;odata=minimalmetadata', ...headers })
/** The status, and what SharePoint says to it. */
const said = async (got: ReturnType<typeof ask>): Promise<[number, string]> => {
  const { status, body } = await got
  return [status, body?.['odata.error']?.message?.value ?? body?.error_description ?? '']
}
const listOf = async (name: string): Promise<string> => (await ask('GET', '/web/lists?$select=Id,Title&$top=100')).body.value.find((one: any) => one.Title === name).Id
const levels = [1073741829, 1073741826, 1073741827] as const
const people = async (path: string, as = mia): Promise<Array<[string, string[]]>> =>
  (await ask('GET', `${path}/roleassignments?$expand=Member/Users,RoleDefinitionBindings`, { as })).body.value.map((one: any) => [one.Member.Title, one.RoleDefinitionBindings.map(({ Name }: any) => Name)])

describe('who asks', () => {
  it('has a token for this address, and a program one of its certificate', async () => {
    expect(await said(ask('GET', '/web', { as: await asPerson('mia', 'Sites.ReadWrite.All') }))).toEqual([401, 'Invalid audience URI.'])
    expect(await said(ask('GET', '/web', { as: 'nothing' }))).toEqual([401, 'Invalid issuer or signature.'])
    await apps.do('microsoft', 'app', { application_permissions: ['SharePoint:Sites.FullControl.All'] })
    const { connections, tenantId } = DEV_ENTRA
    const own = async (proof: Record<string, string>) => (await post(`${apps.at('login.microsoftonline.com')}/${tenantId}/oauth2/v2.0/token`, 'POST', form({ grant_type: 'client_credentials', scope: HERE, client_id: connections.clientId, ...proof }))).body.access_token as string
    expect(await said(ask('GET', '/web', { as: await own({ client_secret: connections.clientSecret }) }))).toEqual([401, 'Unsupported app only token.'])
    const certificate = madeUpCertificate()
    await apps.do('microsoft', 'certificate', { pem: certificate.certificate })
    expect((await ask('GET', '/web', { as: await own(signedInWith(certificate, connections.clientId, tenantId, Date.now())) })).status).toBe(200)
    expect((await ask('GET', '/web?$select=Title,ServerRelativeUrl')).body).toEqual({ Title: 'Finance', ServerRelativeUrl: '/sites/finance' })
  })
  it('gets only what the right of the app and the role of the person allow', async () => {
    const reads = await atSharepoint('mia', 'SharePoint:AllSites.Read')
    expect((await ask('GET', '/web/lists', { as: reads })).status).toBe(200)
    expect((await said(ask('GET', '/web/roleassignments', { as: reads })))[0]).toBe(403)
    expect((await said(ask('GET', '/web/roleassignments', { as: await atSharepoint('eddie') })))).toEqual([403, expect.stringContaining('Access is denied')])
    expect((await said(ask('GET', '/web', { as: await atSharepoint('gus') })))[0]).toBe(403)
    expect((await said(ask('GET', '/web', { of: 'nothing' })))[0]).toBe(404)
    expect((await said(ask('GET', '/web/nothing')))[0]).toBe(404)
  })
  it('asks in the language of the interface', async () => {
    expect(await said(ask('GET', '/web/lists?$select=Nothing'))).toEqual([400, expect.stringContaining("'Nothing' is not valid")])
    expect((await said(ask('GET', '/web/lists?$top=0')))[0]).toBe(400)
    const first = (await ask('GET', '/web/lists?$select=Title&$top=2')).body
    expect(first.value).toHaveLength(2)
    const { body } = await call(mia, 'GET', first['odata.nextLink'])
    expect([...first.value, ...body.value].map(({ Title }: any) => Title).sort()).toEqual(['Approvals', 'Contracts', 'Documents'])
    expect(body['odata.nextLink']).toBeUndefined()
    // what lies behind another thing comes only when it is asked for
    expect((await ask('GET', '/web/sitegroups')).body.value[0].Users).toBeUndefined()
    expect((await ask('GET', '/web/sitegroups?$expand=Users')).body.value[0].Users).toHaveLength(1)
  })
})

describe('a list', () => {
  const merge = (id: string, body: unknown, headers: Record<string, string> = { 'if-match': '*' }, as = mia) => ask('POST', `/web/lists(guid'${id}')`, { as, body, headers: { 'x-http-method': 'MERGE', ...headers } })
  it('changes with IF-MATCH only, takes no name twice, and no field that it does not have', async () => {
    const id = await listOf('Approvals')
    expect((await said(merge(id, { Title: 'Yes and no' }, {})))[0]).toBe(412)
    expect((await merge(id, { Title: 'Yes and no', Description: 'What waits' })).status).toBe(204)
    expect((await ask('GET', `/web/lists(guid'${id}')?$select=Title,Description,RootFolder/Name&$expand=RootFolder`)).body).toEqual({ Title: 'Yes and no', Description: 'What waits', RootFolder: { Name: 'Approvals' } })
    expect(await said(merge(id, { Title: 'contracts' }))).toEqual([500, expect.stringContaining('already exists')])
    expect((await said(merge(id, { Hidden: true })))[0]).toBe(400)
    expect((await said(merge(id, { Title: 'x' }, { 'if-match': '*' }, await atSharepoint('victor'))))[0]).toBe(403)
    expect((await said(merge('00000000-0000-4000-8000-000000000000', { Title: 'x' })))[0]).toBe(404)
  })
  it('goes into the bin with its entries, and comes back when its place is free', async () => {
    await apps.do('microsoft', 'list_item', { list: 'Approvals', fields: { Title: 'One' } })
    const id = await listOf('Approvals')
    expect((await ask('POST', `/web/lists(guid'${id}')/recycle()`)).status).toBe(200)
    expect((await said(ask('GET', `/web/lists(guid'${id}')`)))[0]).toBe(404)
    const [{ Id, LeafName }] = (await ask('GET', '/web/RecycleBin')).body.value
    expect(LeafName).toBe('Approvals')
    await apps.do('microsoft', 'list', { site: 'Finance', name: 'Approvals', columns: {} })
    expect((await said(ask('POST', `/web/RecycleBin('${Id}')/restore()`)))[0]).toBe(500)
    await ask('POST', `/web/lists(guid'${await listOf('Approvals')}')/recycle()`)
    expect((await ask('POST', `/web/RecycleBin('${Id}')/restore()`)).status).toBe(200)
    expect((await ask('GET', `/web/lists(guid'${id}')/items?$select=Title`)).body.value).toEqual([{ Title: 'One' }])
    expect((await said(ask('POST', `/web/RecycleBin('${Id}')/restore()`)))[0]).toBe(404)
  })
  it('holds files at its entries, each name once, and none when it is switched off', async () => {
    await apps.do('microsoft', 'list_item', { list: 'Approvals', fields: { Title: 'One' } })
    const [id, at] = [await listOf('Approvals'), (name: string) => `/AttachmentFiles/addUsingPath(decodedUrl='${encodeURIComponent(name.replaceAll("'", "''"))}')`]
    const entry = `/web/lists(guid'${id}')/items(1)`
    const add = (name: string, as = mia) => fetch(`${apps.at('fabrikam.sharepoint.com')}/sites/finance/_api${entry}${at(name)}`, { method: 'POST', body: `Text of ${name}`, headers: { authorization: `Bearer ${as}`, 'content-type': 'application/octet-stream' } })
    const name = "O'Neil #1, 5 % & <b>.txt".replace('<b>', 'ü')
    expect((await add(name)).status).toBe(200)
    expect((await add(name)).status).toBe(500)
    expect((await add('a:b.txt')).status).toBe(500)
    expect((await add('b.txt', await atSharepoint('victor'))).status).toBe(403)
    const [{ FileName, ServerRelativeUrl }] = (await ask('GET', `${entry}/AttachmentFiles`)).body.value
    expect(FileName).toBe(name)
    const got = await fetch(`${apps.at('fabrikam.sharepoint.com')}/sites/finance/_api/web/GetFileByServerRelativePath(decodedurl='${encodeURIComponent(ServerRelativeUrl.replaceAll("'", "''"))}')/$value`, { headers: { authorization: `Bearer ${mia}` } })
    expect(await got.text()).toBe(`Text of ${name}`)
    expect((await ask('POST', `${entry}/AttachmentFiles/getByFileNameAsPath(decodedUrl='${encodeURIComponent(name.replaceAll("'", "''"))}')/recycleObject()`)).status).toBe(200)
    expect((await ask('GET', `${entry}/AttachmentFiles`)).body.value).toEqual([])
    const [{ Id }] = (await ask('GET', '/web/RecycleBin')).body.value
    expect((await ask('POST', `/web/RecycleBin('${Id}')/restore()`)).status).toBe(200)
    expect((await ask('GET', `${entry}/AttachmentFiles`)).body.value).toHaveLength(1)
    await merge(id, { EnableAttachments: false })
    expect((await add('c.txt')).status).toBe(500)
  })
  it('shows its folders, and says when there is none', async () => {
    await apps.do('microsoft', 'list_item', { list: 'Approvals', fields: { Title: '2026' }, is_folder: true })
    await apps.do('microsoft', 'list_item', { list: 'Approvals', fields: { Title: 'In it' }, folder: '2026' })
    const folders = (path: string) => ask('GET', `/web/GetFolderByServerRelativePath(decodedurl='${encodeURIComponent(path)}')/Folders?$select=Name,ItemCount`)
    expect((await folders('/sites/finance/Lists/Approvals')).body.value).toEqual([{ Name: 'Attachments', ItemCount: 0 }, { Name: '2026', ItemCount: 1 }])
    expect((await said(folders('/sites/finance/Lists/Nothing')))[0]).toBe(404)
    expect((await said(folders('/sites/finance/Lists/Approvals/2025')))[0]).toBe(404)
  })
})

describe('rights', () => {
  it('are those of above until somebody ends that, with or without a copy of them', async () => {
    const at = `/web/lists(guid'${await listOf('Approvals')}')`
    expect((await ask('GET', `${at}?$select=HasUniqueRoleAssignments`)).body).toEqual({ HasUniqueRoleAssignments: false })
    expect(await said(ask('POST', `${at}/roleassignments/addroleassignment(principalid=11,roledefid=${levels[1]})`))).toEqual([500, expect.stringContaining('inherits its permissions')])
    await ask('POST', `${at}/breakroleinheritance(copyRoleAssignments=true,clearSubscopes=true)`)
    expect((await people(at)).map(([name]) => name).sort()).toEqual(['Finance Members', 'Finance Owners', 'Finance Visitors'])
    await ask('POST', `${at}/resetroleinheritance`)
    await ask('POST', `${at}/breakroleinheritance(copyRoleAssignments=false,clearSubscopes=true)`)
    // whoever ends it without a copy is the only one who may open it
    expect((await people(at)).map(([name]) => name)).toEqual(['Mia Member'])
  })
  it('come and go one by one, for whom the site knows, and only from an owner', async () => {
    const at = `/web/lists(guid'${await listOf('Approvals')}')`
    await ask('POST', `${at}/breakroleinheritance(copyRoleAssignments=true,clearSubscopes=true)`)
    const change = (what: 'add' | 'remove', who: number, level: number, as = mia) => ask('POST', `${at}/roleassignments/${what}roleassignment(principalid=${who},roledefid=${level})`, { as })
    expect((await said(change('add', 77, levels[1])))[0]).toBe(404)
    const { Id } = (await ask('POST', '/web/ensureuser', { body: { logonName: 'i:0#.f|membership|admin@acme.test' } })).body
    expect((await said(change('add', Id, 5)))[0]).toBe(404)
    expect((await said(change('add', Id, levels[1], await atSharepoint('eddie'))))[0]).toBe(403)
    expect((await said(change('add', Id, levels[1], await atSharepoint('mia', 'SharePoint:AllSites.Manage'))))[0]).toBe(403)
    expect((await change('add', Id, levels[1])).status).toBe(200)
    expect(await people(at)).toContainEqual(['Adam Admin', ['Read']])
    await change('add', Id, levels[2])
    expect((await people(at)).find(([name]) => name === 'Adam Admin')![1].sort()).toEqual(['Contribute', 'Read'])
    await change('remove', Id, levels[1])
    await change('remove', Id, levels[2])
    expect((await people(at)).map(([name]) => name)).not.toContain('Adam Admin')
    expect((await said(ask('GET', `${at}/roleassignments/addroleassignment(principalid=11,roledefid=${levels[1]})`)))[0]).toBe(400)
  })
  it('hold for Microsoft Graph too', async () => {
    const id = await listOf('Approvals')
    const victor = await asPerson('victor', 'Sites.Read.All')
    const read = () => call(victor, 'GET', `${site}/lists/${id}/items`)
    expect((await read()).status).toBe(200)
    await ask('POST', `/web/lists(guid'${id}')/breakroleinheritance(copyRoleAssignments=false,clearSubscopes=true)`)
    expect([403, 404]).toContain((await read()).status)
  })
  it('are given to people and groups of the company, and it says whom it does not know', async () => {
    expect(await said(ask('POST', '/web/ensureuser', { body: { logonName: 'i:0#.f|membership|nobody@acme.test' } }))).toEqual([500, expect.stringContaining('could not be found')])
    const pick = async (words: string) => JSON.parse((await ask('POST', '/SP.UI.ApplicationPages.ClientPeoplePickerWebServiceInterface.clientPeoplePickerResolveUser', { body: { queryParams: { QueryString: words } } })).body.value)
    expect(await pick('accounting@fabrikam.test')).toMatchObject({ IsResolved: true, EntityType: 'FormsRole' })
    expect(await pick('nobody@acme.test')).toMatchObject({ IsResolved: false })
  })
})

describe('the bin', () => {
  it('shows everything to an owner, and to the others what they have thrown away', async () => {
    for (const [path, as] of [['a.txt', 'eddie'], ['b.txt', 'adam']] as const) {
      await apps.do('microsoft', 'file', { in: 'Finance/Contracts', path, text: path, by: as })
      expect((await call(await asPerson(as, 'Files.ReadWrite.All'), 'DELETE', `/drives/${LIBRARY}/root:/${path}`)).status).toBe(204)
    }
    const bin = async (as: string) => (await ask('GET', '/web/RecycleBin', { as })).body.value.map(({ LeafName, DirName }: any) => `${DirName}/${LeafName}`).sort()
    expect(await bin(mia)).toEqual(['sites/finance/Contracts/a.txt', 'sites/finance/Contracts/b.txt'])
    const eddie = await atSharepoint('eddie')
    expect(await bin(eddie)).toEqual(['sites/finance/Contracts/a.txt'])
    const { Id } = (await ask('GET', '/web/RecycleBin')).body.value.find(({ LeafName }: any) => LeafName === 'b.txt')
    expect((await said(ask('POST', `/web/RecycleBin('${Id}')/restore()`, { as: eddie })))[0]).toBe(404)
    expect((await said(ask('GET', '/web/RecycleBin', { as: await atSharepoint('victor') })))[0]).toBe(403)
  })
})

describe('a site below another one', () => {
  const make = (Url: string, more: object = {}, as = mia) => ask('POST', '/web/webinfos/add', { as, body: { parameters: { Url, Title: 'Audit', Description: '', Language: 1033, WebTemplate: 'STS', UseUniquePermissions: false, ...more } } })
  it('is made by an owner, once with each address, and deleted when nothing lies below it', async () => {
    expect((await said(make('audit', { Title: undefined })))[0]).toBe(400)
    expect((await said(make('au dit')))[0]).toBe(500)
    expect((await said(make('audit', {}, await atSharepoint('eddie'))))[0]).toBe(403)
    expect((await make('audit')).status).toBe(200)
    expect((await said(make('audit')))[0]).toBe(500)
    expect((await ask('GET', '/web/ParentWeb?$select=Title', { of: 'finance/audit' })).body).toEqual({ Title: 'Finance' })
    await ask('POST', '/web/webinfos/add', { of: 'finance/audit', body: { parameters: { Url: 'deep', Title: 'Deep', Description: '', Language: 1033, WebTemplate: 'STS', UseUniquePermissions: false } } })
    expect((await said(ask('POST', '/web/deleteobject()')))[0]).toBe(500)
    expect(await said(ask('POST', '/web/deleteobject()', { of: 'finance/audit' }))).toEqual([500, expect.stringContaining('subsites')])
    expect((await ask('POST', '/web/deleteobject()', { of: 'finance/audit/deep' })).status).toBe(200)
    expect((await ask('POST', '/web/deleteobject()', { of: 'finance/audit' })).status).toBe(200)
    expect((await said(ask('GET', '/web', { of: 'finance/audit' })))[0]).toBe(404)
    const { Id } = (await ask('GET', '/web/RecycleBin')).body.value.find(({ LeafName }: any) => LeafName === 'audit')
    expect((await ask('POST', `/web/RecycleBin('${Id}')/restore()`)).status).toBe(200)
    expect((await ask('GET', '/web?$select=Title', { of: 'finance/audit' })).body).toEqual({ Title: 'Audit' })
  })
})

describe('pages', () => {
  const TEXT = { '@odata.type': '#microsoft.graph.textWebPart', innerHtml: '<p>Hotels <b>100</b><script>x()</script></p>' }
  const page = (more: object = {}, webparts: unknown[] = [TEXT]) => ({ '@odata.type': '#microsoft.graph.sitePage', name: 'Limits.aspx', title: 'Limits', canvasLayout: { horizontalSections: [{ layout: 'oneColumn', columns: [{ webparts }] }] }, ...more })
  let writes = ''
  beforeEach(async () => { writes = await asPerson('eddie', 'Sites.ReadWrite.All') })
  const make = (body: unknown, as = writes) => call(as, 'POST', `${site}/pages`, body)
  it('need their kind, a name and a title, and only parts that can be written', async () => {
    for (const wrong of [{ '@odata.type': undefined }, { name: undefined }, { name: 'Limits' }, { name: 'A #1.aspx' }, { title: '' }]) expect([wrong, ...(await refusal(make(page(wrong))))]).toEqual([wrong, 400, 'invalidRequest'])
    for (const part of [{ '@odata.type': '#microsoft.graph.other' }, { '@odata.type': '#microsoft.graph.textWebPart' }, { '@odata.type': '#microsoft.graph.standardWebPart', webPartType: '00000000-0000-4000-8000-000000000000', data: {} }]) expect((await make(page({}, [part]))).status).toBe(400)
    expect((await make(page({ canvasLayout: { horizontalSections: [{ layout: 'twoColumns', columns: [{ webparts: [] }] }] } }))).status).toBe(400)
    const made = await make(page())
    // whoever makes a page has it checked out until it is published
    expect([made.status, made.body.name, made.body.publishingState.level, made.body.publishingState.versionId]).toEqual([201, 'Limits.aspx', 'checkout', '0.1'])
    expect(await refusal(make(page()))).toEqual([409, 'nameAlreadyExists'])
    // a script is taken out, as SharePoint does it
    const { body } = await call(writes, 'GET', `${site}/pages/${made.body.id}/microsoft.graph.sitePage?$expand=canvasLayout`)
    expect(JSON.stringify(body.canvasLayout)).toContain('Hotels')
    expect(JSON.stringify(body.canvasLayout)).not.toContain('script')
  })
  it('are for whoever reads in the site only when they are published, and as they were then', async () => {
    const { body: { id } } = await make(page())
    const victor = await asPerson('victor', 'Sites.Read.All')
    const seen = () => call(victor, 'GET', `${site}/pages/${id}/microsoft.graph.sitePage`)
    expect(await refusal(seen())).toEqual([404, 'itemNotFound'])
    expect((await call(victor, 'POST', `${site}/pages/${id}/microsoft.graph.sitePage/publish`)).status).toBe(403)
    expect((await call(writes, 'POST', `${site}/pages/${id}/microsoft.graph.sitePage/publish`)).status).toBe(204)
    expect((await seen()).body.title).toBe('Limits')
    await call(writes, 'PATCH', `${site}/pages/${id}/microsoft.graph.sitePage`, { '@odata.type': '#microsoft.graph.sitePage', title: 'New limits' })
    expect((await seen()).body.title).toBe('Limits')
    const { title, publishingState } = (await call(writes, 'GET', `${site}/pages/${id}/microsoft.graph.sitePage`)).body
    expect([title, publishingState]).toEqual(['New limits', { level: 'draft', versionId: '1.1' }])
  })
  it('are locked while somebody works on them, and are taken back only when they are published', async () => {
    const { id } = (await apps.do('microsoft', 'page', { site: 'Finance', name: 'Rules.aspx', title: 'Rules', by: 'mia', out: true })) as { id: string }
    expect(await refusal(call(writes, 'PATCH', `${site}/pages/${id}/microsoft.graph.sitePage`, { '@odata.type': '#microsoft.graph.sitePage', title: 'x' }))).toEqual([423, 'resourceLocked'])
    expect(await refusal(call(writes, 'DELETE', `${site}/pages/${id}`))).toEqual([423, 'resourceLocked'])
    const back = () => ask('POST', `/web/GetFileByServerRelativePath(decodedurl='/sites/finance/SitePages/Rules.aspx')/Unpublish(comment='')`)
    expect((await said(back()))[0]).toBe(500)
    await apps.do('microsoft', 'page', { site: 'Finance', name: 'Rules.aspx', id, by: 'mia', published: true })
    expect((await back()).status).toBe(200)
    expect(await refusal(call(await asPerson('victor', 'Sites.Read.All'), 'GET', `${site}/pages/${id}`))).toEqual([404, 'itemNotFound'])
  })
})

describe('versions and check-out', () => {
  const file = `/drives/${LIBRARY}/root:/Loan.txt`
  const as = (person: string) => asPerson(person, 'Files.ReadWrite.All')
  const versions = async () => (await call(await as('eddie'), 'GET', `${file}:/versions`)).body.value.map(({ id, lastModifiedBy }: any) => [id, lastModifiedBy.user.displayName])
  beforeEach(async () => {
    await apps.do('microsoft', 'file', { in: 'Finance/Contracts', path: 'Loan.txt', text: 'One', by: 'eddie' })
    await apps.do('microsoft', 'file', { in: 'Finance/Contracts', path: 'Loan.txt', text: 'Two', by: 'adam' })
  })
  it('keeps each one, and going back makes a new one', async () => {
    expect(await versions()).toEqual([['2.0', 'Adam Admin'], ['1.0', 'Eddie Editor']])
    expect((await call(await as('eddie'), 'POST', `${file}:/versions/1.0/restoreVersion`)).status).toBe(204)
    expect(await versions()).toEqual([['3.0', 'Eddie Editor'], ['2.0', 'Adam Admin'], ['1.0', 'Eddie Editor']])
    expect((await call(await as('eddie'), 'POST', `${file}:/versions/9.0/restoreVersion`)).status).toBe(404)
    expect((await call(await as('victor'), 'POST', `${file}:/versions/1.0/restoreVersion`)).status).toBe(403)
  })
  it('is for one person as long as it is checked out', async () => {
    const [eddie, adam] = [await as('eddie'), await as('adam')]
    expect((await call(eddie, 'POST', `${file}:/checkout`)).status).toBe(204)
    expect((await call(adam, 'POST', `${file}:/checkout`)).status).toBe(423)
    expect((await call(adam, 'PATCH', file, { name: 'Mine.txt' })).status).toBe(423)
    expect((await call(adam, 'POST', `${file}:/checkin`, { comment: 'x' })).status).toBeGreaterThanOrEqual(400)
    expect((await call(eddie, 'POST', `${file}:/checkin`, { comment: 'Read by two people' })).status).toBe(204)
    expect((await call(adam, 'POST', `${file}:/checkout`)).status).toBe(204)
  })
})
