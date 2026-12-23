/**
 * SRC-3.1 (#898) against PostgreSQL: a source that lists its folders by their ids, as SharePoint does, with a document
 * system in memory whose list of changes names a changed folder and never the files in it.
 *
 * - Every original gets the folders it is in, also when a page names it before its folder, and is copied once.
 * - A file that moves keeps its copy. A folder that is renamed, moved or removed makes the run start again with a full
 *   listing, which reads no unchanged file; a folder outside the chosen one does not.
 * - A chosen folder: only what is below it, what moves in and out, and `place_gone` when it is gone, which withdraws nothing.
 * - Filters: each reason is counted; a copy that falls under one goes; trying again does not try what cannot change.
 * - A source that is only counted (SRC-4.2) waits for a person once every original has its place, not before.
 * - Stops before and after every transaction, more originals than one batch, and a full listing that failed.
 * - Who changed an original is kept with the version it made.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { askSync, startCounted, SYNC_FULL_EVERY_MS } from '../sync.ts'
import { PLACE_BATCH } from '../sync-tree.ts'
import { ConnectorError } from '../connectors/connector.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { SYNC_LIST_JOB } from '../queue.ts'
import { listNotCopied } from '../sources.ts'
import { MemoryConnector } from './memory-connector.ts'
import { A, clearSources, connected, converted, depsWith, drain, files, items, lastRun, log, MANY, nextJob, now, openSyncWorld, P, runJob, start, stopsAt, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

beforeAll(() => openSyncWorld('kfolders'), 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(clearSources)

/** Each file's place and name, such as `HR/Pay/Bands.md`; one that is no longer at the source has a `-` before it. */
async function places(sourceId: string): Promise<string[]> {
  const rows = (await w.t.admin`
    with recursive up as (
      select f.id as file, f.name::text as path, f.folder_id as next, f.source_state from knowledge_files f where f.source_id = ${sourceId} and f.status <> 'deleted'
      union all
      select up.file, d.name || '/' || up.path, d.parent_id, up.source_state from up join knowledge_folders d on d.id = up.next
    )
    select path, source_state from up where next is null`) as Array<{ path: string; source_state: string }>
  return rows.map((r) => `${r.source_state === 'withdrawn' ? '-' : ''}${r.path}`).sort()
}
const runs = async (sourceId: string) =>
  ((await w.t.admin`select kind, state, error_code from knowledge_sync_runs where source_id = ${sourceId} order by started_at, id`) as Array<{ kind: string; state: string; error_code: string | null }>).map((r) => `${r.kind} ${r.state}${r.error_code ? ` ${r.error_code}` : ''}`)
const doc = (id: string, name: string, parent: string) => ({ id, name, text: `# ${name}\n\nWhat ${id} says.`, parent })
const tctx = () => ({ audit: w.deps.auditSink, config: { ...DEFAULT_KNOWLEDGE_CONFIG } })
const notCopied = async (id: string) => (await w.t.db.withOrg(A, (tx) => listNotCopied(tx, id, { limit: 100 }))).items.map((i) => `${[...i.folderPath, i.name].join('/')}: ${i.reason}`).sort()

/** HR with Pay and Leave, IT with Old; a file at the top. */
function library(): MemoryConnector {
  const m = new MemoryConnector()
  m.pageSize = 3
  return m
    .put(doc('welcome', 'Welcome.md', 'root'), doc('bands', 'Bands.md', 'pay'), doc('bonus', 'Bonus.md', 'pay'), doc('holiday', 'Holiday.md', 'leave'), doc('vpn', 'VPN.md', 'it'), doc('fax', 'Fax.md', 'old'))
    .putFolder('pay', 'Pay', 'hr')
    .putFolder('leave', 'Leave', 'hr')
    .putFolder('old', 'Old', 'it')
    .putFolder('hr', 'HR', 'root')
    .putFolder('it', 'IT', 'root')
    .putFolder('root', 'root', null)
}
const WHOLE = ['HR/Leave/Holiday.md', 'HR/Pay/Bands.md', 'HR/Pay/Bonus.md', 'IT/Old/Fax.md', 'IT/VPN.md', 'Welcome.md']

