/**
 * KNW-2 (#1941) against PostgreSQL, through the routes: a page is deleted with everything below it and brought back together.
 *
 * - The normal way: "Research" with pages, files and folders on three levels is told by number, deleted, listed, and brought back as it
 *   was: ids, names, order, texts, links, passages, versions. A page, a file and an empty folder alone, too.
 * - Refused, and nothing changes: another number than the person was told, something in it that they may not open, what a source keeps,
 *   a file that proves a document's earlier history.
 * - Where it comes back to: where it was, else the top; names and places that something else took meanwhile.
 * - Two at once and the same request twice: once.
 * - Who: a Viewer and everybody outside; the organisation's own; a private area; a deletion with something closed in it is told to
 *   nobody who may not open that.
 * - Limits: folders, files and bytes; 30 days, to the millisecond.
 * What rests on the files is in deleting-rests.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KNOWLEDGE_DELETED_DAYS, KnowledgeDeletion, KnowledgeTreeInside, KnowledgeTreeRestored, type KnowledgeTreePage } from '@nexgile/platform-client'
import type { Who } from '../../../specs/private-areas/__tests__/world.ts'
import { purgeDeletions } from '../deleting.ts'
import { treeWorld, type TreeWorld } from './world.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
const missing = '01990000-0000-7000-8000-000000000001'
let t: TreeWorld
let shop = ''

beforeAll(async () => {
  t = await treeWorld({ on: ['specs.knowledge_documents'] })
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
})

const at = (page: KnowledgeTreePage) => ({ fileId: page.file.id })
const inFolder = (folderId: string) => ({ folderId })
let n = 0
const own = (stem: string) => `${stem} ${++n}`

/** Everything that the database says of the knowledge of a place that people see or that rests on it, without when it was written. */
async function all(placeId = shop): Promise<unknown> {
  const sql = t.w.t.admin
  const files = await sql`select id, name, kind, status, folder_id, position, current_version, document_id, source_id, external_id, source_url, source_state, label_id, withdrawn_reason, superseded_by, deletion_id from knowledge_files where project_id = ${placeId} and status <> 'deleted' order by id`
  const folders = await sql`select id, name, parent_id, page_id, position, created_by, created_at from knowledge_folders where project_id = ${placeId} order by id`
  const passages = await sql`select file_id, version, ordinal, text from knowledge_chunks where project_id = ${placeId} order by file_id, version, ordinal`
  const links = await sql`select l.file_id, l.target_type, l.target_id from knowledge_links l join knowledge_files f on f.id = l.file_id where f.project_id = ${placeId} order by 1, 2, 3`
  const documents = await sql`select id, title, markdown from spec_documents where project_id = ${placeId} and kind = 'knowledge' and deleted_at is null order by id`
  return { files, folders, passages, links, documents }
}

/** "Research" with its page, a folder without text, a page with one below it, three pages and two files: 5 pages, 2 files, 1 folder. */
async function research(name = own('Research')) {
  const page = await t.page(name, null, { markdown: `# ${name}\n\nWhat the zebra said.` })
  const first = await t.page(`${name} interview 1`, at(page), { markdown: 'The first zebra.' })
  const folder = (await t.folderOf(page.file.id))!
  const deep = await t.page(`${name} follow-up`, at(first), { markdown: 'It called again.' })
  const third = await t.page(`${name} interview 3`, at(page))
  const numbers = await t.folder('Numbers', folder)
  const table = await t.upload(t.P.pia, shop, `${name}.csv`, 'zebra,1\nlion,2\n', numbers, 'text/csv')
  const letter = await t.upload(t.P.pia, shop, `${name} letter.md`, '# A letter\n\nDear zebra.', folder)
  const last = await t.page(`${name} later`, inFolder(numbers))
  await t.runJobs()
  return { name, page, folder, first, deep, third, numbers, table, letter, last, counts: { pages: 5, files: 2, folders: 1 } }
}

const found = async (who: Who = 'vic', q = 'zebra') => {
  const res = await t.call(who, 'GET', t.of(shop, `/knowledge/search?q=${q}&limit=20`))
  expect(res.status).toBe(200)
  return (res.body as { hits: Array<{ fileId: string }> }).hits.map((h) => h.fileId).sort()
}

