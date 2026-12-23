/**
 * TRC-2.1 against PostgreSQL: what the job `knowledge.source_changed` makes of the sources of a file that changed.
 *
 * - A changed number, list item and table row are `changed` with the words before and now; a change in another chapter moves the
 *   source on without an entry; words that are not there any more are `gone`; a change that is taken back closes its entry.
 * - The job may run twice, and a version that comes while it runs wins.
 * - The texts of earlier versions go with their versions: pruned, refused, deleted.
 * - The same bytes read again are told apart from a change; a file that another one counts instead of is compared with that one.
 * - `specs.knowledge.file_changed` is recorded once for each new version of a project's file, when its text was read.
 * - 1,000 requirements on one file are compared in one run in under a minute.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { chunkMarkdown } from '../../../knowledge/chunker.ts'
import { processExtractor } from '../../../knowledge/extractor.ts'
import { deleteFile, insertVersion } from '../../../knowledge/files.ts'
import { createIngestHandler, replaceChunks } from '../../../knowledge/ingest.ts'
import { hideInQuotes } from '../../../knowledge/personal-data/store.ts'
import { createPurgeHandler } from '../../../knowledge/purge.ts'
import { INGEST_JOB } from '../../../knowledge/queue.ts'
import { refuseForSecret } from '../../../knowledge/refuse.ts'
import { tellChanged } from '../../../knowledge/version-texts.ts'
import { checkSourceTarget, insertSources, type NewSource } from '../../requirement-sources.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { compareSources, runSourceChanges, type Compared } from '../job.ts'
import { useSourceChangesSwitch } from '../switch.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let A = ''
let sctx: SpecsContext
let projectId = ''
const P = {} as Record<'owner' | 'editor', Person>

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'schg')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  projectId = await inA(async (tx) => {
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const p = await createProject(tx, sctx, owner, { name: 'Source changes', key: 'SCH', description: 'TRC-2', visibility: 'private' })
    await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
    return p.id
  })
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// Uploads are 60 an hour for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
  useSourceChangesSwitch(() => true)
})

const inA = <T>(work: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, work, { userId: P.owner.userId })
const sha = (text: string) => createHash('sha256').update(text).digest('hex')

let made = 0
/** A document with `count` criteria, whose sources the tests name. */
async function newDoc(count = 1): Promise<string> {
  const criteria = Array.from({ length: count }, (_, i) => `${i + 1}. WHEN case ${i + 1} is open THE SYSTEM SHALL close it.`).join('\n')
  return inA(async (tx) => {
    const spec = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, {
      name: `Changes ${++made}`, type: 'feature', description: '', markdown: { requirements: `# Requirements: Changes\n\n## Requirements\n\n### Requirement 1: Close\n\n#### Acceptance Criteria\n\n${criteria}` },
    })
    return spec.documents.find((d) => d.kind === 'requirements')!.id
  })
}

/** The text of a version, stored as the ingest job stores it. */
const write = (fileId: string, version: number, markdown: string, at: string | null = projectId) =>
  inA(async (tx) => {
    await tx.named('test.version')`update knowledge_files set current_version = ${version} where id = ${fileId} and org_id = ${tx.orgId}`
    await replaceChunks(tx, { fileId, version, projectId: at, chunks: chunkMarkdown(markdown) })
  })

/** A file with versions of different bytes, the text of the first one in place. */
async function newFile(markdown: string, o: { versions?: number; name?: string; at?: string | null } = {}): Promise<string> {
  const versions = Array.from({ length: o.versions ?? 5 }, (_, i) => ({ version: i + 1, sha256: sha(`${++made} ${i}`) }))
  const at = o.at === undefined ? projectId : o.at
  const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: at, name: o.name ?? `file ${++made}.md`, createdBy: P.owner.userId, chunks: [], versions })
  await write(id, 1, markdown, at)
  return id
}

