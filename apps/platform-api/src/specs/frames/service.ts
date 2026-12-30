/**
 * DSI-5 (#1099): which files in Figma a project reads frames of, and naming a frame of one as a source.
 *
 * - **An Owner or Admin of the organisation chooses a file** by its link, among what the account of a connection to Figma
 *   sees. So nobody shows a project a design that the organisation did not mean for it, and no link reads another file.
 * - **A frame is named by its link** (`checkFrame`, from requirement-sources.ts), and read at once where Figma answers.
 *   When Figma asks for time it is named all the same and read later (`waiting`), unless the project takes only frames
 *   that are ready for development: that cannot be known then.
 * - **Taken off the project**, a file stays with what was read while sources name its frames, and is chosen again with them.
 *
 * Kill switch `specs.figma_frames`: while off nothing here asks Figma; the list and taking a file off go on.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { FIGMA_LIMITS, figmaPlaceOf, figmaUrlOf, type FigmaFile, type FigmaFileAddBody, type FigmaFileReason, type FigmaOfProject, type RequirementSourceProblem } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { BusyProblem } from '../../knowledge/connections/kinds.ts'
import { openConnection, type ConnectionCaller, type ConnectionDeps } from '../../knowledge/connections/service.ts'
import { findConnection, listConnections } from '../../knowledge/connections/store.ts'
import { askFile, FigmaError, readFrames, type FigmaFileFacts } from './figma.ts'
import { connectionProblem, noteWait, policyOf, storeAnswer } from './read.ts'
import { adoptSources, askSoon, fileJson, filesOfProject, fileStateOf, findFile, findFrame, frameLabel, frameToName, isFirstReading, readyOnlyOf, type FileRow, type FrameRow } from './store.ts'
import { takeWebhookAway } from './webhook.ts'

/** A person waits for these calls. */
const CALL_TIMEOUT_MS = 25_000

export interface FrameDeps {
  db: Db
  connections: ConnectionDeps
  auditSink: AuditSink
  now(): number
}

export const frameDeps = (deps: Pick<AppDeps, 'db' | 'knowledgeConnections' | 'auditSink' | 'now'>): FrameDeps => ({ db: deps.db, connections: deps.knowledgeConnections, auditSink: deps.auditSink, now: deps.now })

type Verb = 'specs.figma.file_added' | 'specs.figma.file_removed' | 'specs.figma.settings_changed'

async function record<V extends Verb>(tx: OrgTx, deps: Pick<FrameDeps, 'auditSink'>, caller: ConnectionCaller, action: V, projectId: string, details: AuditDetailsOf<V>, name?: string): Promise<void> {
  await deps.auditSink.record(
    {
      action,
      ...(name ? { feed: { name } } : {}),
      orgId: caller.orgId,
      actor: { type: 'user', id: caller.userId },
      target: { type: 'spec_project', id: projectId },
      outcome: 'success',
      details: details as never,
      requestId: caller.meta?.requestId ?? null,
      ip: caller.meta?.ip ?? null,
      userAgent: caller.meta?.userAgent ?? null,
    },
    tx,
  )
}

const conflict = (reason: FigmaFileReason, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })

// ── the files of a project ───────────────────────────────────────────────────

export async function figmaOfProject(tx: OrgTx, projectId: string, may: { choose: boolean; manage: boolean }, enabled: boolean, now: Date): Promise<FigmaOfProject> {
  const files = await filesOfProject(tx, projectId)
  return {
    files: files.map((f) => fileJson(f, now)),
    readyOnly: await readyOnlyOf(tx, projectId),
    enabled,
    allowed: [...(may.choose ? (['choose'] as const) : []), ...(may.manage ? (['manage'] as const) : [])],
    connections: may.choose ? (await listConnections(tx)).filter((c) => c.kind === 'figma').map((c) => ({ id: c.id, name: c.name, state: c.state })) : [],
  }
}

