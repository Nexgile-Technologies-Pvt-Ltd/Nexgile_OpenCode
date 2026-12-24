/**
 * What a person makes of the text of a scanned page (DRD-5.3): the pages with what was read on them, a correction, and
 * the job that puts it into the file's text.
 *
 * - A correction stands in place of what was read, which stays beside it (`text: null` takes the correction back). Any
 *   scan can have one, also a page that could not be read or is past the number of pages that is read.
 * - It names the version and the page's `revision` it is based on: of two people who correct a page at once, the second
 *   gets 409 `page_corrected` and reads the first one's text before saving again.
 * - The words are checked as a picture's description is (pictures/store.ts): what looks like a credential is refused, a
 *   kind of personal data the policy refuses too, and one it masks is hidden. What it asks about is listed on the file.
 * - `knowledge.page_texts` `{ fileId, version }` then puts the file's text together from its pages again: search finds the
 *   new words within seconds, and there is no new version. A file that is converted again keeps its corrections; a new
 *   version is read anew and says that it does not have them (`corrections_dropped`).
 * - Audit rows, logs and jobs hold ids, numbers and booleans, never the text.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { KNOWLEDGE_PAGE_TEXT_MAX_CHARS, type KnowledgeScan, type KnowledgeScanBody, type KnowledgeScans, type KnowledgeScanText } from '@nexgile/platform-client'
import { findSecretsInContent, NAMED_PASSWORD, namedPasswordLines } from '@nexgile/shared/artifacts/secret-check'
import { findPersonalData } from '@nexgile/shared/personal-data'
import { ApiError } from '../http/errors.ts'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { ExtractError } from './extractor.ts'
import { isUnsure, recognisedText, wordsOf, type KnowledgePage } from './file-pages.ts'
import { changeAuditActor, requireFile, type FileRow } from './files.ts'
import { checkImage, isUnsettled, type IngestDeps } from './ingest.ts'
import { isKnowledgeImageType } from './limits.ts'
import { OriginalAway, readOriginal, type VersionAt } from './originals.ts'
import type { VersionRef } from './page-store.ts'
import { fileNow, pagesNow, storePages, type FileNow, type PagesNow } from './page-text.ts'
import { countsOf, lookedFor, personalDataOn, personalDataPolicy } from './personal-data/policy.ts'
import { listFound } from './personal-data/store.ts'
import { enforceText } from './personal-data/texts.ts'
import type { PictureChange } from './pictures/store.ts'
import { enqueuePageTexts, INGEST_MAX_ATTEMPTS, PAGE_TEXTS_JOB } from './queue.ts'
import { textChanged } from './trust/read.ts'

type ScanRow = KnowledgePage & { revision: number; correctedBy: string | null; correctedAt: Date | null }

const scanJson = (p: KnowledgePage): KnowledgeScan => ({ page: p.page, state: p.state as KnowledgeScan['state'], hardToRead: isUnsure(p), corrected: p.correctedText !== null })

const textJson = (version: number, p: ScanRow): KnowledgeScanText => ({
  version,
  page: scanJson(p),
  text: wordsOf(p),
  readText: p.readText,
  revision: p.revision,
  correctedBy: p.correctedBy,
  correctedAt: p.correctedAt?.toISOString() ?? null,
})

/** A file has scans to show while its text is there to read. */
const hasScans = (file: FileRow) => file.status === 'ready' && file.documentId === null

/** The scanned pages of the file's current version, without their text. */
export async function listScans(tx: OrgTx, fileId: string): Promise<KnowledgeScans> {
  const file = await requireFile(tx, fileId)
  const pages = hasScans(file)
    ? await tx.named('knowledge.scans.list')<KnowledgePage>`
        select page, state, confidence, case when corrected_at is not null then '' end as "correctedText" from knowledge_pages
        where file_id = ${fileId} and version = ${file.currentVersion} and org_id = ${tx.orgId} and state <> 'text' order by page`
    : []
  return { version: file.currentVersion, pages: pages.map(scanJson) }
}

