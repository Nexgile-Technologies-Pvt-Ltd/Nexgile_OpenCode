/**
 * Personal data in knowledge files against PostgreSQL (DSI-6.2): two organisations, a private project with an Editor and
 * a Viewer, the objects service on the in-memory store, and the converter as its own process, as in production.
 *
 * - The upload of an Excel file with a customer sheet: it waits (`held`), and until a person decides nobody reads it, on
 *   no way: preview, download, the object's own link, search, an agent's tools; what was found is kinds, counts and
 *   columns, the examples are covered, and a Viewer or another organisation sees neither.
 * - The decision: hidden (the file without the values is the only one stored, the other columns are as they were, and it
 *   opens again), a column left out, kept with a reason (in the audit log, without the data), not stored (the version
 *   before is back, or the file is gone); a reason that holds personal data, a missing one, a decision made twice, an
 *   older version.
 * - Nobody decides: the hourly job deletes the version after 7 days, and not before.
 * - The policy: `refuse` passed by nobody (upload, note, decision, a policy changed later), `mask` without a question,
 *   `allow`, a source without a person to ask, and who may read and change it.
 * - Files stored before: the job lists what it finds and leaves the file as it is; hidden later, the file's quotes in
 *   requirements lose the values too, and earlier versions nobody decided about go.
 * - Notes: written with a reason or not at all; one that gets personal data in the editor is listed.
 * - Everywhere: no value in a log line, an audit row, a job or the findings.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { KnowledgeFileDetail, KnowledgePersonalData, PERSONAL_DATA_KINDS, type PersonalDataPolicy, type PersonalDataRule } from '@nexgile/platform-client'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { createDocumentIndexHandler } from '../documents.ts'
import { processExtractor } from '../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../ingest.ts'
import { createReviewHandler, sweepHeld } from '../personal-data/jobs.ts'
import { usePersonalDataSwitch } from '../personal-data/policy.ts'
import { createPurgeHandler } from '../purge.ts'
import { DOCUMENT_INDEX_JOB, INGEST_JOB, PURGE_JOB } from '../queue.ts'
import { knowledgeFilePassages } from '../text.ts'

setDefaultTimeout(60_000)

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', name)))
const text = (s: string) => new TextEncoder().encode(s)
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

/** Made-up values of the fixtures and of the texts below: none may reach a log line, an audit row, a job or a finding. */
const VALUES = ['Brandtner', 'Özkan', 'brandtner@', 'oezkan@', 'privat@web-post', 'DE5964', '6474 3673', 'GB78NEXG', '447700900101', '7700 900', 'Ramaswamy', 'mira.holt@']
const withoutValues = (value: unknown) => {
  const s = typeof value === 'string' ? value : JSON.stringify(value)
  for (const v of VALUES) expect(s).not.toContain(v)
}

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let project = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'member' | 'outsider', Person>
const extractor = processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
const captured = createCapturingLogger()

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const files = () => `${org()}/spec-projects/${project}/knowledge`
const file = (fileId: string, orgId = A) => `${org(orgId)}/knowledge/${fileId}`
const found = (fileId: string) => `${file(fileId)}/personal-data`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'pdat')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.member = await w.signIn(`pdat-member-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.member, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  project = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: 'Shop', key: 'PDA', description: 'DSI-6', visibility: 'private' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
}, 120_000)

afterAll(async () => {
  await w?.close()
})
beforeEach(() => {
  w.clock.now += 3_601_000
})
afterEach(async () => {
  usePersonalDataSwitch(() => true)
  await w.t.admin`update organizations set settings = settings #- '{specs,personalData}' where id = ${A}`
})

// ── helpers ─────────────────────────────────────────────────────────────────

interface Upload {
  fileId: string
  objectId: string
  version: number
}

