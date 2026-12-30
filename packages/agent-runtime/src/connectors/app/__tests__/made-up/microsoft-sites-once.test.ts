/** Changes of sites, rights, pages and lists (ACT-3, #2137), with a line that breaks at each of their requests. */
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, EDDIE, microsoftWorld } from './microsoft-world.ts'
import { type OnceCase, onceEach } from './microsoft-once.ts'

const w = microsoftWorld()
const site = 'https://fabrikam.sharepoint.com/sites/finance'
const list = `${site}/Lists/Approvals`
const begin = () => w.tell('site', { site: 'Finance', app: 'fullcontrol', owners: ['mia'] })
const file = async (): Promise<{ file: string; library: string }> => {
  await begin()
  const library = (await w.out('find-libraries', { site }))[0].library
  return { library, file: (await w.tell('file', { in: 'Finance', path: 'A/Offer.txt', text: 'One', by: 'adam' })).id }
}
const own = async () => { const its = await file(); await w.out('end-inherited-rights', its); return its }
const rights = async (_: unknown, { file: id, library, site: at, list: its }: any) =>
  (await w.out('read-who-may-open', id ? { file: id, library } : its ? { list: its } : { site: at }))
const page = async (more: JsonObject = {}): Promise<{ site: string; page: string }> => {
  await begin()
  const { page: id } = await w.out('make-page', { site, title: 'Travel', blocks: [{ kind: 'heading', text: 'Limits' }, { kind: 'text', text: 'At most 120.' }], ...more })
  return { site, page: id }
}
const seen = async ({ page: made }: any, { page: id }: any) => { const { version: _, ...its } = await w.out('read-page', { site, page: made ?? id }); return its }
const column = async (more: JsonObject = {}): Promise<{ list: string; column: string }> => {
  await begin()
  return { list, column: (await w.out('add-list-column', { list, name: 'Kind', kind: 'choice', choices: ['A', 'B'], ...more })).column }
}
const columns = async () => (await w.out('list-columns', { list }))
const entry = async (): Promise<JsonObject> => {
  await begin()
  const { id } = await w.tell('list_item', { list: 'Approvals', fields: { Title: 'One' }, files: [{ name: 'a.txt', text: 'A' }] })
  return { list, item: String(id) }
}
const lists = async ({ list: made }: any) => (made ? await w.out('list-columns', { list: made }) : null)

const CASES: OnceCase[] = [
  ['end-inherited-rights', 'its own rights, the same people', file, rights],
  ['inherit-rights-again', 'those from above', own, rights],
  ['give-right', 'one right at a file', async () => ({ ...(await own()), who: EDDIE, may: 'read' }), rights],
  ['give-right', 'one right at a site', async () => { await begin(); return { site, who: ADAM, may: 'read' } }, rights],
  ['take-right-away', 'none is left', async () => { const its = await own(); await w.out('give-right', { ...its, who: EDDIE, may: 'change' }); return { ...its, who: EDDIE } }, rights],
  ['put-rights-back', 'as they were', async () => { const its = await own(); const { before } = await w.out('give-right', { ...its, who: EDDIE, may: 'read' }); return { ...its, before } }, rights],
  ['make-site-below', 'one site', async () => { await begin(); return { site, name: 'Audit 2027', about: 'For the auditors' } }],
  ['delete-site-below', 'one is gone', async () => { await begin(); return { site: (await w.out('make-site-below', { site, name: 'Audit' })).site } }],
  ['make-page', 'one draft with a picture', async () => { await begin(); return { site, title: 'Travel', blocks: [{ kind: 'text', text: 'A' }, { kind: 'picture', picture: w.file('map.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), 'image/png'), alt: 'Map' }] as JsonObject[] } }, seen],
  ['change-page', 'one more block', async () => ({ ...(await page()), blocks: [{ kind: 'text', text: 'New' }], where: 'after' }), seen],
  ['put-page-back', 'as it was', async () => { const its = await page(); const { before, version } = await w.out('change-page', { ...its, title: 'Other', blocks: [{ kind: 'text', text: 'New' }] }); return { ...its, before, version } }, seen],
  ['publish-page', 'everybody sees it', page, seen],
  ['unpublish-page', 'a draft again', async () => { const its = await page(); await w.out('publish-page', its); return its }, seen],
  ['delete-page', 'into the bin', page],
  ['make-list', 'one list with its columns', async () => { await begin(); return { site, name: 'Bills', about: 'x', columns: [{ name: 'Supplier', kind: 'text' }, { name: 'Kind', kind: 'choice', choices: ['A', 'B'] }] as JsonObject[] } }, lists],
  ['change-list', 'and how it was', async () => { await begin(); return { list, name: 'Other', about: 'x', keepsVersions: true } }],
  ['put-list-back', 'as it was', async () => { await begin(); const { list: id, before } = await w.out('change-list', { list, name: 'Other', about: 'x' }); return { list: id, before } }],
  ['delete-list', 'into the bin', async () => { await begin(); return { list } }],
  ['add-list-column', 'one column', async () => { await begin(); return { list, name: 'Kind', kind: 'choice', choices: ['A', 'B'] } }, columns],
  ['change-list-column', 'and how it was', async () => ({ ...(await column()), name: 'Sort', choices: ['A'] }), columns],
  ['put-list-column-back', 'as it was', async () => { const its = await column(); const { before } = await w.out('change-list-column', { ...its, name: 'Sort', choices: ['A'] }); return { ...its, before } }, columns],
  ['delete-list-column', 'none is left', column, columns],
  ['add-item-file', 'one file', async () => ({ ...(await entry()), content: w.file('Order.pdf', 'x') })],
  ['delete-item-file', 'into the bin', async () => ({ ...(await entry()), name: 'a.txt' })],
]
onceEach(w, CASES)
