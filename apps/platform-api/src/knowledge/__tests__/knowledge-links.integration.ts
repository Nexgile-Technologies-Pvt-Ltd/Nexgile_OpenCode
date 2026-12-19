/**
 * Knowledge links against PostgreSQL (SAG-02 M3, step 8): a private project of A with an Editor and a Viewer, a work
 * item and a spec, and notes made through the route and converted by the ingest job.
 *
 * - Linking a note to a work item and to a spec document: 201, the same link again for a second request, the list,
 *   and the item's brief naming the file and its id under "Reference files".
 * - Refusals: a Viewer may list but not add or remove (403); a file of another project is refused (400, or 404 for
 *   someone who cannot read it), a file that does not exist or another organisation's is not found (404); a member of B gets 404 on the item; at most 50 links
 *   per target (422 `limit_reached`).
 * - Removing: the Editor removes a link (204), audit rows `specs.knowledge.link_added` and
 *   `specs.knowledge.link_removed` hold ids only; a deleted file's link leaves the list and the brief.
 * - A person without a role on the project sees no link (the list function, as the brief calls it).
 * - The kill switch off: adding answers 403 `feature_disabled`; listing and removing work.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KnowledgeLinkList, KnowledgeLinkResult } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { createDocumentIndexHandler } from '../documents.ts'
import { processExtractor } from '../extractor.ts'
import { createIngestHandler } from '../ingest.ts'
import { listLinks } from '../links.ts'
import { DOCUMENT_INDEX_JOB, INGEST_JOB } from '../queue.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let projectA = ''
let projectB = ''
let documentId = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'member' | 'outsider', Person>

const org = (orgId = A) => `/api/v1/orgs/${orgId}`

const ingest = createIngestHandler(() => ({
  objects: w.deps.objects,
  extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }),
  config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 },
  enabled: () => true,
  auditSink: w.deps.auditSink,
}))

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'klnk')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.member = await w.signIn(`klnk-member-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.member, 'editor')
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  ;[projectA, projectB, documentId] = await w.t.db.withOrg(
    A,
    async (tx) => {
      const a = await createProject(tx, sctx, owner, { name: 'Links A', key: 'KLA', description: 'SAG-02', visibility: 'private' })
      await putMember(tx, sctx, owner, a.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, a.id, P.viewer.userId, 'viewer')
      const b = await createProject(tx, sctx, owner, { name: 'Links B', key: 'KLB', description: 'SAG-02', visibility: 'private' })
      const { documents } = await createSpec(tx, sctx, owner, a.id, { name: 'Sign in', type: 'feature', description: 'SAG-02 links' })
      return [a.id, b.id, documents[0]!.id]
    },
    { userId: P.owner.userId },
  )
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// Changes are 60 a minute for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
})

// KB-3: a note made through the route is a document of the editor, indexed by its own job
const indexNote = createDocumentIndexHandler(() => ({ enabled: () => true, auditSink: w.deps.auditSink }))

/** A note through the route, indexed (KB-3's document job, or the ingest job of a note without a document). */
async function note(where: 'org' | string, name: string, markdown: string, who = P.owner): Promise<string> {
  const path = where === 'org' ? `${org()}/knowledge/notes` : `${org()}/spec-projects/${where}/knowledge/notes`
  const res = await w.call(who, 'POST', path, { name, markdown })
  expect(res.status).toBe(201)
  const fileId = res.body.file.id as string
  const jobs = (await w.t.admin`select id, kind, payload from jobs where kind in (${INGEST_JOB}, ${DOCUMENT_INDEX_JOB}) and status = 'queued' and payload->>'fileId' = ${fileId}`) as Array<{ id: string; kind: string; payload: Record<string, unknown> }>
  for (const j of jobs) {
    const ctx = { orgId: A, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) }
    if (j.kind === DOCUMENT_INDEX_JOB) await indexNote(j.payload, ctx)
    else await ingest(j.payload, ctx)
    await w.t.admin`update jobs set status = 'done' where id = ${j.id}`
  }
  return fileId
}

