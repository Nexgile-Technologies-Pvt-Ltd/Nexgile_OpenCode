/**
 * LIV-5: the changes of a chat while somebody looks at them on the new screens: the agent's box and the review bar show the same
 * ones, read once for both. They are read again when the project's event stream says that something of them changed, and when the
 * window gets the focus back.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { onProjectEvent } from '../../versions/store'
import { CHANGES_EVENT_TYPES, createChangesStore, type ChangesClient, type ChangesState, type ChangesStore, type ChangesTarget } from './changes'

/** Several events of one decision are one read; short, because the box says within a second what the agent wrote. */
export const LIVE_SETTLE_MS = 120

interface Live {
  store: ChangesStore
  watchers: number
  stop: (() => void) | null
}

const live = new Map<string, Live>()

function follow(store: ChangesStore, orgId: string, projectId: string): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let isDropped = false
  const read = () => void store.reload()
  const soon = () => {
    timer ??= setTimeout(() => {
      timer = null
      read()
    }, LIVE_SETTLE_MS)
  }
  const stop = onProjectEvent(
    orgId,
    projectId,
    (event) => CHANGES_EVENT_TYPES.has(event.type) && soon(),
    undefined,
    (status) => {
      if (status === 'open' && isDropped) soon()
      isDropped = status === 'reconnecting' || (isDropped && status !== 'open')
    },
  )
  window.addEventListener('focus', read)
  read()
  return () => {
    if (timer) clearTimeout(timer)
    window.removeEventListener('focus', read)
    stop()
  }
}

export function changesStoreFor(client: ChangesClient, { orgId, chatId }: ChangesTarget): ChangesStore {
  const key = `${orgId}:${chatId}`
  let entry = live.get(key)
  if (!entry) live.set(key, (entry = { store: createChangesStore(client, { orgId, chatId }), watchers: 0, stop: null }))
  return entry.store
}

/** Keeps the store of a chat up to date until the returned function is called; several at once share one reading. */
export function watchChanges({ orgId, chatId }: ChangesTarget, projectId: string): () => void {
  const entry = live.get(`${orgId}:${chatId}`)
  if (!entry) return () => undefined
  if (entry.watchers++ === 0) entry.stop = follow(entry.store, orgId, projectId)
  return () => {
    if (--entry.watchers > 0) return
    entry.stop?.()
    entry.stop = null
  }
}

/** Between tests. */
export function resetLiveChanges(): void {
  for (const entry of live.values()) entry.stop?.()
  live.clear()
}

const NOTHING: ChangesState = { changes: null, problem: null, deciding: null, outcome: null }
const nothing = () => NOTHING
const never = () => () => undefined

/** The changes of a chat, kept up to date; without a chat there are none. */
export function useChatChanges(client: ChangesClient, orgId: string, projectId: string, chatId: string | null): { store: ChangesStore | null; state: ChangesState } {
  const store = useMemo(() => (chatId === null ? null : changesStoreFor(client, { orgId, chatId })), [chatId, client, orgId])
  useEffect(() => (chatId === null ? undefined : watchChanges({ orgId, chatId }, projectId)), [chatId, orgId, projectId, store])
  const state = useSyncExternalStore(store?.subscribe ?? never, store?.snapshot ?? nothing, store?.snapshot ?? nothing)
  return { store, state }
}
