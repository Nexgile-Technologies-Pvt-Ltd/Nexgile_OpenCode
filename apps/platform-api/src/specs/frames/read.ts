/**
 * DSI-5 (#1099): reading frames of Figma again: `specs.figma.read` (every 15 seconds) asks for the files that are due, and
 * stores what became of each frame that a source names (store.ts).
 *
 * - **The file's version first.** Only when it moved, or a frame was not read yet, are frames read, all of a file in as few
 *   calls as they fit in. A file that several projects of an organisation show is read once.
 * - **Figma asks for time** (429 with `Retry-After`): no file of that connection is asked for until then, and the project's
 *   page and each source say so (`wait_until`). Any other failure is tried again after a growing time, a file that the
 *   account does not see (any more) the next day. What was read stays in each case.
 * - **Asked next** after a day, or when the webhook of the file says so (webhook.ts), which is made here where the token
 *   and the account may.
 * - **Pictures** follow their frame's content, one for each version. They are not looked at: when the organisation refuses
 *   personal data and a text of the frame holds some, no picture is kept.
 * - Several instances may run this at once: a file is held for as long as it is read (`lease_until`).
 *
 * The kill switch `specs.figma_frames` stops the reading; what was read stays and is shown.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { KnowledgeConnectionProblem, PersonalDataPolicy } from '@nexgile/platform-client'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { ApiError } from '../../http/errors.ts'
import { BusyProblem, ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { noteConnection, openConnection, type ConnectionDeps } from '../../knowledge/connections/service.ts'
import { problemOf, type ConnectionSession } from '../../knowledge/connections/session.ts'
import { personalDataOn, personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import { judgeText } from '../../knowledge/personal-data/texts.ts'
import { growingWaitMs, retryAfterAt } from '../../knowledge/sync-rules.ts'
import { SYNC_PLACES } from '../../knowledge/sync.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { readOnlyRow } from '../authz.ts'
import { tellOfChanges, type TellEnv } from '../source-changes/tell.ts'
import type { FrameContent } from './content.ts'
import { askFile, FigmaError, pictureAddresses, readFrames, readPicture, type FrameAnswer } from './figma.ts'
import { askAgain, ASK_EVERY_MS, namedFrames, picturesToMake, readLater, storeFrame, storePicture, uuidArray, type FrameRow } from './store.ts'
import { ensureWebhook, type HookDeps } from './webhook.ts'

export const FIGMA_FRAMES_FLAG = 'specs.figma_frames'
export const FIGMA_READ_JOB = 'specs.figma.read'
export const FIGMA_READ_EVERY_SECONDS = 15
export const FIGMA_SWEEP_JOB = 'specs.figma.sweep'

/** A run begins no further file after this time. */
const RUN_MS = 60_000
/** The longest that one file may take, and that it is held for. */
const FILE_MS = 8 * 60_000
const LEASE_MS = 10 * 60_000
const DUE_AT_ONCE = 100
const CONNECTIONS_AT_ONCE = 4
/** Reasons that an answer shows to be over. */
const MENDED: readonly KnowledgeConnectionProblem[] = ['credential_refused', 'credential_expired', 'unreachable', 'too_many_requests']

export interface FigmaMetrics {
  /** `figma_reads_total{result}`: `read`, `unchanged`, `waiting`, `closed`, `failed` */
  reads: Counter
  /** `figma_frames_total{result}`: `same`, `changed`, `gone`, `too_large` */
  frames: Counter
}

export interface FrameReadDeps {
  connections: ConnectionDeps
  objects: Pick<ObjectsService, 'putFromServer' | 'delete'>
  enabled(orgId: string): boolean
  publicUrl: string
  tell?: TellEnv
  metrics?: FigmaMetrics
}

type RunContext = Pick<JobContext, 'db' | 'log' | 'signal' | 'now'>
export type ReadResult = 'read' | 'unchanged' | 'waiting' | 'closed' | 'failed' | 'skipped'

// ── what may be stored ───────────────────────────────────────────────────────

