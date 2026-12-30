/**
 * KNW-3 on PostgreSQL: what becomes of what somebody kept for themselves when they, their account or the project have gone.
 *
 * - It closes at once, waits for 30 days and is then deleted for good with its stored bytes; whoever comes back in time finds it as it was.
 * - Support gives it to a colleague, only while its person is away, and nobody else sees it then.
 * - A person's own export holds what they keep for themselves; an organisation's says nothing of it, whoever asks.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJobQueue } from '@nexgile/db'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { runAdmin } from '../../../admin/cli.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { registerPrivateAreaExportPart } from '../../../knowledge/private/export.ts'
import { deleteUnnamedFiles } from '../../../knowledge/stored-files.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { archiveProject, createProject, putMember, removeMember, restoreProject } from '../../store.ts'
import { purgeSpecs, registerSpecsJobs, SPECS_PURGE_JOB } from '../../jobs.ts'
import { sweepPrivateAreas } from '../leaving.ts'
import { archiveOf } from './archive.ts'
import { privateWorld, SECRET, type NoteFile, type PrivateWorld, type Who } from './world.ts'

setDefaultTimeout(60_000)

const HOUR = 3_600_000
const DAY = 24 * HOUR

let p: PrivateWorld
let n = 0

beforeAll(async () => {
  p = await privateWorld()
  await deleteUnnamedFiles(p.w.t.db, p.w.deps.objects, p.w.clock.now + 2 * DAY)
}, 120_000)
afterAll(() => p?.close(), 60_000)
// Notes and uploads are limited per person and hour: every test starts in a new hour
beforeEach(() => {
  p.w.clock.now += HOUR + 1000
})
// and finds no area of the one before it, nor a stored file that nothing names
afterEach(async () => {
  await p.w.t.admin`delete from spec_projects where kind = 'private'`
  await deleteUnnamedFiles(p.w.t.db, p.w.deps.objects, p.w.clock.now + 2 * DAY)
})

type Role = 'owner' | 'editor' | 'viewer'
const call = (who: Who, method: string, path: string, body?: unknown) => p.app.call(p.P[who], method, path, body)
const inOrg = <T>(fn: Parameters<typeof p.w.t.db.withOrg<T>>[1]) => p.w.t.db.withOrg(p.A, fn, { userId: p.P.owner.userId })
const byOwner = () => ({ userId: p.P.owner.userId, source: 'person' as const })

/** A project of its own for a test, whose Owner is Lena. */
async function newProject(...members: Array<[Who, Role]>): Promise<{ id: string; key: string }> {
  const key = `GO${++n}`
  const { id } = await inOrg(async (tx) => {
    const made = await createProject(tx, p.sctx, byOwner(), { name: `Project ${key}`, key, visibility: 'private', description: '' })
    for (const [who, role] of [['lead', 'owner'], ...members] as Array<[Who, Role]>) await putMember(tx, p.sctx, byOwner(), made.id, p.P[who].userId, role)
    return made
  })
  return { id, key }
}
const setRole = (projectId: string, who: Who, role: Role) => inOrg((tx) => putMember(tx, p.sctx, byOwner(), projectId, p.P[who].userId, role))
const leave = (projectId: string, who: Who) => inOrg((tx) => removeMember(tx, p.sctx, byOwner(), projectId, p.P[who].userId))
const setOrgRole = (who: Who, role: 'editor' | 'viewer') => p.w.t.admin`update memberships set role = ${role} where org_id = ${p.A} and user_id = ${p.P[who].userId}`

/** A page of `who`, read by the search as well. */
const pageIn = async (who: Who, areaId: string, name: string, markdown: string, folderId?: string): Promise<NoteFile> => {
  const page = await p.note(p.P[who], areaId, name, markdown, folderId)
  await p.runJobs(page.id)
  return page
}
const newFolder = async (who: Who, areaId: string, name: string, parentId?: string): Promise<{ id: string }> => {
  const res = await call(who, 'POST', p.of(areaId, '/knowledge-folders'), { name, ...(parentId ? { parentId } : {}) })
  expect(res.status).toBe(201)
  return res.body.folder as { id: string }
}

/** Runs the daily look at the areas `days` from now; the people stay signed in, as the clock of the app stands still. */
const sweep = (days = 0, opts?: { page?: number; rows?: number }) => sweepPrivateAreas(p.w.t.db, p.w.clock.now + days * DAY, opts)