export async function setReadyOnly(tx: OrgTx, deps: Pick<FrameDeps, 'auditSink'>, caller: ConnectionCaller, projectId: string, readyOnly: boolean): Promise<void> {
  const changed = await tx.named('specs.figma.set_ready_only')`update spec_projects set figma_ready_only = ${readyOnly} where org_id = ${tx.orgId} and id = ${projectId} and figma_ready_only <> ${readyOnly} returning 1`
  if (changed.length > 0) await record(tx, deps, caller, 'specs.figma.settings_changed', projectId, { project_id: projectId, ready_only: readyOnly })
}

/** 409 with the reason when Figma does not show the file. */
async function facts(deps: FrameDeps, orgId: string, connectionId: string, key: string): Promise<FigmaFileFacts> {
  try {
    return await askFile(await openConnection(deps.connections, orgId, connectionId, AbortSignal.timeout(CALL_TIMEOUT_MS)), key)
  } catch (err) {
    if (err instanceof FigmaError && err.code === 'file_closed') throw conflict('file_closed', 'The account of this connection does not see such a file.')
    const problem = err instanceof FigmaError ? null : connectionProblem(err)
    if (problem instanceof BusyProblem) {
      const until = await noteWait(deps.db, orgId, connectionId, problem, 0, new Date(deps.now()))
      throw conflict('wait', 'Figma lets us wait for now.', { until: until.toISOString() })
    }
    throw conflict('connection_failed', problem?.message ?? 'Figma could not be read.', { problem: problem?.code ?? 'unreachable' })
  }
}

async function requireFigma(tx: OrgTx, connectionId: string): Promise<void> {
  const connection = await findConnection(tx, connectionId)
  if (connection?.kind !== 'figma') throw new ApiError('not_found')
  if (connection.state === 'paused') throw conflict('connection_paused', 'This connection is paused.')
}

const isThere = (file: FileRow | null) => file !== null && file.removedAt === null && file.connectionId !== null

export async function addFile(deps: FrameDeps, caller: ConnectionCaller, projectId: string, body: FigmaFileAddBody, on: { sees(tx: OrgTx): Promise<unknown>; onLimit(limit: string): void }): Promise<FigmaFile> {
  const { orgId } = caller
  const place = figmaPlaceOf(body.link)
  if (!place) throw new ApiError('validation_failed', undefined, { details: [{ path: 'link', message: 'is not the address of a file in Figma', reason: 'not_a_link' satisfies FigmaFileReason }] })
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      await on.sees(tx)
      await requireFigma(tx, body.connectionId)
      if (isThere(await findFile(tx, projectId, place, { removed: true }))) throw conflict('already_there', 'The project has this file already.')
    },
    { name: 'specs.figma.add_check' },
  )
  const file = await facts(deps, orgId, body.connectionId, place.key)
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const now = new Date(deps.now())
      // one at a time in a project, so that the limit holds; the connection stays until this is stored
      await tx.named('specs.figma.add_lock')`select 1 from spec_projects where id = ${projectId} and org_id = ${orgId} for no key update`
      await tx.named('specs.figma.connection_share')`select 1 from knowledge_connections where id = ${body.connectionId} and org_id = ${orgId} for share`
      await requireFigma(tx, body.connectionId)
      const there = await findFile(tx, projectId, place, { removed: true, lock: true })
      if (isThere(there)) throw conflict('already_there', 'The project has this file already.')
      if ((await filesOfProject(tx, projectId)).filter((f) => f.id !== there?.id).length >= FIGMA_LIMITS.filesPerProject) {
        on.onLimit('figma_files_per_project')
        throw new ApiError('limit_reached', `A project reads frames of at most ${FIGMA_LIMITS.filesPerProject} files.`, { details: { limit: 'figma_files_per_project', max: FIGMA_LIMITS.filesPerProject } })
      }
      const id = there?.id ?? Bun.randomUUIDv7()
      if (there) {
        // it goes on with the frames that sources name; all of them are read again
        await tx.named('specs.figma.file_again')`
          update figma_files set connection_id = ${body.connectionId}, name = ${file.name}, file_version = null, asked_at = ${now}, wait_until = null, lease_until = null, failures = 0, problem = null, hook_tried_at = null, removed_at = null, updated_at = ${now}
          where org_id = ${orgId} and id = ${id}`
        await askSoon(tx, [id], now)
      } else {
        await tx.named('specs.figma.file_new')`
          insert into figma_files (id, org_id, project_id, connection_id, file_key, name, asked_at, created_by, created_at, updated_at)
          values (${id}, ${orgId}, ${projectId}, ${body.connectionId}, ${place.key}, ${file.name}, ${now}, ${caller.userId}, ${now}, ${now})`
      }
      await adoptSources(tx, { id, projectId, key: place.key }, now)
      await record(tx, deps, caller, 'specs.figma.file_added', projectId, { project_id: projectId, connection_id: body.connectionId, file_id: id, again: there !== null })
      return fileJson((await findFile(tx, projectId, { id }))!, now)
    },
    { name: 'specs.figma.add' },
  )
}

