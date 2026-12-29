/**
 * KNW-1 (#1940) against PostgreSQL: what one person changes, the open pages of the others hear at once.
 *
 * - Every change of a file by hand (a name, a place, a deletion, trust, a state, days, an owner, a label, a withdrawal, copies,
 *   personal data, a picture, a page, a password, another try) reaches the project's event stream as one
 *   `knowledge_file.changed` about the project. It names no file, so a Viewer learns of none they cannot open.
 * - A change that changes nothing says nothing; one that is refused neither.
 * - A note that is typed is told once its text was read, and when personal data or a secret was found in it, not at each edit.
 * - A file that goes to another project is told in both; a file of the organisation, and another project's, in none.
 * - A project without any activity has a stream too. A stream that comes back with `Last-Event-ID` gets what the activity
 *   has: one hint for the files that were changed by hand meanwhile, none for what has no row.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SpecsProjectEvent } from '@nexgile/platform-client'
import { addKnowledgeFile, readByOnly } from '../../../test/helpers/knowledge-file.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { tellKnowledgeChanged } from '../../specs/activity.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { createDocumentIndexHandler } from '../documents.ts'
import { DOCUMENT_INDEX_JOB } from '../queue.ts'

setDefaultTimeout(60_000)

const PICTURE = 'a'.repeat(32)
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let projectA = ''
let projectB = ''
const P = {} as Record<'owner' | 'editor' | 'viewer', Person>
const org = (path = '') => `/api/v1/orgs/${A}${path}`
const file = (id: string, path = '') => org(`/knowledge/${id}${path}`)
let n = 0

beforeAll(async () => {
  w = await orgsWorld({ config: { rateLimitFactor: 1000 } })
  c = await twoOrgs(w, 'klive')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  ;[projectA, projectB] = await w.t.db.withOrg(
    A,
    async (tx) => {
      const made: string[] = []
      for (const key of ['KLA', 'KLB']) {
        const project = await createProject(tx, sctx, owner, { name: `Live ${key}`, key, visibility: 'private' })
        await putMember(tx, sctx, owner, project.id, P.editor.userId, 'editor')
        await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
        made.push(project.id)
      }
      return made as [string, string]
    },
    { userId: P.owner.userId },
  )
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// ---- streams ----

interface Stream {
  status: number
  text: string
  events: SpecsProjectEvent[]
  /** How many of them `toldBy` gave already. */
  taken: number
  close(): Promise<void>
}
const open: Stream[] = []
afterEach(async () => {
  for (const s of open.splice(0)) await s.close()
})

async function until(is: () => boolean, what: string, ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; !is(); await Bun.sleep(10)) if (Date.now() > end) throw new Error(`waited for ${what}`)
}

async function watch(who: Person, projectId: string, lastEventId?: string): Promise<Stream> {
  const res = await w.fetch(`${BASE}${org(`/spec-projects/${projectId}/events`)}`, { headers: { cookie: who.cookie, accept: 'text/event-stream', ...(lastEventId ? { 'last-event-id': lastEventId } : {}) } })
  expect(res.status).toBe(200)
  const reader = (res.body as ReadableStream<Uint8Array | string>).getReader()
  const decoder = new TextDecoder()
  const stream: Stream = { status: res.status, text: '', events: [], taken: 0, close: async () => void (await reader.cancel().catch(() => undefined)) }
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      stream.text += typeof value === 'string' ? value : decoder.decode(value, { stream: true })
      const messages = stream.text.split('\n\n').slice(0, -1)
      stream.events = messages.flatMap((m) => m.split('\n').filter((line) => line.startsWith('data: '))).map((line) => SpecsProjectEvent.parse(JSON.parse(line.slice(6))))
    }
  })().catch(() => undefined)
  open.push(stream)
  await until(() => stream.text.includes(': connected'), 'the stream')
  return stream
}

/** What the stream told before a folder that is made now: a change of its own, which every stream of the project hears. */
async function toldBy(stream: Stream, projectId: string): Promise<SpecsProjectEvent[]> {
  const made = await w.call(P.editor, 'POST', org(`/spec-projects/${projectId}/knowledge-folders`), { name: `Marker ${++n}` })
  expect(made.status).toBe(201)
  const id = made.body.folder.id as string
  await until(() => stream.events.some((e) => e.objectId === id), 'the marker')
  // a hint that was read together with the marker comes right after it
  await Bun.sleep(50)
  const told = stream.events.slice(stream.taken)
  stream.taken = stream.events.length
  return told.filter((e) => e.objectId !== id)
}

