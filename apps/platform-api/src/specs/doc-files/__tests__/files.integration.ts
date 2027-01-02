/**
 * SGN-3.1 on PostgreSQL: Word files of documents through the API, their job, and an organisation's template, with
 * SPC-02's co-editing service for the documents' text. The maker runs as in production: a process of its own.
 *
 * - A document's file holds its accepted text, its pictures from storage and links; comments, suggestions, approvals
 *   and sources only when asked for, with what the person may see at the time the file is made.
 * - A spec's and a page's file hold their documents in order with a table of contents; a page's person is told.
 * - Rights: a file and its download are the person's who asked, while they may read what is in it.
 * - Limits, failures, the kill switch, the sweep, and the audit entries, without a title or a text.
 * - The template: owners and admins; refused files change nothing; the stored copy has nothing of the upload's text.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readMark } from '@nexgile/agent-spec/ai-mark'
import { createJobQueue, type JobQueue, type OrgTx } from '@nexgile/db'
import { attachmentUrl, DOCUMENT_FILE_LIMITS, DOCX_CONTENT_TYPE, type CreateDocumentFileSetBody, type DocumentFilePart, type SpecDocumentFile, type WordTemplateAnswer } from '@nexgile/platform-client'
import { strFromU8, unzipSync, zipSync } from 'fflate'
import { BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { changeFlag } from '../../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { commentsEnv, createThread } from '../../comments.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { rebuildDocumentLinks } from '../../design-docs/store.ts'
import { addFolder } from '../../folders/service.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { putShare, removeShare } from '../../shares.ts'
import { MAKE_JOB, makeFile, SWEEP_JOB } from '../files.ts'
import { documentFilesEnv, registerDocumentFileJobs } from '../routes.ts'
import { line, picture, PIXEL, templateFile } from '../../../doc-files/__tests__/template-fixtures.ts'
import { pdfFile } from '../../../doc-files/__tests__/pdf-files.ts'
import { wordFile } from '../../../doc-files/__tests__/word-files.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
let w: OrgsWorld
let c: TwoOrgContext
let collab: CollabService
let queue: JobQueue
let A = ''
let sctx: SpecsContext
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const actor = () => ({ userId: P.owner.userId, source: 'person' as const })
/** Texts that never reach a log line or an audit entry. */
const SECRET = 'the falcon lands at noon'

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'dfi')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }
  collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  queue = createJobQueue(w.t.db)
  registerDocumentFileJobs(registry, () => documentFilesEnv(w.deps))
}, 120_000)

afterAll(async () => {
  await collab?.close()
  const lines = [...(w?.lines ?? []), ...log.lines].join('\n')
  expect(lines).not.toContain(SECRET)
  const entries = await w.t.admin`select details::text as details from audit_events where org_id = ${A} and action like 'specs.document_file%' or action like 'specs.word_template%'`
  expect(entries.length).toBeGreaterThan(3)
  expect(JSON.stringify(entries)).not.toMatch(/falcon|Ledger|house\.dotx/)
  await w?.close()
}, 60_000)

let n = 0
async function newProject(): Promise<{ id: string; key: string }> {
  const i = ++n
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor(), { name: `Ledger ${i}`, key: `DFI${i}`, description: 'SGN-3', visibility: 'private' })
      await putMember(tx, sctx, actor(), project.id, P.viewer.userId, 'viewer')
      return { id: project.id, key: project.key }
    },
    { userId: P.owner.userId },
  )
}

async function newSpec(projectId: string, name: string, markdown: Record<string, string>): Promise<{ id: string; docs: Record<string, string> }> {
  w.clock.now += 60_000
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const { spec, documents } = await createSpec(tx, sctx, actor(), projectId, { name, type: 'feature', flow: 'requirements-first', markdown })
      return { id: spec.id, docs: Object.fromEntries(documents.map((d) => [d.kind, d.id])) }
    },
    { userId: P.owner.userId },
  )
}

async function until(documentId: string, check: (markdown: string) => boolean): Promise<void> {
  const end = Date.now() + 5000
  for (;;) {
    const [row] = await w.t.admin`select markdown from spec_documents where id = ${documentId}`
    if (check((row as { markdown: string }).markdown)) return
    if (Date.now() > end) throw new Error("the document's Markdown did not change")
    await new Promise((r) => setTimeout(r, 20))
  }
}

async function edit(documentId: string, text: string, by: 'api' | 'agent' = 'api'): Promise<void> {
  await applyServerChange(A, documentId, { kind: by, actorUserId: P.owner.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'api'))
  await until(documentId, (m) => m === text)
}

/** Finds what the document's links lead to, as the job after a change of its text does. */
const followLinks = (documentId: string) => w.t.db.withOrg(A, (tx) => rebuildDocumentLinks(tx, documentId))

/** A ready picture of the document, in storage. */
async function aPicture(projectId: string, documentId: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  const object = await w.deps.objects.putFromServer({ orgId: A, class: 'spec_attachment', fileName: 'pixel.png', contentType: 'image/png', body: PIXEL, createdBy: P.owner.userId })
  await w.t.admin`
    insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, object_id, status, width, height, created_by, ready_at)
    values (${id}, ${A}, ${projectId}, 'document', ${documentId}, ${documentId}, 'pixel.png', 'image/png', ${PIXEL.length}, ${'a'.repeat(64)}, ${object.id}, 'ready', 1, 1, ${P.owner.userId}, now())`
  return attachmentUrl(A, id)
}

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const ofDocument = (who: Person | null, documentId: string, include: DocumentFilePart[] = [], orgId = A) => w.call(who, 'POST', `${org(orgId)}/documents/${documentId}/files`, { format: 'docx', include, timeZone: 'Europe/Berlin' })
const pdfOf = (who: Person, documentId: string, include: DocumentFilePart[] = []) => w.call(who, 'POST', `${org()}/documents/${documentId}/files`, { format: 'pdf', include, timeZone: 'Europe/Berlin' })
const ofSet = (who: Person | null, projectId: string, of: CreateDocumentFileSetBody['of'], include: DocumentFilePart[] = [], orgId = A) => w.call(who, 'POST', `${org(orgId)}/spec-projects/${projectId}/document-files`, { format: 'docx', of, include })
const get = (who: Person | null, fileId: string, orgId = A) => w.call(who, 'GET', `${org(orgId)}/document-files/${fileId}`)
const download = (who: Person | null, fileId: string, orgId = A) => w.call(who, 'GET', `${org(orgId)}/document-files/${fileId}/download`)
const fileOf = (answer: Answer): SpecDocumentFile => {
  expect([answer.status, answer.text.slice(0, 200)]).toEqual([202, expect.any(String)])
  return answer.body as SpecDocumentFile
}

/** Runs the waiting jobs of `kind` as the worker does, and answers each one's error. */
async function runJobs(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const out: Array<Error | null> = []
  for (const job of await queue.claim('dfi-test', [kind], 100, 600)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await registry.get(kind)!.handler(job.payload, ctx)
      await queue.complete(job.id, 'dfi-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'dfi-test', err)
      out.push(err as Error)
    }
  }
  return out
}

/** Makes the file asked for and answers its bytes, as its person downloads it. */
async function finished(who: Person, answer: Answer): Promise<{ file: SpecDocumentFile; bytes: Uint8Array; contentType: string }> {
  const { id } = fileOf(answer)
  expect(await runJobs(MAKE_JOB)).toEqual([null])
  const file = (await get(who, id)).body as SpecDocumentFile
  expect({ status: file.status, failure: file.failure }).toEqual({ status: 'ready', failure: null })
  expect((await download(who, id)).status).toBe(302)
  const [row] = (await w.t.admin`select o.id, o.content_type as "contentType" from spec_document_files f join objects o on o.id = f.object_id where f.id = ${id}`) as { id: string; contentType: string }[]
  const bytes = new Uint8Array(await new Response(await w.deps.objects.read(A, row!.id)).arrayBuffer())
  expect(bytes.length).toBe(file.sizeBytes!)
  return { file, bytes, contentType: row!.contentType }
}

