/**
 * One large file on its way into the workspace (SHW-8), from its first byte to its path there:
 *
 * 1. its SHA-256, in a worker, a piece at a time;
 * 2. an upload on the platform (`fileTransfers.create`, with a key that belongs to the file: asked twice it is the same upload);
 * 3. its parts (`parts.ts`), a few at a time, only those that storage does not have yet;
 * 4. `objects.complete`, and waiting until storage has checked it;
 * 5. `file:importTransfer`: the workspace fetches it, checks it again and gives it its name.
 *
 * What is known of it is in its `job`, which the caller keeps: with it the file goes on where it was, after a reload, after a workspace
 * that slept, after somebody pressed Try again. What passes by itself is waited for (`patient.ts`); only what does not is thrown, as a
 * `LargeFileError`.
 */
import { isPlatformApiError, type PlatformClient } from '@nexgile/platform-client'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { isConnectionLoss } from '@/lib/file-error'
import { codeOf } from '../../shell/errors'
import { FileGone } from './file-gone'
import { LargeFileError, largeFileFailure, transferContentType, transferFileName, type PlatformWorkspace, type UploadPhase } from './large-file-error'
import { sendInParts, type PartsSent } from './parts'
import { createPatient, passes, sleepUntil } from './patient'
import type { UploadFile } from './signed-request'

/** How long the page waits for storage to check an upload before it says that something is wrong. */
export const CHECK_WAIT_MS = 15 * 60_000
/** How often it asks: often at first, then less. */
const CHECK_FIRST_MS = 500
const CHECK_MOST_MS = 3_000
/** Parts of one file that are on their way at the same time. */
export const PARTS_AT_ONCE = 3
/** How often an upload that the platform forgot is begun anew. */
const ANEW = 2

/** What is known of a file on its way; every change is told, to be kept. */
export interface SendJob {
  /** The `Idempotency-Key` of its upload on the platform. */
  key: string
  sha256: string | null
  transferId: string | null
  objectId: string | null
}

export interface SendProgress {
  phase: UploadPhase
  /** While hashing and sending. */
  percent?: number
  /** While sending: what has arrived. */
  parts?: PartsSent
}

/** Pausing: what is on its way is let go of, and nothing new is asked until it goes on. */
export class PauseGate {
  private waiting = new Set<() => void>()
  private listeners = new Set<() => void>()
  constructor(private isShut = false) {}
  get paused(): boolean {
    return this.isShut
  }
  pause(): void {
    if (this.isShut) return
    this.isShut = true
    this.tell()
  }
  goOn(): void {
    if (!this.isShut) return
    this.isShut = false
    this.tell()
    for (const go of [...this.waiting]) go()
  }
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  /** Resolves once it goes on; throws the signal's reason when that ends first. */
  opened(signal: AbortSignal): Promise<void> {
    if (!this.isShut) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const end = () => {
        this.waiting.delete(end)
        signal.removeEventListener('abort', end)
        if (signal.aborted) reject(signal.reason)
        else resolve()
      }
      this.waiting.add(end)
      signal.addEventListener('abort', end, { once: true })
      if (signal.aborted) end()
    })
  }
  private tell(): void {
    for (const listener of this.listeners) listener()
  }
}

/** So many files are on their way at the same time; a paused one lets another go. */
export interface Places {
  take(signal: AbortSignal): Promise<void>
  give(): void
  /** Whether one that asks now has to wait. */
  isFull(): boolean
}

export function createPlaces(most: number): Places {
  let left = most
  const line: Array<() => void> = []
  return {
    async take(signal) {
      signal.throwIfAborted()
      if (left > 0) {
        left--
        return
      }
      await new Promise<void>((resolve, reject) => {
        const go = () => {
          signal.removeEventListener('abort', stop)
          resolve()
        }
        const stop = () => {
          line.splice(line.indexOf(go), 1)
          reject(signal.reason)
        }
        line.push(go)
        signal.addEventListener('abort', stop, { once: true })
      })
    },
    give() {
      const next = line.shift()
      if (next) next()
      else left++
    },
    isFull: () => left === 0,
  }
}

export interface SendDeps {
  platform: Pick<PlatformClient, 'call'>
  target: PlatformWorkspace
  runnerWorkspaceId: string
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  hash(file: UploadFile, options: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void }): Promise<string>
  places: Places
  newKey(): string
  /** It is worth to ask again at once; the answer ends the listening. */
  onBackAgain(tell: (sleptSince?: number) => void): () => void
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  now?: () => number
}

