/**
 * EAS-4 (#2278) against PostgreSQL: a hundred files at once, through the routes, with PLT-17's objects service on the in-memory store.
 *
 * - A chosen folder keeps its folders: 90 files in 7 folders arrive in small requests, each folder is made once; the same folder again
 *   sends nothing, and changed files get a new version of their own, also where two folders have a file of one name.
 * - Below a folder, in 12 levels, in folders that differ in capitals only.
 * - A line that broke asks again: the same upload with a new address, never a second version; what arrived is not sent again.
 * - Before anything is sent: what is here already, what gets a new version, how many there is room for. It writes nothing.
 * - Two people with the same folder at the same moment: every file once.
 * - Rights for every role, another organisation, a script's token; what is refused with 400 and on which field.
 * - The order of reading: one file of somebody else is read between the hundred of the first (PLT-02's worker runs here).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { KNOWLEDGE_FILES_AT_ONCE, KnowledgeAdded, KNOWLEDGE_FILES_PER_REQUEST, KNOWLEDGE_IMAGE_MAX_BYTES, KnowledgeCheckResult, KnowledgeUploadResult, OBJECTS_COMPLETED_AT_ONCE } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { JobRegistry } from '../../jobs/registry.ts'
import { startWorker } from '../../jobs/worker.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { processExtractor } from '../extractor.ts'
import { usageOf } from '../files.ts'
import { extentOf } from '../added.ts'
import { registerKnowledgeJobs } from '../ingest.ts'
import { INGEST_JOB } from '../queue.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let project = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
let n = 0

interface Local {
  name: string
  text: string
  path?: string[]
  type?: string
}
const local = (text: string, name: string, ...path: string[]): Local => ({ name, text, path })
const asked = ({ name, text, path, type = 'text/markdown' }: Local) => ({ name, contentType: type, sizeBytes: Buffer.byteLength(text), sha256: sha(text), ...(path === undefined ? {} : { folderPath: path }) })
const files = (id = project, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${id}/knowledge`

async function newProject(key: string): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createProject(tx, sctx, owner, { name: key, key, description: 'EAS-4', visibility: 'private' })
      for (const [person, role] of [[P.admin, 'admin'], [P.editor, 'editor'], [P.viewer, 'viewer']] as const) await putMember(tx, sctx, owner, made.id, person.userId, role)
      return made.id
    },
    { userId: P.owner.userId },
  )
}

const ask = (list: readonly Local[], { who = P.editor, id = project, ...more }: { who?: Person | null; id?: string; folderId?: string; onlyChanged?: boolean } = {}) =>
  w.call(who, 'POST', files(id), { files: list.map(asked), onlyChanged: true, ...more })

/** Sends a line as the page does: a request for every eight files, the bytes of each, and the word that they are there. */
async function send(list: readonly Local[], { who = P.editor, id = project, folderId, bytes = true }: { who?: Person; id?: string; folderId?: string; bytes?: boolean } = {}) {
  let sent = 0
  const ids: string[] = []
  for (let at = 0; at < list.length; at += 8) {
    const group = list.slice(at, at + 8)
    const res = await ask(group, { who, id, ...(folderId ? { folderId } : {}) })
    expect([res.status, res.body.error ?? null]).toEqual([201, null])
    const answer = KnowledgeUploadResult.parse(res.body)
    ids.push(...answer.files.map((f) => f.id))
    if (!bytes || answer.uploads.length === 0) continue
    await arrive(answer.uploads.map((u) => ({ ...u, text: group[answer.files.findIndex((f) => f.id === u.fileId)]!.text })), who)
    sent += answer.uploads.length
  }
  return { ids, sent }
}
/** The bytes of these uploads arrive, one request says so of all, and the storage looks at each. */
async function arrive(uploads: ReadonlyArray<{ url: string; headers: Record<string, string>; objectId: string; text: string }>, who = P.editor): Promise<void> {
  for (const u of uploads) expect((await w.fetch(u.url, { method: 'PUT', headers: { ...u.headers, 'content-length': String(Buffer.byteLength(u.text)) }, body: u.text })).status).toBe(200)
  const done = await complete(uploads.map((u) => u.objectId), who)
  expect([done.status, done.body.objects.map((o: { state: string }) => o.state)]).toEqual([200, uploads.map(() => 'verifying')])
  for (const u of uploads) await w.deps.objects.verify(A, u.objectId)
}
const complete = (objectIds: readonly string[], who: Person | null = P.editor, orgId = A) => w.call(who, 'POST', `/api/v1/orgs/${orgId}/objects/complete`, { objectIds })
const withText = (answer: KnowledgeUploadResult, list: readonly Local[]) => answer.uploads.map((u) => ({ ...u, text: list[answer.files.findIndex((f) => f.id === u.fileId)]!.text }))

