/**
 * SRC-15 (#918) against PostgreSQL and the made-up Microsoft: confidentiality labels, their rules, and what becomes of files.
 *
 * - A label that SharePoint, an Office file or an email names is new here, and nobody decided on it: people find the file, no
 *   model gets it. Another label at the source holds with the next sync, also when the document did not change.
 * - "Do not copy": what is not here is not read, and what is here goes, text and bytes, after the person was told of how many
 *   files. Another rule brings back what a source has.
 * - A label by hand: who may give one and who may give a less strict one.
 * - The list of labels: rights, order, names, limits, the audit log, the kill switch.
 * `../../__tests__/knowledge-access.integration.ts` has every route and tool with each rule, `knowledge-confluence.integration.ts`
 * the labels of Confluence, and `../../removal/__tests__/removal-tables.integration.ts` that no table keeps a word.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { KnowledgeFile, KnowledgeLabelList, type KnowledgeLabelRule } from '@nexgile/platform-client'
import { UNKNOWN_MODEL, type ModelReader } from '@nexgile/db'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { closeGraphWorld, freshGraph, graphDeps, library, librarySource, openGraphWorld, served, server } from '../../__tests__/graph-world.ts'
import { createAttachmentsHandler } from '../../attachments.ts'
import { emlFile } from '@nexgile/file-readers/testing/message-file'
import { A, B, clearSources, drain, log, MANY, nextJob, now, P, project, runJob, start, w } from '../../__tests__/sync-world.ts'
import { p as paragraph, wordFile } from '@nexgile/file-readers/testing/word-file'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../../config.ts'
import { createDocumentIndexHandler } from '../../documents.ts'
import { processExtractor } from '../../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../../ingest.ts'
import { ATTACHMENTS_JOB, DOCUMENT_INDEX_JOB, INGEST_JOB, LABEL_CONTENTS_JOB, SYNC_COPY_JOB, SYNC_INGEST_JOB } from '../../queue.ts'
import { createPgKnowledgeRetriever } from '../../retrieve.ts'
import { listNotCopied } from '../../sources.ts'
import { startDueSyncs } from '../../sync.ts'
import { createLabelContentsHandler } from '../contents.ts'
import { useLabelsSwitch } from '../switch.ts'
import { labelId, labelledWord } from './labelled-files.ts'

setDefaultTimeout(60_000)

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
/** The column Sensitivity of a library. */
const LABEL = '_DisplayName'
const org = () => `/api/v1/orgs/${A}`

beforeAll(() => openGraphWorld('klabels'), 120_000)
afterAll(closeGraphWorld)
beforeEach(async () => {
  // changes are 60 a minute for each person: every test starts in a new hour
  w.clock.now += 3_601_000
  await clearSources()
  await w.t.admin`delete from jobs where org_id = ${A}`
  await w.t.admin`update knowledge_files set label_id = null, source_label_ids = '{}', inner_label_ids = '{}' where org_id = ${A}`
  await w.t.admin`delete from knowledge_labels where org_id = ${A}`
  await w.t.admin`delete from knowledge_label_settings where org_id = ${A}`
  auditsFrom = ((await w.t.admin`select coalesce(max(id::text), '') as id from audit_events where org_id = ${A}`) as Array<{ id: string }>)[0]!.id
  await freshGraph()
})
afterEach(() => {
  useLabelsSwitch(() => true)
  server.clearFaults()
})

// ── helpers ──────────────────────────────────────────────────────────────────

const ctx = () => ({ orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now, jobId: crypto.randomUUID() })
let extractor: ReturnType<typeof processExtractor> | undefined

