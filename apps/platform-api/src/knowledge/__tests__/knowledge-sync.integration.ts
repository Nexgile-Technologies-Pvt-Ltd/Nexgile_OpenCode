/**
 * SRC-5.1 (#904) against PostgreSQL: the sync engine with a document system in memory (memory-connector.ts), PLT-17's
 * objects service on the in-memory store, and the queue's jobs run in the test.
 *
 * - A first sync over several pages; the next one asks only for what changed; one that finds nothing writes nothing.
 * - **Stops**: a run is stopped before and after each of its transactions in turn, and in the middle of a read; every time
 *   the result is the same, each original has one version, and at most the originals being read are read again. A page's
 *   originals and the next marker are stored together or not at all, and the marker is encrypted.
 * - **Two workers**: the same job in two workers at once stores each original once; the one that lost it stops. Two
 *   passes of the schedule start one run. At most 4 reads of a source and the instance's number of all sources at a time.
 * - **Unchanged**: the same version is not read; the same bytes under another version, or without one, make no version and no
 *   conversion. A renamed or moved original keeps its file. Gone and back again. A full listing withdraws what is missing.
 * - What cannot be copied is left out with its reason; what failed is tried again, in the run and by the next one; a
 *   source that does not answer fails the job, not the originals. The source's own limits.
 * - **Schedule and Sync now**: due sources only, spread, not while paused, suspended or switched off; a run that lost its
 *   job; 5 minutes between two requests; each role, another organisation, a script's source.
 * - Personal data (DSI-6): the policy decides alone; what it refused is not read again until it changes, what it hides stays the
 *   original of the source.
 * - Copying waits while files wait for their conversion, and an upload's conversion goes first.
 * - No name, address, id or marker of an original is in a log line, a job, an audit row or an activity event.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { LATE_STATISTICS, lateStatistics } from '@nexgile/db/src/testing.ts'
import { KnowledgeSourceList, KnowledgeSourceResult, type KnowledgeSource } from '@nexgile/platform-client'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { Lifecycle } from '../../lifecycle.ts'
import { JobRegistry } from '../../jobs/registry.ts'
import { startWorker } from '../../jobs/worker.ts'
import { ConnectorError } from '../connectors/connector.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { deleteFile, usageOf } from '../files.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { SYNC_COPY_JOB, SYNC_LIST_JOB } from '../queue.ts'
import { beginSyncing, registerSyncJobs, startDueSyncs, startSync, syncSoon, SYNC_COPIES_PER_SOURCE, SYNC_LOST_AFTER_MS, SYNC_PLACES, SYNC_RUNS_KEPT, type SyncDeps } from '../sync.ts'
import { nextSyncAt } from '../sync-rules.ts'
import { MemoryConnector } from './memory-connector.ts'
import { A, B, clearSources, connected, conversions, converted, depsWith, drain, everything, files, items, lastRun, log, MANY, nextJob, now, openSyncWorld, originals, P, project, runJob, start, stopsAt, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

beforeAll(() => openSyncWorld('ksync'), 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(clearSources)
// the clock goes on by almost seven days in here, and a session that nobody uses for seven days ends
beforeEach(async () => {
  for (const person of Object.values(P)) expect((await w.call(person, 'GET', '/api/v1/me')).status).toBe(200)
})

describe('a run', () => {
  test('a first sync copies everything page by page; the next one asks only for what changed, and one without changes writes nothing', async () => {
    const m = new MemoryConnector()
    m.pageSize = 40
    m.put(...originals(130, (i) => ({ folders: i % 2 ? ['Handbook', `Part ${i % 3}`] : [] })))
    const id = await connected()
    const o = { deps: depsWith([m]), options: MANY }
    const first = await sync(id, o)
    expect(first.run).toMatchObject({ kind: 'full', state: 'done', listed: 130, added: 130, changed: 0, unchanged: 0, failed: 0, ended: true })
    expect(m.pages).toBe(4)
    expect([m.reads.length, new Set(m.reads).size]).toEqual([130, 130])
    const rows = await files(id)
    expect(rows.length).toBe(130)
    expect(rows[1]).toMatchObject({ external_id: 'doc-0001', name: 'Chapter 1.md', status: 'processing', version: 1, source_state: 'current', source_url: 'https://docs.example.test/doc-0001', folder: 'Part 1', created_by: null })
    expect(rows[0]!.folder).toBeNull()
    expect(await conversions(id)).toBe(130)
    expect(await items(id)).toEqual([])

    m.forget()
    await converted(id)
    const before = await everything(id)
    w.clock.now += 3_600_000
    expect((await sync(id, o)).run).toMatchObject({ kind: 'changes', state: 'done', listed: 0, added: 0 })
    expect(m.calls).toEqual([`page since:130:0:`])
    expect(await everything(id)).toBe(before)

    m.forget().change('doc-0007', { text: 'Seven is new.' }).put({ id: 'new', name: 'New.md', text: 'New here' })
    w.clock.now += 3_600_000
    expect((await sync(id, o)).run).toMatchObject({ kind: 'changes', listed: 2, added: 1, changed: 1, unchanged: 0 })
    expect(m.reads.sort()).toEqual(['doc-0007', 'new'])
    expect((await files(id)).find((f) => f.external_id === 'doc-0007')).toMatchObject({ version: 2, versions: 2, source_version: 'v131' })
  })

  /** Converts the version the file has now, as the worker does. */
  async function convert(fileId: string): Promise<unknown> {
    const [f] = (await w.t.admin`select v.version from knowledge_files f join knowledge_versions v on v.file_id = f.id where f.id = ${fileId} order by v.version desc limit 1`) as { version: number }[]
    const ingest = createIngestHandler({ objects: w.deps.objects, extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }), config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink }, conversionPlaces(() => 1), { synced: true })
    return ingest({ fileId, version: f!.version }, { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now })
  }
  const search = (q: string) => w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge/search?q=${q}`)

  test('its files are converted and found by a search with their source, as an uploaded file is', async () => {
    const m = new MemoryConnector().put({ id: 'rates', name: 'Travel rates.md', text: '# Travel\n\nThe zanzibar allowance is 40 euros a day.' })
    const id = await connected()
    await sync(id, { deps: depsWith([m]) })
    const [f] = await files(id)
    expect(await convert(f!.id)).toBe('ready')
    const found = await search('zanzibar')
    expect(found.status).toBe(200)
    expect(found.text).toContain('Travel rates.md')
    expect(found.text).toContain('https://docs.example.test/rates')
  })

  test('a line of an original that looks like a secret is hidden, until the source has a version without it (DRD-9)', async () => {
    // a key shape, joined at run time so that no scanner sees one in the source
    const key = ['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')
    const steps = Array.from({ length: 40 }, (_, i) => `Step ${i + 1}: check the yaounde gate.`)
    const m = new MemoryConnector().put({ id: 'gate', name: 'Gate.md', text: [...steps, `Key ${key}`].join('\n') })
    const id = await connected()
    await sync(id, { deps: depsWith([m]) })
    const [f] = await files(id)
    const stored = async () => JSON.stringify(await w.t.admin`select f.status, c.text, v.reading_report as report from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version = f.current_version left join knowledge_chunks c on c.file_id = f.id where f.id = ${f!.id}`)
    expect(await convert(f!.id)).toBe('ready')
    expect(await stored()).toContain('line 41: an AWS access key')
    expect(await stored()).toContain('[line hidden: looks like a secret]')
    expect(await stored()).not.toContain(key)
    expect((await search('yaounde')).text).toContain('Gate.md')

    m.change('gate', { text: [...steps, 'The key is in the password manager.'].join('\n') })
    w.clock.now += 3_600_000
    await sync(id, { deps: depsWith([m]) })
    expect(await convert(f!.id)).toBe('ready')
    expect(await stored()).toContain('password manager')
    expect(await stored()).not.toContain('hidden')
  })

  test('an original that changed is found by its new words after the next run of the schedule, and not by its old ones', async () => {
    const m = new MemoryConnector().put({ id: 'rates', name: 'Travel rates.md', text: '# Travel\n\nThe allowance for madagaskar is 40 euros a day.' })
    const deps = depsWith([m])
    const id = await connected()
    await w.t.db.withOrg(A, (tx) => beginSyncing(tx, id, now()))
    await drain(id, { deps })
    const [f] = await files(id)
    await convert(f!.id)
    expect((await search('madagaskar')).text).toContain('Travel rates.md')

    m.change('rates', { text: '# Travel\n\nThe allowance for mauritius is 55 euros a day.' })
    const changedAt = w.clock.now
    // the pass of the schedule that comes at most a minute after the source is due
    const [due] = (await w.t.admin`select next_sync_at from knowledge_sources where id = ${id}`) as { next_sync_at: Date }[]
    w.clock.now = due!.next_sync_at.getTime() + 60_000
    expect((await startDueSyncs(deps, { db: w.t.db, now, log: log.logger })).started).toBe(1)
    await drain(id, { deps })
    expect(await convert(f!.id)).toBe('ready')
    expect((await search('mauritius')).text).toContain('Travel rates.md')
    expect((await search('madagaskar')).text).not.toContain('Travel rates.md')
    // within the interval of an hour and 5 minutes: the clock stands still while a job runs, so this is what the waits take
    expect(w.clock.now - changedAt).toBeLessThanOrEqual(65 * 60_000)
  })

  for (const known of LATE_STATISTICS)
    test(`the rows of 20,000 originals that went well go at the end of a run, also while PostgreSQL does not know yet how many there are (${known})`, async () => {
      const m = new MemoryConnector().put(...originals(2))
      const id = await connected()
      const o = { deps: depsWith([m]), options: MANY }
      await sync(id, o)
      const [run] = (await w.t.admin`select id from knowledge_sync_runs where source_id = ${id}`) as [{ id: string }]
      await lateStatistics(w.t.admin, known, ['knowledge_sync_items', 'knowledge_sync_runs'])
      await w.t.admin`insert into knowledge_sync_items (org_id, source_id, external_id, run_id, action, state) select ${A}, ${id}, 'well-' || n, ${run.id}, 'copy', 'done' from generate_series(1, 20000) n`
      await w.t.admin`insert into knowledge_sync_items (org_id, source_id, external_id, run_id, action, state) values (${A}, ${id}, 'not-well', ${run.id}, 'copy', 'failed')`
      m.put(...originals(3))
      const began = performance.now()
      expect((await sync(id, o)).run).toMatchObject({ state: 'done' })
      expect(performance.now() - began).toBeLessThan(10_000)
      expect((await items(id)).map((one) => one.external_id)).toEqual(['not-well'])
    })

  test('two originals of one name both come, and a file someone deleted by hand comes back with the next full listing only', async () => {
    const m = new MemoryConnector().put({ id: 'a', name: 'Read me.md', text: 'A' }, { id: 'b', name: 'Read me.md', text: 'B' })
    const id = await connected()
    const o = { deps: depsWith([m]) }
    await sync(id, o)
    expect((await files(id)).map((f) => f.name).sort()).toEqual(['Read me (2).md', 'Read me.md'])
    const gone = (await files(id)).find((f) => f.external_id === 'a')!
    await w.t.db.withOrg(A, (tx) => deleteFile(tx, gone.id))
    await sync(id, o)
    expect((await files(id)).map((f) => f.external_id)).toEqual(['b'])
    expect((await sync(id, o, { full: true })).run).toMatchObject({ kind: 'full', listed: 2, added: 1, unchanged: 1 })
    expect((await files(id)).map((f) => f.external_id)).toEqual(['a', 'b'])
  })
})

describe('a source that cannot say what changed (SRC-4)', () => {
  test('every run is a full listing: it reads what is new only, and withdraws what is not listed any more', async () => {
    const m = new MemoryConnector()
    m.feed = false
    m.pageSize = 3
    m.put(...originals(7))
    const id = await connected()
    const o = { deps: depsWith([m]), options: MANY }
    expect((await sync(id, o)).run).toMatchObject({ kind: 'full', state: 'done', listed: 7, added: 7, ended: true })
    const markers = async () => ((await w.t.admin`select change_marker from knowledge_sources where id = ${id}`) as Array<{ change_marker: unknown }>)[0]!.change_marker
    expect(await markers()).toBeNull()
    // the pages of one listing name one run, the next listing a later one
    const first = [...new Set(m.runs)]
    expect([m.runs.length, first.length]).toEqual([3, 1])

    m.forget().remove('doc-0002').change('doc-0004', { text: 'Four is new.' })
    w.clock.now += 3_600_000
    expect((await sync(id, o)).run).toMatchObject({ kind: 'full', state: 'done', listed: 6, added: 0, changed: 1, unchanged: 5, withdrawn: 1 })
    expect(m.reads).toEqual(['doc-0004'])
    expect(m.calls[0]).toBe('page ')
    expect(m.runs.at(-1)! > first[0]!).toBe(true)
    expect(await markers()).toBeNull()
  })

  test('a page that promises more and does not say where fails the run, and withdraws nothing', async () => {
    const m = new MemoryConnector().put(...originals(3))
    m.feed = false
    const id = await connected()
    await sync(id, { deps: depsWith([m]) })
    const open = m.open.bind(m)
    m.open = async () => ({ ...(await open()), changes: async (marker: string | null) => ({ items: [], marker: marker === null ? 'second' : null, more: true }) })
    expect((await sync(id, { deps: depsWith([m]) })).run).toMatchObject({ state: 'failed', error_code: 'listing_stuck', withdrawn: 0 })
    expect((await files(id)).map((f) => f.source_state)).toEqual(['current', 'current', 'current'])
  })
})

describe('an original that is attached to another one (SRC-4)', () => {
  const attached = async (sourceId: string) =>
    Object.fromEntries(((await w.t.admin`select f.external_id as id, p.external_id as "to" from knowledge_files f left join knowledge_files p on p.id = f.attached_to where f.source_id = ${sourceId} and f.status <> 'deleted' order by 1`) as Array<{ id: string; to: string | null }>).map((r) => [r.id, r.to]))

  test('its file is linked to the other one, whatever comes first, and follows when it is moved to another', async () => {
    const m = new MemoryConnector()
    m.pageSize = 2
    // the file comes before its page, and in another page of the list
    m.put({ id: 'a-file', name: 'Rates.md', text: 'r', attachedTo: 'page' }, { id: 'b', name: 'B.md', text: 'b' }, { id: 'page', name: 'Page.md', text: 'p' }, { id: 'self', name: 'Self.md', text: 's', attachedTo: 'self' }, { id: 'lost', name: 'Lost.md', text: 'l', attachedTo: 'nowhere' })
    const id = await connected()
    const o = { deps: depsWith([m]), options: MANY }
    expect((await sync(id, o)).run).toMatchObject({ added: 5 })
    expect(await attached(id)).toEqual({ 'a-file': 'page', b: null, page: null, self: null, lost: null })

    // moved without a new version: it is not read again
    m.forget().change('a-file', { attachedTo: 'b', version: 'v1' })
    expect((await sync(id, o)).run).toMatchObject({ listed: 1, changed: 0 })
    expect(m.reads).toEqual([])
    expect((await attached(id))['a-file']).toBe('b')
    m.change('a-file', { attachedTo: null, version: 'v1' })
    await sync(id, o)
    expect((await attached(id))['a-file']).toBeNull()

    // a run that says nothing of it leaves it as it is
    m.change('a-file', { attachedTo: 'page', version: 'v1' })
    await sync(id, o)
    m.change('page', { text: 'p2' })
    await sync(id, o)
    expect((await attached(id))['a-file']).toBe('page')
  })

  test('two sources with the same ids do not meet', async () => {
    const m = new MemoryConnector().put({ id: 'page', name: 'Page.md', text: 'p' }, { id: 'file', name: 'File.md', text: 'f', attachedTo: 'page' })
    const [one, two] = [await connected(), await connected()]
    for (const id of [one, two]) await sync(id, { deps: depsWith([m]) })
    const rows = (await w.t.admin`select f.source_id = p.source_id as same from knowledge_files f join knowledge_files p on p.id = f.attached_to where f.source_id in (${one}, ${two})`) as Array<{ same: boolean }>
    expect(rows).toEqual([{ same: true }, { same: true }])
  })
})

describe('a stop at any point', () => {
  test('before or after every transaction of a run: the next worker ends it with the same result, and copies nothing twice', async () => {
    let stops = 0
    for (const when of ['before', 'after'] as const) {
      for (let at = 1; ; at++) {
        const m = new MemoryConnector()
        m.pageSize = 3
        m.put(...originals(7))
        const id = await connected()
        const s = stopsAt(at, when)
        await start(id)
        const hurt = { deps: depsWith([m], { objects: s.objects }), db: s.db, options: MANY }
        // the worker works until it stops, or until the run ended without reaching the `at`th transaction
        for (let job = await nextJob(id); job && !s.stopped(); job = await nextJob(id)) await runJob(job, hurt)
        const wholeRun = !s.stopped()
        const outcomes = await drain(id, { deps: depsWith([m]), options: MANY })
        const rows = await files(id)
        expect({ when, at, run: await lastRun(id), files: rows.map((f) => [f.external_id, f.versions]) }).toMatchObject({
          run: { state: 'done', listed: 7, added: 7, changed: 0, updated: 0, unchanged: 0, failed: 0 },
          files: originals(7).map((x) => [x.id, 1]),
        })
        expect(await conversions(id)).toBe(7)
        // the three pages once more at most, and at most the originals that were being read
        expect(m.pages).toBeLessThanOrEqual(3 + 1)
        expect(m.reads.length).toBeLessThanOrEqual(7 + SYNC_COPIES_PER_SOURCE)
        expect(outcomes.filter((x) => x instanceof Error || x === 'lost' || x === 'failed')).toEqual([])
        if (wholeRun) break
        stops++
      }
    }
    // every transaction of listing, copying and ending was a place to stop at
    expect(stops).toBeGreaterThan(40)
  })

  test('in the middle of a read: what was stored stays, the read original is read again, and its bytes are not kept twice', async () => {
    const m = new MemoryConnector().put(...originals(6))
    const id = await connected()
    await start(id)
    const deps = depsWith([m])
    await runJob((await nextJob(id))!, { deps })
    const stop = new AbortController()
    m.onRead = async (item, signal) => {
      if (item.externalId !== 'doc-0004') return
      while ((await files(id)).length < 5) await Bun.sleep(5)
      stop.abort(new Error('the job lock passed to another worker'))
      await new Promise((resolve) => signal.addEventListener('abort', resolve))
    }
    const job = (await nextJob(id))!
    expect(await runJob(job, { deps, signal: stop.signal })).toBe('lost')
    expect((await files(id)).map((f) => f.external_id)).toEqual(['doc-0000', 'doc-0001', 'doc-0002', 'doc-0003', 'doc-0005'])
    m.onRead = null
    m.forget()
    await w.t.admin`update jobs set status = 'queued' where id = ${job.id}`
    expect(await drain(id, { deps })).toEqual(['done'])
    expect(m.reads).toEqual(['doc-0004'])
    expect((await files(id)).map((f) => f.versions)).toEqual([1, 1, 1, 1, 1, 1])
  })

  test('the originals of a page and the next marker are stored together or not at all, and the marker is not readable', async () => {
    const m = new MemoryConnector()
    m.pageSize = 2
    m.put(...originals(5))
    const id = await connected()
    await start(id)
    const deps = depsWith([m])
    const state = async () => ({ items: (await items(id)).length, ...((await w.t.admin`select listed, step, page_marker as marker from knowledge_sync_runs where source_id = ${id}`) as Array<{ listed: number; step: number; marker: Uint8Array | null }>)[0]! })
    // the marker cannot be stored: then the originals are not either
    const noKey = { ...deps, keys: { ...deps.keys, encryptForOrg: () => Promise.reject(new Error('no key')) } }
    expect(await runJob((await nextJob(id))!, { deps: noKey })).toBeInstanceOf(Error)
    expect(await state()).toEqual({ items: 0, listed: 0, step: 1, marker: null })
    expect(await runJob((await nextJob(id))!, { deps })).toBe('went_on')
    const after = await state()
    expect([after.items, after.listed, after.step]).toEqual([2, 2, 2])
    expect(Buffer.from(after.marker!).toString('latin1')).not.toContain('all:2')
    await drain(id, { deps })
    expect(m.calls.filter((x) => x.startsWith('page'))).toEqual(['page ', 'page ', 'page all:2:5', 'page all:4:5'])
    const [source] = (await w.t.admin`select change_marker as marker from knowledge_sources where id = ${id}`) as Array<{ marker: Uint8Array }>
    expect(Buffer.from(source!.marker).toString('latin1')).not.toContain('since')
  })

  test('a job that runs again after its step was done changes nothing', async () => {
    const m = new MemoryConnector().put(...originals(3))
    const id = await connected()
    await start(id)
    const deps = depsWith([m])
    const first = (await nextJob(id))!
    await runJob(first, { deps })
    const second = (await nextJob(id))!
    expect(await runJob(first, { deps })).toBe('skipped')
    expect(await runJob(second, { deps })).toBe('done')
    expect(await runJob(second, { deps })).toBe('skipped')
    expect((await lastRun(id)).added).toBe(3)
    expect(m.calls.length).toBe(4)
  })

  test('the source deleted while it is copied: the job ends quietly, and nothing of the run stays', async () => {
    const m = new MemoryConnector().put(...originals(5))
    const id = await connected()
    await start(id)
    const deps = depsWith([m])
    await runJob((await nextJob(id))!, { deps })
    m.onRead = async () => {
      await w.t.admin`delete from knowledge_sources where id = ${id}`
    }
    const job = (await nextJob(id))!
    expect(await runJob(job, { deps })).toBe('lost')
    expect(await runJob(job, { deps })).toBe('skipped')
    expect(await items(id)).toEqual([])
    expect(Number(((await w.t.admin`select count(*)::int as n from knowledge_sync_runs where source_id = ${id}`) as Array<{ n: number }>)[0]!.n)).toBe(0)
  })
})

describe('one worker at a time', () => {
  test('two workers with the same copying job: each original is stored once, and the first worker stops', async () => {
    const m = new MemoryConnector().put(...originals(24))
    const id = await connected()
    await start(id)
    const deps = depsWith([m])
    await runJob((await nextJob(id))!, { deps })
    const job = (await nextJob(id))!
    m.onRead = () => Bun.sleep(5)
    const one = runJob(job, { deps, attempt: 1, options: MANY })
    await Bun.sleep(20)
    const two = runJob(job, { deps, attempt: 2, options: MANY })
    expect(await Promise.all([one, two])).toEqual(['lost', 'done'])
    expect((await files(id)).map((f) => f.versions)).toEqual(new Array(24).fill(1))
    expect(await lastRun(id)).toMatchObject({ state: 'done', added: 24, failed: 0 })
    expect(await conversions(id)).toBe(24)
  })

  test('two workers with the same listing job: one page is stored, and the run has one next step', async () => {
    const m = new MemoryConnector().put(...originals(4))
    m.onPage = () => Bun.sleep(30)
    const id = await connected()
    await start(id)
    const job = (await nextJob(id))!
    const deps = depsWith([m])
    const both = await Promise.all([runJob(job, { deps, attempt: 1 }), Bun.sleep(5).then(() => runJob(job, { deps, attempt: 2 }))])
    expect(both.sort()).toEqual(['lost', 'went_on'])
    expect((await lastRun(id)).listed).toBe(4)
    expect((await nextJob(id))!.payload.step).toBe(2)
  })

  test('a source has one open run, whoever starts it', async () => {
    const id = await connected()
    const started = await Promise.all([start(id), start(id), start(id)])
    expect(started.filter((r) => r !== null).length).toBe(1)
    expect(await nextJob(id)).not.toBeNull()
  })

  test('at most 4 reads of a source at a time, and of all sources the places of the instance', async () => {
    const one = new MemoryConnector('one').put(...originals(30))
    const two = new MemoryConnector('two').put(...originals(30))
    let reading = 0
    let most = 0
    // how many reads each one waits for, so that all places are in use at once also on a busy machine; at most 5 s
    let together: number = SYNC_COPIES_PER_SOURCE
    const slow = async () => {
      most = Math.max(most, ++reading)
      for (let waited = 0; most < together && waited < 5_000; waited += 20) await Bun.sleep(20)
      await Bun.sleep(40)
      reading--
    }
    one.onRead = slow
    two.onRead = slow
    const deps = depsWith([one, two])
    const a = await connected({ kind: 'one' })
    const b = await connected({ kind: 'two' })
    await sync(a, { deps, options: MANY })
    expect(one.mostReading).toBe(SYNC_COPIES_PER_SOURCE)
    one.forget()
    most = 0
    together = 5
    await one.change('doc-0000', { text: 'x' }).put(...originals(20, (i) => ({ text: `again ${i}` })))
    const places = conversionPlaces(() => 5)
    await Promise.all([sync(a, { deps, options: { ...MANY, places } }), sync(b, { deps, options: { ...MANY, places } })])
    expect(most).toBe(5)
    expect(Math.max(one.mostReading, two.mostReading)).toBeLessThanOrEqual(4)
  })
})

describe('what did not change', () => {
  test('the same version is not read, also in a full listing; another version with the same bytes makes no version and no conversion', async () => {
    const m = new MemoryConnector().put({ id: 'a', name: 'A.md', text: 'one', version: '1' }, { id: 'b', name: 'B.md', text: 'two', version: '1' })
    const id = await connected()
    const o = { deps: depsWith([m]) }
    await sync(id, o)
    const objects = async () => Number(((await w.t.admin`select count(*)::int as n from objects where org_id = ${A}`) as Array<{ n: number }>)[0]!.n)
    const before = await objects()
    m.forget()
    expect((await sync(id, o, { full: true })).run).toMatchObject({ kind: 'full', listed: 2, unchanged: 2, updated: 0 })
    expect(m.reads).toEqual([])

    m.change('a', { version: '2' })
    expect((await sync(id, o)).run).toMatchObject({ listed: 1, changed: 0, updated: 0, unchanged: 1 })
    expect(m.reads).toEqual(['a'])
    expect((await files(id))[0]).toMatchObject({ version: 1, versions: 1, source_version: '2' })
    // and now version 2 is the one it has
    m.forget()
    expect((await sync(id, o, { full: true })).run).toMatchObject({ unchanged: 2 })
    expect(m.reads).toEqual([])
    expect([await objects(), await conversions(id)]).toEqual([before, 2])
  })

  test('a source without versions: the bytes are read each time, and only other bytes make a version', async () => {
    const m = new MemoryConnector().put({ id: 'a', name: 'A.md', text: 'one', version: null }, { id: 'b', name: 'B.md', text: 'two', version: null })
    const id = await connected()
    const o = { deps: depsWith([m]) }
    await sync(id, o)
    m.forget().change('b', { text: 'three' })
    expect((await sync(id, o, { full: true })).run).toMatchObject({ listed: 2, unchanged: 1, changed: 1 })
    expect(m.reads.sort()).toEqual(['a', 'b'])
    expect((await files(id)).map((f) => f.versions)).toEqual([1, 2])
  })

  test('a large original goes to the store in parts, and leaves nothing there when it is the same', async () => {
    const big = new Uint8Array(20 * 1024 * 1024 + 5).fill(97)
    const m = new MemoryConnector().put({ id: 'a', name: 'Big.txt', text: big, version: null, contentType: 'text/plain' })
    const id = await connected()
    let parts = 0
    let aborted = 0
    const o = {
      deps: depsWith([m], {
        objects: {
          beginServerUpload: (i) => w.deps.objects.beginServerUpload(i),
          putServerPart: (...a) => (parts++, w.deps.objects.putServerPart(...a)),
          abortServerUpload: (r) => (aborted++, w.deps.objects.abortServerUpload(r)),
          finishServerUpload: (...a) => w.deps.objects.finishServerUpload(...a),
        },
      }),
    }
    expect((await sync(id, o)).run).toMatchObject({ added: 1, bytes: big.byteLength })
    expect([parts, aborted]).toEqual([3, 0])
    expect((await sync(id, o, { full: true })).run).toMatchObject({ unchanged: 1, changed: 0, bytes: 0 })
    expect(aborted).toBe(1)
    const [f] = await files(id)
    const [v] = (await w.t.admin`select object_id from knowledge_versions where file_id = ${f!.id}`) as Array<{ object_id: string }>
    expect(new Uint8Array(await new Response(await w.deps.objects.read(A, v!.object_id)).arrayBuffer())).toEqual(big)
  })

  test('a renamed and moved original keeps its file, its version and its address follows; nothing is read', async () => {
    const m = new MemoryConnector().put({ id: 'a', name: 'Old.md', text: 'one', version: '1', folders: ['Drafts'] })
    const id = await connected()
    const o = { deps: depsWith([m]) }
    await sync(id, o)
    const [was] = await files(id)
    m.forget().change('a', { name: 'New.md', folders: ['Final', 'Signed'], url: 'https://docs.example.test/new' })
    expect((await sync(id, o)).run).toMatchObject({ updated: 1, changed: 0, unchanged: 0 })
    expect(m.reads).toEqual([])
    expect((await files(id))[0]).toMatchObject({ id: was!.id, name: 'New.md', folder: 'Signed', source_url: 'https://docs.example.test/new', versions: 1 })
  })
})

describe('originals that are gone', () => {
  test('what the source says is gone is withdrawn, and current again when it is back; the copy stays', async () => {
    const m = new MemoryConnector().put(...originals(3, () => ({ version: '1' })))
    const id = await connected()
    const o = { deps: depsWith([m]) }
    await sync(id, o)
    m.remove('doc-0001').remove('never-here')
    expect((await sync(id, o)).run).toMatchObject({ kind: 'changes', listed: 0, withdrawn: 1 })
    expect((await files(id)).map((f) => f.source_state)).toEqual(['current', 'withdrawn', 'current'])
    expect(await items(id)).toEqual([])
    m.put(originals(2)[1]!).change('doc-0001', { version: '1' })
    expect((await sync(id, o)).run).toMatchObject({ listed: 1, updated: 1, changed: 0 })
    expect((await files(id)).map((f) => [f.source_state, f.versions])).toEqual([['current', 1], ['current', 1], ['current', 1]])
  })

  test('a full listing withdraws the files it did not name, once it ended, and not a file it named and could not take', async () => {
    const m = new MemoryConnector()
    m.pageSize = 2
    m.put(...originals(6))
    const id = await connected()
    const o = { deps: depsWith([m]) }
    await sync(id, o)
    m.remove('doc-0000', 'doc-0005').change('doc-0002', { contentType: 'video/mp4' })
    await start(id, { full: true })
    await runJob((await nextJob(id))!, o)
    await runJob((await nextJob(id))!, o)
    expect((await files(id)).map((f) => f.source_state)).toEqual(new Array(6).fill('current'))
    await drain(id, o)
    expect(await lastRun(id)).toMatchObject({ kind: 'full', state: 'done', listed: 4, withdrawn: 2, left_out: 1, unchanged: 3 })
    expect((await files(id)).filter((f) => f.source_state === 'withdrawn').map((f) => f.external_id)).toEqual(['doc-0000', 'doc-0005'])
    // it stays told until the source says something else about it
    expect(await items(id)).toEqual([{ external_id: 'doc-0002', state: 'left_out', error_code: 'unsupported_type', attempts: 0, again: false }])
    m.change('doc-0002', { contentType: 'text/markdown' })
    await sync(id, o)
    expect(await items(id)).toEqual([])
  })
})

describe('what cannot be copied', () => {
  test('each original that is left out has its reason, before and after its bytes are asked for', async () => {
    const m = new MemoryConnector().put(
      { id: 'film', name: 'Film.mp4', text: 'x', contentType: 'video/mp4' },
      { id: 'empty', name: 'Empty.md', text: '' },
      { id: 'late-empty', name: 'Late.md', text: '', size: null },
      { id: 'large', name: 'Large.md', text: 'x'.repeat(2000) },
      { id: 'larger', name: 'Larger.md', text: 'x'.repeat(2000), size: null },
      { id: 'missing', name: 'Missing.md', text: 'x' },
      { id: 'good', name: 'Good.md', text: 'x' },
    )
    m.onRead = (item) => {
      if (item.externalId === 'missing') throw new ConnectorError('not_found')
    }
    const id = await connected()
    const { run } = await sync(id, { deps: depsWith([m], { config: { ...DEFAULT_KNOWLEDGE_CONFIG, fileMaxBytes: 1000 } }) })
    expect(run).toMatchObject({ state: 'done', listed: 7, added: 1, left_out: 6, failed: 0 })
    expect((await items(id)).map((i) => [i.external_id, i.state, i.error_code])).toEqual([
      ['empty', 'left_out', 'empty_file'],
      ['film', 'left_out', 'unsupported_type'],
      ['large', 'left_out', 'too_large'],
      ['larger', 'left_out', 'too_large'],
      ['late-empty', 'left_out', 'empty_file'],
      ['missing', 'left_out', 'not_found'],
    ])
    expect(m.reads.sort()).toEqual(['good', 'larger', 'late-empty', 'missing'])
  })

  test('an original of a type this service cannot read is left out, also when the source says the type only with the bytes', async () => {
    const m = new MemoryConnector().put(
      { id: 'old', name: 'Old.doc', text: 'x', contentType: 'application/msword' },
      { id: 'late-old', name: 'Late.md', text: 'x', contentType: 'text/markdown' },
      { id: 'good', name: 'Good.md', text: 'x' },
    )
    m.onRead = (item) => (item.externalId === 'late-old' ? { contentType: 'application/msword' } : undefined)
    const id = await connected()
    const o = { deps: depsWith([m], { refuses: async (_orgId, contentType) => contentType === 'application/msword' }) }
    expect((await sync(id, o)).run).toMatchObject({ state: 'done', listed: 3, left_out: 2, failed: 0 })
    expect((await items(id)).map((i) => [i.external_id, i.state, i.error_code])).toEqual([
      ['late-old', 'left_out', 'unsupported_type'],
      ['old', 'left_out', 'unsupported_type'],
    ])
    expect(m.reads.sort()).toEqual(['good', 'late-old'])
  })

  test('an original that fails is tried 3 times in a run, and again by the next run, also when nothing else changed', async () => {
    const m = new MemoryConnector().put(...originals(5))
    const bad = { on: true }
    m.onRead = (item) => {
      if (bad.on && item.externalId === 'doc-0003') throw new Error('socket hang up at https://docs.example.test/doc-0003')
    }
    const id = await connected()
    const o = { deps: depsWith([m]) }
    expect((await sync(id, o)).run).toMatchObject({ state: 'done', added: 4, failed: 1 })
    expect(m.reads.filter((r) => r === 'doc-0003').length).toBe(3)
    expect(await items(id)).toEqual([{ external_id: 'doc-0003', state: 'failed', error_code: 'unavailable', attempts: 3, again: true }])
    m.forget()
    bad.on = false
    expect((await sync(id, o)).run).toMatchObject({ kind: 'changes', listed: 1, added: 1, failed: 0 })
    expect(m.reads).toEqual(['doc-0003'])
    expect(await items(id)).toEqual([])
  })

  test('a source that does not answer: the job is tried again and no original is blamed; the last attempt ends the run, and the next run goes on from the same marker', async () => {
    const m = new MemoryConnector().put(...originals(12))
    const id = await connected()
    const o = { deps: depsWith([m]) }
    await start(id)
    await runJob((await nextJob(id))!, o)
    m.onRead = () => Promise.reject(new Error('connect ECONNREFUSED docs.example.test'))
    const job = (await nextJob(id))!
    const err = (await runJob(job, o)) as Error
    // what the queue keeps of it is a code
    expect([err.name, err.message]).toEqual(['SyncError', 'knowledge sync: unavailable'])
    expect((await items(id)).every((i) => i.state === 'pending' && i.attempts === 0)).toBe(true)
    expect(await runJob(job, { ...o, attempt: 8, maxAttempts: 8 })).toBe('failed')
    expect(await lastRun(id)).toMatchObject({ state: 'failed', error_code: 'unavailable', ended: true })
    m.onRead = null
    expect((await sync(id, o)).run).toMatchObject({ kind: 'full', state: 'done', added: 12 })
  })

  test('a refused sign-in ends the run at once, and a listing that leads to itself too', async () => {
    const m = new MemoryConnector().put(...originals(3))
    const id = await connected()
    m.onPage = () => {
      throw new ConnectorError('unauthorized')
    }
    expect((await sync(id, { deps: depsWith([m]) })).outcomes).toEqual(['failed'])
    expect(await lastRun(id)).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    m.onPage = null
    const loop = { kind: 'memory', open: async () => ({ changes: async () => ({ items: [], marker: 'again', more: true }), read: () => Promise.reject(new Error('no')) }) }
    const deps = depsWith([])
    deps.connectors.register(loop)
    expect((await sync(id, { deps })).outcomes).toEqual(['went_on', 'failed'])
    expect(await lastRun(id)).toMatchObject({ error_code: 'listing_stuck' })
  })

  test('the limits of a source: a run that would pass one ends before it copies anything, files that are here still change, and uploads have their own', async () => {
    const m = new MemoryConnector().put(...originals(3))
    const id = await connected()
    const deps = depsWith([m], { config: { ...DEFAULT_KNOWLEDGE_CONFIG, sourceMaxFiles: 3, projectMaxFiles: 1 } })
    expect((await sync(id, { deps })).run).toMatchObject({ state: 'done', added: 3 })
    m.put(...originals(5).slice(3)).forget()
    expect((await sync(id, { deps })).run).toMatchObject({ state: 'failed', error_code: 'source_max_files', added: 0 })
    expect(m.reads).toEqual([])
    expect(await files(id)).toHaveLength(3)
    // what was listed is no less than before: with room for them the next run copies both
    expect((await sync(id, { deps: depsWith([m]) })).run).toMatchObject({ state: 'done', added: 2 })
    // the limit is lower than what is here: a file that changes is no more than before
    m.change((await files(id))[0]!.external_id, { text: 'changed' })
    expect((await sync(id, { deps })).run).toMatchObject({ state: 'done', changed: 1, failed: 0 })

    const bytes = await connected()
    const b = new MemoryConnector().put(...originals(4, () => ({ text: 'x'.repeat(100) })))
    const small = { deps: depsWith([b], { config: { ...DEFAULT_KNOWLEDGE_CONFIG, sourceMaxBytes: 250 } }) }
    expect((await sync(bytes, small)).run).toMatchObject({ state: 'failed', error_code: 'source_max_bytes', added: 0 })
    expect(b.reads).toEqual([])
    // the files of connected sources take no room of the files people upload
    const usage = await w.t.db.withOrg(A, (tx) => usageOf(tx, project))
    expect(usage).toEqual({ files: 0, orgBytes: 0 })
  })

  test('a file whose size the listing did not say meets the limit of bytes when it is read', async () => {
    const m = new MemoryConnector().put(...originals(12, () => ({ text: 'x'.repeat(100), size: null })))
    const id = await connected()
    const { run } = await sync(id, { deps: depsWith([m], { config: { ...DEFAULT_KNOWLEDGE_CONFIG, sourceMaxBytes: 250 } }) })
    expect(run).toMatchObject({ state: 'done', added: m.reads.length, failed: 12 - m.reads.length })
    expect(m.reads.length).toBeLessThan(12)
    expect(new Set((await items(id)).map((i) => i.error_code))).toEqual(new Set(['source_max_bytes']))
  })

  test('an organisation without storage left: the run ends with that reason', async () => {
    const m = new MemoryConnector().put(...originals(3))
    const id = await connected()
    const { ApiError } = await import('../../http/errors.ts')
    const objects = { ...w.deps.objects, finishServerUpload: () => Promise.reject(new ApiError('quota_exceeded')) }
    expect((await sync(id, { deps: depsWith([m], { objects }) })).run).toMatchObject({ state: 'failed', error_code: 'storage_full', added: 0 })
  })
})

describe('personal data (DSI-6)', () => {
  const convert = (deps: SyncDeps, fileId: string, version: number) =>
    createIngestHandler({ objects: w.deps.objects, extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }), config: deps.config as never, enabled: () => true, auditSink: w.deps.auditSink }, conversionPlaces(() => 1), { synced: true })(
      { fileId, version },
      { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now },
    )
  const policy = (rule: string | null) =>
    rule === null
      ? w.t.admin`update organizations set settings = settings #- '{specs,personalData}' where id = ${A}`
      : w.t.admin`update organizations set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}') || jsonb_build_object('personalData', jsonb_build_object('email', ${rule}::text))) where id = ${A}`
  const letter = { id: 'letter', name: 'Letter.md', text: '# Letter\n\nWrite to anna.brandtner@web-post.net about the pelican.', version: '1' }

  test('nobody is asked: what the policy asks about or refuses is not kept, not read again while the policy stays, and comes when it allows it', async () => {
    const m = new MemoryConnector().put(letter)
    const id = await connected()
    const deps = depsWith([m])
    try {
      await sync(id, { deps })
      const [f] = await files(id)
      expect(await convert(deps, f!.id, 1)).toBe('refused')
      const [v] = (await w.t.admin`select object_id, personal_data from knowledge_versions where file_id = ${f!.id}`) as Array<{ object_id: string | null; personal_data: string }>
      expect(v).toEqual({ object_id: null, personal_data: 'refused' })

      // everything is listed again, and the version is the same; then only its address changed; then the version, with the same bytes
      m.forget()
      expect((await sync(id, { deps }, { full: true })).run).toMatchObject({ listed: 1, unchanged: 1, changed: 0 })
      m.change('letter', { url: 'https://docs.example.test/moved' })
      expect((await sync(id, { deps })).run).toMatchObject({ updated: 1, changed: 0 })
      expect(m.reads).toEqual([])
      m.change('letter', { version: '2' })
      expect((await sync(id, { deps })).run).toMatchObject({ unchanged: 1, changed: 0 })
      expect(m.reads).toEqual(['letter'])
      expect((await files(id))[0]).toMatchObject({ status: 'refused', version: 1, versions: 1 })

      await policy('allow')
      m.forget()
      expect((await sync(id, { deps }, { full: true })).run).toMatchObject({ changed: 1 })
      expect(m.reads).toEqual(['letter'])
      const [again] = await files(id)
      expect(await convert(deps, again!.id, again!.version)).toBe('ready')
      m.forget()
      expect((await sync(id, { deps }, { full: true })).run).toMatchObject({ unchanged: 1, changed: 0 })
      expect(m.reads).toEqual([])
    } finally {
      await policy(null)
    }
  })

  test('what the policy hides is stored without the values, and is still the original the source has', async () => {
    const m = new MemoryConnector().put({ ...letter, version: null })
    const id = await connected()
    const deps = depsWith([m])
    try {
      await policy('mask')
      await sync(id, { deps })
      const [f] = await files(id)
      expect(await convert(deps, f!.id, 1)).toBe('ready')
      const text = async () => ((await w.t.admin`select string_agg(text, ' ') as t from knowledge_chunks where file_id = ${f!.id}`) as Array<{ t: string }>)[0]!.t
      expect(await text()).toContain('pelican')
      expect(await text()).not.toContain('brandtner')
      m.forget()
      expect((await sync(id, { deps }, { full: true })).run).toMatchObject({ unchanged: 1, changed: 0 })
      expect([m.reads, (await files(id))[0]!.versions]).toEqual([['letter'], 1])
    } finally {
      await policy(null)
    }
  })
})