async function upload(name: string, bytes: Uint8Array, contentType: string, who = P.editor): Promise<Upload> {
  const res = await w.call(who, 'POST', files(), { files: [{ name, contentType, sizeBytes: bytes.byteLength, sha256: sha(bytes) }] })
  expect(res.status).toBe(201)
  const u = res.body.uploads[0] as Upload & { url: string; headers: Record<string, string> }
  expect((await w.fetch(u.url, { method: 'PUT', headers: { ...u.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
  expect((await w.call(who, 'POST', `${org()}/objects/${u.objectId}/complete`)).status).toBe(200)
  await w.deps.objects.verify(A, u.objectId)
  return u
}

const jobDeps = () => ({ objects: w.deps.objects, extractor, config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 }, enabled: () => true, auditSink: w.deps.auditSink })
const ingest = createIngestHandler(jobDeps)
const indexNote = createDocumentIndexHandler(jobDeps)
const purge = createPurgeHandler(jobDeps)
const review = createReviewHandler(jobDeps, conversionPlaces(() => 2))
const ctx = () => ({ orgId: A, db: w.t.db, log: captured.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(w.clock.now) })

/** Runs the queued knowledge jobs of the file, oldest first, as the worker would. */
async function run(fileId: string): Promise<string[]> {
  const out: string[] = []
  for (;;) {
    const [job] = (await w.t.admin`
      select id, kind, payload from jobs where kind in (${INGEST_JOB}, ${DOCUMENT_INDEX_JOB}, ${PURGE_JOB}) and status = 'queued' and payload->>'fileId' = ${fileId} order by created_at, id limit 1`) as Array<{ id: string; kind: string; payload: Record<string, unknown> }>
    if (!job) return out
    withoutValues(job.payload)
    const handler = { [INGEST_JOB]: ingest, [DOCUMENT_INDEX_JOB]: indexNote, [PURGE_JOB]: purge }[job.kind]!
    const result = await handler(job.payload, ctx())
    out.push(typeof result === 'string' ? result : result.status)
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
}

/** Uploads and reads the file. */
async function read(name: string, bytes: Uint8Array, contentType: string): Promise<Upload & { outcome: string[] }> {
  const u = await upload(name, bytes, contentType)
  return { ...u, outcome: await run(u.fileId) }
}

const setPolicy = async (rules: Partial<Record<keyof PersonalDataPolicy, PersonalDataRule>>, other: PersonalDataRule = 'ask') => {
  const policy = { ...Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, other])), ...rules }
  const res = await w.call(P.admin, 'PUT', `${org()}/settings/personal-data`, { policy })
  expect(res.status).toBe(200)
}

const audit = async (targetId: string, action: string) =>
  (await w.t.admin`select actor_id as "actorId", details from audit_events where org_id = ${A} and action = ${action} and target_id = ${targetId} order by id`) as Array<{ actorId: string; details: Record<string, any> }>
const stored = async (fileId: string) =>
  (await w.t.admin`select v.version, v.object_id as "objectId", v.sha256, v.personal_data as state, o.state as object from knowledge_versions v left join objects o on o.id = v.object_id where v.file_id = ${fileId} order by v.version`) as Array<{ version: number; objectId: string | null; sha256: string; state: string | null; object: string | null }>
/** An object's bytes, or null once it is gone. */
async function bytesOf(objectId: string): Promise<Uint8Array | null> {
  if (await gone(objectId)) return null
  return new Uint8Array(await new Response(await w.deps.objects.read(A, objectId)).arrayBuffer())
}
const gone = async (objectId: string) => ((await w.t.admin`select count(*)::int as n from objects where id = ${objectId}`) as Array<{ n: number }>)[0]!.n === 0
const hits = async (q: string) => ((await w.call(P.viewer, 'GET', `${files()}/search?q=${encodeURIComponent(q)}`)).body.hits as Array<{ fileId: string }>).map((h) => h.fileId)
const markdownOf = async (bytes: Uint8Array, type: string) => (await extractor.extract(bytes, type)).markdown
const decide = (who: Person, fileId: string, body: Record<string, unknown>) => w.call(who, 'POST', found(fileId), body)
const ALL = [...PERSONAL_DATA_KINDS]

const CSV = 'Order;Name;E-Mail\n4006734692523203;Anna Brandtner;anna.brandtner@web-post.net\n4006734692523204;Jürgen Özkan;j.oezkan@web-post.net\n4006734692523205;Maja van der Meulen;maja.meulen@web-post.net\n'

// ── the upload ──────────────────────────────────────────────────────────────

describe('a file with personal data waits', () => {
  let u: Upload & { outcome: string[] }
  test('it is held: the list, the detail and the filter say so, with kinds and counts', async () => {
    u = await read('customers.xlsx', fixture('customers.xlsx'), XLSX)
    expect(u.outcome).toEqual(['held'])
    const detail = await w.call(P.viewer, 'GET', file(u.fileId))
    expect(KnowledgeFileDetail.safeParse(detail.body).success).toBe(true)
    expect(detail.body.file).toMatchObject({ status: 'held', refused: null, failedReason: null, personalData: { state: 'held' } })
    expect(detail.body.versions[0]).toMatchObject({ downloadable: false, personalData: { state: 'held' } })
    const kinds = detail.body.file.personalData.found.map((f: { kind: string }) => f.kind)
    expect(kinds).toEqual(expect.arrayContaining(['person_name', 'email', 'phone', 'iban']))
    // the order numbers of the first sheet look like card numbers and are none
    expect(kinds).not.toContain('card')
    const until = Date.parse(detail.body.file.personalData.deleteAt) - Date.now()
    expect(until).toBeGreaterThan(6.9 * 86_400_000)
    expect(until).toBeLessThanOrEqual(7 * 86_400_000)
    const clean = await read('plain.md', text('# Plain\n\nNothing about anyone.'), 'text/markdown')
    expect(clean.outcome).toEqual(['ready'])
    const undecided = (await w.call(P.viewer, 'GET', `${files()}?personalData=undecided`)).body.items.map((f: { id: string }) => f.id)
    expect(undecided).toContain(u.fileId)
    expect(undecided).not.toContain(clean.fileId)
    withoutValues(detail.body)
  })

  test('nobody reads it on any way, whatever their role', async () => {
    for (const who of [P.owner, P.admin, P.editor, P.viewer]) {
      for (const way of ['download', 'preview']) {
        const res = await w.fetch(`${BASE}${file(u.fileId)}/versions/1/${way}`, { headers: { cookie: who.cookie } })
        expect([way, res.status]).toEqual([way, 409])
        expect(await res.json()).toMatchObject({ error: { code: 'conflict', details: { reason: 'held' } } })
      }
      expect((await w.call(who, 'GET', `${org()}/objects/${u.objectId}/download-url`)).status).toBeGreaterThanOrEqual(403)
    }
    expect(await hits('Brandtner')).toEqual([])
    expect(await hits('Garden chair')).toEqual([])
    expect(((await w.t.admin`select count(*)::int as n from knowledge_chunks where file_id = ${u.fileId}`) as Array<{ n: number }>)[0]!.n).toBe(0)
    expect(await w.t.db.withOrg(A, (tx) => knowledgeFilePassages(tx, u.fileId))).toBeNull()
  })

  test('the dialog: columns with their counts and covered examples, for whoever may manage the file only', async () => {
    const res = await w.call(P.editor, 'GET', found(u.fileId))
    expect(res.status).toBe(200)
    expect(KnowledgePersonalData.safeParse(res.body).success).toBe(true)
    expect(res.body).toMatchObject({ version: 1, state: 'held', canHide: true, hideFailure: null, earlierVersions: 0, policy: { iban: 'ask' } })
    const email = res.body.findings.find((f: { kind: string }) => f.kind === 'email')
    expect(email.columns).toEqual([expect.objectContaining({ sheet: 'Customers', heading: 'E-Mail', matching: 5, filled: 5 })])
    withoutValues(res.body)
    const examples = await w.call(P.editor, 'GET', `${found(u.fileId)}/examples`)
    expect(examples.status).toBe(200)
    expect(examples.body.examples.find((e: { kind: string }) => e.kind === 'email').values[0]).toMatch(/^a•+@/)
    withoutValues(examples.body)
    for (const path of [found(u.fileId), `${found(u.fileId)}/examples`]) {
      expect((await w.call(P.viewer, 'GET', path)).status).toBe(403)
      expect((await w.call(P.member, 'GET', path)).status).toBe(404)
      expect((await w.call(P.outsider, 'GET', path)).status).toBe(404)
    }
    expect((await decide(P.viewer, u.fileId, { decision: 'discard', version: 1 })).status).toBe(403)
    expect((await decide(P.outsider, u.fileId, { decision: 'discard', version: 1 })).status).toBe(404)
    const rows = await audit(u.fileId, 'specs.knowledge.personal_data_found')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.details).toMatchObject({ version: 1, state: 'held', found: expect.arrayContaining([{ kind: 'iban', count: 5 }]) })
  })

  test('hidden: the file without the values is the only one stored, opens, and its other columns are as they were', async () => {
    const res = await decide(P.editor, u.fileId, { decision: 'store', version: 1, hide: ALL, leaveOut: [] })
    expect([res.status, res.body.file.status]).toEqual([202, 'processing'])
    // decided, and not hidden yet: still nobody reads it
    expect((await w.call(P.owner, 'GET', `${file(u.fileId)}/versions/1/download`)).status).toBe(409)
    expect(await run(u.fileId)).toEqual(['ready'])
    const [version] = await stored(u.fileId)
    expect(version).toMatchObject({ state: 'hidden', object: 'ready' })
    expect(version!.objectId).not.toBe(u.objectId)
    expect(await gone(u.objectId)).toBe(true)
    const bytes = (await bytesOf(version!.objectId!))!
    expect(sha(bytes)).toBe(version!.sha256)
    const before = await markdownOf(fixture('customers.xlsx'), XLSX)
    const after = await markdownOf(bytes, XLSX)
    withoutValues(after)
    expect(after).toContain('[email address hidden]')
    const orders = (md: string) => md.slice(md.indexOf('## Orders'), md.indexOf('## Customers'))
    expect(orders(after)).toBe(orders(before))
    expect(orders(after)).toContain('Garden chair')
    expect((after.match(/pays late/g) ?? []).length).toBe((before.match(/pays late/g) ?? []).length)
    expect(await hits('Garden chair')).toEqual([u.fileId])
    expect(await hits('Brandtner')).toEqual([])
    expect((await w.call(P.viewer, 'GET', `${file(u.fileId)}/versions/1/download`)).status).toBe(302)
    const detail = (await w.call(P.viewer, 'GET', file(u.fileId))).body
    expect(detail.file).toMatchObject({ status: 'ready', personalData: { state: 'hidden', deleteAt: null } })
    const [row] = await audit(u.fileId, 'specs.knowledge.personal_data_decided')
    expect(row).toMatchObject({ actorId: P.editor.userId, details: { decision: 'hide', kept: [], reason: null, columns_left_out: 0 } })
    withoutValues(row!.details)
    // decided once
    expect((await decide(P.editor, u.fileId, { decision: 'discard', version: 1 })).status).toBe(409)
  })

  test('some kinds hidden and others kept: the file says which of them it still has', async () => {
    const csv = new TextEncoder().encode(['Name,Email', ...['Anna Vogel', 'Bernd Kranz', 'Clara Weiss', 'Dora Lenz'].map((n) => `${n},${n.split(' ')[0]!.toLowerCase()}@fabrikam-mail.de`)].join('\n'))
    const d = await read('partly.csv', csv, 'text/csv')
    expect(d.outcome).toEqual(['held'])
    expect((await decide(P.editor, d.fileId, { decision: 'store', version: 1, hide: ['email'], leaveOut: [], reason: 'They asked to be named' })).status).toBe(202)
    expect(await run(d.fileId)).toEqual(['ready'])
    const personalData = { state: 'hidden', found: [{ kind: 'email', count: 4 }], kept: [{ kind: 'person_name', count: 4 }], deleteAt: null }
    const detail = (await w.call(P.viewer, 'GET', file(d.fileId))).body
    expect([detail.file.personalData, detail.versions[0].personalData]).toEqual([personalData, personalData])
  })

  test('a Word file is hidden the same way and opens', async () => {
    const d = await read('letter.docx', fixture('letter.docx'), DOCX)
    expect(d.outcome).toEqual(['held'])
    expect((await decide(P.editor, d.fileId, { decision: 'store', version: 1, hide: ALL, leaveOut: [] })).status).toBe(202)
    expect(await run(d.fileId)).toEqual(['ready'])
    const [version] = await stored(d.fileId)
    const after = await markdownOf((await bytesOf(version!.objectId!))!, DOCX)
    withoutValues(after)
    expect(after).toContain('Late deliveries')
    expect(after).toContain('4006734692523203')
    expect(await gone(d.objectId)).toBe(true)
  })

  test('one column left out: it is empty, the rest stays as it is with a reason', async () => {
    const v = await read('orders.csv', text(CSV), 'text/csv')
    const { findings } = (await w.call(P.editor, 'GET', found(v.fileId))).body
    const names = findings.find((f: { kind: string }) => f.kind === 'person_name').columns[0]
    const leaveOut = [`${names.table}:${names.column}`]
    const refused = await decide(P.editor, v.fileId, { decision: 'store', version: 1, hide: [], leaveOut })
    expect([refused.status, refused.body.error]).toMatchObject([422, { code: 'personal_data_reason', details: { kinds: ['email'] } }])
    expect((await decide(P.editor, v.fileId, { decision: 'store', version: 1, hide: [], leaveOut: ['7:7'], reason: 'Addresses of our test system' })).status).toBe(400)
    expect((await decide(P.editor, v.fileId, { decision: 'store', version: 1, hide: [], leaveOut, reason: 'Addresses of our test system' })).status).toBe(202)
    expect(await run(v.fileId)).toEqual(['ready'])
    const [version] = await stored(v.fileId)
    const after = new TextDecoder().decode((await bytesOf(version!.objectId!))!)
    expect(after).not.toContain('Brandtner')
    expect(after).toContain('4006734692523203;')
    expect(after).toContain(';anna.brandtner@web-post.net')
    expect((await audit(v.fileId, 'specs.knowledge.personal_data_decided')).map((r) => r.details)).toEqual([{ version: 1, found: expect.anything(), decision: 'hide', hidden: [], kept: ['email'], columns_left_out: 1, reason: 'Addresses of our test system' }])
  })
})

describe('kept, or not stored', () => {
  test('keeping needs a reason without personal data; it is in the audit log, the data is not', async () => {
    const k = await read('kept.csv', text(CSV), 'text/csv')
    const keep = (reason?: string) => decide(P.editor, k.fileId, { decision: 'store', version: 1, hide: [], leaveOut: [], ...(reason === undefined ? {} : { reason }) })
    expect((await keep()).body.error.code).toBe('personal_data_reason')
    expect((await keep('   ')).status).toBe(400)
    const own = await keep('mira.holt@web-post.net asked for it')
    expect([own.status, own.body.error.code]).toEqual([422, 'personal_data_found'])
    withoutValues(own.body)
    expect((await stored(k.fileId))[0]!.state).toBe('held')
    expect((await keep('Made-up people of the training shop')).status).toBe(202)
    expect(await run(k.fileId)).toEqual(['ready'])
    expect((await stored(k.fileId)).map((v) => [v.objectId, v.state])).toEqual([[k.objectId, 'kept']])
    // the addresses that were kept in orders.csv have the name in them, and are found by it too
    expect(await hits('Brandtner')).toContain(k.fileId)
    const [row] = await audit(k.fileId, 'specs.knowledge.personal_data_decided')
    expect(row!.details).toMatchObject({ decision: 'keep', kept: ['person_name', 'email'], reason: 'Made-up people of the training shop', found: [{ kind: 'person_name', count: 3 }, { kind: 'email', count: 3 }] })
  })

  test('not stored: the file and its bytes go; with an earlier version, that one is back and found again', async () => {
    const first = await read('not-stored.csv', text(CSV), 'text/csv')
    const res = await decide(P.editor, first.fileId, { decision: 'discard', version: 1 })
    expect([res.status, res.body.file]).toEqual([202, null])
    expect((await w.call(P.editor, 'GET', file(first.fileId))).status).toBe(404)
    expect(await run(first.fileId)).toEqual(['purged'])
    expect(await gone(first.objectId)).toBe(true)

    const v1 = await read('versions.md', text('# Rules\n\nThe saffron rule holds.'), 'text/markdown')
    const v2 = await upload('versions.md', text('# Rules\n\nAsk Anna: anna.brandtner@web-post.net'), 'text/markdown')
    expect(await run(v2.fileId)).toEqual(['held'])
    // the version before stays found meanwhile, and readable
    expect(await hits('saffron')).toEqual([v1.fileId])
    expect((await w.call(P.viewer, 'GET', `${file(v1.fileId)}/versions/1/download`)).status).toBe(302)
    const back = await decide(P.editor, v1.fileId, { decision: 'discard', version: 2 })
    expect(back.body.file).toMatchObject({ currentVersion: 1, status: 'processing' })
    expect(await gone(v2.objectId)).toBe(true)
    expect(await run(v1.fileId)).toEqual(['ready'])
    expect(await hits('saffron')).toEqual([v1.fileId])
    // the number is free again, and the next upload of it is read
    const again = await upload('versions.md', text('# Rules\n\nThe cobalt rule holds.'), 'text/markdown')
    expect(again.version).toBe(2)
    expect(await run(v1.fileId)).toEqual(['ready'])
    expect(await hits('cobalt')).toEqual([v1.fileId])
  })

  test('a decision about a version that is not the current one any more: 409, but it can still be deleted', async () => {
    const v1 = await read('older.csv', text(CSV), 'text/csv')
    const v2 = await upload('older.csv', text('Order;Article\n1;Chair\n2;Table\n'), 'text/csv')
    expect(await run(v1.fileId)).toEqual(['ready'])
    expect((await decide(P.editor, v1.fileId, { decision: 'store', version: 1, hide: ALL, leaveOut: [] })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'changed' } })
    expect((await w.call(P.editor, 'GET', `${file(v1.fileId)}/versions/1/download`)).status).toBe(409)
    expect((await decide(P.editor, v1.fileId, { decision: 'discard', version: 1 })).body.file).toMatchObject({ currentVersion: 2, status: 'ready' })
    expect(await gone(v1.objectId)).toBe(true)
    expect((await stored(v1.fileId)).map((v) => v.objectId)).toEqual([v2.objectId])
  })

  test('two people decide at once: one decision counts', async () => {
    const f = await read('race.csv', text(CSV), 'text/csv')
    const [a, b] = await Promise.all([
      decide(P.editor, f.fileId, { decision: 'store', version: 1, hide: ALL, leaveOut: [] }),
      decide(P.admin, f.fileId, { decision: 'store', version: 1, hide: [], leaveOut: [], reason: 'Made-up people' }),
    ])
    expect([a.status, b.status].sort()).toEqual([202, 409])
    expect(await run(f.fileId)).toEqual(['ready'])
    expect(await audit(f.fileId, 'specs.knowledge.personal_data_decided')).toHaveLength(1)
  })

  test('nobody decides for 7 days: the version is deleted, not a minute before', async () => {
    const one = await read('forgotten.csv', text(CSV), 'text/csv')
    const kept = await read('forgotten.md', text('# Kept\n\nThe umber rule holds.'), 'text/markdown')
    const two = await upload('forgotten.md', text('# Kept\n\nAsk Anna: anna.brandtner@web-post.net'), 'text/markdown')
    expect(await run(two.fileId)).toEqual(['held'])
    const at = (days: number, minutes: number) => ({ ...ctx(), now: () => new Date(Date.now() + days * 86_400_000 + minutes * 60_000) })
    await sweepHeld(jobDeps(), at(7, -5))
    expect((await stored(one.fileId))[0]!.state).toBe('held')
    expect(await sweepHeld(jobDeps(), at(7, 5))).toBeGreaterThanOrEqual(2)
    expect(await run(one.fileId)).toEqual(['purged'])
    expect(await gone(one.objectId)).toBe(true)
    expect(await gone(two.objectId)).toBe(true)
    expect((await stored(kept.fileId)).map((v) => v.version)).toEqual([1])
    expect(await run(kept.fileId)).toEqual(['ready'])
    expect(await hits('umber')).toEqual([kept.fileId])
    expect((await audit(one.fileId, 'specs.knowledge.personal_data_expired')).map((r) => r.details)).toEqual([{ version: 1, days: 7 }])
    expect(await sweepHeld(jobDeps(), at(7, 5))).toBe(0)
  })
})