/** From now on only these people read the page. */
async function onlyFor(fileId: string, ...people: Who[]): Promise<string> {
  const list = crypto.randomUUID()
  await t.w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${t.A}, ${shop}, ${`Contract ${list}`}, 'contract', true, ${`{${fileId}}`}::uuid[])`
  for (const who of people) await t.w.t.admin`insert into demand_list_members (org_id, list_id, user_id) values (${t.A}, ${list}, ${t.P[who].userId})`
  return list
}

describe('the normal way', () => {
  test('a page with everything on three levels below it: told by number, deleted, listed, and brought back as it was', async () => {
    const r = await research()
    const other = await t.page(own('Prices'), null, { markdown: 'No zebra pays.' })
    await t.runJobs()
    const linked = await t.call('pia', 'POST', t.org(`/documents/${other.documentId}/knowledge-links`), { fileId: r.table.id })
    expect(linked.status).toBe(201)
    const before = await all()
    expect(KnowledgeTreeInside.parse(await t.inside(at(r.page)))).toEqual({ counts: r.counts, hidden: 0, refused: null })
    // a Viewer may ask how much is in it as well
    expect(await t.inside(at(r.page), 'vic')).toMatchObject({ counts: r.counts })
    expect(await found()).toContain(r.page.file.id)

    const gone = await t.remove(at(r.page))
    expect(gone.status).toBe(201)
    const deletion = KnowledgeDeletion.parse(gone.body.deletion)
    expect(deletion).toEqual({
      id: deletion.id, kind: 'page', name: r.name, counts: r.counts, deletedBy: { id: t.P.pia.userId, name: 'Pia Private' },
      deletedAt: new Date(t.w.clock.now).toISOString(), goneAt: new Date(t.w.clock.now + KNOWLEDGE_DELETED_DAYS * DAY).toISOString(),
    })
    // nothing of it is anywhere
    expect(await t.names()).not.toContain(`${r.name} (4)`)
    for (const id of [r.page.file.id, r.deep.file.id, r.table.id, r.letter.id]) {
      for (const path of ['', '/text', '/versions/1/preview']) expect([path, (await t.call('pia', 'GET', t.org(`/knowledge/${id}${path}`))).status]).toEqual([path, 404])
    }
    expect((await t.call('pia', 'GET', t.org(`/documents/${r.page.documentId}`))).status).toBe(404)
    expect((await t.call('pia', 'GET', t.tree(shop, `?in=${r.folder}`))).status).toBe(404)
    expect(await found()).toEqual([other.file.id])
    expect((await t.call('pia', 'GET', t.org(`/documents/${other.documentId}/knowledge-links`))).body).toMatchObject({ links: [] })
    expect((await t.deletions('eddie')).map((d) => d.id)).toContain(deletion.id)
    // its names are free
    const same = await t.page(r.name)
    expect((await t.call('pia', 'DELETE', t.org(`/knowledge/${same.file.id}`))).status).toBe(204)

    t.w.clock.now += 5 * DAY
    const back = await t.bringBack(deletion.id, { who: 'eddie' })
    expect(back.status).toBe(200)
    expect(KnowledgeTreeRestored.parse(back.body)).toMatchObject({ item: { kind: 'page', name: r.name, fileId: r.page.file.id, folderId: r.folder, below: 4 }, folderId: null, movedToTop: false, renamed: 0 })
    expect(await all()).toEqual(before)
    expect(await t.names(r.folder)).toEqual(['Numbers (2)', `${r.name} interview 1 (1)`, `${r.name} interview 3`, `${r.name} letter.md`])
    expect(await found()).toEqual([other.file.id, r.page.file.id, r.first.file.id, r.letter.id, r.table.id].sort())
    expect((await t.call('vic', 'GET', t.org(`/knowledge/${r.letter.id}/versions/1/preview`))).status).toBe(200)
    expect((await t.deletions()).map((d) => d.id)).not.toContain(deletion.id)
    expect((await t.bringBack(deletion.id)).status).toBe(404)
  })

  test('a page, a file and a folder that is empty, each alone; what is below another one stays', async () => {
    const parent = await t.page(own('Parent'))
    const page = await t.page(own('Alone'), at(parent))
    const folder = await t.folder(own('Empty'))
    const file = await t.upload(t.P.pia, shop, `${own('Table')}.csv`, 'a,1\n', folder, 'text/csv')
    await t.runJobs()
    const before = await all()
    for (const [item, kind, counts] of [
      [at(page), 'page', { pages: 1, files: 0, folders: 0 }],
      [{ fileId: file.id }, 'file', { pages: 0, files: 1, folders: 0 }],
      [inFolder(folder), 'folder', { pages: 0, files: 1, folders: 1 }],
    ] as const) {
      const gone = await t.remove(item)
      expect([gone.status, gone.body.deletion.kind, gone.body.deletion.counts]).toEqual([201, kind, counts])
      expect((await t.bringBack(gone.body.deletion.id)).status).toBe(200)
      expect(await all()).toEqual(before)
    }
    const empty = await t.folder(own('Nothing in it'), folder)
    const gone = await t.remove(inFolder(empty))
    expect(gone.body.deletion.counts).toEqual({ pages: 0, files: 0, folders: 1 })
    const back = await t.bringBack(gone.body.deletion.id)
    expect(back.body).toMatchObject({ item: { kind: 'folder', folderId: empty, fileId: null }, folderId: folder })
  })

  test('the order that people made is there again, also where something else took its place', async () => {
    const top = await t.folder(own('Ordered'))
    const pages: KnowledgeTreePage[] = []
    for (const name of ['c', 'a', 'b']) pages.push(await t.page(name, inFolder(top), { after: pages.length === 0 ? null : at(pages.at(-1)!) }))
    expect(await t.names(top)).toEqual(['c', 'a', 'b'])
    const gone = await t.remove(at(pages[1]!))
    expect(await t.names(top)).toEqual(['c', 'b'])
    // a new one goes exactly where it stood: it gets the same key
    const [{ position }] = (await t.w.t.admin`select deleted_from ->> 'position' as position from knowledge_files where id = ${pages[1]!.file.id}`) as [{ position: string }]
    const taker = await t.page('taker', inFolder(top), { after: at(pages[0]!) })
    await t.w.t.admin`update knowledge_files set position = ${position} where id = ${taker.file.id}`
    expect((await t.bringBack(gone.body.deletion.id)).status).toBe(200)
    expect(await t.names(top)).toEqual(['c', 'taker', 'a', 'b'])
    const keys = (await t.w.t.admin`select position from knowledge_files where folder_id = ${top} and position is not null`) as Array<{ position: string }>
    expect(new Set(keys.map((k) => k.position)).size).toBe(4)
  })

  test('three deletions, one inside the other: each comes back by itself', async () => {
    const r = await research()
    const before = await all()
    const deep = await t.remove(at(r.deep))
    const middle = await t.remove(at(r.first))
    expect(middle.body.deletion.counts).toEqual({ pages: 1, files: 0, folders: 0 })
    const whole = await t.remove(at(r.page))
    expect(whole.body.deletion.counts).toEqual({ pages: 3, files: 2, folders: 1 })
    expect((await t.deletions()).slice(0, 3).map((d) => d.name)).toEqual([r.name, `${r.name} interview 1`, `${r.name} follow-up`])
    // the outer one first, then what was in it, back to where each was
    for (const d of [whole, middle, deep]) expect((await t.bringBack(d.body.deletion.id)).body).toMatchObject({ movedToTop: false, renamed: 0 })
    // the page of the first interview lost its folder when what was below it went alone, and got a new one: everything else is as it was
    expect(await t.names(r.folder)).toEqual(['Numbers (2)', `${r.name} interview 1 (1)`, `${r.name} interview 3`, `${r.name} letter.md`])
    const ids = (state: unknown) => (state as { files: Array<{ id: string; name: string }> }).files.map((f) => `${f.id} ${f.name}`)
    expect(ids(await all())).toEqual(ids(before))
  })
})

describe('refused, and nothing is changed', () => {
  const nothing = async (run: () => Promise<{ status: number; code: string; reason: string }>, answer: [number, string, string]) => {
    const before = await all()
    const res = await run()
    expect([res.status, res.code, res.reason]).toEqual(answer)
    expect(await all()).toEqual(before)
  }

  test('another number than the person was told: the new one is in the answer', async () => {
    const r = await research()
    const { counts } = await t.inside(at(r.page))
    await t.page(own('Interview'), at(r.page), { who: 'eddie' })
    await nothing(() => t.remove(at(r.page), { counts }), [409, 'conflict', 'changed'])
    const told = (await t.call('pia', 'POST', t.tree(shop, '/deletions'), { item: at(r.page), counts })).body as { error: { details: { counts: unknown } } }
    expect(told.error.details.counts).toEqual({ ...counts, pages: 6 })
    for (const wrong of [{ ...counts, pages: 6, files: 1 }, { ...counts, pages: 6, folders: 0 }]) await nothing(() => t.remove(at(r.page), { counts: wrong }), [409, 'conflict', 'changed'])
    expect((await t.remove(at(r.page), { counts: { ...counts, pages: 6 } })).status).toBe(201)
  })

  test('something in it that only other people may open: how many, not which', async () => {
    const r = await research()
    await onlyFor(r.deep.file.id, 'lead')
    expect(await t.inside(at(r.page))).toEqual({ counts: { pages: 4, files: 2, folders: 1 }, hidden: 1, refused: 'hidden' })
    await nothing(() => t.remove(at(r.page)), [409, 'conflict', 'hidden'])
    const words = (await t.call('pia', 'POST', t.tree(shop, '/deletions'), { item: at(r.page), counts: { pages: 4, files: 2, folders: 1 } })).text
    expect(words).not.toContain(r.deep.file.id)
    expect(words).not.toContain('follow-up')
    // who may open all of it may delete it, and it is told to nobody else
    const gone = await t.remove(at(r.page), { who: 'lead' })
    expect([gone.status, gone.body.deletion.counts]).toEqual([201, r.counts])
    const { id } = gone.body.deletion
    expect((await t.deletions('lead')).map((d) => d.id)).toContain(id)
    expect((await t.deletions('pia')).map((d) => d.id)).not.toContain(id)
    expect((await t.bringBack(id, { who: 'pia' })).status).toBe(404)
    expect((await t.call('pia', 'DELETE', t.tree(shop, `/deletions/${id}`))).status).toBe(404)
    expect((await t.bringBack(id, { who: 'lead' })).status).toBe(200)
  })

  test('a folder without text below a page that only other people may open is not counted for the rest', async () => {
    const page = await t.page(own('Contracts'))
    const closed = await t.page('Salaries', at(page))
    await t.page('2026', at(closed))
    await t.folder('Drafts', await t.folderOf(closed.file.id))
    await onlyFor(closed.file.id, 'lead')
    expect(await t.inside(at(page))).toEqual({ counts: { pages: 1, files: 0, folders: 0 }, hidden: 2, refused: 'hidden' })
    expect(await t.inside(at(page), 'lead')).toEqual({ counts: { pages: 3, files: 0, folders: 1 }, hidden: 0, refused: null })
  })

  test('what a connected source keeps, and a folder that holds some of it', async () => {
    const above = await t.folder(own('With a source'))
    const kept = await t.folder('From there', above)
    const file = await t.upload(t.P.pia, shop, `${own('Copied')}.md`, 'Kept there.', kept)
    const source = crypto.randomUUID()
    await t.w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name) values (${source}, ${t.A}, ${shop}, 'library', ${own('Library')})`
    await t.w.t.admin`update knowledge_files set source_id = ${source}, external_id = 'x', source_state = 'current' where id = ${file.id}`
    for (const item of [{ fileId: file.id }, inFolder(kept), inFolder(above)]) {
      expect(await t.inside(item)).toMatchObject({ refused: 'connected' })
      await nothing(() => t.remove(item), [409, 'conflict', 'connected'])
    }
  })

  test('a file that proves an entry of a document’s earlier history', async () => {
    const r = await research()
    await t.w.t.admin`insert into spec_past_versions (id, org_id, project_id, document_id, state, origin, dated_on, taken_over_at, proof_file_id, proof_file_version, proof_file_name, proof_sha256)
      values (${crypto.randomUUID()}, ${t.A}, ${shop}, ${r.page.documentId}, 'taken_over', 'file', '2026-05-01', now(), ${r.table.id}, 1, 'Table.csv', ${'0'.repeat(64)})`
    expect(await t.inside(at(r.page))).toMatchObject({ refused: 'proof', counts: r.counts })
    await nothing(() => t.remove(at(r.page)), [409, 'file_is_proof', ''])
    await t.w.t.admin`delete from spec_past_versions where proof_file_id = ${r.table.id}`
    expect((await t.remove(at(r.page))).status).toBe(201)
  })

  test('nothing that is there: gone, of another place, both, neither, wrong counts, or a word that is no id', async () => {
    const page = await t.page(own('There'))
    const elsewhere = await t.page(own('Mine'), null, { placeId: await t.areaOf(t.P.pia) })
    const none = { pages: 1, files: 0, folders: 0 }
    for (const item of [{ fileId: missing }, { folderId: missing }, at(elsewhere)]) expect((await t.remove(item, { counts: none })).status).toBe(404)
    for (const body of [
      {}, { item: at(page) }, { item: { ...at(page), folderId: missing }, counts: none }, { item: {}, counts: none }, { item: { fileId: 'x' }, counts: none },
      { item: at(page), counts: { pages: -1, files: 0, folders: 0 } }, { item: at(page), counts: { pages: 1.5, files: 0, folders: 0 } }, { item: at(page), counts: { pages: 1 } }, { item: at(page), counts: none, force: true },
    ]) expect([body, (await t.call('pia', 'POST', t.tree(shop, '/deletions'), body)).status]).toEqual([body, 400])
    for (const query of ['', `?fileId=${page.file.id}&folderId=${missing}`, '?fileId=x']) expect([query, (await t.call('pia', 'GET', t.tree(shop, `/inside${query}`))).status]).toEqual([query, 400])
    for (const query of ['?limit=0', '?limit=101', '?cursor=x', `?cursor=${Buffer.from('["x",1]').toString('base64url')}`]) expect([query, (await t.call('pia', 'GET', t.tree(shop, `/deletions${query}`))).status]).toEqual([query, 400])
    expect((await t.bringBack(missing)).status).toBe(404)
    expect((await t.call('pia', 'POST', t.tree(shop, '/deletions/x/restore'), {})).status).toBe(400)
    expect((await t.inside(at(page))).counts).toEqual(none)
  })
})