const hint = (projectId: string) => ({ type: 'knowledge_file.changed', verb: 'specs.knowledge.changed', objectType: 'knowledge_file', objectId: projectId })

// ---- files ----

const addFile = (projectId: string | null = projectA, contentType?: string) =>
  addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: `Zarquon ${++n}${contentType ? `.${contentType.split('/')[1]}` : '.md'}`, createdBy: P.owner.userId, chunks: [{ path: ['Rules'], text: 'Parcels are checked twice.' }], ...(contentType ? { contentType } : {}) })

type Change = [method: string, path: string, body?: unknown]
interface Case {
  what: string
  contentType?: string
  prepare?(fileId: string): Promise<unknown>
  change(fileId: string): Change | Promise<Change>
  /** The same again changes nothing, so it says nothing. */
  isSame?: boolean
}

const CASES: Case[] = [
  { what: 'a new name', change: (id) => ['PATCH', file(id), { name: `Renamed ${id}.md` }], isSame: true },
  { what: 'the language of its text', change: (id) => ['PATCH', file(id), { language: 'de' }], isSame: true },
  { what: 'what a picture shows', contentType: 'image/png', change: (id) => ['PATCH', file(id), { description: 'A parcel on a scale' }], isSame: true },
  { what: 'its owner', change: (id) => ['PUT', file(id, '/owner'), { owner: { userId: P.editor.userId } }], isSame: true },
  { what: 'its days', change: (id) => ['PUT', file(id, '/validity'), { validity: { from: '2026-01-01', to: null } }], isSame: true },
  { what: 'its state', change: (id) => ['PUT', file(id, '/state'), { state: 'draft' }], isSame: true },
  { what: 'how far it is trusted', change: (id) => ['PUT', file(id, '/trust'), { level: 'approved' }], isSame: true },
  { what: 'that it is withdrawn', change: (id) => ['PUT', file(id, '/withdrawal'), { withdrawn: { reason: 'archived', note: 'Ask Legal' } }], isSame: true },
  {
    what: 'its label',
    change: async (id) => {
      const made = await w.call(P.owner, 'POST', org('/knowledge-labels'), { name: 'Internal', origin: 'own', rule: 'allow' })
      expect(made.status).toBe(201)
      return ['PUT', file(id, '/label'), { labelId: made.body.label.id }]
    },
    isSame: true,
  },
  {
    what: 'which of two near-copies counts',
    change: async (id) => {
      const other = await addFile()
      const [first, second] = [id, other].sort()
      await w.t.admin`insert into knowledge_similar_files (org_id, file_id, other_id, agreement) values (${A}, ${first!}, ${second!}, 95)`
      return ['POST', file(id, '/copies'), { decision: 'only_this', others: [other] }]
    },
  },
  {
    what: 'what happens to personal data',
    prepare: (id) => w.t.admin`update knowledge_versions set personal_data = 'listed', personal_data_found = '[{"kind":"phone","count":1,"columns":[],"lines":[3]}]'::jsonb where file_id = ${id}`,
    change: (id) => ['POST', file(id, '/personal-data'), { decision: 'store', version: 1, hide: [], leaveOut: [], reason: 'The number of the shop' }],
  },
  {
    what: 'that a version with personal data is not kept',
    prepare: (id) => w.t.admin`update knowledge_versions set personal_data = 'listed', personal_data_found = '[{"kind":"phone","count":1,"columns":[],"lines":[3]}]'::jsonb where file_id = ${id}`,
    change: (id) => ['POST', file(id, '/personal-data'), { decision: 'discard', version: 1 }],
  },
  {
    what: 'the words of a picture inside',
    prepare: (id) => w.t.admin`update knowledge_versions set pictures = ${[{ key: PICTURE, number: 1, place: 'Page 1', viewable: true }]}::jsonb where file_id = ${id}`,
    change: (id) => ['PUT', file(id, `/pictures/${PICTURE}`), { text: 'The way of a parcel' }],
    isSame: true,
  },
  {
    what: 'the text of a scanned page',
    contentType: 'application/pdf',
    prepare: (id) => w.t.admin`insert into knowledge_pages (org_id, file_id, version, page, state, read_text, confidence) values (${A}, ${id}, 1, 1, 'read', 'Parcals', 40)`,
    change: (id) => ['PUT', file(id, '/pages/1'), { version: 1, revision: 0, text: 'Parcels' }],
  },
  {
    what: 'another try',
    prepare: (id) => w.t.admin`update knowledge_files set status = 'failed', failed_reason = 'convert_error' where id = ${id}`,
    change: (id) => ['POST', file(id, '/retry')],
  },
  {
    what: 'its password',
    contentType: 'application/pdf',
    prepare: (id) => w.t.admin`update knowledge_files set status = 'failed', failed_reason = 'needs_password' where id = ${id}`,
    change: (id) => ['POST', file(id, '/password'), { version: 1, password: 'quillwort' }],
  },
  { what: 'that it is gone', change: (id) => ['DELETE', file(id)] },
]