// ── the policy ──────────────────────────────────────────────────────────────

describe("the organisation's policy", () => {
  test('every member reads it, owners and admins change it, and the change is audited by kind', async () => {
    const path = `${org()}/settings/personal-data`
    expect((await w.call(P.viewer, 'GET', path)).body).toEqual({ policy: Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, 'ask'])), checking: true })
    const policy = { ...Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, 'ask'])), iban: 'refuse' }
    for (const who of [P.editor, P.viewer]) expect((await w.call(who, 'PUT', path, { policy })).status).toBe(403)
    expect((await w.call(P.outsider, 'PUT', path, { policy })).status).toBe(404)
    expect((await w.call(P.admin, 'PUT', path, { policy: { iban: 'refuse' } })).status).toBe(400)
    const n = (await audit(A, 'org.personal_data_policy_changed')).length
    expect((await w.call(P.admin, 'PUT', path, { policy })).body.policy.iban).toBe('refuse')
    expect((await w.call(P.admin, 'PUT', path, { policy })).status).toBe(200)
    const rows = await audit(A, 'org.personal_data_policy_changed')
    expect(rows).toHaveLength(n + 1)
    expect(rows.at(-1)!.details).toEqual({ changes: [{ kind: 'iban', from: 'ask', to: 'refuse' }] })
  })

  test('two admins at once: the second one is told, with the policy as it is, and nothing is lost (#1148)', async () => {
    const path = `${org()}/settings/personal-data`
    const read = (await w.call(P.admin, 'GET', path)).body.policy
    const first = { ...read, phone: 'refuse' }
    expect((await w.call(P.admin, 'PUT', path, { policy: first, expected: read })).status).toBe(200)
    const late = await w.call(P.owner, 'PUT', path, { policy: { ...read, email: 'mask' }, expected: read })
    expect(late).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: first } } } })
    expect((await w.call(P.admin, 'GET', path)).body.policy).toEqual(first)
    expect((await w.call(P.owner, 'PUT', path, { policy: { ...first, email: 'mask' }, expected: first })).status).toBe(200)
    // a program that says nothing about what it read replaces it, as before
    expect((await w.call(P.owner, 'PUT', path, { policy: read })).status).toBe(200)
  })

  test('refuse: the file is refused and its bytes are gone, and no call stores it', async () => {
    await setPolicy({ email: 'refuse', phone: 'mask' })
    const r = await read('refused.csv', text(CSV), 'text/csv')
    expect(r.outcome).toEqual(['refused'])
    // the row names the kind that is refused, and not those that would only be hidden or asked about
    expect((await w.call(P.editor, 'GET', file(r.fileId))).body.file.personalData.found.map((f: { kind: string }) => f.kind)).toEqual(['email'])
    expect((await w.call(P.editor, 'GET', file(r.fileId))).body.file).toMatchObject({ status: 'refused', refused: { rule: 'personal_data' }, personalData: { state: 'refused' } })
    expect((await stored(r.fileId)).map((v) => [v.objectId, v.state])).toEqual([[null, 'refused']])
    expect(await gone(r.objectId)).toBe(true)
    expect((await decide(P.owner, r.fileId, { decision: 'store', version: 1, hide: [], leaveOut: [], reason: 'I am the owner' })).status).toBe(409)
    expect((await w.call(P.owner, 'POST', `${file(r.fileId)}/retry`)).status).toBe(409)
    expect((await w.call(P.owner, 'GET', `${file(r.fileId)}/versions/1/download`)).status).toBe(404)
    // a note, with a reason too
    for (const keepPersonalData of [undefined, 'I am the owner']) {
      const note = await w.call(P.owner, 'POST', `${files()}/notes`, { name: 'refused-note.md', markdown: 'Ask anna.brandtner@web-post.net', ...(keepPersonalData ? { keepPersonalData } : {}) })
      expect([note.status, note.body.error]).toMatchObject([422, { code: 'personal_data_refused', details: { found: [{ kind: 'email', count: 1 }] } }])
      withoutValues(note.body)
    }
    // the refused row goes as any file does
    expect((await w.call(P.editor, 'DELETE', file(r.fileId))).status).toBe(204)
    expect(await run(r.fileId)).toEqual(['purged'])
  })

  test('refuse, set while a file waits: it can only be deleted', async () => {
    const r = await read('later-refused.csv', text(CSV), 'text/csv')
    expect(r.outcome).toEqual(['held'])
    await setPolicy({ email: 'refuse' })
    for (const body of [{ hide: ALL, leaveOut: [] }, { hide: [], leaveOut: [], reason: 'Made-up people' }]) {
      const res = await decide(P.owner, r.fileId, { decision: 'store', version: 1, ...body })
      expect([res.status, res.body.error.code]).toEqual([422, 'personal_data_refused'])
    }
    expect((await decide(P.owner, r.fileId, { decision: 'discard', version: 1 })).status).toBe(202)
  })

  test('mask: hidden without a question, in a file and in a note', async () => {
    await setPolicy({}, 'mask')
    const m = await read('masked.csv', text(CSV), 'text/csv')
    expect(m.outcome).toEqual(['ready'])
    const [version] = await stored(m.fileId)
    expect(version!.state).toBe('hidden')
    withoutValues(new TextDecoder().decode((await bytesOf(version!.objectId!))!))
    expect(await gone(m.objectId)).toBe(true)
    expect(await audit(m.fileId, 'specs.knowledge.personal_data_decided')).toEqual([])
    const note = await w.call(P.editor, 'POST', `${files()}/notes`, { name: 'masked-note.md', markdown: '# Who\n\nAsk anna.brandtner@web-post.net about the ochre rule.' })
    expect(note.status).toBe(201)
    expect(await run(note.body.file.id)).toEqual(['ready'])
    const [row] = (await w.t.admin`select d.markdown from knowledge_files f join spec_documents d on d.id = f.document_id where f.id = ${note.body.file.id}`) as Array<{ markdown: string }>
    expect(row!.markdown).toContain('Ask [email address hidden] about the ochre rule.')
  })

  test('mask for one kind, ask for another: the person decides about the second, and the first is hidden whatever they say', async () => {
    await setPolicy({ email: 'mask' })
    const m = await read('mixed.csv', text(CSV), 'text/csv')
    expect(m.outcome).toEqual(['held'])
    expect((await decide(P.editor, m.fileId, { decision: 'store', version: 1, hide: [], leaveOut: [], reason: 'Made-up people' })).status).toBe(202)
    expect(await run(m.fileId)).toEqual(['ready'])
    const [version] = await stored(m.fileId)
    const after = new TextDecoder().decode((await bytesOf(version!.objectId!))!)
    expect(after).toContain('Anna Brandtner')
    expect(after).not.toContain('@web-post.net')
  })

  test('allow: the file is stored as it is and nothing is said', async () => {
    await setPolicy({}, 'allow')
    const a = await read('allowed.csv', text(CSV), 'text/csv')
    expect(a.outcome).toEqual(['ready'])
    expect((await w.call(P.editor, 'GET', file(a.fileId))).body.file.personalData).toBeNull()
    expect((await w.call(P.editor, 'GET', found(a.fileId))).status).toBe(404)
  })

  test('the row names the kinds the file was refused for, or that were hidden, and none that may stay', async () => {
    const kindsOf = async (fileId: string) => {
      const { personalData } = (await w.call(P.editor, 'GET', file(fileId))).body.file as { personalData: { state: string; found: Array<{ kind: string }> } }
      return [personalData.state, personalData.found.map((f) => f.kind)]
    }
    const three = text('Pay DE59 6474 3673 4820 9907 88 for anna.brandtner@web-post.net, seen at 81.2.69.142.')
    await setPolicy({ iban: 'refuse', ip_address: 'allow' })
    const refused = await read('names-refused.txt', three, 'text/plain')
    expect([refused.outcome, await kindsOf(refused.fileId)]).toEqual([['refused'], ['refused', ['iban']]])
    await setPolicy({ iban: 'mask', email: 'mask', ip_address: 'allow' })
    const hidden = await read('names-hidden.txt', three, 'text/plain')
    expect([hidden.outcome, await kindsOf(hidden.fileId)]).toEqual([['ready'], ['hidden', ['email', 'iban']]])
    const after = new TextDecoder().decode((await bytesOf((await stored(hidden.fileId))[0]!.objectId!))!)
    expect(after).toBe('Pay [IBAN hidden] for [email address hidden], seen at 81.2.69.142.')
    await setPolicy({ ip_address: 'allow' })
    const held = await read('names-held.txt', three, 'text/plain')
    expect([held.outcome, await kindsOf(held.fileId)]).toEqual([['held'], ['held', ['email', 'iban']]])
  })

  test('a synchronised source has nobody to ask: refused where a person would be asked, hidden where it is masked, and a second run sends nothing', async () => {
    const at = new Date(w.clock.now)
    const { token } = await w.t.db.withOrg(A, (tx) =>
      insertToken(tx, { kind: 'personal', userId: P.editor.userId, name: 'dsi-6', scopes: ['knowledge:read', 'knowledge:write'], serviceRole: null, createdBy: P.editor.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }),
    )
    const script = (method: 'GET' | 'POST', path: string, body?: unknown) => w.call(null, method, path, body, { authorization: `Bearer ${token}` })
    const source = (await script('POST', `${org()}/spec-projects/${project}/knowledge-sources`, { name: 'Exports' })).body.source.id as string
    const bytes = fixture('customers.xlsx')
    /** One run of the script: answers the file, and whether its bytes were asked for. */
    const push = async (version: string) => {
      const res = await script('POST', files(), { files: [{ name: 'synced.xlsx', contentType: XLSX, sizeBytes: bytes.byteLength, sha256: sha(bytes), source: { sourceId: source, externalId: 'exports/1', version } }] })
      expect(res.status).toBe(201)
      const [entry] = res.body.files as Array<{ id: string; status: string; unchanged: boolean; personalData: unknown }>
      const up = res.body.uploads[0] as (Upload & { url: string; headers: Record<string, string> }) | undefined
      if (!up) return { fileId: entry!.id, sent: false, entry: entry! }
      expect((await w.fetch(up.url, { method: 'PUT', headers: { ...up.headers, 'content-length': String(bytes.byteLength) }, body: bytes })).status).toBe(200)
      expect((await script('POST', `${file(entry!.id)}/versions/${up.version}/complete`)).status).toBe(200)
      await w.deps.objects.verify(A, up.objectId)
      expect(await run(entry!.id)).toHaveLength(1)
      return { fileId: entry!.id, sent: true, entry: entry!, objectId: up.objectId }
    }
    const first = await push('1')
    const listed = (await w.call(P.viewer, 'GET', file(first.fileId))).body.file
    expect(listed).toMatchObject({ status: 'refused', refused: { rule: 'personal_data', line: 0 }, personalData: { state: 'refused' }, source: { externalId: 'exports/1' } })
    expect(await gone(first.objectId!)).toBe(true)
    // nobody can keep it afterwards, and the script is not asked for the same bytes again
    expect((await decide(P.owner, first.fileId, { decision: 'store', version: 1, hide: [], leaveOut: [], reason: 'We have their consent.' })).status).toBe(409)
    expect(await push('1')).toMatchObject({ sent: false, entry: { status: 'refused', unchanged: true, personalData: { state: 'refused' } } })
    // the policy changes: the same bytes are asked for once more, and the stored file is the one without the values
    await setPolicy({}, 'mask')
    const second = await push('1')
    expect(second).toMatchObject({ fileId: first.fileId, sent: true })
    const now = await w.call(P.viewer, 'GET', file(first.fileId))
    expect(now.body.file).toMatchObject({ status: 'ready', currentVersion: 2, personalData: { state: 'hidden' } })
    expect(now.body.versions[0].sha256).not.toBe(sha(bytes))
    expect(await gone(second.objectId!)).toBe(true)
    withoutValues(await markdownOf((await bytesOf((await stored(first.fileId)).at(-1)!.objectId!))!, XLSX))
    expect(await push('1')).toMatchObject({ sent: false, entry: { status: 'ready', unchanged: true } })
    // a note a script writes: nobody is there to give a reason
    await setPolicy({ phone: 'mask' })
    const note = (markdown: string, extra: Record<string, unknown> = {}) => script('POST', `${files()}/notes`, { name: 'from-a-script.md', markdown, ...extra })
    const kept = await note('Ask mira.holt@web-post.net', { keepPersonalData: 'We have their consent.' })
    expect([kept.status, kept.body.error?.code]).toEqual([422, 'personal_data_refused'])
    const masked = await note('Call +44 7700 900199')
    expect([masked.status, masked.body.file?.personalData?.state]).toEqual([201, 'hidden'])
    withoutValues([kept.body, masked.body, listed])
  })

  test('the kill switch off: stored as before; on again, the job looks at it', async () => {
    usePersonalDataSwitch(() => false)
    const k = await read('switched-off.csv', text(CSV), 'text/csv')
    expect(k.outcome).toEqual(['ready'])
    expect((await w.call(P.viewer, 'GET', `${file(k.fileId)}/versions/1/download`)).status).toBe(302)
    await review(ctx())
    expect((await stored(k.fileId))[0]!.state).toBeNull()
    usePersonalDataSwitch(() => true)
    await review(ctx())
    expect((await stored(k.fileId))[0]!.state).toBe('listed')
  })
})

