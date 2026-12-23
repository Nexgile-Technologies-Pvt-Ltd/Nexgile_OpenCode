/**
 * The load test of SRC-5: the first sync of a source with 200,000 documents, on a worker that is killed three times.
 * A document system of this process answers over HTTP (pages of 200, small Markdown files, one 429 with `Retry-After`);
 * the worker is a process of its own with the queue, the sync and the storage service of platform-api, and is ended with
 * SIGKILL at 20, 45 and 70 % of the files. Then, on the same source: a change marker that expired (410), and a listing
 * without a third of the files. It prints times, memory and database size, and exits 1 when
 * - a file is missing, was stored twice, or was read more often than the kills explain (4 reads are open at a time);
 * - the last tenth of the files took more than twice as long as the fourth (the work of one file grows with their number);
 * - a request came before the time the 429 named, or a request came at all for an unchanged file after the 410;
 * - the missing third was marked as withdrawn without the question;
 * - a log line of the worker holds a document's name, id or address.
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres \
 *     bun apps/platform-api/test/load/knowledge-sync.ts --files 200000
 *
 * Options: `--files <n>` (default 200000), `--retry-after <s>` (default 120). It creates a database of its own from the
 * migration template and a folder for the stored files (both removed at the end). Conversions are not part of it: this
 * process marks each copied file as converted, because the copying waits while 20 of a source's files are not. A killed
 * worker's job is taken again after `LOCK_SECONDS` (platform-api's default is 300).
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import { createDb, createJobQueue } from '@nexgile/db'
import { createTestDatabase, testDatabaseReachable } from '@nexgile/db/src/testing.ts'
import { createAuditSink } from '../../src/audit/sink.ts'
import { loadConfig, TEST_MASTER_KEY } from '../../src/config.ts'
import { JobRegistry } from '../../src/jobs/registry.ts'
import { startWorker } from '../../src/jobs/worker.ts'
import { ConnectorError, ConnectorRegistry, type SourcePage } from '../../src/knowledge/connectors/connector.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../../src/knowledge/config.ts'
import { registerSyncJobs, startSync } from '../../src/knowledge/sync.ts'
import { Lifecycle } from '../../src/lifecycle.ts'
import { createKeyServices } from '../../src/modules/keys/index.ts'
import { createFsStore } from '../../src/modules/storage/local-stores.ts'
import { OBJECT_CLASSES } from '../../src/modules/storage/classes.ts'
import { createObjectsService } from '../../src/modules/storage/objects-service.ts'
import { createLogger } from '../../src/observability/logger.ts'

const KIND = 'load'
const PAGE = 200
const LOCK_SECONDS = 20
const KILLS = [0.2, 0.45, 0.7]
/** Originals of a source that are read at the same time: what a kill can cut off. */
const OPEN_READS = 4
/** In every name, id, address and marker of the document system: none of them may be in a log line. */
const PRIVATE = ['Quarterly', 'load-doc', 'library.example', 'next-page', 'since-run']

/** A number given as `--name <n>`. */
function option(name: string, fallback: string): number {
  const i = process.argv.indexOf(`--${name}`)
  return Number(i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback)
}

if (process.env.KNOWLEDGE_SYNC_LOAD_WORKER) await work()
else process.exit(await run())

