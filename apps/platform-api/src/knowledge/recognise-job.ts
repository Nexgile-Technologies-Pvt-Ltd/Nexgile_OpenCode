/**
 * Reading the scanned pages of knowledge files in the background (DRD-5.2, `knowledge.recognise` `{ fileId, version }`).
 * The ingest job makes such a file `ready` at once, with the warning that it has no text or too little of it, and queues
 * this job when pages wait (`knowledge_pages`, file-pages.ts). There is no new version.
 *
 * - **One run** reads pages for RECOGNISE_RUN_MS, one after the other (`KnowledgeExtractor.recognise`), and queues the
 *   next one while pages are left, so several files take turns. Each page is stored as soon as it is read: a run that was
 *   stopped is followed by one that goes on with the next page. A worker does one run at a time and takes it after every
 *   other job that is due; it needs no conversion place, so an upload never waits for a scan.
 * - **The text** is put together from the pages every INDEX_EVERY_MS and at the end of a run, and replaces the file's chunks
 *   and its reading notes. A file that changed meanwhile (a new version, a delete, a decision about its personal data)
 *   ends the job; its new version has pages of its own.
 * - **Secrets**: a page that holds one refuses the file, as the ingest job does.
 * - **Personal data** (DSI-6): a kind the policy refuses refuses the file at that page. One it asks about lets the job
 *   read on without adding to the text, so that a person is asked once, with everything that was found, when the last page
 *   was read: the file is `held`. In a version that people have used for longer than HOLD_WITHIN_MS it is `listed`
 *   instead, because a held file is not readable and goes after 7 days.
 * - **What says nothing about the file** (the extract service does not answer) is tried INGEST_MAX_ATTEMPTS times; then the
 *   pages go on waiting. `knowledge.recognise_due`, every 10 minutes, queues the job for files whose pages wait and that
 *   have none: after an outage, and for scans that came while the kill switch `specs.knowledge_scans` was off.
 *
 * Logs hold ids, counts and codes, never a file's name or text.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { findPersonalData, type PersonalDataFinding } from '@nexgile/shared/personal-data'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import type { Counter, Histogram } from '../observability/metrics.ts'
import { chunkMarkdown } from './chunker.ts'
import type { KnowledgeConfig } from './config.ts'
import { ExtractError } from './extractor.ts'
import { recognisedText, reportOfPages, textOfPages } from './file-pages.ts'
import { checkImage, imageText, readAll, replaceChunks, type CheckedImage, type IngestDeps } from './ingest.ts'
import { isKnowledgeImageType } from './limits.ts'
import { failWaiting, pagesOf, savePageRead } from './page-store.ts'
import { countsOf, judgePersonalData, lookedFor, parseDecision, personalDataOn, personalDataPolicy, type PersonalDataVerdict } from './personal-data/policy.ts'
import { listFound, refuseVersion, setPersonalData } from './personal-data/store.ts'
import { confirmedDescriptions, parseStoredPictures } from './pictures/store.ts'
import { describePages } from './pictures/text.ts'
import { enqueueRecognise, INGEST_MAX_ATTEMPTS, RECOGNISE_JOB } from './queue.ts'
import { parseReadingReport } from './reading-report.ts'
import { HARD_TO_READ_BELOW, PAGES_PER_REQUEST, type PageResult, type RecognisedPage } from './recognise/pages.ts'
import { refuseForSecret } from './refuse.ts'
import { replaceReadingReport } from './report-store.ts'

/** A run starts no further page after this long; the next run goes on. */
export const RECOGNISE_RUN_MS = 60_000
/** While pages are read, what is there becomes searchable this often. */
export const INDEX_EVERY_MS = 10_000
/** A version older than this is not taken away from its readers for personal data that only now can be seen. */
export const HOLD_WITHIN_MS = 24 * 60 * 60_000
export const RECOGNISE_DUE_JOB = 'knowledge.recognise_due'
export const RECOGNISE_DUE_EVERY_SECONDS = 600
/** Files one query of `knowledge.recognise_due` finds. */
export const DUE_BATCH = 200
/** An image has text when it could be read well, or when at least this many words were made out in it: a photo has specks that look like letters. */
const IMAGE_WORDS = 5

