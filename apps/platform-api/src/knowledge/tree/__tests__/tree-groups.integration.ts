/**
 * KNW-1 (#1940) against PostgreSQL, through the routes: what the tree in the web app needs to know of a place.
 *
 * - `of`: what people keep apart from what each connected source brought. Every file stands in one of them and once, also where people and
 *   sources share a folder; the folders on the way to it are there, and the numbers count what belongs there.
 * - `needs`: why a file needs somebody, the most pressing reason first; how many there are in the place, and the list of them.
 * - How many files are being read.
 * - Who: what somebody may not read is in no group and in no number; another organisation and nobody of the project get 404.
 * - 60 folders with 2,000 files, and what a level reads while PostgreSQL does not know yet how many there are.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { KnowledgeFile, KnowledgeFileNeed, KnowledgeTreeLevel } from '@nexgile/platform-client'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createProject, putMember } from '../../../specs/store.ts'
import { readLevel } from '../store.ts'
import { treeWorld, type TreeWorld } from './world.ts'
import type { Who } from '../../../specs/private-areas/__tests__/world.ts'

setDefaultTimeout(60_000)

let t: TreeWorld
/** A place of its own for each test. */
let place = ''

beforeAll(async () => {
  t = await treeWorld({ on: ['specs.knowledge_documents'] })
}, 120_000)
afterAll(async () => {
  await t?.close()
})
let shops = 0
beforeEach(async () => {
  t.w.clock.now += 3_601_000
  place = await aShop()
})

async function aShop(): Promise<string> {
  const n = ++shops
  const owner = { userId: t.P.owner.userId, source: 'person' as const }
  return t.w.t.db.withOrg(
    t.A,
    async (tx) => {
      const { id } = await createProject(tx, t.sctx, owner, { name: `Shop ${n}`, key: `SH${String.fromCharCode(64 + n)}`, visibility: 'private' })
      for (const [who, role] of [['lead', 'owner'], ['pia', 'editor'], ['vic', 'viewer']] as const) await putMember(tx, t.sctx, owner, id, t.P[who].userId, role)
      return id
    },
    { userId: owner.userId },
  )
}

const db = () => t.w.t.admin
async function aSource(name: string, kind = 'sharepoint'): Promise<string> {
  const id = Bun.randomUUIDv7()
  await db()`insert into knowledge_sources (id, org_id, project_id, name, kind, created_by) values (${id}, ${t.A}, ${place}, ${name}, ${kind}, ${t.P.lead.userId})`
  return id
}
const file = async (name: string, folderId?: string) => (await t.upload(t.P.pia, place, name, `# ${name}`, folderId)).id
/** From now on the source keeps the file. */
const brought = (fileId: string, sourceId: string) => db()`update knowledge_files set source_id = ${sourceId}, external_id = ${fileId}, source_state = 'current' where id = ${fileId}`
const bySync = (...folderIds: string[]) => db()`update knowledge_folders set created_by = null where id = any(${`{${folderIds.join(',')}}`}::uuid[])`
const ready = (...fileIds: string[]) => db()`update knowledge_files set status = 'ready' where id = any(${`{${fileIds.join(',')}}`}::uuid[])`

/** The whole tree of a group: `Folder (2)` with what is in it, and the files. */
async function whole(of: string | null, who: Who = 'pia', at: string | null = null): Promise<string[]> {
  const out: string[] = []
  for (const item of (await t.level(who, at, place, of ? `&of=${of}` : '')).items) {
    const level = item.folderId ? await whole(of, who, item.folderId) : []
    if (item.folderId) expect([item.name, item.below]).toEqual([item.name, level.filter((x) => !x.startsWith('  ')).length])
    out.push(item.folderId ? `${item.name}/` : item.name, ...level.map((x) => `  ${x}`))
  }
  return out
}
const files = (lines: readonly string[]) => lines.map((x) => x.trim()).filter((x) => !x.endsWith('/'))

