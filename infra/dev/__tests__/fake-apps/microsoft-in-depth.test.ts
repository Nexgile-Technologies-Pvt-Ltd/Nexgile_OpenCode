/**
 * What ACT-3 (#2137) added to the lists, the files, the search and the mail of the made-up Microsoft 365. Each refusal has the code that Microsoft's own
 * documents name, and those stand in `infra/dev/fake-apps/microsoft/{lists,files,site-search,mail}.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { graphOf, refusal } from './graph-help.ts'

let apps: FakeApps
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
})
afterAll(() => apps.stop())
const { asPerson, asApp, call } = graphOf(() => apps)
const LIBRARY = '/drives/b!d8aaeff9-f248-486a-adb0-9654574d8bdf'
const FINANCE = '/sites/fabrikam.sharepoint.com:/sites/finance'
beforeEach(() => apps.reset())

describe('the columns of a list', () => {
  let manages = ''
  const columns = (method: string, rest = '', body?: unknown, as = manages) => call(as, method, `${FINANCE}:/lists/Approvals/columns${rest}`, body)
  beforeEach(async () => { manages = await asPerson('olivia', 'Sites.Manage.All') })
  it('are added with one kind and a name of their own, by whoever may manage lists', async () => {
    const made = await columns('POST', '', { name: 'CostCenter', displayName: 'Cost center', text: { maxLength: 20 } })
    expect([made.status, made.body.name, made.body.displayName]).toEqual([201, 'CostCenter', 'Cost center'])
    expect(await refusal(columns('POST', '', { name: 'costcenter', text: {} }))).toEqual([409, 'nameAlreadyExists'])
    expect(await refusal(columns('POST', '', { name: 'Modified', text: {} }))).toEqual([409, 'nameAlreadyExists'])
    for (const wrong of [{ name: 'A' }, { name: 'A', text: {}, number: {} }, { text: {} }]) expect([wrong, (await columns('POST', '', wrong)).status]).toEqual([wrong, 400])
    expect((await columns('POST', '', { name: 'B', text: {} }, await asPerson('olivia', 'Sites.ReadWrite.All'))).status).toBe(403)
  })
  it('change, but not their name or kind, and the title stays', async () => {
    const all = (await columns('GET')).body.value
    const [title, status] = ['Title', 'Status'].map((name) => all.find((one: any) => one.name === name))
    const more = await columns('PATCH', `/${status.id}`, { displayName: 'State', choice: { choices: ['Open', 'Approved', 'Rejected', 'On hold'] } })
    expect([more.status, more.body.displayName, more.body.choice.choices.length]).toEqual([200, 'State', 4])
    expect((await columns('PATCH', `/${status.id}`, { name: 'Other' })).status).toBe(400)
    expect((await columns('PATCH', `/${title.id}`, { choice: { choices: ['a'] } })).status).toBe(400)
    expect((await columns('PATCH', `/${status.id}`, { choice: { choices: [] } })).status).toBe(400)
    expect((await columns('DELETE', `/${title.id}`)).status).toBe(400)
    expect((await columns('DELETE', `/${status.id}`)).status).toBe(204)
    expect(await refusal(columns('PATCH', `/${status.id}`, { displayName: 'x' }))).toEqual([404, 'itemNotFound'])
  })
  it('a list is made with them, once with each name', async () => {
    const make = (body: unknown, as = manages) => call(as, 'POST', `${FINANCE}:/lists`, body)
    const made = await make({ displayName: 'Suppliers', columns: [{ name: 'Country', text: {} }], list: { template: 'genericList' } })
    expect([made.status, made.body.displayName]).toEqual([201, 'Suppliers'])
    expect(await refusal(make({ displayName: 'suppliers' }))).toEqual([409, 'nameAlreadyExists'])
    for (const wrong of [{}, { displayName: ' ' }, { displayName: 'x'.repeat(256) }, { displayName: 'A', columns: {} }]) expect((await make(wrong)).status).toBe(400)
    expect((await make({ displayName: 'B' }, await asPerson('eddie', 'Sites.ReadWrite.All'))).status).toBe(403)
  })
  it('an entry is changed only as it was read', async () => {
    const { id } = (await apps.do('microsoft', 'list_item', { list: 'Approvals', fields: { Title: 'One', Status: 'Open' } })) as { id: string }
    const entry = `${FINANCE}:/lists/Approvals/items/${id}`
    const { eTag } = (await call(manages, 'GET', entry)).body
    await apps.do('microsoft', 'list_item', { list: 'Approvals', id, fields: { Status: 'Approved' }, by: 'adam' })
    expect(await refusal(call(manages, 'PATCH', `${entry}/fields`, { Status: 'Rejected' }, { 'if-match': eTag }))).toEqual([412, 'resourceModified'])
    expect((await call(manages, 'GET', entry)).body.fields.Status).toBe('Approved')
    expect((await call(manages, 'PATCH', `${entry}/fields`, { Status: 'Rejected' }, { 'if-match': (await call(manages, 'GET', entry)).body.eTag })).status).toBe(200)
  })
})

describe('files', () => {
  let eddie = ''
  const at = (path: string, rest = '') => `${LIBRARY}/root:/${path}${rest === '' ? '' : `:${rest}`}`
  beforeEach(async () => {
    eddie = await asPerson('eddie', 'Files.ReadWrite.All')
    await apps.do('microsoft', 'file', { in: 'Finance/Contracts', path: 'Loan.txt', text: 'One', by: 'eddie' })
  })
  it('are copied after a while, and the place of the progress says what went wrong', async () => {
    const root = (await call(eddie, 'GET', `${LIBRARY}/root`)).body.id
    const copy = async (body: object, more = '') => call(eddie, 'POST', `${at('Loan.txt', '/copy')}${more}`, { parentReference: { id: root }, ...body })
    const progress = async (got: Awaited<ReturnType<typeof copy>>) => {
      const seen: string[] = []
      for (let look = 0; look < 5; look++) {
        const response = await fetch(got.headers.get('location')!)
        const { status, error } = (await response.json()) as { status: string; error?: { code: string } }
        seen.push(error ? `${status} ${error.code}` : status)
        if (status !== 'inProgress') break
      }
      return seen
    }
    await apps.do('microsoft', 'sharepoint', { copy_takes: 3 })
    expect(await progress(await copy({ name: 'Copy.txt' }))).toEqual(['inProgress', 'inProgress', 'completed'])
    expect((await call(eddie, 'GET', at('Copy.txt'))).status).toBe(200)
    expect((await progress(await copy({ name: 'Copy.txt' }))).at(-1)).toBe('failed nameAlreadyExists')
    expect((await progress(await copy({ name: 'Copy.txt' }, '?@microsoft.graph.conflictBehavior=rename'))).at(-1)).toBe('completed')
    expect((await copy({ name: 'a:b.txt' })).status).toBe(400)
    expect((await copy({ parentReference: { id: 'nothing' } })).status).toBe(404)
    await apps.do('microsoft', 'sharepoint', { copy_breaks: true })
    expect((await progress(await copy({ name: 'Third.txt' }))).at(-1)).toBe('failed generalException')
  })
  it('with a label of the company are neither changed nor deleted, or only one of them', async () => {
    const label = (more: object) => apps.do('microsoft', 'label', { in: 'Finance/Contracts', path: 'Loan.txt', ...more })
    await label({ name: 'Contract, 10 years' })
    const { name, retentionSettings } = (await call(eddie, 'GET', at('Loan.txt', '/retentionLabel'))).body
    expect([name, retentionSettings.isDeleteAllowed, retentionSettings.isContentUpdateAllowed]).toEqual(['Contract, 10 years', false, false])
    expect((await call(eddie, 'DELETE', at('Loan.txt'))).status).toBe(423)
    await label({ name: 'Contract, 10 years', delete: true })
    expect((await call(eddie, 'DELETE', at('Loan.txt'))).status).toBe(204)
  })
  it('of a library with rules want a check-out, are drafts, or miss a column', async () => {
    const library = (more: object) => apps.do('microsoft', 'library', { in: 'Finance/Contracts', ...more })
    await library({ wants_check_out: true })
    const put = () => call(eddie, 'PUT', at('Loan.txt', '/content'), { two: 2 })
    expect((await put()).status).toBe(423)
    expect((await call(eddie, 'POST', at('Loan.txt', '/checkin'), {})).status).toBe(400)
    expect((await call(eddie, 'POST', at('Loan.txt', '/checkout'))).status).toBe(204)
    expect((await put()).status).toBe(200)
    await library({ needs: 'Cost center' })
    const refused = await call(eddie, 'POST', at('Loan.txt', '/checkin'), { comment: 'x' })
    expect([refused.status, refused.body.error.message]).toEqual([400, expect.stringContaining('Cost center')])
    expect((await call(eddie, 'POST', at('Loan.txt', '/checkin'), { comment: 'x'.repeat(1_024) })).status).toBe(400)
    // what was written since the check-out goes when it is given up
    expect((await call(eddie, 'POST', at('Loan.txt', '/discardCheckout'))).status).toBe(204)
    await expect((await fetch((await call(eddie, 'GET', at('Loan.txt'))).body['@microsoft.graph.downloadUrl'])).text()).resolves.toBe('One')
  })
})

describe('the search', () => {
  const EVERY = ['driveItem', 'listItem', 'site']
  const search = (as: string, more: object = {}, entityTypes: string[] = ['driveItem']) => call(as, 'POST', '/search/query', { requests: [{ entityTypes, query: { queryString: 'travel' }, ...more }] })
  const names = ({ body }: Awaited<ReturnType<typeof search>>) => (body.value[0].hitsContainers[0].hits ?? []).map((hit: any) => hit.resource.name)
  beforeEach(async () => {
    await apps.do('microsoft', 'sharepoint', { search_after: 0 })
    await apps.do('microsoft', 'site', { site: 'Finance', members: ['eddie'], visitors: ['victor'] })
    await apps.do('microsoft', 'file', { in: 'Finance/Contracts', path: 'Travel rules.txt', text: 'Hotels cost 120', by: 'eddie' })
  })
  it('finds what the person may open, and nothing else', async () => {
    expect(names(await search(await asPerson('eddie', 'Files.Read.All')))).toEqual(['Travel rules.txt'])
    expect(names(await search(await asPerson('victor', 'Files.Read.All')))).toEqual(['Travel rules.txt'])
    expect(names(await search(await asPerson('gus', 'Files.Read.All')))).toEqual([])
    expect(names(await search(await asPerson('eddie', 'Files.Read.All'), { query: { queryString: 'trav' } }))).toEqual([])
    expect(names(await search(await asPerson('eddie', 'Files.Read.All'), { query: { queryString: '"trav"* "hotels"' } }))).toEqual(['Travel rules.txt'])
  })
  it('refuses what the real one refuses', async () => {
    const eddie = await asPerson('eddie', 'Files.Read.All')
    expect((await search(await asPerson('eddie', 'Sites.Selected'))).status).toBe(403)
    expect((await search(eddie, {}, EVERY)).status).toBe(403)
    expect((await search(await asPerson('eddie', 'Sites.Read.All'), {}, EVERY)).status).toBe(200)
    for (const wrong of [{ size: 501 }, { from: -1 }, { query: {} }]) expect([wrong, (await search(eddie, wrong)).status]).toEqual([wrong, 400])
    expect((await search(eddie, {}, ['driveItem', 'message'])).status).toBe(400)
    const app = await asApp('Files.Read.All')
    expect((await search(app)).status).toBe(400)
    expect((await search(app, { region: 'EMEA' })).status).toBe(200)
  })
})

describe('the folders of a mailbox', () => {
  let mia = ''
  const folder = (method: string, rest = '', body?: unknown, headers?: Record<string, string>) => call(mia, method, `/me/mailFolders${rest}`, body, headers)
  beforeEach(async () => { mia = await asPerson('mia', 'Mail.ReadWrite') })
  const make = async (displayName: string, below = ''): Promise<string> => (await folder('POST', below === '' ? '' : `/${below}/childFolders`, { displayName })).body.id
  it('are made, renamed and moved, each name once in its place', async () => {
    const bills = await make('Bills')
    const paid = await make('Paid', bills)
    expect(await refusal(folder('POST', '', { displayName: 'bills' }))).toEqual([409, 'ErrorFolderExists'])
    expect((await folder('POST', '', { displayName: '' })).status).toBe(400)
    expect((await folder('PATCH', `/${paid}`, { displayName: 'Paid 2026' })).body.displayName).toBe('Paid 2026')
    expect((await folder('PATCH', '/inbox', { displayName: 'Mine' })).status).toBeGreaterThanOrEqual(400)
    expect(await refusal(folder('POST', `/${bills}/move`, { destinationId: paid }))).toEqual([400, 'ErrorMoveCopyFailed'])
    expect(await refusal(folder('POST', '/inbox/move', { destinationId: bills }))).toEqual([403, 'ErrorMoveDistinguishedFolder'])
    expect(await refusal(folder('POST', `/${paid}/move`, { destinationId: 'nothing' }))).toEqual([404, 'ErrorItemNotFound'])
    expect((await folder('POST', `/${paid}/move`, { destinationId: 'inbox' })).status).toBe(201)
    expect((await folder('GET', '/inbox/childFolders')).body.value.map((one: any) => one.displayName)).toEqual(['Paid 2026'])
    expect((await call(await asPerson('mia', 'Mail.Read'), 'POST', '/me/mailFolders', { displayName: 'x' })).status).toBe(403)
  })
  it('say what came, went and was read since a token, folder by folder', async () => {
    const mail = async (subject: string) => ((await apps.do('microsoft', 'mail', { to: 'mia', from: 'eddie', subject, text: subject })) as { id: string }).id
    const first = await mail('One')
    const start = (await folder('GET', '/inbox/messages/delta?$select=subject')).body
    expect(start.value.map((one: any) => one.subject)).toContain('One')
    const next = async (link: string) => (await call(mia, 'GET', link)).body
    const quiet = await next(start['@odata.deltaLink'])
    expect(quiet.value).toEqual([])
    await mail('Two')
    await call(mia, 'POST', `/me/messages/${first}/move`, { destinationId: await make('Bills') })
    const then = await next(quiet['@odata.deltaLink'])
    expect(then.value.map((one: any) => one.subject ?? one['@removed'].reason).sort()).toEqual(['Two', 'deleted'])
    await apps.do('microsoft', 'mailbox', { mailbox: 'mia', forget_changes: true })
    expect(await refusal(call(mia, 'GET', then['@odata.deltaLink']))).toEqual([410, 'SyncStateNotFound'])
    expect((await folder('GET', "/inbox/messages/delta?$filter=subject eq 'One'")).status).toBe(400)
  })
  it('a mail is copied into another one, and the first stays', async () => {
    const { id } = (await apps.do('microsoft', 'mail', { to: 'mia', from: 'eddie', subject: 'Bill 7', text: 'x', files: [{ name: 'bill.txt', text: '12' }] })) as { id: string }
    const bills = await make('Bills')
    const copy = await call(mia, 'POST', `/me/messages/${id}/copy`, { destinationId: bills })
    expect([copy.status, copy.body.subject, copy.body.id === id]).toEqual([201, 'Bill 7', false])
    expect((await call(mia, 'GET', `/me/messages/${copy.body.id}/attachments`)).body.value).toHaveLength(1)
    expect((await call(mia, 'GET', `/me/messages/${id}`)).status).toBe(200)
    expect(await refusal(call(mia, 'POST', `/me/messages/${id}/copy`, { destinationId: 'nothing' }))).toEqual([404, 'ErrorItemNotFound'])
  })
})