/** A source that was synced once, and is asked again later. */
async function synced(m: MemoryConnector, opts: Parameters<typeof connected>[0] = {}) {
  const id = await connected(opts)
  const o = { deps: depsWith([m]), options: MANY }
  const { run } = await sync(id, o)
  await converted(id)
  m.forget()
  return { id, o, run, again: async () => ((w.clock.now += 3_600_000), await sync(id, o)) }
}

describe('the folders of a whole library', () => {
  test('every original is in its folders, read once, although each page names files before their folders', async () => {
    const m = library()
    const { id, run } = await synced(m)
    expect(run).toMatchObject({ kind: 'full', state: 'done', listed: 6, added: 6, left_out: 0 })
    expect(await places(id)).toEqual(WHOLE)
    expect(await items(id)).toEqual([])
  })

  test('the next run asks for changes only and writes nothing; a moved file keeps its copy, and a new folder needs no full listing', async () => {
    const m = library()
    const { id, again } = await synced(m)
    expect((await again()).run).toMatchObject({ kind: 'changes', state: 'done', listed: 0 })

    const before = new Map((await files(id)).map((f) => [f.external_id, f.id]))
    m.forget().putFolder('new', 'New', 'hr').put(doc('fresh', 'Fresh.md', 'new')).change('vpn', { parent: 'new', version: 'v-same' })
    const { run } = await again()
    expect(run).toMatchObject({ kind: 'changes', state: 'done', listed: 2, added: 1 })
    expect(await places(id)).toEqual(['HR/Leave/Holiday.md', 'HR/New/Fresh.md', 'HR/New/VPN.md', 'HR/Pay/Bands.md', 'HR/Pay/Bonus.md', 'IT/Old/Fax.md', 'Welcome.md'])
    for (const f of await files(id)) if (before.has(f.external_id)) expect(f.id).toBe(before.get(f.external_id)!)
    expect((await files(id)).map((f) => f.versions)).toEqual([1, 1, 1, 1, 1, 1, 1])
  })

  test('a renamed and a moved folder take their files along, without one read', async () => {
    const m = library()
    const { id, again } = await synced(m)
    m.putFolder('pay', 'Salaries', 'hr')
    const { outcomes, run } = await again()
    expect(outcomes).toContain('stopped')
    expect(await runs(id)).toEqual(['full done', 'changes stopped folders_changed', 'full done'])
    expect(run).toMatchObject({ listed: 6, updated: 2, unchanged: 4, added: 0, changed: 0, withdrawn: 0 })
    expect(await places(id)).toEqual(['HR/Leave/Holiday.md', 'HR/Salaries/Bands.md', 'HR/Salaries/Bonus.md', 'IT/Old/Fax.md', 'IT/VPN.md', 'Welcome.md'])

    m.putFolder('hr', 'HR', 'it')
    await again()
    expect(await places(id)).toEqual(['IT/HR/Leave/Holiday.md', 'IT/HR/Salaries/Bands.md', 'IT/HR/Salaries/Bonus.md', 'IT/Old/Fax.md', 'IT/VPN.md', 'Welcome.md'])
    expect(m.reads).toEqual([])
    // and the list of changes goes on from there
    expect((await again()).run).toMatchObject({ kind: 'changes', state: 'done', listed: 0 })
  })

  test('a removed folder: what was in it is no longer at the source', async () => {
    const m = library()
    const { id, again } = await synced(m)
    m.removeFolder('hr')
    expect((await again()).run).toMatchObject({ kind: 'full', state: 'done', withdrawn: 3, unchanged: 3 })
    expect(await places(id)).toEqual(['-HR/Leave/Holiday.md', '-HR/Pay/Bands.md', '-HR/Pay/Bonus.md', 'IT/Old/Fax.md', 'IT/VPN.md', 'Welcome.md'])
    const left = (await w.t.admin`select external_id from knowledge_source_folders where source_id = ${id} order by external_id`) as Array<{ external_id: string }>
    expect(left.map((f) => f.external_id)).toEqual(['it', 'old', 'root'])
  })

  test('the name of the library itself is in no path, so a change of it lists nothing again', async () => {
    const m = library()
    const { id, again } = await synced(m)
    m.putFolder('root', 'Documents 2', null)
    expect((await again()).run).toMatchObject({ kind: 'changes', state: 'done' })
    expect(await places(id)).toEqual(WHOLE)
  })

  test('a changed original in a folder that was never named: everything is listed once more', async () => {
    const m = library()
    const { id, again } = await synced(m)
    await w.t.admin`delete from knowledge_source_folders where source_id = ${id} and external_id = 'it'`
    m.change('fax', { text: 'Fax again' })
    await again()
    expect(await runs(id)).toEqual(['full done', 'changes stopped folders_changed', 'full done'])
    expect(await places(id)).toEqual(WHOLE)
  })

  test('a week after the last full listing there is another one; before, and for a source without folders, there is not', async () => {
    const m = library()
    const { id, o, again } = await synced(m)
    w.clock.now += SYNC_FULL_EVERY_MS - 2 * 3_600_000
    expect((await again()).run).toMatchObject({ kind: 'changes' })
    w.clock.now += 3_600_000
    expect((await again()).run).toMatchObject({ kind: 'full', state: 'done', unchanged: 6, listed: 6 })
    expect((await again()).run).toMatchObject({ kind: 'changes' })
    expect(m.reads).toEqual([])

    const flat = new MemoryConnector('flat').put({ id: 'a', name: 'A.md', text: 'A' })
    const other = await connected({ kind: 'flat' })
    const p = { ...o, deps: depsWith([flat]) }
    await sync(other, p)
    w.clock.now += 2 * SYNC_FULL_EVERY_MS
    expect((await sync(other, p)).run).toMatchObject({ kind: 'changes' })
    expect(await places(id)).toEqual(WHOLE)
  })

  test('a full listing that failed on its way is done again in full: the folders it wrote are not taken for known', async () => {
    const m = library()
    const { id, o, again } = await synced(m)
    m.putFolder('pay', 'Salaries', 'hr')
    // the full listing after it stops for good after all but its last page
    m.onPage = (marker) => {
      if (marker?.startsWith('all:9')) throw new ConnectorError('unauthorized')
    }
    expect((await again()).run).toMatchObject({ kind: 'full', state: 'failed', error_code: 'unauthorized' })
    m.onPage = null
    w.clock.now += 3_600_000
    expect((await sync(id, o)).run).toMatchObject({ kind: 'full', state: 'done', updated: 2, withdrawn: 0 })
    expect(await places(id)).toContain('HR/Salaries/Bands.md')
  })
})