describe('ours and connected', () => {
  test('every file once: with people, or with the source that brought it, below the folders on the way to it', async () => {
    const [ours, shared, wiki, pages, empty] = [await t.folder('Research', null, place), await t.folder('Contracts', null, place), await t.folder('Wiki', null, place), '', await t.folder('Empty', null, place)]
    const inner = pages || (await t.folder('Pages', wiki, place))
    const [shop, checkout, script] = [await aSource('Shop'), await aSource('Checkout', 'confluence'), await aSource('Build', 'api')]
    const [interview, own, theirs, page, other, top, pushed] = [await file('interview.md', ours), await file('own.md', shared), await file('theirs.md', shared), await file('page.md', inner), await file('other.md', inner), await file('top.md'), await file('pushed.md')]
    await brought(theirs, shop)
    await brought(page, checkout)
    await brought(other, shop)
    await brought(top, shop)
    await brought(pushed, script)
    const [brochures, brochure] = [await t.folder('Brochures', shared, place), await file('brochure.md')]
    await db()`update knowledge_files set folder_id = ${brochures} where id = ${brochure}`
    await brought(brochure, shop)
    await bySync(wiki, inner, brochures)
    const note = await t.page('A page', { folderId: ours }, { placeId: place })

    expect(await whole('ours')).toEqual(['Contracts/', '  own.md', 'Empty/', 'Research/', '  A page', '  interview.md', 'pushed.md'])
    expect(await whole(shop)).toEqual(['Contracts/', '  Brochures/', '    brochure.md', '  theirs.md', 'Wiki/', '  Pages/', '    other.md', 'top.md'])
    expect(await whole(checkout)).toEqual(['Wiki/', '  Pages/', '    page.md'])
    // together they are the whole, each file once
    const everything = files(await whole(null))
    expect([...files(await whole('ours')), ...files(await whole(shop)), ...files(await whole(checkout))].sort()).toEqual(everything.sort())
    expect(new Set(everything).size).toBe(everything.length)
    expect([interview, own, empty, note.file.id].every(Boolean)).toBe(true)
    // a script fills it like a person does: it stands with what people keep
    expect(await whole(script)).toEqual(['pushed.md'])
  })

  test('a folder that a sync made and in which somebody put a file is in both; what no source has any more is ours', async () => {
    const [wiki, source] = [await t.folder('Wiki', null, place), await aSource('Shop')]
    const [theirs, mine] = [await file('theirs.md', wiki), await file('mine.md', wiki)]
    await brought(theirs, source)
    await bySync(wiki)
    expect([await whole('ours'), await whole(source)]).toEqual([['Wiki/', '  mine.md'], ['Wiki/', '  theirs.md']])
    await db()`update knowledge_files set status = 'deleted' where id = ${mine}`
    expect([await whole('ours'), await whole(source)]).toEqual([[], ['Wiki/', '  theirs.md']])
    await db()`update knowledge_files set source_id = null, external_id = null where id = ${theirs}`
    expect([await whole('ours'), await whole(source)]).toEqual([['Wiki/', '  theirs.md'], []])
  })

  test('page by page, in the order that people gave, without what belongs elsewhere', async () => {
    const source = await aSource('Shop')
    const ids: string[] = []
    for (let i = 1; i <= 7; i++) ids.push(await file(`file ${i}.md`))
    await brought(ids[2]!, source)
    await brought(ids[4]!, source)
    expect((await t.move({ fileId: ids[6]! }, null, null, 'pia', place)).status).toBe(200)
    const seen: string[] = []
    let cursor = ''
    do {
      const res = await t.call('pia', 'GET', t.tree(place, `?of=ours&limit=2${cursor && `&cursor=${encodeURIComponent(cursor)}`}`))
      const level = res.body as KnowledgeTreeLevel
      expect(level.items.length).toBeLessThanOrEqual(2)
      seen.push(...level.items.map((i) => i.name))
      cursor = level.nextCursor ?? ''
    } while (cursor)
    expect(seen).toEqual(['file 7.md', 'file 1.md', 'file 2.md', 'file 4.md', 'file 6.md'])
  })

  test('what somebody may not read is in no group, and its folder neither', async () => {
    const [wiki, source] = [await t.folder('Salaries', null, place), await aSource('Shop')]
    const theirs = await file('salaries.md', wiki)
    await brought(theirs, source)
    await bySync(wiki)
    const list = crypto.randomUUID()
    await db()`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${t.A}, ${place}, 'Contract', 'contract', true, ${`{${theirs}}`}::uuid[])`
    await db()`insert into demand_list_members (org_id, list_id, user_id) values (${t.A}, ${list}, ${t.P.pia.userId})`
    await db()`update knowledge_files set status = 'failed', failed_reason = 'convert_error' where id = ${theirs}`
    expect(await whole(source)).toEqual(['Salaries/', '  salaries.md'])
    expect(await whole(source, 'vic')).toEqual([])
    expect([(await t.level('pia', null, place)).place!.needs.unread, (await t.level('vic', null, place)).place!.needs.unread]).toEqual([1, 0])
    const listed = async (who: Who) => ((await t.call(who, 'GET', t.of(place, '/knowledge?needs=unread'))).body as { items: KnowledgeFile[] }).items.map((f) => f.name)
    expect([await listed('pia'), await listed('vic')]).toEqual([['salaries.md'], []])
    // who has no role on the project, and another organisation, are not told that the source is there
    for (const who of ['nora', 'outsider'] as const) expect((await t.call(who, 'GET', t.tree(place, `?of=${source}`))).status).toBe(404)
  })

  test('KNW-2: the pages alone by their name, or the files, for the window that moves something', async () => {
    const page = await t.page('Prices of ladders', null, { placeId: place })
    const other = await t.page('Hours', null, { placeId: place })
    await file('Prices of nails.md')
    const named = async (query: string) => ((await t.call('vic', 'GET', t.of(place, `/knowledge?${query}`))).body as { items: KnowledgeFile[] }).items.map((f) => f.name)
    expect(await named('kind=note')).toEqual([other.file.name, page.file.name])
    expect(await named('kind=note&query=prices')).toEqual([page.file.name])
    expect(await named('kind=file')).toEqual(['Prices of nails.md'])
    expect(await named('query=prices')).toEqual(['Prices of ladders', 'Prices of nails.md'])
    // read on from one page of the list to the next, the others stay out
    const first = (await t.call('vic', 'GET', t.of(place, '/knowledge?kind=note&limit=1'))).body as { items: KnowledgeFile[]; nextCursor: string }
    expect([...first.items.map((f) => f.name), ...(await named(`kind=note&limit=1&cursor=${encodeURIComponent(first.nextCursor)}`))]).toEqual([other.file.name, page.file.name])
    expect((await t.call('vic', 'GET', t.of(place, '/knowledge?kind=folder'))).status).toBe(400)
  })

  test('a source that is not there, and what is no source', async () => {
    await file('own.md')
    expect((await t.level('pia', null, place, `&of=${crypto.randomUUID()}`)).items).toEqual([])
    expect((await t.call('pia', 'GET', t.tree(place, '?of=theirs'))).status).toBe(400)
    expect((await t.call('pia', 'GET', t.of(place, '/knowledge?needs=everything'))).status).toBe(400)
  })
})