/** Reads every file that waits for it. */
async function convert(): Promise<void> {
  extractor ??= processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 })
  for (let left = 20; left > 0; left--) {
    const jobs = (await w.t.admin`select id, kind, payload from jobs where org_id = ${A} and kind in (${INGEST_JOB}, ${SYNC_INGEST_JOB}, ${ATTACHMENTS_JOB}, ${DOCUMENT_INDEX_JOB}) and status = 'queued' order by created_at, id`) as Array<{ id: string; kind: string; payload: Record<string, unknown> }>
    if (jobs.length === 0) return
    for (const job of jobs) {
      await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
      if (job.kind === DOCUMENT_INDEX_JOB) {
        await createDocumentIndexHandler({ enabled: () => true, auditSink: w.deps.auditSink })(job.payload, ctx())
        continue
      }
      if (job.kind === ATTACHMENTS_JOB) {
        await createAttachmentsHandler({ objects: w.deps.objects, extractor, enabled: () => true, refuses: async () => false, audit: w.deps.auditSink, config: DEFAULT_KNOWLEDGE_CONFIG }, conversionPlaces(() => 1))(job.payload, ctx())
        continue
      }
      await createIngestHandler({ objects: w.deps.objects, extractor, config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink }, conversionPlaces(() => 1), { synced: job.kind === SYNC_INGEST_JOB })(job.payload, ctx())
    }
  }
  throw new Error('the conversions do not end')
}
/** Takes the contents away that a label forbids to keep, as the job does. */
async function takeContents(): Promise<number> {
  const jobs = (await w.t.admin`update jobs set status = 'done' where org_id = ${A} and kind = ${LABEL_CONTENTS_JOB} and status = 'queued' returning id`) as unknown[]
  if (jobs.length === 0) return 0
  return (await createLabelContentsHandler({ objects: w.deps.objects, auditSink: w.deps.auditSink })({}, ctx())).files
}
/** The source's next run, an hour later, with what comes after it. */
async function copy(sourceId: string) {
  w.clock.now += 3_601_000
  server.forget()
  if (!(await start(sourceId))) throw new Error('the source has a run already')
  await drain(sourceId, { deps: graphDeps(), options: MANY })
  await w.t.admin`update knowledge_sources set next_sync_at = ${new Date(w.clock.now + 3_600_000)} where id = ${sourceId}`
  await convert()
  await takeContents()
}
/** Runs what `syncSoon` asked for, if it did. */
async function copySoon(sourceId: string): Promise<boolean> {
  const [run] = (await w.t.admin`select next_sync_at <= ${now()} as soon from knowledge_sources where id = ${sourceId}`) as Array<{ soon: boolean | null }>
  if (run?.soon) await copy(sourceId)
  return run?.soon === true
}

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
/** Uploads a file through the routes, as `who`, and reads it. */
async function upload(name: string, bytes: Uint8Array | string, contentType = 'text/markdown', who: Person = P.editor): Promise<string> {
  const body = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes
  const res = await w.call(who, 'POST', `${org()}/spec-projects/${project}/knowledge`, { files: [{ name, contentType, sizeBytes: body.byteLength, sha256: sha(body) }] })
  expect([res.status, res.body.error]).toEqual([201, undefined])
  const sent = res.body.uploads[0] as { fileId: string; objectId: string; url: string; headers: Record<string, string> }
  expect((await w.fetch(sent.url, { method: 'PUT', headers: { ...sent.headers, 'content-length': String(body.byteLength) }, body: body as Uint8Array<ArrayBuffer> })).status).toBe(200)
  expect((await w.call(who, 'POST', `${org()}/objects/${sent.objectId}/complete`)).status).toBe(200)
  await w.deps.objects.verify(A, sent.objectId)
  await convert()
  await takeContents()
  return sent.fileId
}