export interface RecogniseDeps extends Pick<IngestDeps, 'extractor' | 'enabled' | 'scans' | 'auditSink'> {
  objects: Pick<IngestDeps['objects'], 'read' | 'delete' | 'purge'>
  config: Pick<KnowledgeConfig, 'fileMaxBytes' | 'extractMaxChars'>
  metrics?: {
    /** `knowledge_recognised_pages_total{result}`. */
    pages: Pick<Counter, 'inc'>
    /** `knowledge_recognise_page_seconds`. */
    seconds: Pick<Histogram, 'observe'>
  }
}

/** `read`: every page was; `continues`: the next run goes on; `waiting`: for the kill switch or the extract service. */
export type RecogniseOutcome = 'read' | 'continues' | 'waiting' | 'held' | 'refused' | 'skipped'

interface FileNow {
  projectId: string | null
  name: string
  description: string | null
  objectId: string
  contentType: string
  uploadedAt: Date
  /** The version's pictures (DRD-8). */
  pictures: unknown
  report: unknown
  personalData: string | null
  personalDataDecision: unknown
  personalDataAsk: boolean
}

/** The file while the version is its text: `ready`, the current one, and no note of the editor. `lock`: until the transaction ends. */
async function fileNow(tx: OrgTx, at: { fileId: string; version: number }, opts: { lock: boolean }): Promise<FileNow | null> {
  if (opts.lock) await tx.named('knowledge.recognise.lock')`select 1 from knowledge_files where id = ${at.fileId} and org_id = ${tx.orgId} for update`
  const [row] = await tx.named('knowledge.recognise.file')<FileNow>`
    select f.project_id as "projectId", f.name, f.description, v.object_id as "objectId", v.content_type as "contentType", v.uploaded_at as "uploadedAt", v.pictures,
      v.reading_report as report, v.personal_data as "personalData", v.personal_data_decision as "personalDataDecision", v.personal_data_ask as "personalDataAsk"
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
    where f.id = ${at.fileId} and f.org_id = ${tx.orgId} and f.status = 'ready' and f.current_version = ${at.version} and f.document_id is null and v.object_id is not null`
  return row ?? null
}

/** What the policy says of personal data in recognised text; null while nothing is looked for. */
async function verdictOf(tx: OrgTx, file: FileNow, found: readonly PersonalDataFinding[]): Promise<PersonalDataVerdict | null> {
  if (!personalDataOn(tx.orgId)) return null
  return judgePersonalData(await personalDataPolicy(tx), found, { person: file.personalDataAsk, decision: parseDecision(file.personalDataDecision) })
}