interface AreaState {
  leftAt: Date | null
  files: number
}
const stateOf = async (areaId: string): Promise<AreaState | null> => {
  const [row] = (await p.w.t.admin`
    select private_left_at as "leftAt", (select count(*)::int from knowledge_files f where f.project_id = a.id) as files from spec_projects a where a.id = ${areaId} and a.kind = 'private'`) as AreaState[]
  return row ?? null
}
const mayOpen = async (who: Who, fileId: string) => (await call(who, 'GET', p.org(`/knowledge/${fileId}`))).status
const textOf = async (who: Who, fileId: string) => (await call(who, 'GET', p.org(`/knowledge/${fileId}/text`))).text
const opened = async (who: Who, projectId: string) => {
  const res = await call(who, 'GET', p.of(projectId, '/private-area'))
  return { status: res.status, body: res.body as { area: { id: string } | null; mayHave: boolean } }
}
/** The rows of any table that name a project or an area, by table. */
async function rowsOf(projectId: string): Promise<Record<string, number>> {
  const tables = (await p.w.t.admin`
    select c.relname as name from pg_class c join pg_namespace s on s.oid = c.relnamespace and s.nspname = 'public' join pg_attribute a on a.attrelid = c.oid and a.attname = 'project_id' and not a.attisdropped
    where c.relkind in ('r', 'p') and not c.relispartition and format_type(a.atttypid, null) = 'uuid'`) as Array<{ name: string }>
  const out: Record<string, number> = {}
  for (const { name } of tables) {
    const [row] = (await p.w.t.admin.unsafe(`select count(*)::int as n from "${name}" where project_id = '${projectId}'`)) as [{ n: number }]
    if (row.n > 0) out[name] = row.n
  }
  return out
}
const objectOf = async (fileId: string) => {
  const [row] = (await p.w.t.admin`select o.id, o.state, o.size_bytes::int as size, o.key from objects o where o.owner_ref = ${`knowledge_file:${fileId}`}`) as Array<{ id: string; state: string; size: number; key: string }>
  return row!
}
const spaceOf = async () => ((await p.w.t.admin`select bytes::int as bytes from storage_usage where org_id = ${p.A}`) as [{ bytes: number }])[0].bytes
const removalQueued = async (objectId: string) => ((await p.w.t.admin`select count(*)::int as n from jobs where kind = 'storage.delete' and payload::text like ${`%${objectId}%`}`) as [{ n: number }])[0].n > 0