const fileOf = async (name: string): Promise<KnowledgeFile> => {
  const [row] = (await w.t.admin`select id from knowledge_files where org_id = ${A} and name = ${name} and status <> 'deleted'`) as Array<{ id: string }>
  if (!row) throw new Error(`there is no ${name}`)
  return KnowledgeFile.parse((await w.call(P.owner, 'GET', `${org()}/knowledge/${row.id}`)).body.file)
}
/** Its labels in short: `Secret (source): search_only`, or `none`. */
const labelsOf = async (name: string) => {
  const { labels } = await fileOf(name)
  return labels ? `${labels.labels.map((l) => `${l.name} (${l.from})`).join(', ')}: ${labels.rule}` : 'none'
}
/** The names a search finds: a person's, or what a model gets on this connection. */
async function found(q: string, model?: ModelReader): Promise<string[]> {
  if (model === undefined) return ((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${project}/knowledge/search?q=${encodeURIComponent(q)}`)).body.hits as Array<{ name: string }>).map((h) => h.name).sort()
  const hits = await w.t.db.withOrg(A, (tx) => tx.readForModel(model, () => createPgKnowledgeRetriever().search(tx, { projectId: project, query: q, limit: 20, viewerId: P.viewer.userId })), { userId: P.viewer.userId, files: { userId: P.viewer.userId } })
  return [...new Set(hits.map((h) => h.name))].sort()
}
/** What is here of a file: rows of text, stored bytes, versions. */
async function here(name: string) {
  const [row] = (await w.t.admin`
    select f.status, f.refused_reason as reason, f.description, (select count(*)::int from knowledge_chunks c where c.file_id = f.id) as pieces,
      (select count(*)::int from knowledge_versions v where v.file_id = f.id) as versions, (select count(*)::int from objects o where o.owner_ref = 'knowledge_file:' || f.id and o.state <> 'deleted') as objects
    from knowledge_files f where f.org_id = ${A} and f.name = ${name} and f.status <> 'deleted'`) as Array<{ status: string; reason: string | null; description: string | null; pieces: number; versions: number; objects: number }>
  return row ?? null
}
const GONE = { status: 'refused', reason: 'label:0', description: null, pieces: 0, versions: 1, objects: 0 }

const list = async (who: Person = P.admin) => KnowledgeLabelList.parse((await w.call(who, 'GET', `${org()}/knowledge-labels`)).body)
const labelNamed = async (name: string) => {
  const label = (await list()).labels.find((l) => l.name === name)
  if (!label) throw new Error(`there is no label ${name}`)
  return label
}
/** The status of an answer, with the reason of a refusal. */
const said = (res: { status: number; body: { error?: { code: string; details?: { reason?: string; files?: number; limit?: string } } } }) =>
  res.body?.error ? `${res.status} ${[res.body.error.details?.reason ?? res.body.error.details?.limit ?? res.body.error.code, res.body.error.details?.files].filter((v) => v !== undefined).join(' ')}` : String(res.status)
const add = async (name: string, rule: KnowledgeLabelRule, more: Record<string, unknown> = {}, who: Person = P.admin) => w.call(who, 'POST', `${org()}/knowledge-labels`, { name, origin: 'own', rule, ...more })
const change = async (name: string, body: Record<string, unknown>, who: Person = P.admin) => said(await w.call(who, 'PATCH', `${org()}/knowledge-labels/${(await labelNamed(name)).id}`, body))
const settings = async (body: Record<string, unknown>, who: Person = P.admin) => said(await w.call(who, 'PUT', `${org()}/knowledge-label-settings`, body))
const give = async (file: string, label: string | null, who: Person = P.editor, more: Record<string, unknown> = {}) =>
  said(await w.call(who, 'PUT', `${org()}/knowledge/${file}/label`, { labelId: label === null ? null : (await labelNamed(label)).id, ...more }))
const connection = async (): Promise<ModelReader> => {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, key_ciphertext, key_last4) values (${id}, ${A}, ${`c-${id.slice(-8)}`}, ${`Connection ${id.slice(-4)}`}, 'anthropic', 'anthropic', '\\x00'::bytea, '')`
  return id as ModelReader
}
/** The audit log's last entry before this test: entries stay. */
let auditsFrom = ''
const audits = async (action: string) => ((await w.t.admin`select details from audit_events where org_id = ${A} and id::text > ${auditsFrom} and action = ${`specs.knowledge.${action}`} order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>).map((r) => r.details)

// ── labels of the source and of the file ─────────────────────────────────────

describe('a label that SharePoint names', () => {
  test('is new here: people find the file, no model gets it, and an Admin sees that nobody decided', async () => {
    library.addFile('Prices.md', '# Prices\n\nThe narwhalterm costs 40 euros.')
    library.addFile('Hours.md', '# Hours\n\nThe narwhalterm shop opens at 9.')
    library.field('Prices.md', LABEL, 'Highly Confidential')
    await copy(await librarySource())

    expect([await labelsOf('Prices.md'), await labelsOf('Hours.md')]).toEqual(['Highly Confidential (source): search_only', 'none'])
    expect(await found('narwhalterm')).toEqual(['Hours.md', 'Prices.md'])
    expect(await found('narwhalterm', UNKNOWN_MODEL)).toEqual(['Hours.md'])
    expect(await found('narwhalterm', await connection())).toEqual(['Hours.md'])
    expect((await list()).labels).toMatchObject([{ name: 'Highly Confidential', origin: 'microsoft', rule: null, files: 1, added: false, decided: null }])
  })

  test('another label, or none any more, holds with the next sync, also when the document stayed the same', async () => {
    library.addFile('Prices.md', '# Prices\n\nThe narwhalterm costs 40 euros.')
    const source = await librarySource()
    await copy(source)
    expect(await found('narwhalterm', UNKNOWN_MODEL)).toEqual(['Prices.md'])

    library.field('Prices.md', LABEL, 'Secret')
    await copy(source)
    expect([await labelsOf('Prices.md'), await found('narwhalterm', UNKNOWN_MODEL)]).toEqual(['Secret (source): search_only', []])
    library.field('Prices.md', LABEL, 'General')
    await copy(source)
    expect(await labelsOf('Prices.md')).toBe('General (source): search_only')
    library.field('Prices.md', LABEL, null)
    await copy(source)
    expect([await labelsOf('Prices.md'), await found('narwhalterm', UNKNOWN_MODEL)]).toEqual(['none', ['Prices.md']])
    // the labels stay, for the rules somebody gives them
    expect((await list()).labels.map((l) => [l.name, l.files])).toEqual([['General', 0], ['Secret', 0]])
  })

  test('a rule holds at once, for the connection it names and for no other', async () => {
    library.addFile('Prices.md', '# Prices\n\nThe narwhalterm costs 40 euros.')
    library.field('Prices.md', LABEL, 'Internal')
    await copy(await librarySource())
    const [ours, other] = [await connection(), await connection()]
    expect(await change('Internal', { rule: 'connections', connections: [ours] })).toBe('200')
    expect([await found('narwhalterm', ours), await found('narwhalterm', other), await found('narwhalterm', UNKNOWN_MODEL), await found('narwhalterm', 'nexgile')]).toEqual([['Prices.md'], [], [], []])
    expect(await change('Internal', { rule: 'connections', connections: ['nexgile'] })).toBe('200')
    expect([await found('narwhalterm', ours), await found('narwhalterm', 'nexgile')]).toEqual([[], ['Prices.md']])
    expect(await change('Internal', { rule: 'allow' })).toBe('200')
    expect(await found('narwhalterm', UNKNOWN_MODEL)).toEqual(['Prices.md'])
    expect(await change('Internal', { rule: null })).toBe('200')
    expect([await found('narwhalterm', ours), (await labelNamed('Internal')).decided]).toEqual([[], null])
    expect(await audits('label_changed')).toEqual([
      { origin: 'microsoft', rule: 'connections', before: null, connections: 1, contents_removed: 0 },
      { origin: 'microsoft', rule: 'connections', before: 'connections', connections: 1, contents_removed: 0 },
      { origin: 'microsoft', rule: 'allow', before: 'connections', connections: 0, contents_removed: 0 },
      { origin: 'microsoft', rule: null, before: 'allow', connections: 0, contents_removed: 0 },
    ])
  })

  test('a connection that was deleted gives nobody the files of its label', async () => {
    library.addFile('Prices.md', '# Prices\n\nThe narwhalterm costs 40 euros.')
    library.field('Prices.md', LABEL, 'Internal')
    await copy(await librarySource())
    const gone = await connection()
    expect(await change('Internal', { rule: 'connections', connections: [gone] })).toBe('200')
    await w.t.admin`delete from org_ai_connections where id = ${gone}`
    expect(await labelNamed('Internal')).toMatchObject({ rule: 'connections', connections: [] })
    expect([await found('narwhalterm', await connection()), await found('narwhalterm', UNKNOWN_MODEL)]).toEqual([[], []])
  })
})

describe('a label inside the file', () => {
  test('counts in an uploaded Word file, with its name, and goes with a version without it', async () => {
    const id = await upload('Contract.docx', labelledWord('The narwhalterm is signed.', { id: labelId(1), name: 'Confidential' }), DOCX)
    expect([await labelsOf('Contract.docx'), await found('narwhalterm'), await found('narwhalterm', UNKNOWN_MODEL)]).toEqual(['Confidential (file): search_only', ['Contract.docx'], []])
    await w.t.admin`update knowledge_files set current_version = 1 where id = ${id}`
    await upload('Contract.docx', wordFile({ body: paragraph('The narwhalterm is signed, and public.') }), DOCX)
    expect([await labelsOf('Contract.docx'), await found('narwhalterm', UNKNOWN_MODEL)]).toEqual(['none', ['Contract.docx']])
  })

  test('is the label that SharePoint has by name, once a file says both; a rule somebody made is not handed to it', async () => {
    library.addFile('One.docx', labelledWord('The narwhalterm one.', { id: labelId(1), name: 'Confidential' }), { mimeType: DOCX })
    library.field('One.docx', LABEL, 'Confidential')
    const source = await librarySource()
    await copy(source)
    expect((await list()).labels).toMatchObject([{ name: 'Confidential', files: 1, rule: null }])
    expect(await labelsOf('One.docx')).toBe('Confidential (source): search_only')
    expect(await change('Confidential', { rule: 'allow' })).toBe('200')
    // somebody else's file, with a label of its own that says the same name
    await upload('Two.docx', labelledWord('The narwhalterm two.', { id: labelId(2), name: 'Confidential' }), DOCX)
    expect((await list()).labels.map((l) => [l.name, l.rule, l.files])).toEqual([['Confidential', 'allow', 1], ['Confidential', null, 1]])
    expect(await found('narwhalterm', UNKNOWN_MODEL)).toEqual(['One.docx'])
  })

  test('without a name it is shown by its id, with the name its files have at the source', async () => {
    const bytes = labelledWord('The narwhalterm one.', { id: labelId(3) })
    library.addFile('One.docx', bytes, { mimeType: DOCX })
    library.field('One.docx', LABEL, 'Secret')
    await copy(await librarySource())
    expect((await list()).labels.map((l) => [l.name, l.seenAs ?? null])).toEqual([[labelId(3), 'Secret'], ['Secret', null]])
  })

  test('of an email holds for what is attached to it', async () => {
    const mail = Buffer.from(emlFile({ subject: 'Offer', from: ['Ada', 'ada@acme.test'], text: 'The narwhalterm offer.', attachments: [{ name: 'Offer.md', type: 'text/markdown', bytes: '# Offer\n\nThe narwhalterm price.' }] })).toString('latin1')
    await upload('Offer.eml', new Uint8Array(Buffer.from(`msip_labels: MSIP_Label_${labelId(4)}_Enabled=true; MSIP_Label_${labelId(4)}_Name=Restricted\r\n${mail}`, 'latin1')), 'message/rfc822')
    expect([await labelsOf('Offer.eml'), await labelsOf('Offer - Offer.md')]).toEqual(['Restricted (file): search_only', 'Restricted (attached_to): search_only'])
    expect([(await found('narwhalterm')).length, await found('narwhalterm', UNKNOWN_MODEL)]).toEqual([2, []])
    // what may not be copied is gone with its email's words, and an attachment has no original of its own
    expect(await change('Restricted', { rule: 'no_copy' })).toBe('409 takes_contents 2')
    expect(await change('Restricted', { rule: 'no_copy', takesContentsOf: 2 })).toBe('200')
    expect(await takeContents()).toBe(2)
    expect(await here('Offer.eml')).toEqual(GONE)
    expect(await here('Offer - Offer.md')).toBeNull()
  })
})

// ── do not copy ──────────────────────────────────────────────────────────────

describe('"Do not copy"', () => {
  test('what a source names so is not read at all, and stands among what was not copied', async () => {
    library.addFile('Hours.md', '# Hours\n\nThe narwhalterm shop opens at 9.')
    library.field('Hours.md', LABEL, 'Secret')
    const source = await librarySource()
    await copy(source)
    expect(await change('Secret', { rule: 'no_copy' })).toBe('409 takes_contents 1')
    // nothing happened yet, and a wrong number is told again
    expect([(await labelNamed('Secret')).rule, await takeContents()]).toEqual([null, 0])
    expect(await change('Secret', { rule: 'no_copy', takesContentsOf: 7 })).toBe('409 takes_contents 1')
    expect(await change('Secret', { rule: 'no_copy', takesContentsOf: 1 })).toBe('200')
    expect(await takeContents()).toBe(1)
    expect([await here('Hours.md'), await found('narwhalterm')]).toEqual([GONE, []])
    expect((await fileOf('Hours.md')).refused).toMatchObject({ rule: 'label' })

    library.addFile('Prices.md', '# Prices\n\nThe narwhalterm costs 40 euros.')
    library.field('Prices.md', LABEL, 'Secret')
    await copy(source)
    expect(served()).toEqual([])
    expect(await here('Prices.md')).toBeNull()
    const left = await w.t.db.withOrg(A, (tx) => listNotCopied(tx, source, { limit: 100 }))
    expect(left.items.map((i) => [i.name, i.reason])).toContainEqual(['Prices.md', 'label_no_copy'])
    expect(await audits('label_contents_removed')).toMatchObject([{ versions: 1, deleted: false }])

    // a less strict rule: the source is read again, and both come
    expect(await change('Secret', { rule: 'search_only' })).toBe('200')
    expect(await copySoon(source)).toBe(true)
    expect(await found('narwhalterm')).toEqual(['Hours.md', 'Prices.md'])
    expect(await found('narwhalterm', UNKNOWN_MODEL)).toEqual([])
  })

  test('a less strict rule while the source is being copied: the files that are not in its list come right after it, not with the full listing of next week (#2506)', async () => {
    library.addFile('Hours.md', '# Hours\n\nThe narwhalterm shop opens at 9.')
    library.field('Hours.md', LABEL, 'Secret')
    const source = await librarySource()
    await copy(source)
    expect(await change('Secret', { rule: 'no_copy', takesContentsOf: 1 })).toBe('200')
    await takeContents()
    library.addFile('Prices.md', '# Prices\n\nThe narwhalterm costs 40 euros.')
    library.field('Prices.md', LABEL, 'Secret')
    w.clock.now += 3_601_000
    await start(source)
    for (let left = 5; (await nextJob(source))?.kind !== SYNC_COPY_JOB; left--) {
      expect(left).toBeGreaterThan(0)
      await runJob((await nextJob(source))!, { deps: graphDeps(), options: MANY })
    }
    // the list is through, and the file whose contents were taken is not in it: nothing changed at the source
    expect(await change('Secret', { rule: 'search_only' })).toBe('200')
    const due = () => startDueSyncs(graphDeps(), { db: w.t.db, now, log: log.logger })
    w.clock.now += 60_000
    expect((await due()).started).toBe(0)
    await drain(source, { deps: graphDeps(), options: MANY })
    await convert()
    expect(await found('narwhalterm')).toEqual(['Prices.md'])
    w.clock.now += 60_000
    expect((await due()).started).toBe(1)
    await drain(source, { deps: graphDeps(), options: MANY })
    await convert()
    expect(await found('narwhalterm')).toEqual(['Hours.md', 'Prices.md'])
  })

  test('a label that comes later takes away what is here, with every version', async () => {
    library.addFile('Prices.md', '# Prices\n\nThe narwhalterm costs 40 euros.')
    const source = await librarySource()
    await copy(source)
    library.addFile('Other.md', '# Other')
    library.field('Other.md', LABEL, 'Secret')
    await copy(source)
    expect(await change('Secret', { rule: 'no_copy', takesContentsOf: 1 })).toBe('200')
    await takeContents()
    library.field('Prices.md', LABEL, 'Secret')
    await copy(source)
    expect([served(), await here('Prices.md'), await found('narwhalterm')]).toEqual([[], GONE, []])
    // the label goes at the source: the file comes again
    library.field('Prices.md', LABEL, null)
    await copy(source)
    expect([(await here('Prices.md'))?.status, await found('narwhalterm', UNKNOWN_MODEL)]).toEqual(['ready', ['Prices.md']])
  })

  test('a label that only the bytes name is known once they are read, and then nothing of them stays', async () => {
    await upload('One.docx', labelledWord('The narwhalterm one.', { id: labelId(1), name: 'Secret' }), DOCX)
    expect(await change('Secret', { rule: 'no_copy', takesContentsOf: 1 })).toBe('200')
    await takeContents()
    expect(await here('One.docx')).toEqual(GONE)
    await upload('Two.docx', labelledWord('The narwhalterm two.', { id: labelId(1), name: 'Secret' }), DOCX)
    expect([await here('Two.docx'), await found('narwhalterm')]).toEqual([GONE, []])
    // nobody can read it again from what is not here, but somebody can upload it again after another rule
    expect(said(await w.call(P.editor, 'POST', `${org()}/knowledge/${(await fileOf('Two.docx')).id}/retry`))).toStartWith('409')
    expect(await change('Secret', { rule: 'allow' })).toBe('200')
    await upload('Two.docx', labelledWord('The narwhalterm two, again.', { id: labelId(1), name: 'Secret' }), DOCX)
    expect(await found('narwhalterm', UNKNOWN_MODEL)).toEqual(['Two.docx'])
  })

  test('as the rule for labels nobody decided on: files with such a label go too', async () => {
    library.addFile('Prices.md', '# Prices\n\nThe narwhalterm costs 40 euros.')
    library.field('Prices.md', LABEL, 'Secret')
    const source = await librarySource()
    await copy(source)
    expect(await settings({ defaultRule: 'no_copy' })).toBe('409 takes_contents 1')
    expect(await settings({ defaultRule: 'no_copy', takesContentsOf: 1 })).toBe('200')
    await takeContents()
    expect(await here('Prices.md')).toEqual(GONE)
    expect(await settings({ defaultRule: 'allow' })).toBe('200')
    expect(await copySoon(source)).toBe(true)
    expect(await found('narwhalterm', UNKNOWN_MODEL)).toEqual(['Prices.md'])
    expect(await audits('label_settings_set')).toEqual([
      { default_rule: 'no_copy', before: 'search_only', every_confluence_label: false, contents_removed: 1 },
      { default_rule: 'allow', before: 'no_copy', every_confluence_label: false, contents_removed: 0 },
    ])
  })

  test('a note that people write here is no copy: the label keeps it from every model', async () => {
    expect((await add('Board only', 'no_copy')).status).toBe(201)
    const made = await w.call(P.editor, 'POST', `${org()}/spec-projects/${project}/knowledge/notes`, { name: 'Board.md', markdown: 'The narwhalterm vote.' })
    expect(made.status).toBe(201)
    await convert()
    const { id } = await fileOf('Board.md')
    expect((await w.call(P.editor, 'POST', `${org()}/knowledge/${id}/document`)).status).toBeLessThan(300)
    expect(await give(id, 'Board only')).toBe('200')
    await convert()
    expect([await takeContents(), await labelsOf('Board.md')]).toEqual([0, 'Board only (person): search_only'])
    expect((await here('Board.md'))!.status).toBe('ready')
  })
})

// ── by hand ──────────────────────────────────────────────────────────────────

describe('a label by hand', () => {
  test('who may change files gives one; only an Owner or Admin takes it away or gives a less strict one', async () => {
    const id = await upload('Prices.md', '# Prices\n\nThe narwhalterm costs 40 euros.')
    for (const [name, rule] of [['Board', 'search_only'], ['Staff', 'search_only'], ['Public', 'allow']] as const) expect((await add(name, rule)).status).toBe(201)
    expect(await give(id, 'Public', P.viewer)).toBe('403 forbidden')
    expect(await give(id, 'Board', P.outsider)).toStartWith('404')
    expect(await give(id, 'Public')).toBe('200')
    expect(await give(id, 'Board')).toBe('200')
    expect([await labelsOf('Prices.md'), await found('narwhalterm', UNKNOWN_MODEL)]).toEqual(['Board (person): search_only', []])
    expect((await fileOf('Prices.md')).labels?.set).toMatchObject({ personName: expect.any(String) })
    // as strict: yes; less strict, or none: no
    expect(await give(id, 'Staff')).toBe('200')
    expect(await give(id, 'Public')).toBe('403 label_needs_admin')
    expect(await give(id, null)).toBe('403 label_needs_admin')
    expect(await labelsOf('Prices.md')).toBe('Staff (person): search_only')
    expect(await give(id, null, P.admin)).toBe('200')
    expect([await labelsOf('Prices.md'), await found('narwhalterm', UNKNOWN_MODEL)]).toEqual(['none', ['Prices.md']])
    const ids = Object.fromEntries((await list()).labels.map((l) => [l.name, l.id]))
    expect((await audits('label_set')).map((d) => [d.before, d.label_id, d.rule])).toEqual([
      [null, ids.Public, 'allow'],
      [ids.Public, ids.Board, 'search_only'],
      [ids.Board, ids.Staff, 'search_only'],
      [ids.Staff, null, null],
    ])
  })

  test('two labels for some AI connections: neither is the stricter, so an Owner or Admin changes them', async () => {
    const id = await upload('Prices.md', '# Prices')
    expect((await add('One', 'connections', { connections: [await connection()] })).status).toBe(201)
    expect((await add('Two', 'connections', { connections: [await connection()] })).status).toBe(201)
    expect([await give(id, 'One'), await give(id, 'Two'), await give(id, 'Two', P.owner)]).toEqual(['200', '403 label_needs_admin', '200'])
  })

  test('of several labels the strictest holds, whoever says it', async () => {
    library.addFile('Prices.md', '# Prices\n\nThe narwhalterm costs 40 euros.')
    library.field('Prices.md', LABEL, 'Secret')
    await copy(await librarySource())
    expect((await add('Public', 'allow')).status).toBe(201)
    const { id } = await fileOf('Prices.md')
    expect(await give(id, 'Public')).toBe('200')
    expect([await labelsOf('Prices.md'), await found('narwhalterm', UNKNOWN_MODEL)]).toEqual(['Secret (source), Public (person): search_only', []])
  })

  test('"Do not copy" by hand says of how many files, with what is attached', async () => {
    const id = await upload('Prices.md', '# Prices\n\nThe narwhalterm costs 40 euros.')
    expect((await add('Gone', 'no_copy')).status).toBe(201)
    expect(await give(id, 'Gone')).toBe('409 takes_contents 1')
    expect((await here('Prices.md'))!.status).toBe('ready')
    expect(await give(id, 'Gone', P.editor, { takesContentsOf: 1 })).toBe('200')
    await takeContents()
    expect(await here('Prices.md')).toEqual(GONE)
    // the same again is no question any more
    expect(await give(id, 'Gone')).toBe('200')
  })

  test('a label that is not there, of another organisation, or that stands for all others, is refused', async () => {
    const id = await upload('Prices.md', '# Prices')
    const theirs = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_labels (id, org_id, name, origin, rule, added) values (${theirs}, ${B}, 'Theirs', 'own', 'allow', true)`
    await w.t.admin`insert into knowledge_labels (id, org_id, name, origin) values (${Bun.randomUUIDv7()}, ${A}, '*', 'microsoft')`
    for (const labelId of [crypto.randomUUID(), theirs, (await labelNamed('*')).id]) expect(said(await w.call(P.editor, 'PUT', `${org()}/knowledge/${id}/label`, { labelId }))).toBe('400 validation_failed')
  })
})

