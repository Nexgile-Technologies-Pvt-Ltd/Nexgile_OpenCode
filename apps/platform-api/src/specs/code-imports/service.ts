/**
 * What happens to code imports (DBR-1.2): a person uploads the export of a database, a job reads it on a thread of its own
 * (`reading.ts`) and keeps it as a repository of the project with one commit for each upload (`store.ts`), and deleting an
 * import takes everything that was made of it.
 *
 * The first version that is ready makes the repository and connects it to the project; each further one is its next
 * commit, after which the code index of the running workspaces, the links that point into it and the comparison with the
 * project's other repositories are done again. The uploaded file is deleted once it was read, whether it could be used or
 * not: it holds the values that `reading.ts` hides.
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { CODE_IMPORT_FAILURES, CODE_IMPORT_LIMITS, type CodeImportFailure, type CodeImportUpload, type CodeImportUploadBody } from '@nexgile/platform-client'
import type { z } from 'zod'
import { REFRESH_JOB, REFRESH_MAX_ATTEMPTS, refreshDedupeKey } from '../../code-index/push-events.ts'
import { workspacesOfRepository } from '../../code-index/store.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { recordSpecsEvent } from '../activity.ts'
import { enqueueLinkCheck } from '../design-docs/jobs.ts'
import { LINK_RECHECK_JOB, LINK_RECHECK_MAX_ATTEMPTS, recheckDedupeKey } from '../design-docs/push-rechecks.ts'
import { EVIDENCE_PUSH_JOB, EVIDENCE_PUSH_MAX_ATTEMPTS, evidencePushDedupeKey } from '../rule-evidence/pushes.ts'
import { repositoryConnected, repositoryLeft } from '../design-docs/store.ts'
import { connectRepository, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { askForComparison } from './comparison.ts'
import { CODE_IMPORT_UPLOAD_CLASS } from './object-class.ts'
import { ReadingError, type ReadingInput, type ReadingResult } from './reading.ts'
import {
  changesBetween,
  deleteImport,
  deleteRepository,
  filesOf,
  getImport,
  getVersion,
  importJson,
  importsOfProject,
  insertImport,
  insertObjects,
  insertVersion,
  knownObjects,
  makeRepository,
  readyVersion,
  renameImport,
  repositoryPushed,
  requireImport,
  versionFailed,
  versionJson,
  versionReady,
  versionsOf,
  type ImportRow,
} from './store.ts'
import { readUploadInThread } from './thread.ts'

export const CODE_IMPORTS_FLAG = 'specs.code_imports'
/** An upload that has not arrived after this will not: its signed URL is long over. */
const UPLOAD_LOST_MS = 24 * 3_600_000

export interface CodeImportsEnv {
  db: Db
  objects: ObjectsService
  specs: SpecsContext
  publicUrl: string
  enabled: (orgId: string) => boolean
  /** Tests give another reader. */
  read?: (input: ReadingInput) => Promise<ReadingResult>
}

type UploadBody = z.output<typeof CodeImportUploadBody>

const queueOf = (db: Db): JobQueue => createJobQueue(db)

// ── an upload ───────────────────────────────────────────────────────────────

/** The file's name without its ending, until the database's own is known. */
const firstName = (fileName: string): string => fileName.replace(/(?:\.(?:txt|sql|zip|gz))+$/i, '').slice(0, 200) || fileName.slice(0, 200)

async function startUpload(tx: OrgTx, env: CodeImportsEnv, actor: SpecsChangeActor, row: ImportRow, body: UploadBody): Promise<CodeImportUpload> {
  const { object, upload } = await env.objects.createUpload(tx, {
    orgId: tx.orgId,
    class: CODE_IMPORT_UPLOAD_CLASS,
    fileName: body.fileName,
    contentType: body.contentType,
    sizeBytes: body.sizeBytes,
    sha256: body.sha256,
    createdBy: actor.userId!,
    ownerRef: `code_import:${row.id}`,
  })
  const id = Bun.randomUUIDv7()
  await insertVersion(tx, { id, importId: row.id, fileName: body.fileName, sizeBytes: body.sizeBytes, objectId: object.id, createdBy: actor.userId!, at: new Date(env.specs.now()) })
  const versions = await versionsOf(tx, [row.id])
  return { import: importJson(row, versions), version: versionJson(versions.find((v) => v.id === id)!), upload: { objectId: object.id, ...upload } }
}