describe('what needs somebody', () => {
  const needsOf = async (who: Who = 'pia', app = t.app) => {
    const res = await app.call(t.P[who], 'GET', t.tree(place))
    if (res.status !== 200) throw new Error(res.text)
    const level = res.body as KnowledgeTreeLevel
    return { files: Object.fromEntries(level.items.flatMap((i) => (i.needs ? [[i.name, i.needs]] : []))) as Record<string, KnowledgeFileNeed>, place: level.place! }
  }

  /** One file for each reason, and one for each thing that is none. */
  async function aMess() {
    const names = ['secret', 'hidden data', 'failed', 'lost', 'held', 'listed', 'withdrawn', 'replaced by a word', 'replaced', 'ended', 'last day', 'fine', 'being read', 'arriving', 'from a source', 'kept out by its label'] as const
    const id = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await file(`${name}.md`)] as const))) as Record<(typeof names)[number], string>
    await ready(...Object.values(id))
    const set = (name: (typeof names)[number], sql: string) => db().unsafe(`update knowledge_files set ${sql} where id = '${id[name]}'`)
    await set('secret', `status = 'refused', refused_reason = 'aws-key:3'`)
    await set('hidden data', `status = 'refused', refused_reason = 'personal_data:0'`)
    await set('kept out by its label', `status = 'refused', refused_reason = 'label:0'`)
    await set('failed', `status = 'failed', failed_reason = 'convert_error'`)
    await set('lost', `status = 'uploading'`)
    await db()`update objects set state = 'pending', expires_at = now() - interval '1 hour' where id = (select object_id from knowledge_versions where file_id = ${id.lost})`
    await set('held', `status = 'held'`)
    for (const [name, state] of [['held', 'held'], ['listed', 'listed']] as const) await db()`update knowledge_versions set personal_data = ${state}, personal_data_found = '[{"kind":"email","line":1}]'::jsonb, personal_data_at = now() where file_id = ${id[name]}`
    await set('withdrawn', `source_state = 'withdrawn', withdrawn_at = now()`)
    await set('replaced by a word', `document_state = 'replaced', state_set = 'replaced'`)
    await set('replaced', `superseded_by = '${id.fine}', superseded_at = now()`)
    await set('ended', `valid_to = current_date - 2`)
    await set('last day', `valid_to = current_date + 2`)
    await set('being read', `status = 'processing', valid_to = current_date - 2`)
    await set('arriving', `status = 'uploading', source_id = '${await aSource('Shop')}', external_id = 'a1'`)
    return id
  }
  const EVERY = {
    'secret.md': 'secret', 'hidden data.md': 'personal_data', 'failed.md': 'unread', 'lost.md': 'unread', 'held.md': 'personal_data', 'listed.md': 'personal_data',
    'withdrawn.md': 'old', 'replaced by a word.md': 'old', 'replaced.md': 'old', 'ended.md': 'old',
  } as const

  test('one reason for each file, how many there are, and the list of them', async () => {
    await aMess()
    const seen = await needsOf()
    expect(seen.files).toEqual(EVERY)
    expect(seen.place).toEqual({ reading: 2, needs: { secret: 1, unread: 2, personal_data: 3, old: 4 } })
    for (const [needs, n] of Object.entries(seen.place.needs)) {
      const res = await t.call('pia', 'GET', t.of(place, `/knowledge?needs=${needs}`))
      const names = (res.body as { items: KnowledgeFile[] }).items.map((f) => f.name)
      expect([needs, names]).toEqual([needs, Object.entries(EVERY).filter(([, why]) => why === needs).map(([name]) => name).sort()])
      expect(names).toHaveLength(n)
    }
    // the tree says of a file that never arrived what the list says
    expect((await t.level('pia', null, place)).items.find((i) => i.name === 'lost.md')?.status).toBe('failed')
    // below the top nobody asks
    expect((await t.level('pia', await t.folder('Below', null, place), place)).place).toBeNull()
  })

  test('the most pressing reason counts when there are more', async () => {
    const id = await aMess()
    await db()`update knowledge_files set valid_to = current_date - 2, source_state = 'withdrawn', withdrawn_at = now() where id = any(${`{${[id.secret, id.failed, id.listed].join(',')}}`}::uuid[])`
    expect((await needsOf()).files).toEqual(EVERY)
  })

  test('what is switched off is no reason', async () => {
    await aMess()
    const without = async (...keys: string[]) => {
      const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(keys.map((key) => [key, { enabled: false }]))), logger: t.w.deps.logger })
      await flags.start()
      try {
        return (await needsOf('pia', t.w.app({ deps: { flags } }))).files
      } finally {
        await flags.stop()
      }
    }
    const left = (...gone: string[]) => Object.fromEntries(Object.entries(EVERY).filter(([name]) => !gone.includes(name)))
    try {
      expect(await without('specs.knowledge_withdrawals')).toEqual(left('withdrawn.md') as never)
      expect(await without('specs.knowledge_states')).toEqual(left('replaced by a word.md') as never)
      expect(await without('specs.knowledge_validity')).toEqual(left('ended.md') as never)
      expect(await without('specs.knowledge_copies')).toEqual(left('replaced.md') as never)
    } finally {
      // the switches are those of the last app that was made
      t.w.app({ deps: { flags: t.w.deps.flags } })
    }
  })

  test('nothing at all, and nothing the matter', async () => {
    expect((await t.level('vic', null, place)).place).toEqual({ reading: 0, needs: { secret: 0, unread: 0, personal_data: 0, old: 0 } })
    const id = await file('fine.md')
    await ready(id)
    expect((await needsOf('vic')).files).toEqual({})
    expect((await needsOf('vic')).place.reading).toBe(0)
  })
})