describe('somebody without a role on the project any more', () => {
  test('finds everything as it was when they come back within 30 days, and nobody could open it meanwhile', async () => {
    const shop = await newProject(['pia', 'editor'], ['eddie', 'editor'])
    const area = await p.areaOf(p.P.pia, shop.id)
    const folder = await newFolder('pia', area, `${SECRET} drafts`)
    const page = await pageIn('pia', area, 'idea.md', `# Idea\n\n${SECRET} first.\n`, folder.id)
    expect(await sweep()).toMatchObject({ left: 0, back: 0, deleted: 0, failed: [] })

    await leave(shop.id, 'pia')
    expect(await mayOpen('pia', page.id)).toBe(404)
    expect((await opened('pia', shop.id)).status).toBe(404)
    expect(await sweep()).toMatchObject({ left: 1, back: 0, deleted: 0, failed: [] })
    const since = new Date(p.w.clock.now)
    expect(await stateOf(area)).toEqual({ leftAt: since, files: 1 })
    // the day they left stays the day they left
    expect(await sweep(10)).toMatchObject({ left: 0, deleted: 0 })
    expect(await stateOf(area)).toEqual({ leftAt: since, files: 1 })
    for (const who of ['owner', 'admin', 'lead', 'eddie'] as const) expect(await mayOpen(who, page.id)).toBe(404)

    await setRole(shop.id, 'pia', 'editor')
    // at once, before anybody looked at it
    expect(await textOf('pia', page.id)).toContain(`${SECRET} first.`)
    expect((await opened('pia', shop.id)).body).toEqual({ area: { id: area }, mayHave: true })
    expect(await sweep(20)).toMatchObject({ left: 0, back: 1, deleted: 0 })
    expect(await stateOf(area)).toEqual({ leftAt: null, files: 1 })
    expect((await call('pia', 'GET', p.org(`/knowledge/${page.id}`))).body.file).toMatchObject({ id: page.id, name: 'idea.md', folderId: folder.id })
    // it counts from the next time they leave
    await leave(shop.id, 'pia')
    expect(await sweep(40)).toMatchObject({ left: 1, deleted: 0 })
    expect(await sweep(69)).toMatchObject({ deleted: 0 })
    expect(await sweep(70)).toMatchObject({ deleted: 1 })
    expect(await stateOf(area)).toBeNull()
  })

  test('loses it 30 days later, not a moment before: every row, the stored bytes, and the space it took', async () => {
    const shop = await newProject(['pia', 'editor'], ['eddie', 'editor'])
    const area = await p.areaOf(p.P.pia, shop.id)
    const spaceBefore = await spaceOf()
    const page = await pageIn('pia', area, 'plan.md', `# Plan\n\n${SECRET} second.\n`)
    const file = await p.upload(p.P.pia, area, 'offer.md', `# Offer\n\n${SECRET} third.\n`)
    await p.runJobs(file.id)
    expect((await call('pia', 'GET', p.of(shop.id, `/knowledge/search?q=${SECRET}`))).body.hits.map((h: { fileId: string }) => h.fileId)).toContain(file.id)
    // a page's versions are stored as well
    const objects = [await objectOf(page.id), await objectOf(file.id)]
    expect(await spaceOf()).toBe(spaceBefore + objects[0]!.size + objects[1]!.size)
    const theirs = await p.areaOf(p.P.eddie, shop.id)
    const kept = await pageIn('eddie', theirs, 'mine.md', '# Mine\n\nStays.\n')

    await leave(shop.id, 'pia')
    expect(await sweep()).toMatchObject({ left: 1 })
    expect(await sweepPrivateAreas(p.w.t.db, p.w.clock.now + 30 * DAY - 1)).toMatchObject({ deleted: 0 })
    expect(await stateOf(area)).toMatchObject({ files: 2 })
    expect(await sweep(30)).toEqual({ left: 0, back: 0, deleted: 1, failed: [] })
    expect(await stateOf(area)).toBeNull()
    expect(await rowsOf(area)).toEqual({})
    const [left] = (await p.w.t.admin`
      select (select count(*)::int from knowledge_files where id in (${page.id}, ${file.id})) as files, (select count(*)::int from spec_documents where id = ${page.documentId}) as documents,
        (select count(*)::int from knowledge_chunks where file_id in (${page.id}, ${file.id})) as chunks, (select count(*)::int from knowledge_versions where file_id in (${page.id}, ${file.id})) as versions`) as unknown[]
    expect(left).toEqual({ files: 0, documents: 0, chunks: 0, versions: 0 })

    // the bytes go in the same run
    expect(await objectOf(file.id)).toMatchObject({ state: 'ready' })
    expect(await deleteUnnamedFiles(p.w.t.db, p.w.deps.objects, p.w.clock.now + 30 * DAY)).toBe(2)
    for (const { id } of objects) expect(await removalQueued(id)).toBe(true)
    expect((await objectOf(file.id)).state).toBe('deleting')
    expect(await spaceOf()).toBe(spaceBefore + (await objectOf(kept.id)).size)

    // what the project and the others have is untouched, and nothing is found a second time
    expect(await textOf('eddie', kept.id)).toContain('Stays.')
    expect(await sweep(31)).toEqual({ left: 0, back: 0, deleted: 0, failed: [] })
  })

  test('keeps it when they came back before the run of that day, and starts anew when it was deleted', async () => {
    const shop = await newProject(['pia', 'editor'])
    const area = await p.areaOf(p.P.pia, shop.id)
    const page = await pageIn('pia', area, 'late.md', `# Late\n\n${SECRET} fourth.\n`)
    await leave(shop.id, 'pia')
    await sweep()
    await setRole(shop.id, 'pia', 'viewer')
    expect(await sweep(45)).toMatchObject({ back: 1, deleted: 0 })
    expect(await textOf('pia', page.id)).toContain(SECRET)

    await leave(shop.id, 'pia')
    await sweep()
    expect(await sweep(31)).toMatchObject({ deleted: 1 })
    await setRole(shop.id, 'pia', 'editor')
    expect((await opened('pia', shop.id)).body).toEqual({ area: null, mayHave: true })
    const again = await p.areaOf(p.P.pia, shop.id)
    expect(again).not.toBe(area)
    expect(await stateOf(again)).toEqual({ leftAt: null, files: 0 })
  })

  test('is only who has none: less than before is still a role, whether on the project or in the organisation', async () => {
    const shop = await newProject(['nora', 'editor'])
    const area = await p.areaOf(p.P.nora, shop.id)
    await pageIn('nora', area, 'less.md', `# Less\n\n${SECRET} fifth.\n`)
    await setRole(shop.id, 'nora', 'viewer')
    expect(await sweep()).toMatchObject({ left: 0 })
    await setOrgRole('nora', 'viewer')
    expect(await sweep()).toMatchObject({ left: 0 })
    expect(await sweep(60)).toMatchObject({ left: 0, deleted: 0 })
    expect(await stateOf(area)).toEqual({ leftAt: null, files: 1 })
    await setOrgRole('nora', 'editor')
  })

  test('loses only what they kept in that project', async () => {
    const [one, two] = [await newProject(['pia', 'editor']), await newProject(['pia', 'editor'])]
    const [first, second] = [await p.areaOf(p.P.pia, one.id), await p.areaOf(p.P.pia, two.id)]
    await pageIn('pia', first, 'one.md', `# One\n\n${SECRET} sixth.\n`)
    const stays = await pageIn('pia', second, 'two.md', `# Two\n\n${SECRET} seventh.\n`)
    await leave(one.id, 'pia')
    expect(await sweep()).toMatchObject({ left: 1 })
    expect(await textOf('pia', stays.id)).toContain('seventh')
    expect(await sweep(30)).toMatchObject({ deleted: 1 })
    expect([await stateOf(first), await stateOf(second)]).toEqual([null, { leftAt: null, files: 1 }])
    expect(await textOf('pia', stays.id)).toContain('seventh')
  })

  test('is also who left the organisation, or became a guest of it; an account that is deleted takes it along at once', async () => {
    const shop = await newProject()
    const people: Array<{ userId: string; area: string }> = []
    for (const tag of ['gone', 'guest', 'account']) {
      const person = await p.w.signIn(`knw3-${tag}-${n}-${p.w.clock.now}@a.test`)
      await p.w.t.admin`insert into memberships (org_id, user_id, role) values (${p.A}, ${person.userId}, 'editor')`
      await inOrg((tx) => putMember(tx, p.sctx, byOwner(), shop.id, person.userId, 'editor'))
      const area = await p.areaOf(person, shop.id)
      await p.note(person, area, `${tag}.md`, `# ${tag}\n\nHeld.\n`)
      people.push({ userId: person.userId, area })
    }
    const [gone, guest, account] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0]]
    expect(await sweep()).toMatchObject({ left: 0 })
    await p.w.t.admin`delete from memberships where org_id = ${p.A} and user_id = ${gone.userId}`
    await p.w.t.admin`delete from memberships where org_id = ${p.A} and user_id = ${guest.userId}`
    await guestRows(p.w.t.admin, { orgId: p.A, projectId: shop.id, by: p.P.owner.userId, userId: guest.userId, email: 'guest@guests.test', role: 'editor', now: p.w.clock.now })
    expect(await sweep()).toMatchObject({ left: 2, deleted: 0 })

    await p.w.t.admin`delete from users where id = ${account.userId}`
    expect(await stateOf(account.area)).toMatchObject({ leftAt: null, files: 1 })
    expect(await sweep(1)).toMatchObject({ left: 0, deleted: 1 })
    expect([await stateOf(gone.area), await stateOf(guest.area), await stateOf(account.area)].map((s) => s && s.files)).toEqual([1, 1, null])
    expect(await sweep(30)).toMatchObject({ deleted: 2 })
  })
})