describe('the schedule', () => {
  const due = (deps: SyncDeps) => startDueSyncs(deps, { db: w.t.db, now, log: log.logger })
  const at = async (id: string) => ((await w.t.admin`select next_sync_at as at from knowledge_sources where id = ${id}`) as Array<{ at: Date | null }>)[0]!.at
  const open = async (id: string) => Number(((await w.t.admin`select count(*)::int as n from knowledge_sync_runs where source_id = ${id} and finished_at is null`) as Array<{ n: number }>)[0]!.n)

  test('a source starts at once, then every hour at its own minute; two passes at once start one run', async () => {
    const m = new MemoryConnector('hourly').put(...originals(2))
    const deps = depsWith([m])
    const id = await connected({ kind: 'hourly' })
    await w.t.db.withOrg(A, (tx) => beginSyncing(tx, id, now()))
    expect(await at(id)).toEqual(nextSyncAt(id, 60, now()))
    await drain(id, { deps })
    expect((await due(deps)).started).toBe(0)
    const first = (await at(id))!
    w.clock.now = first.getTime() - 1
    expect((await due(deps)).started).toBe(0)
    w.clock.now = first.getTime() + 20_000
    const both = await Promise.all([due(deps), due(deps)])
    expect(both.reduce((s, r) => s + r.started, 0)).toBe(1)
    expect((await at(id))!.getTime()).toBe(first.getTime() + 3_600_000)
    // still running an hour later: no second run, and the minute stays
    w.clock.now = first.getTime() + 3_600_000 + 1000
    await due(deps)
    expect([await open(id), (await at(id))!.getTime()]).toEqual([1, first.getTime() + 2 * 3_600_000])
    await drain(id, { deps })
  })

  test('no run of a source that is paused, switched off, of a suspended organisation, or of a kind this release does not know', async () => {
    const m = new MemoryConnector('quiet')
    const deps = depsWith([m])
    const past = new Date(w.clock.now - 1000)
    const make = async (kind = 'quiet', orgId = A) => {
      const id = await connected({ kind, orgId })
      await w.t.admin`update knowledge_sources set next_sync_at = ${past} where id = ${id}`
      return id
    }
    const paused = await make()
    await w.t.admin`update knowledge_sources set state = 'paused' where id = ${paused}`
    const unknown = await make('newer')
    const suspended = await make('quiet', B)
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'test', suspended_by = 'operator' where id = ${B}`
    try {
      expect((await due(deps)).started).toBe(0)
    } finally {
      await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${B}`
    }
    expect([await at(paused), await at(unknown), await at(suspended)]).toEqual([past, past, past])
    expect((await due(deps)).started).toBe(1)
    expect([await open(suspended), await open(paused), await open(unknown)]).toEqual([1, 0, 0])
    const off = await make()
    expect((await due({ ...deps, enabled: () => false })).started).toBe(0)
    expect([await open(off), (await at(off))!.getTime() > w.clock.now]).toEqual([0, true])
  })

  test('an open run waits while the switch is off, and ends when its source is paused', async () => {
    const m = new MemoryConnector().put(...originals(3))
    const deps = depsWith([m])
    const id = await connected()
    await start(id)
    await runJob((await nextJob(id))!, { deps })
    const before = w.clock.now
    expect(await runJob((await nextJob(id))!, { deps: { ...deps, enabled: () => false } })).toBe('waiting')
    expect(m.reads).toEqual([])
    const waiting = (await nextJob(id))!
    expect([waiting.kind, waiting.run_at.getTime() - before]).toEqual([SYNC_COPY_JOB, 600_000])
    await w.t.admin`update knowledge_sources set state = 'paused' where id = ${id}`
    expect(await drain(id, { deps })).toEqual(['stopped'])
    expect(await lastRun(id)).toMatchObject({ state: 'stopped', error_code: 'source_paused' })
  })

  test('an original that is replaced each minute, also while it is read: each run brings the newest once, and the last one is the last', async () => {
    const m = new MemoryConnector()
    const deps = depsWith([m])
    let minute = 0
    const saved = () => m.put({ id: 'board', name: 'Board.md', text: `# Board\n\nMinute ${++minute}.` })
    saved()
    const id = await connected()
    m.onRead = () => void saved()
    for (let hour = 1; hour <= 5; hour++) {
      expect((await sync(id, { deps })).run).toMatchObject({ state: 'done' })
      expect([(await files(id)).map((f) => f.versions), m.reads.length]).toEqual([[hour], hour])
      await converted(id)
      for (let i = 0; i < 60; i++) saved()
      w.clock.now += 3_600_000
    }
    m.onRead = null
    await sync(id, { deps })
    const [last] = await w.t.admin<{ sha256: string }[]>`select v.sha256 from knowledge_versions v join knowledge_files f on f.id = v.file_id and f.current_version = v.version where f.source_id = ${id}`
    expect(last!.sha256).toBe(new Bun.CryptoHasher('sha256').update(`# Board\n\nMinute ${minute}.`).digest('hex'))
    const before = await everything(id)
    await sync(id, { deps })
    expect(await everything(id)).toBe(before)
  })

  test('switched off while 200 files are arriving: what came stays, nothing more comes, and on again the rest does, each once', async () => {
    const m = new MemoryConnector().put(...originals(200))
    const deps = depsWith([m])
    const id = await connected()
    await start(id)
    const arrived = async () => (await files(id)).length
    while ((await arrived()) < 40) await runJob((await nextJob(id))!, { deps, options: { ...MANY, turnMs: 150 } })
    const before = await arrived()
    expect(before).toBeLessThan(200)
    for (let i = 0; i < 3; i++) expect(await runJob((await nextJob(id))!, { deps: { ...deps, enabled: () => false }, options: MANY })).toBe('waiting')
    expect(await arrived()).toBe(before)
    await drain(id, { deps, options: MANY })
    const all = await files(id)
    expect([all.length, new Set(all.map((f) => f.external_id)).size, new Set(m.reads).size, m.reads.length]).toEqual([200, 200, 200, 200])
  })

  test('a run stops when its organisation is suspended or deleted meanwhile, and goes on with the next one', async () => {
    const m = new MemoryConnector().put(...originals(3))
    const deps = depsWith([m])
    for (const closed of [{ suspended_at: new Date(), suspended_reason: 'test', suspended_by: 'operator' }, { deleted_at: new Date() }]) {
      const id = await connected()
      await start(id)
      await runJob((await nextJob(id))!, { deps })
      await w.t.admin`update organizations set ${w.t.admin(closed)} where id = ${A}`
      try {
        expect(await drain(id, { deps })).toEqual(['stopped'])
      } finally {
        await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null, deleted_at = null where id = ${A}`
      }
      expect([(await lastRun(id)).state, m.reads]).toEqual(['stopped', []])
      expect((await sync(id, { deps })).run).toMatchObject({ state: 'done', added: 3 })
      m.forget()
    }
  })

  test('a run stops when its project is archived or its system switched off meanwhile; no other begins until it is open again (#2541)', async () => {
    const m = new MemoryConnector('shut').put(...originals(3))
    const deps = depsWith([m])
    const archive = async () => {
      await w.t.admin`update spec_projects set archived_at = now() where id = ${project}`
      return async () => void (await w.t.admin`update spec_projects set archived_at = null where id = ${project}`)
    }
    for (const close of [archive, () => switchOff(w.t.admin, A, project)]) {
      const id = await connected({ kind: 'shut' })
      await w.t.admin`update knowledge_sources set next_sync_at = ${new Date(w.clock.now + 60_000)} where id = ${id}`
      await start(id)
      await runJob((await nextJob(id))!, { deps })
      const open = await close()
      try {
        expect(await drain(id, { deps })).toEqual(['stopped'])
        expect([(await lastRun(id)).state, m.reads]).toEqual(['stopped', []])
        w.clock.now += 48 * 60 * 60_000
        expect((await due(deps)).started).toBe(0)
      } finally {
        await open()
      }
      // by itself: the time of the next run passed meanwhile
      expect((await due(deps)).started).toBe(1)
      await drain(id, { deps })
      expect(await lastRun(id)).toMatchObject({ state: 'done', added: 3 })
      m.forget()
      await clearSources()
    }
  })

  test('a run that lost its job ends after two hours, and the source is synced again', async () => {
    const m = new MemoryConnector('lost').put(...originals(2))
    const deps = depsWith([m])
    const id = await connected({ kind: 'lost' })
    await start(id)
    await w.t.admin`update jobs set status = 'dead' where id = ${(await nextJob(id))!.id}`
    w.clock.now += SYNC_LOST_AFTER_MS - 1000
    await due(deps)
    expect(await open(id)).toBe(1)
    w.clock.now += 2000
    expect((await due(deps)).lost).toBeGreaterThanOrEqual(1)
    expect(await lastRun(id)).toMatchObject({ state: 'failed', error_code: 'lost' })
    expect((await sync(id, { deps })).run).toMatchObject({ state: 'done', added: 2 })
  })

  describe('what somebody changes while a run is open comes as soon as that run ended, not with the next turn (#2506)', () => {
    /** A source that was copied once, with another run that began and did not copy yet; its next turn comes in six hours. */
    async function runs(m: MemoryConnector) {
      const deps = depsWith([m])
      const id = await connected({ kind: m.kind })
      await w.t.admin`update knowledge_sources set sync_every_minutes = 360 where id = ${id}`
      await w.t.db.withOrg(A, (tx) => beginSyncing(tx, id, now()))
      await drain(id, { deps })
      w.clock.now = (await at(id))!.getTime() + 1000
      m.change('doc-0001', { text: 'Another text.' })
      expect((await due(deps)).started).toBe(1)
      await runJob((await nextJob(id))!, { deps })
      expect([(await nextJob(id))!.kind, await lastRun(id)]).toMatchObject([SYNC_COPY_JOB, { kind: 'changes', state: 'copying' }])
      const wish = (opts?: { all?: boolean }) => w.t.db.withOrg(A, (tx) => syncSoon(tx, id, now(), opts))
      return { id, deps, wish }
    }
    /** The pass of the schedule a minute later, while the run is open, and the one after it ended. */
    const afterwards = async (id: string, deps: SyncDeps, end: () => Promise<unknown> = () => drain(id, { deps })) => {
      w.clock.now += 60_000
      expect((await due(deps)).started).toBe(0)
      await end()
      w.clock.now += 60_000
      const { started } = await due(deps)
      return started === 0 ? null : (await lastRun(id))!.kind
    }

    test('only once, and everything is listed when that was wanted, whatever somebody else wanted after it', async () => {
      for (const [n, wishes, next] of [
        [1, [], null],
        [2, [{}], 'changes'],
        [3, [{ all: true }], 'full'],
        [4, [{ all: true }, {}], 'full'],
        [5, [{}, { all: true }], 'full'],
      ] as const) {
        const m = new MemoryConnector(`wished${n}`).put(...originals(2))
        const { id, deps, wish } = await runs(m)
        for (const one of wishes) await wish(one)
        expect([n, await afterwards(id, deps)]).toEqual([n, next])
        await drain(id, { deps })
        expect(await lastRun(id)).toMatchObject({ state: 'done' })
        // that was it: the next one comes at its turn, and asks for what changed only
        w.clock.now += 60_000
        expect((await due(deps)).started).toBe(0)
        expect((await at(id))!.getTime()).toBeGreaterThan(w.clock.now)
        w.clock.now = (await at(id))!.getTime() + 1000
        expect([(await due(deps)).started, (await lastRun(id))!.kind]).toEqual([1, 'changes'])
        await drain(id, { deps })
      }
    })

    test('also when the run ended badly: its sign-in is refused, or its worker is gone', async () => {
      const refused = new MemoryConnector('refused').put(...originals(2))
      const one = await runs(refused)
      await one.wish({ all: true })
      refused.onRead = () => Promise.reject(new ConnectorError('unauthorized'))
      expect(
        await afterwards(one.id, one.deps, async () => {
          expect((await drain(one.id, { deps: one.deps })).at(-1)).toBe('failed')
          refused.onRead = null
        }),
      ).toBe('full')
      await drain(one.id, { deps: one.deps })

      const gone = new MemoryConnector('gone').put(...originals(2))
      const two = await runs(gone)
      await two.wish({ all: true })
      const ends = async () => {
        await w.t.admin`update jobs set status = 'dead' where id = ${(await nextJob(two.id))!.id}`
        w.clock.now += SYNC_LOST_AFTER_MS + 1000
        expect((await due(two.deps)).lost).toBe(1)
      }
      expect(await afterwards(two.id, two.deps, ends)).toBe('full')
      await drain(two.id, { deps: two.deps })
      expect(await lastRun(two.id)).toMatchObject({ state: 'done' })
    })

    test('"Try the failed ones again": the run that is open does not take them, the next one does and comes at once', async () => {
      const m = new MemoryConnector('failed_again').put(...originals(2))
      const { id, deps } = await runs(m)
      await w.t.admin`insert into knowledge_sync_items (org_id, source_id, external_id, run_id, action, state, error_code) select ${A}, ${id}, 'doc-0002', id, 'copy', 'failed', 'internal' from knowledge_sync_runs where source_id = ${id} and finished_at is null`
      expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/knowledge-sources/${id}/retry`)).status).toBe(200)
      expect(await afterwards(id, deps)).toBe('changes')
      await drain(id, { deps })
      expect(await lastRun(id)).toMatchObject({ state: 'done', listed: 1 })
    })

    test('another rhythm does not put it off', async () => {
      const { id, deps, wish } = await runs(new MemoryConnector('rhythm').put(...originals(2)))
      await drain(id, { deps })
      await wish()
      w.clock.now += 1000
      expect((await w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/knowledge-sources/${id}`, { syncEveryMinutes: 720 })).status).toBe(200)
      expect((await due(deps)).started).toBe(1)
      expect(await at(id)).toEqual(nextSyncAt(id, 720, now()))
      await drain(id, { deps })
    })
  })

  test(`the last ${SYNC_RUNS_KEPT} runs of a source are kept`, async () => {
    const m = new MemoryConnector().put(...originals(1))
    const id = await connected()
    const deps = depsWith([m])
    for (let i = 0; i < SYNC_RUNS_KEPT + 3; i++) {
      w.clock.now += 1000
      await sync(id, { deps })
    }
    expect(Number(((await w.t.admin`select count(*)::int as n from knowledge_sync_runs where source_id = ${id}`) as Array<{ n: number }>)[0]!.n)).toBe(SYNC_RUNS_KEPT)
  })
})

describe('the routes', () => {
  const path = (id: string, orgId = A) => `/api/v1/orgs/${orgId}/knowledge-sources/${id}`
  const code = (r: { status: number; body: { error?: { code?: string; details?: { reason?: string } } } }) => [r.status, r.body.error?.code, r.body.error?.details?.reason]

  test('Sync now starts a run, once in 5 minutes, and answers how it goes; while one is open it changes nothing', async () => {
    const m = new MemoryConnector().put(...originals(3))
    const deps = depsWith([m])
    const id = await connected()
    const res = await w.call(P.editor, 'POST', `${path(id)}/sync`)
    expect([res.status, res.body.error ?? null]).toEqual([200, null])
    const asked = KnowledgeSourceResult.parse(res.body).source
    expect(asked.sync).toMatchObject({ everyMinutes: 60, nextAt: null, syncedAt: null, run: { kind: 'full', state: 'listing', finishedAt: null, errorCode: null } })
    expect((await w.call(P.editor, 'POST', `${path(id)}/sync`)).status).toBe(200)
    expect(Number(((await w.t.admin`select count(*)::int as n from knowledge_sync_runs where source_id = ${id}`) as Array<{ n: number }>)[0]!.n)).toBe(1)
    await drain(id, { deps })
    const soon = await w.call(P.editor, 'POST', `${path(id)}/sync`)
    expect([soon.status, soon.headers.get('retry-after')]).toEqual([429, '300'])
    w.clock.now += 300_000
    expect((await w.call(P.editor, 'POST', `${path(id)}/sync`)).status).toBe(200)
    await drain(id, { deps })
    const list = KnowledgeSourceList.parse((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge-sources`)).body)
    const shown = list.sources.find((s: KnowledgeSource) => s.id === id)!
    expect(shown.sync!.run).toMatchObject({ kind: 'changes', state: 'done', counts: { listed: 0, added: 0 } })
    expect(shown.sync!.syncedAt).toBe(now().toISOString())
    const rows = (await w.t.admin`select action, actor_type from audit_events where target_id = ${id} order by seq`.catch(() => w.t.admin`select action, actor_type from audit_events where target_id = ${id}`)) as Array<{ action: string; actor_type: string }>
    expect(rows.map((r) => [r.action, r.actor_type]).sort()).toEqual([
      ['specs.knowledge.source_sync_asked', 'user'],
      ['specs.knowledge.source_sync_asked', 'user'],
      ['specs.knowledge.source_synced', 'system'],
    ])
  })

  test('who may: editors of the project and admins; viewers 403, another organisation and signed out nothing; an organisation source is for admins', async () => {
    const id = await connected()
    const orgSource = await connected({ projectId: null })
    expect((await w.call(P.viewer, 'POST', `${path(id)}/sync`)).status).toBe(403)
    expect((await w.call(P.viewer, 'PATCH', path(id), { syncEveryMinutes: 30 })).status).toBe(403)
    expect((await w.call(P.outsider, 'POST', `${path(id)}/sync`)).status).toBe(404)
    expect((await w.call(P.outsider, 'POST', `${path(id, B)}/sync`)).status).toBe(404)
    expect((await w.call(null, 'POST', `${path(id)}/sync`)).status).toBe(401)
    expect((await w.call(P.editor, 'POST', `${path(orgSource)}/sync`)).status).toBe(403)
    expect(Number(((await w.t.admin`select count(*)::int as n from knowledge_sync_runs where source_id in (${id}, ${orgSource})`) as Array<{ n: number }>)[0]!.n)).toBe(0)
    expect((await w.call(P.admin, 'POST', `${path(orgSource)}/sync`)).status).toBe(200)
    expect((await w.call(P.owner, 'POST', `${path(id)}/sync`)).status).toBe(200)
  })

  test('a source a script keeps is not synced, and one a connection keeps is not renamed; a paused one waits', async () => {
    const made = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge-sources`, { name: 'By a script' })
    const script = KnowledgeSourceResult.parse(made.body).source
    expect(script.sync).toBeNull()
    expect(code(await w.call(P.editor, 'POST', `${path(script.id)}/sync`))).toEqual([409, 'conflict', 'source_not_synced'])
    expect(code(await w.call(P.editor, 'PATCH', path(script.id), { syncEveryMinutes: 30 }))).toEqual([409, 'conflict', 'source_not_synced'])
    const id = await connected()
    expect(code(await w.call(P.editor, 'PATCH', path(id), { name: 'Mine' }))).toEqual([409, 'conflict', 'source_managed'])
    await w.t.admin`update knowledge_sources set state = 'paused' where id = ${id}`
    expect(code(await w.call(P.editor, 'POST', `${path(id)}/sync`))).toEqual([409, 'conflict', 'source_paused'])
  })

  test('how often: 15 minutes to 24 hours, the next run follows, and the same value writes nothing', async () => {
    const id = await connected()
    await w.t.db.withOrg(A, (tx) => beginSyncing(tx, id, now()))
    for (const syncEveryMinutes of [14, 1441, 20.5, '30']) expect((await w.call(P.editor, 'PATCH', path(id), { syncEveryMinutes })).status).toBe(400)
    expect((await w.call(P.editor, 'PATCH', path(id), {})).status).toBe(400)
    const res = await w.call(P.editor, 'PATCH', path(id), { syncEveryMinutes: 15 })
    expect(KnowledgeSourceResult.parse(res.body).source.sync).toMatchObject({ everyMinutes: 15, nextAt: nextSyncAt(id, 15, now()).toISOString() })
    await w.call(P.editor, 'PATCH', path(id), { syncEveryMinutes: 15 })
    expect(((await w.t.admin`select details from audit_events where target_id = ${id} and action = 'specs.knowledge.source_sync_set'`) as unknown[]).length).toBe(1)
  })

  test('the kill switch off: Sync now answers 403, the source and its files still show', async () => {
    const id = await connected()
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_sync', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags } })
    const res = await off.call(P.editor, 'POST', `${path(id)}/sync`)
    expect(code(res)).toEqual([403, 'feature_disabled', undefined])
    expect((await off.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge-sources`)).status).toBe(200)
    await flags.stop()
  })
})