describe('a chosen folder', () => {
  test('only what is below it is copied, from its own folders on', async () => {
    const m = library()
    const { id, run } = await synced(m, { topFolder: 'hr' })
    expect(run).toMatchObject({ state: 'done', listed: 3, added: 3 })
    expect(await places(id)).toEqual(['Leave/Holiday.md', 'Pay/Bands.md', 'Pay/Bonus.md'])
  })

  test('a file that moves out is gone, one that moves in is new, and one outside is nobody’s business', async () => {
    const m = library()
    const { id, again } = await synced(m, { topFolder: 'hr' })
    m.change('bonus', { parent: 'it' }).change('fax', { parent: 'pay' }).change('vpn', { text: 'New VPN' })
    const { run } = await again()
    expect(run).toMatchObject({ kind: 'changes', state: 'done', listed: 1, added: 1, withdrawn: 1 })
    expect(m.reads).toEqual(['fax'])
    expect(await places(id)).toEqual(['-Pay/Bonus.md', 'Leave/Holiday.md', 'Pay/Bands.md', 'Pay/Fax.md'])
    // back again: the same file goes on
    m.change('bonus', { parent: 'leave' })
    expect((await again()).run).toMatchObject({ updated: 1, changed: 0, added: 0, listed: 1 })
    expect(await places(id)).toEqual(['Leave/Bonus.md', 'Leave/Holiday.md', 'Pay/Bands.md', 'Pay/Fax.md'])
  })

  test('folders that change outside, and the chosen folder’s own name and place, list nothing again', async () => {
    const m = library()
    const { id, again } = await synced(m, { topFolder: 'hr' })
    m.putFolder('old', 'Older', 'it').removeFolder('old').putFolder('hr', 'People', 'it').putFolder('it', 'Tech', 'root')
    expect((await again()).run).toMatchObject({ kind: 'changes', state: 'done', listed: 0, withdrawn: 0 })
    expect((await again()).run).toMatchObject({ kind: 'changes', state: 'done' })
    expect(await places(id)).toEqual(['Leave/Holiday.md', 'Pay/Bands.md', 'Pay/Bonus.md'])
    const flags = (await w.t.admin`select count(*)::int as n from knowledge_source_folders where source_id = ${id} and (moved or gone or was_parent_id is not null)`) as Array<{ n: number }>
    expect(flags[0]!.n).toBe(0)
  })

  test('a folder that moves in brings its files, and one that moves out takes them', async () => {
    const m = library()
    const { id, again } = await synced(m, { topFolder: 'hr' })
    m.putFolder('old', 'Old', 'hr')
    expect((await again()).run).toMatchObject({ kind: 'full', added: 1, withdrawn: 0 })
    expect(await places(id)).toEqual(['Leave/Holiday.md', 'Old/Fax.md', 'Pay/Bands.md', 'Pay/Bonus.md'])
    m.putFolder('pay', 'Pay', 'root')
    expect((await again()).run).toMatchObject({ kind: 'full', withdrawn: 2 })
    expect(await places(id)).toEqual(['-Pay/Bands.md', '-Pay/Bonus.md', 'Leave/Holiday.md', 'Old/Fax.md'])
  })

  test('when it is gone the run fails with words, now and later, and nothing is withdrawn; once it is back all goes on', async () => {
    const m = library()
    const { id, o, again } = await synced(m, { topFolder: 'pay' })
    m.removeFolder('pay')
    for (const kind of ['changes', 'changes']) expect((await again()).run).toMatchObject({ kind, state: 'failed', error_code: 'place_gone' })
    w.clock.now += 3_600_000
    expect((await sync(id, o, { full: true })).run).toMatchObject({ kind: 'full', state: 'failed', error_code: 'place_gone' })
    expect(await places(id)).toEqual(['Bands.md', 'Bonus.md'])
    m.put(doc('bands', 'Bands.md', 'pay'), doc('bonus', 'Bonus.md', 'pay')).putFolder('pay', 'Pay', 'hr')
    expect((await again()).run).toMatchObject({ state: 'done', withdrawn: 0, listed: 2 })
    expect(await places(id)).toEqual(['Bands.md', 'Bonus.md'])
  })

  test('it was never there: the first run fails too', async () => {
    const id = await connected({ topFolder: 'nowhere' })
    expect((await sync(id, { deps: depsWith([library()]), options: MANY })).run).toMatchObject({ kind: 'full', state: 'failed', error_code: 'place_gone', added: 0 })
    expect(await files(id)).toEqual([])
  })
})