// ── the list ─────────────────────────────────────────────────────────────────

describe('the labels of an organisation', () => {
  test('everybody reads them; only Owners and Admins see the numbers and change anything', async () => {
    const { body } = await add('Board', 'connections', { connections: [await connection()] })
    const id = body.label.id as string
    for (const person of [P.editor, P.viewer]) {
      expect(await list(person)).toMatchObject({ mayDecide: false, connections: [], labels: [{ name: 'Board', rule: 'connections', connections: [], files: null }] })
      expect([
        said(await add('Mine', 'allow', {}, person)),
        said(await w.call(person, 'PATCH', `${org()}/knowledge-labels/${id}`, { rule: 'allow' })),
        said(await w.call(person, 'DELETE', `${org()}/knowledge-labels/${id}`)),
        await settings({ defaultRule: 'allow' }, person),
      ]).toEqual(['403 forbidden', '403 forbidden', '403 forbidden', '403 forbidden'])
    }
    expect((await w.call(P.outsider, 'GET', `${org()}/knowledge-labels`)).status).toBe(404)
    expect((await w.call(null, 'GET', `${org()}/knowledge-labels`)).status).toBe(401)
    expect(await list(P.owner)).toMatchObject({ mayDecide: true, labels: [{ files: 0 }] })
  })

  test('a name once for each origin, in any letters; what cannot be is refused', async () => {
    expect((await add('Vertraulich für Müller 😀', 'search_only')).status).toBe(201)
    expect(said(await add('VERTRAULICH FÜR MÜLLER 😀', 'allow'))).toBe('409 name_taken')
    expect((await add('Vertraulich für Müller 😀', 'search_only', { origin: 'confluence' })).status).toBe(201)
    expect((await add('  Two words  ', 'allow')).body.label.name).toBe('Two words')
    for (const bad of [{ name: '   ' }, { name: 'x'.repeat(201) }, { name: '*' }, { origin: 'microsoft' }, { rule: 'connections' }, { rule: 'connections', connections: [] }, { rule: 'connections', connections: [crypto.randomUUID()] }, { connections: ['nexgile'] }, { rule: 'never' }])
      expect([bad, (await add('Fine', 'allow', bad)).status]).toEqual([bad, 400])
    expect((await add('x'.repeat(200), 'allow')).status).toBe(201)
  })

  test('its own are renamed and deleted while no file has them; those of a source stay', async () => {
    expect((await add('Board', 'search_only')).status).toBe(201)
    expect((await add('Staff', 'search_only')).status).toBe(201)
    expect([await change('Board', { name: 'Staff' }), await change('Board', { name: 'Council' }), await change('Council', { rule: null })]).toEqual(['409 name_taken', '200', '400 validation_failed'])
    const file = await upload('Prices.md', '# Prices')
    expect(await give(file, 'Council')).toBe('200')
    const remove = async (name: string) => said(await w.call(P.admin, 'DELETE', `${org()}/knowledge-labels/${(await labelNamed(name)).id}`))
    expect([await remove('Council'), await remove('Staff')]).toEqual(['409 label_in_use 1', '204'])
    library.addFile('Hours.md', '# Hours')
    library.field('Hours.md', LABEL, 'Secret')
    await copy(await librarySource())
    expect([await remove('Secret'), await change('Secret', { name: 'Other' })]).toEqual(['409 label_of_source', '400 validation_failed'])
    expect(said(await w.call(P.admin, 'DELETE', `${org()}/knowledge-labels/${crypto.randomUUID()}`))).toBe('404 not_found')
  })

  test('have an order that a person gives them; one that is new stands first', async () => {
    for (const name of ['C', 'A', 'B']) expect((await add(name, 'allow')).status).toBe(201)
    const names = async () => (await list()).labels.map((l) => l.name).join('')
    expect(await names()).toBe('ABC')
    expect(await change('C', { position: 0 })).toBe('200')
    expect(await names()).toBe('CAB')
    expect(await change('C', { position: 1 })).toBe('200')
    expect(await names()).toBe('ACB')
    expect((await add('D', 'allow')).status).toBe(201)
    expect(await names()).toBe('DACB')
    expect(await change('A', { position: 600 })).toBe('200')
    expect(await names()).toBe('DCBA')
  })

  test('100 that people add, and 500 that sources send: what comes after has the label for all others', async () => {
    await w.t.admin`insert into knowledge_labels (id, org_id, name, origin, rule, added) select gen_random_uuid(), ${A}, 'Own ' || i, 'own', 'allow', true from generate_series(1, 100) i`
    expect(said(await add('One more', 'allow'))).toBe('422 knowledge_labels')
    await w.t.admin`insert into knowledge_labels (id, org_id, name, origin) select gen_random_uuid(), ${A}, 'Found ' || i, 'microsoft' from generate_series(1, 500) i`
    for (const name of ['Prices.md', 'Hours.md']) {
      library.addFile(name, '# File')
      library.field(name, LABEL, `Label of ${name}`)
    }
    await copy(await librarySource())
    expect([await labelsOf('Prices.md'), await labelsOf('Hours.md')]).toEqual(['* (source): search_only', '* (source): search_only'])
    expect((await list()).labels).toHaveLength(601)
    expect(await change('*', { rule: 'allow' })).toBe('200')
    expect(await labelsOf('Prices.md')).toBe('* (source): allow')
  })

  test('nothing of it in a log line: no name of a label, and none of a file', async () => {
    library.addFile('Quokkaplan.md', '# Plan')
    library.field('Quokkaplan.md', LABEL, 'Quokkasecret')
    await copy(await librarySource())
    expect(await change('Quokkasecret', { rule: 'no_copy', takesContentsOf: 1 })).toBe('200')
    await takeContents()
    const audit = JSON.stringify(await w.t.admin`select details from audit_events where org_id = ${A} and action like 'specs.knowledge.label%'`)
    expect([log.lines.join('\n').toLowerCase().includes('quokka'), audit.toLowerCase().includes('quokka')]).toEqual([false, false])
  })
})

