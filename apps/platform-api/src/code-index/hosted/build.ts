/**
 * How an index comes to the platform (WIS-1): `code_index.hosted_pass` looks at every row whose time has come and takes each a step further.
 *
 *   waiting ──▶ index: starting, cloning, indexing, writing, storing ──▶ graph: the same ──▶ ready
 *      ▲                                 │                                   │
 *      └──── a push, "Build now" ◀── failed: again, later and later          └─ no graph: words and names are found all the same
 *
 * - One worker has a row at a time (`claimRow`), and what it stores counts only while it still has it (`putFile`, `saveRow`). Nothing is kept in a process: when one is
 *   killed its claim ends after a minute, and the next look goes on from the row. The machine knows the build by its number (`ask`), so whoever asks again gets the
 *   work that is already done, and a machine that was started again begins anew.
 * - The machine never sends anything by itself: the platform asks how far it is, and takes the file in pieces of 4 MB. Each file is sealed here with a key of its own
 *   and goes into the storage in parts. The one before stays until the new one is there, and goes in the same transaction.
 * - The index comes first, the graph after it: words are found while the graph is made, and it may be of a commit before.
 * - A machine has two repositories at work, no more: the others wait for their turn, the push that waits longest first.
 *
 * Logs, metrics and rows carry ids, sizes, short commits and codes: never a name, a path, or a word that Git or the code said.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { CODE_PACK_ERRORS, CODE_PACK_LIMITS, type CodePackAnswer, type CodePackError, type CodePackKind, type CodePackPiece } from '@nexgile/shared/protocol'
import { ApiError } from '../../http/errors.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../../modules/runners/errors.ts'
import { getWorkspace } from '../../modules/runners/store.ts'
import type { ServerUploadRef } from '../../modules/storage/objects-service.ts'
import { callCodeIndex } from '../env.ts'
import type { HostedCodeEnv } from './env.ts'
import { sealKey } from './keys.ts'
import { CODE_INDEX_CONTENT_TYPE } from './object-class.ts'
import { KEY_BYTES, sealedSize, Sealer } from './seal.ts'
import { atWorkIn, callNext, claimRow, ClaimLostError, dueRows, hasWork, keepClaim, keepUpload, putFile, readFiles, saveRow, type HostedChanges, type HostedPlace, type HostedRow } from './store.ts'

/** A worker that says nothing for so long is gone: another one takes the row. Longer than one call to the machine, or one part on its way into the storage. */
export const CLAIM_MS = 60_000
const CALL_MS = 25_000
const SOON_MS = 2_000
/** A small repository is read in a second: what was asked a moment ago is waited for, instead of the next look. */
const MOMENT_MS = 3_000
const PLACE_MS = 15_000
/** A machine that starts, or whose connection is away. */
const STARTING_MS = 3_000
/** A machine that says nothing for so long is lost. */
export const SILENT_MS = 10 * 60_000
/** Repositories that one machine works on at a time. */
export const IN_A_MACHINE = 2
/** Rows that one look takes further at the same time. */
const AT_ONCE = 6
const STEPS_IN_A_ROW = 6
/** A part of an upload has at least 5 MiB, but for the last one. */
const PART_BYTES = 8 * 1024 * 1024
/** After the first failure, the second, and so on; then once a day. */
const AGAIN_MS = [2 * 60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000, 24 * 60 * 60_000] as const
/** What no second try soon would change: the next push, "Build now", or a day. */
const LASTING: ReadonlySet<string> = new Set<HostedError>(['auth_failed', 'not_found', 'too_large', 'empty', 'kept_out', 'runner_too_old'])
/** Of these the first one may pass: a Git host needs a moment until it knows a repository that was just made or just opened to us. */
const MAY_PASS: ReadonlySet<string> = new Set<HostedError>(['auth_failed', 'not_found'])