/** 60 folders with 2,000 files, half of them from the source, and as many more files at the top as `loose` says. */
async function fill(orgId: string, projectId: string, by: string, source: string, loose = 0): Promise<void> {
  await db()`insert into knowledge_folders (id, org_id, project_id, name, created_by) select gen_random_uuid(), ${orgId}, ${projectId}, 'Folder ' || i, case when i <= 30 then ${by}::uuid end from generate_series(1, 60) i`
  await db()`
    with made as (
      insert into knowledge_files (id, org_id, project_id, name, kind, status, current_version, created_by, folder_id, source_id, external_id, source_state)
      select gen_random_uuid(), ${orgId}, ${projectId}, 'File ' || i, 'file', case when i % 50 = 0 then 'failed' when i % 70 = 0 then 'processing' else 'ready' end, 1, ${by}, k.id,
        case when k.created_by is null then ${source}::uuid end, case when k.created_by is null then i::text end, case when k.created_by is null then 'current' end
      from generate_series(1, 2000) i join (select id, created_by, row_number() over (order by name) as n from knowledge_folders where project_id = ${projectId}) k on k.n = 1 + i % 60 returning id
    ),
    more as (
      insert into knowledge_files (id, org_id, project_id, name, kind, status, current_version, created_by)
      select gen_random_uuid(), ${orgId}, ${projectId}, 'Loose ' || i, 'file', 'ready', 1, ${by} from generate_series(1, ${loose}::int) i returning id
    )
    insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256, uploaded_by)
    select ${orgId}, id, 1, null, 'text/markdown', 10, repeat('a', 64), ${by} from (select id from made union all select id from more) all_of_them`
}