export async function createImport(tx: OrgTx, env: CodeImportsEnv, actor: SpecsChangeActor, projectId: string, body: UploadBody): Promise<CodeImportUpload> {
  // one at a time for each project, so that the count holds
  await tx.named('specs.code_imports.project')`select pg_advisory_xact_lock(hashtextextended(${`specs.code_imports:${projectId}`}, 0))`
  const rows = await importsOfProject(tx, projectId)
  // one that never had a version gives its place to the next try
  const versions = await versionsOf(tx, rows.map((r) => r.id))
  const kept = rows.filter((r) => versions.some((v) => v.importId === r.id && (v.state === 'ready' || v.state === 'processing')))
  if (kept.length >= CODE_IMPORT_LIMITS.perProject) {
    env.specs.onLimit?.('code_imports_per_project')
    throw new ApiError('limit_reached', `A project has at most ${CODE_IMPORT_LIMITS.perProject} imported databases.`, { details: { limit: 'code_imports_per_project', max: CODE_IMPORT_LIMITS.perProject } })
  }
  for (const r of rows) {
    const failed = versions.some((v) => v.importId === r.id && v.state === 'failed')
    if (failed && !kept.includes(r)) await dropImport(tx, env, r)
  }
  const id = Bun.randomUUIDv7()
  await insertImport(tx, { id, projectId, name: firstName(body.fileName), createdBy: actor.userId!, at: new Date(env.specs.now()) })
  return startUpload(tx, env, actor, await requireImport(tx, id), body)
}

export async function addVersion(tx: OrgTx, env: CodeImportsEnv, actor: SpecsChangeActor, importId: string, body: UploadBody): Promise<CodeImportUpload> {
  const row = await requireImport(tx, importId, { lock: true })
  const versions = await versionsOf(tx, [importId])
  if (versions.some((v) => v.state === 'processing')) throw new ApiError('conflict', 'A file of this import is still being read. Wait for it first.', { details: { reason: 'import_running' } })
  if (versions.filter((v) => v.state === 'ready').length >= CODE_IMPORT_LIMITS.versions) {
    env.specs.onLimit?.('code_import_versions')
    throw new ApiError('limit_reached', `An import has at most ${CODE_IMPORT_LIMITS.versions} versions. Delete it and import the database again.`, { details: { limit: 'code_import_versions', max: CODE_IMPORT_LIMITS.versions } })
  }
  // what failed or never arrived gives its number to this one
  for (const v of versions.filter((v) => v.state !== 'ready')) {
    await tx.named('specs.code_imports.drop_version')`delete from code_import_versions where org_id = ${tx.orgId} and id = ${v.id}`
    if (v.objectId) await env.objects.delete(tx, tx.orgId, v.objectId)
  }
  return startUpload(tx, env, actor, row, body)
}

// ── reading it ──────────────────────────────────────────────────────────────

const isFailure = (code: string): code is CodeImportFailure => (CODE_IMPORT_FAILURES as readonly string[]).includes(code)

export async function readVersion(env: CodeImportsEnv, orgId: string, versionId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts' | 'log'>): Promise<void> {
  const start = await env.db.withOrg(
    orgId,
    async (tx) => {
      const version = await getVersion(tx, versionId)
      // deleted with its import, or read by an earlier run of the job
      if (version?.state !== 'processing' || !version.objectId) return null
      const before = await readyVersion(tx, version.importId)
      return { version, objectId: version.objectId, before, known: await knownObjects(tx, version.importId) }
    },
    { name: 'specs.code_imports.start' },
  )
  if (!start) return
  const { version, before, known } = start
  const fail = async (failure: CodeImportFailure) => {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        if (await versionFailed(tx, versionId, failure)) await env.objects.delete(tx, orgId, start.objectId)
      },
      { name: 'specs.code_imports.failed' },
    )
    job.log.info('An export could not be imported', { event: 'specs.code_import.failed', import_id: version.importId, failure })
  }
  if (!env.enabled(orgId)) return fail('failed')
  const started = performance.now()
  let result: ReadingResult
  try {
    const file = new Uint8Array(await new Response(await env.objects.read(orgId, start.objectId)).arrayBuffer())
    result = await (env.read ?? readUploadInThread)({
      file,
      maxTextBytes: CODE_IMPORT_LIMITS.textBytes,
      version: version.number,
      parent: before?.commitSha ?? null,
      at: new Date(env.specs.now()),
      database: before?.facts?.database ?? null,
      known,
    })
  } catch (error) {
    if (error instanceof ReadingError && isFailure(error.code)) return fail(error.code)
    if (job.attempt >= job.maxAttempts) return fail('failed')
    throw error
  }
  const done = await env.db.withOrg(orgId, (tx) => keep(tx, env, version.importId, versionId, start.objectId, result), { name: 'specs.code_imports.keep' })
  if (done) job.log.info('An export is imported', { event: 'specs.code_import.ready', import_id: version.importId, version: version.number, objects: result.facts.objects, new_objects: result.objects.length, masked: result.masked.total, ms: Math.round(performance.now() - started) })
}