/** Why an index could not be made: what the machine says, and what the platform finds out itself. */
export const HOSTED_ERRORS = [...CODE_PACK_ERRORS, 'kept_out', 'machine_failed', 'machine_lost', 'runner_too_old', 'not_stored'] as const
export type HostedError = (typeof HOSTED_ERRORS)[number]

interface Held {
  env: HostedCodeEnv
  orgId: string
  row: HostedRow
  claim: string
}
/** Look again at once. */
type Again = boolean

const later = (at: Date, ms: number) => new Date(at.getTime() + ms)

/** One look at every row that is due. */
export async function advanceIndexes(env: HostedCodeEnv): Promise<{ rows: number; failed: number }> {
  const due = await dueRows(env.db, new Date(env.now()))
  let next = 0
  let failed = 0
  const worker = async () => {
    for (let place = due[next++]; place; place = due[next++]) {
      try {
        await advanceIndex(env, place)
      } catch (error) {
        failed++
        env.logger.error('The code index of a repository could not be taken further', {
          event: 'hosted_code.step_failed', org_id: place.orgId, repository_id: place.repositoryId, error_message: error instanceof Error ? error.message.slice(0, 300) : 'error',
        })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, due.length) }, worker))
  return { rows: due.length, failed }
}

export async function advanceIndex(env: HostedCodeEnv, { orgId, repositoryId }: HostedPlace): Promise<void> {
  for (let i = 0; i < STEPS_IN_A_ROW; i++) {
    const at = new Date(env.now())
    const taken = await env.db.withOrg(orgId, (tx) => claimRow(tx, repositoryId, at, CLAIM_MS), { name: 'hosted_code.claim' })
    if (!taken) return
    try {
      if (!(await step({ env, orgId, ...taken }, i > 0))) return
    } catch (error) {
      if (error instanceof ClaimLostError) return
      throw error
    }
  }
}

const inOrg = <T>({ env, orgId }: Held, work: (tx: OrgTx, at: Date) => Promise<T>): Promise<T> => env.db.withOrg(orgId, (tx) => work(tx, new Date(env.now())), { name: 'hosted_code.advance' })

/** Stores a step and gives the row back until `ms` from now. */
const rest = async (held: Held, changes: HostedChanges, ms: number): Promise<Again> => {
  await inOrg(held, (tx, at) => saveRow(tx, held, changes, later(at, ms), at))
  return false
}

/** `isNew`: what is asked of the machine was decided a moment ago. */
async function step(held: Held, isNew: boolean): Promise<Again> {
  const { env, orgId, row } = held
  if (row.state === 'off' || row.state === 'over_limit') {
    await inOrg(held, (tx, at) => saveRow(tx, held, {}, null, at))
    return false
  }
  // Switched off, or no machines here: nothing is lost, and nothing is done
  if (!env.machines || !env.flagOn(orgId)) return rest(held, {}, 10 * 60_000)
  return row.ask === null ? begin(held) : follow(held, row.ask, row.doing!, isNew)
}

// ---- a machine, and a number for the work ----

async function begin(held: Held): Promise<Again> {
  const { env, orgId, row } = held
  const machines = env.machines!
  const { kick, wake } = await inOrg(held, async (tx, at): Promise<{ kick: string[]; wake: string | null }> => {
    const waits = (ms: number) => saveRow(tx, held, { state: row.state === 'ready' ? 'ready' : 'waiting', step: 'place' }, later(at, ms), at)
    const place = await machines.place(tx, row.repositoryId)
    if ('refused' in place) {
      if (place.refused === 'kept_out') await failed(held, tx, at, 'kept_out')
      else await waits(PLACE_MS)
      return { kick: place.kick, wake: null }
    }
    if ((await atWorkIn(tx, place.workspaceId)) >= IN_A_MACHINE) {
      await waits(PLACE_MS * 2)
      return { kick: place.kick, wake: null }
    }
    if (!place.isAwake && !place.kick.includes(place.workspaceId) && !(await machines.hasRoom(tx, place.workspaceId))) {
      await waits(PLACE_MS)
      return { kick: place.kick, wake: null }
    }
    await saveRow(
      tx, held,
      {
        state: 'working', step: 'starting', doing: 'index', ask: crypto.randomUUID(), begunAt: at, heardAt: at, workspaceId: place.workspaceId, buildingCommit: row.wantedCommit, buildingAt: row.wantedAt, error: null,
      },
      later(at, place.isAwake ? 0 : STARTING_MS), at, { takesWanted: true },
    )
    return { kick: place.kick, wake: place.isAwake ? null : place.workspaceId }
  })
  for (const id of kick) await machines.kick(orgId, id)
  if (wake && !kick.includes(wake)) await wakeUp(held, wake)
  return true
}

