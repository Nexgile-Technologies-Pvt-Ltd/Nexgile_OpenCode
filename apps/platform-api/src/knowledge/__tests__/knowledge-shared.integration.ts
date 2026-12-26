/**
 * SRC-8 (#911): one source for several projects, against PostgreSQL (../shared/, migration knowledge_shared_sources):
 *
 * - One library that is shared with six projects is there once, each project finds its files, and somebody of a seventh finds
 *   nothing. Taking a project out hides the files there with the next request, and the other five notice nothing.
 * - Who reads: a role on one of the projects and a place among the source's own readers (SRC-6), both. Each kind of role, an
 *   archived project, a service token, an email's attachment, a folder.
 * - Who shares and who asks: the organisation's Owners and Admins, and the Admins of a project; what each is refused.
 * - Two connections of one kind whose files have the same names and the same ids keep them apart in the list, in the search
 *   and in what an agent reads.
 * - What was written from a file of a source that is not shared any more: a link, a mention and a source of a requirement stay,
 *   say so without its name, and are back when it is shared again.
 * ./knowledge-access.integration.ts asks every route and tool about a shared source. Run by `bun run test:platform` with
 * TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { KNOWLEDGE_SOURCE_PROJECTS_MAX, KnowledgeSourceAskList, KnowledgeSourceList, KnowledgeSourceSharing, KnowledgeSourceSharingResult } from '@nexgile/platform-client'
import { addMember, BASE, type Person } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { startCollab, type CollabService } from '../../specs/collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember } from '../../specs/store.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { INGEST_JOB, SYNC_INGEST_JOB } from '../queue.ts'
import { readerList, setFileAccess, storePrincipals } from '../readers/store.ts'
import { MemoryConnector } from './memory-connector.ts'
import { A, B, clearSources, connected, connection, depsWith, files, log, now, openSyncWorld, P, project, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const at = (projectId: string) => `${org()}/spec-projects/${projectId}`
const projectsOf = (sourceId: string, orgId = A) => `${org(orgId)}/knowledge-sources/${sourceId}/projects`

/** Six projects that share a library and a seventh, each private and with one person of its own, who is nobody in the others. */
const team: Array<{ id: string; key: string; name: string; person: Person }> = []
let collab: CollabService | undefined
/** The Admin of the first project, who is an Editor in the organisation. */
let lead: Person
const seventh = () => team[6]!

beforeAll(async () => {
  await openSyncWorld('shared')
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  for (let i = 0; i < 7; i++) {
    const person = await w.signIn(`team-${i}@a.test`)
    await addMember(w, A, person, 'viewer')
    const key = `TEAM${'ABCDEFG'[i]}`
    const id = await newProject(`Team ${i + 1}`, key)
    await member(id, person, 'viewer')
    team.push({ id, key, name: `Team ${i + 1}`, person })
  }
  lead = await w.signIn('lead@a.test')
  await addMember(w, A, lead, 'editor')
  await member(team[0]!.id, lead, 'admin')
}, 180_000)
afterAll(async () => {
  await collab?.close()
  await w?.close()
})
beforeEach(async () => {
  w.clock.now += 3_601_000
  await clearSources()
  await w.t.admin`delete from knowledge_source_asks`
  await w.t.admin`delete from notifications where org_id = ${A}`
})

// ── helpers ──────────────────────────────────────────────────────────────────

const sctx = () => ({ audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, projectsPerOrg: 1000 }, now: () => w.clock.now })
const owner = () => ({ userId: P.owner.userId, source: 'person' as const })
const newProject = (name: string, key: string, visibility: 'private' | 'organisation' = 'private') =>
  w.t.db.withOrg(A, async (tx) => (await createProject(tx, sctx(), owner(), { name, key, description: 'SRC-8', visibility })).id, { userId: P.owner.userId })
const member = (projectId: string, person: Person, role: 'admin' | 'editor' | 'commenter' | 'viewer') => w.t.db.withOrg(A, (tx) => putMember(tx, sctx(), owner(), projectId, person.userId, role), { userId: P.owner.userId })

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

/** A source of the organisation's own files with these originals copied and converted; their ids by their ids there. */
async function library(docs: Array<ReturnType<typeof doc> & { folders?: string[] }>, opts: Parameters<typeof connected>[0] = {}): Promise<{ id: string; file: Record<string, string> }> {
  const id = await connected({ projectId: null, ...opts })
  await sync(id, { deps: depsWith([new MemoryConnector(opts.kind).put(...docs)]) })
  await convert()
  return { id, file: Object.fromEntries((await files(id)).map((f) => [f.external_id, f.id])) }
}

async function share(sourceId: string, body: object, person = P.owner) {
  const res = await w.call(person, 'PATCH', projectsOf(sourceId), body)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return KnowledgeSourceSharingResult.parse(res.body)
}

