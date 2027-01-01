/**
 * KNW-2 (#1941) against PostgreSQL, through the routes: pages inside pages.
 *
 * - The normal way: a folder gets a page of its own, two pages below it, and moves with everything below it; no id, address or text
 *   changes. A page that gets its first page below stands where it stood.
 * - The order: by name (folders first, numbers as numbers) until somebody puts something behind another, then as people put it; new ones
 *   go behind what is in an order; many put at one place; page by page.
 * - Refused with a reason: into itself or below it, a sixth level, a file as a parent, a neighbour that is gone, a folder that a
 *   connected source keeps, another place, wrong and too large input; and nothing is stored.
 * - Two people at once, and the same request twice: one result, all or nothing.
 * - Who: a Viewer reads and changes nothing, others get 404; the organisation's own knowledge is its Owners' and Admins'; a private
 *   area is its owner's alone.
 * - The old routes go on: a page renamed, filed, moved away or deleted alone never leaves a folder with a page that is not there.
 * - Fifty moves at random break no link and lose nothing.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KNOWLEDGE_NAME_MAX_CHARS, KnowledgeTreeLevel, KnowledgeTreeMoved, KnowledgeTreePage } from '@nexgile/platform-client'
import { lockKnowledge } from '../../lock.ts'
import { checkMove } from '../place.ts'
import { treeWorld, type Ref, type TreeWorld } from './world.ts'

setDefaultTimeout(60_000)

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

const missing = '01990000-0000-7000-8000-000000000001'
const at = (fileId: string) => ({ fileId })
const inside = (folderId: string) => ({ folderId })
const rowsOf = async (projectId: string) => {
  const [row] = (await t.w.t.admin`
    select (select count(*)::int from knowledge_files where project_id = ${projectId} and status <> 'deleted') as files, (select count(*)::int from knowledge_folders where project_id = ${projectId}) as folders`) as [{ files: number; folders: number }]
  return row
}

describe('the normal way', () => {
  test('a folder gets a page, two pages below it, and moves with all of them; no id changes', async () => {
    const research = await t.folder('Research')
    const old = await t.note(t.P.pia, shop, 'Interview 10.md', 'Said in May', research)
    const archive = await t.folder('Archive 2026')
    const wrote = await t.call('pia', 'PUT', t.tree(shop, `/folders/${research}/page`), { markdown: '# What we asked' })
    expect(wrote.status).toBe(200)
    const page = KnowledgeTreePage.parse(wrote.body)
    expect(page).toMatchObject({ folderId: research, file: { name: 'Research', folderId: research, kind: 'note' } })
    expect(page.documentId).toBeString()

    const second = await t.page('Interview 2', inside(research))
    expect(second.folderId).toBe(research)
    expect(await t.names(research)).toEqual(['Interview 2', 'Interview 10.md'])
    const top = await t.level('vic')
    expect(KnowledgeTreeLevel.parse(top).items.find((i) => i.folderId === research)).toEqual({
      kind: 'page', fileId: page.file.id, folderId: research, documentId: page.documentId, name: 'Research', contentType: page.file.contentType, status: 'processing', needs: null, below: 2, connected: false,
    })

    const moved = await t.move(at(page.file.id), inside(archive))
    expect(moved.status).toBe(200)
    expect(KnowledgeTreeMoved.parse(moved.body)).toMatchObject({ folderId: archive, item: { fileId: page.file.id, folderId: research, below: 2 } })
    const level = await t.level('pia', research)
    expect(level.path).toEqual([{ fileId: null, folderId: archive, name: 'Archive 2026' }, { fileId: page.file.id, folderId: research, name: 'Research' }])
    expect(level.items.map((i) => i.fileId)).toEqual([second.file.id, old.id])
    // the file and its document are the ones from before, and say where they are
    const read = await t.call('vic', 'GET', t.org(`/knowledge/${old.id}`))
    expect(read.body.file).toMatchObject({ id: old.id, documentId: old.documentId, name: 'Interview 10.md', folderId: research })
    expect(moved.body.item.documentId).toBe(page.documentId)
  })

  test('a page that gets its first page below stands where it stood', async () => {
    const box = await t.folder('Prices')
    const [a, b, c] = [await t.page('A', inside(box)), await t.page('B', inside(box)), await t.page('C', inside(box))]
    expect((await t.move(at(c.file.id), inside(box), at(a.file.id))).status).toBe(200)
    expect(await t.names(box)).toEqual(['A', 'C', 'B'])
    const below = await t.page('Exceptions', at(c.file.id))
    expect(await t.folderOf(c.file.id)).toBe(below.folderId)
    expect(await t.names(box)).toEqual(['A', 'C (1)', 'B'])
    expect(await t.names(below.folderId)).toEqual(['Exceptions'])
    // the last one below goes: the page stands there still, with nothing below
    expect((await t.move(at(below.file.id), inside(box), at(b.file.id))).status).toBe(200)
    expect(await t.names(box)).toEqual(['A', 'C', 'B', 'Exceptions'])
    // and the next one uses the same folder
    expect((await t.page('Again', at(c.file.id))).folderId).toBe(below.folderId)
  })

  test('the folder follows the name of its page, and the page that of the folder', async () => {
    const taken = await t.folder('Same name')
    const page = await t.page('Follow me')
    const { folderId } = await t.page('Child of follow', at(page.file.id))
    const folderName = async () => ((await t.w.t.admin`select name from knowledge_folders where id = ${folderId}`) as [{ name: string }])[0].name
    expect(await folderName()).toBe('Follow me')
    expect((await t.call('pia', 'PATCH', t.org(`/knowledge/${page.file.id}`), { name: 'Same name' })).status).toBe(200)
    expect(await folderName()).toBe('Same name (2)')
    expect((await t.level('pia', folderId)).path.map((p) => p.name)).toEqual(['Same name'])
    const renamed = await t.call('pia', 'PATCH', t.org(`/knowledge-folders/${folderId}`), { name: 'Third name' })
    expect(renamed.status).toBe(200)
    expect((await t.call('pia', 'GET', t.org(`/knowledge/${page.file.id}`))).body.file.name).toBe('Third name')
    expect((await t.level('pia', taken)).items).toEqual([])
  })

  test('writing in a folder twice, or by two people at once, gives it one page', async () => {
    const box = await t.folder('Written once')
    const path = t.tree(shop, `/folders/${box}/page`)
    const answers = await Promise.all([t.call('pia', 'PUT', path, { markdown: 'Mine' }), t.call('eddie', 'PUT', path, { markdown: 'Yours' }), t.call('lead', 'PUT', path, {})])
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200])
    expect(new Set(answers.map((r) => r.body.file.id)).size).toBe(1)
    expect(((await t.w.t.admin`select count(*)::int as n from knowledge_files where folder_id = ${box}`) as [{ n: number }])[0].n).toBe(1)
    const again = await t.call('pia', 'PUT', path, { markdown: 'Later' })
    expect([again.status, again.body.file.id]).toEqual([200, answers[0]!.body.file.id])
  })

  test('a name that the place has already gets a number; an empty page is a page', async () => {
    const one = await t.page('Twice', null, { markdown: '' })
    const two = await t.page('Twice', null, { markdown: '' })
    expect([one.file.name, two.file.name]).toEqual(['Twice', 'Twice (2)'])
    const box = await t.folder('Twice')
    const page = await t.call('pia', 'PUT', t.tree(shop, `/folders/${box}/page`), {})
    expect(page.body.file.name).toBe('Twice (3)')
  })
})

describe('the order', () => {
  test('by name until somebody puts something behind another, then as people put it', async () => {
    const box = await t.folder('Order')
    for (const name of ['Interview 10', 'interview 2', 'Zebra', 'Änderung', 'Apple']) await t.page(name, inside(box))
    const sub = await t.folder('Zoo', box)
    const byName = await t.names(box)
    expect(byName.slice(0, 1)).toEqual(['Zoo'])
    expect(byName.indexOf('interview 2')).toBeLessThan(byName.indexOf('Interview 10'))
    const level = await t.level('pia', box)
    const id = (name: string): Exclude<Ref, null> => {
      const item = level.items.find((i) => i.name === name)!
      return item.fileId ? at(item.fileId) : inside(item.folderId!)
    }
    expect((await t.move(id('Zebra'), inside(box), null)).status).toBe(200)
    expect(await t.names(box)).toEqual(['Zebra', ...byName.filter((n) => n !== 'Zebra')])
    expect((await t.move(inside(sub), inside(box), id('Apple'))).status).toBe(200)
    const now = await t.names(box)
    expect(now[now.indexOf('Apple') + 1]).toBe('Zoo')
    // without a word about where: behind what people put in an order, before what follows by name
    const last = await t.page('AAA', inside(box))
    const then = await t.names(box)
    expect(then.indexOf('AAA')).toBe(then.indexOf('Zoo') + 1)
    // behind itself: nothing changes
    expect((await t.move(at(last.file.id), inside(box), at(last.file.id))).status).toBe(200)
    expect(await t.names(box)).toEqual(then)
  })

  test('many put at one place: where a key would grow long, all of them get new ones, and the order stays', async () => {
    const box = await t.folder('Many at one place')
    const [a, b, c] = [await t.page('one of three', inside(box)), await t.page('two of three', inside(box)), await t.page('three of three', inside(box))]
    expect((await t.move(at(a.file.id), inside(box), null)).status).toBe(200)
    for (let i = 0; i < 20; i++) for (const [who, id] of [['pia', b.file.id], ['eddie', c.file.id]] as const) expect((await t.move(at(id), inside(box), at(a.file.id), who)).status).toBe(200)
    expect(await t.names(box)).toEqual(['one of three', 'three of three', 'two of three'])
    // as after hundreds of them: no room is left between the first two
    await t.w.t.admin`update knowledge_files set position = case id when ${a.file.id} then 'a' when ${c.file.id} then ${`a${'0'.repeat(46)}1`} else 'b' end where folder_id = ${box}`
    expect((await t.move(at(b.file.id), inside(box), at(a.file.id))).status).toBe(200)
    expect(await t.names(box)).toEqual(['one of three', 'two of three', 'three of three'])
    const [{ longest }] = (await t.w.t.admin`select max(length(position))::int as longest from knowledge_files where folder_id = ${box}`) as [{ longest: number }]
    expect(longest).toBeLessThan(10)
  })

  test('page by page, the whole level once and in the same order', async () => {
    const box = await t.folder('By pages')
    for (let i = 1; i <= 7; i++) await t.page(`Leaf ${i}`, inside(box))
    for (const name of ['Sub b', 'Sub a']) await t.folder(name, box)
    const whole = await t.level('pia', box)
    await t.move(at(whole.items.find((i) => i.name === 'Leaf 5')!.fileId!), inside(box), null)
    await t.move(at(whole.items.find((i) => i.name === 'Leaf 3')!.fileId!), inside(box), null)
    const names = await t.names(box)
    expect(names).toEqual(['Leaf 3', 'Leaf 5', 'Sub a', 'Sub b', 'Leaf 1', 'Leaf 2', 'Leaf 4', 'Leaf 6', 'Leaf 7'])
    for (const limit of [1, 2, 4]) {
      const got: string[] = []
      let cursor: string | null = null
      do {
        const res = await t.call('vic', 'GET', t.tree(shop, `?in=${box}&limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`))
        expect(res.status).toBe(200)
        got.push(...(res.body as KnowledgeTreeLevel).items.map((i) => i.name))
        cursor = (res.body as KnowledgeTreeLevel).nextCursor
      } while (cursor)
      expect(got).toEqual(names)
    }
    for (const cursor of ['x', 'W10', Buffer.from('[null,2,"a","b"]').toString('base64url')]) expect((await t.call('vic', 'GET', t.tree(shop, `?cursor=${cursor}`))).status).toBe(400)
  })

  test('page by page with the longest names: in Japanese, with emoji, and with a number in every other sign', async () => {
    const box = await t.folder('Long names')
    const long = (start: string, sign: string) => `${start} ${sign.repeat(KNOWLEDGE_NAME_MAX_CHARS)}`.slice(0, KNOWLEDGE_NAME_MAX_CHARS)
    const names = [long('a1', '7-'), long('b1', '語'), long('b2', '語'), long('c10', '😀'), long('c9', '😀')].map((n) => n.replace(/[\ud800-\udbff]$/, ''))
    for (const name of names) await t.page(name, inside(box))
    const inOrder = [names[0]!, names[1]!, names[2]!, names[4]!, names[3]!]
    const read = async (url: (cursor: string) => string) => {
      const got: string[] = []
      for (let cursor: string | null = ''; cursor !== null; ) {
        const res = await t.call('vic', 'GET', url(cursor))
        expect(res.status).toBe(200)
        got.push(...(res.body as KnowledgeTreeLevel).items.map((i) => i.name))
        cursor = (res.body as KnowledgeTreeLevel).nextCursor
      }
      return got
    }
    expect(await read((cursor) => t.tree(shop, `?in=${box}&limit=1${cursor && `&cursor=${cursor}`}`))).toEqual(inOrder)
    // the list of the project's files is by name as well
    const listed = await read((cursor) => t.of(shop, `/knowledge?folderId=${box}&limit=1${cursor && `&cursor=${cursor}`}`))
    expect(listed.toSorted()).toEqual(names.toSorted())
  })
})

describe('refused with a reason, and nothing is stored', () => {
  test('into itself, into what is below it, and a sixth level', async () => {
    const chain = [await t.page('Level 1')]
    for (let i = 2; i <= 5; i++) chain.push(await t.page(`Level ${i}`, at(chain[i - 2]!.file.id)))
    const ids = chain.map((p) => p.file.id)
    const before = await rowsOf(shop)
    for (const under of [ids[0]!, ids[1]!, ids[4]!]) expect(await t.move(at(ids[0]!), at(under))).toMatchObject({ status: 409, code: 'tree_invalid', reason: 'cycle' })
    expect(await t.move(at(ids[4]!), at(ids[4]!))).toMatchObject({ status: 409, code: 'tree_invalid', reason: 'cycle' })
    const deep = await t.call('pia', 'POST', t.tree(shop, '/pages'), { name: 'Level 6', under: at(ids[4]!) })
    expect([deep.status, deep.body.error.code, deep.body.error.details.reason]).toEqual([409, 'tree_invalid', 'too_deep'])
    expect(deep.body.error.message).toMatch(/five|5/)
    // a page with something below it needs two levels
    const pair = await t.page('Pair')
    await t.page('Of the pair', at(pair.file.id))
    expect(await t.move(at(pair.file.id), at(ids[3]!))).toMatchObject({ status: 409, reason: 'too_deep' })
    expect((await t.move(at(pair.file.id), at(ids[2]!))).status).toBe(200)
    // on the fifth level a page is allowed, and holds nothing
    const last = await t.page('Alone')
    expect((await t.move(at(last.file.id), at(ids[3]!))).status).toBe(200)
    expect(await t.move(at(ids[4]!), at(last.file.id))).toMatchObject({ status: 409, reason: 'too_deep' })
    const after = await rowsOf(shop)
    expect(after).toEqual({ files: before.files + 3, folders: before.folders + 1 })
    expect((await t.level('pia', (await t.folderOf(ids[3]!))!)).noPages).toBeNull()
  })

  test('folders without text count as levels too', async () => {
    let parent: string | null = null
    const folders: string[] = []
    for (let i = 1; i <= 5; i++) folders.push((parent = await t.folder(`Box ${i}`, parent)))
    // the fifth folder takes pages, as it takes files today; they hold nothing, and it cannot get text of its own any more
    const page = await t.page('In the fifth', inside(folders[4]!))
    expect((await t.level('pia', folders[4]!)).noPages).toBeNull()
    expect((await t.call('pia', 'POST', t.tree(shop, '/pages'), { name: 'Sixth', under: at(page.file.id) })).body.error?.details?.reason).toBe('too_deep')
    const path = t.tree(shop, `/folders/${folders[4]}/page`)
    expect((await t.call('pia', 'PUT', path, {})).body.error?.details?.reason).toBe('too_deep')
    expect((await t.move(at(page.file.id), null)).status).toBe(200)
    // empty, it can: it is a page on the fifth level then, and holds nothing
    expect((await t.call('pia', 'PUT', path, {})).status).toBe(200)
    expect((await t.call('pia', 'POST', t.tree(shop, '/pages'), { name: 'Sixth', under: inside(folders[4]!) })).body.error?.details?.reason).toBe('too_deep')
    expect(await t.move(at(page.file.id), inside(folders[4]!))).toMatchObject({ status: 409, reason: 'too_deep' })
    expect((await t.level('pia', folders[4]!)).noPages).toBe('too_deep')
    const old = await t.call('pia', 'POST', t.of(shop, '/knowledge/notes'), { name: 'Old way.md', markdown: 'x', folderId: folders[4] })
    expect([old.status, old.body.error?.details?.reason]).toEqual([409, 'too_deep'])
    const filed = await t.call('pia', 'PATCH', t.org(`/knowledge/${page.file.id}`), { folderId: folders[4] })
    expect([filed.status, filed.body.error?.details?.reason]).toEqual([409, 'too_deep'])
  })

  test('a file holds no pages, a neighbour that is gone, another place, and what is not there', async () => {
    const file = await t.upload(t.P.pia, shop, 'plan.txt', 'A plan', undefined, 'text/plain')
    const [box, other] = [await t.folder('Has neighbours'), await t.page('Elsewhere')]
    const page = await t.page('Mover')
    const before = await rowsOf(shop)
    expect(await t.move(at(page.file.id), at(file.id))).toMatchObject({ status: 409, reason: 'not_a_page' })
    expect(await t.move(at(page.file.id), inside(box), at(other.file.id))).toMatchObject({ status: 409, reason: 'neighbour_moved' })
    const [area, orgPage] = [await t.areaOf(t.P.pia), await t.page('Org page', null, { who: 'owner', placeId: 'org' })]
    const mine = await t.page('Only mine', null, { placeId: area })
    for (const ref of [at(missing), inside(missing), at(orgPage.file.id), at(mine.file.id)]) {
      expect((await t.move(ref, null)).status).toBe(404)
      expect((await t.move(at(page.file.id), ref)).status).toBe(404)
      expect((await t.move(at(page.file.id), null, ref)).status).toBe(404)
      expect((await t.call('pia', 'POST', t.tree(shop, '/pages'), { name: 'N', under: ref })).status).toBe(404)
    }
    expect((await t.call('pia', 'PUT', t.tree(shop, `/folders/${missing}/page`), {})).status).toBe(404)
    expect((await t.call('pia', 'GET', t.tree(shop, `?in=${missing}`))).status).toBe(404)
    expect(await rowsOf(shop)).toEqual(before)
    expect((await t.move(at(file.id), inside(box))).status).toBe(200)
    expect(await t.names(box)).toEqual(['plan.txt'])
  })

  test('empty, wrong and too large input', async () => {
    const before = await rowsOf(shop)
    const page = await t.page('Input')
    for (const body of [{}, { name: '' , under: null }, { name: '   ', under: null }, { name: 'x' }, { name: 'x'.repeat(300), under: null }, { name: 'a/b', under: null }, { name: 'x', under: {} }, { name: 'x', under: { fileId: 'no' } }, { name: 'x', under: null, more: 1 }]) {
      const res = await t.call('pia', 'POST', t.tree(shop, '/pages'), body)
      expect([JSON.stringify(body).slice(0, 60), res.status]).toEqual([JSON.stringify(body).slice(0, 60), 400])
      expect(res.body.error.message.length).toBeGreaterThan(10)
    }
    for (const body of [{}, { item: at(page.file.id) }, { item: { fileId: page.file.id, folderId: missing }, under: null }, { item: null, under: null }]) expect((await t.call('pia', 'POST', t.tree(shop, '/moves'), body)).status).toBe(400)
    const large = await t.call('pia', 'POST', t.tree(shop, '/pages'), { name: 'Large', markdown: 'x'.repeat(3 * 1024 * 1024), under: null })
    expect([400, 413, 422]).toContain(large.status)
    expect(await rowsOf(shop)).toEqual({ files: before.files + 1, folders: before.folders })
  })

  test('a folder that a connected source keeps: no own page, no text, nothing moved', async () => {
    const [outer, kept] = [await t.folder('Wiki'), await t.folder('Handbook')]
    const file = await t.upload(t.P.pia, shop, 'handbook.md', '# From there', kept)
    const sourceId = Bun.randomUUIDv7()
    await t.w.t.admin`insert into knowledge_sources (id, org_id, project_id, name, kind, created_by) values (${sourceId}, ${t.A}, ${shop}, 'Wiki', 'confluence', ${t.P.pia.userId})`
    await t.w.t.admin`update knowledge_files set source_id = ${sourceId}, external_id = 'h1' where id = ${file.id}`
    await t.w.t.admin`update knowledge_folders set created_by = null, parent_id = ${outer} where id = ${kept}`
    await t.w.t.admin`update knowledge_folders set created_by = null where id = ${outer}`
    const page = await t.page('My own')
    for (const id of [outer, kept]) {
      expect(await t.move(at(page.file.id), inside(id))).toMatchObject({ status: 409, code: 'conflict', reason: 'connected' })
      expect(await t.move(inside(id), null)).toMatchObject({ status: 409, reason: 'connected' })
      const wrote = await t.call('pia', 'PUT', t.tree(shop, `/folders/${id}/page`), {})
      expect([wrote.status, wrote.body.error.details.reason]).toEqual([409, 'connected'])
      expect(wrote.body.error.message).toContain('connected source')
      expect((await t.call('pia', 'POST', t.tree(shop, '/pages'), { name: 'Mine', under: inside(id) })).body.error.details.reason).toBe('connected')
      expect((await t.level('pia', id)).noPages).toBe('connected')
    }
    expect(await t.move(at(file.id), null)).toMatchObject({ status: 409, reason: 'connected' })
    expect(await t.move(at(page.file.id), at(file.id))).toMatchObject({ status: 409, reason: 'connected' })
    expect((await t.level('pia')).items.find((i) => i.folderId === outer)).toMatchObject({ kind: 'folder', connected: true, below: 1 })
    // nothing of the source is there any more: it is a folder like any other
    await t.w.t.admin`update knowledge_files set source_id = null, external_id = null where id = ${file.id}`
    expect((await t.move(at(page.file.id), inside(kept))).status).toBe(200)
  })

  test('the 501st folder: neither a page below a page nor a move makes it', async () => {
    const area = await t.areaOf(t.P.eddie)
    const make = (name: string) => t.page(name, null, { who: 'eddie', placeId: area })
    const [a, b] = [await make('Full A'), await make('Full B')]
    await t.w.t.admin`insert into knowledge_folders (id, org_id, project_id, name, created_by) select gen_random_uuid(), ${t.A}, ${area}, 'Filler ' || i, ${t.P.eddie.userId} from generate_series(1, 500) i`
    const res = await t.call('eddie', 'POST', t.tree(area, '/pages'), { name: 'Below', under: at(a.file.id) })
    expect([res.status, res.body.error.code, res.body.error.details.limit]).toEqual([422, 'limit_reached', 'knowledge_folders'])
    expect((await t.move(at(b.file.id), at(a.file.id), undefined, 'eddie', area)).status).toBe(422)
    expect(await rowsOf(area)).toEqual({ files: 2, folders: 500 })
  })

  test('looking whether a move would be done says so, and does nothing', async () => {
    const [page, beside] = [await t.page('Looked at'), await t.page('Beside it')]
    const under = await t.page('Below it', at(beside.file.id))
    const look = (item: string, to: Ref) => t.w.t.db.withOrg(t.A, (tx) => checkMove(tx, shop, { item: at(item), under: to }), { userId: t.P.pia.userId })
    const before = await rowsOf(shop)
    expect(await look(page.file.id, null)).toEqual({ moves: false })
    // the page stands beside it, and gets a folder only when it is done
    const plain = await t.page('Holds nothing')
    expect(await look(page.file.id, at(plain.file.id))).toEqual({ moves: true })
    expect(await t.folderOf(plain.file.id)).toBeNull()
    expect(await look(under.file.id, at(beside.file.id))).toEqual({ moves: false })
    expect(await look(under.file.id, null)).toEqual({ moves: true })
    await expect(look(beside.file.id, at(under.file.id))).rejects.toMatchObject({ code: 'tree_invalid', details: { reason: 'cycle' } })
    expect(await rowsOf(shop)).toEqual({ ...before, files: before.files + 1 })
  })
})

describe('two at once', () => {
  test('each into the other: one of them, never a ring', async () => {
    for (let i = 0; i < 5; i++) {
      const [a, b] = [await t.page(`Ring a${i}`), await t.page(`Ring b${i}`)]
      const got = await Promise.all([t.move(at(a.file.id), at(b.file.id)), t.move(at(b.file.id), at(a.file.id), undefined, 'eddie')])
      expect(got.map((r) => r.status).sort()).toEqual([200, 409])
      expect(got.find((r) => r.status === 409)!.reason).toBe('cycle')
    }
  })

  test('ten at once below one page: one folder, all ten there', async () => {
    const page = await t.page('Everybody here')
    const made = await Promise.all(Array.from({ length: 10 }, (_, i) => t.page('At once', at(page.file.id), { who: i % 2 ? 'pia' : 'eddie' })))
    expect(new Set(made.map((m) => m.folderId)).size).toBe(1)
    expect(new Set(made.map((m) => m.file.name)).size).toBe(10)
    expect((await t.level('pia', made[0]!.folderId)).items).toHaveLength(10)
  })

  test('the same move twice is the same place', async () => {
    const [box, page] = [await t.folder('Same twice'), await t.page('Moved twice')]
    const got = await Promise.all([t.move(at(page.file.id), inside(box)), t.move(at(page.file.id), inside(box)), t.move(at(page.file.id), inside(box), undefined, 'eddie')])
    expect(got.map((r) => r.status)).toEqual([200, 200, 200])
    expect(await t.names(box)).toEqual(['Moved twice'])
  })

  test('a page is deleted while somebody changes its folder: it waits with nothing in its hands that the change goes on to', async () => {
    const page = await t.page('Goes at once')
    const below = await t.page('Stays below', at(page.file.id))
    let gone: ReturnType<TreeWorld['call']> | undefined
    await t.w.t.db.withOrg(t.A, async (tx) => {
      await lockKnowledge(tx)
      await tx.named('test.changes_folder')`select 1 from knowledge_folders where id = ${below.folderId} for no key update`
      gone = t.call('pia', 'DELETE', t.org(`/knowledge/${page.file.id}`))
      for (let i = 0; ; i++) {
        const [waiting] = (await t.w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }]
        if (waiting.n > 0) break
        if (i > 400) throw new Error('the page did not wait')
        await Bun.sleep(25)
      }
      expect(await tx.named('test.changes_page')`select 1 from knowledge_files where id = ${page.file.id} for no key update`).toHaveLength(1)
    }, { files: 'platform' })
    expect((await gone!).status).toBe(204)
    expect(await t.names(below.folderId)).toEqual(['Stays below'])
  })

  test('a move that fails in the middle changes nothing', async () => {
    const [target, page] = [await t.page('Gets no folder'), await t.page('Stays')]
    await t.w.t.admin`create function stop_moves() returns trigger language plpgsql as $$ begin if new.name = 'Stays' and new.folder_id is not null then raise exception 'stopped'; end if; return new; end $$`
    await t.w.t.admin`create trigger stop_moves before update on knowledge_files for each row execute function stop_moves()`
    try {
      const before = await rowsOf(shop)
      expect((await t.move(at(page.file.id), at(target.file.id))).status).toBe(500)
      expect(await rowsOf(shop)).toEqual(before)
      expect(await t.folderOf(target.file.id)).toBeNull()
    } finally {
      await t.w.t.admin`drop trigger stop_moves on knowledge_files`
      await t.w.t.admin`drop function stop_moves()`
    }
    expect((await t.move(at(page.file.id), at(target.file.id))).status).toBe(200)
  })
})

describe('who', () => {
  test('a Viewer reads; nobody else learns that it is there', async () => {
    const page = await t.page('For readers')
    const box = await t.folder('For readers too')
    const asks: Array<['GET' | 'POST' | 'PUT', string, object?]> = [
      ['GET', t.tree(shop)],
      ['GET', t.tree(shop, `?in=${box}`)],
      ['POST', t.tree(shop, '/pages'), { name: 'No', under: null }],
      ['PUT', t.tree(shop, `/folders/${box}/page`), {}],
      ['POST', t.tree(shop, '/moves'), { item: at(page.file.id), under: inside(box) }],
    ]
    const before = await rowsOf(shop)
    const statuses = async (who: Parameters<TreeWorld['call']>[0]) => Promise.all(asks.map(async ([method, path, body]) => (await t.call(who, method, path, body)).status))
    for (const who of ['vic', 'look'] as const) expect(await statuses(who)).toEqual([200, 200, 403, 403, 403])
    for (const who of ['nora', 'outsider'] as const) expect(await statuses(who)).toEqual([404, 404, 404, 404, 404])
    expect(await Promise.all(asks.map(async ([method, path, body]) => (await t.w.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).status))).toEqual([401, 401, 401, 401, 401])
    // another organisation's address with this one's ids says nothing either
    for (const [method, path, body] of asks) {
      const res = await t.call('outsider', method, path.replace(t.A, t.B), body)
      expect(res.status).toBe(404)
      expect(res.text).not.toContain('readers')
    }
    expect(await rowsOf(shop)).toEqual(before)
  })

  test("the organisation's own knowledge: every member reads it, its Owners and Admins change it", async () => {
    const page = await t.page('Org handbook', null, { who: 'admin', placeId: 'org' })
    const below = await t.page('Org chapter', at(page.file.id), { who: 'owner', placeId: 'org' })
    expect((await t.level('nora', below.folderId, 'org')).items.map((i) => i.name)).toEqual(['Org chapter'])
    expect((await t.call('pia', 'POST', t.tree('org', '/pages'), { name: 'No', under: null })).status).toBe(403)
    expect((await t.move(at(below.file.id), null, undefined, 'pia', 'org')).status).toBe(403)
    expect((await t.call('outsider', 'GET', t.tree('org'))).status).toBe(404)
    expect((await t.move(at(below.file.id), null, undefined, 'admin', 'org')).status).toBe(200)
  })

  test('a private area is a tree of its own, for its owner alone', async () => {
    const area = await t.areaOf(t.P.pia)
    const page = await t.page('Zarquon', null, { placeId: area })
    const below = await t.page('Zarquon below', at(page.file.id), { placeId: area })
    expect(await t.names(null, 'pia', area)).toContain('Zarquon (1)')
    for (const who of ['owner', 'admin', 'lead', 'eddie', 'outsider'] as const) {
      expect((await t.call(who, 'GET', t.tree(area))).status).toBe(404)
      expect((await t.move(at(below.file.id), null, undefined, who, area)).status).toBe(404)
      expect((await t.call(who, 'GET', t.tree(shop, `?in=${below.folderId}`))).status).toBe(404)
    }
    // its page in the shared project: 404, and the other way round
    expect((await t.move(at(below.file.id), null)).status).toBe(404)
  })

  test('the switches: folders off closes the changes, the reading stays', async () => {
    const page = await t.page('Switched')
    const off = await treeWorldOff()
    expect((await off('GET', t.tree(shop))).status).toBe(200)
    for (const [method, path, body] of [['POST', '/pages', { name: 'No', under: null }], ['PUT', `/folders/${missing}/page`, {}], ['POST', '/moves', { item: at(page.file.id), under: null }]] as const) {
      const res = await off(method, t.tree(shop, path), body)
      expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    }
  })
})

/** Requests to an app whose folders are switched off. */
async function treeWorldOff() {
  const { FlagService, staticFlagSource } = await import('../../../flags/flags.ts')
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_folders', { enabled: false, percent: 0 }]])), logger: t.w.deps.logger })
  await flags.start()
  const app = t.w.app({ deps: { flags, objects: t.w.deps.objects } })
  return (method: 'GET' | 'POST' | 'PUT', path: string, body?: object) => app.call(t.P.pia, method, path, body)
}