async function made(who: Person, answer: Answer): Promise<{ file: SpecDocumentFile; word: ReturnType<typeof wordFile> }> {
  const { file, bytes } = await finished(who, answer)
  return { file, word: wordFile(bytes) }
}

describe('a document', () => {
  test('its accepted text, picture and links; what else it holds only when asked for', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Card payments', { requirements: '# Requirements\n\nStart.\n', design: '# Design\n\nThe ledger.\n' })
    const documentId = spec.docs.requirements!
    const picture = await aPicture(project.id, documentId)
    await edit(documentId, `# Requirements\n\n## Requirement 1: Pay\n\nThe shop takes cards, ${SECRET}.\n\n![A red point](${picture})\n\nSee [the design](design.md) and [the bank](https://bank.example/api).\n`)
    await followLinks(documentId)
    const thread = await createThread(commentsEnv(w.deps), { userId: P.editor.userId, source: 'person' }, A, documentId, { anchor: { type: 'quote', quote: { exact: 'takes cards' } }, body: 'Which cards?', kind: 'unclear' })
    expect((await w.call(P.owner, 'POST', `${org()}/comment-threads/${thread.id}/comments`, { body: 'All of them' })).status).toBe(201)
    const suggested = await w.call(P.owner, 'POST', `${org()}/documents/${documentId}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'The shop' } }, text: 'The till' })
    expect(suggested.status).toBe(201)

    const plain = await made(P.viewer, await ofDocument(P.viewer, documentId))
    expect(plain.file).toMatchObject({ format: 'docx', include: [], fileName: 'card-payments-requirements.docx', documents: 1, picturesLeftOut: 0, projectId: project.id })
    expect(plain.word.text).toContain(`The shop takes cards, ${SECRET}.`)
    expect(plain.word.text).not.toContain('till')
    expect(plain.word.names).toContain('word/media/picture1.png')
    expect(plain.word.xml('word/document.xml')).toContain('descr="A red point"')
    expect(plain.word.links).toContain('https://bank.example/api')
    expect(plain.word.links.some((l) => l.endsWith(`/specs/${project.key}/s/card-payments/design`))).toBe(true)
    expect(plain.word.names).not.toContain('word/comments.xml')

    const full = await made(P.viewer, await ofDocument(P.viewer, documentId, ['comments', 'suggestions', 'approvals', 'sources']))
    expect(full.word.comments).toEqual([
      // RVW-1: what is wrong with the words is said before the comment
      { author: expect.any(String), text: 'Unclear: Which cards?', parent: null, on: 'takes cards' },
      { author: expect.any(String), text: 'All of them', parent: 0, on: 'takes cards' },
    ])
    expect(full.word.inserted).toEqual(['The till'])
    expect(full.word.deleted).toEqual(['The shop'])
    expect(full.word.text).toContain('Nobody has approved this yet.')
    expect(full.word.text).toContain('No requirement names a source.')
  })

  test('a file with words of an agent says so where programs read it, and one that people wrote alone does not (END-5)', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Returns', { requirements: '# Requirements\n\nStart.\n', design: '# Design\n\nThe ledger.\n' })
    const { requirements, design } = spec.docs as Record<'requirements' | 'design', string>
    const says = async (answer: Answer) => readMark((await finished(P.viewer, answer)).bytes)
    await edit(requirements, '# Requirements\n\nThe shop takes lamps back.\n')
    expect(await says(await ofDocument(P.viewer, requirements))).toBeNull()
    await edit(design, '# Design\n\nThe ledger has one entry for each return.\n', 'agent')
    for (const ask of [() => ofDocument(P.viewer, design), () => pdfOf(P.viewer, design), () => ofSet(P.viewer, project.id, { specId: spec.id })]) expect(await says(await ask())).toEqual({ share: 'part', file: null })
    // a person changes a word, and the others are still those of the agent
    await edit(design, '# Design\n\nThe ledger has one line for each return.\n')
    expect(await says(await ofDocument(P.viewer, design))).toEqual({ share: 'part', file: null })
    expect(await says(await ofDocument(P.viewer, requirements))).toBeNull()
  })

  test('comments: an answered thread is one thread, words that are gone are kept in the comment, a resolved thread is left out', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Refunds', { requirements: '# Requirements\n\nMoney goes back in three days.\n\nA letter is sent.\n' })
    const documentId = spec.docs.requirements!
    const env = commentsEnv(w.deps)
    const by = { userId: P.owner.userId, source: 'person' as const }
    await createThread(env, by, A, documentId, { anchor: { type: 'document' }, body: 'About all of it' })
    await createThread(env, by, A, documentId, { anchor: { type: 'quote', quote: { exact: 'A letter' } }, body: 'On paper?' })
    const done = await createThread(env, by, A, documentId, { anchor: { type: 'quote', quote: { exact: 'three days' } }, body: 'Done already' })
    expect((await w.call(P.owner, 'POST', `${org()}/comment-threads/${done.id}/resolve`, {})).status).toBe(200)
    await edit(documentId, '# Requirements\n\nMoney goes back in three days.\n')

    const { word } = await made(P.viewer, await ofDocument(P.viewer, documentId, ['comments']))
    expect(word.comments.map((x) => x.text)).toEqual(['About all of it', 'On text that is no longer there: “A letter”\nOn paper?'])
    expect(word.text).toContain('Money goes back in three days.')

    // somebody answers the question in the text: it stands on the new words and says what they were
    await createThread(env, by, A, documentId, { anchor: { type: 'quote', quote: { exact: 'three days' } }, body: 'Why so long?' })
    await edit(documentId, '# Requirements\n\nMoney goes back in one hour.\n')
    const answered = await made(P.viewer, await ofDocument(P.viewer, documentId, ['comments']))
    expect(answered.word.comments.at(-1)).toMatchObject({ text: 'The text has changed since this comment. It was: “three days”\nWhy so long?', on: 'one hour' })
  })

  test('approvals name the step, the person, the date and the version, and one of an earlier text says so', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Receipts', { requirements: '# Requirements\n\nEvery sale has a receipt.\n' })
    const documentId = spec.docs.requirements!
    const [doc] = await w.t.admin`select revision::int as revision from spec_documents where id = ${documentId}`
    const { revision } = doc as { revision: number }
    expect((await w.call(P.owner, 'POST', `${org()}/specs/${spec.id}/phases/requirements/approve`, { revision })).status).toBe(200)
    const { word } = await made(P.viewer, await ofDocument(P.viewer, documentId, ['approvals']))
    const table = word.text.slice(word.text.lastIndexOf('Approvals'))
    expect(table).toContain('Requirements')
    expect(table).toContain(String(revision))
    expect(table).toMatch(/\d{1,2} [A-Z][a-z]+ 20\d\d/)
    expect(word.text).toContain('Approved')
    expect(word.text).not.toContain('Not approved yet')
  })

  test('a picture its person may not see any more, and one on another server, are named and not fetched', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Pictures', { requirements: '# Requirements\n\nStart.\n' })
    const other = await newProject()
    const hidden = await newSpec(other.id, 'Hidden', { requirements: '# Requirements\n\nStart.\n' })
    await w.t.admin`delete from spec_project_members where project_id = ${other.id} and user_id = ${P.viewer.userId}`
    const address = await aPicture(other.id, hidden.docs.requirements!)
    await edit(spec.docs.requirements!, `# Requirements\n\n![Hidden plan](${address})\n\n![Far away](https://elsewhere.example/a.png)\n`)
    const { word } = await made(P.viewer, await ofDocument(P.viewer, spec.docs.requirements!))
    expect(word.names.filter((name) => name.startsWith('word/media/'))).toEqual([])
    expect(word.text).toContain('[Picture: Hidden plan]')
    expect(word.text).toContain('[Picture: Far away]')
    expect(word.names.filter((name) => name.endsWith('.rels')).map((name) => word.xml(name)).join()).not.toContain('elsewhere.example')
  })
})