test('60 folders with 2,000 files, half of them from a source: each level in under 100 ms', async () => {
  const source = await aSource('Shop')
  await fill(t.A, place, t.P.lead.userId, source)
  await db()`analyze knowledge_files, knowledge_folders, knowledge_versions`
  const ms: Record<string, number> = {}
  for (const [name, ask] of [['ours', () => t.level('pia', null, place, '&of=ours')], ['source', () => t.level('pia', null, place, `&of=${source}`)], ['all', () => t.level('pia', null, place)]] as const) {
    const took: number[] = []
    for (let i = 0; i < 9; i++) {
      const start = performance.now()
      const level = await ask()
      took.push(performance.now() - start)
      expect([level.items.length, level.items.reduce((n, item) => n + item.below, 0) >= 900]).toEqual([name === 'all' ? 60 : 30, true])
      expect(level.place).toEqual({ reading: 23, needs: { secret: 0, unread: 40, personal_data: 0, old: 0 } })
    }
    ms[name] = took.sort((a, b) => a - b)[4]!
  }
  console.log(`KNW-1 top of 2,000 files in 60 folders, median ms: ${Object.entries(ms).map(([name, m]) => `${name} ${m.toFixed(1)}`).join(', ')}`)
  expect(Math.max(...Object.values(ms))).toBeLessThan(100)
})

test('an organisation that has just brought its files, which PostgreSQL has not counted yet: a level does not read all of them again for each row', async () => {
  const by = t.P.outsider.userId
  const { id: projectId } = await t.w.t.db.withOrg(t.B, (tx) => createProject(tx, t.sctx, { userId: by, source: 'person' }, { name: 'New here', key: 'NEW', visibility: 'private' }), { userId: by })
  await file('counted.md')
  await db()`analyze knowledge_files, knowledge_folders, knowledge_versions`
  const source = Bun.randomUUIDv7()
  await db()`insert into knowledge_sources (id, org_id, project_id, name, kind, created_by) values (${source}, ${t.B}, ${projectId}, 'Shop', 'sharepoint', ${by})`
  await fill(t.B, projectId, by, source, 500)
  const read = (inFolder?: string) =>
    t.w.t.db.withOrg(
      t.B,
      async (tx) => {
        const rows = async () => {
          const [row] = await tx.named('test.rows_read')<{ n: number }>`
            select sum(seq_tup_read + coalesce(idx_tup_fetch, 0))::int as n from pg_stat_xact_user_tables where relname in ('knowledge_files', 'knowledge_versions', 'knowledge_folders')`
          return Number(row!.n)
        }
        const before = await rows()
        const level = await readLevel(tx, projectId, { of: 'ours', limit: 100, ...(inFolder ? { in: inFolder } : {}) })
        return { level, rows: (await rows()) - before }
      },
      { userId: by },
    )
  const top = await read()
  expect([top.level.items.length, top.level.nextCursor !== null]).toEqual([100, true])
  const inside = await read(top.level.items[0]!.folderId!)
  expect(inside.level.items.length).toBeGreaterThan(30)
  // about a dozen times over all of them; once for each row would be several hundred thousand
  console.log(`KNW-1 rows read for a level of 2,500 files that nobody counted: top ${top.rows}, a folder ${inside.rows}`)
  expect(Math.max(top.rows, inside.rows)).toBeLessThan(20 * 2_500)
})
