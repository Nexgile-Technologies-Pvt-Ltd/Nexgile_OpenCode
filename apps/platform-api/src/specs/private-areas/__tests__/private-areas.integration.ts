/**
 * KNW-3 on PostgreSQL through a real Bun server and the co-editing service: the private area of a person in a project.
 *
 * - One for each person and project, also when two requests make it at once; no list of projects, key, route or count shows it.
 * - Its person writes notes there in the editor, uploads files, keeps folders, comments and versions, as in a project's knowledge.
 * - Everybody else gets 404: the organisation's owner and admin, the project's Owner, its other people, another organisation. The
 *   database's own login sees no row of it for any of them, in any table (every table is read, so one added later is in the test).
 * - Who loses their role on the project loses the area, and finds it as it was when they are back.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { asPlatform, forModel, NEXGILE_MODEL, withoutPrivateArea, withPrivateArea, type OrgTx, type OrgTxOptions } from '@nexgile/db'
import { putMember, removeMember } from '../../store.ts'
import { ensurePrivateArea, findPrivateArea, projectOfArea } from '../store.ts'
import { privateWorld, SECRET, type NoteFile, type PrivateWorld, type Who } from './world.ts'

setDefaultTimeout(60_000)

let p: PrivateWorld
let area = ''
let note: NoteFile
let file: { id: string }
let folderId = ''
let threadId = ''

beforeAll(async () => {
  p = await privateWorld()
  area = await p.areaOf(p.P.pia)
  const folder = await p.app.call(p.P.pia, 'POST', p.of(area, '/knowledge-folders'), { name: `Ideas ${SECRET}` })
  expect(folder.status).toBe(201)
  folderId = folder.body.folder.id
  note = await p.note(p.P.pia, area, `idea-${SECRET}.md`, `# Idea ${SECRET}\n\nA payment page without ${SECRET} steps.\n`, folderId)
  file = await p.upload(p.P.pia, area, `list-${SECRET}.md`, `# List\n\nWhat ${SECRET} costs, by month and by country.\n`, folderId)
  expect(await p.runJobs()).toEqual(['ready', 'ready'])
  const thread = await p.app.call(p.P.pia, 'POST', p.org(`/documents/${note.documentId}/comment-threads`), { anchor: { type: 'document' }, body: `Ask ${SECRET} later` })
  expect(thread.status).toBe(201)
  threadId = thread.body.id
  await p.write(note.documentId, `# Idea ${SECRET}\n\nA payment page with one ${SECRET} step.\n`, p.P.pia)
  expect(await p.runJobs()).toEqual(['ready'])
}, 120_000)
afterAll(() => p?.close(), 60_000)
// Notes and uploads are limited per person and hour: every test starts in a new hour
beforeEach(() => {
  p.w.clock.now += 3_601_000
})

const others: Who[] = ['owner', 'admin', 'lead', 'eddie', 'vic', 'look', 'nora', 'outsider']
const status = async (who: Who, method: string, path: string, body?: unknown) => (await p.app.call(p.P[who], method, path, body)).status

/** What one transaction of the platform's login reads of the area, over every table there is: the rows that hold one of these words. */
async function rowsWith(words: readonly string[], run: (fn: (tx: OrgTx) => Promise<Record<string, number>>) => Promise<Record<string, number>>): Promise<Record<string, number>> {
  const tables = (await p.w.t.admin`
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    where c.relkind in ('r', 'p') and not c.relispartition and has_table_privilege('nexgile_app', c.oid, 'select') order by 1`) as Array<{ name: string }>
  expect(tables.length).toBeGreaterThan(300)
  return run(async (tx) => {
    const out: Record<string, number> = {}
    for (const { name } of tables) {
      const text = [`select count(*)::int as n from "${name}" t where to_jsonb(t)::text ~ `, '']
      const [row] = await tx.sql<{ n: number }>(Object.defineProperty(text, 'raw', { value: text }) as unknown as TemplateStringsArray, words.join('|'))
      if (row!.n > 0) out[name] = row!.n
    }
    return out
  })
}
const as = (opts: OrgTxOptions, orgId = p.A) => (fn: (tx: OrgTx) => Promise<Record<string, number>>) => p.w.t.db.withOrg(orgId, fn, opts)

