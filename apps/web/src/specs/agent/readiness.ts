/**
 * ACC-2: whether the project's agent has an AI connection it can use (`GET …/agent-readiness`), for the Agent tab, the
 * agent's buttons and Ask the agent. Read when one of them shows, after the setup dialog saves, and again when the
 * platform refuses a job or a question with 409 `agent_not_ready` (the connection changed meanwhile).
 *
 * One store per project and client, shared by the buttons and the panels of the page. Without React, so the buttons'
 * handlers (`index.ts`) ask it too: a project known not to be ready opens the Agent tab's setup card and sends nothing.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { AgentReadiness, PlatformClient } from '@nexgile/platform-client'
import { codeOf, isHandledBySession } from '../../shell/errors'
import { oneReading } from '../../shell/one-reading'
import { useHasAgent } from './chat/drawer-state'

export type ReadinessClient = Pick<PlatformClient, 'call'>

export interface ReadinessState {
  /** `failed`: the last read failed (the panels then work as before, and the platform still refuses with 409). */
  status: 'idle' | 'loading' | 'loaded' | 'failed'
  readiness: AgentReadiness | null
}

export interface ReadinessStore {
  snapshot(): ReadinessState
  subscribe(listener: () => void): () => void
  /** Reads the readiness; a call while a read runs waits for that read. */
  load(): Promise<ReadinessState>
  /** The same after something changed: a read that runs can be from before it, so it is asked once more after that one. */
  reload(): Promise<ReadinessState>
}

const IDLE: ReadinessState = { status: 'idle', readiness: null }

/**
 * What the agent is asked for: `jobs` (Draft, Refine and Ask with agent, the Agent tab) or `chat` (Ask the agent). The
 * readiness's kill switch is `specs.agent_drafting`, which does not stop Ask the agent (it has its own, and the platform
 * answers it): for `chat`, `feature_disabled` is no reason to show the card.
 */
export type AgentUse = 'jobs' | 'chat'

/** Nobody knows yet whether the agent can work. */
export function isReadinessOnTheWay({ status, readiness }: ReadinessState): boolean {
  return readiness === null && (status === 'idle' || status === 'loading')
}

/** The agent cannot work and says why: the setup card shows instead of the agent's buttons. */
export function needsSetup(state: ReadinessState, use: AgentUse = 'jobs'): boolean {
  const r = state.readiness
  return r !== null && !r.ready && !(use === 'chat' && r.reason === 'feature_disabled')
}

/**
 * Whether the project's home offers its question box: always to a member (without a connection the drawer says who sets it
 * up), to a guest only once the platform says that the organisation lets its guests ask.
 */
export function guestMayAsk(guest: boolean | undefined, state: ReadinessState): boolean {
  return !guest || (state.readiness !== null && state.readiness.reason !== 'guests_off')
}

export function createReadinessStore(client: ReadinessClient, orgId: string, projectId: string): ReadinessStore {
  let state: ReadinessState = IDLE
  const listeners = new Set<() => void>()
  const set = (next: ReadinessState) => {
    state = next
    for (const l of listeners) l()
  }
  const read = async (): Promise<ReadinessState> => {
    set({ ...state, status: 'loading' })
    try {
      const readiness = await client.call('specs.agentJobs.readiness', { params: { orgId, projectId } })
      set({ status: 'loaded', readiness })
    } catch (error) {
      // the session handles a signed-out person; otherwise the last answer stays (or none)
      set({ status: isHandledBySession(error) ? state.status : 'failed', readiness: state.readiness })
    }
    return state
  }
  const reading = oneReading(read)
  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    load: reading.share,
    reload: reading.anew,
  }
}

const stores = new WeakMap<ReadinessClient, Map<string, ReadinessStore>>()