interface Row {
  path: string
  name: string
  version: number
  versions: number
  addedAs: string | null
}
/** What the place holds, as "Folder / Folder" and the name in it. */
async function held(id = project): Promise<Row[]> {
  return (await w.t.admin`
    with recursive at as (
      select id, name::text as path from knowledge_folders where project_id = ${id} and parent_id is null
      union all select f.id, at.path || ' / ' || f.name from knowledge_folders f join at on f.parent_id = at.id)
    select coalesce(at.path, '') as path, k.name, k.current_version as version, k.added_as as "addedAs",
      (select count(*)::int from knowledge_versions v where v.file_id = k.id) as versions
    from knowledge_files k left join at on at.id = k.folder_id where k.project_id = ${id} and k.status <> 'deleted' order by 1, 2`) as Row[]
}
const names = async (id = project) => (await held(id)).map((f) => (f.path ? `${f.path} / ${f.name}` : f.name))
/** Everything that a request may write here, as one value. */
const everything = async (): Promise<string> =>
  JSON.stringify(await w.t.admin`
    select (select json_agg(f order by f.id) from knowledge_files f) as files, (select json_agg(v order by v.file_id, v.version) from knowledge_versions v) as versions,
      (select json_agg(d order by d.id) from knowledge_folders d) as folders, (select count(*) from objects) as objects, (select count(*) from jobs) as jobs, (select count(*) from audit_events where outcome = 'success') as audit`)

