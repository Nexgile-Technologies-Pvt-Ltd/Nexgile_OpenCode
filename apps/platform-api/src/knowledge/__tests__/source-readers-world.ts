/**
 * What the tests of a source's own readers share (SRC-6.3, SRC-7): the app with the document system in memory (memory-connector.ts), a
 * source whose permissions count and that was copied, what a person then finds, and the daily reading as it happens.
 * On top of ./sync-world.ts, which a test opens first; `newSourceSystem` runs before each test.
 */
import { expect } from 'bun:test'
import type { FileReader } from '@nexgile/db'
import type { KnowledgeHit } from '@nexgile/platform-client'
import type { Person, WorldApp } from '../../../test/helpers/two-orgs.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import type { FileReaders, SourcePrincipal } from '../connectors/readers.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { INGEST_JOB, READERS_JOB, SYNC_INGEST_JOB } from '../queue.ts'
import type { ReadersDeps } from '../readers/asking.ts'
import { createReadingHandler, startDueReadings, type RunOutcome } from '../readers/daily.ts'
import { MemoryConnector } from './memory-connector.ts'
import { A, clearSources, connected, connection, depsWith, files, log, MANY, now, P, project, sync, w } from './sync-world.ts'

/** The app with the document system in memory, new for each test: a source that did not answer is left alone for a while. */
export let app: WorldApp
export let m: MemoryConnector
/** `off`: the kill switch `specs.knowledge_source_permissions` is. */
export const switches = { off: false }
export async function newSourceSystem(): Promise<void> {
  w.clock.now += 3_601_000
  await clearSources()
  await w.t.admin`delete from jobs where kind = ${READERS_JOB}`
  m = new MemoryConnector()
  m.clock = () => w.clock.now
  switches.off = false
  app = w.app({ deps: { knowledgeConnectors: depsWith([m]).connectors } })
}

// ── helpers ──────────────────────────────────────────────────────────────────

export const org = (orgId = A) => `/api/v1/orgs/${orgId}`
export const place = () => `${org()}/spec-projects/${project}`
export const by = (person: Pick<Person, 'userId'>): FileReader => ({ userId: person.userId })
export const doc = (id: string, over: { name?: string; text?: string; folders?: string[]; attachedTo?: string } = {}) => ({ id, name: `${id}.md`, text: `# ${id}\n\nThe ${id} rule of the kingfisher.`, ...over })

export const them = (who: keyof typeof P, id = `u-${who}`): SourcePrincipal => ({ kind: 'person', externalId: id, address: P[who].email, signIn: null })
export const team = (id: string): SourcePrincipal => ({ kind: 'group', externalId: id, name: id })
export const only = (...readers: SourcePrincipal[]): FileReaders => ({ layers: [readers] })
/** What the source says of each original; a test changes it. */
export function says(readers: Record<string, FileReaders>): void {
  m.who = ({ externalId }) => readers[externalId] ?? { reason: 'not_found' }
}

export const kept = async (sourceId: string) =>
  Object.fromEntries(
    ((await w.t.admin`select external_id as id, access_state as state, access_reason as reason, round(extract(epoch from now() - access_checked_at) / 60)::int as minutes from knowledge_files where source_id = ${sourceId} and status <> 'deleted'`) as Array<{ id: string; state: string; reason: string | null; minutes: number | null }>).map((f) => [f.id, [f.state, f.reason, f.minutes]]),
  )
/** As if the permissions of the files, and the people of the groups, had been read longer ago. */
export async function later(sourceId: string, minutes: number): Promise<void> {
  await w.t.admin`update knowledge_files set access_checked_at = access_checked_at - make_interval(mins => ${minutes}) where source_id = ${sourceId}`
  await w.t.admin`update knowledge_principals set members_read_at = members_read_at - make_interval(mins => ${minutes}), read_at = read_at - make_interval(mins => ${minutes}) where source_id = ${sourceId}`
  await w.t.admin`update knowledge_sources set readers_next_at = readers_next_at - make_interval(mins => ${minutes}) where id = ${sourceId}`
}
export const asked = () => m.calls.filter((c) => c.startsWith('who ')).map((c) => c.slice(4)).sort()
export const groupsRead = () => m.calls.filter((c) => c.startsWith('group ')).map((c) => c.slice(6)).sort()