/** The page's store of a project's readiness (made on first use; not read until `load`). */
export function readinessStoreFor(client: ReadinessClient, orgId: string, projectId: string): ReadinessStore {
  let byProject = stores.get(client)
  if (!byProject) {
    byProject = new Map()
    stores.set(client, byProject)
  }
  const key = `${orgId}:${projectId}`
  let store = byProject.get(key)
  if (!store) {
    store = createReadinessStore(client, orgId, projectId)
    byProject.set(key, store)
  }
  return store
}

/** After a refused job or question: 409 `agent_not_ready` means the project's readiness changed, so it is read again. */
export function noteAgentRefusal(client: ReadinessClient, orgId: string, projectId: string, error: unknown): void {
  if (codeOf(error) === 'agent_not_ready') void readinessStoreFor(client, orgId, projectId).reload()
}

/** Somebody connected an AI provider on this page: every project whose readiness was read here is asked again. */
export function readinessChanged(client: ReadinessClient): void {
  for (const store of stores.get(client)?.values() ?? []) if (store.snapshot().status !== 'idle') void store.reload()
}

/** The store of no project: never read, always idle. */
const NO_STORE: ReadinessStore = { snapshot: () => IDLE, subscribe: () => () => {}, load: async () => IDLE, reload: async () => IDLE }

/** The project's readiness, read when the component shows (and when `enabled` turns true); idle without a client. */
export function useAgentReadiness(client: ReadinessClient | null, orgId: string, projectId: string, enabled = true): ReadinessState {
  const store = client && enabled ? readinessStoreFor(client, orgId, projectId) : NO_STORE
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => {
    void store.load()
  }, [store])
  // while the card shows, coming back to the page (from the AI settings in another tab) reads it again
  const blocked = needsSetup(state)
  useEffect(() => {
    if (!blocked || typeof window === 'undefined') return
    const again = () => {
      if (document.visibilityState === 'visible') void store.reload()
    }
    window.addEventListener('focus', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      window.removeEventListener('focus', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [store, blocked])
  return state
}

/**
 * For the agent's buttons: true when the agent may be asked. Known not ready: read again first (it may have been set
 * up in another tab since), and when it still is not, false. Also read again when the last read failed: the next press then
 * says what is missing, not only the next refusal.
 */
export async function agentMayStart(client: ReadinessClient, orgId: string, projectId: string, use: AgentUse = 'jobs'): Promise<boolean> {
  const store = readinessStoreFor(client, orgId, projectId)
  const known = store.snapshot()
  if (known.status !== 'failed' && !needsSetup(known, use)) return true
  return !needsSetup(await store.reload(), use)
}

/**
 * The same for a question that a press sends at once (`askAtOnce`). On a page without the agent's panel nobody read yet whether the agent
 * may be asked, and a question that the platform refuses leaves an empty chat behind: so it is read first.
 */
export async function agentMayBeAsked(client: ReadinessClient, orgId: string, projectId: string, use: AgentUse = 'jobs'): Promise<boolean> {
  const store = readinessStoreFor(client, orgId, projectId)
  const { status, readiness } = store.snapshot()
  if (readiness === null && status !== 'failed') return !needsSetup(await store.load(), use)
  return agentMayStart(client, orgId, projectId, use)
}

/**
 * Whether the chats show the setup card themselves, right under what the agent does with the document (the tab **Agent** of the new
 * screens). The same card twice, with the same buttons, helps nobody: the chats' one is enough.
 */
export function useSetupInChat(state: ReadinessState): boolean {
  return useHasAgent() && needsSetup(state, 'chat')
}

/** True once the readiness turned ready after it was not, on this page (the setup card went away): "The agent is ready." */
export function useBecameReady(state: ReadinessState, use: AgentUse = 'jobs'): boolean {
  const wasBlocked = useRef(false)
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (needsSetup(state, use)) {
      wasBlocked.current = true
      setDone(false)
    } else if (wasBlocked.current && state.status === 'loaded') setDone(true)
  }, [state, use])
  return done
}