export interface SendOptions {
  /** A folder of the workspace; without it the file goes to the uploads. */
  folder: string | null
  signal: AbortSignal
  gate: PauseGate
  /** The person chose the file again for a job of before: it is only the same file when its content is. */
  isChosenAgain?: boolean
  onJob(job: SendJob): void
  onProgress(progress: SendProgress): void
  /** The line is gone since this moment; null: it is there again. */
  onLine?(goneSince: number | null): void
  /** Too many are on their way: it is asked again at this moment. */
  onBusy?(until: number | null): void
  /** A part goes a second time. */
  onAgain?(part: number): void
  /** It waits for others that are on their way. */
  onPlace?(isWaiting: boolean): void
}

const percentOf = (done: number, total: number): number => (total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 100)

/** What the workspace answers for a while and then not any more: it starts, stops, or cannot reach the platform. */
function runnerPasses(error: unknown): boolean {
  if (isConnectionLoss(error)) return true
  const { code, data } = (error ?? {}) as { code?: unknown; data?: { reason?: unknown } }
  const reason = data?.reason
  return reason === 'busy' || reason === 'rate_limited' || reason === 'platform_unavailable' || reason === 'runner_stopping' || code === 'REQUEST_TIMEOUT' || code === 'AUTH_FAILED'
}

const reasonOfRunner = (error: unknown): unknown => (error as { data?: { reason?: unknown } } | null)?.data?.reason

/** The upload on the platform is not there any more, or cannot be finished: it was cancelled, it is older than a day, its bytes are gone. */
class Forgotten extends Error {}