async function keep(tx: OrgTx, env: CodeImportsEnv, importId: string, versionId: string, objectId: string, result: ReadingResult): Promise<boolean> {
  const at = new Date(env.specs.now())
  const row = await getImport(tx, importId, { lock: true })
  const version = await getVersion(tx, versionId, { lock: true })
  if (!row || version?.state !== 'processing') return false
  await env.objects.delete(tx, tx.orgId, objectId)
  const before = await readyVersion(tx, importId)
  const files = new Map(result.files)
  const changes = changesBetween(before?.treeSha ? await filesOf(tx, importId, before.treeSha) : new Map(), files)
  await insertObjects(tx, importId, version.number, result.objects)
  await versionReady(tx, versionId, result, changes, at)
  const name = result.facts.name.trim().slice(0, 200) || row.name
  if (name !== row.name) await renameImport(tx, importId, name, at)

  const actor: SpecsChangeActor = { userId: version.createdBy, source: version.createdBy ? 'person' : 'system' } as SpecsChangeActor
  const gitRepositoryId = row.gitRepositoryId ?? (await makeRepository(tx, row, name, env.publicUrl, version.createdBy, at))
  await repositoryPushed(tx, gitRepositoryId, at)
  let connectionId = row.connectionId
  if (!connectionId) {
    connectionId = (await connectRepository(tx, env.specs, actor, row.projectId, { gitRepositoryId, imported: true })).id
    for (const documentId of await repositoryConnected(tx, row.projectId, connectionId)) await enqueueLinkCheck(env.db, tx, documentId, env.specs.now(), 'revision')
  }
  await recordSpecsEvent(tx, env.specs, {
    projectId: row.projectId,
    verb: 'specs.code_import.version_added',
    objectType: 'spec_code_import',
    objectId: importId,
    source: actor.source,
    actorUserId: version.createdBy,
    data: { project_id: row.projectId, version: version.number, database: result.facts.database, objects: result.facts.objects, unreadable: result.facts.unreadable.total, masked: result.masked.total, bytes: version.sizeBytes },
  })
  await tellReaders(tx, env, row.projectId, gitRepositoryId, connectionId, result.commitSha, before?.commitSha ?? null)
  await askForComparison(tx, env.db, importId, at)
  return true
}

/** What a push does for a repository of a Git host (`code-index/push-events.ts`, `design-docs/push-rechecks.ts`, `rule-evidence/pushes.ts`). */
async function tellReaders(tx: OrgTx, env: CodeImportsEnv, projectId: string, gitRepositoryId: string, connectionId: string, commit: string, before: string | null): Promise<void> {
  const queue = queueOf(env.db)
  for (const { workspaceId } of await workspacesOfRepository(tx, gitRepositoryId)) {
    await queue.enqueue(
      { kind: REFRESH_JOB, orgId: tx.orgId, payload: { workspaceId, repositoryId: gitRepositoryId, commit }, dedupeKey: refreshDedupeKey(workspaceId, gitRepositoryId, commit), maxAttempts: REFRESH_MAX_ATTEMPTS },
      tx,
    )
  }
  await queue.enqueue(
    { kind: LINK_RECHECK_JOB, orgId: tx.orgId, payload: { projectId, repositoryId: connectionId, commit }, dedupeKey: recheckDedupeKey(projectId, connectionId, commit), maxAttempts: LINK_RECHECK_MAX_ATTEMPTS },
    tx,
  )
  await queue.enqueue(
    { kind: EVIDENCE_PUSH_JOB, orgId: tx.orgId, payload: { projectId, repositoryId: connectionId, commit, before }, dedupeKey: evidencePushDedupeKey(connectionId, commit), maxAttempts: EVIDENCE_PUSH_MAX_ATTEMPTS },
    tx,
  )
}