describe('everyone else goes on', () => {
  test('copying waits while files of the source wait for their conversion, and goes on when there is room', async () => {
    const m = new MemoryConnector().put(...originals(12))
    const id = await connected()
    await start(id)
    const o = { deps: depsWith([m]), options: { convertingMax: 3, turnMs: 400, copiesPerSource: 1 } }
    await runJob((await nextJob(id))!, o)
    expect(await runJob((await nextJob(id))!, o)).toBe('went_on')
    expect([m.reads.length, (await files(id)).length]).toEqual([3, 3])
    // nothing is converted: a turn that copied nothing looks again in 5 seconds, not at once
    const at = w.clock.now
    expect(await runJob((await nextJob(id))!, o)).toBe('went_on')
    expect((await nextJob(id))!.run_at.getTime() - at).toBe(5000)
    const busy = setInterval(() => void converted(id).then(() => undefined), 50)
    try {
      await drain(id, { ...o, options: { ...o.options, turnMs: 3000 } })
    } finally {
      clearInterval(busy)
    }
    expect((await lastRun(id)).added).toBe(12)
  })

  test('a long turn gives its place back, and the next one goes on where it stopped', async () => {
    const m = new MemoryConnector().put(...originals(20))
    m.onRead = () => Bun.sleep(20)
    const id = await connected()
    const { outcomes, run } = await sync(id, { deps: depsWith([m]), options: { ...MANY, turnMs: 40 } })
    expect(outcomes.filter((x) => x === 'went_on').length).toBeGreaterThan(2)
    expect(run).toMatchObject({ state: 'done', added: 20 })
    expect(m.reads.length).toBe(20)
  })

  test('a waiting conversion of an upload goes before those of synced files', async () => {
    const places = conversionPlaces(() => 1)
    const order: string[] = []
    const first = await places.take({ last: true })
    const wait = (name: string, last: boolean) => places.take({ last }).then((release) => (order.push(name), release()))
    const all = [wait('synced 1', true), wait('synced 2', true), wait('upload', false)]
    first()
    await Promise.all(all)
    expect(order).toEqual(['upload', 'synced 1', 'synced 2'])
  })

  test('a worker full of syncs keeps half of its places for other jobs', async () => {
    const registry = new JobRegistry()
    const m = new MemoryConnector('slow').put(...originals(8))
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    let running = 0
    m.onPage = async () => {
      running++
      await held
    }
    registerSyncJobs(registry, depsWith([m]))
    let others = 0
    registry.register('test.upload', { samplePayload: {}, handler: async () => void others++ })
    const sources: string[] = []
    for (let i = 0; i < 6; i++) {
      const id = await connected({ kind: 'slow' })
      sources.push(id)
      await w.t.db.withOrg(A, (tx) => startSync(tx, id, { now: new Date(Date.now() - 60_000) }))
    }
    // only the jobs of this test are due
    await w.t.admin`update jobs set status = 'done' where status = 'queued' and kind in (${SYNC_LIST_JOB}, ${SYNC_COPY_JOB}) and (payload->>'runId')::uuid not in (select id from knowledge_sync_runs where source_id in ${w.t.admin(sources)})`
    const worker = startWorker({ logger: log.logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 20, concurrency: 4, lockSeconds: 30 }, registry })
    try {
      while (running < 2) await Bun.sleep(10)
      await w.t.db.withOrg(A, async (tx: OrgTx) => {
        const { createJobQueue } = await import('@nexgile/db')
        for (let i = 0; i < 3; i++) await createJobQueue(w.t.db).enqueue({ kind: 'test.upload', payload: {}, orgId: A }, tx)
      })
      const until = Date.now() + 5000
      while ((others < 3 || worker.active > 2) && Date.now() < until) await Bun.sleep(10)
      expect([others, running, worker.active]).toEqual([3, 2, 2])
      expect([SYNC_PLACES.most(1), SYNC_PLACES.most(4), SYNC_PLACES.most(8), SYNC_PLACES.most(100)]).toEqual([1, 2, 4, 20])
    } finally {
      release()
      await worker.stop()
    }
  })
})