describe('until the next run, the area of an account that is deleted', () => {
  // Whose area it was is empty then, and so is the reader of a job: empty and empty are not the same person
  test('is shut to everybody, to work without a reader too, in every table; only the sweep sees it', async () => {
    const WORD = 'Betelgeuse'
    const shop = await newProject(['owner', 'editor'])
    const person = await p.w.signIn(`knw3-window-${p.w.clock.now}@a.test`)
    await p.w.t.admin`insert into memberships (org_id, user_id, role) values (${p.A}, ${person.userId}, 'editor')`
    await inOrg((tx) => putMember(tx, p.sctx, byOwner(), shop.id, person.userId, 'editor'))
    const area = await p.areaOf(person, shop.id)
    await p.note(person, area, `${WORD}.md`, `# ${WORD}\n\n${WORD} text.\n`)
    const file = await p.upload(person, area, `${WORD}-sent.md`, `# ${WORD}\n\n${WORD} words.\n`)
    await p.runJobs(file.id)
    await p.w.t.admin`delete from users where id = ${person.userId}`

    const tables = (await p.w.t.admin`
      select tablename as name from pg_policies join information_schema.columns c on c.table_schema = 'public' and c.table_name = tablename and c.column_name = 'project_id'
      where policyname = 'private_area' order by 1`) as Array<{ name: string }>
    const held = await rowsOf(area)
    const seen = async (opts: Parameters<typeof p.w.t.db.withOrg>[2]) =>
      (
        await p.w.t.db.withOrg(
          p.A,
          (tx) => tx.named('test.private_area.seen')<{ name: string }>`
            select t.name from unnest(${`{${tables.map((x) => x.name).join(',')}}`}::text[]) as t(name)
            where query_to_xml(format('select 1 as there from %I where project_id = %L limit 1', t.name, ${area}::text), false, true, '')::text like '%there%' order by t.name collate "C"`,
          opts,
        )
      ).map((row) => row.name)
    expect(Object.keys(held)).toEqual(expect.arrayContaining(['spec_documents', 'knowledge_files']))
    expect(await seen({ privateAreas: 'platform' })).toEqual(tables.map((t) => t.name).filter((name) => held[name]))
    expect(await seen({})).toEqual([])
    expect(await seen({ userId: p.P.owner.userId, areas: true })).toEqual([])
    const files = await p.w.t.db.withOrg(p.A, (tx) => tx.named('test.shut')<{ shut: boolean }>`select private_area_shut(${area}) as shut`, {})
    expect(files[0]!.shut).toBe(true)
    registerPrivateAreaExportPart()
    const tmp = mkdtempSync(join(tmpdir(), 'knw3-window-'))
    try {
      const archive = await archiveOf(p, 'owner', p.org('/exports'), tmp)
      expect(Object.entries(archive).filter(([name, text]) => name.includes(WORD) || text.includes(WORD)).map(([name]) => name)).toEqual([])
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
    expect(await sweep(1)).toMatchObject({ deleted: 1 })
    expect(await stateOf(area)).toBeNull()
  })
})

describe('a project that is deleted', () => {
  test('keeps what people have in it as it is while it can come back, and takes it along for good', async () => {
    const space = await spaceOf()
    const shop = await newProject(['pia', 'editor'], ['eddie', 'editor'])
    const [hers, his] = [await p.areaOf(p.P.pia, shop.id), await p.areaOf(p.P.eddie, shop.id)]
    const page = await pageIn('pia', hers, 'wait.md', `# Wait\n\n${SECRET} eighth.\n`)
    const file = await p.upload(p.P.eddie, his, 'his.md', '# His\n\nWaits too.\n')
    const shared = await p.upload(p.P.lead, shop.id, 'shared.md', '# Shared\n\nOf the project.\n')
    await p.runJobs(file.id, shared.id)
    await leave(shop.id, 'eddie')
    await sweep()
    await inOrg((tx) => archiveProject(tx, p.sctx, byOwner(), shop.id))
    expect(await mayOpen('pia', page.id)).toBe(404)
    // nobody has a role on it now, which is not leaving; and what would be due waits for the project
    expect(await sweep(29)).toEqual({ left: 0, back: 0, deleted: 0, failed: [] })
    expect([await stateOf(hers), await stateOf(his)]).toEqual([{ leftAt: null, files: 1 }, { leftAt: new Date(p.w.clock.now), files: 1 }])

    await inOrg((tx) => restoreProject(tx, p.sctx, byOwner(), shop.id))
    expect(await textOf('pia', page.id)).toContain(SECRET)
    await setRole(shop.id, 'eddie', 'editor')
    expect(await sweep(35)).toMatchObject({ back: 1, deleted: 0 })

    const [mine, ours] = [await objectOf(file.id), await objectOf(shared.id)]
    await inOrg((tx) => archiveProject(tx, p.sctx, byOwner(), shop.id))
    expect(await purgeSpecs(p.w.t.db, p.w.clock.now + 29 * DAY)).toMatchObject({ projects: 0, failed: [] })
    expect(await stateOf(hers)).toMatchObject({ files: 1 })
    expect(await purgeSpecs(p.w.t.db, p.w.clock.now + 30 * DAY, { rows: 3 })).toMatchObject({ projects: 1, failed: [] })
    expect([await stateOf(hers), await stateOf(his), await rowsOf(hers), await rowsOf(his), await rowsOf(shop.id)]).toEqual([null, null, {}, {}, {}])
    // the files of the project itself left their bytes behind as well
    expect(await spaceOf()).toBeGreaterThan(space)
    expect(await deleteUnnamedFiles(p.w.t.db, p.w.deps.objects, p.w.clock.now + 30 * DAY)).toBe(3)
    expect([await removalQueued(mine.id), await removalQueued(ours.id)]).toEqual([true, true])
    expect(await spaceOf()).toBe(space)
  })

  test('takes no stored file that a version still names, none of today, and none that is still sent', async () => {
    const shop = await newProject(['pia', 'editor'])
    const file = await p.upload(p.P.pia, await p.areaOf(p.P.pia, shop.id), 'named.md', '# Named\n\nStays.\n')
    await p.runJobs(file.id)
    const at = new Date(p.w.clock.now)
    const lone = async (state: string, objectClass: string) => {
      const id = Bun.randomUUIDv7()
      await p.w.t.admin`
        insert into objects (id, org_id, owner_user_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, sha256, state, created_by, created_at, ready_at)
        select ${id}, org_id, owner_user_id, ${objectClass}, bucket, ${`lone/${id}`}, ${`knowledge_file:${Bun.randomUUIDv7()}`}, 'lone.md', content_type, size_bytes, sha256, ${state}, created_by, ${at}, ${state === 'ready' ? at : null} from objects where owner_ref = ${`knowledge_file:${file.id}`}`
      return id
    }
    const [gone, sent, other] = [await lone('ready', 'knowledge'), await lone('pending', 'knowledge'), await lone('ready', 'spec_attachment')]
    const stateNow = async () => Promise.all([gone, sent, other, (await objectOf(file.id)).id].map(async (id) => ((await p.w.t.admin`select state from objects where id = ${id}`) as [{ state: string }])[0].state))
    expect(await deleteUnnamedFiles(p.w.t.db, p.w.deps.objects, p.w.clock.now + DAY - 1)).toBe(0)
    expect(await stateNow()).toEqual(['ready', 'pending', 'ready', 'ready'])
    expect(await deleteUnnamedFiles(p.w.t.db, p.w.deps.objects, p.w.clock.now + DAY, { batch: 1 })).toBe(1)
    const [first, ...rest] = await stateNow()
    expect(first).not.toBe('ready')
    expect(rest).toEqual(['pending', 'ready', 'ready'])
    await p.w.t.admin`delete from objects where id in (${gone}, ${sent}, ${other})`
  })
})

describe('the daily run', () => {
  test('looks at all areas, page by page, deletes a large one in parts, and one that fails keeps no other from it', async () => {
    const shop = await newProject(['pia', 'editor'], ['eddie', 'editor'], ['vic', 'editor'])
    const areas = await Promise.all((['pia', 'eddie', 'vic'] as const).map((who) => p.areaOf(p.P[who], shop.id)))
    for (const [i, who] of (['pia', 'eddie', 'vic'] as const).entries()) {
      for (let k = 0; k < 7; k++) await pageIn(who, areas[i]!, `page-${k}.md`, `# Page ${k}\n\nText ${k}.\n`)
      await leave(shop.id, who)
    }
    expect(await sweep(0, { page: 1 })).toMatchObject({ left: 3, failed: [] })
    const [first, bad, last] = areas.toSorted() as [string, string, string]
    await p.w.t.admin.unsafe(`create function knw3_stop() returns trigger language plpgsql as $$ begin raise exception 'stopped by the test'; end $$`)
    await p.w.t.admin.unsafe(`create trigger knw3_stop before delete on spec_projects for each row when (old.id = '${bad}') execute function knw3_stop()`)
    try {
      const log = createCapturingLogger({ env: 'test', version: 'test' })
      const registry = new JobRegistry()
      registerSpecsJobs(registry, { objects: p.w.deps.objects })
      const at = p.w.clock.now + 30 * DAY
      const run = () => registry.get(SPECS_PURGE_JOB)!.handler({}, { jobId: Bun.randomUUIDv7(), kind: SPECS_PURGE_JOB, queue: createJobQueue(p.w.t.db), orgId: null, db: p.w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(at) })
      await expect(Promise.resolve(run())).rejects.toThrow('1 projects, specs and documents could not be deleted for good')
      expect([await stateOf(first), (await stateOf(bad)) !== null, await stateOf(last)]).toEqual([null, true, null])
      expect(log.entries().find((e) => e.event === 'specs.purge')).toMatchObject({ private_areas_deleted: 2, failed: 1 })
      expect(log.entries().find((e) => e.event === 'specs.purge.failed')).toMatchObject({ kind: 'private_area', id: bad, org_id: p.A })
      // no name and no text in the lines
      expect(JSON.stringify(log.entries())).not.toMatch(/page-\d/)
      await p.w.t.admin.unsafe('drop trigger knw3_stop on spec_projects')
      await run()
      expect(await stateOf(bad)).toBeNull()
    } finally {
      await p.w.t.admin.unsafe('drop trigger if exists knw3_stop on spec_projects; drop function knw3_stop()')
    }
  })

  test('deletes an area in parts of the size it is given', async () => {
    const shop = await newProject(['pia', 'editor'])
    const area = await p.areaOf(p.P.pia, shop.id)
    for (let k = 0; k < 5; k++) await pageIn('pia', area, `part-${k}.md`, `# Part ${k}\n\nText ${k}.\n`)
    await leave(shop.id, 'pia')
    await sweep()
    expect(await sweep(30, { rows: 2 })).toEqual({ left: 0, back: 0, deleted: 1, failed: [] })
    expect(await rowsOf(area)).toEqual({})
  })
})

describe('support gives it to a colleague', () => {
  const cli = async (...args: string[]) => {
    const [out, err] = [[] as string[], [] as string[]]
    const code = await runAdmin(args, {}, { io: { out: (l) => void out.push(l), err: (l) => void err.push(l) }, db: p.w.t.db, config: p.app.config, now: () => new Date(p.w.clock.now) })
    return { code, out, err: err.join('\n') }
  }
  const slug = async () => ((await p.w.t.admin`select slug from organizations where id = ${p.A}`) as [{ slug: string }])[0].slug
  const emailOf = async (who: Who) => ((await p.w.t.admin`select primary_email as email from users where id = ${p.P[who].userId}`) as [{ email: string }])[0].email
  const handOver = async (key: string, over: { org?: string; from?: string; to?: string } = {}) =>
    cli('private-area', 'hand-over', '--org', over.org ?? (await slug()), '--project', key, '--from', over.from ?? (await emailOf('pia')), '--to', over.to ?? (await emailOf('eddie')), '--reason', 'TICKET-7', '--operator', 'ops@nexgile.test')

  test('as a private project of their own, with its folders, earlier versions and comments, and nobody else sees it', async () => {
    const shop = await newProject(['pia', 'editor'], ['eddie', 'editor'])
    const area = await p.areaOf(p.P.pia, shop.id)
    const folder = await newFolder('pia', area, 'Drafts')
    const page = await pageIn('pia', area, 'handed.md', `# Handed\n\n${SECRET} ninth.\n`, folder.id)
    expect((await call('pia', 'POST', p.org(`/documents/${page.documentId}/comment-threads`), { anchor: { type: 'document' }, body: `${SECRET} remark` })).status).toBe(201)
    const file = await p.upload(p.P.pia, area, 'bytes.md', `# Bytes\n\n${SECRET} tenth.\n`)
    await p.runJobs(file.id)

    const list = ['private-area', 'list', '--org', await slug(), '--user', await emailOf('pia')]
    const before = await cli(...list)
    expect(before).toMatchObject({ code: 0, err: '' })
    expect(before.out.find((l) => l.startsWith(`${shop.key}\t`))).toBe(`${shop.key}\t2 files\thas a role on the project`)
    expect(await handOver(shop.key)).toMatchObject({ code: 1, out: [], err: expect.stringContaining('they still have a role on the project') })

    await leave(shop.id, 'pia')
    // the look at the list is enough: nobody has to wait for the night
    const after = await cli(...list)
    expect(after.out.find((l) => l.startsWith(`${shop.key}\t`))).toBe(`${shop.key}\t2 files\tno role since ${new Date(p.w.clock.now).toISOString()}, deleted after ${new Date(p.w.clock.now + 30 * DAY).toISOString()}`)
    expect([...before.out, ...after.out].join('\n')).not.toMatch(new RegExp(`${SECRET}|handed|bytes|Drafts`))

    const done = await handOver(shop.key.toLowerCase())
    expect(done.code).toBe(0)
    // the line of the log
    expect(JSON.parse(done.err)).toMatchObject({ event: 'specs.private_area.handed_over', project_id: area, files: 2 })
    expect(done.err).not.toMatch(new RegExp(`${SECRET}|@`))
    expect(done.out).toEqual([`handed over: project ${(await call('eddie', 'GET', p.of(area))).body.key} (${area}), 2 files; its Owner is now ${await emailOf('eddie')}`])

    const projects = (await call('eddie', 'GET', p.org('/spec-projects'))).body.items as Array<{ id: string; name: string; visibility: string }>
    expect(projects.find((x) => x.id === area)).toMatchObject({ name: `Private pages from Project ${shop.key}`, visibility: 'private' })
    expect(await textOf('eddie', page.id)).toContain(`${SECRET} ninth.`)
    expect((await call('eddie', 'GET', p.org(`/knowledge/${file.id}/text`))).text).toContain('tenth')
    expect((await call('eddie', 'GET', p.of(area, '/knowledge-folders'))).body.folders).toMatchObject([{ id: folder.id, name: 'Drafts' }])
    expect(JSON.stringify((await call('eddie', 'GET', p.org(`/documents/${page.documentId}/comment-threads`))).body)).toContain(`${SECRET} remark`)
    // they work with it as with any project of theirs
    await pageIn('eddie', area, 'more.md', '# More\n\nMine.\n')
    expect((await call('eddie', 'PUT', p.of(area, `/members/${p.P.vic.userId}`), { role: 'viewer' })).status).toBe(200)
    expect(await mayOpen('vic', page.id)).toBe(200)

    // nobody else, and not in the project that it came from
    for (const who of ['pia', 'lead', 'nora'] as const) expect([who, await mayOpen(who, page.id), (await call(who, 'GET', p.of(area))).status]).toEqual([who, 404, 404])
    expect((await call('lead', 'GET', p.of(shop.id, `/knowledge/search?q=${SECRET}`))).body.hits).toEqual([])
    // a second time there is nothing to give
    expect((await handOver(shop.key)).err).toContain('they keep nothing for themselves in a project with that key')
    // it is no area any more: the daily run leaves it, and its person begins anew when they come back
    expect(await sweep(60)).toMatchObject({ deleted: 0 })
    expect(await textOf('eddie', page.id)).toContain(SECRET)
    await setRole(shop.id, 'pia', 'editor')
    expect((await opened('pia', shop.id)).body.area).toBeNull()
    expect(await p.areaOf(p.P.pia, shop.id)).not.toBe(area)

    const [row] = (await auditRows(p.w.t.admin, p.A, 'specs.private_area.handed_over')).filter((r) => r.target_id === area)
    expect(row).toMatchObject({ actor_type: 'operator', actor_id: 'ops@nexgile.test', target_type: 'spec_project', details: { project_id: shop.id, from_user_id: p.P.pia.userId, to_user_id: p.P.eddie.userId, files: 2, reason: 'TICKET-7' } })
    expect(JSON.stringify(row)).not.toMatch(new RegExp(`${SECRET}|handed\\.md|bytes`))
  })

  test('only to a member who can work with it, only of people and places that are there, and nothing changes when it is refused', async () => {
    const shop = await newProject(['pia', 'editor'])
    const area = await p.areaOf(p.P.pia, shop.id)
    await pageIn('pia', area, 'refused.md', `# Refused\n\n${SECRET} eleventh.\n`)
    await leave(shop.id, 'pia')
    const refusals: Array<[Parameters<typeof handOver>, string]> = [
      [[shop.key, { org: 'no-such-org' }], 'no organisation with that slug'],
      [[shop.key, { from: 'nobody@a.test' }], 'no person with the email address nobody@a.test'],
      [[shop.key, { to: 'nobody@a.test' }], 'no person with the email address nobody@a.test'],
      [[shop.key, { to: await emailOf('pia') }], '--from and --to are the same person'],
      [[shop.key, { to: await emailOf('outsider') }], 'not a member of the organisation'],
      [[shop.key, { to: await emailOf('look') }], 'may only look at things'],
      [[shop.key, { from: await emailOf('lead') }], 'they keep nothing for themselves'],
      [['NOPE'], 'they keep nothing for themselves'],
    ]
    for (const [args, why] of refusals) {
      const res = await handOver(...args)
      expect({ code: res.code, out: res.out, err: res.err }).toEqual({ code: 1, out: [], err: expect.stringContaining(why) })
      expect(res.err).toContain('nothing was changed')
    }
    await inOrg((tx) => archiveProject(tx, p.sctx, byOwner(), shop.id))
    expect((await handOver(shop.key)).err).toContain('the project waits to be deleted: restore it first')
    const list = await cli('private-area', 'list', '--org', await slug(), '--user', await emailOf('pia'))
    expect(list.out).toContain(`${shop.key}\t1 file\tthe project waits to be deleted`)
    expect(await stateOf(area)).toMatchObject({ files: 1 })
    expect((await auditRows(p.w.t.admin, p.A, 'specs.private_area.handed_over')).filter((r) => r.target_id === area)).toEqual([])
  })
})

describe('a confidentiality label that is deleted', () => {
  test('leaves private files too, and the list says nothing of them', async () => {
    const shop = await newProject(['pia', 'editor'])
    const added = await call('admin', 'POST', p.org('/knowledge-labels'), { name: `Internal ${n}`, origin: 'own', rule: 'search_only' })
    expect(added.status).toBe(201)
    const label = added.body.label as { id: string }
    const file = await p.upload(p.P.pia, await p.areaOf(p.P.pia, shop.id), 'labelled.md', `# Labelled\n\n${SECRET} twelfth.\n`)
    await p.runJobs(file.id)
    expect((await call('pia', 'PUT', p.org(`/knowledge/${file.id}/label`), { labelId: label.id })).status).toBe(200)
    expect((await call('admin', 'GET', p.org('/knowledge-labels'))).body.labels.find((l: { id: string }) => l.id === label.id)).toMatchObject({ files: 0 })
    expect((await call('admin', 'DELETE', p.org(`/knowledge-labels/${label.id}`))).status).toBe(204)
    const [row] = (await p.w.t.admin`select label_id as "labelId" from knowledge_files where id = ${file.id}`) as [{ labelId: string | null }]
    expect(row.labelId).toBeNull()
    expect((await call('pia', 'GET', p.org(`/knowledge/${file.id}`))).status).toBe(200)
  })
})

describe('exports', () => {
  let tmp = ''
  beforeAll(() => {
    registerPrivateAreaExportPart()
    tmp = mkdtempSync(join(tmpdir(), 'knw3-exports-'))
  })
  afterAll(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  })

  const exported = (who: Who, path: string) => archiveOf(p, who, path, tmp)

  test("a person's own holds each page and file with its text, only theirs, and says when a project is closed to them", async () => {
    const [shop, left] = [await newProject(['nora', 'editor'], ['eddie', 'editor']), await newProject(['nora', 'editor'])]
    const area = await p.areaOf(p.P.nora, shop.id)
    const outer = await newFolder('nora', area, 'Plans')
    const inner = await newFolder('nora', area, '2027', outer.id)
    const page = await pageIn('nora', area, 'Page: one \u201ctwo\u201d.md', '# Page\n\nKept words. password: hunter2hunter2\n', inner.id)
    const file = await p.upload(p.P.nora, area, 'sent.md', '# Sent\n\nSent words.\n')
    await p.runJobs(file.id)
    const gone = await pageIn('nora', area, 'deleted.md', '# Deleted\n\nDeleted words.\n')
    expect((await call('nora', 'DELETE', p.org(`/knowledge/${gone.id}`))).status).toBe(204)
    await pageIn('nora', await p.areaOf(p.P.nora, left.id), 'closed.md', '# Closed\n\nClosed words.\n')
    await pageIn('eddie', await p.areaOf(p.P.eddie, shop.id), 'eddies.md', '# Eddie\n\nEddies words.\n')
    await p.upload(p.P.lead, shop.id, 'ours.md', '# Ours\n\nOur words.\n')
    await leave(left.id, 'nora')

    const files = await exported('nora', '/api/v1/me/export')
    const list = JSON.parse(files['private-area.json']!) as Array<Record<string, unknown> & { file: string }>
    expect(list).toMatchObject([
      { id: page.id, orgId: p.A, project: { id: shop.id, key: shop.key }, name: 'Page: one \u201ctwo\u201d.md', folder: ['Plans', '2027'], kind: 'note' },
      { id: file.id, name: 'sent.md', folder: [], contentType: 'text/markdown', sizeBytes: 20 },
    ])
    expect(list.map((f) => f.file).toSorted()).toEqual(Object.keys(files).filter((f) => f.startsWith('private-area/')).toSorted())
    expect(files[list[0]!.file]).toContain('Kept words.')
    expect(files[list[0]!.file]).not.toContain('hunter2hunter2')
    expect(files[list[1]!.file]).toBe('# Sent\n\nSent words.\n')
    const manifest = JSON.parse(files['manifest.json']!) as { counts: Record<string, number>; notes: Record<string, string> }
    expect(manifest.counts).toMatchObject({ privateFiles: 2, privateFilesWithContents: 2 })
    expect(JSON.stringify(manifest.notes)).toContain('What you keep for yourself in a project where you have no role any more is not included.')
    expect(Object.values(files).join('\n')).not.toMatch(/Deleted words|Closed words|Eddies words|Our words|eddies\.md|closed\.md/)
  })

  test("an organisation's says nothing of any private area: no text, no name, no id, no size, whoever asks", async () => {
    // a word of its own: what was handed over above is a project's, and in the export
    const WORD = 'Vogsphere'
    const shop = await newProject(['pia', 'editor'], ['owner', 'editor'])
    const [hers, own] = [await p.areaOf(p.P.pia, shop.id), await p.areaOf(p.P.owner, shop.id)]
    const files: string[] = []
    for (const [who, area] of [['pia', hers], ['owner', own]] as const) {
      const folder = await newFolder(who, area, `${WORD} folder`)
      const page = await pageIn(who, area, `${WORD}-page.md`, `# ${WORD}\n\n${WORD} text.\n`, folder.id)
      const file = await p.upload(p.P[who], area, `${WORD}-file.md`, `# ${WORD}\n\n${WORD} file.\n`)
      await p.runJobs(file.id)
      files.push(folder.id, page.id, page.documentId, file.id, (await objectOf(file.id)).id)
    }
    const shared = await p.upload(p.P.lead, shop.id, 'shared.md', '# Shared\n\nShared words.\n')
    await p.runJobs(shared.id)
    const archive = await exported('owner', p.org('/exports'))
    const all = Object.entries(archive).map(([name, text]) => `${name}\n${text}`).join('\n')
    expect(all).toContain('shared.md')
    expect(all).not.toContain(WORD)
    // the audit log tells that something was made, by its id; every other file is silent
    const { 'audit-log.jsonl': audit, ...others } = archive
    expect(audit).toBeDefined()
    const rest = Object.entries(others).map(([name, text]) => `${name}\n${text}`).join('\n')
    for (const id of [hers, own, ...files]) expect([id, rest.includes(id)]).toEqual([id, false])
  })
})
