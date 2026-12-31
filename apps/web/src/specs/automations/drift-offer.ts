/**
 * RPO-13: the offer to turn **Detect code drift** on, as the web app holds it: one store per project, which the card
 * under the answer that ended a recovery run and the Design page's line share, so a press in one takes the offer from
 * the other. The server decides everything (`code-drift-offer.ts` there says when there is an offer, for whom, and what
 * it costs); the views are in `DriftOffer.tsx`.
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { createIdempotencyKey, type CodeDriftOfferAnswer, type PlatformClient, type TurnOnCodeDriftAnswer } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { statusOf } from '../../shell/errors'
import { isOnlySums, useProjectEvents } from '../hooks/useSpecsProject'

export type DriftOfferClient = Pick<PlatformClient, 'call'>

/** Where a button was pressed: what it did is said there. */
export type DriftOfferPlace = 'chat' | 'page'

/** `runAnswer`: the answer the card stood under, which the server no longer names once there is no offer. */
interface Pressed {
  place: DriftOfferPlace
  runAnswer: CodeDriftOfferAnswer['runAnswer']
}

export type DriftOfferDone = Pressed & ({ what: 'on'; turnedOn: TurnOnCodeDriftAnswer['turnedOn'] } | { what: 'hidden' })

export interface DriftOfferState {
  /** The server's answer; null until it is read, or when it cannot be. */
  answer: CodeDriftOfferAnswer | null
  /** The button on its way, and where it was pressed. */
  busy: { place: DriftOfferPlace; what: 'on' | 'hidden' } | null
  /** What the last press did. */
  done: DriftOfferDone | null
  problem: (Pressed & { error: unknown }) | null
}

export interface DriftOfferStore {
  snapshot(): DriftOfferState
  subscribe(listener: () => void): () => void
  /** Reads the offer again: one read at a time, and once more when it was asked for meanwhile. */
  refresh(): Promise<void>
  turnOn(place: DriftOfferPlace): Promise<void>
  notNow(place: DriftOfferPlace): Promise<void>
  /** The page was left: what a press on it did, and why one failed, is not said there again. */
  leave(place: DriftOfferPlace): void
}

const EMPTY: DriftOfferState = Object.freeze({ answer: null, busy: null, done: null, problem: null })

export function createDriftOfferStore(client: DriftOfferClient, orgId: string, projectId: string): DriftOfferStore {
  const params = { orgId, projectId }
  let state = EMPTY
  let reading: Promise<void> | null = null
  let again = false
  /** Counts the presses: a read that began before one of them answers what was true before it. */
  let presses = 0
  const listeners = new Set<() => void>()
  const set = (next: Partial<DriftOfferState>) => {
    state = { ...state, ...next }
    for (const l of [...listeners]) l()
  }
  const read = async () => {
    const before = presses
    try {
      const answer = await client.call('specs.automations.codeDriftOffer', { params })
      if (before === presses && state.busy === null) set({ answer })
    } catch (error) {
      const status = statusOf(error)
      // the project is gone, or not the person's any more; another failure keeps what is shown
      if ((status === 404 || status === 403) && before === presses) set({ answer: null })
    }
  }
  const refresh = async (): Promise<void> => {
    if (reading) {
      again = true
      return reading
    }
    reading = (async () => {
      do {
        again = false
        await read()
      } while (again)
    })()
    try {
      await reading
    } finally {
      reading = null
    }
  }
  const press = async (place: DriftOfferPlace, what: 'on' | 'hidden', send: (at: Pressed) => Promise<DriftOfferDone>) => {
    if (state.busy) return
    const at: Pressed = { place, runAnswer: state.answer?.runAnswer ?? null }
    presses++
    set({ busy: { place, what }, problem: null, done: null })
    try {
      const done = await send(at)
      set({ busy: null, done, answer: null })
    } catch (error) {
      set({ busy: null, problem: { ...at, error } })
    }
    // what is left to offer (a repository connected meanwhile), or why the press was refused (switched off, paused)
    await refresh()
  }
  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    refresh,
    turnOn: (place) =>
      press(place, 'on', async (at) => {
        const { turnedOn } = await client.call('specs.automations.turnOnCodeDrift', { params }, { idempotencyKey: createIdempotencyKey() })
        return { ...at, what: 'on', turnedOn }
      }),
    notNow: (place) =>
      press(place, 'hidden', async (at) => {
        await client.call('specs.automations.hideCodeDriftOffer', { params })
        return { ...at, what: 'hidden' }
      }),
    leave(place) {
      const done = state.done?.place === place ? null : state.done
      const problem = state.problem?.place === place ? null : state.problem
      if (done !== state.done || problem !== state.problem) set({ done, problem })
    },
  }
}

const stores = new Map<string, DriftOfferStore>()

/** The project's one store. */
export function driftOfferStoreFor(client: DriftOfferClient, orgId: string, projectId: string): DriftOfferStore {
  const key = `${orgId}:${projectId}`
  let store = stores.get(key)
  if (!store) {
    store = createDriftOfferStore(client, orgId, projectId)
    stores.set(key, store)
  }
  return store
}

/** Forgets the stores (tests). */
export function resetDriftOffers(): void {
  stores.clear()
}

const NONE: Pick<DriftOfferStore, 'snapshot' | 'subscribe'> = { snapshot: () => EMPTY, subscribe: () => () => {} }

/**
 * After something changed in the project, the offer is read this much later, and once for all that changes until then:
 * the server stores a document's code links just after the document's own event, and an agent that writes twenty
 * documents must not cost twenty reads.
 */
export const DRIFT_OFFER_EVENT_MS = 2500

/**
 * The project's offer: read when the view mounts, each time `readKey` changes and after the project's events (a run ends
 * with its documents proposed, so what there is to keep in step comes when a person creates and accepts them). Without a
 * project, none.
 */
export function useDriftOffer(source: { client: DriftOfferClient; orgId: string; projectId: string } | null, readKey = ''): { state: DriftOfferState; store: DriftOfferStore | null } {
  const client = source?.client
  const orgId = source?.orgId
  const projectId = source?.projectId
  const store = useMemo(() => (client && orgId && projectId ? driftOfferStoreFor(client, orgId, projectId) : null), [client, orgId, projectId])
  const { subscribe, snapshot } = store ?? NONE
  const state = useSyncExternalStore(subscribe, snapshot, snapshot)
  useEffect(() => {
    void store?.refresh()
  }, [store, readKey])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
    },
    [store],
  )
  useProjectEvents(orgId ?? '', projectId ?? null, () => {
    timer.current ??= setTimeout(() => {
      timer.current = null
      void store?.refresh()
    }, DRIFT_OFFER_EVENT_MS)
  }, undefined, undefined, isOnlySums)
  return { state, store }
}

/** The answer the card stands under: the run's last one, also once the offer is gone after a press on the card. */
export function driftCardAnswer(state: DriftOfferState): string | null {
  if (state.answer?.offer || state.answer?.ask) return state.answer.runAnswer?.messageId ?? null
  const pressed = [state.done, state.problem].find((x) => x?.place === 'chat')
  return pressed?.runAnswer?.messageId ?? null
}

/** How many repositories a sentence names before "and 4 more". */
const NAMED = 3

/** The repositories in a sentence: "acme/api and acme/web", "acme/a, acme/b, acme/c and 4 more". */
export function repositoryWords(names: readonly string[], more: (count: number) => string): string {
  return formatList(names.length <= NAMED + 1 ? names : [...names.slice(0, NAMED), more(names.length - NAMED)])
}
