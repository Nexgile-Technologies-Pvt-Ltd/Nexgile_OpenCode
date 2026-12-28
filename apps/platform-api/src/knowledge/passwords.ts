/**
 * The password of a locked knowledge file (DRD-13). A person enters it once (`specs.knowledge.unlock`) for a PDF or an
 * Office file that is `failed` because it needs one, and the version is converted with it.
 *
 * - **The password is kept nowhere.** A job's payload is a row of the database, so this conversion is no job: the instance
 *   that got the password does it, with the ingest job's own code (`ingest.ts`), and holds the password in memory until it
 *   is done. It goes to the converter before the file's bytes (`password-frame.ts`). No log line, audit entry or error
 *   holds it.
 * - **An instance that stops** gives its files back: they need the password again. One that is gone at once cannot, so an
 *   ordinary `knowledge.ingest` is queued for PASSWORD_WAIT_MS later, which comes to the same without the password. It finds
 *   nothing to do when the file was read meanwhile.
 * - **A wrong password** makes the file `failed`, `wrong_password`, and it can be entered again, KNOWLEDGE_PASSWORD_TRIES
 *   times in ten minutes for a file, whoever enters it (429 `rate_limited`).
 * - **Afterwards** the stored file is still locked. Its text is searched and read; what needs the file itself (its pictures,
 *   its scanned pages, reading it again with a better converter, a decision about its personal data) does without, or
 *   asks for the password again.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { KNOWLEDGE_PASSWORD_TRIES, KNOWLEDGE_PASSWORD_WINDOW_SECONDS, knowledgePasswordAsked } from '@nexgile/platform-client/schemas/specs-knowledge'
import type { AuditSink } from '../audit/sink.ts'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { tellKnowledgeChanged } from '../specs/activity.ts'
import type { FileRow, KnowledgeActor } from './files.ts'
import { createIngestHandler, type ConversionPlaces, type IngestDeps } from './ingest.ts'
import { enqueueIngest, INGEST_MAX_ATTEMPTS } from './queue.ts'

/** The file is asked for its password again after this long without a result. */
export const PASSWORD_WAIT_MS = 15 * 60_000
/** Between two attempts, when the converter does not answer. */
const RETRY_AFTER_MS = [2_000, 10_000]

interface Version {
  orgId: string
  fileId: string
  version: number
}

/** Counts the try, and makes the file `processing`; the caller has locked it and starts the conversion after the commit. */
export async function beginUnlock(tx: OrgTx, file: FileRow, version: number, ctx: { actor: KnowledgeActor; audit: AuditSink; now: number }): Promise<void> {
  const { now } = ctx
  if (file.currentVersion !== version) throw new ApiError('conflict', 'There is a newer version of this file by now.', { details: { reason: 'newer_version' } })
  if (!knowledgePasswordAsked(file)) throw new ApiError('conflict', 'This file does not need a password.', { details: { reason: 'no_password_needed' } })
  const [row] = await tx.named('knowledge.password.tries')<{ tries: number; first: Date | null }>`
    select count(*)::int as tries, min(t) as first from knowledge_files f, unnest(f.password_tried_at) t
    where f.id = ${file.id} and f.org_id = ${tx.orgId} and t > ${new Date(now - KNOWLEDGE_PASSWORD_WINDOW_SECONDS * 1000)}`
  if (row?.first && row.tries >= KNOWLEDGE_PASSWORD_TRIES) {
    const seconds = Math.max(1, Math.ceil((row.first.getTime() + KNOWLEDGE_PASSWORD_WINDOW_SECONDS * 1000 - now) / 1000))
    throw new ApiError('rate_limited', 'The password of this file was entered too often.', { headers: { 'Retry-After': String(seconds) }, details: { reason: 'password_tries', retryAfterSeconds: seconds } })
  }
  await tx.named('knowledge.password.begin')`
    update knowledge_files set status = 'processing', failed_reason = null, updated_at = now(),
      password_tried_at = array(select t from unnest(password_tried_at) t where t > ${new Date(now - KNOWLEDGE_PASSWORD_WINDOW_SECONDS * 1000)}) || ${new Date(now)}::timestamptz
    where id = ${file.id} and org_id = ${tx.orgId}`
  await enqueueIngest(tx, { orgId: tx.orgId, fileId: file.id, version, suffix: `password-${now}`, runAt: new Date(now + PASSWORD_WAIT_MS) })
  await ctx.audit.record(
    {
      action: 'specs.knowledge.password_entered',
      orgId: tx.orgId,
      actor: { type: 'user', id: ctx.actor.userId },
      target: { type: 'knowledge_file', id: file.id },
      outcome: 'success',
      details: { version },
      requestId: ctx.actor.meta?.requestId ?? null,
      ip: ctx.actor.meta?.ip ?? null,
      userAgent: ctx.actor.meta?.userAgent ?? null,
    },
    tx,
  )
  await tellKnowledgeChanged(tx, file.projectId)
}

export interface UnlockDeps {
  db: Db
  log: Logger
  now(): number
  places: ConversionPlaces
  ingest: () => IngestDeps
}

export interface Unlocker {
  /** Converts the version with the password in the background; whatever becomes of it is written on the file. */
  start(at: Version, password: string): void
  /** Resolves when none is running (tests). */
  idle(): Promise<void>
  /** Gives back what is running, when the instance stops. */
  close(): Promise<void>
}

export function createUnlocker(deps: UnlockDeps): Unlocker {
  const ingest = createIngestHandler(deps.ingest, deps.places)
  const running = new Map<Promise<void>, { at: Version; stop: AbortController }>()

  async function run(at: Version, password: string, signal: AbortSignal): Promise<void> {
    const { orgId, fileId, version } = at
    for (let attempt = 1; !signal.aborted; attempt++) {
      try {
        await ingest({ fileId, version }, { orgId, db: deps.db, log: deps.log, signal, attempt, maxAttempts: INGEST_MAX_ATTEMPTS, now: () => new Date(deps.now()) }, { password })
        return
      } catch (err) {
        deps.log.warn('A locked knowledge file could not be converted for now', { event: 'knowledge.unlock_retried', file_id: fileId, version, attempt, error: err instanceof Error ? err.name : 'error' })
        if (attempt >= INGEST_MAX_ATTEMPTS) return giveBack(at)
        await Bun.sleep(RETRY_AFTER_MS[attempt - 1] ?? 0)
      }
    }
  }

  /** The file needs its password again. */
  async function giveBack({ orgId, fileId, version }: Version): Promise<void> {
    await deps.db.withOrg(
      orgId,
      (tx) => tx.named('knowledge.password.give_back')`
        update knowledge_files set status = 'failed', failed_reason = 'needs_password', updated_at = now()
        where id = ${fileId} and org_id = ${orgId} and status = 'processing' and current_version = ${version}`,
      { name: 'knowledge.password.give_back', files: 'platform' },
    )
  }

  return {
    start(at, password) {
      const stop = new AbortController()
      const work: Promise<void> = run(at, password, stop.signal)
        .catch((err: unknown) => deps.log.error('A locked knowledge file waits to be asked for its password again', { event: 'knowledge.unlock_failed', file_id: at.fileId, version: at.version, error: err instanceof Error ? err.name : 'error' }))
        .finally(() => running.delete(work))
      running.set(work, { at, stop })
    },
    async idle() {
      while (running.size > 0) await Promise.all(running.keys())
    },
    async close() {
      await Promise.all([...running.values()].map(({ at, stop }) => giveBack(at).finally(() => stop.abort())))
      await Promise.all(running.keys())
    },
  }
}