/** The worker process: platform-api's queue with the sync's jobs, and a connector to the parent's document system. */
async function work(): Promise<void> {
  const env = process.env
  const logger = createLogger({ env: 'test', version: 'load', level: 'info', format: 'json', write: (line) => process.stdout.write(`${line}\n`) })
  const config = loadConfig({ NEXGILE_ENV: 'test', NEXGILE_VERSION: 'load', DATABASE_URL: env.DATABASE_URL!, PLATFORM_MASTER_KEY: env.PLATFORM_MASTER_KEY!, PLATFORM_ROLE: 'worker', PLATFORM_PORT: '0', PLATFORM_INTERNAL_PORT: '0' })
  const db = await createDb({ url: env.DATABASE_URL!, env: 'test', poolMax: 10 })
  const source = env.SOURCE_URL!
  const ask = async (path: string, signal: AbortSignal): Promise<Response> => {
    const res = await fetch(`${source}${path}`, { signal })
    if (res.status === 429 || res.status === 503) throw new ConnectorError('throttled', { retryAfter: res.headers.get('retry-after') })
    if (res.status === 410) throw new ConnectorError('marker_expired')
    if (!res.ok) throw new ConnectorError(res.status === 404 ? 'not_found' : 'unavailable')
    return res
  }
  const connectors = new ConnectorRegistry()
  connectors.register({
    kind: KIND,
    open: async () => ({
      async changes(marker, { signal }) {
        return (await (await ask(`/changes?marker=${encodeURIComponent(marker ?? '')}`, signal)).json()) as SourcePage
      },
      read: async (item, { signal }) => ({ body: (await ask(`/file/${encodeURIComponent(item.externalId)}`, signal)).body! }),
    }),
  })
  const registry = new JobRegistry()
  registerSyncJobs(registry, {
    connectors,
    objects: createObjectsService({ db, store: createFsStore(env.STORE_DIR!, { baseUrl: config.publicUrl }), env: 'test', queue: createJobQueue(db), classes: OBJECT_CLASSES }),
    keys: createKeyServices({ config, db, logger }),
    config: { ...DEFAULT_KNOWLEDGE_CONFIG, sourceMaxFiles: 1_000_000 },
    enabled: () => true,
    audit: createAuditSink({ db, env: 'test', logger }),
  })
  startWorker({ logger, lifecycle: new Lifecycle(), db, jobs: { pollMs: 200, concurrency: 8, lockSeconds: LOCK_SECONDS }, registry })
}

/** The document system: a listing in pages, the files, a marker that can expire, and what was asked of it. */
function documentSystem(files: number, retryAfter: number) {
  const width = String(files).length
  const idOf = (i: number) => `load-doc-${String(i).padStart(width, '0')}`
  const textOf = (i: number) => `# Quarterly ${i}\n\nWhat the document ${i} says about quarter ${(i % 4) + 1}.\n`
  const state = {
    reads: new Uint8Array(files),
    /** Files that were read, each counted once. */
    distinct: 0,
    pages: 0,
    here: files,
    /** Markers of runs before this one are answered with 410. */
    epoch: 0,
    /** The one 429: when it was sent, until when no request may come, and how many came. */
    throttle: { atFiles: Math.floor(files / 10), sentAt: 0, until: 0, early: 0 },
  }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const url = new URL(req.url)
      const t = state.throttle
      const now = Date.now()
      // The other reads of the turn may be on their way while the answer is
      if (t.until > now && now - t.sentAt > 250) t.early++
      if (t.sentAt === 0 && state.distinct >= t.atFiles) {
        t.sentAt = now
        t.until = now + retryAfter * 1000
      }
      if (t.until > now) return new Response(null, { status: 429, headers: { 'Retry-After': String(retryAfter) } })
      if (url.pathname.startsWith('/file/')) {
        const i = Number(url.pathname.slice('/file/load-doc-'.length))
        if (!(i < state.here)) return new Response(null, { status: 404 })
        if (state.reads[i]!++ === 0) state.distinct++
        return new Response(textOf(i))
      }
      const marker = url.searchParams.get('marker') ?? ''
      state.pages++
      if (marker.startsWith('since-run:')) {
        if (Number(marker.slice(10)) < state.epoch) return new Response(null, { status: 410 })
        return Response.json({ items: [], marker, more: false })
      }
      const from = marker === '' ? 0 : Number(marker.slice('next-page:'.length))
      const to = Math.min(state.here, from + PAGE)
      const items = Array.from({ length: to - from }, (_, k) => {
        const i = from + k
        return { externalId: idOf(i), name: `Quarterly ${i}.md`, folderPath: [`Year ${2000 + (i % 25)}`], url: `https://library.example.test/${idOf(i)}`, version: 'v1', contentType: 'text/markdown', sizeBytes: textOf(i).length }
      })
      return Response.json({ items, marker: to < state.here ? `next-page:${to}` : `since-run:${state.epoch}`, more: to < state.here })
    },
  })
  return { state, url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
}