const folder = async (name: string, parentId: string | null = null, id = project): Promise<string> => {
  const res = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${id}/knowledge-folders`, { name, parentId })
  expect(res.status).toBe(201)
  return res.body.folder.id
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'hund')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(async () => {
  // a person asks 60 times an hour: every test starts in a new one, in a project of its own
  w.clock.now += 3_601_000
  project = await newProject(`H${(++n).toString(36).toUpperCase().padStart(3, 'A')}`)
})

const SEVEN = ['Handbook', 'Interviews', 'Meetings', 'Contracts', 'Pictures', 'Mail', 'Old']
const ninety = Array.from({ length: 90 }, (_, i): Local => local(`Text ${i}`, `File ${i}.md`, 'Start', SEVEN[i % 7]!))

describe('a chosen folder', () => {
  test('90 files in 7 folders: each is there once and in its folder; again: nothing is sent, and changed ones get one new version', async () => {
    const first = await send(ninety)
    expect([first.sent, new Set(first.ids).size]).toEqual([90, 90])
    const wanted = ninety.map((f) => `${f.path!.join(' / ')} / ${f.name}`).sort()
    expect((await names()).sort()).toEqual(wanted)
    const before = await everything()
    expect(await send(ninety)).toEqual({ ids: first.ids, sent: 0 })
    expect(await everything()).toBe(before)

    const changed = ninety.map((f, i) => (i % 30 === 0 ? { ...f, text: `${f.text}, new` } : f))
    expect(await send(changed)).toEqual({ ids: first.ids, sent: 3 })
    expect((await held()).filter((f) => f.version === 2).map((f) => f.name)).toEqual(expect.arrayContaining(['File 0.md', 'File 30.md', 'File 60.md']))
    expect((await held()).filter((f) => f.versions !== f.version || f.version > 2)).toEqual([])
    expect((await names()).sort()).toEqual(wanted)
  })

  test('the same name in several folders: each is kept, and each is found again as its own', async () => {
    const list = [local('a', 'Notes.md', 'A'), local('b', 'Notes.md', 'B'), local('top', 'Notes.md'), local('b2', 'Notes (2).md', 'B')]
    const { ids } = await send(list)
    expect(new Set(ids).size).toBe(4)
    expect(await held()).toEqual([
      { path: '', name: 'Notes (3).md', version: 1, versions: 1, addedAs: 'Notes.md' },
      { path: 'A', name: 'Notes.md', version: 1, versions: 1, addedAs: null },
      { path: 'B', name: 'Notes (2) (2).md', version: 1, versions: 1, addedAs: 'Notes (2).md' },
      { path: 'B', name: 'Notes (2).md', version: 1, versions: 1, addedAs: 'Notes.md' },
    ])
    expect(await send(list)).toEqual({ ids, sent: 0 })
    // each new text goes to its own file
    expect((await send(list.map((f) => ({ ...f, text: `${f.text} new` })))).ids).toEqual(ids)
    expect((await held()).map((f) => f.version)).toEqual([2, 2, 2, 2])
    const texts = async (id: string) => ((await w.t.admin`select sha256 from knowledge_versions where file_id = ${id} order by version`) as { sha256: string }[]).map((v) => v.sha256)
    for (const [i, id] of ids.entries()) expect(await texts(id)).toEqual([sha(list[i]!.text), sha(`${list[i]!.text} new`)])
  })

  test('a file that a person renamed is theirs: the folder brings one of its own again', async () => {
    const list = [local('a', 'Notes.md', 'A'), local('b', 'Notes.md', 'B')]
    const { ids } = await send(list)
    expect((await w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/knowledge/${ids[1]}`, { name: 'Of B.md' })).status).toBe(200)
    const again = await send(list)
    expect([again.sent, again.ids[0] === ids[0], again.ids[1] === ids[1]]).toEqual([1, true, false])
    expect(await names()).toEqual(['A / Notes.md', 'B / Notes (2).md', 'B / Of B.md'])
  })

  test('12 levels become five; below a folder only the levels under it are left, and in the fifth all is in it', async () => {
    const deep = Array.from({ length: 12 }, (_, i) => `L${i + 1}`)
    await send([local('x', 'Deep.md', ...deep), local('y', 'Beside.md', ...deep.slice(0, 11), 'M12')])
    expect(await names()).toEqual([`L1 / L2 / L3 / L4 / ${deep.slice(4).join(' - ')} / Deep.md`, `L1 / L2 / L3 / L4 / ${[...deep.slice(4, 11), 'M12'].join(' - ')} / Beside.md`])
    const under = await newProject('UND')
    const top = await folder('One', null, under)
    const third = await folder('Three', await folder('Two', top, under), under)
    const fifth = await folder('Five', await folder('Four', third, under), under)
    await send([local('x', 'In third.md', 'A', 'B', 'C')], { id: under, folderId: third })
    await send([local('x', 'In fifth.md', 'A', 'B', 'C'), local('z', 'Right in it.md')], { id: under, folderId: fifth })
    expect(await names(under)).toEqual(['One / Two / Three / A / B - C / In third.md', 'One / Two / Three / Four / Five / In fifth.md', 'One / Two / Three / Four / Five / Right in it.md'])
  })

  test('two folders that differ in capitals only are one here, and no file of them is lost', async () => {
    const list = [local('1', 'Read me.md', 'Docs'), local('2', 'Read me.md', 'docs')]
    expect(new Set((await send(list)).ids).size).toBe(2)
    expect(await names()).toEqual(['Docs / Read me (2).md', 'Docs / Read me.md'])
    // both of them mean the file of that name in that folder: the first has it, the second stays one of its own
    expect(new Set((await send(list.map((f) => ({ ...f, text: `${f.text}!` })))).ids).size).toBe(2)
  })

  test('without a path a name gets its next version wherever the file is, as before', async () => {
    const { ids } = await send([local('a', 'Notes.md', 'A')])
    expect((await send([{ name: 'Notes.md', text: 'new' }])).ids).toEqual(ids)
    expect(await held()).toEqual([{ path: 'A', name: 'Notes.md', version: 2, versions: 2, addedAs: null }])
    // and without `onlyChanged` the same bytes are a version too, as a script may want it
    const res = await w.call(P.editor, 'POST', files(), { files: [asked({ name: 'Notes.md', text: 'new' })] })
    expect([res.status, res.body.files[0].currentVersion, res.body.files[0].unchanged, res.body.uploads.length]).toEqual([201, 3, false, 1])
  })
})