describe('a PDF', () => {
  test('has the same content as the Word file: the text, its picture and links, comments, suggestions and approvals', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Kartenzahlung', { requirements: '# Anforderungen\n\nStart.\n', design: '# Design\n\nThe ledger.\n' })
    const documentId = spec.docs.requirements!
    const picture = await aPicture(project.id, documentId)
    await edit(documentId, `# Anforderungen\n\n## Anforderung 1: Bezahlen\n\nDer Kunde bezahlt die Rechnung mit der Karte und bekommt danach eine Quittung.\n\n![Ein roter Punkt](${picture})\n\nSiehe [den Entwurf](design.md) und [die Bank](https://bank.example/api).\n`)
    await followLinks(documentId)
    await createThread(commentsEnv(w.deps), { userId: P.editor.userId, source: 'person' }, A, documentId, { anchor: { type: 'quote', quote: { exact: 'mit der Karte' } }, body: 'Mit welcher?' })
    expect((await w.call(P.owner, 'POST', `${org()}/documents/${documentId}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'Der Kunde' } }, text: 'Die Kundin' })).status).toBe(201)

    const plain = await finished(P.viewer, await pdfOf(P.viewer, documentId))
    expect(plain.file).toMatchObject({ format: 'pdf', include: [], fileName: 'kartenzahlung-requirements.pdf', documents: 1 })
    expect(plain.contentType).toBe('application/pdf')
    const file = await pdfFile(plain.bytes)
    expect([file.tagged, file.language]).toEqual([true, 'de-DE'])
    expect(file.text.replace(/\s+/g, ' ')).toContain('Der Kunde bezahlt die Rechnung mit der Karte und bekommt danach eine Quittung.')
    expect(file.text).not.toMatch(/Kundin|Mit welcher/)
    expect(file.all('Figure').map((e) => e.alt)).toEqual(['Ein roter Punkt'])
    expect(file.pages.flatMap((p) => p.links)).toContain('https://bank.example/api')
    expect(file.pages.flatMap((p) => p.links).some((l) => String(l).endsWith(`/specs/${project.key}/s/kartenzahlung/design`))).toBe(true)

    const full = await pdfFile((await finished(P.viewer, await pdfOf(P.viewer, documentId, ['comments', 'suggestions', 'approvals', 'sources']))).bytes)
    const text = full.text.replace(/\s+/g, ' ')
    expect(text).toContain('Mit welcher?')
    expect(text).toMatch(/Der KundeDie Kundin(?:\[\d\])? bezahlt/)
    expect(text).toContain('Nobody has approved this yet.')
    expect(text).toContain('No requirement names a source.')
    expect(Math.round(full.pages[0]!.width)).toBe(595)

    const [entry] = await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.document_file.made' order by occurred_at desc limit 1`
    expect((entry as { details: unknown }).details).toMatchObject({ format: 'pdf', documents: 1 })
  })

  test('of more text than its maker can hold comes in volumes, in one zip; a link into another volume leads to the web app', async () => {
    const project = await newProject()
    const prose = (word: string) => Array.from({ length: 1_900 }, (_, i) => `Paragraph ${i + 1} of ${word}: the shop keeps each entry for ${i + 1} days, and says so to whoever asks.\n`).join('\n')
    const last = await newSpec(project.id, 'Refunds', { requirements: `# Requirements\n\n${prose('refunds')}` })
    const first = await newSpec(project.id, 'Baskets', { requirements: `# Requirements\n\nSee [the refunds](../refunds/requirements.md) and [the plan](design.md).\n\n${prose('baskets')}`, design: `# Design\n\n${prose('the plan')}` })
    await followLinks(first.docs.requirements!)
    const asked = await w.call(P.owner, 'POST', `${org()}/spec-projects/${project.id}/document-files`, { format: 'pdf', of: { module: 'specs' }, include: ['approvals'] })
    const { file, bytes, contentType } = await finished(P.owner, asked)
    const name = `${project.key.toLowerCase()}-specs`
    // the starter texts of the documents that were not given count too
    expect(file).toMatchObject({ format: 'pdf', fileName: `${name}.zip`, documents: 6 })
    expect(contentType).toBe('application/zip')
    const volumes = unzipSync(bytes)
    expect(Object.keys(volumes)).toEqual([`${name}-1.pdf`, `${name}-2.pdf`])
    const [one, two] = [await pdfFile(volumes[`${name}-1.pdf`]!), await pdfFile(volumes[`${name}-2.pdf`]!)]
    const flat = (text: string) => text.replace(/\s+/g, ' ')
    expect(flat(one.pages[0]!.text)).toContain('Volume 1 of 2, from “Baskets” to “Baskets”')
    expect(flat(two.pages[0]!.text)).toContain('Volume 2 of 2, from “Refunds” to “Refunds”')
    expect(flat(one.pages[0]!.text)).toContain('3 documents')
    // the documents of a spec stay together, each once
    expect([flat(one.text).includes('of baskets'), flat(one.text).includes('of the plan'), flat(one.text).includes('of refunds')]).toEqual([true, true, false])
    expect([flat(two.text).includes('of baskets'), flat(two.text).includes('of refunds')]).toEqual([false, true])
    const links = one.pages.flatMap((p) => p.links)
    expect(links.some((l) => String(l).endsWith(`/specs/${project.key}/s/refunds/requirements`))).toBe(true)
    expect(links.some((l) => String(l).endsWith('/s/baskets/design'))).toBe(false)
    // what stands at the end of a file is about its own documents
    expect(flat(one.text)).toContain('Nobody has approved this yet.')
    // a Word file of the same is one
    expect((await made(P.owner, await ofSet(P.owner, project.id, { module: 'specs' }))).file).toMatchObject({ fileName: `${name}.docx`, documents: 6 })
    expect(last.id).not.toBe(first.id)
  })

  test('with letters that have no font fails at once and says so; the Word file is made', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Letters', { requirements: '# Requirements\n\nภาษาไทย\n' })
    const { id } = fileOf(await pdfOf(P.viewer, spec.docs.requirements!))
    expect(await runJobs(MAKE_JOB)).toEqual([null])
    expect((await get(P.viewer, id)).body).toMatchObject({ status: 'failed', failure: 'no_font', fileName: null })
    expect((await made(P.viewer, await ofDocument(P.viewer, spec.docs.requirements!))).word.text).toContain('ภาษาไทย')
  })
})

describe('a file of one page (PGE-7)', () => {
  const onePage = (who: Person | null, documentId: string, body: Record<string, unknown> = {}) => w.call(who, 'POST', `${org()}/documents/${documentId}/files`, { format: 'pdf', onePage: 'a4', ...body })
  const aPage = async (projectId: string, markdown: string): Promise<string> => {
    const doc = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), projectId, { kind: 'product', name: 'on-one-page', title: 'Ledger on one page', markdown }), { userId: P.owner.userId })
    return doc.id
  }
  const TEXT = `# Ledger on one page\n\n## Why now\n\n${Array.from({ length: 30 }, (_, i) => `- Reason ${i + 1} is that the numbers do not add up.`).join('\n')}\n`

  test('is a PDF of one page on the paper that was asked for, and a Word file without contents', async () => {
    const project = await newProject()
    const id = await aPage(project.id, TEXT)
    for (const [paper, width, height] of [['a4', 595, 842], ['letter', 612, 792]] as const) {
      const { pages } = await pdfFile((await finished(P.viewer, await onePage(P.viewer, id, { onePage: paper }))).bytes)
      expect(pages.map((p) => [Math.round(p.width), Math.round(p.height)])).toEqual([[width, height]])
      expect(pages[0]!.text).toContain('Reason 30')
      const { word } = await made(P.viewer, await onePage(P.viewer, id, { onePage: paper, format: 'docx' }))
      expect(word.text).toContain('Reason 30')
      expect(word.xml('word/document.xml')).not.toContain('Table of Contents')
    }
    // the usual file is as before
    expect((await pdfFile((await finished(P.viewer, await pdfOf(P.viewer, id))).bytes)).pages.length).toBeGreaterThan(1)
  })

  test('says when the text is too long, and is refused with anything beside the text or on another paper', async () => {
    const project = await newProject()
    const id = await aPage(project.id, `${TEXT}\n${'The numbers do not add up. '.repeat(800)}\n`)
    for (const format of ['pdf', 'docx']) {
      const file = fileOf(await onePage(P.viewer, id, { format }))
      expect(await runJobs(MAKE_JOB)).toEqual([null])
      expect((await get(P.viewer, file.id)).body).toMatchObject({ status: 'failed', failure: 'not_one_page', fileName: null })
      expect((await download(P.viewer, file.id)).status).toBe(409)
    }
    expect((await onePage(P.viewer, id, { include: ['comments'] })).body).toMatchObject({ error: { code: 'validation_failed' } })
    expect((await onePage(P.viewer, id, { onePage: 'a5' })).body).toMatchObject({ error: { code: 'validation_failed' } })
    expect((await w.call(P.viewer, 'POST', `${org()}/spec-projects/${project.id}/document-files`, { format: 'pdf', of: { module: 'product' }, onePage: 'a4' })).body).toMatchObject({ error: { code: 'validation_failed' } })
    expect((await onePage(P.outsider, id)).status).toBe(404)
  })

  test('of a summary says that it is a draft, until a person said that this text is right', async () => {
    const project = await newProject()
    const id = await aPage(project.id, TEXT)
    const textOf = async () => (await pdfFile((await finished(P.viewer, await onePage(P.viewer, id))).bytes)).pages[0]!.text
    expect(await textOf()).not.toContain('Draft')
    const now = new Date(w.clock.now)
    await w.t.admin`insert into document_summaries (document_id, org_id, project_id, of_kind, sources, made_by, made_at, compared_at) values (${id}, ${A}, ${project.id}, 'product', '[]', ${P.owner.userId}, ${now}, ${now})`
    expect(await textOf()).toContain('Version 1 · Draft')
    await w.t.admin`update document_summaries set confirmed_by = ${P.owner.userId}, confirmed_at = ${now}, confirmed_sha256 = (select markdown_sha256 from spec_documents where id = ${id}) where document_id = ${id}`
    expect(await textOf()).not.toContain('Draft')
    await edit(id, TEXT.replace('Reason 1 ', 'The first reason '))
    expect(await textOf()).toContain('Draft')
  })
})