async function workItem(title: string): Promise<string> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectA}/work-items`, { title })
  expect(res.status).toBe(201)
  return res.body.key as string
}

const itemLinks = (key: string) => `${org()}/work-items/${key}/knowledge-links`
const documentLinks = (id = documentId) => `${org()}/documents/${id}/knowledge-links`

async function auditOf(action: string, linkId: string) {
  return (await w.t.admin`select actor_id, details from audit_events where action = ${action} and target_id = ${linkId}`) as Array<{ actor_id: string; details: Record<string, unknown> }>
}

describe('linking a file to a work item', () => {
  test('201, the same link again, the list, and the brief names it under Reference files', async () => {
    const fileId = await note(projectA, 'handbook `v2`.md', '# Handbook\n\nThe release train leaves on Thursdays.\n')
    const key = await workItem('Ship the release')
    const first = await w.call(P.editor, 'POST', itemLinks(key), { fileId })
    expect(first.status).toBe(201)
    expect(KnowledgeLinkResult.safeParse(first.body).success).toBe(true)
    expect(first.body.link).toMatchObject({ fileId, name: 'handbook `v2`.md', status: 'ready', projectId: projectA, targetType: 'work_item' })
    const again = await w.call(P.editor, 'POST', itemLinks(key), { fileId })
    expect(again.status).toBe(201)
    expect(again.body.link.id).toBe(first.body.link.id)

    const list = await w.call(P.viewer, 'GET', itemLinks(key))
    expect(list.status).toBe(200)
    expect(KnowledgeLinkList.safeParse(list.body).success).toBe(true)
    expect(list.body.links.map((l: { id: string }) => l.id)).toEqual([first.body.link.id])

    const brief = await w.call(P.viewer, 'GET', `${org()}/work-items/${key}?include=brief`)
    expect(brief.status).toBe(200)
    expect(brief.body.brief).toContain('## Reference files')
    expect(brief.body.brief).toContain(`- \`\`handbook \`v2\`.md\`\` (id \`${fileId}\`)`)
    expect(brief.body.brief).toContain('read_knowledge_file')

    const added = await auditOf('specs.knowledge.link_added', first.body.link.id)
    expect(added).toHaveLength(1)
    expect(added[0]!.actor_id).toBe(P.editor.userId)
    expect(JSON.stringify(added[0]!.details)).not.toContain('handbook')
  })

  test('a Viewer lists but cannot add or remove (403); another project, a missing file and another organisation are refused', async () => {
    const fileId = await note(projectA, 'refusals.md', '# Refusals\n\nText.\n')
    const otherProjectFile = await note(projectB, 'b-only.md', '# B\n\nText.\n')
    const key = await workItem('Refusals')
    expect((await w.call(P.viewer, 'POST', itemLinks(key), { fileId })).status).toBe(403)
    // the Editor cannot see project B's file at all; the owner (admin of both) may not link it across projects
    expect((await w.call(P.editor, 'POST', itemLinks(key), { fileId: otherProjectFile })).status).toBe(404)
    const bad = await w.call(P.owner, 'POST', itemLinks(key), { fileId: otherProjectFile })
    expect(bad.status).toBe(400)
    expect(bad.body.error.code).toBe('validation_failed')
    expect((await w.call(P.editor, 'POST', itemLinks(key), { fileId: crypto.randomUUID() })).status).toBe(404)
    // an organisation member without a role on the private project: the item is not found
    expect((await w.call(P.member, 'GET', itemLinks(key))).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', itemLinks(key))).status).toBe(404)
    expect((await w.call(P.outsider, 'POST', `${org(c.orgB.id)}/work-items/${key}/knowledge-links`, { fileId })).status).toBe(404)

    const link = await w.call(P.editor, 'POST', itemLinks(key), { fileId })
    expect(link.status).toBe(201)
    const id = link.body.link.id as string
    expect((await w.call(P.viewer, 'DELETE', `${org()}/knowledge-links/${id}`)).status).toBe(403)
    expect((await w.call(P.member, 'DELETE', `${org()}/knowledge-links/${id}`)).status).toBe(404)
    expect((await w.call(P.outsider, 'DELETE', `${org(c.orgB.id)}/knowledge-links/${id}`)).status).toBe(404)
    const removed = await w.call(P.editor, 'DELETE', `${org()}/knowledge-links/${id}`)
    expect(removed.status).toBe(204)
    expect((await w.call(P.viewer, 'GET', itemLinks(key))).body.links).toEqual([])
    const rows = await auditOf('specs.knowledge.link_removed', id)
    expect(rows.map((r) => r.details)).toEqual([{ file_id: fileId, target_type: 'work_item', target_id: expect.any(String) }])
  })

  test('at most 50 links per target (422 limit_reached)', async () => {
    const key = await workItem('Many links')
    const item = ((await w.t.admin`select id from work_items where org_id = ${A} and project_id = ${projectA} order by created_at desc limit 1`) as Array<{ id: string }>)[0]!.id
    const fileId = await note(projectA, 'one-more.md', '# More\n\nText.\n')
    // 50 links already: rows of other files, as the route would make them
    const files = (await w.t.admin`select id from knowledge_files where org_id = ${A} and status <> 'deleted' and (project_id = ${projectA} or project_id is null) and id <> ${fileId}`) as Array<{ id: string }>
    let made = 0
    for (let i = 0; made < 50; i++) {
      const target = files[i % files.length]!.id
      // one file may be linked once: the others are fake files
      const fake = i < files.length ? target : (await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status) values (${crypto.randomUUID()}, ${A}, ${projectA}, ${`filler-${i}.md`}, 'note', 'ready') returning id`)[0].id
      await w.t.admin`insert into knowledge_links (id, org_id, file_id, target_type, target_id) values (${crypto.randomUUID()}, ${A}, ${fake}, 'work_item', ${item})`
      made++
    }
    const res = await w.call(P.editor, 'POST', itemLinks(key), { fileId })
    expect(res.status).toBe(422)
    expect(res.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'knowledge_links', max: 50 } })
  })
})

describe('linking a file to a spec document', () => {
  test('an organisation file links to a document; a deleted file leaves the list', async () => {
    const fileId = await note('org', `policy-${Date.now().toString(36)}.md`, '# Policy\n\nText.\n', P.owner)
    const link = await w.call(P.editor, 'POST', documentLinks(), { fileId })
    expect(link.status).toBe(201)
    expect(link.body.link).toMatchObject({ fileId, projectId: null, targetType: 'document', targetId: documentId })
    expect((await w.call(P.viewer, 'POST', documentLinks(), { fileId })).status).toBe(403)
    expect((await w.call(P.viewer, 'GET', documentLinks())).body.links.map((l: { fileId: string }) => l.fileId)).toContain(fileId)
    expect((await w.call(P.member, 'GET', documentLinks())).status).toBe(404)

    expect((await w.call(P.owner, 'DELETE', `${org()}/knowledge/${fileId}`)).status).toBe(204)
    expect((await w.call(P.viewer, 'GET', documentLinks())).body.links.map((l: { fileId: string }) => l.fileId)).not.toContain(fileId)
  })

  test('a person without a role on the project sees no link', async () => {
    const fileId = await note(projectA, `hidden-${Date.now().toString(36)}.md`, '# Hidden\n\nText.\n')
    expect((await w.call(P.editor, 'POST', documentLinks(), { fileId })).status).toBe(201)
    const seen = (who: Person) => w.t.db.withOrg(A, (tx) => listLinks(tx, who.userId, { type: 'document', id: documentId, projectId: projectA }), { userId: who.userId })
    expect((await seen(P.viewer)).map((l) => l.fileId)).toContain(fileId)
    expect((await seen(P.member)).map((l) => l.fileId)).not.toContain(fileId)
  })
})

describe('the kill switch', () => {
  test('off: adding a link answers 403 feature_disabled; listing and removing work', async () => {
    const fileId = await note(projectA, `switch-${Date.now().toString(36)}.md`, '# Switch\n\nText.\n')
    const key = await workItem('Kill switch')
    const made = await w.call(P.editor, 'POST', itemLinks(key), { fileId })
    expect(made.status).toBe(201)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    try {
      const off: WorldApp = w.app({ deps: { flags } })
      const refused = await off.call(P.editor, 'POST', itemLinks(key), { fileId })
      expect(refused.status).toBe(403)
      expect(refused.body.error.code).toBe('feature_disabled')
      expect((await off.call(P.editor, 'POST', documentLinks(), { fileId })).status).toBe(403)
      expect((await off.call(P.viewer, 'GET', itemLinks(key))).status).toBe(200)
      expect((await off.call(P.editor, 'DELETE', `${org()}/knowledge-links/${made.body.link.id}`)).status).toBe(204)
    } finally {
      await flags.stop()
    }
  })
})
