/**
 * SRC-6 (#908): who reads a file that was copied from a document system, against PostgreSQL (../readers/, migration 0270):
 *
 * - The check in the database: a person is matched by their verified address with an address or a sign-in name there, in
 *   any case; groups in groups, also in a ring; every layer of a list asks for its own; what is not known is closed. The
 *   Owner, a service token, another organisation and a query that names no reader see none of it, in any table.
 * - The three rules an Admin chooses from, when they change, and what a removed source or connection leaves.
 * - Folders with names from the source, names that are taken, counts and limits, and the jobs, which see every file.
 * ./knowledge-access.integration.ts asks every route and every tool. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { FileReader, OrgTx } from '@nexgile/db'
import { KNOWLEDGE_READERS_MAX_PEOPLE, KnowledgeClosedFiles, KnowledgeReadersResult, KnowledgeSource } from '@nexgile/platform-client'
import { parseAgentChatCitations } from '@nexgile/shared/specs/agent-chat-prompt'
import { addMember, type Person } from '../../../test/helpers/two-orgs.ts'
import { resolveCitations } from '../../specs/agent-chat/citations.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { createSourceRemovalHandler } from '../connections/removal.ts'
import { letSourcesGo } from '../connections/service.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { INGEST_JOB, SOURCE_REMOVE_JOB, SYNC_INGEST_JOB } from '../queue.ts'
import type { SourcePrincipal } from '../connectors/readers.ts'
import { closeMirrored, readerList, setFileAccess, storeMembers, storePrincipals, type FileAccess, type ReaderLayers } from '../readers/store.ts'
import { createPgKnowledgeRetriever } from '../retrieve.ts'
import { MemoryConnector } from './memory-connector.ts'
import { A, B, clearSources, connected, converted, depsWith, files, log, MANY, now, openSyncWorld, P, project, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const place = () => `${org()}/spec-projects/${project}`
const readersOf = (sourceId: string, orgId = A) => `${org(orgId)}/knowledge-sources/${sourceId}/readers`

beforeAll(async () => {
  await openSyncWorld('readers')
}, 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(async () => {
  w.clock.now += 3_601_000
  await clearSources()
})

// ── helpers ──────────────────────────────────────────────────────────────────

const as = <T>(files: FileReader | undefined, fn: (tx: OrgTx) => Promise<T>, orgId = A): Promise<T> => w.t.db.withOrg(orgId, fn, files === undefined ? {} : { files })
const by = (person: Pick<Person, 'userId'>): FileReader => ({ userId: person.userId })
/** The names of the files a reader sees, of the whole organisation. */
const sees = (reader: FileReader | undefined, orgId = A) =>
  as(reader, async (tx) => (await tx.named('test.readers.files')<{ name: string }>`select name from knowledge_files where org_id = ${tx.orgId} and status <> 'deleted' order by name`).map((r) => r.name), orgId)

