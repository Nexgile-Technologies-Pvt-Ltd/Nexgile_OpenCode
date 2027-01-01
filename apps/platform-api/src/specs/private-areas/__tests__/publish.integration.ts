/**
 * KNW-3 on PostgreSQL through a real Bun server and the co-editing service: publishing what a person kept for themselves, keeping a new
 * file private, and private copies.
 *
 * - A published page is the page as it is, alone: no earlier text, version or comment of it reaches anybody, in no table.
 * - All or nothing: a stop at any step leaves the file private with everything it had.
 * - A file can be kept private only until somebody else has opened it, or something of the project rests on it.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeFile, KnowledgeFileDetail, PrivatePublishBody } from '@nexgile/platform-client'
import { emlFile } from '@nexgile/file-readers/testing/message-file'
import { publish, type PrivateEnv } from '../../../knowledge/private/service.ts'
import { noteSources, restrictedUnder } from '../../restricted/marks.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { applyServerChange } from '../../collab/index.ts'
import { indexDocument } from '../../search/indexer.ts'
import { privateWorld, SECRET, type NoteFile, type PrivateWorld, type Who } from './world.ts'

setDefaultTimeout(60_000)

let p: PrivateWorld
let area = ''
let n = 0

beforeAll(async () => {
  p = await privateWorld()
  area = await p.areaOf(p.P.pia)
}, 120_000)
afterAll(() => p?.close(), 60_000)
// Notes and uploads are limited per person and hour: every test starts in a new hour
beforeEach(() => {
  p.w.clock.now += 3_601_000
})

const call = (who: Who, method: string, path: string, body?: unknown) => p.app.call(p.P[who], method, path, body)
const name = (what: string) => `${what}-${++n}.md`
const page = (what: string, markdown: string, at = area) => p.note(p.P.pia, at, name(what), markdown)
const toProject: PrivatePublishBody = { to: { kind: 'knowledge' } }
const publishIt = (fileId: string, body: PrivatePublishBody = toProject, who: Who = 'pia') => call(who, 'POST', p.org(`/knowledge/${fileId}/publish`), body)
const keepIt = (fileId: string, who: Who = 'pia') => call(who, 'POST', p.org(`/knowledge/${fileId}/keep-private`))
const copyIt = (fileId: string, who: Who = 'pia', projectId = p.project.id) => call(who, 'POST', p.of(projectId, '/private-area/copies'), { fileId })
const detail = async (who: Who, fileId: string) => {
  const res = await call(who, 'GET', p.org(`/knowledge/${fileId}`))
  return { status: res.status, body: res.body as KnowledgeFileDetail }
}
const refused = (res: { status: number; body: { error?: { code: string; details?: Record<string, unknown> } } }) => ({ status: res.status, code: res.body.error?.code, reason: res.body.error?.details?.reason })
const conflict = (reason: string) => ({ status: 409, code: 'conflict', reason })
const textOf = async (who: Who, fileId: string) => (await call(who, 'GET', p.org(`/knowledge/${fileId}/text`))).text
const found = async (who: Who, q: string, projectId = p.project.id) => ((await call(who, 'GET', p.of(projectId, `/knowledge/search?q=${encodeURIComponent(q)}`))).body.hits as Array<{ fileId: string }>).map((h) => h.fileId)
const audits = async (fileId: string, action: string) => (await p.w.t.admin`select actor_id as "actorId", details from audit_events where target_id = ${fileId} and action = ${action}`) as Array<{ actorId: string; details: Record<string, unknown> }>

/** In which tables Eddie's own transactions read `word`. */
async function readsAs(who: Who, word: string): Promise<string[]> {
  const tables = (await p.w.t.admin`
    select c.relname as name from pg_class c join pg_namespace s on s.oid = c.relnamespace and s.nspname = 'public'
    where c.relkind in ('r', 'p') and not c.relispartition and has_table_privilege('nexgile_app', c.oid, 'select') order by 1`) as Array<{ name: string }>
  return p.w.t.db.withOrg(
    p.A,
    async (tx: OrgTx) => {
      const out: string[] = []
      for (const t of tables) {
        const text = [`select exists (select 1 from "${t.name}" t where to_jsonb(t)::text ~ `, ') as has']
        const [row] = await tx.sql<{ has: boolean }>(Object.defineProperty(text, 'raw', { value: text }) as unknown as TemplateStringsArray, word)
        if (row!.has) out.push(t.name)
      }
      return out
    },
    { userId: p.P[who].userId },
  )
}

/** Everything the database holds of a file and its document: what a refused or failed step must leave as it was. */
async function stateOf(fileId: string): Promise<unknown> {
  const rows = (await p.w.t.admin`
    select to_jsonb(f) as file,
      (select jsonb_agg(to_jsonb(v) order by v.version) from knowledge_versions v where v.file_id = f.id) as versions,
      (select jsonb_agg(c.text order by c.id) from knowledge_chunks c where c.file_id = f.id) as chunks,
      (select jsonb_agg(jsonb_build_object('id', o.id, 'state', o.state) order by o.id) from objects o join knowledge_versions v on v.object_id = o.id where v.file_id = f.id) as objects,
      (select jsonb_agg(jsonb_build_object('id', d.id, 'project', d.project_id, 'deleted', d.deleted_at, 'markdown', d.markdown)) from spec_documents d where d.id = f.document_id) as document,
      (select count(*)::int from spec_documents d where d.org_id = f.org_id and d.kind in ('knowledge', 'feature')) as documents
    from knowledge_files f where f.id = ${fileId}`) as unknown[]
  return rows[0]
}