describe('what is left out', () => {
  test('each file that is not copied is counted and named with its reason', async () => {
    const m = library().put(
      { ...doc('clip', 'Clip.mp4', 'it'), contentType: 'video/mp4' },
      { ...doc('draft', 'Draft.md', 'pay'), leftOut: 'not_published' },
      { ...doc('sheet', 'Sheet.csv', 'pay'), contentType: 'text/csv' },
      { ...doc('huge', 'Huge.md', 'it'), size: 5_000 },
      { ...doc('ancient', 'Ancient.md', 'it'), modifiedAt: new Date('2019-01-01T00:00:00Z') },
    )
    const { id, run } = await synced(m, { filters: { types: ['text/markdown'], maxBytes: 4_000, changedSince: '2020-01-01T00:00:00Z', leaveOut: ['leave'] } })
    expect(run).toMatchObject({ state: 'done', listed: 11, added: 5, left_out: 6, withdrawn: 0 })
    expect(await notCopied(id)).toEqual([
      'HR/Leave/Holiday.md: filter_folder',
      'HR/Pay/Draft.md: not_published',
      'HR/Pay/Sheet.csv: filter_type',
      'IT/Ancient.md: filter_date',
      'IT/Clip.mp4: unsupported_type',
      'IT/Huge.md: filter_size',
    ])
  })

  test('a copy that falls under a filter goes, and is named; one that comes out of it is back', async () => {
    const m = library()
    const { id, again } = await synced(m, { filters: { maxBytes: 4_000, leaveOut: ['leave'] } })
    m.change('bands', { size: 5_000 }).change('vpn', { parent: 'leave' })
    expect((await again()).run).toMatchObject({ kind: 'changes', state: 'done', withdrawn: 2 })
    expect(await places(id)).toEqual(['-HR/Pay/Bands.md', '-IT/VPN.md', 'HR/Pay/Bonus.md', 'IT/Old/Fax.md', 'Welcome.md'])
    m.change('bands', { size: 5_001 }).change('vpn', { parent: 'it' })
    expect((await again()).run).toMatchObject({ kind: 'changes', state: 'done', withdrawn: 0, left_out: 1 })
    expect(await notCopied(id)).toEqual(['HR/Leave/Holiday.md: filter_folder', 'HR/Pay/Bands.md: filter_size'])
    expect(await places(id)).toEqual(['-HR/Pay/Bands.md', 'HR/Pay/Bonus.md', 'IT/Old/Fax.md', 'IT/VPN.md', 'Welcome.md'])
  })

  test('the same for a source that names folders by their names', async () => {
    const m = new MemoryConnector().put({ id: 'a', name: 'A.md', text: 'A' }, { id: 'b', name: 'B.md', text: 'B', size: 9_000 })
    const { id, run, again } = await synced(m, { filters: { maxBytes: 4_000 } })
    expect(run).toMatchObject({ listed: 2, added: 1, left_out: 1 })
    m.change('a', { size: 9_000 }).change('b', { size: 10 })
    expect((await again()).run).toMatchObject({ withdrawn: 1, added: 1, left_out: 0 })
    expect(await places(id)).toEqual(['-A.md', 'B.md'])
  })

  test('trying again takes what may work now, not what only the source or the filters can change', async () => {
    const m = library().put({ ...doc('draft', 'Draft.md', 'pay'), leftOut: 'not_published' }, { ...doc('clip', 'Clip.mp4', 'it'), contentType: 'video/mp4' })
    const { id, o } = await synced(m, { filters: { leaveOut: ['leave'] } })
    const actor = { userId: P.admin.userId, role: 'admin' as const, source: 'person' as const }
    await w.t.db.withOrg(A, (tx) => askSync(tx, tctx(), actor, id, now(), { failed: true }), { userId: P.admin.userId })
    expect((await items(id)).filter((i) => i.again || i.state === 'pending').map((i) => i.external_id)).toEqual(['clip'])
    await drain(id, o)
    expect(await lastRun(id)).toMatchObject({ kind: 'changes', state: 'done', left_out: 1 })
    expect(m.reads).toEqual([])
    expect((await notCopied(id)).length).toBe(3)
  })
})