/** False: it cannot start now, and it is tried again. */
async function wakeUp({ env, orgId, row }: Held, workspaceId: string): Promise<boolean> {
  try {
    await env.machines!.wake(orgId, workspaceId)
    return true
  } catch (error) {
    if (!(error instanceof WorkspaceUnavailableError)) throw error
    env.logger.info('The machine of the code index cannot start now', { event: 'hosted_code.machine_waits', org_id: orgId, repository_id: row.repositoryId, workspace_id: workspaceId, reason: error.reason })
    return false
  }
}

// ---- asking the machine ----

async function follow(held: Held, ask: string, kind: CodePackKind, isNew: boolean): Promise<Again> {
  const { env, orgId, row } = held
  if (row.workspaceId === null) return anew(held)
  const { workspaceId, repositoryId, buildingCommit } = row
  const look = async () =>
    packAnswer(await callCodeIndex<unknown>(env, { orgId, workspaceId }, 'codebaseIndex:pack', [{ repositoryId, kind, ask, ...(buildingCommit ? { commit: buildingCommit } : {}) }], { timeoutMs: CALL_MS }))
  let answer: CodePackAnswer | null
  try {
    answer = await look()
    for (const until = performance.now() + (env.momentMs ?? MOMENT_MS); isNew && answer?.state === 'making' && performance.now() < until; answer = await look()) await Bun.sleep(250)
  } catch (error) {
    if (!(error instanceof RunnerCallError)) throw error
    return unanswered(held, error)
  }
  if (!answer) return ended(held, kind, 'index_failed')
  const heardAt = new Date(env.now())
  if (answer.state === 'making') return rest(held, { step: answer.step, heardAt }, SOON_MS)
  if (answer.state === 'failed') {
    // The push it was for was taken back meanwhile: the newest one there is
    if (answer.code === 'commit_not_found' && row.buildingCommit !== null) return rest(held, { buildingCommit: null, ask: crypto.randomUUID(), heardAt }, 0).then(() => true)
    return ended(held, kind, answer.code)
  }
  return store(held, kind, answer)
}

/** What a machine says, with only what it can say; null for anything else. */
export function packAnswer(raw: unknown): CodePackAnswer | null {
  const a = raw as Partial<Record<string, unknown>> | null
  const whole = (v: unknown, min = 0): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min
  if (!a || typeof a !== 'object') return null
  if (a.state === 'making') return a.step === 'cloning' || a.step === 'indexing' || a.step === 'writing' ? { state: 'making', step: a.step } : null
  if (a.state === 'failed') return { state: 'failed', code: CODE_PACK_ERRORS.includes(a.code as CodePackError) ? (a.code as CodePackError) : 'index_failed' }
  if (a.state !== 'ready' || typeof a.commit !== 'string' || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(a.commit) || typeof a.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(a.sha256)) return null
  if (!whole(a.bytes, 1) || !whole(a.files) || !whole(a.filesTotal) || !whole(a.version, 1)) return null
  return { state: 'ready', commit: a.commit, bytes: a.bytes, sha256: a.sha256, files: Math.min(a.files, 2_147_483_647), filesTotal: Math.min(a.filesTotal, 2_147_483_647), version: a.version }
}