/** Whether pictures of frames with such texts may be kept, and the content as it may be stored. */
export function allowedContent(content: FrameContent, policy: PersonalDataPolicy | null): { content: FrameContent; picture: boolean } {
  if (!policy) return { content, picture: true }
  let picture = true
  const parts = content.parts.map((p) => {
    if (!p.text) return p
    try {
      // nobody is there to ask, so what the policy asks about is hidden
      const { text } = judgeText(policy, p.text, { person: false, hide: true })
      return text === p.text ? p : { ...p, text }
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'personal_data_refused')) throw err
      picture = false
      return { ...p, text: '…' }
    }
  })
  return { content: { ...content, parts }, picture }
}

/** Stores an answer of Figma as the organisation's rules allow. */
export async function storeAnswer(tx: OrgTx, frameId: string, answer: Exclude<FrameAnswer, 'too_large'>, policy: PersonalDataPolicy | null, askedAt: Date) {
  if (answer === 'gone') return storeFrame(tx, frameId, 'gone', askedAt)
  const { content, picture } = allowedContent(answer.content, policy)
  const followed = await storeFrame(tx, frameId, { content, ready: answer.ready }, askedAt)
  if (!picture) for (const p of await picturesToMake(tx, [frameId])) await storePicture(tx, frameId, p.version, null)
  return followed
}

export const policyOf = async (tx: OrgTx): Promise<PersonalDataPolicy | null> => (personalDataOn(tx.orgId) ? personalDataPolicy(tx) : null)

// ── waiting ──────────────────────────────────────────────────────────────────

/** Figma asked for time: nothing is asked through the connection until then. */
export async function noteWait(db: Db, orgId: string, connectionId: string, problem: BusyProblem, failures: number, now: Date): Promise<Date> {
  const until = retryAfterAt(problem.retryAfter, now) ?? new Date(now.getTime() + growingWaitMs(failures + 1))
  await db.withOrg(
    orgId,
    (tx) => tx.named('specs.figma.wait')`
      update figma_files set wait_until = ${until}, problem = 'too_many_requests', updated_at = ${now} where org_id = ${orgId} and connection_id = ${connectionId} and (wait_until is null or wait_until < ${until})`,
    { name: 'specs.figma.wait' },
  )
  return until
}

// ── one file ─────────────────────────────────────────────────────────────────

interface Due {
  orgId: string
  connectionId: string
  key: string
}
interface HeldFile {
  id: string
  fileVersion: string | null
  failures: number
}
interface Held {
  /** Until when, which is also when the file is due again, unless somebody has it asked for meanwhile. */
  until: Date
  files: HeldFile[]
  frames: FrameRow[]
  policy: PersonalDataPolicy | null
}

/**
 * Holds the rows of the file that are due, for each project that shows it. They are due again when the lease ends: a
 * message from Figma, or a source that names a frame, sets it to now meanwhile, which `letGo` then finds.
 */
