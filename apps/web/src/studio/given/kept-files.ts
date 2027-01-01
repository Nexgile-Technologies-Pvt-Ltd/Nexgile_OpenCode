/**
 * The files that Studio keeps for the tries of a project (FIL-1): the list, and those on their way there. One page has one of these. A field names
 * itself with each file that it sends, so that the row of the file stands there, and nothing starts while one is still on its way.
 */
import { createContext, useContext, useEffect, useSyncExternalStore } from 'react'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { StudioKeptFile } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import { untilGone } from '../studio-errors'
import { filesOfProject, type ProjectFile } from './given'
import { startOf } from '../../short-text'

export interface SentFile {
  key: string
  /** The field that sent it. */
  owner: string
  name: string
  /** Null: it is on its way. */
  error: unknown
}
export interface KeptSnapshot {
  /** Null: nobody knows them yet. */
  files: readonly StudioKeptFile[] | null
  /** Why nobody could read the list. */
  error: unknown
  sent: readonly SentFile[]
}

export class KeptFiles {
  private snapshot: KeptSnapshot = { files: null, error: null, sent: [] }
  private readonly listeners = new Set<() => void>()
  private readonly onWay = new Map<string, AbortController>()
  private reading: Promise<void> | null = null
  private count = 0
  /** Files that arrived or were deleted. */
  private changes = 0

  constructor(private readonly client: StudioClient, private readonly params: { orgId: string; projectId: string }) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly getSnapshot = (): KeptSnapshot => this.snapshot

  private set(next: Partial<KeptSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of [...this.listeners]) listener()
  }

  /** Reads the list when nobody has. */
  readonly open = (): void => {
    if (this.snapshot.files === null) void this.read()
  }
  readonly read = (): Promise<void> => {
    this.reading ??= this.list().finally(() => { this.reading = null })
    return this.reading
  }
  private async list(): Promise<void> {
    try {
      for (;;) {
        const at = this.changes
        const { files } = await this.client.call('studio.tryFiles.list', { params: this.params })
        // a file that arrived or was deleted meanwhile may not be in this answer
        if (at === this.changes) return this.set({ files, error: null })
      }
    } catch (error) {
      this.set({ error })
    }
  }

  /** `onKept`: Studio has it. Nothing is called for one that was taken out before. */
  send(owner: string, file: File, onKept: (kept: StudioKeptFile) => void): void {
    const key = `f${++this.count}`
    const stop = new AbortController()
    this.onWay.set(key, stop)
    this.set({ sent: [...this.snapshot.sent, { key, owner, name: file.name, error: null }] })
    void this.carry(file, stop.signal).then((kept) => {
      if (stop.signal.aborted) return void this.client.call('studio.tryFiles.delete', { params: { ...this.params, fileId: kept.id } }).catch(() => {})
      this.changes++
      this.set({ files: [kept, ...(this.snapshot.files ?? []).filter(({ id }) => id !== kept.id)], sent: this.snapshot.sent.filter((one) => one.key !== key) })
      onKept(kept)
    }).catch((error: unknown) => {
      if (!stop.signal.aborted) this.set({ sent: this.snapshot.sent.map((one) => (one.key === key ? { ...one, error } : one)) })
    }).finally(() => this.onWay.delete(key))
  }

  private async carry(file: File, signal: AbortSignal): Promise<StudioKeptFile> {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const query = { name: startOf(file.name.trim(), 300).toWellFormed() }
    return this.client.call('studio.tryFiles.add', { params: this.params, query }, { signal, rawBody: { contentType: 'application/octet-stream', bytes } })
  }

  /** Takes one out that is on its way, or that was not taken. */
  drop(key: string): void {
    this.onWay.get(key)?.abort()
    this.set({ sent: this.snapshot.sent.filter((one) => one.key !== key) })
  }
  /** What a field sent goes with it. */
  leave(owner: string): void {
    for (const { key } of this.snapshot.sent.filter((one) => one.owner === owner)) this.drop(key)
  }

  async delete(id: string): Promise<void> {
    await untilGone(this.client.call('studio.tryFiles.delete', { params: { ...this.params, fileId: id } }))
    this.changes++
    this.set({ files: this.snapshot.files?.filter((one) => one.id !== id) ?? null })
  }
}

/** What a form can take files from. `kept` is null where only made-up ones fit, as in a test of the package. */
export interface FileDesk {
  kept: KeptFiles | null
  /** The made-up ones that the package has. It is asked only where somebody gives a file. */
  ofProject(): readonly ProjectFile[]
}
export function deskOf(kept: KeptFiles | null, model: PackageModel): FileDesk {
  let known: readonly ProjectFile[] | null = null
  return { kept, ofProject: () => (known ??= filesOfProject(model)) }
}

/** Null: the switch is off, and nobody gives a file. `not-here`: another area takes files, and this one takes none. */
export const FileDeskContext = createContext<FileDesk | 'not-here' | null>(null)
export function useFileDesk(): FileDesk | null {
  const desk = useContext(FileDeskContext)
  return desk === 'not-here' ? null : desk
}
export const useIsNotHere = (): boolean => useContext(FileDeskContext) === 'not-here'

const NONE: KeptSnapshot = { files: [], error: null, sent: [] }
const none = () => NONE
const never = () => () => {}
export function useKeptFiles(kept: KeptFiles | null): KeptSnapshot {
  useEffect(() => kept?.open(), [kept])
  return useSyncExternalStore(kept?.subscribe ?? never, kept?.getSnapshot ?? none, kept?.getSnapshot ?? none)
}
/** A file is on its way: a start would go without it. */
export const isSending = ({ sent }: Pick<KeptSnapshot, 'sent'>): boolean => sent.some(({ error }) => error === null)