async function unanswered(held: Held, error: RunnerCallError): Promise<Again> {
  const { env, orgId, row } = held
  if (error.reason === 'refused' && error.detail === 'channel_not_allowed') return ended(held, row.doing!, 'runner_too_old')
  const at = env.now()
  const isSilent = at - (row.heardAt?.getTime() ?? at) > SILENT_MS
  if (error.reason !== 'workspace_unavailable') return isSilent ? ended(held, row.doing!, 'machine_lost') : rest(held, {}, STARTING_MS)
  const ws = await inOrg(held, (tx) => getWorkspace(tx, row.workspaceId!))
  // It was deleted, or gave up: the next try finds another one
  if (!ws || ws.desiredState === 'deleted' || ws.state === 'failed') return ended(held, row.doing!, 'machine_failed')
  if (isSilent) return ended(held, row.doing!, 'machine_lost')
  // It was put to sleep in the middle, for a person or by its own clock
  if (ws.desiredState === 'stopped' && (ws.state !== 'stopped' || !(await inOrg(held, (tx) => env.machines!.hasRoom(tx, ws.id))) || !(await wakeUp(held, ws.id)))) {
    return rest(held, { step: 'place', heardAt: new Date(at) }, PLACE_MS)
  }
  env.logger.debug?.('The machine of the code index starts', { event: 'hosted_code.machine_starts', org_id: orgId, workspace_id: ws.id, state: ws.state })
  return rest(held, { step: 'starting' }, STARTING_MS)
}

/** The work begins from the start: its machine is gone. */
const anew = async (held: Held): Promise<Again> => {
  await inOrg(held, (tx, at) => saveRow(tx, held, { ask: null, doing: null, step: null, state: 'waiting' }, at, at, { givesBack: true }))
  return true
}

// ---- its end ----

/** Times that one build asks for a larger machine: a rule about sizes may take it back at each start. */
const LARGER_AT_MOST = 3

/** True: the machine was too small for the file, and it is asked for once more in a larger one. */
async function getsLarger(held: Held): Promise<boolean> {
  const { env, orgId, row } = held
  const { workspaceId } = row
  if (!workspaceId || !env.machines || row.tries >= LARGER_AT_MOST) return false
  const isLarger = await inOrg(held, async (tx, at) => {
    if (!(await env.machines!.enlarge(tx, workspaceId))) return false
    await saveRow(tx, held, { step: 'starting', ask: crypto.randomUUID(), heardAt: at, tries: row.tries + 1 }, later(at, STARTING_MS), at)
    return true
  })
  if (!isLarger) return false
  env.logger.info('The machine of the code index gets more memory', { event: 'hosted_code.machine_enlarged', org_id: orgId, repository_id: row.repositoryId, workspace_id: workspaceId })
  await env.machines.kick(orgId, workspaceId)
  return true
}

async function ended(held: Held, kind: CodePackKind, code: HostedError): Promise<Again> {
  const { env, orgId, row } = held
  if (code === 'memory' && (await getsLarger(held))) return false
  env.metrics.builds.inc({ kind, result: code })
  env.logger.warn('A file of the code index could not be made', { event: 'hosted_code.failed', org_id: orgId, repository_id: row.repositoryId, kind, code, tries: row.tries + 1 })
  await inOrg(held, async (tx, at) => {
    // Without a graph the index is good, too: who calls something is asked in a workspace
    if (kind === 'graph') await saveRow(tx, held, { ...DONE, graphError: code }, null, at)
    else await failed(held, tx, at, code)
    await callNext(tx, at)
  })
  await toSleep(held)
  return false
}

const DONE = { state: 'ready', step: null, doing: null, ask: null, begunAt: null, buildingCommit: null, buildingAt: null, tries: 0, error: null } as const satisfies HostedChanges

