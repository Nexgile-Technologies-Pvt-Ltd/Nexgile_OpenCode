/**
 * The files that somebody adds to something that is stored: a work item, a test case, a result, a bug, a message of a customer. They go
 * on when the person opens another item or another page, and stand in the list again when they come back to it, until each is there or
 * taken away. A file that is refused while its list is not on the screen is said as a message. Before the tab goes the browser asks
 * (`host/files/on-their-way.ts`); who signs out takes nothing further along.
 */
import i18n from 'i18next'
import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react'
import { createIdempotencyKey } from '@nexgile/platform-client'
import { toast } from '@/lib/host-toast'
import { sendsFile } from '../../host/files/on-their-way'
import { sessionStore } from '../../shell/session'
import { wordingOfSpace } from '../../shell/space-wording'
import { attachmentFailure, type AttachmentUploadError, type UploadProgressEvent } from '../editor/attachments/upload'

type Reason = AttachmentUploadError['reason']

/** One file being added. */
export interface ListUpload {
  id: string
  name: string
  state: { phase: 'uploading'; percent: number } | { phase: 'checking' } | { phase: 'failed'; reason: Reason; retryable: boolean }
  /** What the platform calls it, from the moment that it knows of it. */
  attachmentId?: string
}

/** How the files of one place are sent. */
export interface Sender<Done> {
  orgId: string
  /** The same for every list of one place, and for nothing else. */
  place: string
  send(file: File, options: { signal: AbortSignal; idempotencyKey: string; onStarted(attachmentId: string): void; onProgress(event: UploadProgressEvent): void }): Promise<Done>
  /** Takes back what the platform has of a file that the person removed after it failed. */
  takeBack?(attachmentId: string): Promise<unknown>
  /** The sentence of a failure (an i18n key). */
  failureKey(reason: Reason, file: { name: string }): string
}

interface Sending<Done> {
  file: File
  key: string
  controller: AbortController
  by: Sender<Done>
  shown: ListUpload
}

/** Who shows the list: `changed` for how far each file is, `ready` once one is there. */
export interface UploadsListener<Done> {
  changed(): void
  ready(id: string, done: Done): void
}

const START = { phase: 'uploading', percent: 0 } as const
const NONE: readonly ListUpload[] = []
let seq = 0

export class FileUploads<Done> {
  private readonly all = new Map<string, Sending<Done>>()
  private readonly listeners = new Set<UploadsListener<Done>>()
  private shown = NONE

  /** `onIdle`: nothing is on its way, and nobody shows the list. */
  constructor(private readonly onIdle: () => void = () => {}) {}

  list = (): readonly ListUpload[] => this.shown

  listen(listener: UploadsListener<Done>): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
      this.settle()
    }
  }

  /** Starts sending `files`; the ids they have in the list. */
  start(by: Sender<Done>, files: readonly File[]): string[] {
    const ids = files.map((file) => {
      const id = `upload-${(seq += 1)}`
      this.all.set(id, { file, key: createIdempotencyKey(), controller: new AbortController(), by, shown: { id, name: file.name, state: START } })
      return id
    })
    this.changed()
    for (const id of ids) void this.run(id)
    return ids
  }

  /** The same file once more, as the same attachment. */
  retry(id: string): void {
    const one = this.all.get(id)
    if (!one || one.shown.state.phase !== 'failed') return
    one.controller = new AbortController()
    this.show(one, { state: START })
    void this.run(id)
  }

  /** Stops it and takes it out of the list. */
  remove(id: string): void {
    const one = this.all.get(id)
    if (!one) return
    this.all.delete(id)
    one.controller.abort()
    if (one.shown.attachmentId) void one.by.takeBack?.(one.shown.attachmentId).catch(() => undefined)
    this.changed()
    this.settle()
  }

  /** Stops them all and forgets them: the person signed out. */
  end(): void {
    for (const one of this.all.values()) one.controller.abort()
    this.all.clear()
    this.changed()
    this.settle()
  }

  private async run(id: string): Promise<void> {
    const one = this.all.get(id)
    if (!one) return
    const { signal } = one.controller
    const over = sendsFile()
    try {
      const done = await one.by.send(one.file, {
        signal,
        idempotencyKey: one.key,
        onStarted: (attachmentId) => signal.aborted || this.show(one, { attachmentId }),
        onProgress: (event) => signal.aborted || this.show(one, { state: event.phase === 'checking' ? { phase: 'checking' } : { phase: 'uploading', percent: event.percent ?? 0 } }),
      })
      if (signal.aborted || !this.all.delete(id)) return
      this.changed()
      for (const listener of [...this.listeners]) listener.ready(id, done)
      this.settle()
    } catch (error) {
      if (signal.aborted || !this.all.has(id)) return
      const failure = attachmentFailure(error)
      // the stored copy was not the file: the same key would answer that copy again
      if (failure.detail.code === 'upload_rejected') one.key = createIdempotencyKey()
      this.show(one, { state: { phase: 'failed', reason: failure.reason, retryable: failure.retryable }, ...(failure.detail.attachmentId ? { attachmentId: failure.detail.attachmentId } : {}) })
      if (this.listeners.size === 0) toast.error(i18n.t('specs.editor.attachments.ofFile', { name: one.file.name, reason: i18n.t(one.by.failureKey(failure.reason, one.file), wordingOfSpace(sessionStore.snapshot().session?.memberships, one.by.orgId)) }))
    } finally {
      over()
    }
  }

  private show(one: Sending<Done>, change: Partial<ListUpload>): void {
    one.shown = { ...one.shown, ...change }
    this.changed()
  }

  private changed(): void {
    this.shown = this.all.size === 0 ? NONE : [...this.all.values()].map((one) => one.shown)
    for (const listener of [...this.listeners]) listener.changed()
  }

  private settle(): void {
    if (this.all.size === 0 && this.listeners.size === 0) this.onIdle()
  }
}

const places = new Map<string, FileUploads<never>>()

/** The files on their way to one place, the same ones for every list of it. */
export function uploadsAt<Done>(place: string): FileUploads<Done> {
  let there = places.get(place) as FileUploads<Done> | undefined
  if (!there) places.set(place, (there = new FileUploads<Done>(() => places.delete(place))) as FileUploads<never>)
  return there
}

// After a session that ended by itself the person signs in again, and tries what failed once more
sessionStore.subscribe(() => {
  const { state, ended } = sessionStore.snapshot()
  if (state === 'signed-out' && !ended) for (const one of [...places.values()]) one.end()
})

export interface FileUploadsState {
  uploads: readonly ListUpload[]
  start(files: readonly File[]): string[]
  retry(id: string): void
  remove(id: string): void
}

/** The files on their way to the place of `by`, and what a list does with them. `onReady` hears of each that arrives while it stands here. */
export function useFileUploads<Done>(by: Sender<Done>, onReady: (id: string, done: Done) => void): FileUploadsState {
  const { place } = by
  const now = useRef({ by, onReady })
  now.current = { by, onReady }
  const listen = useCallback((changed: () => void) => uploadsAt<Done>(place).listen({ changed, ready: (id, done) => now.current.onReady(id, done) }), [place])
  const list = () => places.get(place)?.list() ?? NONE
  const uploads = useSyncExternalStore(listen, list, list)
  return useMemo(
    () => ({
      uploads,
      start: (files) => uploadsAt<Done>(place).start(now.current.by, files),
      retry: (id) => uploadsAt<Done>(place).retry(id),
      remove: (id) => uploadsAt<Done>(place).remove(id),
    }),
    [place, uploads],
  )
}