// ── deleting it ─────────────────────────────────────────────────────────────

async function dropImport(tx: OrgTx, env: Pick<CodeImportsEnv, 'objects'>, row: ImportRow): Promise<void> {
  if (row.connectionId) await repositoryLeft(tx, row.projectId, row.connectionId)
  const { objectIds } = await deleteImport(tx, row)
  for (const id of objectIds) await env.objects.delete(tx, tx.orgId, id)
}

export async function removeImport(tx: OrgTx, env: CodeImportsEnv, actor: SpecsChangeActor, importId: string): Promise<void> {
  const row = await requireImport(tx, importId, { lock: true })
  const versions = await versionsOf(tx, [importId])
  await dropImport(tx, env, row)
  const ready = versions.filter((v) => v.state === 'ready').length
  // an upload that was stopped or failed never was a repository of the project
  if (ready === 0) return
  await recordSpecsEvent(tx, env.specs, {
    projectId: row.projectId,
    verb: 'specs.code_import.deleted',
    objectType: 'spec_code_import',
    objectId: importId,
    source: actor.source,
    actorUserId: actor.userId,
    data: { project_id: row.projectId, versions: ready },
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
}

// ── cleaning up ─────────────────────────────────────────────────────────────

/**
 * Uploads that never arrived or that a stopped service left behind, imports that never got a version, and repositories
 * whose import went with its project.
 */
export async function sweepImports(env: Pick<CodeImportsEnv, 'db' | 'objects'>, nowMs: number, log: JobContext['log']): Promise<void> {
  const before = new Date(nowMs - UPLOAD_LOST_MS)
  const orgs = await env.db.system(
    'retention.sweep',
    (tx) => tx.named('specs.code_imports.due')<{ orgId: string }>`
      select org_id as "orgId" from code_import_versions where state in ('uploading', 'processing') and created_at < ${before}
      union
      select org_id from code_imports i where created_at < ${before} and not exists (select 1 from code_import_versions v where v.org_id = i.org_id and v.import_id = i.id and v.state <> 'failed')
      union
      select org_id from repositories r where provider = 'import' and not exists (select 1 from code_imports i where i.org_id = r.org_id and i.repository_id = r.id)`,
    { name: 'specs.code_imports.due' },
  )
  for (const { orgId } of orgs) {
    const swept = await env.db.withOrg(
      orgId,
      async (tx) => {
        const lost = await tx.named('specs.code_imports.lost')<{ id: string; objectId: string | null }>`
          select id, object_id as "objectId" from code_import_versions where org_id = ${orgId} and state in ('uploading', 'processing') and created_at < ${before} for update skip locked`
        for (const v of lost) {
          await versionFailed(tx, v.id, 'upload_stopped')
          if (v.objectId) await env.objects.delete(tx, orgId, v.objectId)
        }
        const empty = await tx.named('specs.code_imports.empty')<{ id: string }>`
          select i.id from code_imports i where i.org_id = ${orgId} and i.created_at < ${before}
            and not exists (select 1 from code_import_versions v where v.org_id = i.org_id and v.import_id = i.id and v.state <> 'failed') for update of i skip locked`
        for (const { id } of empty) {
          const row = await getImport(tx, id)
          if (row) await dropImport(tx, env, row)
        }
        const left = await tx.named('specs.code_imports.left')<{ id: string }>`
          select id from repositories r where org_id = ${orgId} and provider = 'import' and not exists (select 1 from code_imports i where i.org_id = r.org_id and i.repository_id = r.id)`
        for (const { id } of left) await deleteRepository(tx, id)
        return { lost: lost.length, empty: empty.length, repositories: left.length }
      },
      { name: 'specs.code_imports.sweep' },
    )
    log.info('Code imports swept', { event: 'specs.code_imports.swept', org_id: orgId, ...swept })
  }
}
