/** What the actions on lists say when a name is there twice, SharePoint keeps a column for itself, somebody is faster, or half an answer comes (ACT-3, #2137). */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { microsoftWorld } from './microsoft-world.ts'

const w = microsoftWorld()
const site = 'https://fabrikam.sharepoint.com/sites/finance'
const APPROVALS = `${site}/Lists/Approvals`
beforeEach(() => w.tell('site', { site: 'Finance', app: 'manage', owners: ['mia'] }))
/** One answer comes otherwise. */
const instead = (of: RegExp, change: (body: any) => unknown) => w.onTheWay(async ([method, { pathname }], send) => {
  const answer = await send()
  return method === 'GET' && of.test(decodeURIComponent(pathname)) ? Response.json(change(await answer.json()), { status: answer.status }) : answer
})
const columns = (change: (column: any) => any) => instead(/\/columns$/, ({ value, ...body }) => ({ ...body, value: value.map(change) }))
const make = async (names: string[]): Promise<string> => (await w.out('make-list', { site, name: 'Odd', columns: names.map((name) => ({ name, kind: 'text' })) })).list

describe('a column', () => {
  test('takes entries only from a list of the same site', async () => {
    const other = await w.out('make-site-below', { site, name: 'Below' }).catch(async () => { await w.tell('site', { site: 'Finance', app: 'fullcontrol' }); return w.out('make-site-below', { site, name: 'Below' }) })
    const { list } = await w.out('make-list', { site: other.site ?? other.link, name: 'Suppliers' })
    await w.refused('add-list-column', { list: APPROVALS, name: 'Supplier', kind: 'lookup', fromList: list }, /only from a list of the same site/)
  })
  test('with a name that two have is not guessed, and none gets the name of another one', async () => {
    const list = await make(['One', 'Two'])
    await w.refused('change-list-column', { list, column: 'Two', name: 'ONE' }, /has a column "ONE" already/)
    columns((column) => (column.name === 'Two' ? { ...column, displayName: 'One' } : column))
    await w.refused('change-list-column', { list, column: 'One', about: 'x' }, /several columns "One"\. Say the number from "list-columns"/)
  })
  test('that SharePoint keeps as it is, is neither changed nor deleted', async () => {
    const list = await make(['One', 'Two'])
    for (const kept of [{ isSealed: true }, { calculated: { outputType: 'text' } }, { isDeletable: false }]) {
      columns((column) => (column.name === 'One' ? { ...column, ...kept } : column))
      if (kept.isDeletable !== false) await w.refused('change-list-column', { list, column: 'One', about: 'x' }, /SharePoint keeps the column "One"/)
      await w.refused('delete-list-column', { list, column: 'One' }, /SharePoint keeps the column "One"/)
    }
  })
  test('is only deleted when all entries were seen', async () => {
    const list = await make(['One'])
    instead(/\/items$/, ({ value: _, ...body }) => body)
    await w.refused('delete-list-column', { list, column: 'One' }, /./, 'bad_answer')
  })
})

describe('a list', () => {
  test('with more columns than SharePoint makes in a while is refused before anything is made', async () => {
    await w.refused('make-list', { site, name: 'Wide', columns: Array.from({ length: 101 }, (_, at) => ({ name: `C${at}`, kind: 'text' })) }, /at most|too many/)
  })
  test('somebody makes one with this name a moment before', async () => {
    let isDone = false
    w.onTheWay(async ([method, { pathname }], send) => {
      if (method === 'POST' && pathname.endsWith('/lists') && !isDone) { isDone = true; await w.tell('list', { site: 'Finance', name: 'Bills' }) }
      return send()
    })
    expect(await w.ask('make-list', { site, name: 'Bills' })).toMatchObject({ kind: 'not_sent', message: expect.stringMatching(/has a list "Bills" already/) })
  })
  test('that is a library has no files at its entries', async () => {
    await w.tell('site', { site: 'Finance', app: 'fullcontrol' })
    await w.tell('file', { in: 'Finance/Contracts', path: 'Loan.txt', text: 'x' })
    const token = await w.graph.asPerson('mia', 'Sites.Read.All')
    const { id, parentReference } = ((await w.graph.call(token, 'GET', '/sites/fabrikam.sharepoint.com:/sites/finance:/lists')) as any).body.value.find(({ displayName }: any) => displayName === 'Contracts')
    await w.refused('list-item-files', { list: `${parentReference.siteId}/${id}`, item: '1' } as JsonObject, /is a library/)
  })
  test('half an answer about its place or its folders is no good answer', async () => {
    instead(/\/lists\(guid'[^']+'\)$/, ({ RootFolder: _, ...body }) => body)
    await w.refused('list-folders-in-list', { list: APPROVALS }, /./, 'bad_answer')
    instead(/\/Folders$/, ({ value: _, ...body }) => body)
    await w.refused('list-folders-in-list', { list: APPROVALS }, /./, 'bad_answer')
    w.onTheWay((_, send) => send())
    await w.refused('list-folders-in-list', { list: APPROVALS, folder: '../x' }, /"\.\." is no folder/)
  })
})

test('a file that is too large hangs on no entry, and the way to keep it is named', async () => {
  const { item } = await w.out('add-list-item', { list: APPROVALS, fields: { Title: 'Loan' } }).catch(() => ({ item: '1' }))
  await w.refused('add-item-file', { list: APPROVALS, item, content: w.file('Recording.mp4', new Uint8Array(100 * 1024 * 1024 + 1), 'video/mp4') }, /has 101 MB, and one at an entry has at most 100 MB here\. Put it into a library/)
})