describe('the step that places originals', () => {
  test('a stop before or after every transaction: the next worker ends the run with the same result, and copies nothing twice', async () => {
    let stops = 0
    for (const when of ['before', 'after'] as const) {
      for (let at = 1; ; at++) {
        await clearSources()
        const m = library()
        const id = await connected({ topFolder: 'hr', filters: { leaveOut: ['leave'] } })
        const s = stopsAt(at, when)
        await start(id)
        const hurt = { deps: depsWith([m], { objects: s.objects }), db: s.db, options: MANY }
        for (let job = await nextJob(id); job && !s.stopped(); job = await nextJob(id)) await runJob(job, hurt)
        const whole = !s.stopped()
        await drain(id, { deps: depsWith([m]), options: MANY })
        expect({ when, at, run: await lastRun(id), places: await places(id) }).toMatchObject({ run: { state: 'done', listed: 3, added: 2, left_out: 1, unchanged: 0, failed: 0 }, places: ['Pay/Bands.md', 'Pay/Bonus.md'] })
        expect(m.reads.length).toBeLessThanOrEqual(4)
        if (whole) break
        stops++
      }
    }
    expect(stops).toBeGreaterThan(30)
  })

  test('more originals than one batch, one batch a job: each gets its place, and what is outside leaves no row', async () => {
    const m = new MemoryConnector()
    m.pageSize = 1_000
    const many = PLACE_BATCH * 2 + 500
    m.put(...Array.from({ length: many }, (_, i) => ({ ...doc(`o${i}`, `O${i}.md`, 'big') })), doc('a', 'A.md', 'small')).putFolder('big', 'Big', 'root').putFolder('small', 'Small', 'root').putFolder('root', 'root', null)
    const id = await connected({ topFolder: 'small' })
    await start(id)
    // six pages, then the places; a job without time left still places one batch
    for (let job = await nextJob(id); job?.kind === SYNC_LIST_JOB; job = await nextJob(id)) expect(await runJob(job, { deps: depsWith([m]), options: { turnMs: 0 } })).toBe('went_on')
    expect(await drain(id, { deps: depsWith([m]) })).toEqual(['done'])
    expect(await lastRun(id)).toMatchObject({ state: 'done', listed: 1, added: 1 })
    expect(await items(id)).toEqual([])
    expect(log.entries().filter((r) => r.event === 'knowledge.sync_placed' && r.source_id === id).map((r) => [r.originals, r.more])).toEqual([[PLACE_BATCH, true], [PLACE_BATCH, true], [501, false]])
  })
})