describe('a change of a file by hand', () => {
  test.each(CASES)('$what: a Viewer with the page open hears of it, once, and not of which file', async ({ contentType, prepare, change, isSame }) => {
    const fileId = await addFile(projectA, contentType)
    await prepare?.(fileId)
    const [method, path, body] = await change(fileId)
    const [here, there] = [await watch(P.viewer, projectA), await watch(P.viewer, projectB)]
    const done = await w.call(P.owner, method, path, body)
    expect([done.status < 300, done.body?.error ?? null]).toEqual([true, null])
    expect(await toldBy(here, projectA)).toEqual([expect.objectContaining(hint(projectA))])
    expect(here.text).not.toContain(fileId)
    if (isSame) {
      expect((await w.call(P.owner, method, path, body)).status).toBeLessThan(300)
      expect(await toldBy(here, projectA)).toEqual([])
    }
    expect(await toldBy(there, projectB)).toEqual([])
  })

  test('one that is refused says nothing', async () => {
    const [fileId, other] = [await addFile(), await addFile()]
    const [{ name }] = (await w.t.admin`select name from knowledge_files where id = ${other}`) as [{ name: string }]
    const here = await watch(P.viewer, projectA)
    expect((await w.call(P.owner, 'PATCH', file(fileId), { name })).status).toBe(409)
    expect((await w.call(P.viewer, 'PATCH', file(fileId), { name: 'Mine.md' })).status).toBe(403)
    expect((await w.call(P.viewer, 'DELETE', file(fileId))).status).toBe(403)
    expect(await toldBy(here, projectA)).toEqual([])
  })

  test('a file in another folder is an event of its own; a file that goes to another project is told in both', async () => {
    const fileId = await addFile()
    const folder = (await w.call(P.editor, 'POST', org(`/spec-projects/${projectA}/knowledge-folders`), { name: `Rules ${++n}` })).body.folder.id as string
    const [here, there] = [await watch(P.viewer, projectA), await watch(P.viewer, projectB)]
    expect((await w.call(P.owner, 'PATCH', file(fileId), { folderId: folder })).status).toBe(200)
    expect((await toldBy(here, projectA)).map((e) => e.verb).sort()).toEqual(['specs.knowledge.changed', 'specs.knowledge.file_filed'])
    expect((await w.call(P.owner, 'PATCH', file(fileId), { projectId: projectB })).status).toBe(200)
    expect((await toldBy(here, projectA)).map((e) => e.verb)).toContain('specs.knowledge.changed')
    expect((await toldBy(there, projectB)).map((e) => e.verb)).toContain('specs.knowledge.changed')
  })

  test('a file that only some people may read names nobody and nothing to the others', async () => {
    const fileId = await addFile()
    await readByOnly(w.t.admin, { orgId: A, projectId: projectA, fileId, people: [P.owner.userId] })
    const here = await watch(P.viewer, projectA)
    expect((await w.call(P.viewer, 'GET', file(fileId))).status).toBe(404)
    expect((await w.call(P.owner, 'PUT', file(fileId, '/state'), { state: 'draft' })).status).toBe(200)
    const [told, ...more] = await toldBy(here, projectA)
    expect([Object.keys(told!).sort(), more]).toEqual([['at', 'id', 'objectId', 'objectType', 'type', 'verb'], []])
    expect(here.text).not.toContain(fileId)
  })

  test("the organisation's own files have no stream, and their changes work as before", async () => {
    const fileId = await addFile(null)
    const here = await watch(P.viewer, projectA)
    expect((await w.call(P.owner, 'PATCH', file(fileId), { name: `Handbook ${++n}.md` })).status).toBe(200)
    expect((await w.call(P.owner, 'DELETE', file(fileId))).status).toBe(204)
    expect(await toldBy(here, projectA)).toEqual([])
  })
})