async function scanOf(tx: OrgTx, at: VersionRef, page: number): Promise<ScanRow> {
  const [row] = await tx.named('knowledge.scans.get')<ScanRow>`
    select page, state, text, read_text as "readText", confidence, corrected_text as "correctedText", revision, corrected_by as "correctedBy", corrected_at as "correctedAt"
    from knowledge_pages where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} and page = ${page} and state <> 'text'`
  if (!row) throw new ApiError('not_found')
  return row
}

/** A scanned page of the current version with its text, or 404. */
export async function readScan(tx: OrgTx, fileId: string, page: number): Promise<KnowledgeScanText> {
  const file = await requireFile(tx, fileId)
  if (!hasScans(file)) throw new ApiError('not_found')
  return textJson(file.currentVersion, await scanOf(tx, { fileId, version: file.currentVersion }, page))
}

/**
 * The words as they may be stored. A page is somebody else's text, so a line that says a password next to its name is
 * refused too, as it is hidden when the page is read (`hide-secrets.ts`): else a correction would bring it back.
 */
async function checkedText(tx: OrgTx, text: string): Promise<string> {
  const written = text.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim()
  const found = findSecretsInContent(written)[0]
  const rule = found?.rule ?? (namedPasswordLines(written.split('\n')).length > 0 ? NAMED_PASSWORD.id : undefined)
  if (rule) throw new ApiError('secret_in_page', undefined, { details: { rule } })
  return enforceText(tx, written, KNOWLEDGE_PAGE_TEXT_MAX_CHARS)
}

/** A person writes the page's text, or takes that back. `maxChars`: what a file's text may have in all. */
export async function correctScan(tx: OrgTx, change: PictureChange, fileId: string, page: number, body: KnowledgeScanBody, maxChars: number): Promise<KnowledgeScanText> {
  const file = await requireFile(tx, fileId, { lock: true })
  if (!hasScans(file) || file.currentVersion !== body.version) throw new ApiError('conflict', 'The file changed meanwhile: read its page again.', { details: { reason: 'file_changed' } })
  const at = { fileId, version: file.currentVersion }
  const before = await scanOf(tx, at, page)
  if (before.revision !== body.revision) throw new ApiError('conflict', 'Somebody else corrected this page meanwhile: read their text first.', { details: { reason: 'page_corrected' } })
  const text = body.text === null ? null : await checkedText(tx, body.text)
  if (text === before.correctedText || (before.correctedText === null && text === before.readText)) return textJson(at.version, before)
  const [size] = await tx.named('knowledge.scans.length')<{ chars: number }>`
    select coalesce(sum(char_length(coalesce(corrected_text, read_text, text))), 0)::float8 as chars from knowledge_pages where file_id = ${fileId} and version = ${at.version} and org_id = ${tx.orgId} and page <> ${page}`
  if (text !== null && size!.chars + text.length > maxChars) throw new ApiError('payload_too_large', 'The file would have more text than a file may have.', { details: { maxChars } })
  const { userId, meta } = change.actor
  await tx.named('knowledge.scans.correct')`
    update knowledge_pages set corrected_text = ${text}, corrected_by = ${text === null ? null : userId}, corrected_at = ${text === null ? null : change.now}, revision = revision + 1
    where file_id = ${fileId} and version = ${at.version} and org_id = ${tx.orgId} and page = ${page}`
  await enqueuePageTexts(tx, at)
  await textChanged(tx, fileId)
  await change.audit.record(
    {
      action: 'specs.knowledge.page_corrected',
      orgId: tx.orgId,
      actor: changeAuditActor(change.actor),
      target: { type: 'knowledge_file', id: fileId },
      outcome: 'success',
      details: { project_id: file.projectId, version: at.version, page, taken_back: text === null },
      requestId: meta?.requestId ?? null,
      ip: meta?.ip ?? null,
      userAgent: meta?.userAgent ?? null,
    },
    tx,
  )
  return textJson(at.version, await scanOf(tx, at, page))
}

