/**
 * The files people ask for (SGN-3): `spec_document_files` rows (migration 0174) and the job that makes each.
 *
 * - `requestFile` writes the row and queues `specs.document_files.make`, whatever the size. The scope is checked at once,
 *   so a limit or a missing document is an answer and not a failed file. At most `unfinishedPerPerson` at a time.
 * - `makeFile` (the job) collects the content with the person's rights as they are then (`collect.ts`), runs the maker
 *   (`run-maker.ts`) and stores the file as an object that lives as long as the row. Only `PLACES` run at once in a
 *   process, because one may take a gigabyte; a job that finds no place queues itself again and gives its slot back.
 *   A large PDF is made in volumes, one after the other, and is a zip of them (`volumes.ts`).
 *   A failure of the content (gone, too large, too slow) is final; any other is tried twice.
 * - `finished` files of a page's set are told to the person, who has long left the page.
 * - Rows go when the file does (`sweepFiles`, daily). A row whose job never ended reads as failed after an hour.
 *
 * The person alone sees a file, and downloads it only while they may still read what it was made from. Making one is
 * recorded (`specs.document_file.made`): ids, counts and sizes, never a title or a text.
 */
import { join } from 'node:path'
import { asReader, createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { DOCUMENT_FILE_LIMITS, DOCX_CONTENT_TYPE, PDF_CONTENT_TYPE, SPEC_ZIP_MEDIA_TYPE, type DocumentFileFailure, type DocumentFilePart, type DocumentFileStatus, type SpecDocumentFile } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import { inPlace } from '../../languages/in-place.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { PersonScopeCheck } from '../agent-jobs/person-scope.ts'
import type { SpecsCheck } from '../authz.ts'
import { collectFile, hasRole, isCutover, isParity, isReport, resolveScope, type CollectEnv, type DocumentFileRequest } from './collect.ts'
import type { DocFileJob, DocFileMade } from '../../doc-files/content.ts'
import { inMakerFolder, MakerFailed, runMaker, type RunMakerOptions } from '../../doc-files/run-maker.ts'
import { collectCutoverFile, cutoverScope } from './cutover.ts'
import { checkParityDownload, collectParityFile, parityScope } from './parity.ts'
import { checkReportDownload, collectReportFile, reportScope } from './report.ts'
import { templateObject } from './template.ts'
import { zipVolumes } from './volumes.ts'
import { translator } from './words.ts'

export const MAKE_JOB = 'specs.document_files.make'
export const SWEEP_JOB = 'specs.document_files.sweep'
export const SWEEP_EVERY_SECONDS = 86_400
export const MAKE_ATTEMPTS = 2
/** Files made at once in one process: each may take a gigabyte of memory (`MAKER_LIMITS`). */
const PLACES = 1
const WAIT_MS = 2_000
/** A file that is not finished after this long never will be: its job is dead. */
const LOST_AFTER_MS = 3_600_000
const DAY_MS = 86_400_000

export const DOCUMENT_FILES_FLAG = 'specs.document_files'

export interface DocumentFilesEnv {
  db: Db
  objects: Pick<ObjectsService, 'read' | 'putFromServer' | 'delete'>
  check: SpecsCheck
  events: SpecsEventContext
  notifier: SpecsNotifier
  publicUrl: string
  now: () => number
  enabled: (orgId: string) => boolean
  personScope: PersonScopeCheck
  decisions: CollectEnv['decisions']
  /** Tests only. */
  maker?: RunMakerOptions
}

interface FileRow {
  id: string
  projectId: string
  request: DocumentFileRequest
  status: DocumentFileStatus
  failure: DocumentFileFailure | null
  objectId: string | null
  fileName: string | null
  sizeBytes: number | null
  documents: number | null
  picturesLeftOut: number | null
  requestedBy: string
  createdAt: Date
  finishedAt: Date | null
  expiresAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", request, status, failure, object_id as "objectId", file_name as "fileName", size_bytes::float8 as "sizeBytes", documents,
  pictures_left_out as "picturesLeftOut", requested_by as "requestedBy", created_at as "createdAt", finished_at as "finishedAt", expires_at as "expiresAt"`

const isLost = (row: Pick<FileRow, 'status' | 'createdAt'>, nowMs: number) => (row.status === 'queued' || row.status === 'working') && nowMs - row.createdAt.getTime() > LOST_AFTER_MS

function fileJson(row: FileRow, nowMs: number): SpecDocumentFile {
  const lost = isLost(row, nowMs)
  return {
    id: row.id,
    projectId: row.projectId,
    format: row.request.format,
    include: row.request.include,
    status: lost ? 'failed' : row.status,
    failure: lost ? 'failed' : row.failure,
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    documents: row.documents,
    picturesLeftOut: row.picturesLeftOut,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt.toISOString(),
  }
}

// ── asking for a file ───────────────────────────────────────────────────────

/** Enqueues only inside the transaction that writes the row. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('specs.document_files.make is enqueued in the transaction of its row only')
    },
  }),
)

/** The project of a live document (the route's resolver found it). */
export async function documentProject(tx: OrgTx, documentId: string): Promise<string> {
  const [row] = await tx.named('specs.document_files.document_project')<{ projectId: string }>`
    select project_id as "projectId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null`
  if (!row) throw new ApiError('not_found')
  return row.projectId
}

/** A new file of `request` for `userId`; the route checked that they may read the project or the document. */
export async function requestFile(tx: OrgTx, env: Pick<DocumentFilesEnv, 'check' | 'now'>, userId: string, projectId: string, request: DocumentFileRequest): Promise<SpecDocumentFile> {
  const include = [...new Set(request.include)].sort() as DocumentFilePart[]
  if (include.includes('approvals') && !(await hasRole(tx, userId, projectId))) throw new ApiError('forbidden', 'The approvals of a spec are for the people of its project.')
  const wanted: DocumentFileRequest = { ...request, include }
  if (isParity(wanted)) wanted.oldRules = (await parityScope(tx, env, userId, projectId, wanted.of)).viewer.old
  else if (isCutover(wanted)) await cutoverScope(tx, env, userId, projectId, wanted.of)
  else if (isReport(wanted)) wanted.closed = (await reportScope(tx, env, userId, projectId, wanted.of)).closed
  else await resolveScope(tx, env.check, userId, projectId, wanted, translator())
  const at = new Date(env.now())
  // one at a time for each person, so the count holds
  await tx.named('specs.document_files.person')`select pg_advisory_xact_lock(hashtextextended(${`specs.document_files:${tx.orgId}:${userId}`}, 0))`
  const [open] = await tx.named('specs.document_files.unfinished')<{ n: number }>`
    select count(*)::int as n from spec_document_files
    where org_id = ${tx.orgId} and requested_by = ${userId} and status in ('queued', 'working') and created_at > ${new Date(at.getTime() - LOST_AFTER_MS)}`
  if (open!.n >= DOCUMENT_FILE_LIMITS.unfinishedPerPerson) {
    throw new ApiError('limit_reached', `${DOCUMENT_FILE_LIMITS.unfinishedPerPerson} of your files are still being made. Wait for one of them first.`, { details: { limit: 'document_files_unfinished', max: DOCUMENT_FILE_LIMITS.unfinishedPerPerson } })
  }
  const id = Bun.randomUUIDv7()
  const { of } = request
  const [row] = await tx.named('specs.document_files.insert')<FileRow>`
    insert into spec_document_files (id, org_id, project_id, document_id, spec_id, request, requested_by, created_at, expires_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${'documentId' in of ? of.documentId : null}, ${'specId' in of ? of.specId : null}, ${wanted as unknown as Record<string, unknown>}::jsonb, ${userId}, ${at},
            ${new Date(at.getTime() + DOCUMENT_FILE_LIMITS.keptDays * DAY_MS)})
    returning ${COLUMNS(tx)}`
  await IN_TX.enqueue({ kind: MAKE_JOB, payload: { orgId: tx.orgId, fileId: id }, maxAttempts: MAKE_ATTEMPTS }, tx)
  return fileJson(row!, at.getTime())
}

async function ownFile(tx: OrgTx, userId: string, fileId: string, nowMs: number): Promise<FileRow> {
  const [row] = await tx.named('specs.document_files.get')<FileRow>`
    select ${COLUMNS(tx)} from spec_document_files where org_id = ${tx.orgId} and id = ${fileId} and requested_by = ${userId} and expires_at > ${new Date(nowMs)}`
  if (!row) throw new ApiError('not_found')
  return row
}

/** A file of `userId`; 404 for anyone else's. */
export const readFile = async (tx: OrgTx, userId: string, fileId: string, nowMs: number): Promise<SpecDocumentFile> => fileJson(await ownFile(tx, userId, fileId, nowMs), nowMs)

/** The object of a finished file, while its person may still read what it was made from (404 otherwise). */
export async function fileToDownload(tx: OrgTx, check: SpecsCheck, userId: string, fileId: string, nowMs: number): Promise<string> {
  const row = await ownFile(tx, userId, fileId, nowMs)
  if (!row.objectId) throw new ApiError('conflict', 'The file is not ready.', { details: { reason: 'object_not_ready' } })
  if (isParity(row.request)) await checkParityDownload(tx, { check, now: () => nowMs }, userId, row.projectId, row.request)
  else if (isCutover(row.request)) await cutoverScope(tx, { check }, userId, row.projectId, row.request.of)
  else if (isReport(row.request)) await checkReportDownload(tx, { check }, userId, row.projectId, row.request)
  const { of } = row.request
  await check(tx, { userId, source: 'person' }, 'document.read', 'documentId' in of ? { projectId: row.projectId, documentId: of.documentId, shared: true } : { projectId: row.projectId })
  return row.objectId
}

// ── making it ───────────────────────────────────────────────────────────────

let making = 0

/** What a failure means for the person; null for one that may pass when it is tried again. */
function failureOf(err: unknown): DocumentFileFailure | null {
  if (err instanceof MakerFailed) return err.reason === 'failed' ? null : err.reason
  // `validation_failed`: the variant was taken away meanwhile (SCP-10)
  if (err instanceof ApiError) return err.code === 'not_found' || err.code === 'forbidden' || err.code === 'validation_failed' ? 'gone' : err.code === 'limit_reached' || err.code === 'payload_too_large' ? 'too_large' : null
  return null
}

export async function makeFile(env: DocumentFilesEnv, orgId: string, fileId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts' | 'signal' | 'log'> & { queue: Pick<JobQueue, 'enqueue'> }): Promise<void> {
  const at = () => new Date(env.now())
  if (making >= PLACES) {
    await job.queue.enqueue({ kind: MAKE_JOB, orgId, payload: { orgId, fileId }, maxAttempts: MAKE_ATTEMPTS, runAt: new Date(env.now() + WAIT_MS) })
    return
  }
  making++
  try {
    const row = await env.db.withOrg(
      orgId,
      async (tx) => {
        const [claimed] = await tx.named('specs.document_files.start')<FileRow>`
          update spec_document_files set status = 'working', started_at = ${at()} where org_id = ${orgId} and id = ${fileId} and status in ('queued', 'working') returning ${COLUMNS(tx)}`
        return claimed ?? null
      },
      { name: 'specs.document_files.start' },
    )
    // deleted meanwhile with its project or its person, or finished by an earlier run of the job
    if (!row) return
    const started = env.now()
    try {
      if (!env.enabled(orgId)) throw new ApiError('feature_disabled')
      // for the person who asked, who may have a role on a part of the project only (SGN-7): the route that took the wish looked at the switch
      await asReader({ userId: row.requestedBy, areas: true }, () => make(env, orgId, row, job.signal))
      job.log.info('A document file is made', { event: 'specs.document_file.made', file_id: fileId, ms: env.now() - started })
    } catch (err) {
      // another process has the job by now, and says what comes of it
      if (job.signal.aborted) throw err
      const failure = failureOf(err)
      const last = failure !== null || job.attempt >= job.maxAttempts || (err instanceof ApiError && err.code === 'feature_disabled')
      job.log.warn('A document file was not made', { event: 'specs.document_file.failed', file_id: fileId, failure: failure ?? 'failed', error_name: err instanceof Error ? err.name : typeof err, last })
      if (!last) throw err
      await fail(env, orgId, row, failure ?? 'failed')
    }
  } finally {
    making--
  }
}

async function make(env: DocumentFilesEnv, orgId: string, row: FileRow, signal: AbortSignal): Promise<void> {
  const collect: CollectEnv = { db: env.db, objects: env.objects, check: env.check, publicUrl: env.publicUrl, now: env.now, personScope: env.personScope, decisions: env.decisions }
  const t = inPlace(translator())
  await inMakerFolder(async (folder) => {
    const collected = isParity(row.request)
      ? await collectParityFile(collect, orgId, row.requestedBy, row.projectId, row.request, folder, t)
      : isCutover(row.request)
        ? await collectCutoverFile(collect, orgId, row.requestedBy, row.projectId, row.request, folder, t)
        : isReport(row.request)
          ? await collectReportFile(collect, orgId, row.requestedBy, row.projectId, row.request, folder, t)
          : await collectFile(collect, orgId, row.requestedBy, row.projectId, row.request, folder, t)
    const volumes = collected.volumes?.map((volume) => join(folder, volume))
    for (const own of volumes ?? [folder]) {
      await addTemplate(env, orgId, own)
      const answer = await runMaker<DocFileMade>(own, 'make', { ...env.maker, signal })
      if (!('ok' in answer)) throw new MakerFailed(answer.refused === 'no_font' || answer.refused === 'not_one_page' ? answer.refused : 'failed')
    }
    if (volumes) await zipVolumes(collected.name, volumes.map((volume) => join(volume, 'out')), join(folder, 'out'))
    const file = Bun.file(join(folder, 'out'))
    const fileName = `${collected.name}.${volumes ? 'zip' : row.request.format}`
    const object = await env.objects.putFromServer({
      orgId,
      class: 'spec_document_file',
      fileName,
      contentType: volumes ? SPEC_ZIP_MEDIA_TYPE : { docx: DOCX_CONTENT_TYPE, pdf: PDF_CONTENT_TYPE }[row.request.format],
      body: file.stream(),
      createdBy: row.requestedBy,
      ownerRef: `spec_document_file:${row.id}`,
    })
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const done = await tx.named('specs.document_files.ready')`
          update spec_document_files set status = 'ready', object_id = ${object.id}, file_name = ${fileName}, size_bytes = ${file.size}, documents = ${collected.documents},
            pictures_left_out = ${collected.picturesLeftOut}, finished_at = ${new Date(env.now())}
          where org_id = ${orgId} and id = ${row.id} and status = 'working' returning id`
        if (done.length === 0) return void (await env.objects.delete(tx, orgId, object.id))
        const { of } = row.request
        await recordSpecsEvent(tx, env.events, {
          projectId: row.projectId,
          verb: 'specs.document_file.made',
          ...('documentId' in of ? { objectType: 'spec_document', objectId: of.documentId } : 'specId' in of ? { objectType: 'spec', objectId: of.specId, specId: of.specId } : { objectType: 'spec_project', objectId: row.projectId }),
          source: 'person',
          actorUserId: row.requestedBy,
          data: { project_id: row.projectId, format: row.request.format, include: row.request.include, documents: collected.documents, bytes: file.size, ...(isParity(row.request) ? { parity_plan_id: row.request.of.parityPlanId, old_rules: row.request.oldRules === true } : {}), ...(isCutover(row.request) ? { cutover_plan_id: row.request.of.cutoverPlanId } : {}), ...(isReport(row.request) ? { recovery_run_id: row.request.of.recoveryRunId } : {}) },
        })
        await tell(env, tx, row, 'specs.document_file.ready')
      },
      { userId: row.requestedBy, name: 'specs.document_files.ready' },
    )
  })
}