/** What a person finds in a project, by the ids of the files. */
async function finds(person: Person, projectId: string, q = 'kingfisher'): Promise<string[]> {
  const res = await w.call(person, 'GET', `${at(projectId)}/knowledge/search?q=${q}&limit=20`)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return (res.body.hits as Array<{ fileId: string }>).map((h) => h.fileId).sort()
}
const opens = async (person: Person, fileId: string) => (await w.call(person, 'GET', `${org()}/knowledge/${fileId}`)).status
const audited = async () => (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.knowledge.source_shared' order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>

// ── sharing ──────────────────────────────────────────────────────────────────

describe('one library for six projects', () => {
  test('is stored once, and each project finds its files', async () => {
    const lib = await library([doc('travel'), doc('leave')])
    const before = await stored(lib.id)
    const { source, sharing } = await share(lib.id, { only: true, add: team.slice(0, 6).map((p) => p.id) })
    expect([source.shared, source.sharedWith, sharing.only, sharing.projects.map((p) => p.key)]).toEqual([true, 6, true, team.slice(0, 6).map((p) => p.key)])
    const both = Object.values(lib.file).sort()
    for (const p of team.slice(0, 6)) {
      expect([p.key, await finds(p.person, p.id)]).toEqual([p.key, both])
      expect(await opens(p.person, lib.file.travel!)).toBe(200)
      const list = KnowledgeSourceList.parse((await w.call(p.person, 'GET', `${at(p.id)}/knowledge-sources`)).body)
      expect([list.sources, list.shared.map((s) => [s.id, s.fileCount])]).toEqual([[], [[lib.id, 2]]])
      const page = await w.call(p.person, 'GET', `${at(p.id)}/knowledge?sourceId=${lib.id}`)
      expect((page.body.items as Array<{ name: string }>).map((f) => f.name)).toEqual(['leave.md', 'travel.md'])
    }
    // nothing was copied, read or indexed for it
    expect(await stored(lib.id)).toEqual(before)
    expect(before).toEqual({ files: 2, versions: 2, objects: 2, chunks: 2 })
  })

  test('is not there for somebody of a seventh', async () => {
    const lib = await library([doc('travel')])
    await share(lib.id, { only: true, add: team.slice(0, 6).map((p) => p.id) })
    const { person, id } = seventh()
    const nowhere = crypto.randomUUID()
    expect(await finds(person, id)).toEqual([])
    for (const path of ['', '/text', '/versions/1/download', '/versions/1/preview', '/quotes?q=travel', '/pictures']) {
      const [here, unknown] = [await w.call(person, 'GET', `${org()}/knowledge/${lib.file.travel}${path}`), await w.call(person, 'GET', `${org()}/knowledge/${nowhere}${path}`)]
      expect([path, here.status, here.body.error?.code]).toEqual([path, 404, unknown.body.error?.code])
    }
    expect((await w.call(person, 'GET', `${org()}/knowledge`)).body.items).toEqual([])
    expect((await w.call(person, 'GET', `${org()}/knowledge?sourceId=${lib.id}`)).body.items).toEqual([])
    expect((await w.call(person, 'GET', `${at(id)}/knowledge?sourceId=${lib.id}`)).body.items).toEqual([])
    expect((await w.call(person, 'GET', `${org()}/knowledge-sources`)).body.sources).toEqual([])
    expect((await w.call(person, 'GET', `${at(id)}/knowledge-sources`)).body).toEqual({ sources: [], shared: [], ask: null })
    // an address of another project gives them no way to it either
    expect((await w.call(person, 'GET', `${at(team[0]!.id)}/knowledge?sourceId=${lib.id}`)).status).toBe(404)
  })

  test('who has a role on two projects reads it, and finds it only in the one it is shared with', async () => {
    const lib = await library([doc('travel')])
    await share(lib.id, { only: true, add: [team[0]!.id] })
    await member(seventh().id, lead, 'editor')
    expect(await opens(lead, lib.file.travel!)).toBe(200)
    expect([await finds(lead, team[0]!.id), await finds(lead, seventh().id)]).toEqual([[lib.file.travel!], []])
    // so does the Owner, who reads every one
    expect([await opens(P.owner, lib.file.travel!), await finds(P.owner, team[0]!.id), await finds(P.owner, seventh().id)]).toEqual([200, [lib.file.travel!], []])
    expect((await w.call(P.owner, 'GET', `${at(seventh().id)}/knowledge?sourceId=${lib.id}`)).body.items).toEqual([])
    // a list to choose the organisation's files from, for a project: only those that count there, and only for who can open it
    const everyones = await library([doc('rules')], { name: 'Everyone' })
    const chosenFor = async (person: Person, query: string) => ((await w.call(person, 'GET', `${org()}/knowledge${query}`)).body.items as Array<{ name: string }>).map((f) => f.name)
    expect(await chosenFor(lead, '')).toEqual(['rules.md', 'travel.md'])
    expect([await chosenFor(lead, `?inProject=${team[0]!.id}`), await chosenFor(lead, `?inProject=${seventh().id}`)]).toEqual([['rules.md', 'travel.md'], ['rules.md']])
    // for a list of the organisation, which every project may use: none of a source that some have and others not
    expect([await chosenFor(lead, '?inProject=every'), await chosenFor(P.owner, '?inProject=every')]).toEqual([['rules.md'], ['rules.md']])
    expect(Object.keys(everyones.file)).toEqual(['rules'])
    expect((await w.call(lead, 'GET', `${org()}/knowledge?inProject=${team[1]!.id}`)).status).toBe(404)
  })

  test('the agent that works in another project of its person does not list, open or find it there', async () => {
    const lib = await library([{ ...doc('travel', 'Travel.md'), folders: ['Circulars'] }])
    await share(lib.id, { only: true, add: [team[0]!.id] })
    await member(seventh().id, lead, 'editor')
    const [here, there] = [team[0]!.id, seventh().id]
    const listed = async (projectId: string) => {
      const said = await tool(lead, projectId, 'list_knowledge_folders', {})
      return [said.includes('Circulars'), said.includes('Travel.md')]
    }
    expect([await listed(here), await listed(there)]).toEqual([[true, true], [false, false]])
    // asked for a project's own files, the agent is told how many of the organisation count there too
    const beside = async (at: (typeof team)[number]) => Number(/(\d+) files? of the organisation counts? in \w+ too: call list_knowledge_folders without project/.exec(await tool(lead, at.id, 'list_knowledge_folders', { project: at.key }))?.[1] ?? 0)
    expect((await beside(team[0]!)) - (await beside(seventh()))).toBe(1)
    const fileId = lib.file.travel!
    for (const name of ['read_knowledge_file', 'read_knowledge_outline', 'view_knowledge_image']) expect([name, await tool(lead, there, name, { fileId }, true)]).toEqual([name, expect.stringContaining('was not found')])
    expect(await tool(lead, here, 'read_knowledge_file', { fileId })).toContain('kingfisher')
    expect(await tool(lead, there, 'search_knowledge', { query: 'kingfisher' })).toContain('No knowledge file')
  })

  test('taking one out hides the files there with the next request, and the other five notice nothing', async () => {
    const lib = await library([doc('travel'), doc('leave')])
    await share(lib.id, { only: true, add: team.slice(0, 6).map((p) => p.id) })
    const five = team.slice(0, 6).filter((_, i) => i !== 2)
    const answers = async () =>
      Promise.all(
        five.flatMap((p) => [`${at(p.id)}/knowledge/search?q=kingfisher&limit=20`, `${at(p.id)}/knowledge-sources`, `${at(p.id)}/knowledge?sourceId=${lib.id}`, `${org()}/knowledge/${lib.file.travel}`].map(async (path) => (await w.call(p.person, 'GET', path)).text)),
      )
    const before = await answers()
    const out = team[2]!
    expect(await finds(out.person, out.id)).toHaveLength(2)
    const { sharing } = await share(lib.id, { remove: [out.id] })
    expect(sharing.projects.map((p) => p.key)).toEqual(five.map((p) => p.key))
    expect([await finds(out.person, out.id), await opens(out.person, lib.file.travel!), await opens(out.person, lib.file.leave!)]).toEqual([[], 404, 404])
    expect((await w.call(out.person, 'GET', `${at(out.id)}/knowledge-sources`)).body.shared).toEqual([])
    expect(await answers()).toEqual(before)
  })

  test('a file that comes later is there for the same projects', async () => {
    const id = await connected({ projectId: null })
    const m = new MemoryConnector().put(doc('travel'))
    await sync(id, { deps: depsWith([m]) })
    await share(id, { only: true, add: [team[0]!.id] })
    m.put(doc('later'))
    await sync(id, { deps: depsWith([m]) })
    await convert()
    expect([(await finds(team[0]!.person, team[0]!.id)).length, await finds(seventh().person, seventh().id)]).toEqual([2, []])
  })
})

const stored = async (sourceId: string) =>
  ((await w.t.admin`
    select count(*)::int as files, (select count(*)::int from knowledge_versions v join knowledge_files g on g.id = v.file_id where g.source_id = ${sourceId}) as versions,
      (select count(distinct v.object_id)::int from knowledge_versions v join knowledge_files g on g.id = v.file_id where g.source_id = ${sourceId}) as objects,
      (select count(*)::int from knowledge_chunks c join knowledge_files g on g.id = c.file_id where g.source_id = ${sourceId}) as chunks
    from knowledge_files where source_id = ${sourceId} and status <> 'deleted'`) as Array<Record<string, number>>)[0]!

// ── who reads ────────────────────────────────────────────────────────────────

describe('who reads a shared source', () => {
  test('a role on one of its projects and a place among its own readers, both', async () => {
    const lib = await library([doc('travel')], { readersRule: 'source' })
    await share(lib.id, { only: true, add: [team[0]!.id] })
    await w.t.db.withOrg(A, async (tx) => {
      const people = await storePrincipals(tx, lib.id, [
        { kind: 'person', externalId: 'u0', address: team[0]!.person.email, signIn: null },
        { kind: 'person', externalId: 'u6', address: seventh().person.email, signIn: null },
      ])
      await setFileAccess(tx, [lib.file.travel!], await readerList(tx, lib.id, [[...people.values()]]))
    })
    // the seventh may open it there and has no role here; the lead has a role here and may not open it there
    expect(await Promise.all([team[0]!.person, seventh().person, lead, P.owner].map((p) => opens(p, lib.file.travel!)))).toEqual([200, 404, 404, 404])
    expect([await finds(team[0]!.person, team[0]!.id), await finds(lead, team[0]!.id), await finds(P.owner, team[0]!.id)]).toEqual([[lib.file.travel!], [], []])
  })

  test('each role of a project, the Owners and Admins, and nobody else', async () => {
    const lib = await library([doc('travel')])
    const p = await newProject('Roles', 'ROLES')
    await share(lib.id, { only: true, add: [p] })
    const [person] = [seventh().person]
    for (const role of ['viewer', 'commenter', 'editor', 'admin'] as const) {
      await member(p, person, role)
      expect([role, await opens(person, lib.file.travel!), await finds(person, p)]).toEqual([role, 200, [lib.file.travel!]])
    }
    await w.t.admin`delete from spec_project_members where project_id = ${p} and user_id = ${person.userId}`
    expect(await opens(person, lib.file.travel!)).toBe(404)
    expect(await Promise.all([P.owner, P.admin, P.editor, P.viewer, P.outsider].map((q) => opens(q, lib.file.travel!)))).toEqual([200, 200, 404, 404, 404])
  })

  test('everybody in the organisation, by a project that all of it reads; an archived project gives nobody anything', async () => {
    const lib = await library([doc('travel')])
    const p = await newProject('Everybody', 'EVERY', 'organisation')
    await share(lib.id, { only: true, add: [p] })
    expect(await Promise.all([P.editor, P.viewer, seventh().person, P.outsider].map((q) => opens(q, lib.file.travel!)))).toEqual([200, 200, 200, 404])
    await w.t.admin`update spec_projects set archived_at = now() where id = ${p}`
    expect(await Promise.all([P.editor, P.viewer, P.owner].map((q) => opens(q, lib.file.travel!)))).toEqual([404, 404, 200])
    expect(KnowledgeSourceSharing.parse((await w.call(P.owner, 'GET', projectsOf(lib.id))).body).projects).toMatchObject([{ key: 'EVERY', archived: true }])
    expect((await w.call(P.owner, 'PATCH', projectsOf(lib.id), { add: [p] })).status).toBe(400)
  })

  test('a service token reads what is shared with a project that everybody reads, and nothing else', async () => {
    const lib = await library([doc('travel')])
    await share(lib.id, { only: true, add: [team[0]!.id] })
    const { token } = await w.t.db.withOrg(A, (tx) =>
      insertToken(tx, { kind: 'service', userId: null, name: 'script', scopes: ['knowledge:read', 'knowledge:write'], serviceRole: 'admin', createdBy: P.owner.userId, createdAt: now(), expiresAt: new Date(w.clock.now + 300 * 86_400_000) }),
    )
    const byToken = async (path: string) => w.call(null, 'GET', path, undefined, { authorization: `Bearer ${token}` })
    expect([(await byToken(`${org()}/knowledge/${lib.file.travel}`)).status, (await byToken(`${org()}/knowledge`)).body.items, (await byToken(`${org()}/knowledge-sources`)).body.sources]).toEqual([404, [], []])
    const p = await newProject('Open', 'OPEN', 'organisation')
    await share(lib.id, { add: [p] })
    expect((await byToken(`${org()}/knowledge/${lib.file.travel}`)).status).toBe(200)
  })

  test('a query that says no reader gets nothing of it, and the jobs of the server get all', async () => {
    const lib = await library([doc('travel')])
    await share(lib.id, { only: true, add: [team[0]!.id] })
    const count = async (files?: 'nobody' | 'platform') =>
      w.t.db.withOrg(A, async (tx) => Number((await tx.named('test.shared.count')<{ n: number }>`select count(*)::int as n from knowledge_files where org_id = ${tx.orgId} and source_id = ${lib.id}`)[0]!.n), files ? { files } : {})
    expect([await count(), await count('nobody'), await count('platform')]).toEqual([0, 0, 1])
  })

  test('the file that came with an email goes where the email goes, and a folder of such files has no name for the others', async () => {
    const lib = await library([doc('travel')])
    const attached = await library([doc('annex')])
    const folder = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_folders (id, org_id, project_id, name, created_by) values (${folder}, ${A}, null, 'Kingfisher board', null)`
    await w.t.admin`update knowledge_files set source_id = null, external_id = null, source_state = null, source_url = null, attached_to = ${lib.file.travel}, folder_id = ${folder} where id = ${attached.file.annex}`
    await w.t.admin`update knowledge_files set folder_id = ${folder} where id = ${lib.file.travel}`
    await share(lib.id, { only: true, add: [team[0]!.id] })
    expect([await opens(team[0]!.person, attached.file.annex!), await opens(seventh().person, attached.file.annex!)]).toEqual([200, 404])
    expect([(await finds(team[0]!.person, team[0]!.id)).length, await finds(P.owner, seventh().id)]).toEqual([2, []])
    // the Owner may open it, and names it nowhere but in the project it is shared with
    const linked = async (projectId: string) => {
      const item = (await w.call(P.owner, 'POST', `${at(projectId)}/work-items`, { title: 'Board' })).body.key as string
      return (await w.call(P.owner, 'POST', `${org()}/work-items/${item}/knowledge-links`, { fileId: attached.file.annex })).status
    }
    expect([await opens(P.owner, attached.file.annex!), await linked(team[0]!.id), await linked(seventh().id)]).toEqual([200, 201, 400])
    const folders = async (p: Person) => ((await w.call(p, 'GET', `${org()}/knowledge-folders`)).body.folders as Array<{ id: string }>).some((f) => f.id === folder)
    expect([await folders(team[0]!.person), await folders(seventh().person)]).toEqual([true, false])
  })
})

test('REG-2: a file of a shared source counts instead of a file of a project only where it is shared', async () => {
  const lib = await library([doc('travel')])
  const [here, there] = [await library([doc('old-here')], { projectId: team[0]!.id }), await library([doc('old-there')], { projectId: seventh().id })]
  await w.t.admin`update knowledge_files set superseded_by = ${lib.file.travel!}, superseded_at = now() where id in (${here.file['old-here']!}, ${there.file['old-there']!})`
  await share(lib.id, { only: true, add: [team[0]!.id] })
  const replacedBy = async (projectId: string) => ((await w.call(P.owner, 'GET', `${at(projectId)}/knowledge/search?q=kingfisher&limit=20`)).body.hits as Array<{ name: string; replacedBy?: { name: string } }>).filter((h) => h.name.startsWith('old-')).map((h) => [h.name, h.replacedBy?.name])
  expect([await replacedBy(team[0]!.id), await replacedBy(seventh().id)]).toEqual([[['old-here.md', 'travel.md']], [['old-there.md', undefined]]])
  const file = async (id: string) => (await w.call(P.owner, 'GET', `${org()}/knowledge/${id}`)).body.file.replacedBy?.name ?? null
  expect([await file(here.file['old-here']!), await file(there.file['old-there']!)]).toEqual(['travel.md', null])
})

// ── who shares ───────────────────────────────────────────────────────────────

describe('sharing', () => {
  test('is for Owners and Admins of the organisation', async () => {
    const lib = await library([doc('travel')])
    const body = { only: true, add: [team[0]!.id] }
    for (const [who, person, status] of [
      ['an Editor', P.editor, 403],
      ['a Viewer', P.viewer, 403],
      ['the Admin of a project', lead, 403],
      ['somebody else', P.outsider, 404],
      ['nobody', null, 401],
    ] as const) {
      expect([who, (await w.call(person, 'PATCH', projectsOf(lib.id), body)).status, (await w.call(person, 'GET', projectsOf(lib.id))).status]).toEqual([who, status, status])
    }
    expect((await w.call(P.outsider, 'GET', projectsOf(lib.id, B))).status).toBe(404)
    await share(lib.id, body, P.admin)
    // the number of projects is for them too
    const seen = async (p: Person) => ((await w.call(p, 'GET', `${org()}/knowledge-sources`)).body.sources as Array<{ id: string; sharedWith: number | null; shared: boolean }>).find((s) => s.id === lib.id)
    expect([(await seen(P.admin))?.sharedWith, (await seen(team[0]!.person))?.sharedWith, (await seen(team[0]!.person))?.shared]).toEqual([1, null, true])
  })

  test('says what changes: twice is once, and two at a time do not undo each other', async () => {
    const lib = await library([doc('travel')])
    const n = (await audited()).length
    await share(lib.id, { only: true })
    expect((await audited()).at(-1)!.details).toEqual({ only: true, was: false, added: [], removed: [], projects: 0 })
    await Promise.all(team.slice(0, 5).map((p) => share(lib.id, { add: [p.id, team[5]!.id] })))
    const { sharing } = await share(lib.id, { only: true, add: [team[0]!.id.toUpperCase(), team[0]!.id], remove: [seventh().id] })
    expect(sharing.projects.map((p) => p.key)).toEqual(team.slice(0, 6).map((p) => p.key))
    const rows = (await audited()).slice(n)
    expect(rows).toHaveLength(6)
    // five were written at one time, in whatever order
    for (const r of rows.slice(1)) expect(r.details).toMatchObject({ only: true, was: true, removed: [] })
    expect(Math.max(...rows.map((r) => r.details.projects as number))).toBe(6)
    expect(rows.flatMap((r) => r.details.added as string[]).sort()).toEqual(team.slice(0, 6).map((p) => p.id).sort())
    expect(JSON.stringify(rows)).not.toContain('Team 1')
  })

  test('with nobody closes it for all but Owners and Admins; with everyone opens it again and forgets the projects', async () => {
    const lib = await library([doc('travel')])
    expect(await opens(P.viewer, lib.file.travel!)).toBe(200)
    await share(lib.id, { only: true })
    expect([await opens(P.viewer, lib.file.travel!), await opens(P.admin, lib.file.travel!)]).toEqual([404, 200])
    await share(lib.id, { add: [team[0]!.id] })
    const { source, sharing } = await share(lib.id, { only: false })
    expect([source.shared, source.sharedWith, sharing]).toEqual([false, null, { only: false, projects: [] }])
    expect([await opens(P.viewer, lib.file.travel!), await finds(seventh().person, seventh().id)]).toEqual([200, [lib.file.travel!]])
    expect((await share(lib.id, { only: true })).sharing.projects).toEqual([])
  })

  test('refuses what it cannot be: a script’s source, one of a project, one being removed, one that is only counted', async () => {
    const reason = async (sourceId: string) => {
      const res = await w.call(P.owner, 'PATCH', projectsOf(sourceId), { only: true })
      return [res.status, res.body.error?.details?.reason]
    }
    const script = await connected({ projectId: null, kind: 'api' })
    const ofProject = await connected()
    const removing = await connected({ projectId: null })
    const counted = await connected({ projectId: null })
    await w.t.admin`update knowledge_sources set state = 'removing' where id = ${removing}`
    await w.t.admin`update knowledge_sources set state = 'preview' where id = ${counted}`
    expect([await reason(script), await reason(ofProject), await reason(removing), await reason(counted)]).toEqual([
      [409, 'source_of_script'],
      [409, 'source_of_project'],
      [409, 'source_removed'],
      [409, 'source_not_started'],
    ])
    expect((await w.call(P.owner, 'PATCH', projectsOf(crypto.randomUUID()), { only: true })).status).toBe(404)
    // the database refuses the first two as well
    await expect(w.t.admin`update knowledge_sources set shared = true where id = ${script}`.then(() => 'done')).rejects.toThrow(/shared_place/)
    await expect(w.t.admin`update knowledge_sources set shared = true where id = ${ofProject}`.then(() => 'done')).rejects.toThrow(/shared_place/)
  })

  test('refuses projects that are not there, and bodies that contradict themselves', async () => {
    const lib = await library([doc('travel')])
    const change = (body: unknown) => w.call(P.owner, 'PATCH', projectsOf(lib.id), body)
    expect((await change({ add: [team[0]!.id] })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'open_to_everyone' } })
    const other = await w.t.db.withOrg(B, (tx) => createProject(tx, sctx(), { userId: P.outsider.userId, source: 'person' }, { name: 'Other', key: 'OTHER', description: 'SRC-8', visibility: 'private' }), { userId: P.outsider.userId })
    const unknown = await change({ only: true, add: [team[0]!.id, crypto.randomUUID(), other.id] })
    expect([unknown.status, unknown.body.error.details]).toEqual([400, [1, 2].map((i) => ({ path: `body.add.${i}`, message: 'is not a project of this organisation' }))])
    expect((await w.call(P.owner, 'GET', projectsOf(lib.id))).body).toEqual({ only: false, projects: [] })
    for (const body of [{}, { only: false, add: [team[0]!.id] }, { only: true, add: [team[0]!.id], remove: [team[0]!.id.toUpperCase()] }, { add: ['no-id'] }, { only: true, projects: [] }]) expect([body, (await change(body)).status]).toEqual([body, 400])
  })

  test(`with ${KNOWLEDGE_SOURCE_PROJECTS_MAX} projects at most`, async () => {
    const lib = await library([doc('travel')])
    await share(lib.id, { only: true })
    await w.t.admin`
      with made as (insert into spec_projects (id, org_id, key, name, visibility, created_by)
        select gen_random_uuid(), ${A}, 'Z' || upper(substr(translate(md5(i::text), '0123456789', 'ghijklmnop'), 1, 5)), 'Filled ' || i, 'private', ${P.owner.userId} from generate_series(1, ${KNOWLEDGE_SOURCE_PROJECTS_MAX - 1}) i returning id),
        owners as (insert into spec_project_members (org_id, project_id, user_id, role) select ${A}, id, ${P.owner.userId}, 'owner' from made)
      insert into knowledge_source_projects (org_id, source_id, project_id) select ${A}, ${lib.id}, id from made`
    await share(lib.id, { add: [team[0]!.id] })
    const over = await w.call(P.owner, 'PATCH', projectsOf(lib.id), { add: [team[1]!.id] })
    expect([over.status, over.body.error.details, over.body.error.message.includes('200')]).toEqual([422, { limit: 'knowledge_source_projects', max: 200 }, true])
    // one out, one in
    expect((await share(lib.id, { add: [team[1]!.id], remove: [team[0]!.id] })).sharing.projects).toHaveLength(200)
    await w.t.admin`delete from spec_projects where org_id = ${A} and name like 'Filled %'`
    expect((await w.call(P.owner, 'GET', projectsOf(lib.id))).body.projects.map((p: { key: string }) => p.key)).toEqual(['TEAMB'])
  })

  test('is off with its switch, and what is shared stays shared with the same projects', async () => {
    const lib = await library([doc('travel')])
    await share(lib.id, { only: true, add: [team[0]!.id] })
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_shared_sources', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags } })
    try {
      const refused = await off.call(P.owner, 'PATCH', projectsOf(lib.id), { only: false })
      expect([refused.status, refused.body.error.code]).toEqual([403, 'feature_disabled'])
      expect((await off.call(lead, 'PUT', `${at(team[0]!.id)}/knowledge-source-ask`, { note: 'x' })).body.error.code).toBe('feature_disabled')
      expect((await off.call(P.owner, 'GET', projectsOf(lib.id))).status).toBe(200)
      expect([(await off.call(team[0]!.person, 'GET', `${org()}/knowledge/${lib.file.travel}`)).status, (await off.call(seventh().person, 'GET', `${org()}/knowledge/${lib.file.travel}`)).status]).toEqual([200, 404])
    } finally {
      await flags.stop?.()
    }
  })
})

// ── two of one kind ──────────────────────────────────────────────────────────

describe('two connections of one kind', () => {
  test('whose tenants were entered by their IDs are named by the address of their first site, and by the ID while there is none', async () => {
    const tenant = '5dc8a8f7-5e45-4c47-ab76-5d4b01ea3e2e'
    const places = (host: string) => [{ id: `${host},1,2`, ref: `https://${host}/sites/handbook`, name: 'Handbook', access: 'read' }]
    const configs = { North: { tenant, places: places('north.sharepoint.com') }, South: { tenant: 'south.example.test', places: places('south.sharepoint.com') }, West: { tenant }, East: { tenant, places: [{ id: 'fake', ref: 'East', name: 'East' }] } }
    for (const [name, config] of Object.entries(configs)) {
      const made = await library([doc('policy', 'Travel policy.md', '# Travel')], { kind: 'sharepoint', name, connectionId: await connection(config) })
      await share(made.id, { only: true, add: [team[2]!.id] })
    }
    const shared = (await w.call(team[2]!.person, 'GET', `${at(team[2]!.id)}/knowledge-sources`)).body.shared as Array<{ name: string; connectionAt: string }>
    expect(Object.fromEntries(shared.map((s) => [s.name, s.connectionAt]))).toEqual({ North: 'north.sharepoint.com', South: 'south.example.test', West: tenant, East: tenant })
  })

  test('whose files have the same names and the same ids keep them apart, in the list, in the search and for an agent', async () => {
    const north = await library([doc('policy', 'Travel policy.md', '# Travel\n\nThe kingfisher flies first class.')], { kind: 'sharepoint', name: 'Policies', connectionId: await connection({ tenant: 'north.example.test' }) })
    const south = await library([doc('policy', 'Travel policy.md', '# Travel\n\nThe kingfisher takes the train.')], { kind: 'sharepoint', name: 'Handbook', connectionId: await connection({ tenant: 'south.example.test' }) })
    await w.t.admin`update knowledge_connections set name = 'North SharePoint' where id = (select connection_id from knowledge_sources where id = ${north.id})`
    await w.t.admin`update knowledge_connections set name = 'South SharePoint' where id = (select connection_id from knowledge_sources where id = ${south.id})`
    await share(north.id, { only: true, add: [team[0]!.id, team[1]!.id] })
    await share(south.id, { only: true, add: [team[0]!.id] })
    const { id, person } = team[0]!

    const list = (await w.call(person, 'GET', `${org()}/knowledge`)).body.items as Array<{ id: string; name: string; source: Record<string, unknown> }>
    const row = (fileId: string) => list.find((f) => f.id === fileId)!
    expect(list).toHaveLength(2)
    expect(row(north.file.policy!).source).toMatchObject({ name: 'Policies', externalId: 'policy', connectionName: 'North SharePoint', connectionAt: 'north.example.test' })
    expect(row(south.file.policy!).source).toMatchObject({ name: 'Handbook', externalId: 'policy', connectionName: 'South SharePoint', connectionAt: 'south.example.test' })
    const shared = (await w.call(person, 'GET', `${at(id)}/knowledge-sources`)).body.shared as Array<Record<string, unknown>>
    expect(shared.map((s) => [s.name, s.connectionName, s.connectionAt])).toEqual([
      ['Handbook', 'South SharePoint', 'south.example.test'],
      ['Policies', 'North SharePoint', 'north.example.test'],
    ])

    const hits = (await w.call(person, 'GET', `${at(id)}/knowledge/search?q=kingfisher`)).body.hits as Array<{ fileId: string; snippet: string; sourceConnection: string }>
    expect(hits.map((h) => [h.fileId === north.file.policy ? 'north' : 'south', h.sourceConnection, h.snippet.includes('first class')]).sort()).toEqual([
      ['north', 'North SharePoint (north.example.test)', true],
      ['south', 'South SharePoint (south.example.test)', false],
    ])
    // the second project has the first alone
    expect(await finds(team[1]!.person, team[1]!.id)).toEqual([north.file.policy!])

    const said = await tool(person, id, 'search_knowledge', { organisation: await slug(), project: team[0]!.key, query: 'kingfisher' })
    for (const [name, line, words] of [
      ['Policies', 'of the connection North SharePoint (north.example.test)', 'flies first class'],
      ['Handbook', 'of the connection South SharePoint (south.example.test)', 'takes the train'],
    ]) {
      const part = said.split('- **').find((x) => x.includes(words!))!
      expect([name, part.includes(`A copy from the source ${name} ${line}.`)]).toEqual([name, true])
    }
    const read = await tool(person, id, 'read_knowledge_file', { organisation: await slug(), fileId: south.file.policy })
    expect([read.includes('of the connection South SharePoint (south.example.test)'), read.includes('takes the train'), read.includes('North')]).toEqual([true, true, false])
  })

  test('a sync of one leaves the file of the other with the same id alone', async () => {
    const m = [new MemoryConnector().put(doc('policy', 'Travel policy.md')), new MemoryConnector().put(doc('policy', 'Travel policy.md'))]
    const ids = [await connected({ projectId: null }), await connected({ projectId: null })]
    for (const i of [0, 1]) await sync(ids[i]!, { deps: depsWith([m[i]!]) })
    m[0]!.remove('policy')
    await sync(ids[0]!, { deps: depsWith([m[0]!]) }, { full: true })
    expect([(await files(ids[0]!)).map((f) => f.source_state), (await files(ids[1]!)).map((f) => [f.source_state, f.version])]).toEqual([['withdrawn'], [['current', 1]]])
  })
})

const slug = async () => ((await w.t.admin`select slug from organizations where id = ${A}`) as Array<{ slug: string }>)[0]!.slug

/** What a tool says in an answer of the person's own chat of the project. */
async function tool(person: Person, projectId: string, name: string, args: Record<string, unknown>, refused = false): Promise<string> {
  await ensureInternalAgentClient(w.t.db)
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${person.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd, skill_reads) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5,
    (select coalesce(jsonb_object_agg(d.id, d.revision), '{}'::jsonb) from spec_documents d where d.project_id = ${projectId} and d.kind = 'skill' and d.deleted_at is null))`
  const { accessToken } = await issueInternalAgentToken(w.t.db, { userId: person.userId, orgId: A, projectId, scopes: ['specs:read'], ttlSeconds: 900, now: now(), turn: { chatId, messageId } })
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
  try {
    const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text?: string }> }
    const text = res.content.map((c) => c.text ?? '').join('\n')
    expect([name, res.isError ?? false, res.isError && !refused ? text : '']).toEqual([name, refused, ''])
    return text
  } finally {
    await client.close()
  }
}

// ── what was written from it ─────────────────────────────────────────────────

describe('what rests on a file that is not shared with the project any more', () => {
  test('stays, says so without the name, and is back when it is shared again', async () => {
    const lib = await library([doc('travel', 'Kingfisher rules.md')])
    const file = lib.file.travel!
    const { id } = team[0]!
    await share(lib.id, { only: true, add: [id] })
    await member(id, lead, 'admin')
    const spec = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx(), { userId: lead.userId, source: 'person' }, id, { name: 'Trips', type: 'feature', markdown: { requirements: '# Requirements Document\n\n## Requirement 1: Trips\n\n### Acceptance Criteria\n\n1. WHEN a trip starts THE SYSTEM SHALL write it down\n' } }), { userId: lead.userId })
    const document = spec.documents.find((d) => d.kind === 'requirements')!.id
    const made = async (path: string, body: unknown) => {
      const res = await w.call(lead, 'POST', path, body)
      expect([path, res.status, res.body.error]).toEqual([path, 201, undefined])
      return res.body
    }
    const item = (await made(`${at(id)}/work-items`, { title: 'Trips' })).key as string
    await made(`${org()}/work-items/${item}/knowledge-links`, { fileId: file })
    const link = (await made(`${org()}/documents/${document}/knowledge-links`, { fileId: file })).link.id as string
    await made(`${org()}/documents/${document}/sources`, { anchor: '1.1', target: { kind: 'knowledge', fileId: file, quote: 'The travel rule of the kingfisher.' } })
    await w.t.admin`insert into spec_document_mentions (id, org_id, project_id, document_id, position, target_kind, target_ref, href) values (${Bun.randomUUIDv7()}, ${A}, ${id}, ${document}, 0, 'knowledge', ${file}, ${`/o/x/specs/p/TEAMA/knowledge/${file}`})`

    const look = async (person: Person) => {
      const get = async (path: string) => {
        const res = await w.call(person, 'GET', path)
        expect([path, res.status]).toEqual([path, 200])
        return res
      }
      const all = [`${org()}/work-items/${item}/context`, `${org()}/work-items/${item}/knowledge-links`, `${org()}/documents/${document}/knowledge-links`, `${org()}/documents/${document}/mentions`, `${org()}/documents/${document}/sources`]
      const [context, ofItem, ofDocument, mentions, sources] = [await get(all[0]!), await get(all[1]!), await get(all[2]!), await get(all[3]!), await get(all[4]!)]
      return {
        said: [context, ofItem, ofDocument, mentions, sources].map((r) => r.text.includes('Kingfisher rules')),
        context: [context.body.links.length, context.body.notShared.length],
        links: [ofItem.body.links.length, ofItem.body.notShared.length, ofDocument.body.links.length, ofDocument.body.notShared.length],
        mention: mentions.body.items?.map((m: { title: string | null; notShared?: boolean }) => [m.title, m.notShared ?? false]) ?? mentions.body,
        source: JSON.stringify(sources.body).includes('"notShared":true'),
        words: sources.text.includes('The travel rule'),
      }
    }
    const shown = { said: [true, true, true, true, true], context: [1, 0], links: [1, 0, 1, 0], mention: [['Kingfisher rules.md', false]], source: false, words: true }
    const hidden = { said: [false, false, false, false, false], context: [0, 1], links: [0, 1, 0, 1], mention: [[null, true]], source: true, words: false }
    expect(await look(lead)).toEqual(shown)
    await share(lib.id, { remove: [id] })
    // the Owner reads the file, and sees it not in this project either
    for (const person of [lead, team[0]!.person, P.owner]) expect(await look(person)).toEqual(hidden)

    // a new one cannot be made, by whoever may read the file
    const refused = await w.call(P.owner, 'POST', `${org()}/work-items/${item}/knowledge-links`, { fileId: file })
    expect([refused.status, refused.body.error.details]).toEqual([400, [{ path: 'body.fileId', message: 'is not shared with this project' }]])
    expect((await w.call(lead, 'POST', `${org()}/work-items/${item}/knowledge-links`, { fileId: file })).status).toBe(404)

    await share(lib.id, { add: [id] })
    expect(await look(lead)).toEqual(shown)

    // and while it is not, who may write there takes a link away
    await share(lib.id, { remove: [id] })
    expect((await w.call(team[0]!.person, 'DELETE', `${org()}/knowledge-links/${link}`)).status).toBe(403)
    expect((await w.call(seventh().person, 'DELETE', `${org()}/knowledge-links/${link}`)).status).toBe(404)
    expect((await w.call(lead, 'DELETE', `${org()}/knowledge-links/${link}`)).status).toBe(204)
    const [last] = (await w.call(lead, 'GET', `${org()}/work-items/${item}/context`)).body.notShared as Array<{ id: string }>
    expect((await w.call(lead, 'DELETE', `${org()}/work-items/${item}/context/${last!.id}`)).status).toBe(204)
    await share(lib.id, { add: [id] })
    expect((await look(lead)).links).toEqual([0, 0, 0, 0])
  })
})

// ── asking ───────────────────────────────────────────────────────────────────

describe('asking for a source', () => {
  const ask = (projectId: string) => `${at(projectId)}/knowledge-source-ask`
  const told = async () => (await w.t.admin`select user_id, payload from notifications where org_id = ${A} and type = 'specs.knowledge_source.asked' order by user_id`) as Array<{ user_id: string; payload: Record<string, unknown> }>

  test('the Admin of a project asks, the Owners and Admins are told once a day, and read the words on their page', async () => {
    const { id, key, name } = team[0]!
    const first = await w.call(lead, 'PUT', ask(id), { note: '  The travel policies of the group  ' })
    expect([first.status, first.body.ask]).toEqual([200, { note: 'The travel policies of the group', askedBy: expect.any(String), askedAt: now().toISOString() }])
    expect((await told()).map((r) => r.user_id).sort()).toEqual([P.owner.userId, P.admin.userId].sort())
    const [notice] = await told()
    expect([notice!.payload.projectKey, JSON.stringify(notice!.payload).includes('travel')]).toEqual([key, false])
    // the same words, and other words on the same day, tell nobody again
    w.clock.now += 60_000
    expect((await w.call(lead, 'PUT', ask(id), { note: 'The travel policies of the group' })).body.ask.askedAt).toBe(first.body.ask.askedAt)
    expect((await w.call(lead, 'PUT', ask(id), { note: 'And the leave policies' })).status).toBe(200)
    expect(await told()).toHaveLength(2)

    const asks = KnowledgeSourceAskList.parse((await w.call(P.admin, 'GET', `${org()}/knowledge-source-asks`)).body)
    expect([asks.total, asks.asks.map((a) => [a.project, a.note])]).toEqual([1, [[{ id, key, name }, 'And the leave policies']]])
    expect((await w.call(team[0]!.person, 'GET', `${at(id)}/knowledge-sources`)).body.ask.note).toBe('And the leave policies')

    // sharing a source with the project answers it
    const lib = await library([doc('leave')])
    await share(lib.id, { only: true, add: [team[1]!.id] })
    expect((await w.call(P.owner, 'GET', `${org()}/knowledge-source-asks`)).body.total).toBe(1)
    await share(lib.id, { add: [id] })
    expect((await w.call(P.owner, 'GET', `${org()}/knowledge-source-asks`)).body).toEqual({ asks: [], total: 0 })

    // so does naming the project again, of a source it has already
    expect((await w.call(lead, 'PUT', ask(id), { note: 'The leave policies again' })).status).toBe(200)
    await share(lib.id, { add: [id] })
    expect((await w.call(P.owner, 'GET', `${org()}/knowledge-source-asks`)).body.total).toBe(0)
  })

  test('is for the Admins of the project; either side takes it away', async () => {
    const { id } = team[0]!
    for (const [person, status] of [[team[0]!.person, 403], [seventh().person, 404], [P.editor, 404], [P.outsider, 404], [null, 401]] as const) {
      expect([status, (await w.call(person, 'PUT', ask(id), { note: 'x' })).status, (await w.call(person, 'DELETE', ask(id))).status]).toEqual([status, status, status])
      expect((await w.call(person, 'GET', `${org()}/knowledge-source-asks`)).status).toBe(person === null ? 401 : person === P.outsider ? 404 : 403)
    }
    for (const note of ['', '   ', 'x'.repeat(501), 7]) expect((await w.call(lead, 'PUT', ask(id), { note })).status).toBe(400)
    expect((await w.call(lead, 'PUT', ask(id), { note: '📚'.repeat(250) })).status).toBe(200)
    for (const person of [lead, P.owner]) {
      expect((await w.call(lead, 'PUT', ask(id), { note: `For ${person.userId}` })).status).toBe(200)
      expect([(await w.call(person, 'DELETE', ask(id))).status, (await w.call(person, 'DELETE', ask(id))).status]).toEqual([204, 204])
      expect((await w.call(P.owner, 'GET', `${org()}/knowledge-source-asks`)).body.total).toBe(0)
    }
  })

  test('a project that is archived asks for nothing', async () => {
    const p = await newProject('Gone', 'GONE')
    await w.call(P.owner, 'PUT', ask(p), { note: 'Something' })
    // the Owner is not told of their own question
    expect((await told()).map((r) => r.user_id)).toEqual([P.admin.userId])
    await w.t.admin`update spec_projects set archived_at = now() where id = ${p}`
    expect((await w.call(P.owner, 'GET', `${org()}/knowledge-source-asks`)).body.total).toBe(0)
  })
})