describe('a line that broke', () => {
  test('what never arrived gets a new address for the same upload, what arrived is not sent again, and nothing is there twice', async () => {
    const list = ninety.slice(0, 8)
    const first = KnowledgeUploadResult.parse((await ask(list)).body)
    await arrive(withText(first, list).slice(0, 3))
    // the addresses of the other five are over by now
    w.clock.now += 20 * 60_000
    const again = KnowledgeUploadResult.parse((await ask(list)).body)
    expect(again.files.map((f) => [f.id, f.currentVersion])).toEqual(first.files.map((f) => [f.id, 1]))
    expect(again.files.filter((f) => f.unchanged).length).toBe(3)
    expect(again.uploads.map((u) => [u.objectId, u.version])).toEqual(first.uploads.slice(3).map((u) => [u.objectId, 1]))
    await arrive(withText(again, list))
    expect((await send(list)).sent).toBe(0)
    expect((await held()).map((f) => [f.version, f.versions])).toEqual(Array(8).fill([1, 1]))
    expect(((await w.t.admin`select count(*)::int as n from jobs where kind = ${INGEST_JOB} and payload->>'fileId' = any(${`{${first.files.map((f) => f.id).join(',')}}`}::text[])`) as { n: number }[])[0]!.n).toBe(8)
  })

  test('the upload of somebody else that never arrived does not hold up mine', async () => {
    const list = ninety.slice(0, 2)
    await send(list, { who: P.admin, bytes: false })
    const mine = await send(list)
    expect(mine.sent).toBe(2)
    expect((await held()).map((f) => f.version)).toEqual([2, 2])
  })

  test('uploads are finished together, also twice and at the same moment; one of somebody else is left out, and is as unknown as none', async () => {
    const list = ninety.slice(0, 4)
    const mine = KnowledgeUploadResult.parse((await ask(list)).body)
    const theirs = KnowledgeUploadResult.parse((await ask([ninety[5]!], { who: P.admin })).body)
    const [ids, foreign, unknown] = [mine.uploads.map((u) => u.objectId), theirs.uploads[0]!.objectId, '0195d8a4-6c1e-7a00-8000-000000000001']
    const states = (res: Awaited<ReturnType<typeof complete>>) => [res.status, res.body.objects]
    const all = (list: string[]) => list.map((id) => ({ id, state: 'verifying' }))
    const both = await Promise.all([complete([...ids, foreign, unknown]), complete([unknown, foreign, ...ids.toReversed(), ids[0]!])])
    expect(both.map(states)).toEqual([[200, all(ids)], [200, all(ids.toReversed())]])
    expect(((await w.t.admin`select state from objects where id = ${foreign}`) as { state: string }[])[0]!.state).toBe('pending')
    expect(states(await complete([foreign], P.outsider))).toEqual([404, undefined])
    expect(states(await complete(ids, P.outsider, c.orgB.id))).toEqual([404, undefined])
    expect(states(await complete([foreign, unknown]))).toEqual([404, undefined])
    expect((await complete(ids, null)).status).toBe(401)
    for (const wrong of [[], ['x'], Array(OBJECTS_COMPLETED_AT_ONCE + 1).fill(ids[0])]) expect((await complete(wrong)).status).toBe(400)
  })

  test('an upload that the storage refused is sent again', async () => {
    const [f] = ninety
    const { uploads } = KnowledgeUploadResult.parse((await ask([f!])).body)
    expect((await complete([uploads[0]!.objectId])).status).toBe(200)
    await w.deps.objects.verify(A, uploads[0]!.objectId)
    expect((await send([f!])).sent).toBe(1)
    expect((await held()).map((f) => f.version)).toEqual([2])
  })

  test('two people add the same 40 files at the same moment, and one of them twice: every file is there once', async () => {
    const list = ninety.slice(0, 40)
    const all = await Promise.all([send(list), send(list, { who: P.admin }), send(list, { who: P.owner })])
    expect(new Set(all.flatMap((a) => a.ids)).size).toBe(40)
    expect((await names()).sort()).toEqual(list.map((f) => `${f.path!.join(' / ')} / ${f.name}`).sort())
    // whoever came second may have added a version, before the bytes of the first were there; never a file, and none without its bytes
    expect((await held()).every((f) => f.version <= 3)).toBe(true)
    expect(await send(list)).toMatchObject({ sent: 0 })
  })
})