describe('where it comes back to', () => {
  test('to the top when the folder it was in is gone; with all that was below it', async () => {
    const home = await t.folder(own('Home'))
    const page = await t.page(own('Research'), inFolder(home))
    const child = await t.page('Below', at(page))
    const { deletion } = (await t.remove(at(page))).body
    expect((await t.call('pia', 'DELETE', t.org(`/knowledge-folders/${home}`))).status).toBe(204)
    const back = await t.bringBack(deletion.id)
    expect([back.status, back.body]).toMatchObject([200, { movedToTop: true, folderId: null, renamed: 0, item: { fileId: page.file.id, below: 1 } }])
    expect(await t.names((await t.folderOf(page.file.id))!)).toEqual(['Below'])
    expect((await t.call('vic', 'GET', t.org(`/knowledge/${child.file.id}`))).status).toBe(200)
  })

  test('to the top when the folder it was in went deeper meanwhile, so that it would have more than five levels', async () => {
    const home = await t.folder(own('Home'))
    const page = await t.page(own('Research'), inFolder(home))
    await t.page('Level 3', at(await t.page('Level 2', at(page))))
    const { deletion } = (await t.remove(at(page))).body
    // four levels are above it now
    let deeper: string | null = null
    for (const name of [own('One'), 'Two']) deeper = await t.folder(name, deeper)
    expect((await t.move(inFolder(home), inFolder(deeper!))).status).toBe(200)
    const back = await t.bringBack(deletion.id)
    expect([back.status, back.body]).toMatchObject([200, { movedToTop: true, folderId: null }])
    // where there is room for it, it goes back
    const again = (await t.remove(at(page))).body.deletion
    expect((await t.bringBack(again.id)).body).toMatchObject({ movedToTop: false, folderId: null })
  })

  test('to the top when a connected source has the folder it was in by now', async () => {
    const home = await t.folder(own('Library'))
    const page = await t.page(own('Research'), inFolder(home))
    const { deletion } = (await t.remove(at(page))).body
    const source = crypto.randomUUID()
    await t.w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name) values (${source}, ${t.A}, ${shop}, 'library', ${own('Library')})`
    const theirs = await t.upload(t.P.pia, shop, `${own('Copied')}.md`, 'Kept there.', home)
    await t.w.t.admin`update knowledge_files set source_id = ${source}, external_id = 'y', source_state = 'current' where id = ${theirs.id}`
    await t.w.t.admin`update knowledge_folders set created_by = null where id = ${home}`
    expect((await t.bringBack(deletion.id)).body).toMatchObject({ movedToTop: true, folderId: null, item: { fileId: page.file.id } })
  })

  test('names that something else got meanwhile get a number: the page with its folder and title, a file, a folder', async () => {
    const r = await research()
    const { deletion } = (await t.remove(at(r.page))).body
    const taken = await t.page(r.name)
    await t.page('Below the new one', at(taken))
    await t.upload(t.P.pia, shop, `${r.name}.csv`, 'other,1\n', undefined, 'text/csv')
    const back = await t.bringBack(deletion.id)
    expect([back.status, back.body]).toMatchObject([200, { renamed: 2, movedToTop: false, item: { name: `${r.name} (2)`, fileId: r.page.file.id } }])
    const [row] = (await t.w.t.admin`select f.name as file, k.name as folder, d.title from knowledge_files f join knowledge_folders k on k.page_id = f.id join spec_documents d on d.id = f.document_id where f.id = ${r.page.file.id}`) as Array<Record<string, string>>
    expect(row).toEqual({ file: `${r.name} (2)`, folder: `${r.name} (2)`, title: `${r.name} (2)` })
    expect(await t.names(r.numbers)).toEqual([`${r.name} (2).csv`, `${r.name} later`])
    expect(await t.names()).toContain(`${r.name} (1)`)
  })

  test('below a page that only some people may open, and which is gone by now: only after somebody said that everybody may open it', async () => {
    const closed = await t.page(own('Contract'), null, { who: 'lead' })
    const below = await t.page(own('Annex'), at(closed), { who: 'lead' })
    await onlyFor(closed.file.id, 'lead')
    const { deletion } = (await t.remove(at(below), { who: 'lead' })).body
    // who does not see the page above is not told of what was below it
    expect((await t.deletions('pia')).map((d) => d.id)).not.toContain(deletion.id)
    expect((await t.bringBack(deletion.id, { who: 'pia', openToAll: true })).status).toBe(404)
    const above = (await t.remove(at(closed), { who: 'lead' })).body.deletion
    const refused = await t.bringBack(deletion.id, { who: 'lead' })
    expect([refused.status, refused.code, refused.reason]).toEqual([409, 'conflict', 'would_open'])
    expect((await t.call('pia', 'GET', t.org(`/knowledge/${below.file.id}`))).status).toBe(404)
    // with the page above back, it needs no question
    expect((await t.bringBack(above.id, { who: 'lead' })).status).toBe(200)
    expect((await t.bringBack(deletion.id, { who: 'lead' })).body).toMatchObject({ movedToTop: false })
    expect((await t.call('pia', 'GET', t.org(`/knowledge/${below.file.id}`))).status).toBe(404)
    // and without it, it is open at the top when they said so
    const again = (await t.remove(at(below), { who: 'lead' })).body.deletion
    await t.remove(at(closed), { who: 'lead' })
    expect((await t.bringBack(again.id, { who: 'lead', openToAll: true })).body).toMatchObject({ movedToTop: true })
    expect((await t.call('pia', 'GET', t.org(`/knowledge/${below.file.id}`))).status).toBe(200)
  })

  test('into a folder that is not below such a page any more: that is asked too', async () => {
    const closed = await t.page(own('Lease'), null, { who: 'lead' })
    const chapter = await t.page(own('Chapter'), at(closed), { who: 'lead' })
    const page = await t.page(own('Rent'), at(chapter), { who: 'lead' })
    await t.page(own('Term'), at(chapter), { who: 'lead' })
    await onlyFor(closed.file.id, 'lead')
    const { deletion } = (await t.remove(at(page), { who: 'lead' })).body
    expect((await t.move(at(chapter), null, undefined, 'lead', shop, true)).status).toBe(200)
    expect(await t.bringBack(deletion.id, { who: 'lead' })).toMatchObject({ status: 409, reason: 'would_open' })
    expect((await t.bringBack(deletion.id, { who: 'lead', openToAll: true })).body).toMatchObject({ movedToTop: false, folderId: await t.folderOf(chapter.file.id) })
    expect((await t.call('pia', 'GET', t.org(`/knowledge/${page.file.id}`))).status).toBe(200)
  })
})

describe('two at once, and the same twice', () => {
  test('two people delete it, and two bring it back: once each', async () => {
    const r = await research()
    const before = await all()
    const { counts } = await t.inside(at(r.page))
    const deleted = await Promise.all((['pia', 'eddie'] as const).map((who) => t.remove(at(r.page), { who, counts })))
    expect(deleted.map((d) => d.status).sort()).toEqual([201, 404])
    const { id } = deleted.find((d) => d.status === 201)!.body.deletion
    const back = await Promise.all((['pia', 'eddie', 'lead'] as const).map((who) => t.bringBack(id, { who })))
    expect(back.map((d) => d.status).sort()).toEqual([200, 404, 404])
    expect(await all()).toEqual(before)
  })

  test('one deletes it while another one writes a page in it, or moves something out of it: all or nothing', async () => {
    for (let i = 0; i < 6; i++) {
      const r = await research()
      const { counts } = await t.inside(at(r.page))
      const [gone, made, moved] = await Promise.all([
        t.remove(at(r.page), { counts }),
        t.call('eddie', 'POST', t.tree(shop, '/pages'), { name: own('Just now'), markdown: 'x', under: at(r.page) }),
        t.move(at(r.third), null, undefined, 'eddie'),
      ])
      // both before it: one page came and one went, so it is the number that was confirmed, and the new page goes with the others
      if (gone.status === 201 && made.status === 201) {
        expect(moved.status).toBe(200)
        expect((await t.call('pia', 'GET', t.org(`/knowledge/${made.body.file.id}`))).status).toBe(404)
        expect((await t.call('pia', 'GET', t.org(`/knowledge/${r.third.file.id}`))).status).toBe(200)
      } else if (gone.status === 201) expect([made.status, moved.status]).toEqual([404, 404])
      else expect([gone.status, gone.reason]).toEqual([409, 'changed'])
      expect(await t.broken()).toEqual([])
    }
  })

  test('the same request with its key again answers the same, and deletes and brings back once', async () => {
    const page = await t.page(own('Once'))
    const key = crypto.randomUUID()
    const ask = (path: string, body: object, k: string) => t.app.call(t.P.pia, 'POST', t.tree(shop, path), body, { 'Idempotency-Key': k })
    const body = { item: at(page), counts: { pages: 1, files: 0, folders: 0 } }
    const [first, second] = [await ask('/deletions', body, key), await ask('/deletions', body, key)]
    expect([first.status, second.status]).toEqual([201, 201])
    expect(second.body).toEqual(first.body)
    const { id } = (first.body as { deletion: { id: string } }).deletion
    const back = crypto.randomUUID()
    expect((await ask(`/deletions/${id}/restore`, {}, back)).status).toBe(200)
    expect((await ask(`/deletions/${id}/restore`, {}, back)).status).toBe(200)
    expect((await t.call('vic', 'GET', t.org(`/knowledge/${page.file.id}`))).status).toBe(200)
  })
})

describe('who', () => {
  test('a Viewer deletes, lists and brings back nothing; people outside are told nothing', async () => {
    const page = await t.page(own('Ours'))
    const counts = { pages: 1, files: 0, folders: 0 }
    const { id } = (await t.remove(at(await t.page(own('Gone'))))).body.deletion
    for (const [who, status] of [['vic', 403], ['look', 403], ['nora', 404], ['outsider', 404]] as const) {
      const answers = [
        (await t.remove(at(page), { who, counts })).status,
        (await t.call(who, 'GET', t.tree(shop, '/deletions'))).status,
        (await t.bringBack(id, { who })).status,
        (await t.call(who, 'DELETE', t.tree(shop, `/deletions/${id}`))).status,
      ]
      expect([who, answers]).toEqual([who, [status, status, status, status]])
    }
    for (const who of ['nora', 'outsider'] as const) expect((await t.call(who, 'GET', t.tree(shop, `/inside?fileId=${page.file.id}`))).status).toBe(404)
    // by the id of the deletion in another place of the same people, neither
    expect((await t.bringBack(id, { placeId: await t.areaOf(t.P.pia) })).status).toBe(404)
    expect((await t.bringBack(id, { who: 'owner', placeId: 'org' })).status).toBe(404)
    expect((await t.bringBack(id)).status).toBe(200)
  })

  test("the organisation's own: its Owners and Admins", async () => {
    const page = await t.page(own('Handbook'), null, { who: 'admin', placeId: 'org' })
    await t.page('Holidays', at(page), { who: 'admin', placeId: 'org' })
    const refused = await t.remove(at(page), { who: 'pia', placeId: 'org' })
    expect(refused.status).toBe(403)
    const { deletion } = (await t.remove(at(page), { who: 'admin', placeId: 'org' })).body
    expect(deletion.counts).toEqual({ pages: 2, files: 0, folders: 0 })
    expect((await t.call('pia', 'GET', t.tree('org', '/deletions'))).status).toBe(403)
    expect((await t.deletions('owner', 'org')).map((d) => d.id)).toEqual([deletion.id])
    expect((await t.bringBack(deletion.id, { who: 'owner', placeId: 'org' })).body).toMatchObject({ item: { below: 1 }, movedToTop: false })
  })

  test('a private area: its person alone, also the Owner does not see that something was deleted there', async () => {
    const area = await t.areaOf(t.P.pia)
    const page = await t.page(own('Zarquon'), null, { placeId: area })
    await t.page('Zarquon below', at(page), { placeId: area })
    const gone = await t.remove(at(page), { placeId: area })
    expect(gone.status).toBe(201)
    const { id } = gone.body.deletion
    for (const who of ['owner', 'admin', 'lead', 'eddie', 'vic'] as const) {
      expect([who, (await t.call(who, 'GET', t.tree(area, '/deletions'))).status, (await t.bringBack(id, { who, placeId: area })).status]).toEqual([who, 404, 404])
      expect((await t.call(who, 'GET', t.tree(shop, '/inside?fileId=' + page.file.id))).status).toBe(404)
    }
    expect((await t.deletions('lead')).map((d) => d.name).join()).not.toContain('Zarquon')
    expect((await t.bringBack(id, { placeId: area })).body).toMatchObject({ item: { below: 1 }, movedToTop: false })
  })
})

describe('limits', () => {
  test('no room for its folders any more: refused with the reason, and it still waits', async () => {
    const area = await t.areaOf(t.P.eddie)
    const page = await t.page('Big', null, { who: 'eddie', placeId: area })
    await t.page('Below', at(page), { who: 'eddie', placeId: area })
    const { id } = (await t.remove(at(page), { who: 'eddie', placeId: area })).body.deletion
    await t.w.t.admin`insert into knowledge_folders (id, org_id, project_id, name, created_by) select gen_random_uuid(), ${t.A}, ${area}, 'Filler ' || i, ${t.P.eddie.userId} from generate_series(1, 500) i`
    const refused = await t.bringBack(id, { who: 'eddie', placeId: area })
    expect([refused.status, refused.code]).toEqual([422, 'limit_reached'])
    expect((await t.deletions('eddie', area)).map((d) => d.id)).toEqual([id])
    await t.w.t.admin`delete from knowledge_folders where project_id = ${area} and name = 'Filler 500'`
    expect((await t.bringBack(id, { who: 'eddie', placeId: area })).status).toBe(200)
    await t.w.t.admin`delete from knowledge_folders where project_id = ${area} and name like 'Filler %'`
  })

  test('the list goes page by page, the last one first', async () => {
    const area = await t.areaOf(t.P.lead)
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      // two at the same moment: the cursor tells them apart
      if (i % 2 === 0) t.w.clock.now += 1000
      ids.unshift((await t.remove(at(await t.page(`Gone ${i}`, null, { who: 'lead', placeId: area })), { who: 'lead', placeId: area })).body.deletion.id)
    }
    const seen: string[] = []
    let cursor = ''
    for (let i = 0; i < 5 && (i === 0 || cursor); i++) {
      const res = await t.call('lead', 'GET', t.tree(area, `/deletions?limit=2${cursor && `&cursor=${encodeURIComponent(cursor)}`}`))
      const page = res.body as { items: Array<{ id: string }>; nextCursor: string | null }
      seen.push(...page.items.map((d) => d.id))
      cursor = page.nextCursor ?? ''
    }
    expect(seen).toHaveLength(5)
    expect(new Set(seen)).toEqual(new Set(ids))
    expect(seen).toEqual((await t.deletions('lead', area)).map((d) => d.id))
  })

  test('30 days: until then it can come back, from then on it is told to nobody, and the job takes it away', async () => {
    const r = await research()
    const { id } = (await t.remove(at(r.page))).body.deletion
    const deletedAgo = (ms: number) => t.w.t.admin`update knowledge_deletions set deleted_at = ${new Date(t.w.clock.now - ms)} where id = ${id}`
    const objects = (await t.w.t.admin`select o.id from objects o where o.owner_ref = any(array(select 'knowledge_file:' || id from knowledge_files where deletion_id = ${id}))`) as Array<{ id: string }>
    expect(objects.length).toBeGreaterThan(0)
    await deletedAgo(KNOWLEDGE_DELETED_DAYS * DAY - 1)
    expect((await t.deletions()).map((d) => d.id)).toContain(id)
    expect((await purgeDeletions(t.w.t.db, t.w.clock.now)).failed).toEqual([])
    expect((await t.deletions()).map((d) => d.id)).toContain(id)
    await deletedAgo(KNOWLEDGE_DELETED_DAYS * DAY)
    expect((await t.deletions()).map((d) => d.id)).not.toContain(id)
    expect((await t.bringBack(id)).status).toBe(404)
    // one at a time, as many as there are
    const done = await purgeDeletions(t.w.t.db, t.w.clock.now, { batch: 1 })
    expect([done.purged >= 1, done.failed]).toEqual([true, []])
    expect(await purgeDeletions(t.w.t.db, t.w.clock.now)).toEqual({ purged: 0, failed: [] })
    expect(((await t.w.t.admin`select count(*)::int as n from knowledge_deletions where id = ${id}`) as [{ n: number }])[0].n).toBe(0)
    const queued = (await t.w.t.admin`select payload ->> 'fileId' as id from jobs where kind = 'knowledge.purge' and status = 'queued'`) as Array<{ id: string }>
    for (const file of [r.page.file.id, r.deep.file.id, r.table.id, r.letter.id]) expect(queued.map((j) => j.id)).toContain(file)
  })

  test('deleted for good before that: at once, by who may delete', async () => {
    const page = await t.page(own('Secret plan'))
    const { id } = (await t.remove(at(page))).body.deletion
    expect((await t.call('eddie', 'DELETE', t.tree(shop, `/deletions/${id}`))).status).toBe(204)
    expect((await t.call('eddie', 'DELETE', t.tree(shop, `/deletions/${id}`))).status).toBe(404)
    expect((await t.bringBack(id)).status).toBe(404)
    const [row] = (await t.w.t.admin`select status, deletion_id, deleted_from from knowledge_files where id = ${page.file.id}`) as Array<Record<string, unknown>>
    expect(row).toEqual({ status: 'deleted', deletion_id: null, deleted_from: null })
  })
})