describe('a note that is typed', () => {
  const index = createDocumentIndexHandler(() => ({ enabled: () => true, auditSink: w.deps.auditSink }))
  const read = async (fileId: string) => {
    await w.t.admin`update jobs set status = 'done' where kind = ${DOCUMENT_INDEX_JOB} and payload->>'fileId' = ${fileId}`
    await index({ orgId: A, fileId }, { orgId: A, db: w.t.db, log: w.deps.logger, now: () => new Date(w.clock.now) })
  }
  const write = async (markdown: string) => {
    const made = await w.call(P.editor, 'POST', org(`/spec-projects/${projectA}/knowledge/notes`), { name: `Note ${++n}`, markdown })
    expect(made.status).toBe(201)
    return made.body.file.id as string
  }
  const type = (fileId: string, markdown: string) => w.t.admin`update spec_documents set markdown = ${markdown} where id = (select document_id from knowledge_files where id = ${fileId})`

  test('is told once its text was read, and again only when something was found in it or it is refused', async () => {
    const fileId = await write('# Rules\n\nParcels are checked twice.')
    const here = await watch(P.viewer, projectA)
    const told = async () => (await toldBy(here, projectA)).map((e) => e.verb)
    await read(fileId)
    expect(await told()).toEqual(['specs.knowledge.changed'])
    await type(fileId, '# Rules\n\nParcels are checked three times.')
    await read(fileId)
    expect(await told()).toEqual([])
    await type(fileId, '# Rules\n\nCall +49 89 1234567 for a parcel.')
    await read(fileId)
    expect(await told()).toEqual(['specs.knowledge.changed'])
    await type(fileId, `# Rules\n\npassword = "${'Zx9'.repeat(8)}"`)
    await read(fileId)
    expect(await told()).toEqual(['specs.knowledge.changed'])
    expect((await w.call(P.viewer, 'GET', file(fileId))).body.file.status).toBe('refused')
    await read(fileId)
    expect(await told()).toEqual([])
    expect(here.text).not.toContain(fileId)
  })
})

describe('the stream', () => {
  test('a project without any activity has one too, and many changes of one transaction are one hint', async () => {
    const quiet = crypto.randomUUID()
    await w.t.admin`
      with made as (insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${quiet}, ${A}, 'KLQ', 'Quiet', 'organisation', ${P.owner.userId}) returning id)
      insert into spec_project_members (org_id, project_id, user_id, role) select ${A}, id, ${P.owner.userId}, 'owner' from made`
    const here = await watch(P.owner, quiet)
    await w.t.db.withOrg(A, async (tx) => {
      for (let i = 0; i < 3; i++) await tellKnowledgeChanged(tx, quiet)
    })
    await until(() => here.events.length > 0, 'the hint')
    await Bun.sleep(200)
    expect(here.events).toEqual([expect.objectContaining({ ...hint(quiet), id: '1' })])
    // a reconnect goes on from the beginning, not after a row that this project will get
    expect(here.text).toContain('id: 0\ndata: ')
  })

  test('one that comes back hears once that files were changed meanwhile, not of which, and nothing of what the activity does not have', async () => {
    const [fileId, other] = [await addFile(), await addFile()]
    const before = await watch(P.viewer, projectA)
    await toldBy(before, projectA)
    const lastOf = (stream: Stream) => [...stream.text.matchAll(/id: (\d+)\n/g)].at(-1)![1]!
    const id = lastOf(before)
    await before.close()
    for (const one of [fileId, other]) expect((await w.call(P.owner, 'PUT', file(one, '/state'), { state: 'draft' })).status).toBe(200)
    const again = await watch(P.viewer, projectA, id)
    expect(await toldBy(again, projectA)).toEqual([expect.objectContaining(hint(projectA))])
    expect(again.text).not.toContain(fileId)
    expect(again.text).not.toContain(other)
    const seen = lastOf(again)
    await again.close()
    await w.t.db.withOrg(A, (tx) => tellKnowledgeChanged(tx, projectA))
    expect(await toldBy(await watch(P.viewer, projectA, seen), projectA)).toEqual([])
  })
})