/** Names quotes of a file as sources of criteria 1, 2, …; answers their ids. */
async function rest(fileId: string, quotes: readonly string[], documentId?: string): Promise<string[]> {
  const doc = documentId ?? (await newDoc(Math.min(quotes.length, 20)))
  return inA(async (tx) => {
    const sources: NewSource[] = []
    for (const [i, quote] of quotes.entries()) {
      const checked = await checkSourceTarget(tx, { userId: P.owner.userId }, projectId, { kind: 'knowledge', fileId, quote })
      sources.push({ anchor: { kind: 'criterion', id: `1.${i + 1}`, text: `Case ${i + 1}`, line: i, endLine: i }, checked, suggestionId: null })
    }
    return (await insertSources(tx, { userId: P.owner.userId, source: 'person' }, { id: doc, projectId }, sources, new Date(w.clock.now))).map((s) => {
      if ('problem' in s) throw new Error(s.problem)
      return s.id
    })
  })
}

const run = (db: Db = w.t.db) => runSourceChanges({ db, signal: new AbortController().signal, log: w.deps.logger })

interface Row {
  state: string
  version: number
  path: string[]
  passage: string | null
  was: string | null
  now: string | null
  quote: string | null
  nowVersion: number | null
  nowFile: string | null
  better: boolean
  changedAt: Date | null
}
const rowOf = async (sourceId: string): Promise<Row | null> =>
  ((await w.t.admin`
    select s.state, r.file_version as version, r.heading_path as path, s.passage, s.was, s.now_passage as now, s.now_quote as quote, s.now_version as "nowVersion", s.now_file_id as "nowFile", s.read_better as better, s.changed_at as "changedAt"
    from requirement_source_files s join requirement_sources r on r.id = s.source_id where s.source_id = ${sourceId}`) as Row[])[0] ?? null
const isDue = async (fileId: string) => ((await w.t.admin`select sources_due_at is not null as due from knowledge_files where id = ${fileId}`) as Array<{ due: boolean }>)[0]!.due
const textsOf = async (fileId: string) => ((await w.t.admin`select version from knowledge_version_texts where file_id = ${fileId} order by version`) as Array<{ version: number }>).map((r) => r.version)

const REFUNDS = (days: string, gifts = 'A gift is paid back to the giver only.') =>
  `# Refunds\n\n## Time limit\n\nBuyers may ask for a refund within ${days} days of the purchase. The day of the purchase does not count.\n\n## Gifts\n\n${gifts}\n\n## Steps\n\n- Ask for the order number.\n- Check the date of the order.\n- Pay the money back to the same card.\n\n## Fees\n\n| Country | Fee |\n| --- | --- |\n| Austria | 3 euros |\n| Belgium | 4 euros |\n| Croatia | 5 euros |`
const LIMIT = 'Buyers may ask for a refund within 14 days of the purchase.'