async function run(): Promise<number> {
  const files = option('files', '200000')
  const retryAfter = option('retry-after', '120')
  if (!(files >= 1_000 && files <= 1_000_000) || !(retryAfter >= 1 && retryAfter <= 3_600)) {
    console.error('usage: bun apps/platform-api/test/load/knowledge-sync.ts [--files 1000..1000000] [--retry-after 1..3600]')
    return 2
  }
  if (!(await testDatabaseReachable())) {
    console.error('TEST_DATABASE_URL must name a reachable PostgreSQL 16 server (an admin URL; docs/cloud/database.md)')
    return 2
  }
  const n = (v: number) => v.toLocaleString('en')
  const mib = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MiB`
  const problems: string[] = []
  const check = (ok: boolean, what: string) => {
    if (!ok) problems.push(what)
  }

  const t = await createTestDatabase({ report: false })
  const admin = new SQL(t.url, { max: 3 })
  const storeDir = mkdtempSync(join(tmpdir(), 'nexgile-sync-load-'))
  const system = documentSystem(files, retryAfter)
  const { state } = system
  let lines = 0
  let leaks = 0
  let peak = 0
  let stopping = false

  // The master key is one of this process: each worker gets it, so that it can read what the one before encrypted
  const spawn = () => {
    const proc = Bun.spawn([process.execPath, import.meta.path], {
      env: { ...process.env, KNOWLEDGE_SYNC_LOAD_WORKER: '1', PLATFORM_MASTER_KEY: TEST_MASTER_KEY, DATABASE_URL: t.url, SOURCE_URL: system.url, STORE_DIR: storeDir },
      stdout: 'pipe',
      stderr: 'inherit',
    })
    void (async () => {
      let rest = ''
      const decoder = new TextDecoder()
      for await (const chunk of proc.stdout) {
        const parts = (rest + decoder.decode(chunk, { stream: true })).split('\n')
        rest = parts.pop()!
        for (const line of parts) {
          lines++
          if (PRIVATE.some((word) => line.includes(word))) leaks++
          if (/"level":"(warn|error)"/.test(line)) console.log(`  worker: ${line.slice(0, 300)}`)
        }
      }
    })()
    return proc
  }
  const kill = async (proc: ReturnType<typeof spawn>) => {
    proc.kill('SIGKILL')
    await proc.exited
    peak = Math.max(peak, proc.resourceUsage()?.maxRSS ?? 0)
  }

  let worker: ReturnType<typeof spawn> | null = null
  try {
    const orgId = Bun.randomUUIDv7()
    const userId = Bun.randomUUIDv7()
    const sourceId = Bun.randomUUIDv7()
    await admin`insert into users (id, primary_email) values (${userId}, 'load@acme.test')`
    await admin`insert into organizations (id, slug, name) values (${orgId}, 'sync-load', 'Sync load')`
    await admin`insert into memberships (org_id, user_id, role) values (${orgId}, ${userId}, 'owner')`
    await admin`insert into knowledge_sources (id, org_id, project_id, kind, name, readers_rule) values (${sourceId}, ${orgId}, null, ${KIND}, 'Load', 'everyone')`
    const size = async () => Number((await admin`select pg_database_size(current_database())::float8 as size`)[0].size)
    const empty = await size()
    const begin = (full: boolean) => t.db.withOrg(orgId, (tx) => startSync(tx, sourceId, { now: new Date(), full }))
    const last = async () =>
      (await admin`select kind, state, error_code, finished_at, listed, added, changed, updated, unchanged, withdrawn, left_out, failed from knowledge_sync_runs where source_id = ${sourceId} order by started_at desc, id desc limit 1`)[0] as Record<string, unknown>
    const ended = async (tick?: () => Promise<void>) => {
      for (;;) {
        const r = await last()
        if (r.finished_at !== null) return r
        await tick?.()
        await Bun.sleep(500)
      }
    }

    // The conversions' stand-in: what was copied is ready at once
    const converter = (async () => {
      while (!stopping) {
        await admin`update knowledge_files set status = 'ready' where org_id = ${orgId} and source_id = ${sourceId} and status = 'processing'`
        await Bun.sleep(25)
      }
    })()

    // 1. The first sync, with three kills and one 429
    const kills = KILLS.map((share) => Math.floor(files * share))
    let started = performance.now()
    const tenths: number[] = []
    await begin(true)
    worker = spawn()
    const first = await ended(async () => {
      if (kills.length > 0 && state.distinct >= kills[0]!) {
        kills.shift()
        await kill(worker!)
        console.log(`  killed the worker at ${n(state.distinct)} files`)
        worker = spawn()
      }
      if (state.distinct >= (files * (tenths.length + 1)) / 10) {
        tenths.push((performance.now() - started) / 1000)
        console.log(`  ${n(state.distinct)} files after ${Math.round(tenths.at(-1)!)} s`)
      }
    })
    const seconds = (performance.now() - started) / 1000
    // neither has a kill or the 429 in it
    const early = tenths[3]! - tenths[2]!
    const late = (tenths[9] ?? seconds) - tenths[8]!
    check(late <= early * 2 + 5, `the last tenth took ${Math.round(late)} s, the fourth ${Math.round(early)} s`)
    const full = await size()
    const [stored] = await admin`
      select count(*)::int as files, count(distinct external_id)::int as originals, (select count(*)::int from knowledge_versions v join knowledge_files k on k.id = v.file_id where k.source_id = ${sourceId}) as versions
      from knowledge_files where source_id = ${sourceId} and status <> 'deleted' and source_state = 'current'`
    const again = state.reads.reduce((sum, r) => sum + Math.max(0, r - 1), 0)
    check(first.state === 'done' && kills.length === 0, `the first sync ended as ${first.state} (${first.error_code ?? 'no code'})`)
    check(stored.files === files && stored.originals === files && stored.versions === files, `${stored.files} files of ${stored.originals} originals with ${stored.versions} versions, not ${files} of each`)
    check(first.added === files && first.failed === 0, `the run counted ${first.added} added and ${first.failed} failed`)
    check(again <= KILLS.length * OPEN_READS, `${again} files were read again, more than ${KILLS.length} kills explain`)
    check(state.throttle.sentAt > 0 && state.throttle.early === 0, `${state.throttle.early} requests came before the ${retryAfter} s of the 429 were over`)
    console.log(`first sync: ${n(files)} files in ${Math.round(seconds)} s with ${KILLS.length} kills and a 429 of ${retryAfter} s; ${n(state.pages)} pages, ${again} files read twice, none stored twice`)
    console.log(`  worker: at most ${mib(peak)} of memory; database: ${mib(empty)} before, ${mib(full)} after`)
    for (const r of await admin`select relname, pg_total_relation_size(oid)::float8 as size from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace order by 2 desc limit 6`) console.log(`  ${r.relname}: ${mib(Number(r.size))}`)

    // 2. The marker expired: everything is listed again, nothing is read
    const readsBefore = state.reads.reduce((sum, r) => sum + r, 0)
    state.epoch = 1
    started = performance.now()
    await begin(false)
    let second = await ended()
    // The run that got the 410 ended as `stopped`, and the full one began in the same transaction
    while (second.kind !== 'full' || second.finished_at === null) second = await ended()
    const reread = state.reads.reduce((sum, r) => sum + r, 0) - readsBefore
    check(second.state === 'done' && second.unchanged === files && reread === 0, `after the 410: ${second.state}, ${second.unchanged} unchanged, ${reread} files read`)
    console.log(`after a 410: ${n(files)} files listed again in ${Math.round((performance.now() - started) / 1000)} s, ${reread} read`)

    // 3. A third of the files is not there any more: nothing is marked, and the question is asked
    const gone = Math.floor(files / 3)
    state.here = files - gone
    started = performance.now()
    await begin(true)
    const third = await ended()
    const [asked] = await admin`select count(*) filter (where source_missing = 'asked')::int as asked, count(*) filter (where source_state = 'withdrawn')::int as withdrawn from knowledge_files where source_id = ${sourceId}`
    check(third.state === 'stopped' && third.error_code === 'mass_withdrawal' && asked.asked === gone && asked.withdrawn === 0, `without a third: ${third.state} (${third.error_code}), ${asked.asked} asked about, ${asked.withdrawn} marked`)
    console.log(`without a third of the files: ${Math.round((performance.now() - started) / 1000)} s, ${n(asked.asked)} files asked about, ${asked.withdrawn} marked as withdrawn`)

    await kill(worker)
    worker = null
    check(lines > 0 && leaks === 0, `${leaks} of ${lines} log lines hold a name, an id, an address or a marker`)
    console.log(`${n(lines)} log lines of the workers, ${leaks} with a name, an id, an address or a marker; at most ${mib(peak)} of memory`)
    stopping = true
    await converter
  } finally {
    stopping = true
    if (worker) await kill(worker)
    system.stop()
    await admin.close().catch(() => undefined)
    await t.drop()
    rmSync(storeDir, { recursive: true, force: true })
  }
  for (const problem of problems) console.error(`PROBLEM: ${problem}`)
  return problems.length > 0 ? 1 : 0
}