export async function convert(): Promise<void> {
  const ingest = createIngestHandler(
    { objects: w.deps.objects, extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }), config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink },
    conversionPlaces(() => 1),
    { synced: true },
  )
  const jobs = (await w.t.admin`select id, payload from jobs where kind in (${INGEST_JOB}, ${SYNC_INGEST_JOB}) and status = 'queued' order by created_at, id`) as Array<{ id: string; payload: { fileId: string; version: number } }>
  for (const job of jobs) {
    await ingest(job.payload, { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now })
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
}
/** Copies the originals of a source whose permissions count, and converts them unless there are many; their ids by their external ids. */
export async function copied(sourceId?: string, opts: { many?: boolean } = {}): Promise<{ sourceId: string; ids: Record<string, string>; name: string }> {
  const id = sourceId ?? (await connected({ readersRule: 'source', connectionId: await connection() }))
  await sync(id, { deps: depsWith([m]), options: MANY })
  if (!opts.many) await convert()
  const [source] = (await w.t.admin`select name from knowledge_sources where id = ${id}`) as Array<{ name: string }>
  m.forget()
  return { sourceId: id, ids: Object.fromEntries((await files(id)).map((f) => [f.external_id, f.id])), name: source!.name }
}

/** What the person's search finds, by the originals' names, and the sources it names as not checked. */
export async function finds(person: Person, on: WorldApp = app): Promise<{ names: string[]; notChecked: string[] }> {
  const res = await on.call(person, 'GET', `${place()}/knowledge/search?q=kingfisher&limit=20`)
  expect(res.status).toBe(200)
  return { names: (res.body.hits as KnowledgeHit[]).map((h) => h.name).sort(), notChecked: (res.body.notChecked as string[] | undefined) ?? [] }
}
export const opens = async (person: Person, fileId: string, on: WorldApp = app) => (await on.call(person, 'GET', `${org()}/knowledge/${fileId}`)).status
/** The names the list of the project's files shows. */
export const listed = async (person: Person) => ((await app.call(person, 'GET', `${place()}/knowledge`)).body.items as Array<{ name: string }>).map((f) => f.name).sort()

/** The files that nobody may read, with the reason, as who manages connections sees them. */
export const closed = async (sourceId: string) => Object.fromEntries(((await app.call(P.admin, 'GET', `${org()}/knowledge-sources/${sourceId}/closed-files`)).body.items as Array<{ name: string; reason: string }>).map((f) => [f.name, f.reason]))

export const readersDeps = (): ReadersDeps => ({ db: w.t.db, connectors: depsWith([m]).connectors, enabled: () => !switches.off, now: () => w.clock.now, logger: log.logger })
export const jobs = async () => (await w.t.admin`select id, org_id as "orgId", payload from jobs where kind = ${READERS_JOB} and status = 'queued' order by created_at, id`) as Array<{ id: string; orgId: string; payload: Record<string, unknown> }>
export const run = (payload: Record<string, unknown>, o: { runMs?: number; signal?: AbortSignal; orgId?: string } = {}) => createReadingHandler(readersDeps(), o)(payload, { orgId: o.orgId ?? A, db: w.t.db, log: log.logger, signal: o.signal ?? new AbortController().signal })
/** The daily reading as it happens: what is due is started, and each run runs. */
export async function reads(o: { runMs?: number } = {}): Promise<RunOutcome[]> {
  await startDueReadings(readersDeps(), { db: w.t.db, log: log.logger })
  const outcomes: RunOutcome[] = []
  for (let i = 0; i < 100; i++) {
    const [job] = await jobs()
    if (!job) return outcomes
    outcomes.push(await run(job.payload, { ...o, orgId: job.orgId }))
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  throw new Error('the reading did not end')
}
/** Minutes until the source is due; null: never. */
export const dueIn = async (sourceId: string) => ((await w.t.admin`select round(extract(epoch from readers_next_at - now()) / 60)::int as minutes from knowledge_sources where id = ${sourceId}`) as Array<{ minutes: number | null }>)[0]!.minutes
export const makeDue = (sourceId: string) => w.t.admin`update knowledge_sources set readers_next_at = now() where id = ${sourceId}`