async function requireFile(tx: OrgTx, projectId: string, id: string, lock = false): Promise<FileRow> {
  const file = await findFile(tx, projectId, { id }, { lock })
  if (!file) throw new ApiError('not_found')
  return file
}

/** Has the file asked for by the next run, within seconds. */
export async function askNow(tx: OrgTx, projectId: string, id: string, now: Date): Promise<FigmaFile> {
  const file = await requireFile(tx, projectId, id, true)
  const state = fileStateOf(file, now)
  if (state === 'disconnected') throw conflict('connection_failed', 'The connection of this file was taken away.', { problem: 'disconnected' })
  if (state === 'paused') throw conflict('connection_paused', 'The connection of this file is paused.')
  if (state === 'waiting') throw conflict('wait', 'Figma lets us wait for now.', { until: file.waitUntil!.toISOString() })
  await askSoon(tx, [id], now)
  return fileJson(await requireFile(tx, projectId, id), now)
}

export async function removeFile(deps: FrameDeps, caller: ConnectionCaller, projectId: string, id: string, sees: (tx: OrgTx) => Promise<unknown>): Promise<void> {
  const hook = await deps.db.withOrg(
    caller.orgId,
    async (tx) => {
      await sees(tx)
      const file = await requireFile(tx, projectId, id, true)
      const [had] = await tx.named('specs.figma.file_hook')<{ externalId: string | null }>`select hook_external_id as "externalId" from figma_files where org_id = ${tx.orgId} and id = ${id}`
      const now = new Date(deps.now())
      const [used] = await tx.named('specs.figma.file_used')`select 1 from requirement_source_frames s join figma_frames f on f.id = s.frame_id and f.org_id = s.org_id where s.org_id = ${tx.orgId} and f.file_id = ${id} limit 1`
      if (used) {
        await tx.named('specs.figma.file_off')`
          update figma_files set removed_at = ${now}, connection_id = null, due_at = null, wait_until = null, lease_until = null, failures = 0, problem = null, hook_id = null, hook_secret = null, hook_external_id = null, updated_at = ${now}
          where org_id = ${tx.orgId} and id = ${id}`
      } else await tx.named('specs.figma.file_delete')`delete from figma_files where org_id = ${tx.orgId} and id = ${id}`
      await record(tx, deps, caller, 'specs.figma.file_removed', projectId, { project_id: projectId, file_id: id, frames: file.frames }, file.name)
      return file.connectionId && had?.externalId ? { connectionId: file.connectionId, externalId: had.externalId } : null
    },
    { name: 'specs.figma.remove' },
  )
  if (hook) await takeWebhookAway(deps.connections, caller.orgId, hook.connectionId, hook.externalId)
}

// ── naming a frame ───────────────────────────────────────────────────────────