export async function sendFile(deps: SendDeps, file: UploadFile, start: SendJob, options: SendOptions): Promise<{ path: string; sha256: string }> {
  const { platform, target, places } = deps
  const { signal, gate, onProgress } = options
  const sleep = deps.sleep ?? sleepUntil
  const now = deps.now ?? Date.now
  let job = start
  const change = (next: Partial<SendJob>) => {
    job = { ...job, ...next }
    options.onJob(job)
  }

  let phase: UploadPhase = 'hashing'
  let hasPlace = false
  const take = async () => {
    const waits = places.isFull()
    if (waits) options.onPlace?.(true)
    await places.take(signal)
    hasPlace = true
    if (waits) options.onPlace?.(false)
  }
  let letOthers: Promise<void> | null = null
  /** While it is paused its place is another file's. */
  const whileOpen = async () => {
    if (!gate.paused) return
    letOthers ??= (async () => {
      if (hasPlace) {
        hasPlace = false
        places.give()
      }
      while (gate.paused) await gate.opened(signal)
      await take()
    })().finally(() => { letOthers = null })
    await letOthers
  }
  const patient = createPatient({ signal, before: whileOpen, onLine: options.onLine, onBusy: options.onBusy, now, ...(deps.sleep ? { sleep: deps.sleep } : {}) })
  const stopWatching = [
    deps.onBackAgain((sleptSince) => { if (!gate.paused) patient.again(sleptSince) }),
    gate.onChange(() => { if (gate.paused) patient.again() }),
  ]

  const inOrg = { orgId: target.orgId }
  const transfer = (transferId: string) => patient.ask((soon) => platform.call('fileTransfers.get', { params: { ...inOrg, workspaceId: target.workspaceId, transferId } }, { signal: soon }))
  const objectState = (objectId: string) => patient.ask((soon) => platform.call('objects.get', { params: { ...inOrg, objectId } }, { signal: soon }))

  /** The upload on the platform, and how far it is: a new one, or the one that this file has already. */
  const upload = async (sha256: string): Promise<{ transferId: string; objectId: string; isStored: boolean }> => {
    if (job.transferId && job.objectId) {
      const { transferId, objectId } = job
      try {
        const { state } = await transfer(transferId)
        if (state === 'stored' || state === 'claimed') return { transferId, objectId, isStored: true }
        if (state === 'awaiting_upload') return { transferId, objectId, isStored: false }
      } catch (error) {
        if (codeOf(error) !== 'not_found') throw error
      }
      change({ key: deps.newKey(), transferId: null, objectId: null })
    }
    const created = await patient.ask((soon) => platform.call(
      'fileTransfers.create',
      { params: { ...inOrg, workspaceId: target.workspaceId }, body: { fileName: transferFileName(file.name), contentType: transferContentType(file.type), sizeBytes: file.size, sha256 } },
      { signal: soon, idempotencyKey: job.key },
    ), (error) => passes(error) || reasonOfConflict(error) === 'workspace_not_running')
    change({ transferId: created.transfer.id, objectId: created.objectId })
    return { transferId: created.transfer.id, objectId: created.objectId, isStored: false }
  }

  const send = async (objectId: string): Promise<void> => {
    const { state } = await objectState(objectId).catch((error: unknown) => { throw codeOf(error) === 'not_found' ? new Forgotten() : error })
    if (state === 'pending') {
      try {
        await sendInParts(platform, { ...inOrg, objectId }, file, {
          signal,
          atOnce: PARTS_AT_ONCE,
          ask: (question) => patient.ask(question),
          onAgain: options.onAgain,
          onProgress: (sent, total, parts) => onProgress({ phase: 'uploading', percent: percentOf(sent, total), parts }),
        })
        await patient.ask((soon) => platform.call('objects.complete', { params: { ...inOrg, objectId } }, { signal: soon }))
      } catch (error) {
        throw codeOf(error) === 'not_found' ? new Forgotten() : error
      }
    }
    onProgress({ phase: 'checking' })
    const until = now() + CHECK_WAIT_MS
    for (let wait = CHECK_FIRST_MS; ; wait = Math.min(CHECK_MOST_MS, wait * 1.5)) {
      const { state: is } = await objectState(objectId).catch((error: unknown) => { throw codeOf(error) === 'not_found' ? new Forgotten() : error })
      if (is === 'ready') return
      if (is === 'rejected' || is === 'deleting') throw new LargeFileError('rejected', 'Storage refused the uploaded copy', { code: `object_${is}`, phase: 'uploading' })
      if (now() >= until) throw new LargeFileError('failed', 'Storage did not check the upload in time', { code: 'verify_timeout', phase: 'uploading' })
      await sleep(wait, signal)
    }
  }

  /** The workspace takes it; asked again it answers the same. */
  const bring = async (transferId: string, sha256: string): Promise<string> => {
    const request = { transferId, ...(options.folder === null ? { dir: 'uploads' } : { folder: options.folder }) }
    try {
      const imported = (await patient.ask(() => deps.invoke(RPC_CHANNELS.file.IMPORT_TRANSFER, deps.runnerWorkspaceId, request), runnerPasses)) as { path?: unknown; sha256?: unknown }
      if (typeof imported?.path !== 'string') throw new LargeFileError('failed', 'The runner did not say where it wrote the file', { code: 'bad_answer', phase })
      if (imported.sha256 !== sha256) throw new LargeFileError('rejected', 'The runner\'s copy is not the file', { code: 'checksum_mismatch', phase })
      return imported.path
    } catch (error) {
      const reason = reasonOfRunner(error)
      if (reason === 'transfer_not_found' || reason === 'transfer_cancelled' || reason === 'transfer_failed') throw new Forgotten()
      if (reason !== 'transfer_claimed') throw error
      // A workspace of before this version took it and its answer was lost: the platform knows where it is
      const { workspacePath } = await transfer(transferId)
      if (!workspacePath) throw error
      return workspacePath
    }
  }

  try {
    await take()
    if (!job.sha256 || options.isChosenAgain) {
      onProgress({ phase, percent: 0 })
      const sha256 = await deps.hash(file, { signal, onProgress: (done, total) => onProgress({ phase: 'hashing', percent: percentOf(done, total) }) })
      signal.throwIfAborted()
      change(job.sha256 && job.sha256 !== sha256 ? { sha256, key: deps.newKey(), transferId: null, objectId: null } : { sha256 })
    }
    const sha256 = job.sha256!
    for (let times = 0; ; times++) {
      try {
        phase = 'uploading'
        const { transferId, objectId, isStored } = await upload(sha256)
        if (!isStored) await send(objectId)
        signal.throwIfAborted()
        await whileOpen()
        // From here the workspace writes the file: it is not cancelled half way
        phase = 'importing'
        onProgress({ phase })
        return { path: await bring(transferId, sha256), sha256 }
      } catch (error) {
        if (!(error instanceof Forgotten)) throw error
        if (times === ANEW) throw new LargeFileError('failed', 'The platform does not keep this upload', { code: 'forgotten', phase })
        change({ key: deps.newKey(), transferId: null, objectId: null })
      }
    }
  } catch (error) {
    if (error instanceof FileGone) throw error
    const failure = largeFileFailure(error, phase, signal)
    if (job.transferId) failure.detail.transferId = job.transferId
    throw failure
  } finally {
    for (const stop of stopWatching) stop()
    if (hasPlace) places.give()
  }
}

const reasonOfConflict = (error: unknown): string | undefined => (isPlatformApiError(error) && error.code === 'conflict' ? error.reason : undefined)