describe('the old routes beside it', () => {
  test('a page filed elsewhere, deleted or moved away alone leaves its folder behind, with what is in it', async () => {
    for (const how of ['filed', 'deleted'] as const) {
      const page = await t.page(`Head ${how}`)
      const below = await t.page(`Below ${how}`, at(page.file.id))
      const box = await t.folder(`Box ${how}`)
      const res = how === 'filed' ? await t.call('pia', 'PATCH', t.org(`/knowledge/${page.file.id}`), { folderId: box }) : await t.call('pia', 'DELETE', t.org(`/knowledge/${page.file.id}`))
      expect(res.status).toBe(how === 'filed' ? 200 : 204)
      expect(await t.folderOf(page.file.id)).toBeNull()
      expect((await t.level('pia')).items.find((i) => i.folderId === below.folderId)).toMatchObject({ kind: 'folder', name: `Head ${how}`, below: 1 })
      // writing in it again gives it a new page
      const again = await t.call('pia', 'PUT', t.tree(shop, `/folders/${below.folderId}/page`), {})
      expect(again.status).toBe(200)
      expect(again.body.file.id).not.toBe(page.file.id)
    }
  })

  test("the folder's list says which file is its page, and an empty folder goes with DELETE as before", async () => {
    const page = await t.page('Listed page')
    const { folderId } = await t.page('Listed below', at(page.file.id))
    const list = (await t.call('vic', 'GET', t.of(shop, '/knowledge-folders'))).body.folders as Array<{ id: string; pageId?: string | null }>
    expect(list.find((f) => f.id === folderId)?.pageId).toBe(page.file.id)
    const refused = await t.call('pia', 'DELETE', t.org(`/knowledge-folders/${folderId}`))
    expect([refused.status, refused.body.error.code]).toEqual([409, 'folder_not_empty'])
    const empty = await t.folder('Nothing in it')
    expect((await t.call('pia', 'DELETE', t.org(`/knowledge-folders/${empty}`))).status).toBe(204)
  })

  test('audit and activity name ids, never a name', async () => {
    const page = await t.page('Zarquon audit')
    await t.page('Zarquon audit below', at(page.file.id))
    await t.move(at(page.file.id), inside(await t.folder('Audit box')))
    const rows = (await t.w.t.admin`select action, details::text as said from audit_events where org_id = ${t.A} and action like 'specs.knowledge.%'`) as Array<{ action: string; said: string }>
    expect(rows.some((r) => r.action === 'specs.knowledge.folder_moved')).toBe(true)
    expect(rows.filter((r) => r.said.includes('Zarquon'))).toEqual([])
  })
})