// ── files stored before ─────────────────────────────────────────────────────

describe('files stored before', () => {
  /** A file of the time before DSI-6: stored, and nobody looked. */
  async function old(name: string, bytes: Uint8Array, contentType: string): Promise<Upload> {
    usePersonalDataSwitch(() => false)
    const u = await read(name, bytes, contentType)
    usePersonalDataSwitch(() => true)
    return u
  }

  test('the job lists what it finds and changes nothing else; hidden later, quotes in requirements lose the values and earlier versions go', async () => {
    const v1 = await old('stock.csv', text(CSV), 'text/csv')
    const v2 = await old('stock.csv', text(`${CSV}4006734692523206;Priya Ramaswamy;priya.r@web-post.net\n`), 'text/csv')
    const clean = await old('stock.md', text('# Stock\n\nThe viridian shelf is empty.'), 'text/markdown')
    const broken = await old('broken.pdf', text('%PDF-1.4 and nothing more'), 'application/pdf')
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const spec = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, owner, project, { name: 'Stock', type: 'feature', description: '', markdown: { requirements: '# Stock\n\nREQ-1 Ship it.' } }), { userId: P.owner.userId })
    const quote = 'Anna Brandtner;anna.brandtner@web-post.net'
    await w.t.admin`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, kind, file_id, file_version, quote, quote_sha256, source, activated_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${project}, ${spec.documents[0]!.id}, 'REQ-1', 'knowledge', ${v2.fileId}, 2, ${quote}, ${sha(text(quote))}, 'person', now())`

    const counts = await review(ctx())
    expect(counts.listed).toBeGreaterThanOrEqual(2)
    expect((await stored(v1.fileId)).map((v) => v.state)).toEqual(['listed', 'listed'])
    expect((await stored(clean.fileId))[0]!.state).toBe('clear')
    expect((await stored(broken.fileId))[0]!.state).toBe('unread')
    // it stays as it is: found, readable, marked
    expect(await hits('Brandtner')).toContain(v1.fileId)
    expect((await w.call(P.viewer, 'GET', `${file(v1.fileId)}/versions/2/download`)).status).toBe(302)
    expect((await w.call(P.viewer, 'GET', file(v1.fileId))).body.file).toMatchObject({ status: 'ready', personalData: { state: 'listed', deleteAt: null } })
    expect((await audit(v1.fileId, 'specs.knowledge.personal_data_found')).map((r) => r.details.state)).toEqual(['listed', 'listed'])
    // a second run finds nothing to do
    expect(await review(ctx())).toEqual({ clear: 0, listed: 0, unread: 0, skipped: 0, postponed: 0 })

    expect((await w.call(P.editor, 'GET', found(v1.fileId))).body).toMatchObject({ state: 'listed', earlierVersions: 1 })
    expect((await decide(P.editor, v1.fileId, { decision: 'store', version: 2, hide: ALL, leaveOut: [] })).status).toBe(202)
    expect(await hits('Brandtner')).not.toContain(v1.fileId)
    expect(await run(v1.fileId)).toEqual(['ready'])
    expect((await stored(v1.fileId)).map((v) => [v.version, v.state])).toEqual([[2, 'hidden']])
    expect([await gone(v1.objectId), await gone(v2.objectId)]).toEqual([true, true])
    const [source] = (await w.t.admin`select quote, quote_sha256 as sha from requirement_sources where file_id = ${v1.fileId}`) as Array<{ quote: string; sha: string }>
    expect(source!.quote).toContain('[email address hidden]')
    expect(source!.quote).not.toContain('brandtner@')
    expect(source!.sha).toBe(sha(text(source!.quote)))
  })

  test('kept with a reason: the file is not read again', async () => {
    const f = await old('listed-kept.csv', text(CSV), 'text/csv')
    await review(ctx())
    expect((await decide(P.editor, f.fileId, { decision: 'store', version: 1, hide: [], leaveOut: [], reason: 'Made-up people' })).body.file).toMatchObject({ status: 'ready', personalData: { state: 'kept' } })
    expect(await run(f.fileId)).toEqual([])
  })

  test('a converter that does not answer: the run stops after three files and the next one goes on; one that crashes three times is unread', async () => {
    const names = ['down-1.csv', 'down-2.csv', 'down-3.csv', 'down-4.csv']
    const made: Upload[] = []
    for (const name of names) made.push(await old(name, text(CSV), 'text/csv'))
    let asked = 0
    const down = createReviewHandler({ ...jobDeps(), extractor: { ...extractor, extract: async () => (asked++, Promise.reject(new Error('gone'))) } }, conversionPlaces(() => 1))
    expect((await down(ctx())).postponed).toBe(3)
    expect(asked).toBe(3)
    await down(ctx())
    expect((await down(ctx())).unread).toBe(3)
    await review(ctx())
    expect((await Promise.all(made.map(async (m) => (await stored(m.fileId))[0]!.state))).sort()).toEqual(['listed', 'unread', 'unread', 'unread'])
  })
})