describe('several documents', () => {
  test("a spec's file has its documents in order under one table of contents, and links between them stay in the file", async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Ledger export', { requirements: '# Requirements\n\n## Requirement 1: Export\n\nSee [the design](design.md).\n', design: '# Design\n\n## Tables\n\nRows.\n', tasks: '# Tasks\n\n- [ ] 1. Write it\n' })
    await edit(spec.docs.requirements!, '# Requirements\n\n## Requirement 1: Export\n\nSee [the design](design.md) for the tables.\n')
    await followLinks(spec.docs.requirements!)
    const { file, word } = await made(P.viewer, await ofSet(P.viewer, project.id, { specId: spec.id }))
    expect(file).toMatchObject({ documents: 3, fileName: 'ledger-export.docx' })
    const at = ['Requirements', 'Requirement 1: Export', 'Design', 'Tables', 'Tasks'].map((title) => word.paragraphs.lastIndexOf(title))
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(at).not.toContain(-1)
    expect(word.paragraphs.some((p) => p.startsWith('Requirement 1: Export') && p !== 'Requirement 1: Export')).toBe(true)
    expect(word.links.filter((l) => l.includes('/s/ledger-export/'))).toEqual([])
    expect(word.xml('word/document.xml')).toMatch(/w:anchor="_nxd2"[^>]*>(?:(?!<\/w:hyperlink>).)*the design/)
    // nobody is told: the person waits on the page
    expect((await w.t.admin`select count(*)::int as n from notifications where user_id = ${P.viewer.userId} and type like 'specs.document_file%'`)[0]).toEqual({ n: 0 })
  })

  test('names in Arabic keep their place in the titles of a file, and the Markdown has nothing that holds them (#2509)', async () => {
    const [name, sign] = ['السلة', '\u200e']
    const project = await newProject()
    await w.t.admin`update spec_projects set name = ${name} where id = ${project.id}`
    const spec = await newSpec(project.id, name, { requirements: '# Requirements\n\nOne.\n', design: '# Design\n\nTwo.\n' })
    const one = await made(P.viewer, await ofDocument(P.viewer, spec.docs.requirements!))
    const all = await made(P.viewer, await ofSet(P.viewer, project.id, { module: 'requirements' }))
    // the title begins with the name, and runs from the left; the project below it is the name alone, as somebody typed it
    expect(one.word.paragraphs.slice(0, 2)).toEqual([`${sign}${name}: Requirements`, name])
    expect(all.word.paragraphs.slice(0, 2)).toEqual([`${sign}${name}: Requirements`, name])
    expect([one.file.fileName, all.word.paragraphs.filter((p) => p === name).length]).toEqual([`${name}-requirements.docx`, 2])
    const markdown = await w.call(P.viewer, 'GET', `${org()}/documents/${spec.docs.requirements!}`)
    expect([markdown.status, markdown.text.includes(sign)]).toEqual([200, false])
  })

  test("a page's file: the specs the filter shows, or every design document; its person is told when it is ready", async () => {
    const project = await newProject()
    const one = await newSpec(project.id, 'Spec one', { requirements: '# Requirements\n\nOne.\n' })
    await newSpec(project.id, 'Spec two', { requirements: '# Requirements\n\nTwo.\n' })
    const doc = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), project.id, { kind: 'system_design', name: 'overview', title: 'Overview of it all', scope: 'overview' }), { userId: P.owner.userId })
    await edit(doc.id, '# Overview of it all\n\nBoxes.\n')

    const specs = await made(P.viewer, await ofSet(P.viewer, project.id, { module: 'requirements', specIds: [one.id] }))
    expect(specs.word.text).toContain('One.')
    expect(specs.word.text).not.toContain('Two.')
    const design = await made(P.owner, await ofSet(P.owner, project.id, { module: 'design' }))
    expect(design.file).toMatchObject({ documents: 1, fileName: `${project.key.toLowerCase()}-design.docx` })
    expect(design.word.text).toContain('Boxes.')
    for (const [who, { file }] of [[P.viewer, specs], [P.owner, design]] as const) {
      expect(await told(who, project.id)).toEqual([{ type: 'specs.document_file.ready', payload: { projectId: project.id, projectKey: project.key, fileId: file.id } }])
    }
  })
})

test('QAL-2: a system that others built: its rules stand in features, and the file of the requirements has them with where each comes from', async () => {
  const project = await newProject()
  const doc = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), project.id, { kind: 'feature', name: 'reminders', title: 'Reminders' }), { userId: P.owner.userId })
  await edit(doc.id, '# Reminders\n\n## Overview\n\nLetters.\n\n## Requirements\n\n- REQ-DUE-001: A first reminder is sent after 14 days.\n')
  expect((await w.call(P.owner, 'POST', `${org()}/documents/${doc.id}/sources`, { anchor: 'REQ-DUE-001', target: { kind: 'statement', statement: 'The head of collections said it' } })).status).toBe(201)

  for (const module of ['requirements', 'complete'] as const) {
    const { file, word } = await made(P.viewer, await ofSet(P.viewer, project.id, { module }, ['sources']))
    expect(file.documents).toBe(1)
    expect(word.paragraphs).toEqual(expect.arrayContaining(['Features', 'Reminders']))
    expect(word.text).toContain('A first reminder is sent after 14 days.')
    expect(word.text).toContain('The head of collections said it')
    expect(word.text).not.toContain('No requirement names a source.')
  }
})