function parsePayload(payload: Record<string, unknown>): { fileId: string; version: number } {
  const { fileId, version } = payload
  if (typeof fileId !== 'string' || typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new TypeError(`${RECOGNISE_JOB}: payload needs fileId and version`)
  return { fileId, version }
}

/** What is kept of a page: of an image only what is text for certain. */
function kept(result: RecognisedPage, isImage: boolean): RecognisedPage {
  const words = result.text.match(/\p{L}{3,}/gu)?.length ?? 0
  return isImage && result.confidence < HARD_TO_READ_BELOW && words < IMAGE_WORDS ? { ...result, text: '' } : result
}

type RecogniseContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'attempt' | 'maxAttempts' | 'now'>

export function createRecogniseHandler(deps: RecogniseDeps | (() => RecogniseDeps), options: { runMs?: number; indexMs?: number } = {}) {
  const get = typeof deps === 'function' ? deps : () => deps
  const runMs = options.runMs ?? RECOGNISE_RUN_MS
  const indexMs = options.indexMs ?? INDEX_EVERY_MS

  return async function recognise(payload: Record<string, unknown>, ctx: RecogniseContext): Promise<RecogniseOutcome> {
    const d = get()
    if (!ctx.orgId) throw new TypeError(`${RECOGNISE_JOB}: the job has no organisation`)
    const orgId = ctx.orgId
    const at = parsePayload(payload)
    const fields = { file_id: at.fileId, version: at.version }
    if (!d.enabled(orgId) || !d.scans?.enabled(orgId)) return 'waiting'

    const start = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const file = await fileNow(tx, at, { lock: false })
        const pages = file ? await pagesOf(tx, at) : []
        if (!file || pages.length === 0) return null
        const verdict = await verdictOf(tx, file, findPersonalData(recognisedText(pages)))
        return { file, waiting: pages.filter((p) => p.state === 'waiting').map((p) => p.page), asks: verdict !== null && verdict.do !== 'store' }
      },
      { name: 'knowledge.recognise.load' },
    )
    if (!start) {
      ctx.log.debug('Text recognition skipped', { event: 'knowledge.recognise_skipped', ...fields })
      return 'skipped'
    }
    const { file, waiting } = start
    const isOld = ctx.now().getTime() - file.uploadedAt.getTime() > HOLD_WITHIN_MS
    /** Personal data that a person is asked about when every page was read; until then no text is added. */
    let asks = start.asks && !isOld
    const counts = { read: 0, unsure: 0, empty: 0, failed: 0 }
    const started = performance.now()

    let outcome: RecogniseOutcome
    try {
      const bytes = await readAll(await d.objects.read(orgId, file.objectId), d.config.fileMaxBytes)
      const image = isKnowledgeImageType(file.contentType) ? checkImage(bytes, file.contentType) : null
      outcome = (await readWaiting(bytes, image)) ?? (await index(image, true))
    } catch (err) {
      ctx.signal.throwIfAborted()
      if (err instanceof ExtractError) {
        // the file cannot be opened: none of its pages will ever be read
        ctx.log.warn('The scanned pages of a knowledge file cannot be read', { event: 'knowledge.recognise_failed', ...fields, reason: err.reason, pages: waiting.length })
        await ctx.db.withOrg(orgId, (tx) => failWaiting(tx, at), { name: 'knowledge.recognise.fail' })
        d.metrics?.pages.inc({ result: 'failed' }, waiting.length)
        outcome = await index(null, true)
      } else {
        if (ctx.attempt < Math.min(ctx.maxAttempts, INGEST_MAX_ATTEMPTS)) throw err
        ctx.log.warn('Text recognition gave up for now', { event: 'knowledge.recognise_gave_up', ...fields, error: err instanceof Error ? err.name : 'error' })
        outcome = 'waiting'
      }
    }
    ctx.log.info('Scanned pages of a knowledge file read', { event: 'knowledge.recognised', ...fields, status: outcome, ...counts, duration_ms: Math.round(performance.now() - started) })
    return outcome

    /** Reads until every page has a result or the time is over; answers how the job ends when a page ends it. */
    async function readWaiting(bytes: Uint8Array, image: CheckedImage | null): Promise<RecogniseOutcome | null> {
      let [before, indexedAt] = [performance.now(), performance.now()]
      for (let from = 0; from < waiting.length; from += PAGES_PER_REQUEST) {
        for await (const result of d.extractor.recognise(bytes, file.contentType, waiting.slice(from, from + PAGES_PER_REQUEST), { signal: ctx.signal })) {
          const stopped = await store(result, image !== null)
          if (stopped) return stopped
          d.metrics?.seconds.observe({}, (performance.now() - before) / 1000)
          if (performance.now() - started >= runMs) return null
          if (performance.now() - indexedAt >= indexMs && !asks) {
            const ended = await index(image, false)
            if (ended !== 'continues' && ended !== 'read') return ended
            indexedAt = performance.now()
          }
          before = performance.now()
        }
      }
      return null
    }

    /** Keeps one page; answers how the job ends when that page ends it. */
    async function store(result: PageResult, isImage: boolean): Promise<'refused' | 'skipped' | null> {
      const page = 'failed' in result ? null : kept(result, isImage)
      let purge: string | null = null
      const ended = await ctx.db.withOrg(
        orgId,
        async (tx) => {
          const now = await fileNow(tx, at, { lock: true })
          if (!now) return 'skipped'
          if (page) {
            const secret = findSecretsInContent(page.text)[0]
            if (secret) {
              await refuseForSecret(tx, d.auditSink, at, { rule: secret.rule, line: secret.line ?? 0, ...(isImage ? {} : { page: page.page }) }, RECOGNISE_JOB)
              ctx.log.info('Knowledge file refused by the secret check', { event: 'knowledge.recognise_refused', ...fields, rule: secret.rule, page: page.page })
              return 'refused'
            }
            const found = findPersonalData(page.text)
            const verdict = await verdictOf(tx, now, found)
            if (verdict && verdict.do !== 'store' && !isOld) {
              if (verdict.do !== 'hold') {
                purge = await refuseFor(tx, found)
                return 'refused'
              }
              asks = true
            }
          }
          await savePageRead(tx, at, result.page, page, d.config.extractMaxChars)
          return null
        },
        { name: 'knowledge.recognise.page' },
      )
      if (purge) await d.objects.purge(orgId, purge)
      if (ended) return ended
      const became = !page ? 'failed' : page.text === '' ? 'empty' : page.confidence < HARD_TO_READ_BELOW ? 'unsure' : 'read'
      counts[became] += 1
      d.metrics?.pages.inc({ result: became })
      return null
    }

    /** The policy refuses what was read, or nobody is there to ask: the file is refused, and its bytes go. Answers its object. */
    async function refuseFor(tx: OrgTx, found: readonly PersonalDataFinding[]): Promise<string | null> {
      const object = await refuseVersion(tx, d.objects, at, found)
      await recordFound(tx, 'refused', found)
      return object
    }

    async function recordFound(tx: OrgTx, state: 'held' | 'refused', found: readonly PersonalDataFinding[]): Promise<void> {
      await d.auditSink?.record(
        { action: 'specs.knowledge.personal_data_found', orgId, actor: { type: 'system', id: RECOGNISE_JOB }, target: { type: 'knowledge_file', id: at.fileId }, outcome: 'success', details: { version: at.version, state, found: countsOf(found) } },
        tx,
      )
    }

    /** Puts the file's text together from its pages; at the end of a run also queues the next one. When every page was read, the personal data in all of it is settled first. */
    async function index(image: CheckedImage | null, endOfRun: boolean): Promise<RecogniseOutcome> {
      let purge: string | null = null
      const outcome = await ctx.db.withOrg(
        orgId,
        async (tx): Promise<RecogniseOutcome> => {
          const now = await fileNow(tx, at, { lock: true })
          if (!now) return 'skipped'
          const pages = await pagesOf(tx, at)
          const isImage = isKnowledgeImageType(now.contentType)
          const shown = isImage ? pages : describePages(pages, parseStoredPictures(now.pictures), await confirmedDescriptions(tx, at.fileId))
          const own = isImage ? (image ? imageText(image, now.name, now.description) : null) : shown.map((p) => p.text).join('')
          const text = own === null ? null : textOfPages(own, now.contentType, shown)
          const left = pages.some((p) => p.state === 'waiting')
          if (!left) {
            const settled = await settle(tx, now, recognisedText(pages), isImage ? '' : (text ?? ''))
            if (settled.do === 'refuse') purge = await refuseFor(tx, settled.found)
            if (settled.do !== 'store') return settled.do === 'refuse' ? 'refused' : 'held'
          }
          if (!left || !asks) {
            if (text !== null) await replaceChunks(tx, { ...at, projectId: now.projectId, chunks: chunkMarkdown(text) })
            await replaceReadingReport(tx, { ...at, report: reportOfPages(parseReadingReport(now.report), now.contentType, shown) })
          }
          if (left && endOfRun) await enqueueRecognise(tx, at)
          return left ? 'continues' : 'read'
        },
        { name: 'knowledge.recognise.index' },
      )
      if (purge) await d.objects.purge(orgId, purge)
      return outcome
    }

    /** DSI-6: whether the file goes on as it is, waits for a person's decision (written here), or is refused. `whole` is '' for an image, whose own words are not looked at. */
    async function settle(tx: OrgTx, now: FileNow, recognised: string, whole: string): Promise<{ do: 'store' | 'hold' | 'refuse'; found: PersonalDataFinding[] }> {
      if (!personalDataOn(orgId)) return { do: 'store', found: [] }
      const policy = await personalDataPolicy(tx)
      if (lookedFor(policy, findPersonalData(recognised)).length === 0) {
        if (whole === '' && now.personalData === null) await setPersonalData(tx, at, { state: 'clear', found: [] })
        return { do: 'store', found: [] }
      }
      const found = lookedFor(policy, findPersonalData(whole || recognised))
      const verdict = judgePersonalData(policy, found, { person: now.personalDataAsk, decision: parseDecision(now.personalDataDecision) })
      if (verdict.do === 'store') return { do: 'store', found }
      if (isOld) {
        await listFound(tx, d.auditSink, at, found, RECOGNISE_JOB)
        return { do: 'store', found }
      }
      if (verdict.do !== 'hold') return { do: 'refuse', found }
      await tx.named('knowledge.chunks.delete')`delete from knowledge_chunks where file_id = ${at.fileId} and org_id = ${orgId}`
      await tx.named('knowledge.recognise.held')`update knowledge_files set status = 'held', updated_at = now() where id = ${at.fileId} and org_id = ${orgId}`
      await setPersonalData(tx, at, { state: 'held', found, decision: null, by: null })
      await recordFound(tx, 'held', found)
      return { do: 'hold', found }
    }
  }
}