describe('before anything is sent', () => {
  const check = (list: readonly Local[], { who = P.editor, id = project, ...more }: { who?: Person | null; id?: string; folderId?: string } = {}) => w.call(who, 'POST', `${files(id)}/check`, { files: list.map(asked), ...more })

  test('what is here with the same content, what gets a new version, and nothing is written', async () => {
    const list = [local('same', 'Same.md', 'A'), local('old', 'Changed.md', 'A'), local('n1', 'Notes.md', 'A'), local('n2', 'Notes.md', 'B')]
    const { ids } = await send(list)
    const before = await everything()
    const res = await check([local('same', 'Same.md', 'A'), local('same', 'Another name.md', 'New', 'Folder'), local('new', 'Changed.md', 'A'), local('n2 new', 'Notes.md', 'B'), local('x', 'Notes.md', 'C'), { name: 'Changed.md', text: 'flat' }])
    expect(res.status).toBe(200)
    const { files: said, fits, maxFiles } = KnowledgeCheckResult.parse(res.body)
    expect(said.map((f) => [f.same?.fileId ?? null, f.replaces?.name ?? null])).toEqual([[ids[0]!, null], [ids[0]!, null], [null, 'Changed.md'], [null, 'Notes (2).md'], [null, null], [null, 'Changed.md']])
    expect([fits, maxFiles]).toEqual([4, w.config.knowledge.projectMaxFiles])
    expect(await everything()).toBe(before)
  })

  test('a file that is still on its way is not here yet, and neither is one that was deleted', async () => {
    const [f, g] = ninety
    await send([f!], { bytes: false })
    const { ids } = await send([g!])
    expect((await w.call(P.editor, 'DELETE', `/api/v1/orgs/${A}/knowledge/${ids[0]}`)).status).toBe(204)
    expect((await check([f!, g!])).body.files).toEqual([{ same: null, replaces: null, maxBytes: null }, { same: null, replaces: null, maxBytes: null }])
  })

  test('room for 60 files only: 60 of the 90 fit, those that are here do not count, and the request that is too much stores nothing', async () => {
    const config = w.config.knowledge as { projectMaxFiles: number; orgMaxBytes: number }
    const [most, bytes] = [config.projectMaxFiles, config.orgMaxBytes]
    try {
      await send(ninety.slice(80))
      config.projectMaxFiles = 70
      expect((await check(ninety)).body).toMatchObject({ fits: 60, maxFiles: 70 })
      await send(ninety.slice(0, 60))
      expect((await check(ninety)).body.fits).toBe(0)
      const before = await everything()
      const res = await ask(ninety.slice(60, 68))
      expect([res.status, res.body.error.code, res.body.error.details.limit]).toEqual([422, 'limit_reached', 'knowledge_project_files'])
      expect(await everything()).toBe(before)
      // what is here can be asked for in a full project too
      expect((await send(ninety.slice(0, 60))).sent).toBe(0)
      config.projectMaxFiles = most
      const { orgBytes: used } = await w.t.db.withOrg(A, (tx) => usageOf(tx, project))
      config.orgMaxBytes = used + 25
      expect((await check([local('x'.repeat(10), 'a.md'), local('y'.repeat(15), 'b.md'), local('z', 'c.md')])).body.fits).toBe(2)
    } finally {
      Object.assign(config, { projectMaxFiles: most, orgMaxBytes: bytes })
    }
  })

  test('what is too large is told by its size alone, each type with its own limit, and takes no room', async () => {
    const { fileMaxBytes, largeFileMaxBytes, recordingMaxBytes } = w.config.knowledge
    const pdf = 'application/pdf'
    const sizes: Array<[string, string, number, number | null]> = [
      ['a.md', 'text/markdown', fileMaxBytes, null],
      ['b.md', 'Text/Markdown; charset=utf-8', fileMaxBytes + 1, fileMaxBytes],
      ['c.pdf', pdf, fileMaxBytes + 1, null],
      ['d.pdf', pdf, largeFileMaxBytes + 1, largeFileMaxBytes],
      ['e.png', 'image/png', KNOWLEDGE_IMAGE_MAX_BYTES + 1, KNOWLEDGE_IMAGE_MAX_BYTES],
      ['f.mp3', 'audio/mpeg', recordingMaxBytes + 1, recordingMaxBytes],
    ]
    const res = await w.call(P.editor, 'POST', `${files()}/check`, { files: sizes.map(([name, contentType, sizeBytes]) => ({ name, contentType, sizeBytes })) })
    expect(res.status).toBe(200)
    expect(res.body.files.map((f: { maxBytes: number | null }) => f.maxBytes)).toEqual(sizes.map((s) => s[3]))
    expect(res.body.fits).toBe(2)
  })

  test('what somebody keeps for themselves is told to nobody else', async () => {
    const opened = await w.call(P.admin, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/private-area`)
    expect(opened.status).toBe(200)
    const [secret] = ninety
    await send([secret!], { who: P.admin, id: opened.body.area.id })
    expect((await check([secret!])).body.files).toEqual([{ same: null, replaces: null, maxBytes: null }])
    expect((await check([secret!], { who: P.admin, id: opened.body.area.id })).body.files[0].same).not.toBeNull()
    expect((await check([secret!], { id: opened.body.area.id })).status).toBe(404)
  })

  test('the organisation has the same for its own files', async () => {
    const own = `/api/v1/orgs/${A}/knowledge`
    const [f] = ninety
    expect((await w.call(P.owner, 'POST', `${own}/check`, { files: [asked(f!)] })).body).toMatchObject({ files: [{ same: null, replaces: null, maxBytes: null }], fits: 1 })
    expect((await w.call(P.editor, 'POST', `${own}/check`, { files: [asked(f!)] })).status).toBe(403)
    expect((await w.call(P.outsider, 'POST', `${own}/check`, { files: [asked(f!)] })).status).toBe(404)
  })

  test('100 files are looked at together, 101 are not; what is wrong is named, and nothing is stored', async () => {
    const hundred = Array.from({ length: KNOWLEDGE_FILES_AT_ONCE }, (_, i) => local(`${i}`, `${i}.md`, `F${i % 9}`))
    expect((await check(hundred)).body.fits).toBe(100)
    const before = await everything()
    const at = `${files()}/check`
    const good = asked(hundred[0]!)
    const wrong: Array<[string, unknown, string]> = [
      ['101 files', { files: [...hundred, hundred[0]!].map(asked) }, 'files'],
      ['no file', { files: [] }, 'files'],
      ['nothing', {}, 'files'],
      ['an unknown field', { files: [good], more: true }, ''],
      ['a name that leads out', { files: [{ ...good, name: '../secret.md' }] }, 'files.0.name'],
      ['a folder that leads out', { files: [{ ...good, folderPath: ['..'] }] }, 'files.0.folderPath.0'],
      ['a wrong hash', { files: [{ ...good, sha256: 'x' }] }, 'files.0.sha256'],
      ['an empty file', { files: [{ ...good, sizeBytes: 0 }] }, 'files.0.sizeBytes'],
    ]
    for (const [what, body, field] of wrong) {
      const res = await w.call(P.editor, 'POST', at, body)
      expect([what, res.status, res.body.error.code]).toEqual([what, 400, 'validation_failed'])
      expect(JSON.stringify(res.body.error.details)).toContain(field)
    }
    for (const body of [{ files: [asked({ ...hundred[0]!, name: '../secret.md' })] }, { files: [{ ...asked(hundred[0]!), folderPath: ['a/b'] }] }, { files: [hundred[0]!, hundred[0]!].map(asked) }, { files: Array.from({ length: KNOWLEDGE_FILES_PER_REQUEST + 1 }, (_, i) => asked(hundred[i]!)) }]) {
      expect((await w.call(P.editor, 'POST', files(), body)).status).toBe(400)
    }
    expect((await w.call(P.editor, 'POST', at, { files: [good], folderId: '0195d8a4-6c1e-7a00-8000-000000000001' })).status).toBe(404)
    expect(await everything()).toBe(before)
  })
})

describe('who may', () => {
  test('a viewer, somebody of another organisation and nobody: refused, and nothing is stored; the right that is taken away in the middle ends it', async () => {
    const list = ninety.slice(0, 2)
    const before = await everything()
    for (const [who, status] of [[P.viewer, 403], [P.outsider, 404], [null, 401]] as const) {
      expect((await ask(list, { who })).status).toBe(status)
      expect((await w.call(who, 'POST', `${files()}/check`, { files: list.map(asked) })).status).toBe(status)
    }
    // the address of another organisation with the id of this project
    expect((await w.call(P.outsider, 'POST', `${files(project, c.orgB.id)}/check`, { files: list.map(asked) })).status).toBe(404)
    expect(await everything()).toBe(before)
    for (const who of [P.owner, P.admin, P.editor]) expect((await w.call(who, 'POST', `${files()}/check`, { files: list.map(asked) })).status).toBe(200)

    await send(list)
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, project, P.editor.userId, 'viewer'), { userId: P.owner.userId })
    expect((await ask(ninety.slice(2, 4))).status).toBe(403)
    expect((await held()).length).toBe(2)
  })

  test('names as people give them: umlauts of a Mac, emoji, right to left, tags, 255 characters', async () => {
    const list = ['U\u0308bersicht.md', '📎 مرحبا.md', '<b>fett<b>.md', `${'n'.repeat(252)}.md`].flatMap((name, i) => [local(`${i} a`, name, 'Ordner Ä', 'مجلد'), local(`${i} b`, name, '📁')])
    const { ids } = await send(list)
    expect(new Set(ids).size).toBe(8)
    expect((await send(list)).sent).toBe(0)
    const all = await held()
    expect(all.filter((f) => f.path === 'Ordner Ä / مجلد').map((f) => f.name).sort()).toEqual(['Übersicht.md', '📎 مرحبا.md', '<b>fett<b>.md', `${'n'.repeat(252)}.md`].sort())
    expect(all.filter((f) => f.path === '📁').every((f) => f.addedAs !== null && f.name.length <= 255 && f.name.includes('(2)'))).toBe(true)
  })
})

describe('what became of them', () => {
  const added = (since: string, who: Person | null = P.editor, id = project) => w.call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${id}/knowledge-added?since=${encodeURIComponent(since)}`)

  test('one question tells of all that the person added since then, how much was read of each, and which one is being read', async () => {
    const [{ now }] = (await w.t.admin`select now() as now`) as [{ now: Date }]
    const since = now.toISOString()
    const { ids } = await send(ninety.slice(0, 3))
    await send([ninety[4]!], { who: P.admin })
    await w.t.admin`update knowledge_files set status = 'ready' where id = ${ids[0]!}`
    await w.t.admin`update knowledge_versions set extent = ${{ unit: 'pages', count: 84 }}::jsonb where file_id = ${ids[0]!}`
    await w.t.admin`update jobs set status = 'running', locked_by = 'test', locked_until = now() + interval '1 minute' where kind = ${INGEST_JOB} and payload ->> 'fileId' = ${ids[1]!}`
    const { files, hasMore } = KnowledgeAdded.parse((await added(since)).body)
    expect(hasMore).toBe(false)
    expect(files.map((f) => [f.file.id, f.file.status, f.extent, f.isBeingRead]).sort()).toEqual([
      [ids[0]!, 'ready', { unit: 'pages', count: 84 }, false],
      [ids[1]!, 'processing', null, true],
      [ids[2]!, 'processing', null, false],
    ].sort() as never)
    expect(files.map((f) => f.file.id)).toEqual([...files.map((f) => f.file.id)].sort((a, b) => ids.indexOf(b) - ids.indexOf(a)))
    // later, and whoever added nothing
    expect((await added(new Date(Date.now() + 60_000).toISOString())).body.files).toEqual([])
    expect((await added(since, P.viewer)).body.files).toEqual([])
    expect([(await added(since, P.outsider)).status, (await added(since, null)).status, (await added('yesterday')).status]).toEqual([404, 401, 400])
  })

  test('what is read is counted in the measure of the file', () => {
    const count = (markdown: string, contentType = 'text/markdown', pages?: number) => extentOf({ markdown, contentType, pages })
    expect(count('One two.', 'application/pdf', 84)).toEqual({ unit: 'pages', count: 84 })
    expect(count('## Limits\n\n| a |\n\n## Hidden sheet: Old\n\n## Named ranges\n\n- x', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toEqual({ unit: 'sheets', count: 2 })
    expect(count('## Slide 1: Start\n\nA\n\n## Slide 2\n\nB', 'application/vnd.openxmlformats-officedocument.presentationml.presentation')).toEqual({ unit: 'slides', count: 2 })
    expect(count('## 00:00:00 Anna\n\nHello\n\n## 00:41:40 Ben\n\nBye', 'text/vtt')).toEqual({ unit: 'minutes', count: 42 })
    expect(count('## 00:00:03 Anna\n\nHello', 'text/vtt')).toEqual({ unit: 'minutes', count: 1 })
    expect(count('# Über uns\n\n- zwei Wörter', 'text/markdown')).toEqual({ unit: 'words', count: 4 })
    expect(count('', 'image/png')).toBeNull()
  })
})

describe('the order of reading', () => {
  test('one file of somebody else is read between the hundred of the first, in under twice the time that it takes alone', async () => {
    // each file is read by the real converter, and takes at least this long
    const READS_MS = 300
    const converter = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
    const registry = new JobRegistry()
    registerKnowledgeJobs(registry, {
      objects: w.deps.objects,
      extractor: { ...converter, extract: async (...given: Parameters<typeof converter.extract>) => (await Promise.all([converter.extract(...given), Bun.sleep(READS_MS)]))[0] },
      config: { ...DEFAULT_KNOWLEDGE_CONFIG, ingestConcurrency: 2 },
      enabled: () => true,
      auditSink: w.deps.auditSink,
    })
    await w.t.admin`update jobs set status = 'done', finished_at = now() where status in ('queued', 'failed')`
    // a job is due by the clock of the database, and was made by the one of this test
    const due = () => w.t.admin`update jobs set run_at = now() - interval '1 second' where status = 'queued' and run_at > now()`
    const ready = async (ids: readonly string[]) => ((await w.t.admin`select count(*)::int as n from knowledge_files where status = 'ready' and id = any(${`{${ids.join(',')}}`}::uuid[])`) as { n: number }[])[0]!.n
    const readAlone = async (name: string): Promise<number> => {
      const { ids } = await send([{ name, text: `# ${name}` }], { who: P.admin })
      await due()
      const from = performance.now()
      while ((await ready(ids)) === 0) {
        if (performance.now() - from > 30_000) throw new Error(`${name} was not read`)
        await Bun.sleep(10)
      }
      return performance.now() - from
    }
    const worker = startWorker({ logger: w.deps.logger, lifecycle: w.deps.lifecycle, db: w.t.db, registry, jobs: { pollMs: 200, concurrency: 8, lockSeconds: 30 } })
    try {
      await readAlone('First.md')
      const normal = [await readAlone('One.md'), await readAlone('Two.md'), await readAlone('Three.md')].sort((a, b) => a - b)[1]!
      const { ids } = await send(Array.from({ length: 100 }, (_, i) => local(`# ${i}`, `${i}.md`, 'Many')))
      await due()
      await Bun.sleep(READS_MS)
      const took: number[] = []
      for (let i = 0; i < 5; i++) took.push(await readAlone(`Between ${i}.md`))
      const left = 100 - (await ready(ids))
      console.log(`[eas-4] a file alone is read in ${Math.round(normal)} ms, and with a hundred of somebody else waiting in ${took.map(Math.round).join(', ')} ms (${left} still wait)`)
      expect(left).toBeGreaterThan(50)
      expect(left).toBeLessThan(100)
      expect(took.toSorted((a, b) => a - b)[2]!).toBeLessThan(2 * normal)
    } finally {
      await worker.stop()
    }
  })
})
