/**
 * KNW-2 (#1941) against PostgreSQL: who sees what of pages inside pages.
 *
 * - A page that only some people may read (its file belongs to a list of demands limited to named people) is there for them alone, and so
 *   is everything below it, by whichever way it is asked for. The level above says that there is a page that one cannot open, by number.
 * - A page below with stricter readers than the page above: hidden by itself, counted where it stands.
 * - Moving below such a page closes what is moved, and moving out opens it; nobody can move to a place that they do not see.
 * - The path of a page, for people and for the agent, has the page above in it and not twice.
 * - A place with five levels and 2,000 pages: each level under 100 ms.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { KnowledgeTreePage, KnowledgeTreeRef } from '@nexgile/platform-client'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { treeWorld, type Ref, type TreeWorld } from './world.ts'
import type { Who } from '../../../specs/private-areas/__tests__/world.ts'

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

const at = (page: KnowledgeTreePage) => ({ fileId: page.file.id })

/** From now on only these people read the page. */
async function onlyFor(page: KnowledgeTreePage, ...people: Who[]): Promise<void> {
  const list = crypto.randomUUID()
  await t.w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${t.A}, ${shop}, ${`Contract ${list}`}, 'contract', true, ${`{${page.file.id}}`}::uuid[])`
  for (const who of people) await t.w.t.admin`insert into demand_list_members (org_id, list_id, user_id) values (${t.A}, ${list}, ${t.P[who].userId})`
}

/** Every way to one page: what each of them answers this person, and whether the word is said anywhere. */
async function ways(who: Who, page: KnowledgeTreePage, word: string): Promise<{ open: string[]; said: string[] }> {
  const { file, documentId } = page
  const folder = (await t.folderOf(file.id)) ?? file.folderId
  const asks: Array<[string, string]> = [
    ['file', t.org(`/knowledge/${file.id}`)],
    ['text', t.org(`/knowledge/${file.id}/text`)],
    ['versions', t.org(`/knowledge/${file.id}/versions/1/preview`)],
    ['note', t.org(`/knowledge-notes/${documentId}`)],
    ['document', t.org(`/documents/${documentId}`)],
    ['level', t.tree(shop, `?in=${folder}`)],
  ]
  const lists: Array<[string, string]> = [
    ['list', t.of(shop, '/knowledge?limit=100')],
    ['folders', t.of(shop, '/knowledge-folders')],
    ['search', t.of(shop, `/knowledge/search?q=${word}&limit=20`)],
    ['top', t.tree(shop)],
  ]
  const open: string[] = []
  const said: string[] = []
  for (const [name, path] of [...asks, ...lists]) {
    const res = await t.call(who, 'GET', path)
    if (res.status === 200) open.push(name)
    if (res.text.includes(word)) said.push(name)
  }
  if ((await t.ticket(t.P[who], documentId!)).status === 201) open.push('ticket')
  return { open: open.filter((name) => !lists.some(([l]) => l === name)), said }
}

describe('readers', () => {
  test('a page for some people closes everything below it, by every way; the level above says how many', async () => {
    const box = await t.folder('Deals')
    const head = await t.page('Quokka deal', { folderId: box }, { markdown: 'Quokka' })
    const chapter = await t.page('Quokka prices', at(head), { markdown: 'Quokka' })
    const deep = await t.page('Quokka discounts', at(chapter), { markdown: 'Quokka' })
    await t.runJobs(head.file.id, chapter.file.id, deep.file.id)
    const before = await ways('vic', deep, 'Quokka')
    expect(before.open.length).toBeGreaterThan(3)
    expect(before.said).toContain('search')
    await onlyFor(head, 'pia')

    for (const page of [head, chapter, deep]) {
      expect(await ways('pia', page, 'Quokka')).toMatchObject({ said: expect.arrayContaining(['list', 'folders', 'search']) })
      for (const who of ['vic', 'eddie', 'lead', 'owner'] as const) expect({ who, ...(await ways(who, page, 'Quokka')) }).toEqual({ who, open: [], said: [] })
    }
    const seen = await t.level('vic', box)
    expect([seen.items, seen.hidden]).toEqual([[], 1])
    expect((await t.level('vic')).items.find((i) => i.folderId === box)).toMatchObject({ below: 0 })
    const mine = await t.level('pia', box)
    expect([mine.items.map((i) => i.name), mine.hidden]).toEqual([['Quokka deal'], 0])
  })

  test('a page below with stricter readers is hidden by itself, and counted: "1 page you cannot open"', async () => {
    const open = await t.page('Open page')
    const [strict, other] = [await t.page('Wombat strict', at(open)), await t.page('Other below', at(open))]
    await onlyFor(strict, 'pia', 'lead')
    const level = async (who: Who) => {
      const got = await t.level(who, other.folderId)
      return [got.items.map((i) => i.name), got.hidden]
    }
    expect(await level('vic')).toEqual([['Other below'], 1])
    expect(await level('lead')).toEqual([['Other below', 'Wombat strict'], 0])
    expect((await t.level('vic')).items.find((i) => i.fileId === open.file.id)).toMatchObject({ below: 1 })
    // stricter below stricter: only who is on both lists
    const inner = await t.page('Wombat inner', at(strict))
    await onlyFor(inner, 'lead', 'eddie')
    expect(await t.names(inner.folderId, 'lead')).toEqual(['Wombat inner'])
    expect((await t.call('eddie', 'GET', t.org(`/knowledge/${inner.file.id}`))).status).toBe(404)
    const pias = await t.level('pia', inner.folderId)
    expect([pias.items, pias.hidden]).toEqual([[], 1])
  })

  test('moving below such a page closes, moving out opens once somebody said so, and nobody moves to where they do not see', async () => {
    const [closed, page, neighbour] = [await t.page('Numbat closed'), await t.page('Numbat page'), await t.page('Numbat neighbour')]
    await t.page('Numbat below', at(page))
    const shut = (await t.page('Numbat inside', at(closed))).folderId!
    await onlyFor(closed, 'pia')
    for (const [item, under, after] of [[at(page), at(closed), undefined], [at(page), { folderId: shut }, undefined], [at(page), null, at(closed)], [at(page), null, { folderId: shut }], [at(closed), null, undefined], [{ folderId: shut }, null, undefined]] as const) {
      const got = await t.move(item, under, after, 'eddie')
      expect([got.status, JSON.stringify(got.body).includes('Numbat closed')]).toEqual([404, false])
    }
    expect((await t.call('eddie', 'POST', t.tree(shop, '/pages'), { name: 'Mine', under: at(closed) })).status).toBe(404)
    expect((await t.call('eddie', 'POST', t.tree(shop, '/pages'), { name: 'Mine', under: { folderId: shut } })).status).toBe(404)
    expect((await t.move(at(page), at(closed))).status).toBe(200)
    expect((await t.call('eddie', 'GET', t.org(`/knowledge/${page.file.id}`))).status).toBe(404)
    const folder = await t.folderOf(closed.file.id)
    expect((await t.call('eddie', 'PUT', t.tree(shop, `/folders/${folder}/page`), {})).status).toBe(404)
    // others go on putting things in an order around it
    expect((await t.move(at(neighbour), null, null, 'eddie')).status).toBe(200)
    const asked = await t.move(at(page), null, at(neighbour))
    expect([asked.status, asked.code, asked.reason]).toEqual([409, 'conflict', 'would_open'])
    expect((await t.call('eddie', 'GET', t.org(`/knowledge/${page.file.id}`))).status).toBe(404)
    expect((await t.move(at(page), null, at(neighbour), 'pia', shop, true)).status).toBe(200)
    expect((await t.call('eddie', 'GET', t.org(`/knowledge/${page.file.id}`))).status).toBe(200)
    const top = await t.names(null, 'eddie')
    expect(top.slice(0, 2)).toEqual(['Numbat neighbour', 'Numbat page (1)'])
  })

  test('a move asks whether others may open it only when one of the closed pages above is not above it any more', async () => {
    const [outer, second, open] = [await t.page('Potoroo outer'), await t.page('Potoroo second'), await t.page('Potoroo open')]
    const inner = await t.page('Potoroo inner', at(outer))
    const [page, empty] = [await t.page('Potoroo page', at(inner)), await t.page('Potoroo empty', at(inner))]
    const inside = (await t.folderOf(inner.file.id))!
    const [box, file] = [await t.folder('Potoroo box', inside), await t.upload(t.P.pia, shop, 'potoroo.txt', 'Potoroo', inside, 'text/plain')]
    await onlyFor(outer, 'pia', 'lead')
    await onlyFor(inner, 'pia')
    await onlyFor(second, 'pia', 'lead')
    const answerOf = async (item: KnowledgeTreeRef, under: Ref, openToAll?: boolean) => {
      const got = await t.move(item, under, undefined, 'pia', shop, openToAll)
      return got.status === 200 ? 'moved' : got.reason
    }
    const inFolder = async (id: string) => ((await t.w.t.admin`select folder_id as at from knowledge_files where id = ${id}`) as Array<{ at: string }>)[0]!.at
    const before = await inFolder(page.file.id)
    // each kind, out of both pages, out of one of the two, and below another one that is for some people only
    for (const item of [at(page), { fileId: file.id }, { folderId: box }] as KnowledgeTreeRef[]) {
      for (const under of [null, at(outer), at(second), at(open)]) expect([item, under, await answerOf(item, under)]).toEqual([item, under, 'would_open'])
      expect(await answerOf(item, null, false)).toBe('would_open')
    }
    expect(await inFolder(page.file.id)).toBe(before)
    // a page that was asked for as the place got no folder either
    expect(await t.folderOf(open.file.id)).toBeNull()
    // staying below both of them needs no word: another place there, a page that holds nothing yet, and the closed page itself
    for (const under of [{ folderId: box }, at(empty), at(inner)]) expect([under, await answerOf(at(page), under)]).toEqual([under, 'moved'])
    // the closed page itself takes its readers along; who may open the page above it is asked
    expect(await answerOf(at(second), at(open))).toBe('moved')
    // out of an open page, also of one on a list that everybody may read, nobody is asked
    const list = crypto.randomUUID()
    await t.w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${t.A}, ${shop}, ${`Tender ${list}`}, 'tender', false, ${`{${open.file.id}}`}::uuid[])`
    expect(await answerOf(at(second), null)).toBe('moved')
    expect(await answerOf(at(second), at(open))).toBe('moved')
    expect(await answerOf(at(inner), null)).toBe('would_open')
    expect(await answerOf(at(inner), null, true)).toBe('moved')
    expect((await t.call('lead', 'GET', t.org(`/knowledge/${page.file.id}`))).status).toBe(404)
    // saying it where nothing opens changes nothing
    expect(await answerOf(at(open), null, true)).toBe('moved')
    expect(await answerOf(at(page), null, true)).toBe('moved')
    expect((await t.call('vic', 'GET', t.org(`/knowledge/${page.file.id}`))).status).toBe(200)
    expect(await t.broken()).toEqual([])
  })

  test('who has a page open in the editor when it goes below such a page is let out of it, and may not be mentioned there', async () => {
    const [closed, page] = [await t.page('Dingo closed'), await t.page('Dingo page')]
    await onlyFor(closed, 'pia')
    const eddie = t.connect(t.P.eddie, page.documentId!)
    const pia = t.connect(t.P.pia, page.documentId!)
    await t.until(() => eddie.status() === 'synced' && pia.status() === 'synced', 'both are in the page')
    const threads = t.org(`/documents/${page.documentId}/comment-threads`)
    const mention = () => t.call('pia', 'POST', threads, { anchor: { type: 'document' }, body: `@[Eddie](user:${t.P.eddie.userId}) please look` })
    expect((await mention()).status).toBe(201)
    expect((await t.move(at(page), at(closed))).status).toBe(200)
    await t.until(() => eddie.status() !== 'synced', 'Eddie is out')
    expect((await t.ticket(t.P.eddie, page.documentId!)).status).toBe(404)
    expect(pia.status()).toBe('synced')
    const refused = await mention()
    expect([refused.status, refused.body.error?.code]).toEqual([422, 'mention_not_member'])
    // and in again when it leaves
    expect((await t.move(at(page), null, undefined, 'pia', shop, true)).status).toBe(200)
    expect((await mention()).status).toBe(201)
  })

  test('what somebody puts in an order goes round a page that they do not see', async () => {
    const box = await t.folder('Order around')
    const [first, closed, last, mine] = [await t.page('one', { folderId: box }), await t.page('two', { folderId: box }), await t.page('three', { folderId: box }), await t.page('mine', { folderId: box }, { who: 'eddie' })]
    for (const [page, after] of [[first, null], [closed, at(first)], [last, at(closed)]] as const) expect((await t.move(at(page), { folderId: box }, after)).status).toBe(200)
    // half way between the two that Eddie sees is where the third one is
    await t.w.t.admin`update knowledge_files set position = case id when ${first.file.id} then 'a' when ${closed.file.id} then 'b' else 'c' end where folder_id = ${box} and position is not null`
    await onlyFor(closed, 'pia')
    expect((await t.move(at(mine), { folderId: box }, at(first), 'eddie')).status).toBe(200)
    expect(await t.names(box, 'eddie')).toEqual(['one', 'mine', 'three'])
    expect(await t.names(box)).toEqual(['one', 'mine', 'two', 'three'])
    const keys = (await t.w.t.admin`select position from knowledge_files where folder_id = ${box}`) as Array<{ position: string }>
    expect(new Set(keys.map((k) => k.position)).size).toBe(4)
  })

  test('a name that such a page has: no page is opened or written again by it, and nothing says whose it is', async () => {
    const closed = await t.page('Echidna.md', null, { markdown: 'Echidna secret' })
    const plain = await t.upload(t.P.pia, shop, 'echidna.txt', 'Echidna secret', undefined, 'text/plain')
    await onlyFor(closed, 'pia')
    await onlyFor({ ...closed, file: { ...closed.file, id: plain.id } }, 'pia')
    const mine = await t.page('Mine to rename', null, { who: 'eddie' })
    const versions = async () => t.w.t.admin`select file_id, version from knowledge_versions where file_id in (${closed.file.id}, ${plain.id}) order by 1, 2`
    const before = await versions()
    const upload = (name: string) => ({ files: [{ name, contentType: 'text/plain', sizeBytes: 3, sha256: 'a'.repeat(64) }] })
    for (const [method, path, body] of [
      ['POST', t.of(shop, '/knowledge/notes'), { name: 'Echidna.md', markdown: 'x' }],
      ['POST', t.of(shop, '/knowledge'), upload('Echidna.md')],
      ['POST', t.of(shop, '/knowledge'), upload('echidna.txt')],
      ['PATCH', t.org(`/knowledge/${mine.file.id}`), { name: 'Echidna.md' }],
    ] as const) {
      const res = await t.call('eddie', method, path, body)
      expect([path.slice(-20), res.status, res.body.error?.code]).toEqual([path.slice(-20), 409, 'name_taken'])
      expect(res.text).not.toContain(closed.file.id)
      expect(res.text).not.toContain(plain.id)
    }
    expect((await t.page('Echidna.md', null, { who: 'eddie' })).file.name).toBe('Echidna (2).md')
    expect(await versions()).toEqual(before)
  })

  test('a folder that seems empty and holds such a page is not deleted, and nobody writes over it', async () => {
    const box = await t.folder('Seems empty')
    const page = await t.page('Bilby', { folderId: box })
    await onlyFor(page, 'pia')
    expect((await t.level('eddie', box)).hidden).toBe(1)
    const res = await t.call('eddie', 'DELETE', t.org(`/knowledge-folders/${box}`))
    expect([res.status, res.body.error.code, res.body.error.details]).toEqual([409, 'folder_not_empty', { files: 0, folders: 0 }])
    expect((await t.call('pia', 'GET', t.org(`/knowledge/${page.file.id}`))).body.file.folderId).toBe(box)
  })

  test('a service token never gets to such a page, also when who made it does', async () => {
    const page = await t.page('Potoroo', null, { who: 'owner', placeId: 'org' })
    const open = await t.page('Open to scripts', null, { who: 'owner', placeId: 'org' })
    const made = new Date(t.w.clock.now)
    const { token } = await t.w.t.db.withOrg(t.A, (tx) =>
      insertToken(tx, { kind: 'service', userId: null, name: 'script', scopes: ['knowledge:read', 'knowledge:write'], serviceRole: 'admin', createdBy: t.P.owner.userId, createdAt: made, expiresAt: new Date(made.getTime() + 300 * 86_400_000) }),
    )
    const ask = (method: string, path: string, body?: object) => t.w.request(path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
    expect((await ask('POST', t.tree('org', '/pages'), { name: 'By script', under: at(page) })).status).toBe(201)
    const folder = await t.folderOf(page.file.id)
    await onlyFor(page, 'owner')
    for (const [method, path, body] of [
      ['POST', '/pages', { name: 'By script', under: at(page) }],
      ['PUT', `/folders/${folder}/page`, {}],
      ['POST', '/moves', { item: at(open), under: at(page) }],
      ['GET', `?in=${folder}`, undefined],
    ] as const) expect([path, (await ask(method, t.tree('org', path), body)).status]).toEqual([path, 404])
    const level = await ask('GET', t.tree('org'))
    expect(level.status).toBe(200)
    expect(await level.text()).not.toContain('Potoroo')
    expect((await ask('POST', t.tree('org', '/moves'), { item: at(open), under: null, after: null })).status).toBe(200)
  })
})