async function hold(tx: OrgTx, due: Due, now: Date): Promise<Held | null> {
  const until = new Date(now.getTime() + LEASE_MS)
  const files = await tx.named('specs.figma.hold')<HeldFile>`
    update figma_files set lease_until = ${until}, due_at = ${until}
    where org_id = ${tx.orgId} and id in (
      select m.id from figma_files m join spec_projects p on p.id = m.project_id and p.org_id = m.org_id
      where m.org_id = ${tx.orgId} and m.connection_id = ${due.connectionId} and m.file_key = ${due.key} and m.removed_at is null and m.due_at is not null and p.archived_at is null and not ${readOnlyRow(tx)}
        and (m.lease_until is null or m.lease_until <= ${now}) and (m.wait_until is null or m.wait_until <= ${now})
      order by m.id for update of m skip locked)
    returning id, file_version as "fileVersion", failures`
  if (files.length === 0) return null
  const ids = files.map((f) => f.id)
  const frames = await namedFrames(tx, ids)
  if (frames.length > 0) return { until, files, frames, policy: await policyOf(tx) }
  // the last source that named a frame of it was taken away. In this transaction, so that whoever names one from here on finds that nobody asks for the file
  await tx.named('specs.figma.nothing_named')`
    update figma_files set lease_until = null, due_at = null, problem = null, failures = 0, updated_at = ${now} where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  return null
}

export function createFileReader(deps: FrameReadDeps) {
  const hooks = (ctx: RunContext): HookDeps => ({ db: ctx.db, connections: deps.connections, publicUrl: deps.publicUrl })

  /** Asks for one file and stores what came. */
  return async function readFile(due: Due, ctx: RunContext): Promise<ReadResult> {
    const { orgId, connectionId, key } = due
    const inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(orgId, work, { name: `specs.figma.${name}` })
    const held = await inTx('hold', (tx) => hold(tx, due, ctx.now()))
    if (!held) return 'skipped'
    const ids = held.files.map((f) => f.id)
    // one that was asked for since stays due: what changed, or was named, may not be in what was read
    const letGo = (set: { dueAt: Date; problem: string | null; failures: number }) =>
      inTx('let_go', (tx) => tx.named('specs.figma.let_go')`
        update figma_files set lease_until = null, due_at = case when due_at = ${held.until} then ${set.dueAt}::timestamptz else least(due_at, ${set.dueAt}::timestamptz) end, problem = ${set.problem}, failures = ${set.failures}, updated_at = ${ctx.now()}
        where org_id = ${orgId} and id = any(${uuidArray(ids)}::uuid[]) and connection_id = ${connectionId}`)
    const failures = Math.max(...held.files.map((f) => f.failures))
    const later = (ms: number) => new Date(ctx.now().getTime() + ms)
    try {
      const session = await openConnection(deps.connections, orgId, connectionId, AbortSignal.any([ctx.signal, AbortSignal.timeout(FILE_MS)]))
      const { result, tooLarge } = await ask(held, session, key, ctx, inTx)
      await pictures(held.frames, session, due, ctx, inTx)
      await ensureWebhook(hooks(ctx), session, { orgId, key, fileIds: ids }, ctx)
      await letGo({ dueAt: later(ASK_EVERY_MS), problem: tooLarge ? 'frame_too_large' : null, failures: 0 })
      await noteConnection(deps.connections, orgId, connectionId, null, MENDED)
      return result
    } catch (err) {
      if (err instanceof FigmaError) {
        await letGo({ dueAt: later(err.code === 'file_closed' ? ASK_EVERY_MS : growingWaitMs(failures + 1)), problem: err.code, failures: failures + 1 })
        return err.code === 'file_closed' ? 'closed' : 'failed'
      }
      const problem = connectionProblem(err)
      if (problem instanceof BusyProblem) {
        const until = await noteWait(ctx.db, orgId, connectionId, problem, failures, ctx.now())
        await letGo({ dueAt: ctx.now(), problem: problem.code, failures: failures + 1 })
        ctx.log.info('Figma asked for time', { event: 'specs.figma_waiting', org_id: orgId, connection_id: connectionId, until: until.toISOString(), named: problem.retryAfter !== null })
        return 'waiting'
      }
      await letGo({ dueAt: later(growingWaitMs(failures + 1)), problem: problem?.code ?? 'internal', failures: failures + 1 })
      if (problem) await noteConnection(deps.connections, orgId, connectionId, problem.code)
      ctx.log.warn('A file in Figma could not be read', { event: 'specs.figma_read_failed', org_id: orgId, connection_id: connectionId, code: problem?.code ?? 'internal', error: problem ? undefined : err instanceof Error ? err.name : 'unknown' })
      return 'failed'
    }
  }

  type InTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => Promise<T>

  async function ask(held: Held, session: ConnectionSession, key: string, ctx: RunContext, inTx: InTx): Promise<{ result: 'read' | 'unchanged'; tooLarge: boolean }> {
    const askedAt = ctx.now()
    const facts = await askFile(session, key)
    const moved = new Set(held.files.filter((f) => f.fileVersion !== facts.version).map((f) => f.id))
    const wanted = held.frames.filter((f) => moved.has(f.fileId) || f.state === 'waiting')
    const answers = await readFrames(session, key, [...new Set(wanted.map((f) => f.node))])
    const frames = Map.groupBy(wanted, (f) => f.fileId)
    let tooLarge = false
    for (const file of held.files) {
      await inTx('store', async (tx) => {
        for (const frame of frames.get(file.id) ?? []) {
          const answer = answers.get(frame.node)!
          if (answer === 'too_large') {
            tooLarge = true
            deps.metrics?.frames.inc({ result: 'too_large' })
            continue
          }
          const { isNew, gone } = await storeAnswer(tx, frame.id, answer, held.policy, askedAt)
          deps.metrics?.frames.inc({ result: gone > 0 ? 'gone' : isNew && frame.version > 0 ? 'changed' : 'same' })
        }
        await tellOfChanges(tx, deps.tell ?? {}, { figmaFileId: file.id })
        if (moved.has(file.id)) await readLater(tx, file.id, (frames.get(file.id) ?? []).map((f) => f.id), askedAt)
        await tx.named('specs.figma.asked')`
          update figma_files set name = ${facts.name}, file_version = ${facts.version}, asked_at = ${askedAt}, wait_until = null, updated_at = ${askedAt} where org_id = ${tx.orgId} and id = ${file.id}`
      })
    }
    return { result: wanted.length > 0 ? 'read' : 'unchanged', tooLarge }
  }

  async function pictures(frames: readonly FrameRow[], session: ConnectionSession, { orgId, key }: Due, ctx: RunContext, inTx: InTx): Promise<void> {
    const wanted = await inTx('pictures', (tx) => picturesToMake(tx, frames.map((f) => f.id)))
    if (wanted.length === 0) return
    const byNode = Map.groupBy(wanted, (w) => w.node)
    const addresses = await pictureAddresses(session, key, [...byNode].map(([id, [first]]) => ({ id, width: first!.width, height: first!.height })))
    for (const [node, versions] of byNode) {
      if (ctx.signal.aborted) return
      const address = addresses.get(node)
      const bytes = address ? await readPicture(session, address) : null
      for (const { frameId, version } of versions) {
        const id = bytes && (await keep(bytes, orgId, frameId))
        const stored = await inTx('picture', (tx) => storePicture(tx, frameId, version, id))
        if (id && !stored) await inTx('picture_drop', (tx) => deps.objects.delete(tx, orgId, id))
      }
    }
  }

  /** Null when the organisation's storage is full. */
  async function keep(bytes: Uint8Array, orgId: string, frameId: string): Promise<string | null> {
    try {
      const object = await deps.objects.putFromServer({ orgId, class: 'figma_picture', fileName: 'frame.png', contentType: 'image/png', body: bytes, createdBy: null, ownerRef: `figma_frame:${frameId}` })
      return object.id
    } catch (err) {
      if (err instanceof ApiError && err.code === 'quota_exceeded') return null
      throw err
    }
  }
}

/** The error as a problem of the connection; null when it is something else, such as our database. */
export function connectionProblem(err: unknown): ConnectionProblem | null {
  try {
    return problemOf(err)
  } catch {
    return null
  }
}

// ── the job ──────────────────────────────────────────────────────────────────

async function dueFiles(db: Db, now: Date, leaveOut: readonly string[]): Promise<Due[]> {
  return db.system(
    'specs.figma_due',
    (tx) => tx.named('specs.figma.due')<Due>`
      select m.org_id as "orgId", m.connection_id as "connectionId", m.file_key as key
      from figma_files m join knowledge_connections c on c.id = m.connection_id and c.org_id = m.org_id join organizations o on o.id = m.org_id join spec_projects p on p.id = m.project_id and p.org_id = m.org_id
      where m.due_at <= ${now} and m.connection_id is not null and m.removed_at is null and (m.lease_until is null or m.lease_until <= ${now}) and (m.wait_until is null or m.wait_until <= ${now})
        and c.state <> 'paused' and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and p.archived_at is null and not ${readOnlyRow(tx)} and m.org_id <> all(${uuidArray(leaveOut)}::uuid[])
      group by 1, 2, 3 order by min(m.due_at) limit ${DUE_AT_ONCE}`,
    { name: 'specs.figma.due' },
  )
}

/** Reads the files that are due, each at most once; answers how many came to what. */
export async function readDueFiles(deps: FrameReadDeps, ctx: RunContext, runMs = RUN_MS): Promise<Partial<Record<ReadResult, number>>> {
  const until = performance.now() + runMs
  const results: Partial<Record<ReadResult, number>> = {}
  const readFile = createFileReader(deps)
  const leaveOut: string[] = []
  let due = await dueFiles(ctx.db, ctx.now(), leaveOut)
  const off = [...new Set(due.map((d) => d.orgId))].filter((id) => !deps.enabled(id))
  if (off.length > 0) due = await dueFiles(ctx.db, ctx.now(), off)
  // the files of one connection one after the other: when Figma asks for time, the rest wait too
  const connections = [...Map.groupBy(due.filter((d) => deps.enabled(d.orgId)), (d) => d.connectionId).values()]
  const work = async () => {
    for (let files = connections.shift(); files; files = connections.shift()) {
      for (const file of files) {
        if (ctx.signal.aborted || performance.now() > until) return
        const result = await readFile(file, ctx)
        results[result] = (results[result] ?? 0) + 1
        if (result !== 'skipped') deps.metrics?.reads.inc({ result })
        if (result === 'waiting') break
      }
    }
  }
  await Promise.all(Array.from({ length: CONNECTIONS_AT_ONCE }, work))
  return results
}

const KEPT_WITHOUT_USE_MS = 24 * 3_600_000

/**
 * Once a day: frames that no source names any more, files that were taken off a project and hold none, and pictures
 * whose version is gone (a newer one came, or the project, the file or the copy was deleted). A file that a source names again is
 * asked for again (`askAgain`).
 */
export async function sweepFrames(deps: Pick<FrameReadDeps, 'objects'>, ctx: Pick<RunContext, 'db' | 'log' | 'signal'> & { now(): Date }): Promise<{ frames: number; pictures: number }> {
  const before = new Date(ctx.now().getTime() - KEPT_WITHOUT_USE_MS)
  const out = { frames: 0, pictures: 0 }
  await ctx.db.system('specs.figma_due', (tx) => askAgain(tx, ctx.now()), { name: 'specs.figma.ask_again' })
  const { orgs, pictures } = await ctx.db.system(
    'retention.sweep',
    async (tx) => ({
      orgs: await tx.named('specs.figma.sweep_orgs')<{ orgId: string }>`
        select distinct f.org_id as "orgId" from figma_frames f where f.created_at < ${before} and not exists (select 1 from requirement_source_frames s where s.org_id = f.org_id and s.frame_id = f.id)
        union select org_id from figma_files where removed_at < ${before}`,
      pictures: await tx.named('specs.figma.sweep_pictures')<{ orgId: string; id: string }>`
        select o.org_id as "orgId", o.id from objects o where o.class = 'figma_picture' and o.state = 'ready' and o.created_at < ${before}
          and not exists (select 1 from figma_frame_versions v where v.picture_id = o.id) order by o.created_at limit 1000`,
    }),
    { name: 'specs.figma.sweep' },
  )
  for (const { orgId } of orgs) {
    if (ctx.signal.aborted) return out
    out.frames += await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const gone = await tx.named('specs.figma.sweep_frames')`
          delete from figma_frames f where f.org_id = ${orgId} and f.created_at < ${before} and not exists (select 1 from requirement_source_frames s where s.org_id = f.org_id and s.frame_id = f.id) returning 1`
        await tx.named('specs.figma.sweep_files')`delete from figma_files m where m.org_id = ${orgId} and m.removed_at < ${before} and not exists (select 1 from figma_frames f where f.org_id = m.org_id and f.file_id = m.id)`
        return gone.length
      },
      { name: 'specs.figma.sweep_org' },
    )
  }
  for (const { orgId, id } of pictures) {
    if (ctx.signal.aborted) return out
    await ctx.db.withOrg(orgId, (tx) => deps.objects.delete(tx, orgId, id), { name: 'specs.figma.sweep_picture' })
    out.pictures++
  }
  return out
}

export function registerFigmaJobs(registry: JobRegistry, deps: FrameReadDeps | (() => FrameReadDeps)): void {
  if (registry.has(FIGMA_READ_JOB)) return
  const now = () => (typeof deps === 'function' ? deps() : deps)
  registry.register(FIGMA_READ_JOB, {
    samplePayload: {},
    schedule: { everySeconds: FIGMA_READ_EVERY_SECONDS },
    maxAttempts: 1,
    places: SYNC_PLACES,
    async handler(_payload, ctx) {
      const results = await readDueFiles(now(), ctx)
      if (Object.keys(results).length > 0) log(ctx.log, results)
    },
  })
  registry.register(FIGMA_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 24 * 3600 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const swept = await sweepFrames(now(), ctx)
      if (swept.frames + swept.pictures > 0) ctx.log.info('Frames of Figma that nothing names were deleted', { event: 'specs.figma_swept', ...swept })
    },
  })
}

const log = (logger: Logger, results: Partial<Record<ReadResult, number>>) => logger.info('Files in Figma asked for', { event: 'specs.figma_read', ...results })
