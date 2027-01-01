/**
 * The files that a person adds to folders of the workspace from the Explorer (SHW-8), as the shared app shows them (`HostFileUploads`).
 *
 * - A file that fits in one message goes in one (`file:uploadToWorkspace`); a larger one in parts (`send-file.ts`), and that one is kept
 *   in this browser (`kept-uploads.ts`): when the page comes back, it goes on by itself.
 * - **More tabs.** One tab sends a file: the one that holds its lock. The others wait for the lock, show how far it is, and hand Pause,
 *   Go on and Remove over. When that tab closes, the next one gets the lock and goes on. So a file is never sent twice.
 * - What can be known before the first byte is said then: the largest file (of the platform, or the smaller one of the organisation) and
 *   the room on the workspace's disk.
 */
import { fileLimitBytes, WORKSPACE_UPLOAD_MAX_BYTES } from '@nexgile/platform-client'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { FileUpload, FileUploadProblem, FileUploadRoom, FileUploadsState, HostFileUploads } from '@/host'
import { LargeFileError, largeFileFailure, type PlatformWorkspace } from './large-file-error'
import { cancelUpload } from './large-files'
import { FileGone } from './file-gone'
import type { KeptUpload, UploadKeeper } from './kept-uploads'
import { PauseGate, sendFile, type SendDeps, type SendJob } from './send-file'

export const UPLOADS_CHANNEL = 'nexgile-uploads'
const lockOf = (id: string) => `${UPLOADS_CHANNEL} ${id}`
/** How long a file that arrived stays on the list. */
const DONE_STAYS_MS = 8_000
/** How often the others hear how far a file is. */
const TELL_MS = 250

type Act = 'pause' | 'goOn' | 'remove' | 'retry'

/** What the tabs of a browser say to each other. */
type Said =
  | { kind: 'upload'; workspaceId: string; upload: FileUpload }
  | { kind: 'gone'; id: string }
  | { kind: 'do'; id: string; what: Act }
  | { kind: 'file'; id: string; file: File }
  | { kind: 'who'; workspaceId: string }

export interface ChannelLike {
  postMessage(message: Said): void
  onmessage: ((event: { data: Said }) => void) | null
  close(): void
}

export interface UploadLineDeps extends Omit<SendDeps, 'target' | 'runnerWorkspaceId'> {
  target(): PlatformWorkspace | null
  runnerWorkspaceId(): string | null
  /** A file that fits in one message, to a folder. */
  uploadSmall(workspaceId: string, file: { name: string; base64: string; lastModified?: number; folder: string }): Promise<{ path: string }>
  base64(bytes: Uint8Array): string
  /** The largest file that goes in one message. */
  smallBytes(): number
  keeper: UploadKeeper
  locks: Pick<LockManager, 'request'> | null
  channel: ChannelLike | null
  newId(): string
  /** The person's words for what went wrong. */
  words(problem: FileUploadProblem, upload: FileUpload): string
  /** For the crash report: a code, never a name. */
  note(failure: LargeFileError, size: number): void
  /** Says what became of a file while no Explorer is open. */
  tell(kind: 'added' | 'failed', upload: FileUpload): void
  setTimer?(run: () => void, ms: number): unknown
}

/** One file that this page has in its hands. */
interface Work {
  kept: Omit<KeptUpload, 'userId' | 'orgId' | 'workspaceId'>
  file: File | null
  gate: PauseGate
  cancel: AbortController
  /** What the person decides about a file that waits for them. */
  decide: ((what: 'again') => void) | null
  /** The person chose the file again: its content is looked at before it goes on. */
  isChosenAgain: boolean
  isSending: boolean
}

const nothing: FileUploadsState = { canAdd: false, room: null, uploads: [] }

class Taken extends Error {}

export interface UploadLine extends HostFileUploads {
  /** Goes on with what this browser keeps; once the workspace is known. */
  begin(): Promise<void>
  stop(): void
}

