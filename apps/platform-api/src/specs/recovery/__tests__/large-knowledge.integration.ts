/**
 * #2520, on PostgreSQL: a Knowledge with more files than are looked at. What is not looked at is counted and said, what a person leaves
 * out takes no other file's place, and the check of a page reads what the page names and what the search finds, wherever it stands in the
 * alphabet. Run by `bun run test:platform large-knowledge`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { addKnowledgeFile, readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { orgsWorld, twoOrgs, type OrgsWorld } from '../../../../test/helpers/two-orgs.ts'
import type { KnowledgeRetriever } from '../../../knowledge/retrieve.ts'
import { sourcesToRead } from '../../depth/check-sources.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../../store.ts'
import { FILES, knowledgeRows, knowledgeToRead, type KnowledgeToRead } from '../reading-documents.ts'

setDefaultTimeout(120_000)

const MORE = 30
let w: OrgsWorld
let A = ''
let userId = ''
let projectId = ''
const ids: string[] = []
const name = (n: number) => `Note ${String(n).padStart(5, '0')}.md`
const inA = <T>(fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(A, fn, { userId })

beforeAll(async () => {
  w = await orgsWorld({ config: { rateLimitFactor: 1000 } })
  const c = await twoOrgs(w, 'large-knowledge')
  ;[A, userId] = [c.orgA.id, c.members.A.owner.userId]
  const ctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  projectId = (await inA((tx) => createProject(tx, ctx, { userId, source: 'person' }, { name: 'Shop', key: 'SHOP', visibility: 'private' }))).id
  ids.push(...Array.from({ length: FILES + MORE }, () => Bun.randomUUIDv7()))
  const files = ids.map((id, i) => ({ id, name: name(i + 1) }))
  const waiting = [...Array.from({ length: 12 }, () => 'held'), ...Array.from({ length: 3 }, () => 'processing')].map((status, i) => ({ id: Bun.randomUUIDv7(), name: `Waits ${i + 10}.md`, status }))
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by)
    select f.id, ${A}, ${projectId}, f.name, 'file', 1, coalesce(f.status, 'ready'), ${userId} from jsonb_to_recordset(${[...files, ...waiting]}::jsonb) as f(id uuid, name text, status text)`
  await w.t.admin`insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text)
    select ${A}, f.id, 1, ${projectId}, 0, '{}', '', 'What ' || f.name || ' says.' from jsonb_to_recordset(${files}::jsonb) as f(id uuid, name text)`
  // as the database does it by itself soon after so many new rows
  await w.t.admin`analyze knowledge_files, knowledge_chunks`
  const secret = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: 'For one person.md', createdBy: userId, chunks: [{ path: [], text: 'Kept apart.' }] })
  await readByOnly(w.t.admin, { orgId: A, projectId, fileId: secret, people: [userId] })
}, 120_000)
afterAll(() => w?.close(), 60_000)

const titles = (k: KnowledgeToRead) => new Set(k.files.map((f) => f.title))

describe('more files than are looked at', () => {
  test('the page of the start says how many are not read, how many only some people may open, and how many still wait', async () => {
    const all = await inA((tx) => knowledgeToRead(tx, userId, projectId))
    expect([all.files.length, all.more, all.closed]).toEqual([FILES, MORE, 1])
    expect([titles(all).has(name(FILES)), titles(all).has(name(FILES + 1))]).toEqual([true, false])
    const rows = knowledgeRows(all, new Set(all.documents.map((d) => d.id)), 400)
    expect(rows).toHaveLength(400 + 7)
    expect(rows.slice(400).map((r) => [r.name, r.files, r.read, r.why])).toEqual([
      ['Knowledge', MORE, 0, 'too_many'],
      ['Knowledge', FILES - 400, FILES - 400, null],
      ['Knowledge', 12, 0, 'held'],
      ...[22, 23, 24].map((n) => [`Waits ${n}.md`, 1, 0, 'in_work']),
      ['Knowledge', 1, 0, 'no_access'],
    ])
  })

  test('what a person leaves out takes no place: those behind it are read, and it is still said that it is left out', async () => {
    const leftOut = new Set(ids.slice(0, 40))
    const some = await inA((tx) => knowledgeToRead(tx, userId, projectId, leftOut))
    expect([some.files.length, some.more, some.closed, some.documents.length]).toEqual([FILES, MORE, 1, FILES - 10])
    expect(some.documents.at(-1)!.title).toBe(name(FILES + MORE))
    // in their old order, those that are left out among them
    expect(some.files.slice(0, 11).map((f) => [f.title, leftOut.has(f.id)])).toEqual([...Array.from({ length: 10 }, (_, i) => [name(i + 1), true]), [name(41), false]])
  })

  test('where there are no more than are looked at, nothing is said to be missing', async () => {
    const other = (await inA((tx) => createProject(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId, source: 'person' }, { name: 'Small', key: 'SMALL', visibility: 'private' }))).id
    const none = await inA((tx) => knowledgeToRead(tx, userId, other))
    expect([none.files, none.more, none.closed, knowledgeRows(none, new Set(), 60)]).toEqual([[], 0, 0, []])
    const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: other, name: 'Brief.md', createdBy: userId, chunks: [{ path: [], text: 'A brief.' }] })
    const one = await inA((tx) => knowledgeToRead(tx, userId, other))
    expect([one.more, knowledgeRows(one, new Set([id]), 60).map((r) => [r.name, r.files, r.why])]).toEqual([0, [['Brief.md', 1, null]]])
  })
})

describe('the check of a page', () => {
  const asked = { messageId: null, words: ['refunds'] }
  const finds = (...files: string[]) => ({ searchCounting: async () => ({ hits: files.map((fileId) => ({ fileId, snippet: `Found in ${ids.indexOf(fileId) + 1}.` })) }) }) as unknown as KnowledgeRetriever

  test('reads what the page names and what the search finds behind the files that are looked at, and counts the rest', async () => {
    const [cited, found] = [ids.at(-1)!, ids.at(-2)!]
    const read = await inA((tx) => sourcesToRead(tx, finds(found, ids[0]!), { ...asked, userId, projectId, cited: [{ fileId: cited }] }))
    expect(read.shown.map((s) => [s.name, s.text])).toEqual([
      [name(1), 'Found in 1.'],
      [name(FILES + MORE - 1), `Found in ${FILES + MORE - 1}.`],
      [name(FILES + MORE), expect.stringContaining(`What ${name(FILES + MORE)} says.`)],
    ])
    expect(read.leftOut).toBe(FILES + MORE - 3 + 1)
  })

  test('a file that the search names and nobody else may open is not read', async () => {
    const [secret] = (await w.t.admin`select id from knowledge_files where project_id = ${projectId} and name = 'For one person.md'`) as Array<{ id: string }>
    const read = await inA((tx) => sourcesToRead(tx, finds(secret!.id), { ...asked, userId, projectId, cited: [] }))
    expect(read.shown).toEqual([])
  })

  // the last one: it takes the text of nearly all files away
  test('where nearly all files are pictures without text, the few others are not taken for everything there is', async () => {
    const few = [ids[0]!, ids[1]!, ids.at(-1)!]
    await w.t.admin`delete from knowledge_chunks where project_id = ${projectId} and file_id <> all(${`{${few.join(',')}}`}::uuid[])`
    const read = await inA((tx) => sourcesToRead(tx, finds(ids[1]!, few[2]!), { ...asked, userId, projectId, cited: [] }))
    expect(read.shown.map((s) => s.name)).toEqual([name(2), name(FILES + MORE)])
    expect(read.files).toEqual([])
  })
})