describe('DOC-7: a project with folders', () => {
  test('the complete specification has its folders as headings with their numbers; one folder is a file of its own', async () => {
    const project = await newProject()
    const pay = await newSpec(project.id, 'Pay by card', { requirements: '# Requirements\n\nPAY-TEXT\n', design: '# Design\n\nBoxes.\n' })
    const other = await newSpec(project.id, 'Stock count', { requirements: '# Requirements\n\nSTOCK-TEXT\n' })
    const inOrg = <T>(run: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(A, run, { userId: P.owner.userId })
    const shop = (await inOrg((tx) => addFolder(tx, sctx, actor(), project.id, { name: 'Shop', parentId: null, description: 'What customers use.' }))).folderId
    const checkout = (await inOrg((tx) => addFolder(tx, sctx, actor(), project.id, { name: 'Checkout', parentId: shop, entries: [{ kind: 'spec', id: pay.id }] }))).folderId

    const whole = await made(P.viewer, await ofSet(P.viewer, project.id, { module: 'complete' }, ['approvals', 'sources']))
    expect(whole.file.fileName).toBe(`${project.key.toLowerCase()}-specification.docx`)
    const at = ['1 Shop', 'What customers use.', '1.1 Checkout', '1.1.1 Pay by card', 'PAY-TEXT', 'Stock count', 'STOCK-TEXT'].map((text) => whole.word.paragraphs.lastIndexOf(text))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))

    const { file, word } = await made(P.viewer, await ofSet(P.viewer, project.id, { module: 'complete', folderId: checkout }))
    expect(file).toMatchObject({ documents: 3, fileName: `${project.key.toLowerCase()}-specification-1-1-checkout.docx` })
    expect(word.text).toContain('1.1 Checkout: Specification')
    expect(word.text).toContain('PAY-TEXT')
    expect(word.text).not.toContain('STOCK-TEXT')
    expect((await ofSet(P.viewer, project.id, { module: 'complete', folderId: other.id })).status).toBe(404)
  })
})

/** What the person was told about files of the project. */
const told = async (who: Person, projectId: string) => [
  ...((await w.t.admin`select type, payload from notifications where user_id = ${who.userId} and type like 'specs.document_file%' and payload ->> 'projectId' = ${projectId} order by created_at`) as { type: string; payload: unknown }[]),
]

describe('for one variant (SCP-10)', () => {
  const TEXT = [
    '# Requirements', '', '## Requirement 1: Returns', '', '1. WHEN a customer returns goods within {Days to return} days THEN THE shop SHALL refund them', '',
    '   _Value: Days to return: 14; DE: 30_', '', '2. WHEN the parcel is large THEN THE shop SHALL collect it', '', '   _Variants: not AT_', '', '3. THE shop SHALL send a receipt', '',
  ].join('\n')
  const listOf = (projectId: string, codes: string[], version: number) =>
    w.call(P.owner, 'PUT', `${org()}/spec-projects/${projectId}/variants`, { version, dimensions: [{ name: 'Country', variants: codes.map((code) => ({ code, name: { DE: 'Germany', AT: 'Austria' }[code] ?? code })) }] })
  const fileFor = (documentId: string, body: Record<string, unknown>) => w.call(P.viewer, 'POST', `${org()}/documents/${documentId}/files`, { format: 'docx', include: [], ...body })

  test("a document's file, and a page's, has the text of that variant and says which one it is", async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Returns', { requirements: TEXT })
    const documentId = spec.docs.requirements!
    expect((await listOf(project.id, ['DE', 'AT'], 0)).status).toBe(200)

    const austria = await made(P.viewer, await fileFor(documentId, { variant: ['at'] }))
    expect(austria.file.fileName).toBe('returns-requirements-at.docx')
    expect(austria.word.text).toContain('returns goods within 14 days')
    expect(austria.word.text).toContain('Austria')
    expect(austria.word.text).not.toContain('collect it')
    expect(austria.word.text).toContain('send a receipt')
    expect(austria.word.text).not.toMatch(/_?Variants:|Value:|\{Days/)

    const germany = await made(P.viewer, await w.call(P.viewer, 'POST', `${org()}/spec-projects/${project.id}/document-files`, { format: 'docx', of: { module: 'requirements' }, include: [], variant: ['DE'] }))
    expect(germany.file.fileName).toBe(`${project.key.toLowerCase()}-requirements-de.docx`)
    expect(germany.word.text).toContain('returns goods within 30 days')
    expect(germany.word.text).toContain('collect it')

    // without a variant the file is as it always was: the common text with its marks
    const common = await made(P.viewer, await fileFor(documentId, {}))
    expect(common.file.fileName).toBe('returns-requirements.docx')
    expect(common.word.text).toContain('Variants: not AT')
  })

  test('comments and suggestions are refused with it, as are a variant that is not there and one that is taken away meanwhile', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Returns', { requirements: TEXT })
    const documentId = spec.docs.requirements!
    expect((await listOf(project.id, ['DE', 'AT'], 0)).status).toBe(200)
    for (const body of [{ variant: ['DE'], include: ['comments'] }, { variant: ['DE'], include: ['suggestions'] }, { variant: ['CH'] }, { variant: ['DE', 'AT'] }, { variant: [] }]) {
      const answer = await fileFor(documentId, body)
      expect([JSON.stringify(body), answer.status, answer.body.error?.code]).toEqual([JSON.stringify(body), 400, 'validation_failed'])
    }
    const waits = fileOf(await fileFor(documentId, { variant: ['AT'] }))
    expect((await listOf(project.id, ['DE'], 1)).status).toBe(200)
    expect(await runJobs(MAKE_JOB)).toEqual([null])
    expect((await get(P.viewer, waits.id)).body).toMatchObject({ status: 'failed', failure: 'gone' })
  })
})

describe('whose a file is', () => {
  test('the person who asked, while they may read the document; nobody else, an organisation owner included', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Whose', { requirements: '# Requirements\n\nMine.\n' })
    const documentId = spec.docs.requirements!
    const { id } = (await made(P.viewer, await ofDocument(P.viewer, documentId))).file
    for (const who of [P.owner, P.admin, P.editor, P.outsider]) {
      expect((await get(who, id)).status).toBe(404)
      expect((await download(who, id)).status).toBe(404)
    }
    expect((await get(P.viewer, id, c.orgB.id)).status).toBe(404)
    expect((await get(null, id)).status).toBe(401)
    expect((await download(null, id)).status).toBe(401)
    // no way round it through the object routes
    const [row] = await w.t.admin`select object_id as "objectId" from spec_document_files where id = ${id}`
    expect((await w.call(P.viewer, 'GET', `${org()}/objects/${(row as { objectId: string }).objectId}`)).status).toBe(404)

    await w.t.admin`delete from spec_project_members where project_id = ${project.id} and user_id = ${P.viewer.userId}`
    expect((await get(P.viewer, id)).status).toBe(200)
    expect((await download(P.viewer, id)).status).toBe(404)
  })

  test('who may ask: everyone who reads the document, a person it is shared with too, but without its approvals', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Asking', { requirements: '# Requirements\n\nShared.\n' })
    const documentId = spec.docs.requirements!
    expect((await ofDocument(P.editor, documentId)).status).toBe(404)
    expect((await ofSet(P.editor, project.id, { specId: spec.id })).status).toBe(404)
    expect((await ofDocument(P.outsider, documentId)).status).toBe(404)
    expect((await ofDocument(null, documentId)).status).toBe(401)

    await w.t.db.withOrg(A, (tx) => putShare(tx, sctx, actor(), documentId, P.editor.userId, 'viewer'), { userId: P.owner.userId })
    const { file, word } = await made(P.editor, await ofDocument(P.editor, documentId, ['comments']))
    expect(word.text).toContain('Shared.')
    expect((await ofDocument(P.editor, documentId, ['approvals'])).status).toBe(403)
    expect((await ofSet(P.editor, project.id, { specId: spec.id })).status).toBe(404)
    await w.t.db.withOrg(A, (tx) => removeShare(tx, sctx, actor(), documentId, P.editor.userId), { userId: P.owner.userId })
    expect((await download(P.editor, file.id)).status).toBe(404)
  })

  test('a body it does not know is refused, and a spec of another project is not found', async () => {
    const [one, two] = [await newProject(), await newProject()]
    const spec = await newSpec(two.id, 'Elsewhere', { requirements: '# Requirements\n\nx\n' })
    const post = (body: unknown) => w.call(P.owner, 'POST', `${org()}/spec-projects/${one.id}/document-files`, body)
    expect((await post({ format: 'docx', of: { specId: spec.id } })).status).toBe(404)
    expect((await post({ format: 'docx', of: { specId: crypto.randomUUID() } })).status).toBe(404)
    for (const body of [{ format: 'rtf', of: { module: 'design' } }, { format: 'docx' }, { format: 'docx', of: { module: 'design' }, include: ['secrets'] }, { format: 'docx', of: { module: 'design' }, timeZone: 'Mars/Base' }]) {
      expect((await post(body)).status).toBe(400)
    }
  })
})