test('a source that is only counted waits once every original has its place; started, it copies what was counted', async () => {
  const m = library()
  const id = await connected({ topFolder: 'hr', filters: { types: ['text/markdown'] } })
  await w.t.admin`update knowledge_sources set state = 'preview' where id = ${id}`
  // one batch a job, so the places take a job of their own
  const o = { deps: depsWith([m]), options: { ...MANY, turnMs: 0 } }
  const { outcomes, run } = await sync(id, o, { count: { filters: { types: ['text/markdown'] } } })
  expect(outcomes.length).toBeGreaterThan(2)
  expect(run).toMatchObject({ kind: 'full', state: 'counted' })
  expect(await nextJob(id)).toBeNull()
  expect([await places(id), m.reads]).toEqual([[], []])
  expect((await items(id)).map((i) => `${i.external_id} ${i.state}`)).toEqual(['bands pending', 'bonus pending', 'holiday pending'])

  const [person] = (await w.t.admin`select id from users limit 1`) as Array<{ id: string }>
  expect(await w.t.db.withOrg(A, (tx) => startCounted(tx, id, person!.id, now()))).toBe(true)
  await drain(id, { deps: o.deps, options: MANY })
  expect(await lastRun(id)).toMatchObject({ kind: 'full', state: 'done', added: 3 })
  expect(await places(id)).toEqual(['Leave/Holiday.md', 'Pay/Bands.md', 'Pay/Bonus.md'])
})

test('who changed an original is kept with the version, follows it, and is not touched by a source that does not say', async () => {
  const m = library().change('bands', { modifiedBy: 'Ada Lovelace' })
  const { id, again } = await synced(m)
  const who = async () =>
    Object.fromEntries(((await w.t.admin`select f.external_id as id, v.version, v.source_modified_by as by from knowledge_versions v join knowledge_files f on f.id = v.file_id where f.source_id = ${id} and v.version = f.current_version`) as Array<{ id: string; version: number; by: string | null }>).map((r) => [r.id, `${r.version} ${r.by}`]))
  expect(await who()).toMatchObject({ bands: '1 Ada Lovelace', bonus: '1 null' })
  m.change('bands', { text: 'New bands', modifiedBy: 'Grace Hopper' })
  await again()
  expect(await who()).toMatchObject({ bands: '2 Grace Hopper' })
  const old = (await w.t.admin`select v.source_modified_by as by from knowledge_versions v join knowledge_files f on f.id = v.file_id where f.source_id = ${id} and f.external_id = 'bands' and v.version = 1`) as Array<{ by: string }>
  expect(old[0]!.by).toBe('Ada Lovelace')
})