// ── notes ───────────────────────────────────────────────────────────────────

describe('notes', () => {
  const markdown = '# On call\n\nAsk anna.brandtner@web-post.net about the carmine rule.'
  test('422 with the kinds, nothing stored; with a reason it is stored and audited', async () => {
    const res = await w.call(P.editor, 'POST', `${files()}/notes`, { name: 'on-call.md', markdown })
    expect([res.status, res.body.error]).toMatchObject([422, { code: 'personal_data_found', details: { found: [{ kind: 'email', count: 1 }] } }])
    withoutValues(res.body)
    expect(((await w.t.admin`select count(*)::int as n from knowledge_files where org_id = ${A} and name = 'on-call.md'`) as Array<{ n: number }>)[0]!.n).toBe(0)
    const kept = await w.call(P.editor, 'POST', `${files()}/notes`, { name: 'on-call.md', markdown, keepPersonalData: 'The address of our own desk' })
    expect(kept.status).toBe(201)
    expect(kept.body.file.personalData).toMatchObject({ state: 'kept' })
    expect(await run(kept.body.file.id)).toEqual(['ready'])
    expect((await w.call(P.viewer, 'GET', file(kept.body.file.id))).body.file.personalData).toMatchObject({ state: 'kept' })
    expect(await audit(kept.body.file.id, 'specs.knowledge.personal_data_decided')).toEqual([
      { actorId: P.editor.userId, details: { version: 1, found: [{ kind: 'email', count: 1 }], decision: 'keep', hidden: [], kept: ['email'], columns_left_out: 0, reason: 'The address of our own desk' } },
    ])
  })

  test('a reason keeps what is asked about; what the policy always hides is hidden, and the audit log says both', async () => {
    await setPolicy({ email: 'mask' })
    const res = await w.call(P.editor, 'POST', `${files()}/notes`, { name: 'account.md', markdown: `${markdown} Account DE89 3704 0044 0532 0130 00.`, keepPersonalData: 'The account of our own desk' })
    expect(res.status).toBe(201)
    expect((await audit(res.body.file.id, 'specs.knowledge.personal_data_decided')).map((r) => r.details)).toEqual([
      { version: 1, found: expect.arrayContaining([{ kind: 'email', count: 1 }, { kind: 'iban', count: 1 }]), decision: 'hide', hidden: ['email'], kept: ['iban'], columns_left_out: 0, reason: 'The account of our own desk' },
    ])
    await setPolicy({})
  })

  test('one that gets personal data in the editor is listed; the policy refuses it once it is set to', async () => {
    const note = await w.call(P.editor, 'POST', `${files()}/notes`, { name: 'edited.md', markdown: '# Edited\n\nThe magenta rule holds.' })
    const id = note.body.file.id as string
    expect(await run(id)).toEqual(['ready'])
    const write = async (md: string) => {
      await w.t.admin`update spec_documents set markdown = ${md} where id = ${note.body.file.documentId}`
      return indexNote({ fileId: id }, ctx())
    }
    expect(await write(`# Edited\n\nThe magenta rule holds. Ask anna.brandtner@web-post.net.`)).toBe('ready')
    expect((await w.call(P.editor, 'GET', found(id))).body).toMatchObject({ state: 'listed', canHide: false })
    expect((await w.call(P.editor, 'GET', `${found(id)}/examples`)).body.examples).toHaveLength(1)
    expect((await decide(P.editor, id, { decision: 'store', version: 1, hide: ['email'], leaveOut: [] })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'cannot_hide' } })
    // twice the same text: one audit row
    await write(`# Edited\n\nThe magenta rule holds! Ask anna.brandtner@web-post.net.`)
    expect(await audit(id, 'specs.knowledge.personal_data_found')).toHaveLength(1)
    await setPolicy({ email: 'refuse' })
    expect(await write(`# Edited\n\nThe magenta rule holds? Ask anna.brandtner@web-post.net.`)).toBe('refused')
    expect(await hits('magenta')).toEqual([])
    expect(await write(`# Edited\n\nThe magenta rule holds. Ask the desk.`)).toBe('ready')
    expect((await w.call(P.editor, 'GET', file(id))).body.file).toMatchObject({ status: 'ready', personalData: null })
    expect(await hits('magenta')).toEqual([id])
  })

  test("an image's description is refused or hidden as a comment is", async () => {
    const png = fixture('checkout-screen.png')
    const send = (description: string) => w.call(P.editor, 'POST', files(), { files: [{ name: 'screen.png', contentType: 'image/png', sizeBytes: png.byteLength, sha256: sha(png), description }] })
    await setPolicy({ email: 'refuse', phone: 'mask' })
    expect((await send('Drawn by anna.brandtner@web-post.net')).body.error.code).toBe('personal_data_refused')
    expect((await send('Call +44 7700 900199')).body.files[0].description).toBe('Call [phone number hidden]')
  })
})