test('no name, address, id or marker of an original is in a log line, a job, an audit row or an activity event', async () => {
  const m = new MemoryConnector().put(
    { id: 'secret-id-1', name: 'secret-name-1.md', text: 'secret-text', folders: ['secret-folder'], url: 'https://secret-host.test/1' },
    { id: 'secret-id-2', name: 'secret-name-2.md', text: 'x', url: 'https://secret-host.test/2' },
    { id: 'secret-id-3', name: 'secret-name-3.mp4', text: 'x', contentType: 'video/mp4', url: 'https://secret-host.test/3' },
  )
  m.onRead = (item) => {
    if (item.externalId === 'secret-id-2') throw new Error(`no answer from ${item.url} for ${item.name}`)
  }
  const id = await connected({ name: 'secret-source' })
  const o = { deps: depsWith([m]) }
  await sync(id, o)
  m.onPage = () => {
    throw new Error('refused: https://secret-host.test/delta?token=all:0:3')
  }
  await start(id)
  const job = (await nextJob(id))!
  const err = (await runJob(job, o)) as Error
  await runJob(job, { ...o, attempt: 8 })
  const [run] = (await w.t.admin`select (select jsonb_agg(d) from (select details from audit_events where org_id = ${A}) d)::text as audit, (select jsonb_agg(d) from (select data from spec_activity where org_id = ${A}) d)::text as activity,
    (select jsonb_agg(d) from (select payload, last_error, dedupe_key from jobs where org_id = ${A}) d)::text as jobs, (select jsonb_agg(d) from (select error_code from knowledge_sync_runs) d)::text as runs`) as Array<Record<string, string>>
  for (const text of [log.lines.join('\n'), `${err.name} ${err.message} ${err.stack} ${String(err.cause)}`, ...Object.values(run!)]) {
    expect(text.length).toBeGreaterThan(10)
    for (const secret of ['secret-', 'docs.example.test', 'Chapter ', 'since:', 'all:']) expect(text.includes(secret)).toBe(false)
  }
})