describe('the area by its routes', () => {
  test('is asked for and opened by who may have one; the same again answers the same', async () => {
    const get = (who: Who) => call(who, 'GET', p.of(p.project.id, '/private-area'))
    const open = (who: Who) => call(who, 'POST', p.of(p.project.id, '/private-area'))
    expect((await get('pia')).body).toEqual({ area: { id: area }, mayHave: true })
    // a Viewer of the project has one too, an Editor sees that they have none yet
    for (const who of ['eddie', 'vic', 'lead', 'owner'] as Who[]) {
      expect({ who, body: (await get(who)).body }).toEqual({ who, body: { area: null, mayHave: true } })
      const [a, b] = await Promise.all([open(who), open(who)])
      expect({ who, status: [a.status, b.status], same: a.body.area.id === b.body.area.id, pias: a.body.area.id === area }).toEqual({ who, status: [200, 200], same: true, pias: false })
      expect((await get(who)).body).toEqual({ area: { id: a.body.area.id }, mayHave: true })
    }
    // who may only view in the organisation has none, and is told so
    expect((await get('look')).body).toEqual({ area: null, mayHave: false })
    expect(refused(await open('look'))).toMatchObject({ status: 403, code: 'forbidden' })
    for (const who of ['nora', 'outsider'] as Who[]) expect([who, (await get(who)).status, (await open(who)).status]).toEqual([who, 404, 404])
    // not for an area in the place of the project
    expect([(await call('pia', 'GET', p.of(area, '/private-area'))).status, (await call('pia', 'POST', p.of(area, '/private-area'))).status]).toEqual([404, 404])
  })

  test("a person's token asks for it and writes there, and decides nothing", async () => {
    const mint = (serviceRole: 'admin' | null) => {
      const [now, by] = [p.w.clock.now, serviceRole ? p.P.owner.userId : p.P.pia.userId]
      const row = { kind: serviceRole ? 'service' : 'personal', userId: serviceRole ? null : by, name: `script ${++n}`, scopes: ['knowledge:read', 'knowledge:write'], serviceRole, createdBy: by, createdAt: new Date(now), expiresAt: new Date(now + 86_400_000) }
      return p.w.t.db.withOrg(p.A, async (tx) => (await insertToken(tx, row as Parameters<typeof insertToken>[1])).token, { userId: by })
    }
    const asToken = (token: string) => (method: string, path: string, body?: unknown) => p.app.call(null, method, path, body, { authorization: `Bearer ${token}` })
    const byToken = asToken(await mint(null))
    expect((await byToken('GET', p.of(p.project.id, '/private-area'))).body).toEqual({ area: { id: area }, mayHave: true })
    expect((await byToken('POST', p.of(p.project.id, '/private-area'))).status).toBe(200)
    const written = await byToken('POST', p.of(area, '/knowledge/notes'), { name: name('by-script'), markdown: '# By a script\n' })
    expect({ status: written.status, error: written.body.error }).toEqual({ status: 201, error: undefined })
    expect((await detail('eddie', written.body.file.id)).status).toBe(404)
    const own = await page('by-hand', '# By hand\n')
    for (const [path, body] of [[`/knowledge/${own.id}/publish`, toProject], [`/knowledge/${own.id}/keep-private`, undefined], [`/spec-projects/${p.project.id}/private-area/copies`, { fileId: own.id }]] as const) {
      const res = await byToken('POST', p.org(path), body)
      expect({ path, status: res.status }).toEqual({ path, status: 401 })
    }
    expect((await detail('pia', own.id)).body.file.private).toEqual({ projectId: p.project.id })
    // a service token is nobody, whatever its role
    const service = asToken(await mint('admin'))
    expect((await service('GET', p.of(p.project.id, '/private-area'))).body).toEqual({ area: null, mayHave: false })
    expect((await service('POST', p.of(p.project.id, '/private-area'))).status).toBe(403)
    for (const path of [p.of(area, '/knowledge'), p.org(`/knowledge/${own.id}`)]) expect({ path, status: (await service('GET', path)).status }).toEqual({ path, status: 404 })
    // what a script adds to the project is not somebody's new file
    const added = await byToken('POST', p.of(p.project.id, '/knowledge/notes'), { name: name('by-script'), markdown: '# By a script\n' })
    expect(added.status).toBe(201)
    expect(refused(await keepIt(added.body.file.id))).toEqual(conflict('opened'))
    // and one that a service token read is not new any more
    const read = await page('read', '# Read\n', p.project.id)
    expect((await service('GET', p.org(`/knowledge/${read.id}`))).status).toBe(200)
    expect(refused(await keepIt(read.id))).toEqual(conflict('opened'))
  })
})