describe('when it does not work out', () => {
  test('a document deleted, or taken from the person, before its turn: the file fails as gone and holds nothing', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Gone', { requirements: '# Requirements\n\nx\n' })
    const asked = fileOf(await ofSet(P.viewer, project.id, { module: 'specs' }))
    await w.t.admin`delete from spec_project_members where project_id = ${project.id} and user_id = ${P.viewer.userId}`
    expect(await runJobs(MAKE_JOB)).toEqual([null])
    expect((await get(P.viewer, asked.id)).body).toMatchObject({ status: 'failed', failure: 'gone', fileName: null })
    expect((await download(P.viewer, asked.id)).status).toBe(409)
    expect(spec.id).toBeString()
  })

  test('a maker that runs too long, uses too much memory or breaks; the last is tried again', async () => {
    const project = await newProject()
    await newSpec(project.id, 'Slow', { requirements: '# Requirements\n\nx\n' })
    const failing = async (maker: NonNullable<Parameters<typeof makeFile>[0]['maker']>, attempts: number, signal = new AbortController().signal) => {
      const { id } = fileOf(await ofSet(P.owner, project.id, { module: 'specs' }))
      const env = { ...documentFilesEnv(w.deps), maker }
      const errors: unknown[] = []
      for (let attempt = 1; attempt <= attempts; attempt++) {
        await makeFile(env, A, id, { attempt, maxAttempts: 2, signal, log: log.logger, queue }).catch((err: unknown) => errors.push(err))
      }
      const { status, failure } = (await get(P.owner, id)).body as SpecDocumentFile
      return { status, failure, thrown: errors.length }
    }
    expect(await failing({ timeoutMs: 50 }, 1)).toEqual({ status: 'failed', failure: 'timeout', thrown: 0 })
    if (process.platform === 'linux') expect(await failing({ command: ['bun', '-e', 'globalThis.x = new Uint8Array(3e8).fill(1); setTimeout(() => {}, 20000)'], maxRssMb: 100 }, 1)).toEqual({ status: 'failed', failure: 'too_large', thrown: 0 })
    expect(await failing({ command: ['bun', '-e', 'process.exit(3)'] }, 1)).toEqual({ status: 'working', failure: null, thrown: 1 })
    expect(await failing({ command: ['bun', '-e', 'process.exit(3)'] }, 2)).toEqual({ status: 'failed', failure: 'failed', thrown: 1 })
    // the job's lock passed to another process, which makes the file: this one does not say that it failed
    expect(await failing({}, 2, AbortSignal.abort(new Error('the lock passed on')))).toEqual({ status: 'working', failure: null, thrown: 2 })
    await w.t.admin`update jobs set status = 'done' where kind = ${MAKE_JOB} and status = 'queued'`
    const problems = await told(P.owner, project.id)
    expect(new Set(problems.map((p) => p.type))).toEqual(new Set(['specs.document_file.failed']))
    expect(problems.length).toBeGreaterThanOrEqual(2)
  })

  test('at most five unfinished files for a person at a time; one that never ends counts and shows as failed after an hour', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Many', { requirements: '# Requirements\n\nx\n' })
    const asked = await Promise.all(Array.from({ length: DOCUMENT_FILE_LIMITS.unfinishedPerPerson + 2 }, () => ofDocument(P.admin, spec.docs.requirements!)))
    expect(asked.map((a) => a.status).sort()).toEqual([202, 202, 202, 202, 202, 422, 422])
    expect(asked.find((a) => a.status === 422)!.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'document_files_unfinished', max: 5 } })
    const first = asked.find((a) => a.status === 202)!.body as SpecDocumentFile
    w.clock.now += 3_600_001
    expect((await get(P.admin, first.id)).body).toMatchObject({ status: 'failed', failure: 'failed' })
    expect((await ofDocument(P.admin, spec.docs.requirements!)).status).toBe(202)
    // the jobs of all of them run one after the other, and a job that finds no place comes again
    for (let round = 0; round < 20 && (await waiting()) > 0; round++) await runJobs(MAKE_JOB)
    expect((await get(P.admin, first.id)).body).toMatchObject({ status: 'ready' })
  })

  test('while another file is being made, a job gives its place back and comes again', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Queue', { requirements: '# Requirements\n\nx\n' })
    const [one, two] = [fileOf(await ofDocument(P.owner, spec.docs.requirements!)), fileOf(await ofDocument(P.owner, spec.docs.requirements!))]
    const env = documentFilesEnv(w.deps)
    const job = { attempt: 1, maxAttempts: 2, signal: new AbortController().signal, log: log.logger, queue }
    const before = await waiting()
    await Promise.all([makeFile(env, A, one.id, job), makeFile(env, A, two.id, job)])
    expect([(await get(P.owner, one.id)).body.status, (await get(P.owner, two.id)).body.status]).toEqual(['ready', 'queued'])
    expect(await waiting()).toBe(before + 1)
    for (let round = 0; round < 5 && (await waiting()) > 0; round++) await runJobs(MAKE_JOB)
    expect((await get(P.owner, two.id)).body.status).toBe('ready')
  })

  test('while the switch is off nobody asks for a file, one that waits fails, and a made one is still downloaded', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Switch', { requirements: '# Requirements\n\nx\n' })
    const documentId = spec.docs.requirements!
    const { id } = (await made(P.owner, await ofDocument(P.owner, documentId))).file
    const waits = fileOf(await ofDocument(P.owner, documentId))
    await switched(false)
    try {
      for (const answer of [await ofDocument(P.owner, documentId), await ofSet(P.owner, project.id, { specId: spec.id }), await putTemplate(P.owner, templateFile())]) {
        expect([answer.status, answer.body.error.code]).toEqual([403, 'feature_disabled'])
      }
      expect(await runJobs(MAKE_JOB)).toEqual([null])
      expect((await get(P.owner, waits.id)).body).toMatchObject({ status: 'failed', failure: 'failed' })
      expect((await download(P.owner, id)).status).toBe(302)
      expect((await w.call(P.owner, 'DELETE', `${org()}/word-template`)).status).toBe(204)
    } finally {
      await switched(true)
    }
  })

  test('after seven days the file is gone, and the sweep deletes its row', async () => {
    const project = await newProject()
    const spec = await newSpec(project.id, 'Old', { requirements: '# Requirements\n\nx\n' })
    const { file } = await made(P.owner, await ofDocument(P.owner, spec.docs.requirements!))
    expect(Date.parse(file.expiresAt) - Date.parse(file.createdAt)).toBe(DOCUMENT_FILE_LIMITS.keptDays * DAY)
    await w.t.admin`update spec_document_files set expires_at = ${new Date(w.clock.now)} where id = ${file.id}`
    const fresh = fileOf(await ofDocument(P.admin, spec.docs.requirements!))
    expect((await get(P.owner, file.id)).status).toBe(404)
    await registry.get(SWEEP_JOB)!.handler({}, { db: w.t.db, log: log.logger, now: () => new Date(w.clock.now) } as unknown as JobContext)
    const left = ((await w.t.admin`select id from spec_document_files where org_id = ${A}`) as { id: string }[]).map((r) => r.id)
    expect(left).toContain(fresh.id)
    expect(left).not.toContain(file.id)
    await runJobs(MAKE_JOB)
  })
})