// ── comments ────────────────────────────────────────────────────────────────

describe('comments on documents, work items and test cases', () => {
  test('asked about: they are stored (the browser shows a hint first); masked: without the values; refused: 422', async () => {
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const spec = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, owner, project, { name: 'Comments', type: 'feature', description: '', markdown: { requirements: '# Words' } }), { userId: P.owner.userId })
    const item = await w.call(P.editor, 'POST', `${org()}/spec-projects/${project}/work-items`, { title: 'Call back', type: 'chore' })
    const test = await w.call(P.editor, 'POST', `${org()}/spec-projects/${project}/test-cases`, { title: 'Call back', steps: [{ action: 'Call', expected: 'An answer' }], status: 'active' })
    expect([item.status, test.status]).toEqual([201, 201])
    const caseId = (test.body.testCase ?? test.body).id as string
    const threads = `${org()}/documents/${spec.documents[0]!.id}/comment-threads`
    const thread = await w.call(P.editor, 'POST', threads, { anchor: { type: 'document' }, body: 'First.' })
    expect(thread.status).toBe(201)
    const own = thread.body.comments[0].id as string
    const ways: Array<[string, (body: string) => ReturnType<OrgsWorld['call']>]> = [
      ['thread', (body) => w.call(P.editor, 'POST', threads, { anchor: { type: 'document' }, body })],
      ['reply', (body) => w.call(P.editor, 'POST', `${org()}/comment-threads/${thread.body.id}/comments`, { body })],
      ['edit', (body) => w.call(P.editor, 'PATCH', `${org()}/comments/${own}`, { body })],
      ['work item', (body) => w.call(P.editor, 'POST', `${org()}/work-items/${item.body.key}/comments`, { body })],
      ['test case', (body) => w.call(P.editor, 'POST', `${org()}/test-cases/${caseId}/comments`, { body })],
    ]
    const PHONE = 'Call +44 7700 900199 first'
    await setPolicy({ email: 'refuse', phone: 'mask' })
    for (const [name, send] of ways) {
      const refused = await send('Ask anna.brandtner@web-post.net')
      expect([name, refused.status, refused.body.error?.code]).toEqual([name, 422, 'personal_data_refused'])
      withoutValues(refused.body)
      const masked = await send(PHONE)
      expect([name, masked.status < 300, JSON.stringify(masked.body).includes('Call [phone number hidden] first'), JSON.stringify(masked.body).includes('7700 900')]).toEqual([name, true, true, false])
      // a text at its limit is not cut: the markers would not fit
      const full = await send(`${PHONE} ${'x'.repeat(4000 - PHONE.length - 1)}`)
      expect([name, full.status, full.body.error?.code]).toEqual([name, 422, 'personal_data_refused'])
    }
    await setPolicy({})
    const asked = await ways[1]![1](PHONE)
    expect([asked.status, JSON.stringify(asked.body).includes(PHONE)]).toEqual([201, true])
  })
})

test('no log line, audit row or stored finding holds a value', async () => {
  expect(captured.lines.length).toBeGreaterThan(20)
  for (const line of captured.lines) withoutValues(line)
  withoutValues((await w.t.admin`select details from audit_events where org_id = ${A}`) as unknown[])
  withoutValues((await w.t.admin`select personal_data_found, personal_data_decision from knowledge_versions where org_id = ${A}`) as unknown[])
  withoutValues((await w.t.admin`select payload from jobs where org_id = ${A}`) as unknown[])
})