describe('a new version', () => {
  test('a changed number is `changed` with both passages; a change in another chapter moves the source on, silently', async () => {
    const id = await newFile(REFUNDS('14'))
    const [limit, gift, step, fee] = await rest(id, [LIMIT, 'A gift is paid back to the giver only.', 'Check the date of the order.', 'Belgium 4 euros'])
    expect(await isDue(id)).toBe(true)
    await run()
    expect(await isDue(id)).toBe(false)
    expect(await rowOf(limit!)).toMatchObject({ state: 'same', version: 1, passage: `${LIMIT} The day of the purchase does not count.`, was: null, now: null, changedAt: null })

    await write(id, 2, REFUNDS('7').replace('4 euros', '6 euros'))
    expect(await textsOf(id)).toEqual([1])
    await run()
    expect(await rowOf(limit!)).toEqual({
      state: 'changed', version: 1, path: ['Refunds', 'Time limit'], passage: `${LIMIT} The day of the purchase does not count.`, was: `${LIMIT} The day of the purchase does not count.`,
      now: 'Buyers may ask for a refund within 7 days of the purchase. The day of the purchase does not count.', quote: 'Buyers may ask for a refund within 7 days of the purchase.', nowVersion: 2, nowFile: id, better: false,
      changedAt: expect.any(Date),
    })
    expect(await rowOf(fee!)).toMatchObject({ state: 'changed', version: 1, was: expect.stringContaining('4 euros'), now: expect.stringContaining('6 euros') })
    for (const same of [gift, step]) expect(await rowOf(same!)).toMatchObject({ state: 'same', version: 2, nowVersion: null, changedAt: null })
  })

  test('a list item and a chapter that are gone are `gone`; a sentence in another chapter is followed there', async () => {
    const id = await newFile(REFUNDS('14'))
    const [gift, step, limit] = await rest(id, ['A gift is paid back to the giver only.', 'Ask for the order number.', LIMIT])
    await run()
    await write(id, 2, REFUNDS('14').replace(/## Gifts\n\n.*\n\n/, '').replace('- Ask for the order number.\n', '').replace('## Time limit', '## How long buyers have'))
    await run()
    for (const gone of [gift, step]) expect(await rowOf(gone!)).toMatchObject({ state: 'gone', version: 1, now: null, quote: null, nowVersion: 2, changedAt: expect.any(Date) })
    expect((await rowOf(gift!))!.was).toBe('A gift is paid back to the giver only.')
    expect(await rowOf(limit!)).toMatchObject({ state: 'same', version: 2, path: ['Refunds', 'How long buyers have'] })
  })

  test('a number deep in a paragraph that the index holds in several pieces', async () => {
    const long = (n: number) => `# Desk\n\nThe clerk writes down the number of the parcel. ${'More words follow here for a while. '.repeat(90)}The limit is ${n} parcels. ${'And more after it. '.repeat(90)}`
    const id = await newFile(long(5))
    const [source] = await rest(id, ['The clerk writes down the number of the parcel.'])
    await run()
    await write(id, 2, long(9))
    await run()
    const row = (await rowOf(source!))!
    expect([row.state, row.was!.includes('The limit is 5 parcels.'), row.now!.includes('The limit is 9 parcels.')]).toEqual(['changed', true, true])
  })

  test('running twice changes nothing; a third version that takes the change back closes the entry; the next one is found again', async () => {
    const id = await newFile(REFUNDS('14'))
    const [limit] = await rest(id, [LIMIT])
    await write(id, 2, REFUNDS('7'))
    await run()
    const before = await rowOf(limit!)
    expect(before).toMatchObject({ state: 'changed', version: 1 })
    await w.t.admin`update knowledge_files set sources_due_at = now() where id = ${id}`
    await run()
    expect(await rowOf(limit!)).toEqual(before)

    await write(id, 3, REFUNDS('14', 'Gifts are paid back to nobody.'))
    await run()
    expect(await rowOf(limit!)).toMatchObject({ state: 'same', version: 3, was: null, now: null, changedAt: null })
    await write(id, 4, REFUNDS('30'))
    await run()
    expect(await rowOf(limit!)).toMatchObject({ state: 'changed', version: 3, quote: 'Buyers may ask for a refund within 30 days of the purchase.', nowVersion: 4 })
    // and a fifth one that says something else again is a change of its own
    const changedAt = (await rowOf(limit!))!.changedAt!
    await write(id, 5, REFUNDS('60'))
    await run()
    const last = (await rowOf(limit!))!
    expect([last.version, last.nowVersion, last.changedAt! > changedAt]).toEqual([3, 5, true])
  })

  test('a version that comes while the job runs wins', async () => {
    const id = await newFile(REFUNDS('14'))
    const [limit] = await rest(id, [LIMIT])
    await run()
    await write(id, 2, REFUNDS('7'))
    let isFirst = true
    const interrupted = {
      withOrg: async (orgId, work, opts) => {
        if (opts?.name === 'knowledge.source_changes.store' && isFirst) {
          isFirst = false
          await write(id, 3, REFUNDS('21'))
        }
        return w.t.db.withOrg(orgId, work, opts)
      },
    } as Pick<Db, 'withOrg'>
    expect(await compareSources(interrupted, A, id)).toBeNull()
    expect(await rowOf(limit!)).toMatchObject({ state: 'same', version: 1 })
    expect(await isDue(id)).toBe(true)
    await run()
    expect(await rowOf(limit!)).toMatchObject({ state: 'changed', version: 1, nowVersion: 3, now: expect.stringContaining('within 21 days') })
  })

  test('a source from before this feature, of a version whose text is not kept: found by its words, or by what is most like them', async () => {
    const id = await newFile(REFUNDS('14'))
    const [limit, gift] = await rest(id, [LIMIT, 'A gift is paid back to the giver only.'])
    useSourceChangesSwitch(() => false)
    await write(id, 2, REFUNDS('7'))
    expect(await textsOf(id)).toEqual([])
    expect(await run()).toMatchObject({ files: 0 })
    expect([await isDue(id), await rowOf(limit!)]).toEqual([true, null])
    useSourceChangesSwitch(() => true)
    await run()
    expect(await rowOf(gift!)).toMatchObject({ state: 'same', version: 2 })
    expect(await rowOf(limit!)).toMatchObject({ state: 'changed', version: 1, passage: null, was: null, quote: 'Buyers may ask for a refund within 7 days of the purchase.' })
  })
})

describe('what is not a change of the file', () => {
  test('the same version read again, and the same bytes in a new version, are only read better', async () => {
    const id = await newFile(REFUNDS('14'))
    const [limit, fee] = await rest(id, [LIMIT, 'Belgium 4 euros'])
    await run()
    await write(id, 1, REFUNDS('14').replace('Belgium', 'Belgium (north)'))
    await run()
    expect([await textsOf(id), (await rowOf(limit!))!.state]).toEqual([[], 'same'])
    expect(await rowOf(fee!)).toMatchObject({ state: 'changed', better: true, version: 1, nowVersion: 1 })
    await w.t.admin`update knowledge_versions set sha256 = ${sha(id)} where file_id = ${id} and version in (1, 2)`
    await write(id, 2, REFUNDS('14').replace('Belgium', 'Belgium (north)'))
    await run()
    expect(await rowOf(fee!)).toMatchObject({ state: 'changed', better: true, version: 1, nowVersion: 2 })
    // the next bytes are a change
    await write(id, 3, REFUNDS('14').replace('Belgium', 'Belgium (north)'))
    await run()
    expect(await rowOf(fee!)).toMatchObject({ state: 'changed', better: false, nowVersion: 3 })
  })
})

describe('a file that another one counts instead of', () => {
  test('its sources are compared with that one, and with their own file again after Undo', async () => {
    const old = await newFile(REFUNDS('14'), { name: `Refunds ${++made}.docx` })
    const next = await newFile(REFUNDS('7'), { name: `Refunds ${++made}.docx` })
    const [limit, gift] = await rest(old, [LIMIT, 'A gift is paid back to the giver only.'])
    await run()
    const decide = async (decision: string, others?: string[]) => expect((await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/knowledge/${next}/copies`, { decision, ...(others ? { others } : {}) })).status).toBe(204)
    await decide('only_this', [old])
    await run()
    expect(await rowOf(limit!)).toMatchObject({ state: 'changed', version: 1, nowFile: next, nowVersion: 1, now: expect.stringContaining('within 7 days'), better: false })
    // what says the same stays with its own file
    expect(await rowOf(gift!)).toMatchObject({ state: 'same', version: 1, passage: 'A gift is paid back to the giver only.' })
    // a new version of the one that counts
    await write(next, 2, REFUNDS('14'))
    await run()
    await run()
    expect((await rowOf(limit!))!.state).toBe('same')
    await write(next, 3, REFUNDS('5'))
    await run()
    await run()
    expect(await rowOf(limit!)).toMatchObject({ state: 'changed', nowVersion: 3 })
    await decide('undo')
    await run()
    expect(await rowOf(limit!)).toMatchObject({ state: 'same', version: 1, nowFile: null })
    await decide('only_this', [old])
    await run()
    expect((await rowOf(limit!))!.state).toBe('changed')
    await inA((tx) => deleteFile(tx, next))
    await run()
    expect((await rowOf(limit!))!.state).toBe('same')
  })
})

describe('what is kept goes', () => {
  const extractor = processExtractor({ timeoutMs: 30_000, maxChars: 2_000_000, maxRssMb: 1024 })
  const ingest = createIngestHandler(() => ({ objects: w.deps.objects, extractor, config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 3, ingestConcurrency: 2 }, enabled: () => true, auditSink: w.deps.auditSink }))
  const jobCtx = () => ({ orgId: A, db: w.t.db, log: w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })
  /** A file uploaded through the routes and read by the ingest job; answers its id. */
  async function upload(name: string, text: string, at: string | null = projectId): Promise<string> {
    const bytes = new TextEncoder().encode(text)
    const res = await w.call(P.owner, 'POST', at ? `/api/v1/orgs/${A}/spec-projects/${at}/knowledge` : `/api/v1/orgs/${A}/knowledge`, { files: [{ name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: sha(text) }] })
    expect(res.status).toBe(201)
    const up = res.body.uploads[0] as { fileId: string; objectId: string; url: string; headers: Record<string, string> }
    expect((await w.fetch(up.url, { method: 'PUT', headers: { ...up.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
    expect((await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/objects/${up.objectId}/complete`)).status).toBe(200)
    await w.deps.objects.verify(A, up.objectId)
    for (const j of (await w.t.admin`select id, payload from jobs where kind = ${INGEST_JOB} and status = 'queued' and payload->>'fileId' = ${up.fileId}`) as Array<{ id: string; payload: Record<string, unknown> }>) {
      await ingest(j.payload, jobCtx())
      await w.t.admin`update jobs set status = 'done' where id = ${j.id}`
    }
    return up.fileId
  }
  const told = async (fileId: string) =>
    ((await w.t.admin`select data->>'version' as v, source, actor_user_id as "by" from spec_activity where verb = 'specs.knowledge.file_changed' and object_id = ${fileId} order by id`) as Array<{ v: string; source: string; by: string | null }>)

  test('the text of a pruned version goes with it, and each new version is told once', async () => {
    let id = ''
    for (let n = 1; n <= 6; n++) id = await upload('pruned.md', REFUNDS(String(n)))
    const versions = ((await w.t.admin`select version from knowledge_versions where file_id = ${id} order by version`) as Array<{ version: number }>).map((r) => r.version)
    expect(versions.at(-1)).toBe(6)
    expect(versions.length).toBeLessThan(6)
    expect(await textsOf(id)).toEqual(versions.filter((v) => v !== 6))
    expect(await told(id)).toEqual([2, 3, 4, 5, 6].map((v) => ({ v: String(v), source: 'person', by: P.owner.userId })))
    const [audit] = (await w.t.admin`select actor_type as actor, details from audit_events where org_id = ${A} and action = 'specs.knowledge.file_changed' and target_id = ${id} order by id limit 1`) as Array<{ actor: string; details: unknown }>
    expect(audit).toEqual({ actor: 'system', details: { project_id: projectId, version: 2, kind: 'file', content_type: 'text/markdown' } })
    // read once more: nobody is told again
    await inA((tx) => tellChanged(tx, { audit: w.deps.auditSink }, { fileId: id, version: 6, contentType: 'text/markdown' }))
    expect(await told(id)).toHaveLength(5)
  })

  test("a synchronised version is told as the system's; a file of the organisation and a version that cannot be read are not told", async () => {
    const synced = await newFile('# One\n\nSome words.', { versions: 1 })
    const [object] = (await w.t.admin`select object_id as id from knowledge_versions where file_id = ${synced}`) as Array<{ id: string }>
    await w.t.admin`delete from knowledge_versions where file_id = ${synced}`
    await inA((tx) => insertVersion(tx, { userId: null }, { fileId: synced, version: 2, objectId: object!.id, contentType: 'text/markdown', sizeBytes: 10, sha256: sha('x'), uploadedBy: null }))
    for (let i = 0; i < 2; i++) await inA((tx) => tellChanged(tx, { audit: w.deps.auditSink }, { fileId: synced, version: 2, contentType: 'text/markdown' }))
    expect(await told(synced)).toEqual([{ v: '2', source: 'system', by: null }])

    await upload('organisation.md', '# One', null)
    expect(await told(await upload('organisation.md', '# Two', null))).toEqual([])
    const secret = ['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')
    const id = await upload('with a key.md', '# Keys\n\nThe key is in the safe.')
    const [source] = await rest(id, ['The key is in the safe.'])
    await run()
    expect(await rowOf(source!)).toMatchObject({ state: 'same' })
    await upload('with a key.md', `# Keys\n\nThe key is ${secret} for now.`)
    expect([await told(id), await textsOf(id), await rowOf(source!)]).toEqual([[], [1], null])
    // the next one that can be read is compared with the version the requirement was written from
    await upload('with a key.md', '# Keys\n\nThe key is in the drawer.')
    await run()
    expect((await told(id)).map((t) => t.v)).toEqual(['3'])
    expect(await rowOf(source!)).toMatchObject({ state: 'changed', was: 'The key is in the safe.', now: 'The key is in the drawer.', nowVersion: 3 })
  })

  test('nothing of a refused version stays, and nothing of a deleted file', async () => {
    const id = await newFile(REFUNDS('14'))
    const [limit] = await rest(id, [LIMIT])
    await write(id, 2, REFUNDS('7'))
    await write(id, 3, REFUNDS('8'))
    await run()
    expect([await textsOf(id), (await rowOf(limit!))!.state]).toEqual([[1, 2], 'changed'])
    await inA((tx) => refuseForSecret(tx, undefined, { fileId: id, version: 2 }, { rule: 'test', line: 1 }, 'test'))
    expect([await textsOf(id), await rowOf(limit!)]).toEqual([[1], null])

    const other = await newFile(REFUNDS('14'))
    const [source] = await rest(other, [LIMIT])
    await write(other, 2, REFUNDS('7'))
    await run()
    await inA((tx) => deleteFile(tx, other))
    expect([await textsOf(other), await rowOf(source!)]).toEqual([[], null])
    await createPurgeHandler({ objects: w.deps.objects })({ fileId: other }, jobCtx() as never)
    expect(await w.t.admin`select 1 from knowledge_files where id = ${other}`).toHaveLength(0)
    expect((await w.t.admin`select label, quote from requirement_sources where id = ${source!}`)[0]).toMatchObject({ quote: LIMIT })
  })

  test('values that are hidden in a file are hidden in the passages of its sources', async () => {
    const id = await newFile('# People\n\nAsk anna.example@web-post.net about the refund within 14 days.')
    const [source] = await rest(id, ['about the refund within 14 days'])
    await run()
    await write(id, 2, '# People\n\nAsk anna.example@web-post.net about the refund within 7 days.')
    await run()
    expect((await rowOf(source!))!.now).toContain('anna.example@web-post.net')
    await inA((tx) => hideInQuotes(tx, id, { hide: ['email'], leaveOut: [] }, [{ kind: 'email', count: 1, columns: [] }] as never))
    const row = (await rowOf(source!))!
    for (const words of [row.passage, row.was, row.now, row.quote]) expect(words).not.toContain('anna.example')
    expect(row.now).toContain('within 7 days')
  })
})

test('1,000 requirements on one file are compared in one run in under a minute', async () => {
  const section = (n: number, limit: number) => `## Rule ${n}\n\nParcels of the class ${n} are kept for ${limit} days at the desk, and the sender of class ${n} is told on the day after. Nobody opens them before.`
  const text = (changed: (n: number) => boolean) => `# Rules\n\n${Array.from({ length: 1000 }, (_, i) => section(i, changed(i) ? 9 : 5)).join('\n\n')}`
  const id = await newFile(text(() => false))
  const quotes = Array.from({ length: 1000 }, (_, i) => `Parcels of the class ${i} are kept for 5 days at the desk`)
  for (let i = 0; i < 1000; i += 100) await rest(id, quotes.slice(i, i + 100))
  await run()
  await write(id, 2, text((n) => n % 10 === 0))
  const started = performance.now()
  const result = (await compareSources(w.t.db, A, id)) as Compared
  expect(result).toEqual({ same: 900, changed: 100, gone: 0 })
  expect(performance.now() - started).toBeLessThan(60_000)
}, 180_000)