export type PageTextsDeps = Pick<IngestDeps, 'auditSink' | 'originals'> & { objects: Pick<IngestDeps['objects'], 'read'>; config: Pick<IngestDeps['config'], 'fileMaxBytes'> }

/** What a person wrote may hold personal data the policy asks about, or be without what was found before: the file's list says what there is now. */
async function relist(tx: OrgTx, deps: PageTextsDeps, at: VersionRef, file: FileNow, { pages, text }: PagesNow): Promise<void> {
  // what somebody decided about stays decided
  if (!personalDataOn(tx.orgId) || !(file.personalData === null || file.personalData === 'clear' || file.personalData === 'listed')) return
  const found = lookedFor(await personalDataPolicy(tx), findPersonalData(isKnowledgeImageType(file.contentType) ? recognisedText(pages) : text!))
  if (found.length === 0 && file.personalData !== 'listed') return
  const [stored] = await tx.named('knowledge.scans.found')<{ found: Array<{ kind: string; count: number }> | null }>`
    select personal_data_found as found from knowledge_versions where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
  const words = (list: ReadonlyArray<{ kind: string; count: number }>) => list.map((f) => `${f.kind}:${f.count}`).join()
  if (words(countsOf(found)) !== words(stored?.found ?? [])) await listFound(tx, deps.auditSink, at, found, PAGE_TEXTS_JOB)
}

/** `skipped`: the file or its version is not there any more, or text recognition is still at it and stores the text itself. */
export function createPageTextsHandler(deps: PageTextsDeps | (() => PageTextsDeps)) {
  const get = typeof deps === 'function' ? deps : () => deps

  return async function putTogether(payload: Record<string, unknown>, ctx: Pick<JobContext, 'orgId' | 'db' | 'log'>): Promise<'stored' | 'skipped'> {
    const d = get()
    const { orgId } = ctx
    const { fileId, version } = payload
    if (!orgId || typeof fileId !== 'string' || typeof version !== 'number') throw new TypeError(`${PAGE_TEXTS_JOB}: payload needs fileId and version`)
    const at = { fileId, version }
    const seen = await ctx.db.withOrg(orgId, (tx) => fileNow(tx, at, { lock: false }), { name: 'knowledge.page_texts.load', files: 'platform' })
    // the text of an image begins with its size
    const image = seen && isKnowledgeImageType(seen.contentType) ? await imageOf(d, ctx.db, { orgId, ...at, objectId: seen.objectId }, seen.contentType) : null
    const stored = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const file = await fileNow(tx, at, { lock: true })
        if (!file) return false
        const now = await pagesNow(tx, at, file, image)
        // personal data in what was read so far is asked about after the last page (recognise-job.ts); until then none of it is text
        if (now.pages.some((p) => p.state === 'waiting') && (await isUnsettled(tx, at, recognisedText(now.pages)))) return false
        await storePages(tx, at, file, now)
        await relist(tx, d, at, file, now)
        return true
      },
      { name: 'knowledge.page_texts.store', files: 'platform' },
    )
    ctx.log.info('Corrected pages are in the text of a knowledge file', { event: 'knowledge.page_texts_stored', file_id: fileId, version, stored })
    return stored ? 'stored' : 'skipped'
  }
}

async function imageOf(d: PageTextsDeps, db: Db, at: VersionAt, contentType: string) {
  try {
    return checkImage(await readOriginal(d, db, at, { maxBytes: d.config.fileMaxBytes }), contentType)
  } catch (err) {
    if (err instanceof ExtractError || (err instanceof OriginalAway && (err.problem === 'changed' || err.problem === 'gone'))) return null
    throw err
  }
}

/** Registers `knowledge.page_texts`. */
export function registerPageTextsJob(registry: JobRegistry, deps: PageTextsDeps | (() => PageTextsDeps)): void {
  const putTogether = createPageTextsHandler(deps)
  registry.register(PAGE_TEXTS_JOB, {
    samplePayload: { fileId: '0195d8a4-6c1e-7a00-8000-000000000001', version: 1 },
    maxAttempts: INGEST_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      await putTogether(payload, ctx)
    },
  })
}
