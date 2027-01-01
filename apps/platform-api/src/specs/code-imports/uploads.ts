/**
 * What happens to a folder of code that is uploaded as an archive (RPO-17): the file comes in parts through this service,
 * because a browser cannot send 2 GB to object storage in one request; a job reads it on a thread of its own
 * (`archives/`), and what comes out is the next commit of the import's repository, as for a database's export
 * (`service.ts`).
 *
 * What is stored while the archive is read belongs to a version that nobody sees before it is ready, and goes when the
 * reading fails or starts again. The archive itself is deleted once it was read, whether it could be used or not.
 */
import type { OrgTx } from '@nexgile/db'
import {
  CODE_IMPORT_FAILURES,
  CODE_IMPORT_LIMITS,
  CODE_UPLOAD_LIMITS,
  CODE_UPLOAD_PART_TYPE,
  codeUploadParts,
  type CodeImportFailure,
  type CodeImportVersion,
  type CodeUpload,
  type CodeUploadBody,
  type CodeUploadPart,
  type CodeUploadVersionBody,
} from '@nexgile/platform-client'
import { createHash } from 'node:crypto'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import { bodyBytesMoved } from '../../modules/storage/body-gc.ts'
import { MultipartIncompleteError, PartLengthError } from '../../modules/storage/object-store.ts'
import type { ServerUploadRef } from '../../modules/storage/objects-service.ts'
import type { SpecsChangeActor } from '../store.ts'
import { ArchiveError, type ArchiveLimits } from './archives/failure.ts'
import type { ArchiveInput, ArchiveResult } from './archives/read.ts'
import { readArchiveInThread } from './archives/thread.ts'
import { CODE_IMPORT_PACK_CLASS, CODE_UPLOAD_CLASS, READ_ARCHIVE_ATTEMPTS, READ_ARCHIVE_JOB } from './object-class.ts'
import { nextVersion, placeForImport, published, queueOf, uploadRefOf, type CodeImportsEnv } from './service.ts'
import {
  changedPaths,
  changesOf,
  codeVersionReady,
  dropObjectsOf,
  getImport,
  getVersion,
  importJson,
  insertImport,
  insertObjects,
  insertSegment,
  insertVersion,
  knownObjects,
  readyVersion,
  requireImport,
  somePaths,
  versionArrived,
  versionFailed,
  versionJson,
  versionsOf,
  type ImportRow,
} from './store.ts'

export const ARCHIVE_LIMITS: ArchiveLimits = {
  files: CODE_UPLOAD_LIMITS.files,
  bytes: CODE_UPLOAD_LIMITS.unpackedBytes,
  fileBytes: CODE_UPLOAD_LIMITS.oneFileBytes,
  growth: CODE_UPLOAD_LIMITS.growth,
  growthFromBytes: 1024 * 1024,
  listed: CODE_IMPORT_LIMITS.listed,
}
/** Paths of the version before that decide how the next one is laid out. */
const PATHS_BEFORE = 2_000

export interface CodeUploadsEnv extends CodeImportsEnv {
  uploadsEnabled: (orgId: string) => boolean
  /** Tests give another reader. */
  readArchive?: (input: ArchiveInput) => Promise<ArchiveResult>
}

const conflict = (reason: string, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })

// ── an upload ───────────────────────────────────────────────────────────────

async function startUpload(tx: OrgTx, env: CodeUploadsEnv, actor: SpecsChangeActor, row: ImportRow, body: z.output<typeof CodeUploadVersionBody>): Promise<CodeUpload> {
  const { objectId, uploadId } = await env.objects.beginServerUpload({ orgId: tx.orgId, class: CODE_UPLOAD_CLASS, contentType: CODE_UPLOAD_PART_TYPE })
  const id = Bun.randomUUIDv7()
  await insertVersion(tx, {
    id,
    importId: row.id,
    fileName: body.fileName,
    sizeBytes: body.sizeBytes,
    objectId,
    createdBy: actor.userId!,
    at: new Date(env.specs.now()),
    code: { named: body.named, dated: body.dated, uploadId },
  })
  const versions = await versionsOf(tx, [row.id])
  return { import: importJson(row, versions), version: versionJson(versions.find((v) => v.id === id)!), partBytes: CODE_UPLOAD_LIMITS.partBytes, parts: codeUploadParts(body.sizeBytes) }
}

export async function createCodeUpload(tx: OrgTx, env: CodeUploadsEnv, actor: SpecsChangeActor, projectId: string, body: z.output<typeof CodeUploadBody>): Promise<CodeUpload> {
  await placeForImport(tx, env, projectId, 'archive', { name: body.name, userId: actor.userId! })
  const id = Bun.randomUUIDv7()
  await insertImport(tx, { id, projectId, kind: 'archive', name: body.name, createdBy: actor.userId!, at: new Date(env.specs.now()) })
  return startUpload(tx, env, actor, await requireImport(tx, id), body)
}

export async function addCodeVersion(tx: OrgTx, env: CodeUploadsEnv, actor: SpecsChangeActor, importId: string, body: z.output<typeof CodeUploadVersionBody>): Promise<CodeUpload> {
  return startUpload(tx, env, actor, await nextVersion(tx, env, importId, 'archive'), body)
}