async function failed(held: Held, tx: OrgTx, at: Date, code: HostedError): Promise<void> {
  const { row } = held
  const wait = LASTING.has(code) && !(row.tries === 0 && MAY_PASS.has(code)) ? AGAIN_MS.at(-1)! : AGAIN_MS[Math.min(row.tries, AGAIN_MS.length - 1)]!
  await saveRow(
    tx, held, { state: 'failed', step: null, doing: null, ask: null, begunAt: null, buildingCommit: null, buildingAt: null, tries: Math.min(row.tries + 1, 1_000), error: code }, later(at, wait), at, { givesBack: true },
  )
}

/** Where nothing is left to do, the machine gives its place back. */
async function toSleep(held: Held): Promise<void> {
  const { env, orgId, row } = held
  const { workspaceId } = row
  if (!workspaceId) return
  const isResting = await inOrg(held, async (tx, at) => !(await hasWork(tx, later(at, 3 * 60_000))) && env.machines!.rest(tx, workspaceId))
  if (isResting) await env.machines!.kick(orgId, workspaceId)
}

async function store(held: Held, kind: CodePackKind, answer: Extract<CodePackAnswer, { state: 'ready' }>): Promise<Again> {
  const { env, orgId, row, claim } = held
  /** What is on its way into the storage, as the row notes it: whoever takes the row from a worker that was killed drops it. */
  let left: ServerUploadRef | null = row.uploadId && row.uploadObjectId ? { orgId, class: 'code_index', objectId: row.uploadObjectId, uploadId: row.uploadId } : null
  /** Its parts, and what was joined of them a moment before the row. Nobody else can store it: the claim is here. */
  const drop = async () => {
    if (left) await env.objects.dropServerUpload(left)
    left = null
  }
  /** Nothing is left to make. */
  let isWhole = kind === 'graph'
  const noted = () => ({ uploadId: left?.uploadId ?? null, uploadObjectId: left?.objectId ?? null })
  try {
    await inOrg(held, (tx, at) => keepClaim(tx, row.repositoryId, claim, later(at, CLAIM_MS)))
    await drop()
    const upload = await env.objects.beginServerUpload({ orgId, class: 'code_index', contentType: CODE_INDEX_CONTENT_TYPE })
    left = upload
    await inOrg(held, (tx, at) => keepUpload(tx, row.repositoryId, claim, upload, later(at, CLAIM_MS)))
    const sent = await send(held, kind, answer, upload)
    if (!sent) {
      // The machine was started again, or made another file meanwhile: it is asked anew, with a number of its own
      await drop()
      return rest(held, { step: 'writing', ask: crypto.randomUUID(), ...noted() }, SOON_MS)
    }
    await env.objects.finishServerUpload(
      { ...upload, ...sent, sizeBytes: sealedSize(answer.bytes), fileName: `code-${kind}`, contentType: CODE_INDEX_CONTENT_TYPE, createdBy: null, ownerRef: `repository:${row.repositoryId}` },
      async (tx, object) => {
        const at = new Date(env.now())
        const keyEncrypted = await sealKey(env.keys, tx, row.repositoryId, kind, sent.key)
        const before = await putFile(tx, held, {
          kind, objectId: object.id, keyEncrypted, commit: answer.commit, version: answer.version, files: answer.files, filesTotal: answer.filesTotal, bytes: answer.bytes, pushedAt: row.buildingAt, builtAt: at,
        })
        if (before?.objectId) await env.objects.delete(tx, orgId, before.objectId)
        const uploadGone = { uploadId: null, uploadObjectId: null }
        // A machine that was at this commit already when it made the graph for the push before: only the index had to follow
        if (before && before.commit !== answer.commit) isWhole ||= (await readFiles(tx, [row.repositoryId], 'graph'))[0]?.commit === answer.commit
        if (!isWhole) await saveRow(tx, held, { ...uploadGone, doing: 'graph', step: 'writing', ask: crypto.randomUUID(), buildingCommit: answer.commit, heardAt: at, error: null, tries: 0 }, at, at, { has: answer.commit })
        else {
          await saveRow(tx, held, { ...uploadGone, ...DONE, graphError: null }, null, at, kind === 'index' ? { has: answer.commit } : {})
          await callNext(tx, at)
        }
      },
    )
  } catch (error) {
    // Where it cannot be dropped now, the row goes on noting it
    await drop().catch(() => {})
    if (error instanceof ClaimLostError) throw error
    const after = { ...held, row: { ...row, ...noted() } }
    if (error instanceof RunnerCallError) return unanswered(after, error)
    if (error instanceof ApiError && error.code === 'payload_too_large') return ended(after, kind, 'not_stored')
    // The storage is away for a moment, or for longer: the machine keeps the file for half an hour
    env.logger.warn('A file of the code index could not be stored', { event: 'hosted_code.not_stored', org_id: orgId, repository_id: row.repositoryId, kind, error_message: error instanceof Error ? error.message.slice(0, 300) : 'error' })
    return rest(after, { step: 'storing', heardAt: new Date(env.now()) }, PLACE_MS)
  }
  const now = env.now()
  env.metrics.builds.inc({ kind, result: 'ok' })
  if (row.begunAt) env.metrics.buildSeconds.observe({ kind }, (now - row.begunAt.getTime()) / 1000)
  if (kind === 'index' && row.buildingAt) env.metrics.ageSeconds.observe(undefined, (now - row.buildingAt.getTime()) / 1000)
  env.logger.info('A file of the code index was stored', {
    event: 'hosted_code.stored', org_id: orgId, repository_id: row.repositoryId, kind, commit: answer.commit.slice(0, 12), files: answer.files, bytes: answer.bytes,
    ...(row.begunAt ? { seconds: Math.round((now - row.begunAt.getTime()) / 1000) } : {}), ...(row.buildingAt ? { age_seconds: Math.round((now - row.buildingAt.getTime()) / 1000) } : {}),
  })
  if (isWhole) await toSleep(held)
  return !isWhole
}

