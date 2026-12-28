/**
 * KNW-2 (#1941): a page, a folder or a file is copied with everything below it, through the routes, with the real reading of files and the
 * real editor behind it.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { emlFile } from '@nexgile/file-readers/testing/message-file'
import type { KnowledgeFile, KnowledgeTreeCopied, KnowledgeTreePage, KnowledgeTreeRef } from '@nexgile/platform-client'
import { ApiError } from '../../../http/errors.ts'
import { png } from '../../../specs/__tests__/attachment-fixtures.ts'
import { addImportedImage } from '../../../specs/attachments.ts'
import type { Who } from '../../../specs/private-areas/__tests__/world.ts'
import { usageOf } from '../../files.ts'
import { copyTogether, type CopyEnv } from '../copying.ts'
import { treeWorld, type Ref, type TreeWorld } from './world.ts'

setDefaultTimeout(60_000)

let t: TreeWorld
let shop = ''
beforeAll(async () => {
  t = await treeWorld({ on: ['specs.knowledge_documents', 'specs.knowledge_mail', 'specs.knowledge_copies'] })
  shop = t.project.id
}, 120_000)
afterAll(async () => {
  await t?.close()
})
beforeEach(() => {
  t.w.clock.now += 3_601_000
})
afterEach(async () => {
  expect(await t.broken()).toEqual([])
  expect(await loose()).toEqual([])
})

const at = (page: KnowledgeTreePage) => ({ fileId: page.file.id })
let n = 0
const own = (stem: string) => `${stem} ${++n}`
const sql = <T>(strings: TemplateStringsArray, ...values: unknown[]) => t.w.t.admin(strings, ...values) as unknown as Promise<T[]>
/** Stored bytes that no version, attachment or document has: nothing of a copy that failed may stay. */
const loose = async () => [
  ...(await sql<{ name: string }>`
    select o.class || ' ' || o.file_name as name from objects o where o.state <> 'deleting'
      and not exists (select 1 from knowledge_versions v where v.object_id = o.id) and not exists (select 1 from spec_attachments a where a.object_id = o.id)`),
]
const fileOf = async (fileId: string, who: Who = 'pia'): Promise<KnowledgeFile> => {
  const res = await t.call(who, 'GET', t.org(`/knowledge/${fileId}`))
  expect([res.status, res.text.slice(0, 200)]).toEqual([200, res.text.slice(0, 200)])
  return (res.body as { file: KnowledgeFile }).file
}
const textOf = async (documentId: string | null) => (await sql<{ markdown: string }>`select markdown from spec_documents where id = ${documentId}`)[0]?.markdown.trim()
const hits = async (q: string, who: Who = 'vic') => {
  const res = await t.call(who, 'GET', t.of(shop, `/knowledge/search?q=${q}&limit=20`))
  expect(res.status).toBe(200)
  return (res.body as { hits: Array<{ fileId: string; name: string }> }).hits.map((h) => h.name).sort()
}
/** Reads the queued files, and what is attached to them, which is queued by that. */
async function readAll(): Promise<void> {
  while ((await sql`select 1 from jobs where kind in ('knowledge.ingest', 'knowledge.attachments') and org_id = ${t.A} and status = 'queued' limit 1`).length > 0) await t.runJobs()
}
async function copied(item: KnowledgeTreeRef, under: Ref = null, more: Parameters<TreeWorld['copy']>[2] = {}): Promise<KnowledgeTreeCopied> {
  const res = await t.copy(item, under, more)
  expect([res.status, res.code, res.reason]).toEqual([201, '', ''])
  return res.body
}
/** The page can be opened only by these people from now on. */
async function onlyFor(fileId: string, ...people: Who[]): Promise<void> {
  const list = crypto.randomUUID()
  await sql`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${t.A}, ${shop}, ${`Contract ${list}`}, 'contract', true, ${`{${fileId}}`}::uuid[])`
  for (const who of people) await sql`insert into demand_list_members (org_id, list_id, user_id) values (${t.A}, ${list}, ${t.P[who].userId})`
}
/** The whole tree below a folder: names, each with what is below it, in their order. */
async function drawn(folderId: string | null, who: Who = 'pia', placeId = shop): Promise<unknown[]> {
  const { items } = await t.level(who, folderId, placeId)
  return Promise.all(items.map(async (i) => (i.folderId ? [i.name, await drawn(i.folderId, who, placeId)] : i.name)))
}

/** Research with two interviews (the second one before the first, with an answer below it), a folder with a table, and an empty folder. */
async function research() {
  const name = own('Research')
  const home = await t.page(name, null, { markdown: `# ${name}\n\nWhat we asked.` })
  const first = await t.page(`${name} Interview 1`, at(home), { markdown: 'The wombat said yes.' })
  const second = await t.page(`${name} Interview 2`, at(home), { markdown: `See [the first](/o/acme/specs/SHOP/knowledge?file=${first.file.id}).`, after: null })
  const answer = await t.page(`${name} Answer`, at(second), { markdown: `Back to ${second.documentId}.` })
  const folderId = (await t.folderOf(home.file.id))!
  const tables = await t.folder('Tables', folderId)
  const table = await t.upload(t.P.pia, shop, `${name} prices.csv`, 'Article,Price\nWombat chair,12.50\n', tables, 'text/csv')
  await t.folder('Empty', folderId)
  await readAll()
  return { name, home, first, second, answer, folderId, tables, table }
}