interface PartInput {
  importId: string
  number: number
  part: number
  sha256: string
  declaredLength: string | null
  body: ReadableStream<Uint8Array> | undefined
}

/** The version whose file is on its way. */
async function arriving(tx: OrgTx, importId: string, number: number): Promise<{ id: string; sizeBytes: number; ref: ServerUploadRef; row: Parameters<typeof versionJson>[0] }> {
  const version = (await versionsOf(tx, [importId])).find((v) => v.number === number)
  if (!version) throw new ApiError('not_found')
  const ref = uploadRefOf(tx.orgId, version)
  if (!ref) throw conflict('not_uploading', 'No file is being uploaded for this version.', { state: version.state })
  return { id: version.id, sizeBytes: version.sizeBytes, ref, row: version }
}

/** For what is stored of a version: the import and the version before the organisation's room, as whoever deletes the import or uploads the next one takes them. */
const held = (importId: string, versionId: string) => async (tx: OrgTx) => {
  await getImport(tx, importId, { lock: 'change' })
  await getVersion(tx, versionId, { lock: true })
}

/** Takes one part, streamed into storage; the same part again replaces it. Without a transaction: it can take minutes. */
export async function putPart(env: CodeUploadsEnv, orgId: string, p: PartInput): Promise<CodeUploadPart> {
  const { sizeBytes, ref } = await env.db.withOrg(orgId, (tx) => arriving(tx, p.importId, p.number), { name: 'specs.code_uploads.part' })
  const parts = codeUploadParts(sizeBytes)
  if (p.part > parts) throw new ApiError('bad_request', `This file has ${parts} parts.`, { details: { reason: 'part_number', parts } })
  const expected = p.part < parts ? CODE_UPLOAD_LIMITS.partBytes : sizeBytes - (parts - 1) * CODE_UPLOAD_LIMITS.partBytes
  const wrongSize = () => new ApiError('bad_request', `Part ${p.part} is ${expected} bytes long.`, { details: { reason: 'part_size', expectedBytes: expected } })
  if (p.declaredLength !== null && p.declaredLength !== String(expected)) throw wrongSize()
  const hash = createHash('sha256')
  const hashed = (p.body ?? new Response(new Uint8Array(0)).body!).pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        hash.update(chunk)
        controller.enqueue(chunk)
      },
    }),
  )
  try {
    await env.objects.putServerPart(ref, p.part, hashed, expected)
  } catch (error) {
    if (error instanceof PartLengthError) throw wrongSize()
    if (error instanceof MultipartIncompleteError) throw conflict('upload_gone', 'What was sent of this file is gone. Start the upload again.')
    throw error
  }
  bodyBytesMoved(expected)
  // sent again it replaces what is stored now
  if (hash.digest('hex') !== p.sha256) throw new ApiError('checksum_mismatch', `Part ${p.part} did not arrive as it was sent. Send it again.`)
  return { part: p.part, sizeBytes: expected }
}

/** All parts are there: the file is put together, and a job reads it. Asked again, it answers how far that is. */
export async function completeUpload(env: CodeUploadsEnv, orgId: string, importId: string, number: number): Promise<CodeImportVersion> {
  const now = async (tx: OrgTx) => (await versionsOf(tx, [importId])).find((v) => v.number === number)
  const before = await env.db.withOrg(orgId, now, { name: 'specs.code_uploads.complete_read' })
  if (before && (before.state === 'processing' || before.state === 'ready')) return versionJson(before)
  const { id, sizeBytes, ref, row } = await env.db.withOrg(orgId, (tx) => arriving(tx, importId, number), { name: 'specs.code_uploads.complete_start' })
  try {
    await env.objects.finishServerUpload(
      { ...ref, partCount: codeUploadParts(sizeBytes), sizeBytes, sha256: null, fileName: row.fileName, contentType: CODE_UPLOAD_PART_TYPE, createdBy: row.createdBy, ownerRef: `code_import:${importId}`, lock: held(importId, id) },
      async (tx) => {
        if (!(await versionArrived(tx, id))) throw conflict('not_uploading', 'The upload was stopped.')
        await queueOf(env.db).enqueue({ kind: READ_ARCHIVE_JOB, orgId, payload: { orgId, versionId: id }, dedupeKey: `${READ_ARCHIVE_JOB}:${id}`, maxAttempts: READ_ARCHIVE_ATTEMPTS }, tx)
      },
    )
  } catch (error) {
    if (!(error instanceof MultipartIncompleteError)) throw error
    if (error.reason !== 'upload_gone') throw conflict('parts_missing', 'Send every part of the file first.', { parts: codeUploadParts(sizeBytes) })
    // the same was asked twice at once, and the other one was faster
    const after = await env.db.withOrg(orgId, now, { name: 'specs.code_uploads.complete_again' })
    if (after && after.state !== 'uploading') return versionJson(after)
    throw conflict('upload_gone', 'What was sent of this file is gone. Start the upload again.')
  }
  return versionJson((await env.db.withOrg(orgId, now, { name: 'specs.code_uploads.completed' }))!)
}