/** A frame that a new source names. */
export interface CheckedFrame {
  id: string
  url: string
  label: string
}
type Refused = { refused: Extract<RequirementSourceProblem, 'link_invalid' | 'figma_file_not_chosen' | 'frame_not_found' | 'frame_not_ready' | 'frame_not_read' | 'frame_too_large'> }

/** The frame that a link leads to, read from Figma where it answers; or why it cannot be a source. */
export async function checkFrame(deps: FrameDeps, orgId: string, projectId: string, link: string): Promise<{ frame: CheckedFrame } | Refused> {
  const place = figmaPlaceOf(link)
  if (!place?.node) return { refused: 'link_invalid' }
  const { key, node } = place
  const known = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const file = await findFile(tx, projectId, { key })
      return { file, frame: file && (await findFrame(tx, file.id, node)), readyOnly: await readyOnlyOf(tx, projectId), policy: await policyOf(tx) }
    },
    { name: 'specs.figma.frame_known' },
  )
  const { file, frame, readyOnly } = known
  if (!file) return { refused: 'figma_file_not_chosen' }
  const named = (f: Pick<FrameRow, 'id' | 'name' | 'version'>, fileName = file.name) => ({ frame: { id: f.id, url: figmaUrlOf({ key, node }), label: frameLabel(fileName, f.version > 0 ? f.name : null) } })
  const isKnown = frame?.state === 'here' && (!readyOnly || frame.ready === true)
  /** Figma does not answer now: what was read of the frame before is what the source rests on, or it is read later. */
  const without = async (): Promise<{ frame: CheckedFrame } | Refused> => {
    if (isKnown) return named(frame)
    if (readyOnly || !file.connectionId) return { refused: 'frame_not_read' }
    return named(await deps.db.withOrg(orgId, (tx) => rowOf(tx, file, node, new Date(deps.now())), { name: 'specs.figma.frame_waits' }))
  }

  const askedAt = new Date(deps.now())
  const state = fileStateOf(file, askedAt)
  if (state === 'disconnected' || state === 'paused' || state === 'waiting') return without()
  try {
    const session = await openConnection(deps.connections, orgId, file.connectionId!, AbortSignal.timeout(CALL_TIMEOUT_MS))
    const now = await askFile(session, key)
    if (isKnown && now.version === file.fileVersion) return named(frame, now.name)
    const answer = (await readFrames(session, key, [node], CALL_TIMEOUT_MS)).get(node)!
    if (answer === 'gone') return { refused: 'frame_not_found' }
    if (answer === 'too_large') return { refused: 'frame_too_large' }
    if (readyOnly && !answer.ready) return { refused: 'frame_not_ready' }
    return await deps.db.withOrg(
      orgId,
      async (tx) => {
        const row = await rowOf(tx, file, node, askedAt)
        await storeAnswer(tx, row.id, answer, known.policy, askedAt)
        // the other frames of the file may have changed too; without any, this reading is that of the file
        if (now.version !== file.fileVersion && !(await isFirstReading(tx, file.id, row.id, now, askedAt))) await askSoon(tx, [file.id], askedAt)
        return named((await findFrame(tx, file.id, node))!, now.name)
      },
      { name: 'specs.figma.frame_read' },
    )
  } catch (err) {
    if (err instanceof FigmaError) return isKnown ? named(frame) : { refused: 'frame_not_read' }
    const problem = connectionProblem(err)
    if (!problem) throw err
    if (problem instanceof BusyProblem) await noteWait(deps.db, orgId, file.connectionId!, problem, file.failures, askedAt)
    return without()
  }
}

async function rowOf(tx: OrgTx, file: FileRow, node: string, now: Date): Promise<FrameRow> {
  const row = await frameToName(tx, file, node, now)
  if (!row) throw new ApiError('limit_reached', `Sources name at most ${FIGMA_LIMITS.framesPerFile} frames of one file.`, { details: { limit: 'figma_frames_per_file', max: FIGMA_LIMITS.framesPerFile } })
  return row
}