const waiting = async (): Promise<number> => ((await w.t.admin`select count(*)::int as n from jobs where kind = ${MAKE_JOB} and status in ('queued', 'failed')`)[0] as { n: number }).n

const switched = async (on: boolean) => {
  await changeFlag(w.t.db, 'specs.document_files', () => (on ? { enabled: true } : { enabled: true, denyOrgs: [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `SGN-3 test: ${on ? 'on' : 'off'}` })
  await w.deps.flags.refresh()
}

/** `w.call` sends JSON; a template is the file itself. */
async function putTemplate(who: Person | null, file: Uint8Array, query = 'name=house.dotx', contentType = DOCX_CONTENT_TYPE): Promise<{ status: number; body: any }> {
  const res = await w.fetch(`${BASE}${org()}/word-template?${query}`, { method: 'PUT', headers: { ...(who ? authHeaders(who, new URL(BASE).origin) : { origin: new URL(BASE).origin }), 'content-type': contentType }, body: file })
  return { status: res.status, body: await res.json() }
}
const readTemplateOf = async (who: Person) => ((await w.call(who, 'GET', `${org()}/word-template`)).body as WordTemplateAnswer).template

describe("the organisation's Word template", () => {
  test('owners and admins change it, every member sees it, and files take its styles, page, header and footer over', async () => {
    const file = templateFile({
      header: `${picture('rId1')}${line('{{title}} · {{version}}')}`,
      footer: line('House of Ledgers, {{project}}', 'Fuzeile'),
      relationships: [['rId1', 'image', 'media/logo.png']],
      parts: { 'word/media/logo.png': PIXEL },
      body: line('Text of the template itself', 'Standard'),
    })
    expect(await readTemplateOf(P.viewer)).toBeNull()
    for (const who of [P.editor, P.viewer]) expect((await putTemplate(who, file)).status).toBe(403)
    expect((await putTemplate(P.outsider, file)).status).toBe(404)
    expect((await putTemplate(null, file)).status).toBe(401)
    const put = await putTemplate(P.admin, file)
    expect(put.status).toBe(200)
    expect((put.body as WordTemplateAnswer).template).toMatchObject({ name: 'house.dotx', updatedBy: P.admin.userId, found: { styles: 6, header: true, footer: true, pictures: 1 } })
    expect(await readTemplateOf(P.viewer)).toEqual((put.body as WordTemplateAnswer).template)

    const project = await newProject()
    const spec = await newSpec(project.id, 'Styled', { requirements: '# Requirements\n\n## Requirement 1: Pay\n\nx\n' })
    const { word } = await made(P.viewer, await ofDocument(P.viewer, spec.docs.requirements!))
    expect(word.xml('word/document.xml')).toContain('<w:pStyle w:val="berschrift1"/>')
    expect(word.xml('word/document.xml')).toContain('w:w="12240"')
    expect(word.xml('word/styles.xml')).toContain('AA0000')
    const header = word.names.find((name) => /^word\/[^/]*header[^/]*\.xml$/.test(name) && word.xml(name).includes('Styled'))!
    expect(word.xml(header)).toMatch(/Styled: Requirements.*Version \d/s)
    expect(word.names.some((name) => name.startsWith('word/media/template1'))).toBe(true)
    expect(word.text).not.toContain('Text of the template itself')
    // a PDF has its page, header and footer
    const pdf = await pdfFile((await finished(P.viewer, await pdfOf(P.viewer, spec.docs.requirements!))).bytes)
    expect(Math.round(pdf.pages[0]!.width)).toBe(612)
    expect(pdf.pages.every((p) => /Styled: Requirements · Version \d/.test(p.outside) && p.outside.includes('House of Ledgers, Ledger'))).toBe(true)
    expect(pdf.text).not.toContain('Text of the template itself')

    // the stored copy has nothing of the upload's own text, and the one before it goes when it is replaced
    const stored = async () => (await w.t.admin`select id, state from objects where org_id = ${A} and class = 'word_template' order by created_at`) as unknown as { id: string; state: string }[]
    const [first] = await stored()
    const copy = unzipSync(new Uint8Array(await new Response(await w.deps.objects.read(A, first!.id)).arrayBuffer()))
    expect(strFromU8(copy['word/document.xml']!)).not.toContain('Text of the template')
    expect((await putTemplate(P.owner, templateFile({ styles: [] }), 'name=plain.docx')).status).toBe(200)
    expect((await stored()).map((o) => o.state)).toEqual(['deleting', 'ready'])
    const plain = await made(P.viewer, await ofDocument(P.viewer, spec.docs.requirements!))
    expect(plain.word.xml('word/styles.xml')).not.toContain('AA0000')

    expect((await w.call(P.editor, 'DELETE', `${org()}/word-template`)).status).toBe(403)
    expect((await w.call(P.owner, 'DELETE', `${org()}/word-template`)).status).toBe(204)
    expect(await readTemplateOf(P.viewer)).toBeNull()
    expect((await stored()).map((o) => o.state)).toEqual(['deleting', 'deleting'])
    const actions = (await w.t.admin`select action from audit_events where org_id = ${A} and action like 'specs.word_template%' order by occurred_at, id`) as { action: string }[]
    expect(actions.map((r) => r.action)).toEqual(['specs.word_template.changed', 'specs.word_template.changed', 'specs.word_template.removed'])
  })

  test('a file that is no Word file, has macros or is damaged is refused with the reason, and changes nothing', async () => {
    expect((await putTemplate(P.owner, templateFile())).status).toBe(200)
    const before = await readTemplateOf(P.owner)
    const refused = async (file: Uint8Array) => {
      const answer = await putTemplate(P.owner, file, 'name=other.dotx')
      return [answer.status, answer.body.error?.code, answer.body.error?.details?.reason]
    }
    expect(await refused(new TextEncoder().encode('%PDF-1.7'))).toEqual([422, 'word_template_refused', 'not_word'])
    expect(await refused(zipSync({ 'a.txt': new Uint8Array(3) }))).toEqual([422, 'word_template_refused', 'not_word'])
    expect(await refused(templateFile({ parts: { 'word/vbaProject.bin': new Uint8Array(9) } }))).toEqual([422, 'word_template_refused', 'macros'])
    expect(await refused(templateFile({ parts: { 'word/document.xml': new TextEncoder().encode('not XML') } }))).toEqual([422, 'word_template_refused', 'unreadable'])
    expect((await putTemplate(P.owner, new Uint8Array(4), 'name=a.pdf', 'application/pdf')).status).toBe(415)
    expect((await putTemplate(P.owner, templateFile(), '')).status).toBe(400)
    expect(await readTemplateOf(P.owner)).toEqual(before)
    expect((await w.call(P.owner, 'DELETE', `${org()}/word-template`)).status).toBe(204)
  })
})

describe('where the code does something else today (QAL-2)', () => {
  let repository = ''
  let numbers = 0
  const REQUIREMENTS = '# Requirements\n\n## Requirement 1: Reminders\n\n**User Story:** As a clerk, I want reminders, so that people pay.\n\n### Acceptance Criteria\n\n1. WHEN a bill is 21 days late THE SYSTEM SHALL send a reminder\n2. WHEN a bill is 60 days late THE SYSTEM SHALL end the policy\n'
  const RULES = '# Dues\n\nWhen people pay.\n\n## Behaviour and rules\n\n- REQ-DUE-001: A bill is due after 30 days.\n- REQ-DUE-002: A policy that was unpaid for 28 days ends.\n'

  /** A project with a repository, a spec and a feature. */
  async function dues() {
    const project = await newProject()
    if (!repository) {
      const installation = Bun.randomUUIDv7()
      const id = Bun.randomUUIDv7()
      await w.t.admin`
        insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
        values (${installation}, ${A}, 'github', '4242', 'acme', 'organization', 'selected', ${{ contents: 'write', metadata: 'read' }}::jsonb, ${P.owner.userId}, now(), now())`
      await w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        values (${id}, ${A}, ${installation}, 'github', '64000', 'acme/dues', 'main', true, 'https://github.example/acme/dues', 'https://github.example/acme/dues.git', now())`
      repository = id
    }
    await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, specs_root, steering_root, created_at, updated_at) values (${Bun.randomUUIDv7()}, ${A}, ${project.id}, ${repository}, '.nexgile/specs', '.nexgile/steering', now(), now())`
    const spec = await newSpec(project.id, 'Reminders', { requirements: REQUIREMENTS })
    const feature = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), project.id, { kind: 'feature', name: 'dues', title: 'Dues', markdown: RULES }), { userId: P.owner.userId })
    return { project, spec, requirements: spec.docs.requirements!, feature: feature.id }
  }
  const difference = async (projectId: string, state: 'open' | 'code_wrong', at: { documentId: string; anchor: string; value: string }, does: string) => {
    const id = Bun.randomUUIDv7()
    const now = new Date(w.clock.now)
    await w.t.admin`
      insert into drift_differences (id, org_id, project_id, number, question, state, before_merge, sides, since, decided_at, created_at, updated_at)
      values (${id}, ${A}, ${projectId}, ${++numbers}, 'How long?', ${state}, false, '{requirement,code}', ${now}, ${state === 'code_wrong' ? now : null}, ${now}, ${now})`
    await w.t.admin`insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, says, value) values (${A}, ${projectId}, ${id}, 1, 'requirement', ${at.documentId}, ${at.anchor}, ${at.value}, ${at.value})`
    await w.t.admin`insert into drift_difference_places (org_id, project_id, difference_id, position, kind, repository_id, commit_sha, path, line_from, line_to, says, value) values (${A}, ${projectId}, ${id}, 2, 'code', ${repository}, ${'c'.repeat(40)}, 'src/due.ts', 3, 3, ${does}, ${does})`
    return numbers
  }
  const flat = (text: string) => text.replace(/\s+/g, ' ')
  const follows = (text: string, ...words: string[]) => {
    const at = words.map((x) => flat(text).indexOf(x))
    expect([at, at.includes(-1) && flat(text)]).toEqual([at.toSorted((a, b) => a - b), false])
  }

  test('stands below each such place, under the title and as a list at the end, of a document and of a set, in Word and in a PDF; not when it is not asked for', async () => {
    const { project, spec, requirements, feature } = await dues()
    // nothing is known: the file has nothing of it
    const none = await made(P.viewer, await ofDocument(P.viewer, requirements, ['code_today']))
    expect(none.file.include).toEqual(['code_today'])
    expect(flat(none.word.text)).not.toMatch(/something else|Careful/)

    const open = await difference(project.id, 'open', { documentId: requirements, anchor: '1.1', value: '21 days' }, '14 days')
    const wrong = await difference(project.id, 'code_wrong', { documentId: feature, anchor: 'REQ-DUE-002', value: '28 days' }, 'more than 45 days')
    const [first, second] = [
      `The code does something else today: “14 days”. Nobody has decided yet which of the two is right (difference ${open} on the page “Code and documents”).`,
      `The code does something else today: “more than 45 days”. A person decided that the code is wrong (difference ${wrong} on the page “Code and documents”).`,
    ]
    const { word } = await made(P.viewer, await ofDocument(P.viewer, requirements, ['code_today']))
    follows(word.text, '1 place in this file says something else than the code does today.', 'WHEN a bill is 21 days late', `Careful: ${first}`, 'WHEN a bill is 60 days late')
    const list = flat(word.text).slice(flat(word.text).lastIndexOf('Where the code does something else today'))
    expect(list).toContain('1.1 WHEN a bill is 21 days late THE SYSTEM SHALL send a reminder')
    expect(list).toContain(first)
    expect(list).not.toContain('60 days')

    const pdf = await pdfFile((await finished(P.viewer, await pdfOf(P.viewer, feature, ['code_today']))).bytes)
    follows(pdf.text, '1 place in this file says something else than the code does today.', 'REQ-DUE-001: A bill is due', 'REQ-DUE-002: A policy that was unpaid for 28 days ends.', `Careful: ${second}`)
    // the contents name the list
    expect(flat(pdf.pages[0]!.text)).toContain('Where the code does something else today')

    const set = await made(P.viewer, await ofSet(P.viewer, project.id, { module: 'complete' }, ['code_today']))
    expect(flat(set.word.text)).toContain('2 places in this file say something else than the code does today.')
    for (const words of [`Careful: ${first}`, `Careful: ${second}`]) expect(flat(set.word.text)).toContain(words)
    const ofSpec = await made(P.viewer, await ofSet(P.viewer, project.id, { specId: spec.id }, ['code_today']))
    expect(flat(ofSpec.word.text)).toContain('1 place in this file')

    // the text alone, as before
    expect(flat((await made(P.viewer, await ofDocument(P.viewer, feature))).word.text)).not.toMatch(/something else|Careful/)
  })

  test('with comments and suggestions it stands at the same places, also below words that somebody wants to add to', async () => {
    const { project, requirements } = await dues()
    await difference(project.id, 'open', { documentId: requirements, anchor: '1.2', value: '60 days' }, '90 days')
    await createThread(commentsEnv(w.deps), { userId: P.editor.userId, source: 'person' }, A, requirements, { anchor: { type: 'quote', quote: { exact: 'end the policy' } }, body: 'Who says so?' })
    expect((await w.call(P.owner, 'POST', `${org()}/documents/${requirements}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'send a reminder' } }, text: 'send two reminders' })).status).toBe(201)
    for (const include of [['code_today', 'comments'], ['code_today', 'comments', 'suggestions']] as DocumentFilePart[][]) {
      const { word } = await made(P.viewer, await ofDocument(P.viewer, requirements, include))
      follows(word.text, 'WHEN a bill is 21 days late', 'WHEN a bill is 60 days late', 'Careful: The code does something else today: “90 days”.')
      expect(word.comments.map((x) => x.on)).toEqual(['end the policy'])
      expect(word.inserted).toEqual(include.includes('suggestions') ? ['send two reminders'] : [])
    }
  })

  test('who was only shared the document hears nothing of it; and who may not open the code hears that it does something else, and not what', async () => {
    const { project, requirements } = await dues()
    await difference(project.id, 'open', { documentId: requirements, anchor: '1.1', value: '21 days' }, '14 days')
    await w.t.admin`delete from spec_project_members where project_id = ${project.id} and user_id = ${P.viewer.userId}`
    await w.t.db.withOrg(A, (tx) => putShare(tx, sctx, actor(), requirements, P.viewer.userId, 'viewer'), { userId: P.owner.userId })
    expect(flat((await made(P.viewer, await ofDocument(P.viewer, requirements, ['code_today']))).word.text)).not.toMatch(/something else|Careful|14 days/)

    await w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${A}, true) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      const { word } = await made(P.owner, await ofDocument(P.owner, requirements, ['code_today']))
      expect(flat(word.text)).toContain('Careful: The code does something else today. Nobody has decided yet')
      expect(word.text).not.toContain('14 days')
    } finally {
      await w.t.admin`delete from org_git_settings where org_id = ${A}`
    }
  })
})