describe('the area', () => {
  test('is one for each person and project, also when it is made twice at once; everybody has their own', async () => {
    const at = new Date(p.w.clock.now)
    const make = (who: Who) => p.w.t.db.withOrg(p.A, (tx) => ensurePrivateArea(tx, { projectId: p.project.id, userId: p.P[who].userId, now: at }), { userId: p.P[who].userId })
    const twice = await Promise.all([make('eddie'), make('eddie'), make('eddie'), make('eddie')])
    expect(new Set(twice.map((a) => a.id)).size).toBe(1)
    expect(twice[0]).toEqual({ id: twice[0]!.id, projectId: p.project.id })
    expect((await make('pia')).id).toBe(area)
    expect(twice[0]!.id).not.toBe(area)
    const rows = (await p.w.t.admin`select kind, visibility, key, private_of, private_to, created_by from spec_projects where id = ${area}`) as Array<Record<string, unknown>>
    expect(rows).toEqual([{ kind: 'private', visibility: 'private', key: expect.stringMatching(/^[A-Z][A-Z0-9]{5}$/), private_of: p.project.id, private_to: p.P.pia.userId, created_by: p.P.pia.userId }])
    // each finds only their own, and nobody somebody else's
    const find = (who: Who) => p.w.t.db.withOrg(p.A, async (tx) => ({ mine: (await findPrivateArea(tx, p.project.id, p.P[who].userId))?.id ?? null, pias: await findPrivateArea(tx, p.project.id, p.P.pia.userId), of: await projectOfArea(tx, area) }), { userId: p.P[who].userId })
    expect(await find('pia')).toEqual({ mine: area, pias: { id: area, projectId: p.project.id }, of: p.project.id })
    expect(await find('eddie')).toEqual({ mine: twice[0]!.id, pias: null, of: null })
    expect(await find('owner')).toEqual({ mine: null, pias: null, of: null })
  })

  test('is in no list, count or address of projects, for its person neither', async () => {
    const [{ key }] = (await p.w.t.admin`select key from spec_projects where id = ${area}`) as [{ key: string }]
    for (const who of ['pia', ...others.filter((o) => o !== 'outsider')] as Who[]) {
      const list = await p.app.call(p.P[who], 'GET', p.org('/spec-projects?limit=100'))
      expect({ who, status: list.status, ids: (list.body.items as Array<{ id: string }>).map((i) => i.id) }).toEqual({ who, status: 200, ids: who === 'nora' ? [] : [p.project.id] })
      const routes: Record<string, number> = {
        project: await status(who, 'GET', p.of(area)),
        byKey: await status(who, 'GET', p.org(`/spec-projects/by-key/${key}`)),
        members: await status(who, 'GET', p.of(area, '/members')),
        specs: await status(who, 'GET', p.of(area, '/specs')),
        newSpec: await status(who, 'POST', p.of(area, '/specs'), { name: 'Sneaky', type: 'feature' }),
        update: await status(who, 'PATCH', p.of(area), { name: 'Renamed' }),
        archive: await status(who, 'DELETE', p.of(area)),
        activity: await status(who, 'GET', p.of(area, '/activity')),
        items: await status(who, 'GET', p.of(area, '/work-items')),
      }
      for (const [route, code] of Object.entries(routes)) expect({ who, route, code }).toEqual({ who, route, code: 404 })
    }
    expect((await p.w.t.admin`select 1 from spec_projects where id = ${area} and archived_at is null and name = 'Only you'`).length).toBe(1)
  })

  test('gives its key to a project of people who ask for it, and keeps what is in it', async () => {
    const [{ key }] = (await p.w.t.admin`select key from spec_projects where id = ${area}`) as [{ key: string }]
    const made = await p.app.call(p.P.owner, 'POST', p.org('/spec-projects'), { name: 'Takes the key', key, visibility: 'private' })
    expect({ status: made.status, key: made.body.key }).toEqual({ status: 201, key })
    const [now] = (await p.w.t.admin`select key from spec_projects where id = ${area}`) as [{ key: string }]
    expect(now.key).not.toBe(key)
    expect(await status('pia', 'GET', p.org(`/documents/${note.documentId}/knowledge-note`))).toBe(200)
    expect(await status('owner', 'DELETE', p.of(made.body.id))).toBe(202)
  })
})