// ── reading it ──────────────────────────────────────────────────────────────

const isFailure = (code: string): code is CodeImportFailure => (CODE_IMPORT_FAILURES as readonly string[]).includes(code)

export async function readArchiveVersion(env: CodeUploadsEnv, orgId: string, versionId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts' | 'log'>): Promise<void> {
  const start = await env.db.withOrg(
    orgId,
    async (tx) => {
      const version = await getVersion(tx, versionId)
      // deleted with its import, or read by an earlier run of the job
      if (version?.state !== 'processing' || !version.objectId) return null
      // what an earlier run of the job, or a version that failed, left behind
      for (const id of await dropObjectsOf(tx, version.importId, version.number)) await env.objects.delete(tx, orgId, id)
      const before = await readyVersion(tx, version.importId)
      return { version, objectId: version.objectId, before, known: await knownObjects(tx, version.importId), paths: before?.treeSha ? await somePaths(tx, version.importId, before.treeSha, PATHS_BEFORE) : [] }
    },
    { name: 'specs.code_uploads.start' },
  )
  if (!start) return
  const { version, before } = start
  const { importId, number } = version
  const fail = async (failure: CodeImportFailure, path: string | null = null) => {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        if (!(await versionFailed(tx, versionId, failure, path))) return
        for (const id of [start.objectId, ...(await dropObjectsOf(tx, importId, number))]) await env.objects.delete(tx, orgId, id)
      },
      { name: 'specs.code_uploads.failed' },
    )
    // never the path: it is the customer's
    job.log.info('An archive could not be imported', { event: 'specs.code_upload.failed', import_id: importId, failure })
  }
  if (!env.uploadsEnabled(orgId)) return fail('failed')
  const started = performance.now()
  let result: ArchiveResult
  try {
    result = await (env.readArchive ?? readArchiveInThread)({
      source: { size: version.sizeBytes, read: async (offset, length) => new Uint8Array(await new Response(await env.objects.read(orgId, start.objectId, { range: { offset, length } })).arrayBuffer()) },
      limits: ARCHIVE_LIMITS,
      known: start.known,
      before: start.paths,
      parent: before?.commitSha ?? null,
      message: version.named ?? `Version ${number}`,
      dated: new Date(`${version.dated}T12:00:00Z`),
      at: new Date(env.specs.now()),
      keep: async ({ bytes, objects }) => {
        await env.objects.putFromServer(
          { orgId, class: CODE_IMPORT_PACK_CLASS, fileName: 'files.pack', contentType: 'application/octet-stream', body: bytes, createdBy: version.createdBy, ownerRef: `code_import:${importId}`, lock: held(importId, versionId) },
          async (tx, object) => {
            const now = await getVersion(tx, versionId)
            if (now?.state !== 'processing') throw new Error('the version is not read any more')
            await insertSegment(tx, importId, number, { objectId: object.id, sizeBytes: bytes.byteLength, files: objects })
          },
        )
      },
    })
  } catch (error) {
    // the import was deleted meanwhile, or a new upload took its place, and all of this with it
    if ((await env.db.withOrg(orgId, (tx) => getVersion(tx, versionId), { name: 'specs.code_uploads.still_reading' }))?.state !== 'processing') return
    if (error instanceof ArchiveError && isFailure(error.code)) return fail(error.code, error.path)
    if (error instanceof ApiError && error.code === 'quota_exceeded') return fail('no_space')
    if (job.attempt >= job.maxAttempts) return fail('failed')
    throw error
  }
  const done = await env.db.withOrg(orgId, (tx) => keep(tx, env, importId, versionId, start.objectId, result), { name: 'specs.code_uploads.keep' })
  if (done) job.log.info('An archive is imported', { event: 'specs.code_upload.ready', import_id: importId, version: number, format: result.format, files: result.files, left_out: result.leftOut.total, bytes: result.bytes, ms: Math.round(performance.now() - started) })
}

async function keep(tx: OrgTx, env: CodeUploadsEnv, importId: string, versionId: string, objectId: string, result: ArchiveResult): Promise<boolean> {
  const at = new Date(env.specs.now())
  const row = await getImport(tx, importId, { lock: 'change' })
  const version = await getVersion(tx, versionId, { lock: true })
  if (!row || version?.state !== 'processing') return false
  await env.objects.delete(tx, tx.orgId, objectId)
  const before = await readyVersion(tx, importId)
  await insertObjects(tx, importId, version.number, result.objects)
  const { commitSha, treeSha, format, files, links, bytes, folder, leftOut } = result
  const changes = changesOf(await changedPaths(tx, importId, before?.treeSha ?? null, treeSha), 'archive')
  await codeVersionReady(tx, versionId, { commitSha, treeSha, facts: { format, files, links, bytes, folder, leftOut } }, changes, at)
  await published(tx, env, row, version, { name: row.name, commitSha, before: before?.commitSha ?? null, at }, {
    verb: 'specs.code_upload.version_added',
    data: { project_id: row.projectId, version: version.number, files, left_out: leftOut.total, bytes: version.sizeBytes, unpacked_bytes: bytes },
  })
  return true
}