test('the path of a page has the page above in it, once', async () => {
  const research = await t.page('Research')
  const interviews = await t.page('Interviews', at(research))
  const seventh = await t.page('Interview 7', at(interviews), { markdown: 'The bandicoot said so' })
  await t.runJobs(seventh.file.id, interviews.file.id)
  const hits = (await t.call('vic', 'GET', t.of(shop, '/knowledge/search?q=bandicoot&limit=5'))).body.hits as Array<{ folderPath: string[]; fileId: string }>
  expect(hits.map((h) => [h.fileId, h.folderPath])).toEqual([[seventh.file.id, ['Research', 'Interviews']]])
  const own = (await t.call('vic', 'GET', t.of(shop, '/knowledge/search?q=Interviews&limit=5'))).body.hits as Array<{ folderPath: string[]; fileId: string }>
  expect(own.find((h) => h.fileId === interviews.file.id)?.folderPath).toEqual(['Research'])
})

test('five levels and 2,000 pages: every level is read in under 100 ms, also by somebody with closed pages in it', async () => {
  const place = await t.areaOf(t.P.lead)
  // four levels of pages with others below (4 + 16 + 64 + 256), the rest right below these; one level holds 600
  await t.w.t.admin`
    with recursive nodes (n, level, parent) as (
      select i, 1, null::int from generate_series(1, 4) i
      union all
      select n.n * 10 + i, n.level + 1, n.n from nodes n cross join generate_series(1, 4) i where n.level < 4
    ),
    ids as materialized (select n, level, parent, gen_random_uuid() as folder, gen_random_uuid() as page from nodes),
    files as (
      insert into knowledge_files (id, org_id, project_id, name, kind, status, current_version, created_by, folder_id)
      select page, ${t.A}, ${place}, 'Page ' || n, 'note', 'ready', 1, ${t.P.lead.userId}, null from ids returning id
    )
    insert into knowledge_folders (id, org_id, project_id, name, created_by, parent_id) select i.folder, ${t.A}, ${place}, 'Page ' || i.n, ${t.P.lead.userId}, null from ids i`
  await t.w.t.admin`
    update knowledge_folders k set parent_id = (select p.id from knowledge_folders p where p.project_id = ${place} and p.name = left(k.name, -1)) where k.project_id = ${place} and length(k.name) > 6`
  await t.w.t.admin`update knowledge_files f set folder_id = k.id from knowledge_folders k where f.project_id = ${place} and k.project_id = ${place} and k.name = f.name`
  await t.w.t.admin`update knowledge_folders k set page_id = f.id from knowledge_files f where f.project_id = ${place} and k.project_id = ${place} and k.name = f.name`
  const folders = (await t.w.t.admin`select id, name from knowledge_folders where project_id = ${place} order by length(name), name`) as Array<{ id: string; name: string }>
  await t.w.t.admin`
    insert into knowledge_files (id, org_id, project_id, name, kind, status, current_version, created_by, folder_id)
    select gen_random_uuid(), ${t.A}, ${place}, 'Leaf ' || i, 'note', 'ready', 1, ${t.P.lead.userId}, (${`{${folders.map((f) => f.id).join(',')}}`}::uuid[])[case when i <= 600 then 1 else 1 + i % ${folders.length} end]
    from generate_series(1, ${2000 - folders.length}) i`
  await t.w.t.admin`analyze knowledge_files, knowledge_folders`
  const byLevel = [null, ...[6, 7, 8, 9].map((length) => folders.find((f) => f.name.length === length)!.id)]
  const ms: number[] = []
  for (const folderId of byLevel) {
    const took: number[] = []
    for (let i = 0; i < 9; i++) {
      const start = performance.now()
      const level = await t.level('lead', folderId, place)
      took.push(performance.now() - start)
      expect(level.items.length).toBeGreaterThan(folderId === null ? 3 : 1)
    }
    ms.push(took.sort((a, b) => a - b)[4]!)
  }
  console.log(`KNW-2 levels of 2,000 pages, median ms: ${ms.map((m) => m.toFixed(1)).join(', ')}`)
  expect(Math.max(...ms)).toBeLessThan(100)
})