describe('its person', () => {
  test('keeps notes, files and folders there as in a project', async () => {
    const list = await p.app.call(p.P.pia, 'GET', p.of(area, '/knowledge'))
    expect(list.status).toBe(200)
    expect((list.body.items as Array<{ id: string; projectId: string; folderId: string | null; status: string }>).map(({ id, projectId, folderId: f, status: s }) => ({ id, projectId, f, s })).sort((a, b) => (a.id < b.id ? -1 : 1))).toEqual(
      [note.id, file.id].sort().map((id) => ({ id, projectId: area, f: folderId, s: 'ready' })),
    )
    const folders = await p.app.call(p.P.pia, 'GET', p.of(area, '/knowledge-folders'))
    expect((folders.body.folders as Array<{ id: string }>).map((f) => f.id)).toEqual([folderId])
    const opened = await p.app.call(p.P.pia, 'GET', p.org(`/documents/${note.documentId}/knowledge-note`))
    expect(opened.status).toBe(200)
    expect(opened.body.manage).toBe(true)
    // the address of its page is one of the project: nobody has one of the area
    expect(opened.body.project).toEqual({ id: p.project.id, key: p.project.key, name: 'Shop' })
    expect(opened.body.file).toMatchObject({ projectId: area, private: { projectId: p.project.id } })
    expect(opened.body.allowed).toEqual(expect.arrayContaining(['document.read', 'document.edit', 'document.comment', 'version.name', 'version.restore']))
    for (const never of ['member.manage', 'document.share', 'document.approve', 'project.read']) expect(opened.body.allowed).not.toContain(never)
    expect((await p.app.call(p.P.pia, 'GET', p.org(`/knowledge/${file.id}/text`))).text).toContain(SECRET)
    // renamed, moved out of its folder and deleted
    const second = await p.note(p.P.pia, area, 'second.md', '# Second\n', folderId)
    expect((await p.app.call(p.P.pia, 'PATCH', p.org(`/knowledge/${second.id}`), { name: 'renamed.md', folderId: null })).body.file).toMatchObject({ name: 'renamed.md', folderId: null, projectId: area })
    expect(await status('pia', 'DELETE', p.org(`/knowledge/${second.id}`))).toBe(204)
    expect(await status('pia', 'GET', p.org(`/knowledge/${second.id}`))).toBe(404)
  })

  test('types into a note live, names a version and restores it, and answers a comment', async () => {
    const made = await p.note(p.P.pia, area, 'live.md', '# Live\n\nfirst\n')
    const provider = p.connect(p.P.pia, made.documentId)
    await p.until(() => provider.status() === 'synced', 'the connection')
    const named = await p.app.call(p.P.pia, 'POST', p.org(`/documents/${made.documentId}/versions`), { name: 'Before' })
    expect(named.status).toBe(201)
    await p.write(made.documentId, '# Live\n\nsecond\n', p.P.pia)
    expect((await p.app.call(p.P.pia, 'GET', p.org(`/documents/${made.documentId}/markdown`))).text).toContain('second')
    const back = await p.app.call(p.P.pia, 'POST', p.org(`/document-versions/${named.body.id}/restore`), { revision: (await p.app.call(p.P.pia, 'GET', p.org(`/documents/${made.documentId}`))).body.revision })
    expect(back.status).toBe(200)
    expect((await p.app.call(p.P.pia, 'GET', p.org(`/documents/${made.documentId}/markdown`))).text).toContain('first')
    expect(await status('pia', 'POST', p.org(`/comment-threads/${threadId}/comments`), { body: 'Later today.' })).toBe(201)
  })
})