/** Takes the file piece by piece from the machine, seals it, and puts it into the storage in parts. Null: the machine has it no more, or it is not the one it named. */
async function send(held: Held, kind: CodePackKind, answer: Extract<CodePackAnswer, { state: 'ready' }>, upload: ServerUploadRef): Promise<{ key: Uint8Array; partCount: number; sha256: string } | null> {
  const { env, orgId, row, claim } = held
  const key = randomBytes(KEY_BYTES)
  const sealer = new Sealer(key, answer.bytes)
  const [plainHash, sealedHash] = [createHash('sha256'), createHash('sha256')]
  let waiting: Buffer[] = []
  let held_ = 0
  let partCount = 0
  const put = async (isLast: boolean) => {
    if (held_ < PART_BYTES && !(isLast && held_ > 0)) return
    const part = Buffer.concat(waiting)
    waiting = []
    held_ = 0
    sealedHash.update(part)
    await env.objects.putServerPart(upload, ++partCount, part, part.length)
    await inOrg(held, (tx, at) => keepClaim(tx, row.repositoryId, claim, later(at, CLAIM_MS)))
  }
  const seal = (bytes: Buffer) => {
    waiting.push(bytes)
    held_ += bytes.length
  }
  for (let from = 0; from < answer.bytes;) {
    const length = Math.min(CODE_PACK_LIMITS.pieceBytes, answer.bytes - from)
    const piece = await callCodeIndex<CodePackPiece>(env, { orgId, workspaceId: row.workspaceId! }, 'codebaseIndex:packRead', [{ repositoryId: row.repositoryId, kind, sha256: answer.sha256, from, length }], { timeoutMs: CALL_MS })
    if (typeof piece?.data !== 'string') return null
    const plain = Buffer.from(piece.data, 'base64')
    if (plain.length !== length) return null
    plainHash.update(plain)
    seal(sealer.push(plain))
    from += length
    await put(false)
  }
  if (plainHash.digest('hex') !== answer.sha256) return null
  seal(sealer.end())
  await put(true)
  return { key, partCount, sha256: sealedHash.digest('hex') }
}