/** The same numbers every time. */
function dice(seed: number): (below: number) => number {
  let s = seed
  return (below) => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((s / 2_147_483_648) * below)
  }
}

test('fifty moves at random: every link leads where it led, nothing is lost, and the tree agrees with what each page says of itself', async () => {
  const roll = dice(1941)
  const item = await t.call('lead', 'POST', t.of(shop, '/work-items'), { title: 'Built from the pages' })
  const linksPath = t.org(`/work-items/${item.body.key}/knowledge-links`)
  const top = await t.folder('At random', null, shop, 'lead')
  const pages: Array<{ id: string; documentId: string; text: string }> = []
  for (let i = 0; i < 25; i++) {
    // each names another by its address, as a link in a text does
    const text = `Text ${i}, see /specs/SHOP/knowledge/${pages[roll(pages.length)]?.id ?? 'none'}`
    const made = await t.page(`Page ${i}`, i > 5 ? at(pages[roll(5)]!.id) : inside(top), { markdown: text, who: 'lead' })
    pages.push({ id: made.file.id, documentId: made.documentId!, text })
    expect((await t.call('lead', 'POST', linksPath, { fileId: made.file.id })).status).toBe(201)
  }
  const links = async () => ((await t.call('vic', 'GET', linksPath)).body.links as Array<{ id: string; fileId: string }>).map((l) => `${l.id} ${l.fileId}`)
  const before = await links()
  expect(before).toHaveLength(25)
  const refused = new Set<string>()
  let done = 0
  for (let i = 0; done < 50 && i < 200; i++) {
    if (i % 25 === 0) t.w.clock.now += 3_601_000
    const got = await t.move(at(pages[roll(pages.length)]!.id), roll(6) === 0 ? inside(top) : at(pages[roll(pages.length)]!.id), roll(3) === 0 ? null : undefined, 'lead')
    if (got.status === 200) done++
    else {
      expect(got.status).toBe(409)
      refused.add(got.reason)
    }
    expect(await t.broken()).toEqual([])
  }
  expect(done).toBe(50)
  expect([...refused].sort()).toEqual(['cycle', 'too_deep'])

  const seen = new Map<string, string>()
  const walk = async (folderId: string, path: string[]): Promise<void> => {
    const level = await t.level('vic', folderId)
    expect(level.path.map((p) => p.name)).toEqual(path)
    for (const child of level.items) {
      if (child.fileId) seen.set(child.fileId, path.join('/'))
      if (child.folderId) {
        expect((await t.level('vic', child.folderId)).items).toHaveLength(child.below)
        await walk(child.folderId, [...path, child.name])
      }
    }
  }
  await walk(top, ['At random'])
  expect([...seen.keys()].sort()).toEqual(pages.map((p) => p.id).sort())
  let broken = 0
  for (const p of pages) {
    const file = (await t.call('vic', 'GET', t.org(`/knowledge/${p.id}`))).body.file
    if (file.documentId !== p.documentId || !seen.has(p.id)) broken++
    const ticket = await t.ticket(t.P.vic, p.documentId)
    const text = (await t.w.t.admin`select markdown from spec_documents where id = ${p.documentId}`) as [{ markdown: string }]
    if (ticket.status !== 201 || text[0].markdown.trim() !== p.text) broken++
  }
  expect(broken).toBe(0)
  expect(await links()).toEqual(before)
})
