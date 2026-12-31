/**
 * SHW-2: the apps of one workspace that others can open, as every **Share** in it shows them (`previews.list`), and the apps that run (`previews.apps`).
 * One store per workspace, shared by the Browser panel and by the cards of its threads.
 *
 * It reads the addresses while a Share is on the page and in sight, every minute, and every ten seconds while its card is open. What is known stays when a
 * read fails.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { CreatePreviewRequest, PlatformClient, Preview, PreviewApp, PreviewList, UpdatePreviewRequest } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'

export type ShareClient = Pick<PlatformClient, 'call'>

export const RESTING_MS = 60_000
export const OPEN_MS = 10_000

export interface ShareState {
  /** Null until it was read once. */
  list: PreviewList | null
  /** The apps that run now; null until they were asked for. */
  apps: PreviewApp[] | null
  /** Why nobody knows them: the workspace sleeps, or does not answer. */
  appsError: unknown
}

export interface ShareStore {
  snapshot(): ShareState
  subscribe(listener: () => void): () => void
  /** Reads while somebody looks; `isOpen`: at the card itself. */
  watch(isOpen: boolean): () => void
  load(): Promise<void>
  loadApps(): Promise<void>
  create(body: CreatePreviewRequest): Promise<Preview>
  /** Says which one the person saw, so that nobody writes over what somebody else chose meanwhile. */
  update(preview: Preview, body: Omit<UpdatePreviewRequest, 'revision'>): Promise<Preview>
  end(preview: Preview): Promise<void>
}

const NOTHING: ShareState = { list: null, apps: null, appsError: null }

export interface ShareStoreOptions {
  client: ShareClient
  orgId: string
  workspaceId: string
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  isVisible?: () => boolean
}

export function createShareStore({ client, orgId, workspaceId, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (h) => clearTimeout(h as ReturnType<typeof setTimeout>), isVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden' }: ShareStoreOptions): ShareStore {
  const params = { orgId, workspaceId }
  const listeners = new Set<() => void>()
  let state = NOTHING
  let watching = 0
  let open = 0
  let timer: unknown = null
  /** Counts what was written here: an answer that was asked for before it is older than what is known. */
  let writes = 0

  const set = (next: Partial<ShareState>) => {
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }
  const plan = () => {
    if (timer !== null) clearTimer(timer)
    timer = watching > 0 ? setTimer(() => { timer = null; if (isVisible()) void load(); else plan() }, open > 0 ? OPEN_MS : RESTING_MS) : null
  }
  const load = async (): Promise<void> => {
    const before = writes
    try {
      const list = await client.call('previews.list', { params })
      if (before === writes) set({ list })
    } catch (error) {
      const code = codeOf(error)
      if (code === 'not_found' || code === 'forbidden' || code === 'feature_disabled') set({ list: null })
    } finally {
      plan()
    }
  }
  const put = (preview: Preview) => {
    writes += 1
    const { list } = state
    if (list) set({ list: { ...list, previews: [...(preview.endedAt === null ? [preview] : []), ...list.previews.filter((one) => one.id !== preview.id)] } })
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    watch(isOpen) {
      watching += 1
      if (isOpen) open += 1
      if (isOpen || watching === 1) void load()
      return () => {
        watching -= 1
        if (isOpen) open -= 1
        plan()
      }
    },
    load,
    async loadApps() {
      try {
        const { apps } = await client.call('previews.apps', { params })
        set({ apps, appsError: null })
      } catch (error) {
        set({ apps: [], appsError: error })
      }
    },
    async create(body) {
      const { preview } = await client.call('previews.create', { params, body })
      put(preview)
      return preview
    },
    async update(preview, body) {
      try {
        const { preview: next } = await client.call('previews.update', { params: { ...params, previewId: preview.id }, body: { ...body, revision: preview.revision } })
        put(next)
        return next
      } catch (error) {
        // Somebody else changed or ended it: as it is now
        await load()
        throw error
      }
    },
    async end(preview) {
      const { preview: next } = await client.call('previews.end', { params: { ...params, previewId: preview.id } })
      put(next)
    },
  }
}

const NEVER = () => () => undefined
const nothing = () => NOTHING

/** `store` null: nothing is read, because the part is switched off. */
export function useShares(store: ShareStore | null, isOpen: boolean): ShareState {
  const state = useSyncExternalStore(store?.subscribe ?? NEVER, store?.snapshot ?? nothing, store?.snapshot ?? nothing)
  useEffect(() => store?.watch(isOpen), [store, isOpen])
  return state
}