/** Puts the organisation's template into the folder and its name into `job.json`. SRC-17 publishes PDFs with it too. */
export async function addTemplate(env: { db: Db; objects: Pick<ObjectsService, 'read'> }, orgId: string, folder: string): Promise<void> {
  const objectId = await env.db.withOrg(orgId, templateObject, { name: 'specs.document_files.template' })
  if (!objectId) return
  await Bun.write(join(folder, 'template.docx'), new Response(await env.objects.read(orgId, objectId)))
  const path = join(folder, 'job.json')
  const job = (await Bun.file(path).json()) as DocFileJob
  await Bun.write(path, JSON.stringify({ ...job, template: 'template.docx' } satisfies DocFileJob))
}

async function fail(env: DocumentFilesEnv, orgId: string, row: FileRow, failure: DocumentFileFailure): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const failed = await tx.named('specs.document_files.failed')`
        update spec_document_files set status = 'failed', failure = ${failure}, finished_at = ${new Date(env.now())} where org_id = ${orgId} and id = ${row.id} and status = 'working' returning id`
      if (failed.length > 0) await tell(env, tx, row, 'specs.document_file.failed')
    },
    { name: 'specs.document_files.failed' },
  )
}

/** Tells the person about a page's set, a parity plan's list, a switch-over or the report of a run: they do not wait for one on the page, as for a document or a spec. */
async function tell(env: DocumentFilesEnv, tx: OrgTx, row: FileRow, type: 'specs.document_file.ready' | 'specs.document_file.failed'): Promise<void> {
  if (!('module' in row.request.of) && !isParity(row.request) && !isCutover(row.request) && !isReport(row.request)) return
  const [project] = await tx.named('specs.document_files.project_key')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${row.projectId}`
  if (!project) return
  await env.notifier.notify(tx, { type, orgId: tx.orgId, recipients: [row.requestedBy], payload: { projectKey: project.key, projectId: row.projectId, fileId: row.id }, dedupeKey: `document_file:${row.id}` })
}

// ── cleaning up ─────────────────────────────────────────────────────────────

/** Deletes the rows whose file's time is over; storage.sweep deletes the files themselves. */
export async function sweepFiles(db: Db, nowMs: number, batch = 500): Promise<number> {
  const at = new Date(nowMs)
  let deleted = 0
  for (;;) {
    const orgs = await db.system(
      'retention.sweep',
      (tx) => tx.named('specs.document_files.due')<{ orgId: string }>`select distinct org_id as "orgId" from spec_document_files where expires_at <= ${at} limit ${batch}`,
      { name: 'specs.document_files.due' },
    )
    let gone = 0
    for (const { orgId } of orgs) {
      gone += (await db.withOrg(orgId, (tx) => tx.named('specs.document_files.sweep')`delete from spec_document_files where org_id = ${orgId} and expires_at <= ${at} returning id`, { name: 'specs.document_files.sweep' })).length
    }
    deleted += gone
    if (gone === 0 || orgs.length < batch) return deleted
  }
}