/** A page with a picture in it. */
async function drawnPage(under: Ref = null): Promise<{ page: KnowledgeTreePage; id: string }> {
  const page = await t.page(own('Drawn'), under)
  const id = Bun.randomUUIDv7()
  const body = png(120, 40)
  await t.w.deps.objects.putFromServer({ orgId: t.A, class: 'spec_attachment', fileName: 'map.png', contentType: 'image/png', body, createdBy: t.P.pia.userId, ownerRef: `spec_attachment:${id}` }, (tx, object) =>
    addImportedImage(tx, t.w.deps.auditSink, { id, projectId: page.file.projectId!, documentId: page.documentId!, name: 'map.png', contentType: 'image/png', sizeBytes: body.byteLength, sha256: object.sha256!, objectId: object.id, width: 120, height: 40 }, { userId: t.P.pia.userId, source: 'person' }))
  await t.write(page.documentId!, `![Map](${t.org(`/attachments/${id}`)})`, t.P.pia)
  return { page, id }
}
/** Bytes that count against the organisation's storage. */
const stored = async () => (await sql<{ bytes: number }>`select bytes::float8 as bytes from storage_usage where org_id = ${t.A}`)[0]!.bytes

describe('the normal way', () => {
  test('a page with everything on three levels below it: the same tree once more, with documents and bytes of its own', async () => {
    const r = await research()
    const before = await drawn(r.folderId)
    const copy = await copied(at(r.home), null, { after: at(r.home) })
    expect(copy).toMatchObject({ folderId: null, counts: { pages: 4, files: 1, folders: 2 }, hidden: 0, leftOut: 0, item: { kind: 'page', name: `${r.name} (2)`, below: 4 } })
    expect(await drawn(copy.item.folderId)).toEqual(JSON.parse(JSON.stringify(before).replaceAll(/"(Research [^"]*?)(\.csv)?"/g, '"$1 (2)$2"')))
    // it stands right behind the other one
    const top = await t.names()
    expect(top.indexOf(`${r.name} (2) (4)`)).toBe(top.indexOf(`${r.name} (4)`) + 1)
    // the other one is as it was
    expect(await drawn(r.folderId)).toEqual(before)

    await readAll()
    const made = await fileOf(copy.item.fileId!)
    expect(made).toMatchObject({ status: 'ready', name: `${r.name} (2)`, currentVersion: 1, folderId: copy.item.folderId })
    expect(made.documentId).not.toBe(r.home.documentId)
    expect(await textOf(made.documentId)).toBe(`# ${r.name}\n\nWhat we asked.`)
    expect(await hits('wombat')).toEqual([`${r.name} Interview 1`, `${r.name} Interview 1 (2)`, `${r.name} prices (2).csv`, `${r.name} prices.csv`])
    // the folder of a page is named after it, also in the lists that know folders only
    const folders = async (top: string | null) => (await sql<{ name: string }>`with recursive down as (select id, name from knowledge_folders where id = ${top} union all select k.id, k.name from down d join knowledge_folders k on k.parent_id = d.id) select name from down order by name`).map((f) => f.name)
    expect(await folders(r.folderId)).toEqual(['Empty', r.name, `${r.name} Interview 2`, 'Tables'])
    expect(await folders(copy.item.folderId)).toEqual(['Empty', `${r.name} (2)`, `${r.name} Interview 2 (2)`, 'Tables'])

    // writing in one of them changes nothing in the other
    await t.write(made.documentId!, 'Only in the copy.', t.P.pia)
    await t.until(async () => (await textOf(made.documentId)) === 'Only in the copy.', 'the text of the copy')
    expect(await textOf(r.home.documentId)).toBe(`# ${r.name}\n\nWhat we asked.`)
  })

  test('what a page of it names of the others is the copy of that one; what is outside stays named as it is', async () => {
    const outside = await t.page(own('Prices'))
    const r = await research()
    const third = await t.page(own('Third'), at(r.second), { markdown: `[Prices](/knowledge?file=${outside.file.id}), [table](/knowledge?file=${r.table.id.toUpperCase()}), folder ${r.tables}` })
    const copy = await copied(at(r.home))
    const ids = new Map((await sql<{ name: string; id: string; documentId: string | null }>`select name, id, document_id as "documentId" from knowledge_files where project_id = ${shop} and status <> 'deleted'`).map((f) => [f.name, f]))
    const [first, second, answer, table, last] = [`${r.name} Interview 1 (2)`, `${r.name} Interview 2 (2)`, `${r.name} Answer (2)`, `${r.name} prices (2).csv`, `${third.file.name} (2)`].map((name) => ids.get(name)!)
    expect(await textOf(second!.documentId)).toContain(`?file=${first!.id}`)
    expect(await textOf(answer!.documentId)).toBe(`Back to ${second!.documentId}.`)
    const [folder] = await sql<{ id: string }>`select id from knowledge_folders where name = 'Tables' and parent_id = ${copy.item.folderId}`
    expect(await textOf(last!.documentId)).toBe(`[Prices](/knowledge?file=${outside.file.id}), [table](/knowledge?file=${table!.id}), folder ${folder!.id}`)
  })

  test('what a copy takes counts in the storage of the organisation, with its pictures', async () => {
    const { page } = await drawnPage()
    await t.upload(t.P.pia, shop, `${own('List')}.md`, 'x'.repeat(5000), (await copied(at(page), at(page))).folderId ?? undefined)
    await readAll()
    const before = await stored()
    const copy = await copied(at(page))
    const [made] = await sql<{ bytes: number }>`
      select sum(o.size_bytes)::float8 as bytes from objects o where o.state = 'ready' and (
        o.id in (select v.object_id from knowledge_versions v join knowledge_files f on f.id = v.file_id where f.folder_id = ${copy.item.folderId})
        or o.id in (select a.object_id from spec_attachments a join knowledge_files f on f.document_id = a.target_id where f.folder_id = ${copy.item.folderId}))`
    expect(made!.bytes).toBeGreaterThan(5000 + 2 * png(120, 40).byteLength)
    expect((await stored()) - before).toBe(made!.bytes)
  })

  test('one page, one file, a folder without text and an empty one; to a place among others', async () => {
    const home = await t.page(own('Home'))
    const page = await t.page(own('Alone'), null, { markdown: '' })
    const file = await t.upload(t.P.pia, shop, `${own('List')}.md`, 'The numbat.')
    const empty = await t.folder(own('Nothing'))
    await readAll()
    const one = await copied(at(page), at(home))
    expect(one).toMatchObject({ counts: { pages: 1, files: 0, folders: 0 }, item: { kind: 'page', folderId: null, name: `${page.file.name} (2)` } })
    // the page above got its folder by that, as with a new page
    expect(one.folderId).toBe(await t.folderOf(home.file.id))
    const two = await copied({ fileId: file.id }, at(home), { after: null })
    expect(two).toMatchObject({ counts: { pages: 0, files: 1, folders: 0 }, item: { kind: 'file' }, folderId: one.folderId })
    const three = await copied({ folderId: empty }, at(home), { after: { fileId: two.item.fileId! } })
    expect(three).toMatchObject({ counts: { pages: 0, files: 0, folders: 1 }, item: { kind: 'folder', fileId: null, below: 0 } })
    // a folder is named within its folder, so there it keeps its name
    expect(await t.names(one.folderId)).toEqual([two.item.name, three.item.name, one.item.name])
    expect((await copied({ folderId: empty })).item.name).toBe(`${three.item.name} (2)`)
  })

  test('pages in an order of their own keep it, and the copy stands where it was put', async () => {
    const home = await t.page(own('Ordered'))
    const pages: KnowledgeTreePage[] = []
    for (const stem of ['One', 'Two', 'Three']) pages.unshift(await t.page(own(stem), at(home), { after: null }))
    const names = pages.map((p) => p.file.name)
    const folderId = (await t.folderOf(home.file.id))!
    expect(await t.names(folderId)).toEqual(names)
    const copy = await copied(at(home))
    expect(await t.names(copy.item.folderId)).toEqual(names.map((name) => `${name} (2)`))
    // a page with others below it, in front of them and between two of them
    const deep = await t.page(own('Deep'))
    await t.page(own('Below'), at(deep))
    const first = await copied(at(deep), at(home), { after: null })
    const third = await copied(at(deep), at(home), { after: at(pages[0]!) })
    expect((await t.level('pia', folderId)).items.map((i) => i.name)).toEqual([first.item.name, names[0]!, third.item.name, names[1]!, names[2]!])
  })

  test('below itself, and into something that is in it: what was there is copied, once', async () => {
    const page = await t.page(own('Self'))
    const inside = await copied(at(page), at(page))
    expect(await drawn((await t.folderOf(page.file.id))!)).toEqual([`${page.file.name} (2)`])
    const again = await copied(at(page), { fileId: inside.item.fileId! })
    expect(again.counts).toEqual({ pages: 2, files: 0, folders: 0 })
    expect(await drawn((await t.folderOf(page.file.id))!)).toEqual([[`${page.file.name} (2)`, [[`${page.file.name} (3)`, [`${page.file.name} (2) (2)`]]]]])
  })

  test('what somebody wrote a second ago is in the copy', async () => {
    const page = await t.page(own('Live'), null, { markdown: 'Before.' })
    await t.write(page.documentId!, 'Written a moment ago.', t.P.eddie)
    // the stored text follows what is written by a moment, so it can still be the one of before
    await sql`update spec_documents set markdown = 'Before.' where id = ${page.documentId}`
    const copy = await copied(at(page))
    expect(await textOf((await fileOf(copy.item.fileId!)).documentId)).toBe('Written a moment ago.')
  })
})

describe('what stays behind, and what cannot be copied', () => {
  const PEOPLE = '# Contacts\n\nAsk Ada: ada.brandtner@web-post.net'

  test('a page that only some may open: not itself, and in a folder it stays behind with what is below it', async () => {
    const r = await research()
    await onlyFor(r.second.file.id, 'pia')
    for (const item of [at(r.second), at(r.answer)]) expect(await t.copy(item)).toMatchObject({ status: 409, reason: 'limited' })
    const copy = await copied(at(r.home))
    expect(copy).toMatchObject({ counts: { pages: 2, files: 1, folders: 2 }, hidden: 0, leftOut: 2 })
    expect(JSON.stringify(await drawn(copy.item.folderId))).not.toMatch(/Interview 2|Answer/)
    // below that page it may go: whoever sees it there may open the page above
    const below = await copied(at(r.answer), at(r.second))
    expect(below.folderId).toBe(await t.folderOf(r.second.file.id))
    // however deep it is below that page
    await t.page(`${r.name} Deeper`, { folderId: await t.folder('Notes', below.folderId) })
    const again = await copied(at(r.home))
    expect(again).toMatchObject({ counts: { pages: 2, files: 1, folders: 2 }, leftOut: 4 })
    expect(JSON.stringify(await drawn(again.item.folderId))).not.toMatch(/Notes|Deeper/)
    expect(await t.copy(at(r.answer), at(r.first))).toMatchObject({ status: 409, reason: 'limited' })
    // who may not open it is told how many there are, and nothing else
    const others = await copied(at(r.home), null, { who: 'eddie' })
    expect(others).toMatchObject({ counts: { pages: 2, files: 1, folders: 2 }, leftOut: 0 })
    expect(others.hidden).toBeGreaterThan(0)
    expect((await t.copy(at(r.second), null, { who: 'eddie' })).status).toBe(404)
    expect((await t.copy(at(r.first), at(r.second), { who: 'eddie' })).status).toBe(404)
  })

  test('what is still read, could not be read or waits for a decision is left out, or says so when it is the thing itself', async () => {
    const folder = await t.folder(own('Mixed'))
    const good = await t.upload(t.P.pia, shop, `${own('Good')}.md`, 'The good quokka.', folder)
    const held = await t.upload(t.P.pia, shop, `${own('Held')}.md`, PEOPLE, folder)
    await readAll()
    const waiting = await t.upload(t.P.pia, shop, `${own('Waiting')}.md`, 'Not read yet.', folder)
    for (const id of [held.id, waiting.id]) expect(await t.copy({ fileId: id })).toMatchObject({ status: 409, reason: 'not_ready' })
    const copy = await copied({ folderId: folder })
    expect(copy).toMatchObject({ counts: { pages: 0, files: 1, folders: 1 }, leftOut: 2 })
    expect(await drawn(copy.item.folderId)).toEqual([(await fileOf(good.id)).name.replace('.md', ' (2).md')])
    await readAll()
    // read, and on the list of what somebody has to look at
    await sql`update knowledge_versions set personal_data = 'listed' where file_id = ${good.id}`
    expect(await t.copy({ fileId: good.id })).toMatchObject({ status: 409, reason: 'not_ready' })
  })

  test('personal data that somebody kept is kept in the copy of a page too, with the reason; of a file it is asked again', async () => {
    const res = await t.call('pia', 'POST', t.tree(shop, '/pages'), { name: own('Team'), markdown: PEOPLE, under: null, keepPersonalData: 'Our own team.' })
    expect([res.status, res.text.slice(0, 200)]).toEqual([201, res.text.slice(0, 200)])
    const page = res.body as KnowledgeTreePage
    const copy = await copied(at(page))
    const decided = async (id: string) => (await sql<{ kind: string; reason: string | null }>`select personal_data as kind, personal_data_decision ->> 'reason' as reason from knowledge_versions where file_id = ${id} order by version desc limit 1`)[0]
    expect(await decided(copy.item.fileId!)).toEqual((await decided(page.file.id))!)
    expect((await decided(copy.item.fileId!))?.reason).toBe('Our own team.')
    const written = async (id: string) => (await sql<{ details: Record<string, unknown> }>`select details from audit_events where action = 'specs.knowledge.personal_data_decided' and target_id = ${id}`).map((e) => e.details)
    expect(await written(copy.item.fileId!)).toEqual(await written(page.file.id))
    expect(await written(page.file.id)).toMatchObject([{ decision: 'keep', reason: 'Our own team.' }])
  })

  test('what a source keeps: a folder with something of a connection is refused, a file of a script stays behind', async () => {
    const folder = await t.folder(own('Wiki'))
    const file = await t.upload(t.P.pia, shop, `${own('Pushed')}.md`, 'From the wiki.', folder)
    await readAll()
    const from = async (kind: 'api' | 'confluence') => {
      const id = Bun.randomUUIDv7()
      await sql`insert into knowledge_sources (id, org_id, project_id, kind, name, created_by) values (${id}, ${t.A}, ${shop}, ${kind}, ${own('Source')}, ${t.P.pia.userId})`
      await sql`update knowledge_files set source_id = ${id}, external_id = '1', source_state = 'current' where id = ${file.id}`
    }
    await from('api')
    expect(await t.copy({ fileId: file.id })).toMatchObject({ status: 409, reason: 'limited' })
    expect(await copied({ folderId: folder })).toMatchObject({ counts: { files: 0, folders: 1 }, leftOut: 1 })
    await from('confluence')
    for (const item of [{ fileId: file.id }, { folderId: folder }]) expect(await t.copy(item)).toMatchObject({ status: 409, reason: 'connected' })
    // into a folder that the connection made
    await sql`update knowledge_folders set created_by = null where id = ${folder}`
    expect(await t.copy(at(await t.page(own('Mine'))), { folderId: folder })).toMatchObject({ status: 409, reason: 'connected' })
  })

  test('no place for it: too deep, a neighbour that went away, a place that is not there; nothing is stored', async () => {
    let under: KnowledgeTreePage | null = null
    const chain: KnowledgeTreePage[] = []
    for (let i = 0; i < 4; i++) chain.push((under = await t.page(own('Level'), under && at(under))))
    const objects = async () => (await sql<{ n: number }>`select count(*)::int as n from objects where org_id = ${t.A}`)[0]!.n
    const before = [await objects(), await t.names()]
    // four levels below the second one would be six
    expect(await t.copy(at(chain[0]!), at(chain[1]!))).toMatchObject({ status: 409, reason: 'too_deep' })
    expect(await t.copy(at(chain[0]!), null, { after: at(chain[2]!) })).toMatchObject({ status: 409, reason: 'neighbour_moved' })
    const missing = '01990000-0000-7000-8000-000000000001'
    expect((await t.copy({ fileId: missing })).status).toBe(404)
    expect((await t.copy({ folderId: missing })).status).toBe(404)
    expect((await t.copy(at(chain[0]!), { fileId: missing })).status).toBe(404)
    expect([await objects(), await t.names()]).toEqual(before)
    // two levels below the fourth one would be six, below the third one they are five
    expect(await t.copy(at(chain[2]!), at(chain[3]!))).toMatchObject({ status: 409, reason: 'too_deep' })
    expect((await copied(at(chain[2]!), at(chain[2]!))).counts.pages).toBe(2)
    // as deep as it goes
    expect((await copied(at(chain[3]!), at(chain[3]!))).folderId).toBe(await t.folderOf(chain[3]!.file.id))
  })
})

describe('what goes along', () => {
  test('label, state, end of its time, owner, "not to be used" and its order; not that an Admin approved it', async () => {
    const add = await t.call('admin', 'POST', t.org('/knowledge-labels'), { name: own('Internal'), origin: 'own', rule: 'allow' })
    expect([add.status, add.text.slice(0, 300)]).toEqual([201, add.text.slice(0, 300)])
    const [label] = await sql<{ id: string }>`select id from knowledge_labels where org_id = ${t.A} order by id desc limit 1`
    const folder = await t.folder(own('Rules'))
    const rule = await t.upload(t.P.pia, shop, `${own('Rule')}.md`, 'The okapi rule.', folder)
    const next = await t.upload(t.P.pia, shop, `${own('Rule')}.md`, 'The new okapi rule.', folder)
    const old = await t.upload(t.P.pia, shop, `${own('Rule')}.md`, 'The oldest okapi rule.', folder)
    const talk = await t.upload(t.P.pia, shop, `${own('Talk')}.md`, 'What was said.', folder)
    await readAll()
    const put = async (who: Who, id: string, path: string, body: object) => {
      const res = await t.call(who, 'PUT', t.org(`/knowledge/${id}/${path}`), body)
      expect([path, res.status, res.text.slice(0, 300)]).toEqual([path, 200, res.text.slice(0, 300)])
    }
    await put('pia', rule.id, 'label', { labelId: label!.id })
    await put('pia', rule.id, 'validity', { validity: { from: '2025-01-01', to: '2027-12-31' } })
    await put('pia', rule.id, 'owner', { owner: { userId: t.P.eddie.userId } })
    await put('admin', rule.id, 'trust', { level: 'approved' })
    await put('admin', talk.id, 'trust', { level: 'conversation' })
    await put('pia', old.id, 'withdrawal', { withdrawn: { reason: 'no_longer_applies', note: 'Since May.' } })
    await put('pia', old.id, 'state', { state: 'replaced', replacedBy: next.id })
    const copy = await copied({ folderId: folder })
    expect(copy.leftOut).toBe(0)
    await readAll()
    const columns = async (id: string) =>
      (await sql<Record<string, unknown>>`
        select label_id, valid_from, valid_to, owner_user_id, trust_set, withdrawn_reason, withdrawn_note, state_set, superseded_by from knowledge_files where id = ${id}`)[0]
    const copyOf = async (id: string) => (await sql<{ id: string }>`select c.id from knowledge_files c join knowledge_files f on f.id = ${id} and c.name = replace(f.name, '.md', ' (2).md') where c.project_id = ${shop}`)[0]!.id
    expect(await columns(await copyOf(rule.id))).toEqual({ ...(await columns(rule.id))!, trust_set: null })
    expect((await columns(rule.id))?.trust_set).toBe('approved')
    expect(await columns(await copyOf(talk.id))).toEqual((await columns(talk.id))!)
    expect((await columns(old.id))?.superseded_by).toBe(next.id)
    // the copy of the new one counts instead of the copy of the old one
    expect(await columns(await copyOf(old.id))).toEqual({ ...(await columns(old.id))!, superseded_by: await copyOf(next.id) })
  })

  test('the pictures of a page are its own: they stay when the other page is gone', async () => {
    const { page, id } = await drawnPage()
    const copy = await copied(at(page))
    const text = await textOf((await fileOf(copy.item.fileId!)).documentId)
    const [, picture] = /attachments\/([0-9a-f-]{36})/.exec(text!)!
    expect(picture).not.toBe(id)
    expect((await t.remove(at(page))).status).toBe(201)
    expect((await t.call('vic', 'GET', t.org(`/attachments/${picture}/info`))).status).toBe(200)
    expect((await t.call('nora', 'GET', t.org(`/attachments/${picture}/info`))).status).toBe(404)
  })

  test('a text that rests on something closed says so in the copy too', async () => {
    const [page, closed] = [await t.page(own('Built')), await t.page(own('Closed'))]
    await onlyFor(closed.file.id, 'pia')
    await sql`insert into document_restricted_sources (id, org_id, document_id, file_id, closed, added_at) values (${Bun.randomUUIDv7()}, ${t.A}, ${page.documentId}, ${closed.file.id}, true, now())`
    const copy = await copied(at(page))
    const { documentId } = await fileOf(copy.item.fileId!)
    expect([...(await sql`select file_id, closed, suggestion_id from document_restricted_sources where document_id = ${documentId}`)]).toEqual([{ file_id: closed.file.id, closed: true, suggestion_id: null }])
  })

  test('an email comes with what is attached to it, once; an attachment alone is a file of its own', async () => {
    const folder = await t.folder(own('Letters'))
    const email = await t.upload(t.P.pia, shop, `${own('Offer')}.eml`, emlFile({ subject: 'Offer', text: 'See the binturong.', attachments: [{ name: `${own('binturong')}.txt`, bytes: 'A binturong sheet.' }] }), folder, 'message/rfc822')
    await readAll()
    const attachedTo = async (id: string) => [...(await sql<{ id: string; status: string; folder_id: string | null }>`select id, status, folder_id from knowledge_files where attached_to = ${id}`)]
    const [sheet] = await attachedTo(email.id)
    const copy = await copied({ folderId: folder })
    expect(copy).toMatchObject({ counts: { files: 1 }, leftOut: 0 })
    await readAll()
    const [mail] = await sql<{ id: string }>`select id from knowledge_files where folder_id = ${copy.item.folderId} and attached_to is null`
    expect(await attachedTo(mail!.id)).toMatchObject([{ status: 'ready', folder_id: copy.item.folderId }])
    const alone = await copied({ fileId: sheet!.id })
    await readAll()
    expect([...(await sql`select attached_to, status from knowledge_files where id = ${alone.item.fileId}`)]).toEqual([{ attached_to: null, status: 'ready' }])
  })
})

describe('who, and where', () => {
  test('a Viewer, somebody without a role and another organisation cannot; nothing is there afterwards', async () => {
    const page = await t.page(own('Ours'))
    const before = await t.names()
    for (const who of ['vic', 'look'] as const) expect([who, (await t.copy(at(page), null, { who })).status]).toEqual([who, 403])
    for (const who of ['nora', 'outsider'] as const) expect([who, (await t.copy(at(page), null, { who })).status]).toEqual([who, 404])
    const bad = await t.app.call(t.P.pia, 'POST', t.tree(shop, '/copies'), { item: at(page) })
    expect(bad.status).toBe(400)
    expect(await t.names()).toEqual(before)
  })

  test("a private area stays private, and nothing goes from one place into another", async () => {
    const area = await t.areaOf(t.P.pia)
    const page = await t.page(own('Zarquon'), null, { placeId: area })
    await t.page(own('Zarquon'), at(page), { placeId: area })
    const copy = await copied(at(page), null, { placeId: area })
    expect(copy.counts.pages).toBe(2)
    for (const who of ['owner', 'admin', 'lead', 'eddie'] as const) {
      expect([who, (await t.call(who, 'GET', t.org(`/knowledge/${copy.item.fileId}`))).status, (await t.copy(at(page), null, { who, placeId: area })).status]).toEqual([who, 404, 404])
    }
    const shared = await t.page(own('Shared'))
    expect((await t.copy(at(page))).status).toBe(404)
    expect((await t.copy(at(shared), at(page), { placeId: area })).status).toBe(404)
    expect((await t.copy(at(shared), at(page))).status).toBe(404)
    const rows = await sql<{ body: string }>`select row_to_json(a)::text as body from spec_activity a where a.org_id = ${t.A} and a.project_id = ${shop}`
    expect(rows.map((r) => r.body).join()).not.toContain('Zarquon')
  })

  test("the organisation's own: by its Admins", async () => {
    const page = await t.page(own('Handbook'), null, { who: 'admin', placeId: 'org' })
    await t.page(own('Holidays'), at(page), { who: 'admin', placeId: 'org' })
    expect((await t.copy(at(page), null, { who: 'pia', placeId: 'org' })).status).toBe(403)
    const copy = await copied(at(page), null, { who: 'owner', placeId: 'org' })
    expect(copy).toMatchObject({ counts: { pages: 2 }, item: { below: 1 } })
    expect((await fileOf(copy.item.fileId!, 'vic')).status).toBeOneOf(['processing', 'ready'])
  })

  test('it is written down who copied what, with numbers and without names', async () => {
    const r = await research()
    const copy = await copied(at(r.home), null, { who: 'eddie' })
    const [row] = await sql<{ actor: string; details: Record<string, unknown> }>`
      select actor_id as actor, details from audit_events where org_id = ${t.A} and action = 'specs.knowledge.tree_copied' order by occurred_at desc, id desc limit 1`
    expect(row).toMatchObject({ actor: t.P.eddie.userId, details: { project_id: shop, pages: 4, files: 1, folders: 2, left_out: 0 } })
    expect(JSON.stringify(row)).not.toContain('Research')
    expect(copy.hidden).toBe(0)
  })
})

describe('all of it or nothing', () => {
  /** Copies with an environment of its own, as the route does. */
  const direct = (item: KnowledgeTreeRef, objects: Partial<CopyEnv['objects']>, config: Partial<CopyEnv['knowledge']['config']> = {}) =>
    copyTogether(
      { db: t.w.t.db, objects: { ...t.w.deps.objects, ...objects }, knowledge: { audit: t.w.deps.auditSink, config: { projectMaxFiles: 2000, orgMaxBytes: 10 ** 10, ...config } }, documents: true, now: () => new Date(t.w.clock.now) },
      { userId: t.P.pia.userId, inApp: true },
      t.A,
      shop,
      { item, under: null },
    )

  test('the bytes cannot be stored: nothing of the copy stays, and the next try works', async () => {
    const r = await research()
    const before = await t.names()
    await drawnPage(at(r.first))
    const usage = await stored()
    let puts = 0
    const [begun, ended]: [string[], string[]] = [[], []]
    const failing = direct(at(r.home), {
      beginServerUpload: async (...a) => {
        const ref = await t.w.deps.objects.beginServerUpload(...a)
        begun.push(ref.uploadId)
        return ref
      },
      putServerPart: (...a) => (++puts === 3 ? Promise.reject(new Error('the store is away')) : t.w.deps.objects.putServerPart(...a)),
      abortServerUpload: async (ref) => {
        await t.w.deps.objects.abortServerUpload(ref)
        ended.push(ref.uploadId)
      },
    })
    await expect(failing).rejects.toThrow('the store is away')
    // the picture that was stored before is gone again, and no upload is left open
    expect(await loose()).toEqual([])
    expect(await stored()).toBe(usage)
    expect(begun.length).toBeGreaterThan(2)
    expect(ended.toSorted()).toEqual(begun.toSorted())
    expect(await t.names()).toEqual(before)
    expect((await direct(at(r.home), {})).counts.pages).toBe(5)
  })

  test('somebody writes in it, adds to it or moves it meanwhile: the copy has what is there at its end; when that never stops, it says so', async () => {
    const r = await research()
    let looks = 0
    const copy = await direct(at(r.home), {
      finishServerUploads: async (...a) => {
        if (++looks === 1) await t.page(`${r.name} Late`, at(r.first))
        return t.w.deps.objects.finishServerUploads(...a)
      },
    })
    expect([looks, copy.counts.pages]).toEqual([2, 5])
    expect(JSON.stringify(await drawn(copy.item.folderId))).toContain(`${r.name} Late (2)`)
    await drawnPage(at(r.first))
    const [before, usage] = [await t.names(), await stored()]
    const never = direct(at(r.home), {
      finishServerUploads: async (...a) => {
        await t.page(own('Again'), at(r.home))
        return t.w.deps.objects.finishServerUploads(...a)
      },
    })
    await expect(never).rejects.toMatchObject({ code: 'conflict', details: { reason: 'changed' } })
    expect((await t.names()).filter((name) => !name.startsWith(r.name))).toEqual(before.filter((name) => !name.startsWith(r.name)))
    // the pictures that were stored for each try are gone
    expect(await loose()).toEqual([])
    expect((await stored()) - usage).toBeLessThan(png(120, 40).byteLength)
  })

  test('more than goes at once, no room for its folders, its files or its bytes', async () => {
    const area = await t.areaOf(t.P.eddie)
    const eddie = { who: 'eddie', placeId: area } as const
    const page = await t.page(own('Big'), null, eddie)
    await t.page(own('Below'), at(page), eddie)
    const folderId = (await t.folderOf(page.file.id))!
    const fill = (parent: string | null, from: number, to: number) => sql`
      insert into knowledge_folders (id, org_id, project_id, parent_id, name, created_by) select gen_random_uuid(), ${t.A}, ${area}, ${parent}::uuid, 'Filler ' || i, ${t.P.eddie.userId} from generate_series(${from}::int, ${to}::int) i`
    // 2 pages and their folder: 197 more are as many as go at once
    await fill(folderId, 1, 198)
    const over = await t.copy(at(page), null, eddie)
    expect([over.status, over.body]).toMatchObject([422, { error: { code: 'limit_reached', details: { limit: 'knowledge_copy_items', max: 200 } } }])
    await sql`delete from knowledge_folders where project_id = ${area} and name = 'Filler 198'`
    expect((await copied(at(page), null, eddie)).counts).toEqual({ pages: 2, files: 0, folders: 197 })
    await fill(null, 1000, 1000 + 500 - 396 - 1)
    const folders = async () => (await sql<{ n: number }>`select count(*)::int as n from knowledge_folders where project_id = ${area}`)[0]!.n
    expect(await folders()).toBe(500)
    const full = await t.copy(at(page), null, eddie)
    expect([full.status, full.body]).toMatchObject([422, { error: { details: { limit: 'knowledge_folders', max: 500 } } }])
    expect(await folders()).toBe(500)
    await sql`delete from knowledge_folders where project_id = ${area} and name like 'Filler %'`

    const files = await t.folder(own('Heavy'), null, area, 'eddie')
    const heavy = await t.upload(t.P.eddie, area, `${own('Heavy')}.md`, 'Heavy.', files)
    await readAll()
    await sql`update knowledge_versions set size_bytes = ${200 * 1024 * 1024 + 1} where file_id = ${heavy.id}`
    const bytes = await t.copy({ folderId: files }, null, eddie)
    expect([bytes.status, bytes.body]).toMatchObject([422, { error: { details: { limit: 'knowledge_copy_bytes' } } }])
    await sql`update knowledge_versions set size_bytes = 6 where file_id = ${heavy.id}`
    expect((await t.copy({ folderId: files }, null, eddie)).status).toBe(201)

    // what a project may hold in files, and what the organisation may store
    const r = await research()
    const { files: used } = await t.w.t.db.withOrg(t.A, (tx) => usageOf(tx, shop), { userId: t.P.pia.userId })
    await expect(direct(at(r.home), {}, { projectMaxFiles: used + 4 })).rejects.toMatchObject({ code: 'limit_reached' })
    expect((await direct(at(r.home), {}, { projectMaxFiles: used + 5 })).counts).toEqual({ pages: 4, files: 1, folders: 2 })
    await expect(direct(at(r.home), {}, { orgMaxBytes: 10 })).rejects.toMatchObject({ code: 'limit_reached' })
    await expect(direct(at(r.home), { assertRoom: () => Promise.reject(new ApiError('quota_exceeded', 'full')) })).rejects.toMatchObject({ code: 'quota_exceeded' })
  })

  test('two at once, and the same request twice: each asked copy once, with a name of its own', async () => {
    const r = await research()
    // beside an upload, which holds the organisation's storage while it takes its place among the files
    const both = await Promise.all([t.copy(at(r.home)), t.copy(at(r.home), null, { who: 'eddie' }), t.copy(at(r.home), null, { who: 'lead' }), t.copy(at(r.home), null, { who: 'owner' }), t.upload(t.P.pia, shop, `${r.name} beside.md`, 'Beside.', r.folderId).then(() => null)])
    const answers = both.flatMap((b) => b ?? [])
    expect(answers.map((b) => [b.status, b.reason])).toEqual([[201, ''], [201, ''], [201, ''], [201, '']])
    expect(answers.map((b) => b.body.item.name).sort()).toEqual([2, 3, 4, 5].map((i) => `${r.name} (${i})`))
    const key = { 'idempotency-key': crypto.randomUUID() }
    const send = () => t.app.call(t.P.pia, 'POST', t.tree(shop, '/copies'), { item: at(r.home), under: null }, key)
    const [first, second] = [await send(), await send()]
    expect([first.status, second.status, second.body]).toEqual([201, 201, first.body])
    expect((await t.level('pia')).items.map((i) => i.name).filter((name) => name.startsWith(r.name)).sort()).toEqual([r.name, ...[2, 3, 4, 5, 6].map((i) => `${r.name} (${i})`)])
  })
})