describe('everybody else', () => {
  test('gets 404 for each thing in it, as for something that is not there', async () => {
    for (const who of others) {
      const at = {
        files: await status(who, 'GET', p.of(area, '/knowledge')),
        folders: await status(who, 'GET', p.of(area, '/knowledge-folders')),
        newNote: await status(who, 'POST', p.of(area, '/knowledge/notes'), { name: 'x.md', markdown: 'x' }),
        newFolder: await status(who, 'POST', p.of(area, '/knowledge-folders'), { name: 'x' }),
        file: await status(who, 'GET', p.org(`/knowledge/${file.id}`)),
        text: await status(who, 'GET', p.org(`/knowledge/${file.id}/text`)),
        original: await status(who, 'GET', p.org(`/knowledge/${file.id}/download`)),
        rename: await status(who, 'PATCH', p.org(`/knowledge/${file.id}`), { name: 'mine.md' }),
        remove: await status(who, 'DELETE', p.org(`/knowledge/${file.id}`)),
        folder: await status(who, 'PATCH', p.org(`/knowledge-folders/${folderId}`), { name: 'mine' }),
        note: await status(who, 'GET', p.org(`/documents/${note.documentId}/knowledge-note`)),
        document: await status(who, 'GET', p.org(`/documents/${note.documentId}`)),
        markdown: await status(who, 'GET', p.org(`/documents/${note.documentId}/markdown`)),
        versions: await status(who, 'GET', p.org(`/documents/${note.documentId}/versions`)),
        threads: await status(who, 'GET', p.org(`/documents/${note.documentId}/comment-threads?status=all`)),
        reply: await status(who, 'POST', p.org(`/comment-threads/${threadId}/comments`), { body: 'Me too' }),
        ticket: (await p.ticket(p.P[who], note.documentId)).status,
      }
      for (const [route, code] of Object.entries(at)) expect({ who, route, code }).toEqual({ who, route, code: 404 })
    }
    expect((await p.w.t.admin`select 1 from knowledge_files where id = ${file.id} and status = 'ready' and name like 'list-%'`).length).toBe(1)
  })

  test('gets nothing of its stored files, whose names are in `objects`', async () => {
    const [object] = (await p.w.t.admin`select o.id from objects o join knowledge_versions v on v.object_id = o.id where v.file_id = ${file.id}`) as [{ id: string }]
    const reads = async (who: Who) => [await status(who, 'GET', p.org(`/objects/${object.id}`)), await status(who, 'GET', p.org(`/objects/${object.id}/download-url`)), await status(who, 'POST', p.org(`/objects/${object.id}/complete`))]
    expect((await reads('pia')).slice(0, 2)).toEqual([200, 200])
    for (const who of others) expect({ who, codes: await reads(who) }).toEqual({ who, codes: [404, 404, 404] })
  })

  test('reads no row of it, in no table, whatever a query forgets to ask', async () => {
    const pia = p.P.pia.userId
    const [ids, all] = [[note.documentId, file.id, note.id, area, threadId, folderId], [SECRET, note.documentId, file.id, note.id, area, threadId, folderId]]
    const mine = await rowsWith(all, as({ userId: pia }))
    for (const table of ['spec_projects', 'spec_documents', 'spec_document_versions', 'spec_comment_threads', 'spec_comments', 'spec_activity', 'knowledge_files', 'knowledge_versions', 'knowledge_chunks', 'knowledge_folders']) expect({ table, seen: (mine[table] ?? 0) > 0 }).toEqual({ table, seen: true })
    // Rows that are no part of the area but name it. Everything else that somebody sees of it fails here
    const NAMED: Record<string, string> = {
      audit_events: 'ids and numbers, for the Owners and Admins of the organisation',
      jobs: 'ids, for the worker; no route shows a job',
      objects: 'the stored bytes: who may read them is asked of the file (the test above)',
    }
    const WORDS: Record<string, string> = { objects: 'the name of the stored file: the same' }
    const seen: Array<Record<string, unknown>> = []
    for (const [who, run] of [
      ...others.filter((o) => o !== 'outsider').map((o) => [o, as({ userId: p.P[o].userId })] as const),
      ['nobody', as({})],
      ['a service token that Pia made', as({ userId: pia, isServiceToken: true })],
      ['Pia, for what others get too', as({ userId: pia, privateAreas: 'nobody' })],
      // Its files are kept from everybody else by the readers of a source too: here only the area keeps what hangs on them
      ['work that reads the files of every source, for others too', as({ files: 'platform', privateAreas: 'nobody' })],
      ['a guest with a role on the project', as({ userId: p.guestId })],
      ['the guest, reading what was given to them', (fn: (tx: OrgTx) => Promise<Record<string, number>>) => p.w.t.db.withGuest(p.A, p.guestId, fn)],
      ['another organisation', as({ userId: p.P.outsider.userId }, p.B)],
    ] as const) {
      for (const [table, n] of Object.entries(await rowsWith(ids, run))) if (!(table in NAMED)) seen.push({ who, table, n })
      for (const [table, n] of Object.entries(await rowsWith([SECRET], run))) if (!(table in WORDS)) seen.push({ who, table, n, words: true })
    }
    expect(seen).toEqual([])
  })
})