interface Due {
  orgId: string
  fileId: string
  version: number
}

/** Queues the job for files whose pages wait and that have none; answers how many. */
export async function queueWaiting(deps: Pick<RecogniseDeps, 'enabled' | 'scans'>, ctx: Pick<JobContext, 'db' | 'log' | 'signal'>, batch = DUE_BATCH): Promise<number> {
  let queued = 0
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    ctx.signal.throwIfAborted()
    const due = await waitingFiles(ctx.db, after, batch)
    for (const { orgId, fileId, version } of due) {
      after = fileId
      if (!deps.enabled(orgId) || !deps.scans?.enabled(orgId)) continue
      await ctx.db.withOrg(orgId, (tx) => enqueueRecognise(tx, { fileId, version }), { name: 'knowledge.recognise.due' })
      queued++
    }
    if (due.length < batch) break
  }
  if (queued > 0) ctx.log.info('Scanned pages that waited are read now', { event: 'knowledge.recognise_due', files: queued })
  return queued
}

const waitingFiles = (db: Db, after: string, limit: number): Promise<Due[]> =>
  db.system(
    'knowledge.recognise_due',
    (tx) => tx.named('knowledge.recognise.due')<Due>`
      select f.org_id as "orgId", f.id as "fileId", f.current_version as version
      from (select distinct file_id, version from knowledge_pages where state = 'waiting' and file_id > ${after}::uuid) p
      join knowledge_files f on f.id = p.file_id and f.current_version = p.version and f.status = 'ready' and f.document_id is null
      where not exists (
        select 1 from jobs j where j.org_id = f.org_id and j.kind = ${RECOGNISE_JOB} and j.status in ('queued', 'running', 'failed') and j.payload ->> 'fileId' = f.id::text)
      order by f.id limit ${limit}`,
    { name: 'knowledge.recognise.due' },
  )

/** Registers both jobs with the worker, which does one `knowledge.recognise` at a time, after everything else that is due. */
export function registerRecogniseJobs(registry: JobRegistry, deps: RecogniseDeps | (() => RecogniseDeps)): void {
  const recognise = createRecogniseHandler(deps)
  registry.register(RECOGNISE_JOB, {
    samplePayload: { fileId: '0195d8a4-6c1e-7a00-8000-000000000001', version: 1 },
    maxAttempts: INGEST_MAX_ATTEMPTS,
    places: { most: () => 1 },
    async handler(payload, ctx) {
      await recognise(payload, ctx)
    },
  })
  registry.register(RECOGNISE_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: RECOGNISE_DUE_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      await queueWaiting(typeof deps === 'function' ? deps() : deps, ctx)
    },
  })
}