export function createUploadLine(deps: UploadLineDeps): UploadLine {
  let state = nothing
  const listeners = new Set<() => void>()
  const work = new Map<string, Work>()
  const now = deps.now ?? Date.now
  const setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms))
  let isStopped = false

  const set = (next: Partial<FileUploadsState>) => {
    state = { ...state, ...next }
    for (const listener of [...listeners]) listener()
  }
  const say = (message: Said) => {
    if (!isStopped) deps.channel?.postMessage(message)
  }
  const said = new Map<string, { at: number; upload: FileUpload }>()
  /** Those whose newest state the others hear a moment later. */
  const later = new Set<string>()
  const tellOthers = (upload: FileUpload) => {
    const workspaceId = deps.target()?.workspaceId
    if (!workspaceId) return
    said.set(upload.id, { at: now(), upload })
    say({ kind: 'upload', workspaceId, upload })
  }
  /** A file as it is now, here and in the other tabs. */
  const put = (upload: FileUpload, isTold = true) => {
    const at = state.uploads.findIndex(({ id }) => id === upload.id)
    set({ uploads: at < 0 ? [...state.uploads, upload] : state.uploads.map((one, index) => (index === at ? upload : one)) })
    if (!isTold) return
    // How far it is, a few times a second; everything else at once
    const last = said.get(upload.id)
    const isOnlyFurther = last !== undefined && last.upload.step === upload.step && last.upload.isPaused === upload.isPaused && last.upload.isLineGone === upload.isLineGone && last.upload.note === upload.note && last.upload.problem === upload.problem && last.upload.needsFile === upload.needsFile
    if (!isOnlyFurther || now() - last.at >= TELL_MS) tellOthers(upload)
    else if (!later.has(upload.id)) {
      later.add(upload.id)
      setTimer(() => {
        later.delete(upload.id)
        const newest = state.uploads.find(({ id }) => id === upload.id)
        if (newest && said.has(upload.id)) tellOthers(newest)
      }, TELL_MS)
    }
  }
  const change = (id: string, next: Partial<FileUpload>) => {
    const upload = state.uploads.find((one) => one.id === id)
    if (upload) put({ ...upload, ...next })
  }
  const take = (id: string) => {
    said.delete(id)
    set({ uploads: state.uploads.filter((one) => one.id !== id) })
  }
  const drop = (id: string) => {
    take(id)
    say({ kind: 'gone', id })
  }
  const viewOf = (kept: Work['kept'], over: Partial<FileUpload> = {}): FileUpload => ({
    id: kept.id, name: kept.name, folder: kept.folder ?? '', size: kept.size, step: 'waits', percent: 0, sent: 0, part: 0, parts: 0,
    isPaused: kept.isPaused, isLineGone: false, note: null, needsFile: false, problem: null, addedAs: null, isInOtherTab: false, ...over,
  })

  const refreshRoom = async (): Promise<FileUploadRoom | null> => {
    const target = deps.target()
    const runnerWorkspaceId = deps.runnerWorkspaceId()
    if (!target || !runnerWorkspaceId) return null
    try {
      const [room, limit] = await Promise.all([
        deps.invoke(RPC_CHANNELS.file.TRANSFER_ROOM, runnerWorkspaceId) as Promise<{ freeBytes: number | null; maxBytes: number }>,
        deps.platform.call('orgs.fileLimit.get', { params: { orgId: target.orgId } }).catch(() => null),
      ])
      const mostBytes = Math.min(room.maxBytes, limit ? fileLimitBytes({ ...limit, mb: null }) : WORKSPACE_UPLOAD_MAX_BYTES)
      const maxBytes = limit ? Math.min(mostBytes, fileLimitBytes(limit)) : mostBytes
      const next: FileUploadRoom = { maxBytes, mostBytes, isOrgLimit: maxBytes < mostBytes, freeBytes: room.freeBytes }
      set({ canAdd: true, room: next })
      return next
    } catch (error) {
      // A workspace of before this version puts no file into a folder. With the line gone, what was known stays
      if ((error as { code?: unknown } | null)?.code === 'CHANNEL_NOT_FOUND') set({ canAdd: false, room: null })
      return state.room
    }
  }

  const problemOf = (error: unknown): FileUploadProblem => {
    const failure = error instanceof LargeFileError ? error : largeFileFailure(error, 'importing')
    const canRetry = !['too_large', 'disabled', 'rejected', 'forbidden', 'bad_name', 'folder_closed'].includes(failure.reason)
    return { reason: failure.reason, canRetry, ...(failure.detail.limit !== undefined && { limitBytes: failure.detail.limit }), ...(failure.detail.requestId && { reference: failure.detail.requestId }) }
  }

  const arrived = (id: string, path: string) => {
    change(id, { step: 'done', percent: 100, addedAs: path, isPaused: false, isLineGone: false, problem: null })
    const upload = state.uploads.find((one) => one.id === id)
    if (upload && listeners.size === 0) deps.tell('added', upload)
    work.delete(id)
    setTimer(() => drop(id), DONE_STAYS_MS)
    void refreshRoom()
  }
  const failed = (id: string, problem: FileUploadProblem) => {
    const upload = state.uploads.find((one) => one.id === id)
    if (!upload) return
    const next = { ...upload, problem: { ...problem, words: deps.words(problem, upload) }, isLineGone: false }
    put(next)
    if (listeners.size === 0) deps.tell('failed', next)
  }

  /** Waits until the person says what to do with a file that cannot go on by itself. */
  const decision = (one: Work): Promise<'again'> => new Promise((resolve, reject) => {
    one.decide = resolve
    one.cancel.signal.addEventListener('abort', () => reject(one.cancel.signal.reason), { once: true })
    if (one.cancel.signal.aborted) reject(one.cancel.signal.reason)
  })

  /** Sends a large file to its end, whatever comes between; this tab holds its lock. */
  const runLarge = async (one: Work): Promise<void> => {
    const { kept } = one
    const id = kept.id
    const keep = () => deps.keeper.put(kept).catch(() => undefined)
    for (;;) {
      const target = deps.target()
      const runnerWorkspaceId = deps.runnerWorkspaceId()
      if (!target || !runnerWorkspaceId) return
      const file = one.file ?? await deps.keeper.file(id).then((blob) => (blob ? new File([blob], kept.name, { type: kept.type, lastModified: kept.lastModified }) : null), () => null)
      if (!file) {
        change(id, { needsFile: true, step: 'waits', isLineGone: false })
        await decision(one)
        change(id, { needsFile: false, problem: null })
        continue
      }
      let again = new Set<number>()
      let goneFor = 0
      let goneSince: number | null = null
      const note = () => (goneFor > 0 ? { seconds: Math.max(1, Math.round(goneFor / 1000)), again: [...again].sort((a, b) => a - b) } : null)
      try {
        const { path } = await sendFile({ ...deps, target, runnerWorkspaceId }, file, kept.job, {
          folder: kept.folder,
          signal: one.cancel.signal,
          gate: one.gate,
          isChosenAgain: one.isChosenAgain,
          onJob: (job: SendJob) => {
            kept.job = job
            one.isChosenAgain = false
            void keep()
          },
          onPlace: (isWaiting) => { if (isWaiting) change(id, { step: 'waits' }) },
          // The person has uploads elsewhere too, more than the platform takes at once
          onBusy: (until) => { if (until !== null) change(id, { step: 'waits' }) },
          onProgress: ({ phase, percent, parts }) => change(id, {
            step: phase === 'uploading' ? 'sending' : phase,
            percent: percent ?? 100,
            ...(parts && { sent: parts.sent, part: Math.min(parts.parts, parts.here + 1), parts: parts.parts }),
            note: note(),
          }),
          onLine: (since) => {
            if (since !== null) {
              goneSince = since
              again = new Set()
              goneFor = 0
              change(id, { isLineGone: true, note: null })
              return
            }
            goneFor = goneSince === null ? 0 : now() - goneSince
            change(id, { isLineGone: false, note: note() })
          },
          onAgain: (part) => {
            again.add(part)
            change(id, { note: note() })
          },
        })
        await deps.keeper.forget(id).catch(() => undefined)
        arrived(id, path)
        return
      } catch (error) {
        if (one.cancel.signal.aborted) throw one.cancel.signal.reason
        if (error instanceof FileGone) {
          // It was changed or taken away on the person's computer: this browser may have its copy
          if (one.file && await deps.keeper.file(id).catch(() => null)) {
            one.file = null
            continue
          }
          one.file = null
          failed(id, { reason: 'file_gone', canRetry: false })
          continue
        }
        const failure = error instanceof LargeFileError ? error : largeFileFailure(error, 'uploading')
        deps.note(failure, kept.size)
        const problem = problemOf(failure)
        failed(id, problem)
        if (!problem.canRetry) {
          // Nothing helps: the platform need not keep it, and this browser neither
          await deps.keeper.forget(id).catch(() => undefined)
          if (kept.job.transferId) void cancelUpload(deps.platform, target, kept.job.transferId)
        }
        await decision(one)
        change(id, { problem: null })
      }
    }
  }

  /** Runs a large file under its lock; in the tabs that wait for the lock it is shown as the other tab says it is. */
  const hold = (id: string): void => {
    const run = async () => {
      if (isStopped) return
      const kept = await deps.keeper.get(id).catch(() => null)
      const mine = work.get(id)
      // Another tab finished it, or took it off the list, while this one waited
      if (!kept && !mine) {
        take(id)
        return
      }
      const one = mine ?? { kept: kept!, file: null, gate: new PauseGate(kept!.isPaused), cancel: new AbortController(), decide: null, isChosenAgain: false, isSending: false }
      work.set(id, one)
      one.isSending = true
      const shown = state.uploads.find((upload) => upload.id === id)
      put({ ...(shown ?? viewOf(one.kept)), isInOtherTab: false, isPaused: one.gate.paused })
      try {
        await runLarge(one)
      } catch (error) {
        if (!one.cancel.signal.aborted) throw error
        if (error instanceof Taken) return
        // Taken off the list
        await deps.keeper.forget(id).catch(() => undefined)
        const target = deps.target()
        if (one.kept.job.transferId && target) await cancelUpload(deps.platform, target, one.kept.job.transferId)
      } finally {
        if (state.uploads.find((upload) => upload.id === id)?.step !== 'done') {
          work.delete(id)
          if (!isStopped) drop(id)
        }
      }
    }
    // Without locks (an old browser) there is only this tab
    void (deps.locks ? deps.locks.request(lockOf(id), run) : run()).catch(() => undefined)
  }

  const sendSmall = async (one: Work, file: File): Promise<void> => {
    const { id, folder } = one.kept
    for (;;) {
      try {
        change(id, { step: 'importing', percent: 100 })
        const workspaceId = deps.runnerWorkspaceId()
        if (!workspaceId) return
        const bytes = new Uint8Array(await file.arrayBuffer().catch((cause: unknown) => { throw new FileGone({ cause }) }))
        const { path } = await deps.uploadSmall(workspaceId, { name: file.name, base64: deps.base64(bytes), lastModified: file.lastModified, folder: folder! })
        arrived(id, path)
        return
      } catch (error) {
        const problem: FileUploadProblem = error instanceof FileGone ? { reason: 'file_gone', canRetry: false } : problemOf(error)
        if (!(error instanceof FileGone)) deps.note(largeFileFailure(error, 'importing'), file.size)
        failed(id, problem)
        try {
          await decision(one)
        } catch {
          work.delete(id)
          drop(id)
          return
        }
        change(id, { problem: null })
      }
    }
  }

  const add = async (folder: string, files: readonly File[]): Promise<void> => {
    const room = await refreshRoom()
    // What is on its way already takes its room too
    let free = room?.freeBytes == null ? null : room.freeBytes - state.uploads.reduce((sum, upload) => sum + (upload.step === 'done' || upload.problem ? 0 : upload.size), 0)
    for (const file of files) {
      const id = deps.newId()
      const kept: Work['kept'] = { id, folder, name: file.name, type: file.type, size: file.size, lastModified: file.lastModified, job: { key: deps.newKey(), sha256: null, transferId: null, objectId: null }, isPaused: false, at: now() }
      const one: Work = { kept, file, gate: new PauseGate(), cancel: new AbortController(), decide: null, isChosenAgain: false, isSending: false }
      work.set(id, one)
      put(viewOf(kept), false)
      if (room && file.size > room.maxBytes) {
        refuse(one, { reason: 'too_large', canRetry: false, limitBytes: room.maxBytes, isOrgLimit: room.isOrgLimit })
        continue
      }
      if (free !== null && file.size > free) {
        refuse(one, { reason: 'out_of_space', canRetry: false, freeBytes: Math.max(0, free) })
        continue
      }
      if (free !== null) free -= file.size
      if (file.size <= deps.smallBytes()) {
        void sendSmall(one, file)
        continue
      }
      await deps.keeper.put(kept).catch(() => undefined)
      hold(id)
      // A copy for when the page is closed; it is sent meanwhile
      void deps.keeper.putFile(id, file)
    }
  }
  const refuse = (one: Work, problem: FileUploadProblem) => {
    failed(one.kept.id, problem)
    void decision(one).catch(() => {
      work.delete(one.kept.id)
      drop(one.kept.id)
    })
  }

  const act = (id: string, what: Act) => {
    const one = work.get(id)
    if (!one) {
      say({ kind: 'do', id, what })
      return
    }
    if (what === 'retry') {
      one.decide?.('again')
      return
    }
    if (what === 'remove') {
      one.cancel.abort(new DOMException('Taken off the list', 'AbortError'))
      return
    }
    one.kept.isPaused = what === 'pause'
    if (what === 'pause') one.gate.pause()
    else one.gate.goOn()
    void deps.keeper.put(one.kept).catch(() => undefined)
    change(id, { isPaused: one.gate.paused, isLineGone: false, note: null })
  }

  const choose = (id: string, file: File) => {
    const one = work.get(id)
    if (!one) {
      say({ kind: 'file', id, file })
      return
    }
    if (file.name !== one.kept.name || file.size !== one.kept.size) {
      failed(id, { reason: 'other_file', canRetry: false })
      return
    }
    one.file = file
    one.isChosenAgain = true
    one.kept.lastModified = file.lastModified
    void deps.keeper.put(one.kept).then(() => deps.keeper.putFile(id, file)).catch(() => undefined)
    one.decide?.('again')
  }

  if (deps.channel) {
    deps.channel.onmessage = ({ data }) => {
      if (isStopped) return
      if (data.kind === 'upload') {
        if (data.workspaceId !== deps.target()?.workspaceId || work.get(data.upload.id)?.isSending) return
        const isNew = !state.uploads.some(({ id }) => id === data.upload.id)
        put({ ...data.upload, isInOtherTab: true }, false)
        // This tab goes on with it when the other one closes
        if (isNew && data.upload.step !== 'done' && data.upload.size > deps.smallBytes()) hold(data.upload.id)
      } else if (data.kind === 'gone') {
        if (!work.get(data.id)?.isSending) take(data.id)
      } else if (data.kind === 'do') {
        if (work.has(data.id)) act(data.id, data.what)
      } else if (data.kind === 'file') {
        if (work.has(data.id)) choose(data.id, data.file)
      } else if (data.workspaceId === deps.target()?.workspaceId) {
        for (const upload of state.uploads) if (work.get(upload.id)?.isSending) say({ kind: 'upload', workspaceId: data.workspaceId, upload })
      }
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    state: () => state,
    refreshRoom: () => refreshRoom().then(() => undefined),
    add: (folder, files) => { void add(folder, files) },
    pause: (id) => act(id, 'pause'),
    goOn: (id) => act(id, 'goOn'),
    remove: (id) => act(id, 'remove'),
    retry: (id) => act(id, 'retry'),
    choose,
    async begin() {
      const target = deps.target()
      if (!target) return
      say({ kind: 'who', workspaceId: target.workspaceId })
      for (const kept of await deps.keeper.list().catch(() => [])) {
        if (kept.folder === null || work.has(kept.id) || state.uploads.some(({ id }) => id === kept.id)) continue
        put(viewOf(kept, { isInOtherTab: true }), false)
        hold(kept.id)
      }
    },
    stop() {
      if (isStopped) return
      isStopped = true
      for (const one of work.values()) one.cancel.abort(new Taken())
      deps.channel?.close()
      deps.keeper.close()
    },
  }
}