describe('what reads for a person', () => {
  const sees = (opts: OrgTxOptions) => p.w.t.db.withOrg(p.A, async (tx) => (await tx.named('test.private.sees')`select 1 from knowledge_files where org_id = ${p.A} and id = ${file.id}`).length === 1, opts)
  const pia = () => ({ userId: p.P.pia.userId })

  test('a model only in an answer that nobody else gets; what is made for others never', async () => {
    expect(await sees(pia())).toBe(true)
    expect(await forModel(NEXGILE_MODEL, () => sees(pia()))).toBe(false)
    expect(await withPrivateArea(() => forModel(NEXGILE_MODEL, () => sees(pia())))).toBe(true)
    expect(await withoutPrivateArea(() => sees(pia()))).toBe(false)
    expect(await withoutPrivateArea(() => withPrivateArea(() => sees(pia())))).toBe(false)
    expect(await withPrivateArea(() => sees({ userId: p.P.owner.userId }))).toBe(false)
  })

  test('work of the platform only where it says so', async () => {
    expect(await sees({})).toBe(false)
    expect(await sees({ files: 'platform' })).toBe(true)
    expect(await sees({ privateAreas: 'platform' })).toBe(true)
    expect(await asPlatform(() => sees({}))).toBe(false)
    expect(await asPlatform(() => sees({}), { privateAreas: 'platform' })).toBe(true)
    expect(await withoutPrivateArea(() => asPlatform(() => sees({}), { privateAreas: 'platform' }))).toBe(false)
    // in a transaction, and as before afterwards
    const steps = await p.w.t.db.withOrg(p.A, async (tx) => {
      const n = async () => (await tx.named('test.private.sees')`select 1 from knowledge_files where org_id = ${p.A} and id = ${file.id}`).length
      return [await n(), await tx.openPrivateAreas(n), await n(), await tx.readFilesAs({ userId: p.P.pia.userId }, n), await n(), await tx.readFilesAs('platform', n)]
    }, { userId: p.P.owner.userId })
    expect(steps).toEqual([0, 1, 0, 1, 0, 0])
  })
})

describe('the role on the project', () => {
  test('goes: so does the area. Back: it is there as it was', async () => {
    const own = { userId: p.P.owner.userId, source: 'person' as const }
    const change = (run: (tx: Parameters<typeof putMember>[0]) => Promise<unknown>) => p.w.t.db.withOrg(p.A, run, { userId: own.userId })
    const reads = async () => [await status('pia', 'GET', p.of(area, '/knowledge')), await status('pia', 'GET', p.org(`/documents/${note.documentId}/knowledge-note`)), await status('pia', 'GET', p.org(`/knowledge/${file.id}`))]
    expect(await reads()).toEqual([200, 200, 200])
    await change((tx) => removeMember(tx, p.sctx, own, p.project.id, p.P.pia.userId))
    expect(await reads()).toEqual([404, 404, 404])
    // a Viewer of the project writes in their own area
    await change((tx) => putMember(tx, p.sctx, own, p.project.id, p.P.pia.userId, 'viewer'))
    expect(await reads()).toEqual([200, 200, 200])
    expect(await status('pia', 'POST', p.of(area, '/knowledge/notes'), { name: 'as-a-viewer.md', markdown: '# Mine\n' })).toBe(201)
    expect(await status('pia', 'POST', p.of(p.project.id, '/knowledge/notes'), { name: 'as-a-viewer.md', markdown: '# Not mine\n' })).toBe(403)
    await change((tx) => putMember(tx, p.sctx, own, p.project.id, p.P.pia.userId, 'editor'))
  })

  test('is of a project that is there: with an archived one the area is shut too', async () => {
    const made = await p.app.call(p.P.pia, 'POST', p.org('/spec-projects'), { name: 'Short', key: 'SHORT', visibility: 'private' })
    expect(made.status).toBe(201)
    const at = await p.areaOf(p.P.pia, made.body.id)
    const mine = await p.note(p.P.pia, at, 'mine.md', '# Mine\n')
    expect(await status('pia', 'DELETE', p.of(made.body.id))).toBe(202)
    expect([await status('pia', 'GET', p.of(at, '/knowledge')), await status('pia', 'GET', p.org(`/knowledge/${mine.id}`)), await status('pia', 'GET', p.org(`/documents/${mine.documentId}`))]).toEqual([404, 404, 404])
    expect(await status('pia', 'POST', p.of(made.body.id, '/restore'))).toBe(200)
    expect(await status('pia', 'GET', p.org(`/knowledge/${mine.id}`))).toBe(200)
  })
})