describe('publishing a page', () => {
  test('gives the project the page as it is, and nothing that was in it before', async () => {
    const was = `Was${SECRET}${Date.now().toString(36)}`
    const note = await page('refunds', `# Refunds\n\nThe word ${was} stood here once.\n`)
    await p.runJobs(note.id)
    const thread = await call('pia', 'POST', p.org(`/documents/${note.documentId}/comment-threads`), { anchor: { type: 'document' }, body: `Take ${was} out` })
    expect(thread.status).toBe(201)
    await p.write(note.documentId, '# Refunds\n\nA refund is paid within three days.\n', p.P.pia)
    await p.runJobs(note.id)
    expect((await detail('pia', note.id)).body.versions.map((v) => v.version)).toEqual([1])
    const old = (await p.w.t.admin`select object_id as id from knowledge_versions where file_id = ${note.id}`) as Array<{ id: string }>
    expect((await detail('eddie', note.id)).status).toBe(404)
    p.w.clock.now += 86_400_000

    const done = await publishIt(note.id)
    expect({ status: done.status, error: done.body.error }).toEqual({ status: 200, error: undefined })
    const file = done.body.file as KnowledgeFile
    expect(file).toMatchObject({ id: note.id, name: note.name, projectId: p.project.id, folderId: null, currentVersion: 1, status: 'processing' })
    expect(file.private).toBeUndefined()
    expect(done.body.documentId).not.toBe(note.documentId)
    expect(new Date(file.createdAt).getTime()).toBe(p.w.clock.now)

    // everybody of the project reads it, each with their own rights
    for (const who of ['eddie', 'vic', 'look', 'owner'] as Who[]) {
      const seen = await detail(who, note.id)
      expect({ who, status: seen.status, versions: seen.body.versions.map((v) => v.version) }).toEqual({ who, status: 200, versions: [1] })
    }
    expect((await detail('nora', note.id)).status).toBe(404)
    await p.runJobs(note.id)
    expect(await textOf('eddie', note.id)).toContain('paid within three days')
    expect(await found('eddie', 'refund three days')).toEqual([note.id])
    expect((await call('eddie', 'GET', p.of(p.project.id, '/knowledge'))).body.items.map((f: { id: string }) => f.id)).toContain(note.id)

    // its history starts now, and the old document is gone for everybody
    const versions = await call('eddie', 'GET', p.org(`/documents/${done.body.documentId}/versions`))
    expect([versions.status, (versions.body.items as unknown[]).length]).toEqual([200, 1])
    expect((await call('eddie', 'GET', p.org(`/documents/${done.body.documentId}/comment-threads`))).body.items).toEqual([])
    for (const who of ['pia', 'eddie'] as Who[]) expect((await call(who, 'GET', p.org(`/documents/${note.documentId}/knowledge-note`))).status).toBe(404)
    expect(await readsAs('eddie', was)).toEqual([])
    expect(await readsAs('owner', was)).toEqual([])
    // the stored files of the old versions are on their way out
    const left = (await p.w.t.admin`select id from objects where id = any(${old.map((o) => o.id)}::uuid[]) and state = 'ready'`) as unknown[]
    expect(left).toEqual([])
    expect((await p.w.t.admin`select state from objects where id = (select object_id from knowledge_versions where file_id = ${note.id})`)[0]).toEqual({ state: 'ready' })
    expect(await audits(note.id, 'specs.knowledge.file_published')).toEqual([{ actorId: p.P.pia.userId, details: { project_id: p.project.id, as: 'knowledge', document_id: done.body.documentId } }])

    // edited by others from now on
    await p.write(done.body.documentId, '# Refunds\n\nA refund is paid within two days.\n', p.P.eddie)
    await p.runJobs(note.id)
    expect(await textOf('pia', note.id)).toContain('within two days')
    // and it does not go back
    expect(refused(await publishIt(note.id))).toEqual(conflict('not_private'))
    expect(refused(await keepIt(note.id))).toEqual(conflict('opened'))
  })

  test('goes into a folder and under another name; a name that is taken there is refused, and nothing changes', async () => {
    const folder = (await call('eddie', 'POST', p.of(p.project.id, '/knowledge-folders'), { name: `Plans ${++n}` })).body.folder as { id: string }
    const taken = await p.note(p.P.eddie, p.project.id, name('taken'), '# Taken\n')
    const mine = await p.note(p.P.pia, area, taken.name, '# Mine\n')
    const before = await stateOf(mine.id)
    expect(refused(await publishIt(mine.id))).toMatchObject({ status: 409, code: 'name_taken' })
    expect(refused(await publishIt(mine.id, { to: { kind: 'knowledge', folderId: Bun.randomUUIDv7() } })).status).toBe(404)
    // a folder of the area is none of the project
    const inside = (await call('pia', 'POST', p.of(area, '/knowledge-folders'), { name: `Mine ${++n}` })).body.folder as { id: string }
    expect(refused(await publishIt(mine.id, { to: { kind: 'knowledge', folderId: inside.id } })).status).toBe(404)
    expect(await stateOf(mine.id)).toEqual(before)
    const done = await publishIt(mine.id, { to: { kind: 'knowledge', folderId: folder.id }, name: `x-${taken.name}` })
    expect(done.body.file).toMatchObject({ id: mine.id, folderId: folder.id, name: `x-${taken.name}`, projectId: p.project.id })
  })

  test('only by its person, and only who may add to the project', async () => {
    const note = await page('mine', `# Mine ${SECRET}\n`)
    for (const who of ['owner', 'admin', 'lead', 'eddie', 'vic', 'look', 'nora', 'outsider'] as Who[]) expect([who, (await publishIt(note.id, toProject, who)).status]).toEqual([who, 404])
    // a Viewer of the project keeps notes, and cannot publish them there
    const vics = await p.areaOf(p.P.vic)
    const draft = await p.note(p.P.vic, vics, name('vic'), '# A draft\n')
    expect(refused(await publishIt(draft.id, toProject, 'vic'))).toMatchObject({ status: 403, code: 'forbidden' })
    expect(refused(await publishIt(draft.id, { to: { kind: 'requirements' } }, 'vic'))).toMatchObject({ status: 403 })
    expect((await detail('vic', draft.id)).body.file.projectId).toBe(vics)
  })

  test('waits until its suggestions are decided', async () => {
    const note = await page('suggested', '# Suggested\n\nPaid in three days.\n')
    const made = await call('pia', 'POST', p.org(`/documents/${note.documentId}/suggestions`), { kind: 'insert', anchor: { quote: { exact: 'three days', prefix: '', suffix: '' } }, text: ' at most' })
    expect([made.status, made.body.error]).toEqual([201, undefined])
    const res = await publishIt(note.id)
    expect({ ...refused(res), open: res.body.error.details.open }).toEqual({ ...conflict('open_suggestions'), open: 1 })
    expect((await call('pia', 'POST', p.org(`/suggestions/${made.body.id}/reject`), {})).status).toBe(200)
    const done = await publishIt(note.id)
    expect(done.status).toBe(200)
    await p.runJobs(note.id)
    expect(await textOf('eddie', note.id)).not.toContain('at most')
  })

  test('with personal data asks why it is kept; a page with a secret does not go', async () => {
    const note = await page('people', '# Contact\n\nAsk ada.example@acme.test or call +49 30 901820 first.\n').catch(() => null)
    // a new note with personal data is asked about at once, in the area too
    const own = note ?? (await call('pia', 'POST', p.of(area, '/knowledge/notes'), { name: name('people'), markdown: '# Contact\n\nAsk ada.example@acme.test or call +49 30 901820 first.\n', keepPersonalData: 'needed_for_work' })).body.file as NoteFile
    const before = await stateOf(own.id)
    const res = await publishIt(own.id)
    expect(refused(res)).toMatchObject({ status: 422, code: 'personal_data_found' })
    expect(await stateOf(own.id)).toEqual(before)
    const done = await publishIt(own.id, { ...toProject, keepPersonalData: 'needed_for_work' })
    expect({ status: done.status, error: done.body.error }).toEqual({ status: 200, error: undefined })
    expect(done.body.file.projectId).toBe(p.project.id)

    const secret = await page('secret', '# Login\n\nNothing yet.\n')
    await p.write(secret.documentId, `# Login\n\naws_secret_access_key = ${'wJalrXUtnFEMI/K7MDENG/bPxRfiCY' + 'EXAMPLEKEY'}\n`, p.P.pia).catch(() => undefined)
    await p.runJobs(secret.id)
    const file = (await detail('pia', secret.id)).body.file
    if (file.status === 'refused') expect(refused(await publishIt(secret.id))).toEqual(conflict('not_ready'))
    else expect((await publishIt(secret.id)).status).toBeGreaterThanOrEqual(400)
    expect((await detail('eddie', secret.id)).status).toBe(404)
  })

  test('takes the marks of restricted sources along (TRC-9)', async () => {
    const note = await page('marked', '# Marked\n\nThe terms say thirty days.\n')
    const source = await p.note(p.P.eddie, p.project.id, name('terms'), '# Terms\n')
    const user = { userId: p.P.pia.userId }
    await p.w.t.admin`update knowledge_files set access_state = 'mirrored' where id = ${source.id}`
    await p.w.t.db.withOrg(p.A, (tx) => noteSources(tx, note.documentId, null, [{ id: source.id, name: source.name, version: 1 } as never], new Date(p.w.clock.now)), user)
    const done = await publishIt(note.id)
    expect({ status: done.status, error: done.body.error }).toEqual({ status: 200, error: undefined })
    const under = await p.w.t.db.withOrg(p.A, (tx) => restrictedUnder(tx, [done.body.documentId]), user)
    expect(under.map((f) => f.id)).toEqual([source.id])
    await p.w.t.admin`update knowledge_files set access_state = 'open' where id = ${source.id}`
  })

  test('with an open editor: what was typed last is in it, and the editor is told that the page is gone', async () => {
    const note = await page('live', '# Live\n\nFirst line.\n')
    const mine = p.connect(p.P.pia, note.documentId)
    await p.until(() => mine.status() === 'synced', 'the editor')
    await applyServerChange(p.A, note.documentId, { kind: 'api', actorUserId: p.P.pia.userId, ref: 'private-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, '# Live\n\nTyped a moment ago.\n', kind, 'private-test'))
    const done = await publishIt(note.id)
    expect(done.status).toBe(200)
    await p.runJobs(note.id)
    expect(await textOf('eddie', note.id)).toContain('Typed a moment ago')
    // typing into the old page reaches nobody
    mine.doc().getMap('probe').set('late', SECRET)
    await p.until(async () => mine.status() !== 'synced' || (await p.ticket(p.P.pia, note.documentId)).status === 404, 'the end of the old page')
    expect((await p.ticket(p.P.pia, note.documentId)).status).toBe(404)
    expect((await p.ticket(p.P.eddie, done.body.documentId)).status).toBe(201)
    mine.destroy()
  })

  test('twice at once goes once', async () => {
    const note = await page('twice', '# Twice\n')
    const answers = await Promise.all([publishIt(note.id), publishIt(note.id), publishIt(note.id, { to: { kind: 'requirements' } })])
    expect(answers.map((a) => a.status).sort()).toEqual(expect.arrayContaining([200]))
    expect(answers.filter((a) => a.status === 200)).toHaveLength(1)
    const live = (await p.w.t.admin`select id from spec_documents where org_id = ${p.A} and deleted_at is null and title ~ 'Twice|^twice' `) as unknown[]
    expect(live.length).toBe(1)
  })
})

/** The service with one part of it replaced. */
const envWith = (over: Partial<PrivateEnv>): PrivateEnv => ({
  db: p.w.t.db,
  objects: p.w.deps.objects,
  knowledge: { audit: p.w.deps.auditSink, config: p.w.deps.config.knowledge } as PrivateEnv['knowledge'],
  specs: p.sctx,
  now: () => new Date(p.w.clock.now),
  documents: true,
  fullDepth: false,
  mayManage: async () => undefined,
  checkSpecs: async () => undefined,
  ...over,
})
const actor = () => ({ userId: p.P.pia.userId })

describe('all or nothing', () => {
  const objectsLeft = async () => ((await p.w.t.admin`select count(*)::int as n from objects where org_id = ${p.A} and class = 'knowledge' and state = 'ready'`) as [{ n: number }])[0].n

  test('a stop at any step leaves the page private with everything it had', async () => {
    const note = await page('stops', `# Stops ${SECRET}\n`)
    await p.runJobs(note.id)
    const before = await stateOf(note.id)
    const objects = await objectsLeft()
    const boom = () => Promise.reject(new Error('stopped'))
    const stops: Array<[string, PrivatePublishBody, Partial<PrivateEnv>]> = [
      ['the rights', toProject, { mayManage: boom }],
      ['the store', toProject, { objects: { ...bound(p.w.deps.objects), putServerPart: boom } as never }],
      ['the end of the store', toProject, { objects: { ...bound(p.w.deps.objects), finishServerUpload: (...args: Parameters<typeof p.w.deps.objects.finishServerUpload>) => p.w.deps.objects.finishServerUpload(args[0], async (tx, object) => { await args[1]?.(tx, object); throw new Error('stopped') }) } as never }],
      ['the log', toProject, { knowledge: { ...envWith({}).knowledge, audit: { record: boom } as never } }],
      ['the log of a requirement', { to: { kind: 'requirements' } }, { knowledge: { ...envWith({}).knowledge, audit: { record: boom } as never } }],
    ]
    for (const [what, body, over] of stops) {
      await expect(publish(envWith(over), actor(), p.A, note.id, body)).rejects.toThrow('stopped')
      expect({ what, state: await stateOf(note.id), objects: await objectsLeft() }).toEqual({ what, state: before, objects })
    }
    expect((await publish(envWith({}), actor(), p.A, note.id, toProject)).file?.projectId).toBe(p.project.id)
  })

  test('what is written meanwhile goes along; when it never stops, nothing goes', async () => {
    const writes = async (times: number) => {
      const note = await page('meanwhile', '# Meanwhile\n\nOne.\n')
      let left = times
      const objects = {
        ...bound(p.w.deps.objects),
        async putServerPart(...args: Parameters<typeof p.w.deps.objects.putServerPart>) {
          await p.w.deps.objects.putServerPart(...args)
          if (left-- > 0) await applyServerChange(p.A, note.documentId, { kind: 'api', actorUserId: p.P.pia.userId, ref: 'private-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `# Meanwhile\n\nText ${left}.\n`, kind, 'private-test'))
        },
      } as never
      return { note, done: publish(envWith({ objects }), actor(), p.A, note.id, toProject) }
    }
    const once = await writes(2)
    await once.done
    await p.runJobs(once.note.id)
    expect(await textOf('eddie', once.note.id)).toContain('Text 0.')
    const on = await writes(100)
    const failed = await on.done.then(() => null, (err: { code: string; details: unknown }) => ({ code: err.code, details: err.details }))
    expect(failed).toEqual({ code: 'conflict', details: { reason: 'changed' } })
    expect((await detail('pia', on.note.id)).body.file.projectId).toBe(area)
    expect((await detail('eddie', on.note.id)).status).toBe(404)
  })
})

/** The methods of a service object, for one with another method in the place of one of them. */
function bound<T extends object>(of: T): T {
  const out: Record<string, unknown> = {}
  for (let at: object | null = of; at && at !== Object.prototype; at = Object.getPrototypeOf(at) as object | null) {
    for (const key of Object.getOwnPropertyNames(at)) {
      const value = (of as Record<string, unknown>)[key]
      if (key !== 'constructor' && !(key in out)) out[key] = typeof value === 'function' ? value.bind(of) : value
    }
  }
  return out as T
}

describe('publishing a file', () => {
  test('gives its current version alone, with everything read from it', async () => {
    const file = name('prices')
    const first = await p.upload(p.P.pia, area, file, `# Prices\n\nThe word Old${SECRET} stood here.\n`)
    expect(refused(await publishIt(first.id))).toEqual(conflict('not_ready'))
    await p.runJobs(first.id)
    expect((await p.upload(p.P.pia, area, file, '# Prices\n\nThe saffron plan costs nine a month.\n')).id).toBe(first.id)
    await p.runJobs(first.id)
    const versions = (await detail('pia', first.id)).body.versions.map((v) => v.version)
    expect(versions).toEqual([2, 1])
    const [{ id: old }] = (await p.w.t.admin`select object_id as id from knowledge_versions where file_id = ${first.id} and version = 1`) as [{ id: string }]
    p.w.clock.now += 86_400_000
    const done = await publishIt(first.id)
    expect({ status: done.status, error: done.body.error }).toEqual({ status: 200, error: undefined })
    expect(done.body).toMatchObject({ documentId: null, file: { id: first.id, projectId: p.project.id, status: 'ready', currentVersion: 2 } })
    const seen = await detail('eddie', first.id)
    expect(seen.body.versions.map((v) => ({ version: v.version, at: new Date(v.uploadedAt).getTime() }))).toEqual([{ version: 2, at: p.w.clock.now }])
    expect(await textOf('eddie', first.id)).toContain('saffron plan')
    expect(await found('eddie', 'saffron plan')).toEqual([first.id])
    expect((await call('eddie', 'GET', p.org(`/knowledge/${first.id}/versions/2/download`))).status).toBe(302)
    expect((await call('eddie', 'GET', p.org(`/knowledge/${first.id}/versions/1/download`))).status).toBe(404)
    expect((await p.w.t.admin`select 1 from objects where id = ${old} and state = 'ready'`).length).toBe(0)
    expect(await readsAs('eddie', `Old${SECRET}`)).toEqual([])
    expect(refused(await publishIt((await p.upload(p.P.pia, area, name('no-page'), '# No page\n')).id, { to: { kind: 'requirements' } }))).toEqual(conflict('not_a_page'))
  })

  test('an email goes with what was attached to it, which does not go alone', async () => {
    const eml = emlFile({ subject: 'Offer', from: ['Ada', 'ada@acme.test'], to: [['Ben', 'ben@globex.test']], date: '2026-03-05T09:30:00Z', text: 'The vermilion tier starts in April.', attachments: [{ name: 'terms.txt', bytes: 'The cobalt terms hold for two years.' }] })
    // the project has a file with the name of the attachment already
    await p.note(p.P.eddie, p.project.id, 'terms.txt.md', '# Other\n')
    const mail = await p.upload(p.P.pia, area, `offer-${++n}.eml`, eml, undefined, 'message/rfc822')
    for (let i = 0; i < 4; i++) await p.runJobs()
    // personal data in an email waits for a decision, which its person takes
    for (const f of (await p.w.t.admin`select f.id, f.current_version as version from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version = f.current_version where (f.id = ${mail.id} or f.attached_to = ${mail.id}) and v.personal_data in ('held', 'listed')`) as Array<{ id: string; version: number }>) {
      const kept = await call('pia', 'POST', p.org(`/knowledge/${f.id}/personal-data`), { decision: 'keep', reason: 'needed_for_work', version: f.version })
      expect([kept.status, kept.body.error]).toEqual([200, undefined])
    }
    for (let i = 0; i < 4; i++) await p.runJobs()
    const [attached] = (await p.w.t.admin`select id, name, project_id as "projectId" from knowledge_files where attached_to = ${mail.id}`) as Array<{ id: string; name: string; projectId: string }>
    expect(attached).toMatchObject({ projectId: area })
    expect(refused(await publishIt(attached!.id))).toEqual(conflict('attached'))
    expect((await detail('eddie', attached!.id)).status).toBe(404)
    const done = await publishIt(mail.id)
    expect({ status: done.status, error: done.body.error }).toEqual({ status: 200, error: undefined })
    expect((await detail('eddie', attached!.id)).body.file.projectId).toBe(p.project.id)
    expect(await textOf('eddie', attached!.id)).toContain('cobalt terms')
    expect(await found('eddie', 'cobalt terms')).toEqual([attached!.id])
  })
})

describe('publishing a page as a requirement', () => {
  test('makes a feature document under another one, and the page leaves the area', async () => {
    const made = async (title: string, parent?: string) => {
      const res = await call('eddie', 'POST', p.of(p.project.id, '/documents'), { kind: 'feature', name: `f-${++n}`, title })
      expect(res.status).toBe(201)
      if (parent) expect((await call('eddie', 'PATCH', p.org(`/documents/${res.body.id}/position`), { parentId: parent })).status).toBe(200)
      return res.body.id as string
    }
    const checkout = await made('Checkout')
    const was = `Was${SECRET}${Date.now().toString(36)}`
    const note = await page('gift-cards', `# Gift cards\n\n${was}\n`)
    await p.runJobs(note.id)
    await p.write(note.documentId, '# Gift cards\n\nA buyer pays with a gift card.\n\n## Rules\n\n- A card holds at most 500 euros.\n', p.P.pia)
    const done = await publishIt(note.id, { to: { kind: 'requirements', parentId: checkout }, name: 'Gift cards' })
    expect({ status: done.status, error: done.body.error }).toEqual({ status: 200, error: undefined })
    expect(done.body.file).toBeNull()
    const id = done.body.documentId as string
    const tree = (await call('eddie', 'GET', p.of(p.project.id, '/features/tree'))).body.items as Array<{ id: string; parentId: string | null; title: string }>
    expect(tree.find((t) => t.id === id)).toMatchObject({ parentId: checkout, title: 'Gift cards' })
    const doc = await call('eddie', 'GET', p.org(`/documents/${id}`))
    expect([doc.status, doc.body.kind, doc.body.name]).toEqual([200, 'feature', 'gift-cards'])
    expect(doc.text).toContain('at most 500 euros')
    // no trace of what it said before, and the private page is gone
    expect(await readsAs('eddie', was)).toEqual([])
    expect((await detail('pia', note.id)).status).toBe(404)
    expect((await call('pia', 'GET', p.of(area, '/knowledge'))).body.items.map((f: { id: string }) => f.id)).not.toContain(note.id)
    expect((await call('eddie', 'GET', p.org(`/documents/${id}/versions`))).body.items).toHaveLength(1)
    expect(await audits(note.id, 'specs.knowledge.file_published')).toEqual([{ actorId: p.P.pia.userId, details: { project_id: p.project.id, as: 'requirement', document_id: id } }])
    // the project's search finds it: its indexing is queued like that of any new document
    const [told] = (await p.w.t.admin`select id from spec_activity where object_id = ${id} and verb = 'specs.project_document.created'`) as Array<{ id: string }>
    expect((await p.w.t.admin`select 1 from jobs where kind = 'specs.activity.search.index' and payload::text like ${`%${told!.id}%`}`) as unknown[]).toHaveLength(1)
    await p.w.t.db.withOrg(p.A, (tx) => indexDocument(tx, id))
    const hits = await call('eddie', 'GET', p.org(`/specs-search?q=${encodeURIComponent('buyer pays')}&projectId=${p.project.id}`))
    expect((hits.body.items as Array<{ documentId?: string }>).map((h) => h.documentId)).toEqual([id])

    // a second one of the same name gets another file name, at the top
    const again = await page('gift', '# Not before May\n\nAnother idea.\n')
    const second = await publishIt(again.id, { to: { kind: 'requirements' }, name: 'Gift cards' })
    expect(second.status).toBe(200)
    const other = await call('eddie', 'GET', p.org(`/documents/${second.body.documentId}`))
    expect(other.body.name).toBe('gift-cards-2')
    // a heading that is not only the name of the page is not lost
    expect(other.text).toContain('# Gift cards\\n\\n## Not before May\\n\\nAnother idea.')

    // without a name it has that of the page, not that of a file
    const plain = await page('vouchers', '# Vouchers\n\nA third one.\n')
    const third = await publishIt(plain.id, { to: { kind: 'requirements' } })
    const named = (await call('eddie', 'GET', p.of(p.project.id, '/features/tree'))).body.items as Array<{ id: string; title: string }>
    expect(plain.name).toEndWith('.md')
    expect(named.find((t) => t.id === third.body.documentId)?.title).toBe(plain.name.slice(0, -'.md'.length))
  })

  test("DPH-2: with specs.full_depth it gets the sections of the project's template that it does not have, and no word of it changes", async () => {
    const own = ['# Loans', '', 'A person borrows a book.', '', '## Rules', '', '- For 14 days.', '', '## Later', '', '- Magazines.']
    const markdown = async (body: string) => {
      const note = await page('loans', body)
      const { documentId } = await publish(envWith({ fullDepth: true }), actor(), p.A, note.id, { to: { kind: 'requirements' }, name: 'Loans' })
      return ((await p.w.t.admin`select markdown from spec_documents where id = ${documentId}`) as [{ markdown: string }])[0].markdown
    }
    const made = await markdown(`${own.join('\n')}\n`)
    expect(made.match(/^## .*$/gm)).toEqual(['## Overview', '## Words', '## Requirements', '## Rules', '## Not part of this', '## Later'])
    expect(own.filter((line) => !made.split('\n').includes(line))).toEqual([])
  })

  test('not under a document that is gone or too deep, and not without the right to write requirements', async () => {
    const note = await page('deep', '# Deep\n')
    const before = await stateOf(note.id)
    expect((await publishIt(note.id, { to: { kind: 'requirements', parentId: Bun.randomUUIDv7() } })).status).toBe(404)
    let parent: string | null = null
    for (let level = 1; level <= 5; level++) {
      const res = await call('eddie', 'POST', p.of(p.project.id, '/documents'), { kind: 'feature', name: `level-${++n}`, title: `Level ${level}` })
      if (parent) expect((await call('eddie', 'PATCH', p.org(`/documents/${res.body.id}/position`), { parentId: parent })).status).toBe(200)
      parent = res.body.id as string
    }
    expect(refused(await publishIt(note.id, { to: { kind: 'requirements', parentId: parent } }))).toMatchObject({ code: 'tree_invalid', reason: 'too_deep' })
    expect(await stateOf(note.id)).toEqual({ ...(before as object), documents: expect.any(Number) })
  })
})

describe('keeping a new file private', () => {
  const inProject = (what: string, text: string) => p.upload(p.P.pia, p.project.id, name(what), text)
  const may = async (fileId: string) => (await detail('pia', fileId)).body.mayKeepPrivate === true

  test('takes it out of the project while nobody else opened it, whatever its state', async () => {
    const file = await inProject('offer', '# Offer\n\nThe amaranth price is nine.\n')
    expect(await may(file.id)).toBe(true)
    const name0 = (await detail('pia', file.id)).body.file.name
    // others see its name in the list, which opens nothing
    expect((await call('eddie', 'GET', p.of(p.project.id, '/knowledge'))).body.items.map((f: { id: string }) => f.id)).toContain(file.id)
    const kept = await keepIt(file.id)
    expect({ status: kept.status, error: kept.body.error }).toEqual({ status: 200, error: undefined })
    expect(kept.body.file).toMatchObject({ id: file.id, projectId: area, private: { projectId: p.project.id }, status: 'processing' })
    await p.runJobs(file.id)
    expect((await detail('pia', file.id)).body.file.status).toBe('ready')
    expect(await may(file.id)).toBe(false)
    for (const who of ['owner', 'admin', 'lead', 'eddie', 'vic', 'look'] as Who[]) expect([who, (await detail(who, file.id)).status]).toEqual([who, 404])
    expect(await found('eddie', 'amaranth price')).toEqual([])
    expect(await readsAs('eddie', 'amaranth')).toEqual([])
    expect(refused(await keepIt(file.id))).toEqual(conflict('already_private'))
    expect(await audits(file.id, 'specs.knowledge.file_kept_private')).toEqual([{ actorId: p.P.pia.userId, details: { project_id: p.project.id } }])
    // the project's activity still says that a file was added, and not which
    const activity = await call('eddie', 'GET', p.of(p.project.id, '/activity?limit=50'))
    expect([activity.status, activity.text.includes(name0)]).toEqual([200, false])
    // and it can be published again
    expect((await publishIt(file.id)).body.file.projectId).toBe(p.project.id)
    expect(await may(file.id)).toBe(false)
  })

  test('a page goes with its editor text, and nothing of it stays in the project', async () => {
    const word = `Keep${SECRET}${Date.now().toString(36)}`
    const note = await page('kept', `# Kept\n\n${word}\n`, p.project.id)
    await p.runJobs(note.id)
    await p.write(note.documentId, `# Kept\n\n${word} and more.\n`, p.P.pia)
    const kept = await keepIt(note.id)
    expect({ status: kept.status, error: kept.body.error }).toEqual({ status: 200, error: undefined })
    expect(await readsAs('eddie', word)).toEqual([])
    expect((await p.w.t.admin`select 1 from spec_documents where id = ${note.documentId}`).length).toBe(0)
    await p.runJobs(note.id)
    expect(await textOf('pia', note.id)).toContain(`${word} and more`)
    expect((await p.ticket(p.P.pia, kept.body.file.documentId ?? (await detail('pia', note.id)).body.file.documentId!)).status).toBe(201)
  })

  test('not once somebody else opened it, in any way', async () => {
    const ways: Array<[string, (file: { id: string }, documentId: string) => Promise<number>]> = [
      ['its page', async (f) => (await call('eddie', 'GET', p.org(`/knowledge/${f.id}`))).status],
      ['its text', async (f) => (await call('vic', 'GET', p.org(`/knowledge/${f.id}/text`))).status],
      ['a download', async (f) => ((await call('look', 'GET', p.org(`/knowledge/${f.id}/versions/1/download`))).status === 302 ? 200 : 0)],
      ['the search', async () => ((await found('eddie', 'periwinkle order')).length > 0 ? 200 : 0)],
      ['its document', async (_f, d) => (await call('eddie', 'GET', p.org(`/documents/${d}/knowledge-note`))).status],
      ['the editor', async (_f, d) => ((await p.ticket(p.P.eddie, d)).status === 201 ? 200 : 0)],
    ]
    for (const [what, open] of ways) {
      const note = await page('open', '# Open\n\nThe periwinkle order is late.\n', p.project.id)
      await p.runJobs(note.id)
      expect({ what, may: await may(note.id) }).toEqual({ what, may: true })
      expect({ what, status: await open(note, note.documentId) }).toEqual({ what, status: 200 })
      expect({ what, may: await may(note.id), ...refused(await keepIt(note.id)) }).toEqual({ what, may: false, ...conflict('opened') })
      expect((await call('pia', 'DELETE', p.org(`/knowledge/${note.id}`))).status).toBe(204)
    }
    // who gets a 404 has opened nothing
    const note = await page('closed', '# Closed\n', p.project.id)
    for (const who of ['nora', 'outsider'] as Who[]) expect((await detail(who, note.id)).status).toBe(404)
    expect(await may(note.id)).toBe(true)
    expect((await keepIt(note.id)).status).toBe(200)
  })

  test("not somebody else's, not one of the organisation, and not one that a script added", async () => {
    const eddies = await p.upload(p.P.eddie, p.project.id, name('eddies'), '# Of Eddie\n')
    expect(refused(await keepIt(eddies.id))).toEqual(conflict('opened'))
    // Pia asked, so Eddie cannot keep it any more either
    expect(refused(await keepIt(eddies.id, 'eddie'))).toEqual(conflict('opened'))
    const org = await call('owner', 'POST', p.org('/knowledge/notes'), { name: name('org'), markdown: '# Of all\n' })
    expect(org.status).toBe(201)
    expect(refused(await keepIt(org.body.file.id, 'owner'))).toEqual(conflict('opened'))
    // a new version by another person is theirs too
    const file = name('both')
    const first = await p.upload(p.P.pia, p.project.id, file, '# One\n')
    expect((await p.upload(p.P.eddie, p.project.id, file, '# Two\n')).id).toBe(first.id)
    expect(refused(await keepIt(first.id))).toEqual(conflict('opened'))
    for (const who of ['vic', 'look'] as Who[]) expect([who, (await keepIt(eddies.id, who)).status]).toEqual([who, 403])
    for (const who of ['nora', 'outsider'] as Who[]) expect([who, (await keepIt(eddies.id, who)).status]).toEqual([who, 404])
  })

  test('not once something of the project rests on it', async () => {
    const feature = (await call('pia', 'POST', p.of(p.project.id, '/documents'), { kind: 'feature', name: `uses-${++n}`, title: 'Uses it' })).body.id as string
    const file = await inProject('used', '# Used\n')
    expect((await call('pia', 'POST', p.org(`/documents/${feature}/knowledge-links`), { fileId: file.id })).status).toBeLessThan(300)
    expect(refused(await keepIt(file.id))).toEqual(conflict('in_use'))
    const note = await page('asked', '# Asked\n', p.project.id)
    expect((await call('pia', 'POST', p.org(`/documents/${note.documentId}/comment-threads`), { anchor: { type: 'document' }, body: 'Who knows?' })).status).toBe(201)
    expect(refused(await keepIt(note.id))).toEqual(conflict('in_use'))
    // SOU-5: everybody of the project reads what a file of change requests asked for, beside the rule
    const requests = await inProject('requests', '# CR-7\n\nRefunds within an hour.\n')
    await p.w.t.admin`
      insert into rule_wishes (id, org_id, project_id, kind, file_id, key, name, body, outcome, digest, created_at, updated_at)
      values (${Bun.randomUUIDv7()}, ${p.A}, ${p.project.id}, 'request', ${requests.id}, 'CR-7', 'CR-7', 'Refunds within an hour.', 'done', ${'0'.repeat(32)}, now(), now())`
    expect(refused(await keepIt(requests.id))).toEqual(conflict('in_use'))
  })

  /** What an agent leaves after it read the file (specs/meetings/store.ts). */
  const decidedIn = async (fileId: string) => {
    const [reading, point] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await p.w.t.admin`
      insert into spec_meeting_readings (id, org_id, project_id, file_id, file_version, words_hash, parts, parts_read, started_by, started_at, updated_at)
      values (${reading}, ${p.A}, ${p.project.id}, ${fileId}, 1, ${'0'.repeat(64)}, 1, 1, ${p.P.pia.userId}, now(), now())`
    await p.w.t.admin`
      insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, title, text, short, quote)
      values (${point}, ${p.A}, ${p.project.id}, ${reading}, ${fileId}, 0, 1, 'page', 'Tansy', 'The tansy waits.', 'the tansy waits', 'The tansy waits until spring.')`
    return point
  }
  test('a meeting in which an agent looked for decisions, until one of them became something or somebody was asked', async () => {
    const pointsAs = async (who: Who, fileId: string) => {
      const { status, body } = await call(who, 'GET', p.of(p.project.id, `/meetings/${fileId}`))
      return { status, notReadable: body.notReadable, points: body.points?.length }
    }
    const words = '# Weekly\n\nThe tansy waits until spring.\n'
    for (const meeting of [await page('meeting', words, p.project.id), await p.upload(p.P.pia, p.project.id, name('transcript'), words)]) {
      await p.runJobs(meeting.id)
      await decidedIn(meeting.id)
      expect(await pointsAs('pia', meeting.id)).toEqual({ status: 200, notReadable: null, points: 1 })
      expect((await keepIt(meeting.id)).status).toBe(200)
      expect(await p.w.t.admin`select id from spec_meeting_readings where file_id = ${meeting.id}`).toHaveLength(0)
      expect(await p.w.t.admin`select id from spec_meeting_points where file_id = ${meeting.id}`).toHaveLength(0)
      expect((await pointsAs('eddie', meeting.id)).status).toBe(404)
      expect(await pointsAs('pia', meeting.id)).toEqual({ status: 200, notReadable: 'private', points: 0 })
      // a page is indexed once in five seconds
      p.w.clock.now += 6_000
      await p.runJobs(meeting.id)
      // an agent can look for them again once everybody reads it
      expect((await publishIt(meeting.id)).status).toBe(200)
      p.w.clock.now += 6_000
      await p.runJobs(meeting.id)
      expect(await pointsAs('eddie', meeting.id)).toEqual({ status: 200, notReadable: null, points: 0 })
    }

    for (const state of ['asked', 'done']) {
      const used = await page(state, '# Weekly\n\nThe tansy waits until spring.\n', p.project.id)
      const point = await decidedIn(used.id)
      await p.w.t.admin`update spec_meeting_points set state = ${state} where id = ${point}`
      expect({ state, ...refused(await keepIt(used.id)) }).toEqual({ state, ...conflict('in_use') })
      await p.w.t.admin`update spec_meeting_points set state = 'dropped' where id = ${point}`
      expect({ state, status: (await keepIt(used.id)).status }).toEqual({ state, status: 200 })
    }
  })

  test('while an agent still writes down what it found, it waits for that', async () => {
    const meeting = await page('written', '# Weekly\n', p.project.id)
    const point = await decidedIn(meeting.id)
    let kept: ReturnType<typeof keepIt> | undefined
    await p.w.t.admin.begin(async (tx) => {
      await tx`select id from spec_meeting_points where id = ${point} for update`
      kept = keepIt(meeting.id)
      await p.until(async () => (await p.w.t.admin`select 1 from pg_stat_activity where wait_event_type = 'Lock' and query ilike '%spec_meeting_points%' and query not ilike '%pg_stat_activity%'`).length > 0, 'the one who waits for the point')
      // a new row about the file needs the file
      await tx`
        insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, title, text, short, quote)
        select ${Bun.randomUUIDv7()}, org_id, project_id, reading_id, file_id, 0, 2, 'page', 'Yarrow', 'The yarrow waits.', 'the yarrow waits', 'The yarrow waits.' from spec_meeting_points where id = ${point}`
    })
    expect((await kept!).status).toBe(200)
    expect(await p.w.t.admin`select id from spec_meeting_points where file_id = ${meeting.id}`).toHaveLength(0)
  })

  test('whatever names a file in the database is thought of here', async () => {
    const rows = (await p.w.t.admin`
      select c.conrelid::regclass::text || '.' || a.attname as name from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[2]
      where c.confrelid = 'knowledge_files'::regclass order by 1`) as Array<{ name: string }>
    // of the project, which rests on it: `isInUse` asks for each of these before a file is kept private
    const uses = [
      'demand_sections.file_id', 'demands.file_id', 'design_standards.file_id', 'knowledge_files.superseded_by', 'knowledge_links.file_id', 'old_spec_files.copy_of', 'old_spec_files.file_id', 'open_point_sides.file_id', 'recovery_orders.file_id', 'recovery_promises.file_id',
      'requirement_sources.file_id', 'rule_wishes.file_id', 'spec_meeting_points.file_id', 'spec_meeting_questions.file_id', 'spec_past_versions.proof_file_id', 'vendor_upgrade_findings.said_file', 'vendor_upgrade_notes.file_id',
    ]
    // what the file is made of or was read from it, and what is asked again in the other place: nobody reads these rows who cannot read the file.
    // `recovery_reads` (SOU-1) says which parts a long run was given, without a word of them: what it wrote from them has its sources, which count above.
    // `company_draft_papers` (DRF-3) says the same of a draft of the company map: a sentence that came into the map is shown to nobody who may not open the file (company-map/papers/hide.ts).
    // `meeting_arrivals` (KNW-6) names a file that came for one person alone, who alone reads the row (its policy `own_rows`)
    const own = [
      'company_draft_papers.file_id', 'knowledge_chapters.file_id', 'knowledge_chunks.file_id', 'knowledge_files.attached_to', 'knowledge_fingerprints.file_id', 'knowledge_folders.page_id', 'knowledge_pages.file_id', 'knowledge_parts.file_id', 'knowledge_passages.file_id',
      'knowledge_picture_descriptions.file_id', 'knowledge_reads.file_id', 'knowledge_recording_parts.file_id', 'knowledge_recordings.file_id', 'knowledge_similar_files.file_id', 'knowledge_similar_files.other_id', 'knowledge_version_texts.file_id',
      'knowledge_versions.file_id', 'meeting_arrivals.file_id', 'outside_action_lists.file_id', 'program_given_files.file_id', 'recovery_reads.file_id', 'spec_meeting_readings.file_id',
    ]
    // these come with a source of a requirement, which counts above; a ticket's file is brought once more for the next person who needs it
    const others = ['requirement_source_files.file_id', 'requirement_source_files.now_file_id', 'tracker_files.file_id']
    expect(rows.map((r) => r.name)).toEqual([...uses, ...own, ...others].sort())
    const asked = await Bun.file(new URL('../../../knowledge/private/service.ts', import.meta.url)).text()
    for (const name of uses) expect(asked).toMatch(new RegExp(`from ${name.split('.')[0]} x where [^\n]*x\\.${name.split('.')[1]} = `))
  })

  test('gets a number when the area has a file of its name', async () => {
    const mine = await page('same', '# Mine\n')
    const theirs = await p.note(p.P.pia, p.project.id, mine.name, '# The project\n')
    const kept = await keepIt(theirs.id)
    expect(kept.status).toBe(200)
    expect(kept.body.file.name).toBe(mine.name.replace('.md', ' (2).md'))
  })
})

describe('a private copy', () => {
  test('of a page and of a file, also by a Viewer, is theirs alone; the original stays as it is', async () => {
    const note = await p.note(p.P.eddie, p.project.id, name('guide'), '# Guide\n\nThe heliotrope rule.\n')
    const text = '# Table\n\nThe celadon rule.\n'
    const file = await p.upload(p.P.eddie, p.project.id, name('table'), text)
    expect(refused(await copyIt(file.id))).toEqual(conflict('not_ready'))
    await p.runJobs(note.id, file.id)
    const before = [await stateOf(note.id), await stateOf(file.id)]
    const vics = await p.areaOf(p.P.vic)
    for (const from of [note, file]) {
      const made = await copyIt(from.id, 'vic')
      expect({ status: made.status, error: made.body.error }).toEqual({ status: 201, error: undefined })
      const copy = made.body.file as KnowledgeFile
      expect(copy).toMatchObject({ projectId: vics, private: { projectId: p.project.id } })
      expect(copy.id).not.toBe(from.id)
      await p.runJobs(copy.id)
      expect(await textOf('vic', copy.id)).toContain(from === note ? 'heliotrope' : 'celadon')
      for (const who of ['owner', 'lead', 'eddie', 'pia'] as Who[]) expect([who, (await detail(who, copy.id)).status]).toEqual([who, 404])
      expect(await audits(copy.id, 'specs.knowledge.private_copy_made')).toEqual([{ actorId: p.P.vic.userId, details: { project_id: p.project.id, from_file_id: from.id } }])
      // the copy is written to, the original is not
      expect(((await copyIt(from.id, 'vic')).body.file as KnowledgeFile).name).toBe(copy.name.replace('.md', ' (2).md'))
    }
    const [bytes] = (await p.w.t.admin`select sha256 from knowledge_versions v join knowledge_files f on f.id = v.file_id where f.project_id = ${vics} and f.kind = 'file' limit 1`) as Array<{ sha256: string }>
    expect(bytes!.sha256).toBe(createHash('sha256').update(text).digest('hex'))
    expect([await stateOf(note.id), await stateOf(file.id)].map((s) => ({ ...(s as object), documents: 0 }))).toEqual(before.map((s) => ({ ...(s as object), documents: 0, file: expect.anything() })))
  })

  test("of one of the organisation's own files; not of what the person cannot read, or only some may open", async () => {
    const org = await call('owner', 'POST', p.org('/knowledge/notes'), { name: name('org-guide'), markdown: '# For all\n\nThe org rule.\n' })
    expect((await copyIt(org.body.file.id)).body.file.projectId).toBe(area)
    const note = await p.note(p.P.eddie, p.project.id, name('closed'), '# Closed\n')
    for (const who of ['nora', 'outsider'] as Who[]) expect([who, (await copyIt(note.id, who)).status]).toEqual([who, 404])
    expect((await copyIt(note.id, 'look')).status).toBe(403)
    expect((await copyIt(Bun.randomUUIDv7())).status).toBe(404)
    const mine = await page('own', `# Own ${SECRET}\n`)
    expect((await copyIt(mine.id, 'eddie')).status).toBe(404)
    expect((await copyIt(mine.id)).status).toBe(404)
    const file = await p.upload(p.P.eddie, p.project.id, name('limited'), '# Limited\n')
    await p.runJobs(file.id)
    await p.w.t.admin`update knowledge_files set access_state = 'unknown' where id = ${file.id}`
    expect([404, 409]).toContain((await copyIt(file.id)).status)
  })

  test('not of what only some people of the project may open, nor of what is below it; also not by one of them', async () => {
    const [deal, below, open] = [await p.note(p.P.eddie, p.project.id, name('deal'), '# Deal\n'), await p.note(p.P.eddie, p.project.id, name('below'), '# Below\n'), await p.note(p.P.eddie, p.project.id, name('open'), '# Open\n')]
    const file = await p.upload(p.P.eddie, p.project.id, name('limited-table'), '# Table\n')
    await p.runJobs(deal.id, below.id, open.id, file.id)
    for (const item of [below, file]) expect((await call('eddie', 'POST', p.org(`/knowledge-places/${p.project.id}/tree/moves`), { item: { fileId: item.id }, under: { fileId: deal.id } })).status).toBe(200)
    const list = async (fileIds: string[], isLimited: boolean) => {
      const id = Bun.randomUUIDv7()
      await p.w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${id}, ${p.A}, ${p.project.id}, ${`Contract ${id}`}, 'contract', ${isLimited}, ${`{${fileIds.join(',')}}`}::uuid[])`
      await p.w.t.admin`insert into demand_list_members (org_id, list_id, user_id) values (${p.A}, ${id}, ${p.P.pia.userId})`
      return id
    }
    // a list that everybody may open limits nothing
    await list([deal.id, open.id], false)
    for (const item of [deal, below, file]) expect((await copyIt(item.id)).status).toBe(201)
    const limiting = await list([deal.id], true)
    for (const item of [deal, below, file]) expect([(await detail('pia', item.id)).status, refused(await copyIt(item.id))]).toEqual([200, conflict('limited')])
    // who may not open it does not hear that it is limited
    for (const item of [deal, below, file]) expect((await copyIt(item.id, 'vic')).status).toBe(404)
    expect((await copyIt(open.id)).status).toBe(201)
    await p.w.t.admin`delete from demand_lists where id = ${limiting}`
    expect((await copyIt(below.id)).status).toBe(201)
  })
})