let n = 0
/** Copies originals from a source of the memory system and converts them; their ids by their external ids. */
async function copied(sourceId: string, m: MemoryConnector): Promise<Record<string, string>> {
  await sync(sourceId, { deps: depsWith([m]) })
  await convert()
  return Object.fromEntries((await files(sourceId)).map((f) => [f.external_id, f.id]))
}
async function convert(): Promise<void> {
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
const doc = (id: string, name = `${id}.md`, text = `# ${id}\n\nThe ${id} rule of the kingfisher.`) => ({ id, name, text })

const person = (externalId: string, address: string | null, signIn: string | null = null): SourcePrincipal => ({ kind: 'person', externalId, address, signIn })
const group = (externalId: string, name: string | null = externalId): SourcePrincipal => ({ kind: 'group', externalId, name })

/** Stores the people and groups of a source and gives a file its readers, by the names used here. */
async function mirror(sourceId: string, fileId: string, principals: SourcePrincipal[], layers: string[][], members: Record<string, string[]> = {}): Promise<Map<string, string>> {
  return as(undefined, async (tx) => {
    const ids = await storePrincipals(tx, sourceId, principals)
    for (const [g, people] of Object.entries(members)) await storeMembers(tx, ids.get(g)!, people.map((p) => ids.get(p)!), now())
    await setFileAccess(tx, [fileId], await readerList(tx, sourceId, layers.map((l) => l.map((p) => ids.get(p)!))))
    return ids
  })
}

/** A file of a source whose permissions are read, that nobody reads yet. */
async function closed(name = `Plan ${++n}.md`): Promise<{ sourceId: string; fileId: string; name: string }> {
  const sourceId = await connected({ readersRule: 'source' })
  const ids = await copied(sourceId, new MemoryConnector().put(doc('plan', name)))
  return { sourceId, fileId: ids.plan!, name }
}

const everybody = () => [P.owner, P.admin, P.editor, P.viewer]
/** Who of the organisation reads the file: by the database, by its own page and by a search, which must agree. */
async function readers(fileId: string, name: string): Promise<string[]> {
  const out: string[] = []
  for (const [who, person] of Object.entries({ owner: P.owner, admin: P.admin, editor: P.editor, viewer: P.viewer })) {
    const [inDb, page, found] = [(await sees(by(person))).includes(name), await w.call(person, 'GET', `${org()}/knowledge/${fileId}`), await w.call(person, 'GET', `${place()}/knowledge/search?q=kingfisher&limit=20`)]
    const all = [inDb, page.status === 200, (found.body.hits as Array<{ fileId: string }>).some((h) => h.fileId === fileId)]
    expect([who, all]).toEqual([who, [inDb, inDb, inDb]])
    if (inDb) out.push(who)
  }
  return out
}

// ── the check ────────────────────────────────────────────────────────────────

describe('a person of the source is a person here', () => {
  test('by the address there, in any case', async () => {
    const f = await closed()
    expect(await readers(f.fileId, f.name)).toEqual([])
    await mirror(f.sourceId, f.fileId, [person('u1', P.editor.email.toUpperCase())], [['u1']])
    expect(await readers(f.fileId, f.name)).toEqual(['editor'])
  })

  test('by the sign-in name there, when the address is another one or none', async () => {
    const f = await closed()
    await mirror(f.sourceId, f.fileId, [person('u1', 'ed.itor@old-name.test', P.editor.email.toUpperCase()), person('u2', null, P.viewer.email)], [['u1', 'u2']])
    expect(await readers(f.fileId, f.name)).toEqual(['editor', 'viewer'])
  })

  test('never by a name, a part of an address, or an address that nobody confirmed', async () => {
    const f = await closed()
    const [local] = P.editor.email.split('@')
    await mirror(f.sourceId, f.fileId, [person('u1', local!), person('u2', null, `${local}@other.test`), group(P.viewer.email, P.viewer.email), person('u4', P.viewer.email)], [['u1', 'u2', P.viewer.email]])
    expect(await readers(f.fileId, f.name)).toEqual([])

    await mirror(f.sourceId, f.fileId, [person('u4', P.viewer.email)], [['u4']])
    expect(await readers(f.fileId, f.name)).toEqual(['viewer'])
    await w.t.admin`update users set email_verified = false where id = ${P.viewer.userId}`
    try {
      expect(await sees(by(P.viewer))).toEqual([])
      const [source] = (await w.call(P.viewer, 'GET', `${place()}/knowledge-sources`)).body.sources as KnowledgeSource[]
      expect(source).toMatchObject({ fileCount: 0, readers: { you: 'address_not_verified' } })
    } finally {
      await w.t.admin`update users set email_verified = true where id = ${P.viewer.userId}`
    }
    await w.t.admin`update users set disabled_at = now() where id = ${P.viewer.userId}`
    try {
      expect(await sees(by(P.viewer))).toEqual([])
    } finally {
      await w.t.admin`update users set disabled_at = null where id = ${P.viewer.userId}`
    }
  })

  test('no address of a person is kept in a list of files or shown, and a group has its name', async () => {
    const f = await closed()
    await mirror(f.sourceId, f.fileId, [person('u1', P.editor.email), group('g1', 'Depot keepers')], [['u1', 'g1']])
    const rows = (await w.t.admin`select kind, name, address::text from knowledge_principals where source_id = ${f.sourceId} order by kind`) as unknown[]
    expect(rows).toEqual([{ kind: 'group', name: 'Depot keepers', address: null }, { kind: 'person', name: null, address: P.editor.email }])
    const page = await w.call(P.editor, 'GET', `${org()}/knowledge/${f.fileId}`)
    expect(page.body.readers).toEqual({ rule: 'source', people: 1, shared: false })
    expect(page.text).not.toContain('Depot keepers')
  })
})

describe('groups and layers', () => {
  test('a group in a group in a group; who leaves the inner one reads nothing at once', async () => {
    const f = await closed()
    const ids = await mirror(f.sourceId, f.fileId, [person('u1', P.editor.email), person('u2', P.viewer.email), group('g1'), group('g2'), group('g3')], [['g1']], { g1: ['g2'], g2: ['g3'], g3: ['u1', 'u2'] })
    expect(await readers(f.fileId, f.name)).toEqual(['editor', 'viewer'])
    await as(undefined, (tx) => storeMembers(tx, ids.get('g3')!, [ids.get('u2')!], now()))
    expect(await readers(f.fileId, f.name)).toEqual(['viewer'])
    await as(undefined, (tx) => storeMembers(tx, ids.get('g2')!, [], now()))
    expect(await readers(f.fileId, f.name)).toEqual([])
  })

  test('groups that hold each other in a ring end, and hold only who is in them', async () => {
    const f = await closed()
    await mirror(f.sourceId, f.fileId, [person('u1', P.editor.email), person('u2', P.viewer.email), group('g1'), group('g2'), group('g3')], [['g1']], { g1: ['g2', 'g1'], g2: ['g3'], g3: ['g1', 'u1'] })
    expect(await readers(f.fileId, f.name)).toEqual(['editor'])
    expect((await w.call(P.editor, 'GET', `${org()}/knowledge/${f.fileId}`)).body.readers).toEqual({ rule: 'source', people: 1, shared: false })
  })

  test('every layer asks for a place in it, as a page of a wiki under two restrictions does', async () => {
    const f = await closed()
    const people = [person('u1', P.editor.email), person('u2', P.viewer.email), person('u3', P.owner.email), group('space')]
    const members = { space: ['u1', 'u2'] }
    await mirror(f.sourceId, f.fileId, people, [['space']], members)
    expect(await readers(f.fileId, f.name)).toEqual(['editor', 'viewer'])
    await mirror(f.sourceId, f.fileId, people, [['space'], ['u1', 'u3'], ['u1', 'u2', 'u3']], members)
    expect(await readers(f.fileId, f.name)).toEqual(['editor'])
    await mirror(f.sourceId, f.fileId, people, [['space'], ['u3']], members)
    expect(await readers(f.fileId, f.name)).toEqual([])
    // one restriction lets nobody in
    await mirror(f.sourceId, f.fileId, people, [['space'], []], members)
    expect(await readers(f.fileId, f.name)).toEqual([])
  })

  test('the same readers are one list, whatever their order; one that no file has goes', async () => {
    const f = await closed()
    const list = async (layers: string[][]) =>
      as(undefined, async (tx) => {
        const ids = await storePrincipals(tx, f.sourceId, [person('u1', P.editor.email), person('u2', P.viewer.email)])
        return readerList(tx, f.sourceId, layers.map((l) => l.map((p) => ids.get(p)!)) as ReaderLayers)
      })
    const first = await list([['u1', 'u2'], ['u1']])
    expect(await list([['u1'], ['u2', 'u1', 'u2'], ['u1']])).toEqual(first)
    expect(await list([['u1', 'u2']])).not.toEqual(first)
    await w.call(P.owner, 'PUT', readersOf(f.sourceId), { rule: 'everyone', confirmed: true })
    expect((await w.t.admin`select count(*)::int as n from knowledge_reader_lists where source_id = ${f.sourceId}`) as unknown[]).toEqual([{ n: 0 }])
  })
})

describe('closed when unsure', () => {
  test('a file starts closed, and no answer before its permissions are read names it but the list of who manages connections', async () => {
    const f = await closed('Kingfisher plan.md')
    expect(await readers(f.fileId, f.name)).toEqual([])
    const [row] = (await w.t.admin`select access_state as state, access_reason as reason, readers_id from knowledge_files where id = ${f.fileId}`) as unknown[]
    expect(row).toEqual({ state: 'unknown', reason: 'not_read_yet', readers_id: null })
    for (const who of [P.owner, P.admin]) {
      const list = await w.call(who, 'GET', `${org()}/knowledge-sources/${f.sourceId}/closed-files`)
      expect([list.status, KnowledgeClosedFiles.parse(list.body)]).toEqual([200, { items: [{ id: f.fileId, name: 'Kingfisher plan.md', reason: 'not_read_yet' }], nextCursor: null }])
      expect((await w.call(who, 'GET', `${org()}/knowledge/${f.fileId}`)).status).toBe(404)
      expect((await w.call(who, 'GET', `${org()}/knowledge/${f.fileId}/versions/1/download`)).status).toBe(404)
    }
    for (const who of [P.editor, P.viewer]) expect((await w.call(who, 'GET', `${org()}/knowledge-sources/${f.sourceId}/closed-files`)).status).toBe(403)
    expect((await w.call(P.outsider, 'GET', `${org()}/knowledge-sources/${f.sourceId}/closed-files`)).status).toBe(404)
  })

  test('unknown closes a file for who could read it before', async () => {
    const f = await closed()
    await mirror(f.sourceId, f.fileId, [person('u1', P.editor.email)], [['u1']])
    expect(await readers(f.fileId, f.name)).toEqual(['editor'])
    await as(undefined, (tx) => setFileAccess(tx, [f.fileId], { state: 'unknown', reason: 'not_read' }))
    expect(await readers(f.fileId, f.name)).toEqual([])
  })

  test('a list that is gone lets nobody in', async () => {
    const f = await closed()
    await mirror(f.sourceId, f.fileId, [person('u1', P.editor.email)], [['u1']])
    await w.t.admin`delete from knowledge_reader_lists where source_id = ${f.sourceId}`
    expect((await w.t.admin`select access_state as state, readers_id from knowledge_files where id = ${f.fileId}`) as unknown[]).toEqual([{ state: 'mirrored', readers_id: null }])
    expect(await readers(f.fileId, f.name)).toEqual([])
  })

  test('the closed files come in pages, and a made-up cursor is refused', async () => {
    const sourceId = await connected({ readersRule: 'source' })
    await copied(sourceId, new MemoryConnector().put(...Array.from({ length: 5 }, (_, i) => doc(`d${i}`))))
    const at = `${org()}/knowledge-sources/${sourceId}/closed-files`
    const names: string[] = []
    let cursor: string | null = null
    do {
      const page = KnowledgeClosedFiles.parse((await w.call(P.owner, 'GET', `${at}?limit=2${cursor ? `&cursor=${cursor}` : ''}`)).body)
      expect(page.items.length).toBeLessThanOrEqual(2)
      names.push(...page.items.map((f) => f.name))
      cursor = page.nextCursor
    } while (cursor)
    expect(names.sort()).toEqual(['d0.md', 'd1.md', 'd2.md', 'd3.md', 'd4.md'])
    expect((await w.call(P.owner, 'GET', `${at}?cursor=nothing`)).status).toBe(400)
  })
})

describe('in the database', () => {
  test('a reader who is not named, and nobody, see what everyone may read; a job that says so sees every file', async () => {
    const f = await closed('Closed.md')
    const everyone = await connected()
    await copied(everyone, new MemoryConnector().put(doc('open', 'Open.md')))
    await mirror(f.sourceId, f.fileId, [person('u1', P.editor.email)], [['u1']])
    expect(await sees(undefined)).toEqual(['Open.md'])
    expect(await sees('nobody')).toEqual(['Open.md'])
    expect(await sees(by(P.editor))).toEqual(['Closed.md', 'Open.md'])
    expect(await sees('platform')).toEqual(['Closed.md', 'Open.md'])
    // a transaction of a person, without a word about files
    expect(await w.t.db.withOrg(A, async (tx) => tx.fileReader, { userId: P.editor.userId })).toEqual({ userId: P.editor.userId })
  })

  test('nobody stays nobody whoever is asked for inside, and what is asked for ends with its call, also after an error', async () => {
    const f = await closed('Closed.md')
    await mirror(f.sourceId, f.fileId, [person('u1', P.editor.email)], [['u1']])
    const count = async (tx: OrgTx) => (await tx.named('test.readers.count')<{ n: number }>`select count(*)::int as n from knowledge_files where org_id = ${tx.orgId} and status <> 'deleted'`)[0]!.n
    await as('nobody', async (tx) => {
      expect(await tx.readFilesAs(by(P.editor), () => count(tx))).toBe(0)
      expect(await tx.readFilesAs('platform', () => count(tx))).toBe(1)
      expect(await count(tx)).toBe(0)
    })
    await as(by(P.viewer), async (tx) => {
      expect(await tx.readFilesAs(by(P.editor), () => count(tx))).toBe(1)
      expect(await tx.readFilesAs('nobody', () => tx.readFilesAs(by(P.editor), () => count(tx)))).toBe(0)
      await expect(tx.readFilesAs('platform', async () => Promise.reject(new Error('stopped')))).rejects.toThrow('stopped')
      expect(await count(tx)).toBe(0)
    })
  })

  test('the same address and the same ids in another organisation open nothing here', async () => {
    const f = await closed('Closed.md')
    const theirs = await connected({ orgId: B, projectId: null, readersRule: 'source' })
    await as(undefined, (tx) => storePrincipals(tx, theirs, [person('u1', P.outsider.email), person('u2', P.editor.email)]), B)
    await mirror(f.sourceId, f.fileId, [person('u1', P.editor.email), person('u2', P.outsider.email)], [['u1', 'u2']])
    expect(await sees(by(P.outsider), B)).toEqual([])
    expect((await w.call(P.outsider, 'GET', `${org()}/knowledge/${f.fileId}`)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `${org(B)}/knowledge/${f.fileId}`)).status).toBe(404)
    for (const [method, path, body] of [
      ['GET', readersOf(f.sourceId), undefined],
      ['PUT', readersOf(f.sourceId), { rule: 'everyone', confirmed: true }],
      ['GET', readersOf(f.sourceId, B), undefined],
      ['PUT', readersOf(f.sourceId, B), { rule: 'everyone', confirmed: true }],
    ] as const) {
      expect([method, path, (await w.call(P.outsider, method, path, body)).status]).toEqual([method, path, 404])
    }
    const lists = (await as(undefined, (tx) => tx.named('test.readers.lists')`select id from knowledge_reader_lists`, B)) as unknown[]
    expect(lists).toEqual([])
    // a file of one organisation never takes a list of another
    const [list] = (await w.t.admin`select id from knowledge_reader_lists where org_id = ${A} limit 1`) as Array<{ id: string }>
    await copied(theirs, new MemoryConnector()).catch(() => undefined)
    await expect(w.t.admin`insert into knowledge_files (id, org_id, name, kind, status, access_state, readers_id) values (${Bun.randomUUIDv7()}, ${B}, 'x', 'file', 'ready', 'mirrored', ${list!.id})`.execute()).rejects.toThrow(/knowledge_files_readers_fkey/)
  })

  /** Tables that name a file and have no check of their own, with who hides what of it is not for everyone. */
  const WITHOUT: Record<string, string> = {
    knowledge_fingerprints: 'numbers made of the text, from which none of it can be read; knowledge_similar() asks for itself',
    knowledge_folders: 'the folder of a page that was written here, which has no readers at a source; the folders of a page that is closed to somebody are left out (hiddenFolders)',
    knowledge_chunk_vectors: 'numbers made of a passage; only knowledge_search_meaning() reads them, and it asks for itself',
    requirement_sources: 'the requirement is for everyone; specs/requirement-sources.ts leaves out the name and the words',
    design_standards: 'only a file that everyone reads can be one (409 file_restricted), and a rule is read with its file',
    spec_past_versions: 'the entry is for everyone; specs/past-versions/store.ts leaves out the name of the proof',
    demand_sections: 'a heading and a hash; the text is read from the file again, by who may (specs/demands/source.ts)',
    demands: 'what people and agents wrote from a file; whoever made the list was asked first (specs/restricted, TRC-9)',
    tracker_files: 'which file of a ticket is which file here, by id; trackers/comments.ts reads it with the file, which has the check',
    open_point_sides: 'the point is for everyone; specs/open-points leaves out the name and the words',
    vendor_upgrade_notes: 'the upgrade is for everyone; specs/platform-upgrades/service.ts leaves out the name of the file',
    old_spec_files: 'how far the comparison of a file is, by id; specs/old-specs reads it with the file, which has the check',
    program_given_files: 'which files a program got words of, by id: read by the server alone, to ask before its next text (specs/restricted)',
    meeting_arrivals: 'the meetings of one person, which the database shows to that person alone (own_rows), with the names that they have in their own calendar',
    outside_action_lists: 'what to do in other systems after a meeting; specs/outside-actions (service.ts, kind.ts, do.ts) gives a list to nobody who may not open its meeting',
    recovery_reads: 'how much of a file the answers of a long run read, by id; specs/recovery/source-view.ts names the files that somebody may open and counts the others',
    recovery_orders: 'a text in it that tells an agent what to do; specs/recovery/orders.ts leaves out what stands in a file that is closed to somebody',
    recovery_promises: 'what a long run found only on paper; specs/recovery (source-view.ts, source-state.ts, report-lines.ts) leaves out what stands in a file that is closed to somebody',
    rule_wishes: 'the requests of a file; specs/rule-reasons/read.ts leaves out those of a file that is closed to somebody (hiddenFrom)',
    company_draft_papers: 'which files a run read for a draft of the company map, by id, with numbers; company-map/drafting/view.ts names those that somebody may open and counts the others',
    vendor_upgrade_findings: 'the finding is for everyone; specs/platform-upgrades/service.ts counts the names out of a file that somebody may not open',
  }

  test('each table that names a file has the check, or a reason why not', async () => {
    const named = ((await w.t.admin`select distinct conrelid::regclass::text as t from pg_constraint where contype = 'f' and confrelid in ('knowledge_files'::regclass, 'knowledge_versions'::regclass, 'knowledge_chunks'::regclass) order by 1`) as Array<{ t: string }>).map((r) => r.t)
    const checked = ((await w.t.admin`select tablename::text as t from pg_policies where policyname = 'source_readers' and permissive = 'RESTRICTIVE' order by 1`) as Array<{ t: string }>).map((r) => r.t)
    expect(checked.length).toBeGreaterThan(5)
    expect(named.filter((t) => !checked.includes(t)).sort()).toEqual(Object.keys(WITHOUT).sort())
  })

  test('no row of a file that somebody may not read is there for them, in any table', async () => {
    const f = await closed('Closed.md')
    const twin = await connected()
    const { open } = await copied(twin, new MemoryConnector().put(doc('open', 'Open.md')))
    await w.t.admin`insert into knowledge_pages (org_id, file_id, version, page, state, text) values (${A}, ${f.fileId}, 1, 1, 'text', 'x')`
    await w.t.admin`insert into knowledge_parts (org_id, file_id, version, part, total, converter_version, markdown, facts) values (${A}, ${f.fileId}, 1, 1, 1, 1, 'x', '{}')`
    await w.t.admin`insert into knowledge_picture_descriptions (org_id, file_id, picture_key, state, by_agent, description) values (${A}, ${f.fileId}, ${'0'.repeat(32)}, 'proposed', true, 'x')`
    await w.t.admin`insert into knowledge_version_texts (org_id, file_id, version, passages) values (${A}, ${f.fileId}, 1, '[]')`
    await w.t.admin`insert into knowledge_links (id, org_id, file_id, target_type, target_id) values (${Bun.randomUUIDv7()}, ${A}, ${f.fileId}, 'work_item', ${Bun.randomUUIDv7()})`
    await w.t.admin`insert into knowledge_passages (id, org_id, file_id, version, quote, key) values (${Bun.randomUUIDv7()}, ${A}, ${f.fileId}, 1, 'x', ${'0'.repeat(64)})`
    await w.t.admin`insert into knowledge_chapters (org_id, file_id, reading, part_from, part_to, about) values (${A}, ${f.fileId}, 1, 0, 1, 'x')`
    await w.t.admin`insert into knowledge_recordings (org_id, file_id, version, content_type, size_bytes) values (${A}, ${f.fileId}, 1, 'audio/mpeg', 1)`
    await w.t.admin`insert into knowledge_recording_parts (org_id, file_id, version, part, from_seconds, to_seconds, lines) values (${A}, ${f.fileId}, 1, 1, 0, 1, '[]')`
    const jobId = Bun.randomUUIDv7()
    await w.t.admin`insert into agent_jobs (id, org_id, project_id, kind, requested_by, status, base_versions, max_cost_usd) values (${jobId}, ${A}, ${project}, 'draft', ${P.editor.userId}, 'running', '[]', 1)`
    await w.t.admin`insert into knowledge_reads (org_id, reader_id, job_id, file_id, reading, parts) values (${A}, ${jobId}, ${jobId}, ${f.fileId}, 1, '{[0,1)}')`
    const [first, second] = [f.fileId, open!].sort()
    await w.t.admin`insert into knowledge_similar_files (org_id, file_id, other_id, agreement) values (${A}, ${first!}, ${second!}, 95)`
    await mirror(f.sourceId, f.fileId, [person('u1', P.editor.email)], [['u1']])
    const counted = (reader: FileReader) =>
      as(reader, async (tx) => {
        const [row] = await tx.named('test.readers.tables')<Record<string, number>>`
          select (select count(*)::int from knowledge_files where id = ${f.fileId}) as files, (select count(*)::int from knowledge_versions where file_id = ${f.fileId}) as versions,
            (select count(*)::int from knowledge_chunks where file_id = ${f.fileId}) as chunks, (select count(*)::int from knowledge_pages where file_id = ${f.fileId}) as pages,
            (select count(*)::int from knowledge_parts where file_id = ${f.fileId}) as parts, (select count(*)::int from knowledge_picture_descriptions where file_id = ${f.fileId}) as pictures,
            (select count(*)::int from knowledge_version_texts where file_id = ${f.fileId}) as texts, (select count(*)::int from knowledge_links where file_id = ${f.fileId}) as links,
            (select count(*)::int from knowledge_passages where file_id = ${f.fileId}) as passages, (select count(*)::int from knowledge_chapters where file_id = ${f.fileId}) as chapters,
            (select count(*)::int from knowledge_reads where file_id = ${f.fileId}) as reads,
            (select count(*)::int from knowledge_recordings where file_id = ${f.fileId}) as recordings, (select count(*)::int from knowledge_recording_parts where file_id = ${f.fileId}) as recorded,
            (select count(*)::int from knowledge_similar_files where file_id = ${f.fileId} or other_id = ${f.fileId}) as similar`
        return Object.values(row!)
      })
    expect(await counted(by(P.editor))).toEqual(Array(14).fill(1))
    expect(await counted('platform')).toEqual(Array(14).fill(1))
    for (const reader of [by(P.owner), by(P.viewer), 'nobody'] as const) expect(await counted(reader)).toEqual(Array(14).fill(0))
    // the open one is there for everyone, and tells of no copy
    const copies = await w.call(P.viewer, 'GET', `${place()}/knowledge-copies`)
    expect([copies.status, copies.text.includes('Closed')]).toEqual([200, false])
  })

  test("an answer in a chat cites a file for the chat's owner, and a search in a job is its person's, with the passage each opens at", async () => {
    const f = await closed()
    await mirror(f.sourceId, f.fileId, [person('u1', P.editor.email)], [['u1']])
    const marker = `[kb:${f.fileId}#plan :: The plan rule]`
    // as a turn has it: a transaction that names no reader
    const cited = (who: Person) => as(undefined, (tx) => resolveCitations(tx, { userId: who.userId, projectId: project }, parseAgentChatCitations(`So it is ${marker}.`)))
    const theirs = await cited(P.editor)
    expect(theirs).toMatchObject({ citations: [{ kind: 'kb', fileId: f.fileId, title: f.name, version: 1 }] })
    expect(await cited(P.owner)).toMatchObject({ citations: [] })
    const opened = await w.call(P.editor, 'GET', `${org()}/knowledge/${f.fileId}/text?passage=${(theirs.citations[0] as unknown as { passage: string }).passage}`)
    expect([opened.status, opened.body.passage]).toMatchObject([200, { state: 'marked', quote: 'The plan rule of the kingfisher.' }])

    const found = (who: Person) => as(undefined, (tx) => createPgKnowledgeRetriever().search(tx, { viewerId: who.userId, projectId: project, query: 'kingfisher', limit: 20 }))
    expect((await found(P.editor)).find((h) => h.fileId === f.fileId)?.passage).toMatch(/^\d+$/)
    expect((await found(P.owner)).some((h) => h.fileId === f.fileId)).toBe(false)
  })

  test('a copy in a list for named people is read by who is on the list and may open it there, and by no one else', async () => {
    const f = await closed()
    await mirror(f.sourceId, f.fileId, [person('u1', P.editor.email), person('u2', P.viewer.email)], [['u1', 'u2']])
    expect(await readers(f.fileId, f.name)).toEqual(['editor', 'viewer'])
    // SCP-2: the list is for the Owner and the Viewer
    const list = Bun.randomUUIDv7()
    await w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${A}, ${project}, 'Contract', 'contract', true, ${`{${f.fileId}}`}::uuid[])`
    try {
      await w.t.admin`insert into demand_list_members (org_id, list_id, user_id) values (${A}, ${list}, ${P.owner.userId}), (${A}, ${list}, ${P.viewer.userId})`
      const [page, found] = [(who: Person) => w.call(who, 'GET', `${org()}/knowledge/${f.fileId}`), (who: Person) => w.call(who, 'GET', `${place()}/knowledge/search?q=kingfisher&limit=20`)]
      const read: string[] = []
      for (const [who, person] of Object.entries({ owner: P.owner, admin: P.admin, editor: P.editor, viewer: P.viewer })) {
        const hits = ((await found(person)).body.hits as Array<{ fileId: string }>).filter((h) => h.fileId === f.fileId).length
        const status = (await page(person)).status
        // the places of more hits (TRC-8), and the search among the files that count, which looks at both sets of files first
        const direct = await w.t.db.withOrg(A, async (tx) => {
          const more = await tx.named('test.readers.matches')`select 1 from knowledge_file_matches(to_tsquery('english', 'kingfisher'), null, null, true, ${project}::uuid, ${`{${f.fileId}}`}::uuid[], 5)`
          const counts = await tx.named('test.readers.counts')`select 1 from knowledge_search_languages(to_tsquery('english', 'kingfisher'), null, null, true, ${project}::uuid, null, 5, 20, '{withdrawn}', 'counts') where file_id = ${f.fileId}`
          return [more.length, counts.length]
        }, { userId: person.userId })
        expect([who, status === 200, ...direct]).toEqual([who, hits === 1, hits, hits])
        if (hits) read.push(who)
      }
      expect(read).toEqual(['viewer'])
    } finally {
      await w.t.admin`delete from demand_lists where id = ${list}`
    }
    expect(await readers(f.fileId, f.name)).toEqual(['editor', 'viewer'])
  })

  test('a change under a reader who may not see the file changes nothing', async () => {
    const f = await closed('Closed.md')
    const changed = await as(by(P.owner), (tx) => tx.named('test.readers.change')`update knowledge_files set name = 'Mine.md' where id = ${f.fileId}`)
    expect(changed.count).toBe(0)
    expect(await sees('platform')).toEqual(['Closed.md'])
  })
})

// ── the rules ────────────────────────────────────────────────────────────────

describe('the rule of a source', () => {
  test('is "as at the source" until somebody chooses; people are named one by one, and a change holds at once, also for files that come', async () => {
    const sourceId = await connected({ readersRule: 'source' })
    const m = new MemoryConnector().put(doc('one'))
    const { one } = await copied(sourceId, m)
    expect(KnowledgeReadersResult.parse((await w.call(P.admin, 'GET', readersOf(sourceId))).body)).toEqual({ rule: 'source', people: [] })

    const set = await w.call(P.admin, 'PUT', readersOf(sourceId), { rule: 'people', people: [P.viewer.userId, P.viewer.userId.toUpperCase()] })
    expect(set.status).toBe(200)
    expect(KnowledgeSource.parse(set.body.source)).toMatchObject({ fileCount: 0, readers: { rule: 'people', people: 1, you: 'not_chosen', all: { files: 1, closed: 0 } } })
    expect(await readers(one!, 'one.md')).toEqual(['viewer'])
    expect((await w.call(P.viewer, 'GET', `${org()}/knowledge/${one}`)).body.readers).toEqual({ rule: 'people', people: 1, shared: false })

    m.put(doc('two'))
    w.clock.now += 3_600_000
    const { two } = await copied(sourceId, m)
    expect(await readers(two!, 'two.md')).toEqual(['viewer'])

    await w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'people', people: [P.owner.userId, P.editor.userId] })
    expect(await readers(one!, 'one.md')).toEqual(['owner', 'editor'])
    expect(await readers(two!, 'two.md')).toEqual(['owner', 'editor'])
    expect((await w.call(P.owner, 'GET', readersOf(sourceId))).body).toEqual({ rule: 'people', people: [P.owner.userId, P.editor.userId].sort() })
    // two Admins at once (#1148): the one who still sees another answer is told who reads it now, and shuts nobody out unseen
    const now = { rule: 'people', people: [P.owner.userId, P.editor.userId].sort() }
    expect(await w.call(P.admin, 'PUT', readersOf(sourceId), { rule: 'people', people: [P.viewer.userId], expected: { rule: 'source', people: [] } })).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: now } } } })
    expect((await w.call(P.admin, 'PUT', readersOf(sourceId), { rule: 'everyone', confirmed: true, expected: { ...now, people: now.people.slice(0, 1) } })).status).toBe(409)
    expect((await w.call(P.admin, 'PUT', readersOf(sourceId), { ...now, expected: { ...now, people: now.people.map((id) => id.toUpperCase()).reverse() } })).status).toBe(200)

    // back: nobody has read the permissions there
    expect((await w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'source' })).body.source.readers).toMatchObject({ rule: 'source', people: null, you: 'not_read_yet', all: { files: 2, closed: 2 } })
    expect(await readers(one!, 'one.md')).toEqual([])
  })

  test('who decides about the copies is told how many are gone there, also of files they may not read', async () => {
    const sourceId = await connected({ readersRule: 'source' })
    const m = new MemoryConnector().put(doc('one')).put(doc('two')).put(doc('three'))
    await copied(sourceId, m)
    await w.call(P.admin, 'PUT', readersOf(sourceId), { rule: 'people', people: [P.viewer.userId] })
    m.remove('one', 'two')
    w.clock.now += 3_600_000
    await copied(sourceId, m)
    const seenBy = async (who: typeof P.owner) => {
      const { sources } = (await w.call(who, 'GET', `${place()}/knowledge-sources`)).body as { sources: KnowledgeSource[] }
      const { fileCount, withdrawnCount } = sources.find((s) => s.id === sourceId)!
      return { fileCount, withdrawnCount }
    }
    // the question before copies are deleted says this number, so it cannot be 0
    expect(await seenBy(P.owner)).toEqual({ fileCount: 0, withdrawnCount: 2 })
    // an Editor who may not read them learns nothing of them
    expect(await seenBy(P.editor)).toEqual({ fileCount: 0, withdrawnCount: 0 })
    expect(await seenBy(P.viewer)).toEqual({ fileCount: 3, withdrawnCount: 2 })
  })

  test('who leaves the organisation reads nothing, is not counted, and does not read again when they come back uninvited to the list', async () => {
    const leaver = await w.signIn(`leaver-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, leaver, 'admin')
    const sourceId = await connected({ readersRule: 'source' })
    await copied(sourceId, new MemoryConnector().put(doc('one')))
    await w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'people', people: [leaver.userId, P.viewer.userId] })
    expect(await sees(by(leaver))).toEqual(['one.md'])
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${leaver.userId}`
    expect((await w.call(leaver, 'GET', `${place()}/knowledge`)).status).toBe(404)
    const answer = await w.call(P.owner, 'GET', readersOf(sourceId))
    expect(answer.body).toEqual({ rule: 'people', people: [P.viewer.userId] })
    expect((await w.call(P.viewer, 'GET', `${place()}/knowledge-sources`)).body.sources[0].readers.people).toBe(1)
    // naming them now is refused, whatever else is right
    const refused = await w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'people', people: [P.viewer.userId, leaver.userId] })
    expect([refused.status, refused.body.error.details]).toEqual([400, [{ path: 'body.people.1', message: 'is not a member of this organisation' }]])
  })

  test('everyone needs a confirmation, and is in the audit log with who said so', async () => {
    const sourceId = await connected({ readersRule: 'source' })
    const { one } = await copied(sourceId, new MemoryConnector().put(doc('one')))
    for (const body of [{ rule: 'everyone' }, { rule: 'everyone', confirmed: false }, { rule: 'everyone', confirmed: 'yes' }]) {
      expect([body, (await w.call(P.admin, 'PUT', readersOf(sourceId), body)).status]).toEqual([body, 400])
    }
    expect(await readers(one!, 'one.md')).toEqual([])
    const audit = () => w.t.admin`select actor_id, target_id, details from audit_events where org_id = ${A} and action = 'specs.knowledge.source_readers_set' and target_id = ${sourceId} order by occurred_at, id` as Promise<Array<{ actor_id: string; details: Record<string, unknown> }>>
    expect(await audit()).toEqual([])
    expect((await w.call(P.admin, 'PUT', readersOf(sourceId), { rule: 'everyone', confirmed: true })).status).toBe(200)
    expect(await readers(one!, 'one.md')).toEqual(['owner', 'admin', 'editor', 'viewer'])
    // the same again is no change, whoever sends it
    expect((await w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'everyone', confirmed: true })).status).toBe(200)
    expect(await audit()).toEqual([expect.objectContaining({ actor_id: P.admin.userId, details: { project_id: project, rule: 'everyone', from: 'source', people: 0 } })])
    await w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'people', people: [P.viewer.userId] })
    await w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'people', people: [P.viewer.userId] })
    const rows = await audit()
    expect(rows.length).toBe(2)
    // how many, and nobody by name
    expect(rows[1]!.details).toEqual({ project_id: project, rule: 'people', from: 'everyone', people: 1 })
  })

  test('is for who may manage connections, and for a source of a connection', async () => {
    const sourceId = await connected({ readersRule: 'source' })
    for (const who of [P.editor, P.viewer]) {
      expect((await w.call(who, 'GET', readersOf(sourceId))).status).toBe(403)
      expect((await w.call(who, 'PUT', readersOf(sourceId), { rule: 'everyone', confirmed: true })).status).toBe(403)
    }
    expect((await w.call(null, 'GET', readersOf(sourceId))).status).toBe(401)
    const script = await connected({ kind: 'api', name: 'Script' })
    expect((await w.call(P.owner, 'GET', readersOf(script))).status).toBe(404)
    expect((await w.call(P.owner, 'PUT', readersOf(script), { rule: 'source' })).status).toBe(404)
    expect((await w.call(P.owner, 'GET', readersOf(crypto.randomUUID()))).status).toBe(404)
  })

  test('takes 1 to 500 people', async () => {
    const sourceId = await connected({ readersRule: 'source' })
    expect((await w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'people', people: [] })).status).toBe(400)
    expect((await w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'people', people: Array.from({ length: KNOWLEDGE_READERS_MAX_PEOPLE + 1 }, () => crypto.randomUUID()) })).status).toBe(400)
    const strangers = await w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'people', people: Array.from({ length: KNOWLEDGE_READERS_MAX_PEOPLE }, () => crypto.randomUUID()) })
    expect([strangers.status, strangers.body.error.details.length]).toEqual([400, 20])
    expect((await w.call(P.owner, 'GET', readersOf(sourceId))).body).toEqual({ rule: 'source', people: [] })
  })

  test('two Admins at once: one of the two holds whole', async () => {
    const sourceId = await connected({ readersRule: 'source' })
    await copied(sourceId, new MemoryConnector().put(doc('one'), doc('two')))
    const [a, b] = await Promise.all([w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'people', people: [P.viewer.userId] }), w.call(P.admin, 'PUT', readersOf(sourceId), { rule: 'everyone', confirmed: true })])
    expect([a.status, b.status]).toEqual([200, 200])
    const { rule } = (await w.call(P.owner, 'GET', readersOf(sourceId))).body
    for (const who of everybody()) expect(await sees(by(who))).toEqual(rule === 'everyone' || who === P.viewer ? ['one.md', 'two.md'] : [])
  })
})

describe('a source that is let go', () => {
  const removal = createSourceRemovalHandler()
  async function runRemovals(): Promise<void> {
    const jobs = (await w.t.admin`select id, payload from jobs where kind = ${SOURCE_REMOVE_JOB} and status = 'queued'`) as Array<{ id: string; payload: { sourceId: string } }>
    for (const job of jobs) {
      await removal(job.payload, { orgId: A, db: w.t.db, log: log.logger, now })
      await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
    }
  }

  test('its copies stay: those of who may open the original close, and those of people an Admin chose are still theirs', async () => {
    const asThere = await connected({ readersRule: 'source' })
    const { one } = await copied(asThere, new MemoryConnector().put(doc('one')))
    await mirror(asThere, one!, [person('u1', P.editor.email)], [['u1']])
    const chosen = await connected({ readersRule: 'source' })
    const { two } = await copied(chosen, new MemoryConnector().put(doc('two')))
    await w.call(P.owner, 'PUT', readersOf(chosen), { rule: 'people', people: [P.viewer.userId] })
    const open = await connected()
    const { three } = await copied(open, new MemoryConnector().put(doc('three')))
    await as(undefined, (tx) => closeMirrored(tx, [asThere, chosen, open]))
    expect(await readers(one!, 'one.md')).toEqual([])
    expect(await readers(two!, 'two.md')).toEqual(['viewer'])
    expect(await readers(three!, 'three.md')).toEqual(['owner', 'admin', 'editor', 'viewer'])
    expect((await w.call(P.owner, 'GET', `${org()}/knowledge-sources/${asThere}/closed-files`)).body.items).toEqual([{ id: one, name: 'one.md', reason: 'source_gone' }])
  })

  test('nobody can ask there any more, so "as at the source" cannot be chosen, and people can', async () => {
    const sourceId = await connected({ readersRule: 'source' })
    const { one } = await copied(sourceId, new MemoryConnector().put(doc('one')))
    await w.t.admin`update knowledge_sources set state = 'disconnected' where id = ${sourceId}`
    await w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'people', people: [P.editor.userId] })
    expect(await readers(one!, 'one.md')).toEqual(['editor'])
    const refused = await w.call(P.owner, 'PUT', readersOf(sourceId), { rule: 'source' })
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([409, 'conflict', { reason: 'source_disconnected' }])
    expect(await readers(one!, 'one.md')).toEqual(['editor'])
  })

  test('its row cannot go without its files while not everyone reads them; with them it can, and their folders go too', async () => {
    const sourceId = await connected({ readersRule: 'source' })
    await copied(sourceId, new MemoryConnector().put({ ...doc('one'), folders: ['Secret folder', 'Inner'] }))
    await w.t.admin`update knowledge_sources set state = 'disconnected' where id = ${sourceId}`
    const kept = await w.call(P.owner, 'DELETE', `${org()}/knowledge-sources/${sourceId}`)
    expect([kept.status, kept.body.error?.details]).toEqual([409, { reason: 'files_restricted' }])
    expect((await w.t.admin`select count(*)::int as n from knowledge_files where source_id = ${sourceId}`) as unknown[]).toEqual([{ n: 1 }])

    const caller = { userId: P.owner.userId }
    await as(by(P.owner), (tx) => letSourcesGo(tx, { audit: w.deps.auditSink, now: () => w.clock.now } as never, caller as never, [{ id: sourceId, projectId: project, kind: 'memory', files: 1 }], 'delete', now()))
    await runRemovals()
    expect((await w.t.admin`select count(*)::int as n from knowledge_sources where id = ${sourceId}`) as unknown[]).toEqual([{ n: 0 }])
    expect((await w.t.admin`select count(*)::int as n from knowledge_files where source_id = ${sourceId} and status <> 'deleted'`) as unknown[]).toEqual([{ n: 0 }])
    expect((await w.t.admin`select name from knowledge_folders where org_id = ${A} and name in ('Secret folder', 'Inner')`) as unknown[]).toEqual([])
  })
})

// ── folders, names, counts ───────────────────────────────────────────────────

describe('folders that a sync made', () => {
  const folders = async (who: Person) => ((await w.call(who, 'GET', `${place()}/knowledge-folders`)).body.folders as Array<{ id: string; name: string; fileCount: number; folderCount: number }>).map((f) => [f.name, f.fileCount, f.folderCount])

  test('are there for who may read a file in or below them; the counts are of what is shown', async () => {
    await w.t.admin`delete from knowledge_folders where org_id = ${A}`
    const sourceId = await connected({ readersRule: 'source' })
    const ids = await copied(sourceId, new MemoryConnector().put({ ...doc('one'), folders: ['Plans', 'Merger'] }, { ...doc('two'), folders: ['Plans', 'Moves'] }, { ...doc('three'), folders: ['Plans'] }))
    expect(await folders(P.owner)).toEqual([])
    await mirror(sourceId, ids.one!, [person('u1', P.editor.email)], [['u1']])
    await mirror(sourceId, ids.two!, [person('u1', P.editor.email), person('u2', P.viewer.email)], [['u1', 'u2']])
    expect(await folders(P.editor)).toEqual([['Plans', 0, 2], ['Merger', 1, 0], ['Moves', 1, 0]])
    expect(await folders(P.viewer)).toEqual([['Plans', 0, 1], ['Moves', 1, 0]])
    expect(await folders(P.owner)).toEqual([])

    const all = ((await w.t.admin`select id, name from knowledge_folders where org_id = ${A}`) as Array<{ id: string; name: string }>).reduce<Record<string, string>>((o, f) => ({ ...o, [f.name]: f.id }), {})
    // a file list, a rename or a move by the id of one that is hidden: as an id that never was
    for (const [method, path, body] of [
      ['PATCH', `${org()}/knowledge-folders/${all.Merger}`, { name: 'Merger 2' }],
      ['DELETE', `${org()}/knowledge-folders/${all.Merger}`, undefined],
    ] as const) {
      expect([path, (await w.call(P.owner, method, path, body)).status]).toEqual([path, 404])
    }

    // the Owner makes a folder of the hidden name: they learn nothing, and from now on it is everyone's
    const made = await w.call(P.owner, 'POST', `${place()}/knowledge-folders`, { name: 'plans' })
    expect([made.status, made.body.folder]).toMatchObject([201, { name: 'plans', fileCount: 0, folderCount: 0 }])
    expect(await folders(P.owner)).toEqual([['plans', 0, 0]])
    expect(await folders(P.editor)).toEqual([['plans', 0, 2], ['Merger', 1, 0], ['Moves', 1, 0]])
    // it looks empty, and what it holds is not for them to delete
    const refused = await w.call(P.owner, 'DELETE', `${org()}/knowledge-folders/${made.body.folder.id}`)
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([409, 'folder_not_empty', { files: 0, folders: 0 }])
  })

  test('are there for everyone where everyone reads the source, also an empty one', async () => {
    await w.t.admin`delete from knowledge_folders where org_id = ${A}`
    const m = new MemoryConnector().put({ ...doc('one'), folders: ['Plans'] })
    const sourceId = await connected()
    await copied(sourceId, m)
    expect(await folders(P.viewer)).toEqual([['Plans', 1, 0]])
    await w.t.admin`update knowledge_files set folder_id = null where source_id = ${sourceId}`
    expect(await folders(P.viewer)).toEqual([['Plans', 0, 0]])
  })
})

describe('what is taken and counted', () => {
  test('a name is taken for everyone, a new version never goes into a file somebody may not read, and the refusal says no more than that', async () => {
    const f = await closed('Merger.md')
    const upload = await w.call(P.owner, 'POST', `${place()}/knowledge`, { files: [{ name: 'Merger.md', contentType: 'text/markdown', sizeBytes: 4, sha256: '0'.repeat(64) }] })
    const note = await w.call(P.owner, 'POST', `${place()}/knowledge/notes`, { name: 'Merger.md', markdown: 'Mine' })
    for (const res of [upload, note]) expect([res.status, res.body.error.code, res.body.error.message]).toEqual([409, 'name_taken', 'A file here has this name. Use another one.'])
    const mine = await w.call(P.owner, 'POST', `${place()}/knowledge/notes`, { name: 'Mine', markdown: 'Mine' })
    expect(mine.status).toBe(201)
    const renamed = await w.call(P.owner, 'PATCH', `${org()}/knowledge/${mine.body.file.id}`, { name: 'Merger.md' })
    expect([renamed.status, renamed.body.error.message]).toEqual([409, 'A file here has this name. Use another one.'])
    expect((await w.t.admin`select current_version as version from knowledge_files where id = ${f.fileId}`) as unknown[]).toEqual([{ version: 1 }])
    // a sync goes on beside it, with a number
    const other = await connected({ readersRule: 'source' })
    await copied(other, new MemoryConnector().put(doc('m', 'Merger.md')))
    expect((await files(other)).map((x) => x.name)).toEqual(['Merger (2).md'])
  })

  test('the lists, their pages and their counts are as if the file was not there', async () => {
    const sourceId = await connected({ readersRule: 'source' })
    await sync(sourceId, { deps: depsWith([new MemoryConnector().put(...Array.from({ length: 30 }, (_, i) => doc(`d${String(i).padStart(2, '0')}`)))]), options: MANY })
    // as the conversion leaves them, without 30 of it
    await converted(sourceId)
    await w.t.admin`update jobs set status = 'done' where kind = ${SYNC_INGEST_JOB} and status = 'queued'`
    const all = (await files(sourceId)).map((f) => f.id)
    for (const id of all) await w.t.admin`insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text) values (${A}, ${id}, 1, ${project}, 0, '{}', '', 'The rule of the kingfisher.')`
    const open = await connected()
    await copied(open, new MemoryConnector().put(doc('open')))
    const access: FileAccess = await as(undefined, async (tx) => {
      const people = await storePrincipals(tx, sourceId, [person('u1', P.editor.email)])
      return readerList(tx, sourceId, [[people.get('u1')!]])
    })
    await as(undefined, (tx) => setFileAccess(tx, all, access))
    const page = async (who: Person) => (await w.call(who, 'GET', `${place()}/knowledge?limit=10`)).body as { items: Array<{ name: string }>; nextCursor: string | null }
    expect([(await page(P.editor)).items.length, (await page(P.editor)).nextCursor === null]).toEqual([10, false])
    expect([(await page(P.owner)).items.map((f) => f.name), (await page(P.owner)).nextCursor]).toEqual([['open.md'], null])
    const hits = async (who: Person) => (await w.call(who, 'GET', `${place()}/knowledge/search?q=kingfisher&limit=20`)).body.hits as unknown[]
    expect([(await hits(P.editor)).length, (await hits(P.owner)).length]).toEqual([20, 1])
  })
})