describe('while labels are switched off', () => {
  test('no label is read or given, and the rules that are there hold', async () => {
    library.addFile('Prices.md', '# Prices\n\nThe narwhalterm costs 40 euros.')
    library.field('Prices.md', LABEL, 'Secret')
    const source = await librarySource()
    await copy(source)
    useLabelsSwitch(() => false)
    library.addFile('Hours.md', '# Hours\n\nThe narwhalterm shop opens at 9.')
    library.field('Hours.md', LABEL, 'Other')
    await copy(source)
    expect([await labelsOf('Hours.md'), await found('narwhalterm', UNKNOWN_MODEL)]).toEqual(['none', ['Hours.md']])
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_labels', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    try {
      const off = w.app({ deps: { flags } })
      expect(said(await off.call(P.admin, 'POST', `${org()}/knowledge-labels`, { name: 'Mine', origin: 'own', rule: 'allow' }))).toBe('403 feature_disabled')
      expect(said(await off.call(P.admin, 'PUT', `${org()}/knowledge/${(await fileOf('Hours.md')).id}/label`, { labelId: (await labelNamed('Secret')).id }))).toBe('403 feature_disabled')
    } finally {
      await flags.stop()
    }
    // createDeps hands the switch of its own flags in
    useLabelsSwitch(() => false)
    expect(await change('Secret', { rule: 'allow' })).toBe('200')
    expect(await found('narwhalterm', UNKNOWN_MODEL)).toEqual(['Hours.md', 'Prices.md'])
  })
})
