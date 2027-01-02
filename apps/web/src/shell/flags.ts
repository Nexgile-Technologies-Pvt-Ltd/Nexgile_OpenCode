/**
 * Feature flags in the web app (OPS-16 step 3): which features are on for the person, so the app
 * hides or disables what is off instead of showing buttons that the platform would refuse. The
 * platform's own check (403 `feature_disabled`, the gateway's `FEATURE_DISABLED`) is the real
 * control; this only avoids dead buttons.
 *
 * - Inside an organisation (`/o/:orgSlug/…`) the answer of `GET /api/v1/orgs/:orgId/flags`
 *   (`flags.org`), evaluated for that organisation and the person; elsewhere (sign-up, the
 *   organisation picker) `GET /api/v1/me/flags` (`flags.me`), evaluated without an organisation.
 * - Product availability arrives with me.get. The first page that needs a scope still loads
 *   the full set of flags and refreshes it every 60 s while visible.
 * - A key the answer does not have, an answer not received yet and a failed load all count as on:
 *   the web app never hides a feature because it could not ask (a failed refresh keeps the last
 *   answer). A 401 is the session's (`platform.ts`).
 * - What is off by default does not show until the platform said that it is on, so a first load that failed is asked again within
 *   seconds and not with the next minute: until then the menu is shorter than it should be.
 * - What is switched off while somebody writes on the page goes only when their words are sent or gone (`typedNow`): the
 *   form would go with them. Until then the platform refuses it and says why, and the words stay in the form.
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { isTryPlace, TRY_SWITCHES, tryPlaceKey, type FlagKey, type Me, type PlatformClient, type TryPlace } from '@nexgile/platform-client'
import { statusOf } from './errors'
import { typedNow } from './kept-typing'
import { platform } from './platform'

/** How often a shown scope is read again. */
export const FLAGS_REFRESH_MS = 60_000
/** The wait after the `misses`-th failure in a row (from 0) of a scope of which nothing is known yet. `random`, 0 to 1: tabs that lost the service together do not all ask again together. */
export const flagsRetryMs = (misses: number, random = Math.random()): number => Math.min(FLAGS_REFRESH_MS, 1_000 * 2 ** misses) * (1 + random / 2)

/** `me` (no organisation) or an organisation id. */
export type FlagScope = 'me' | (string & {})

export interface FlagsStoreDeps {
  client: Pick<PlatformClient, 'call'>
  setInterval?: (fn: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
  /** Once, after `ms`. What it gives back calls it off. */
  after?: (fn: () => void, ms: number) => () => void
  /** Whether words stand on the page that nobody has stored: nothing is taken away from it then. */
  isWriting?: () => boolean
  /** Logs a load that failed (kept, not shown). */
  warn?: (message: string, error: unknown) => void
}

export class FlagsStore {
  private readonly values = new Map<FlagScope, Readonly<Partial<Record<FlagKey, boolean>>>>()
  private readonly watchers = new Map<FlagScope, { count: number; timer: unknown; misses: number; cancel(): void }>()
  private readonly loading = new Map<FlagScope, Promise<void>>()
  /** The scopes whose whole answer has arrived. Of the others `values` may hold the few that came with the session. */
  private readonly answered = new Set<FlagScope>()
  /** The scopes whose first load failed: nothing more is known of them. */
  private readonly unanswered = new Set<FlagScope>()
  private readonly listeners = new Set<() => void>()
  private version = 0
  private sessionId: string | undefined
  private generation = 0
  private readonly every: (fn: () => void, ms: number) => unknown
  private readonly stopEvery: (handle: unknown) => void
  private readonly after: (fn: () => void, ms: number) => () => void

  constructor(private readonly deps: FlagsStoreDeps) {
    this.every = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms))
    this.stopEvery = deps.clearInterval ?? (handle => clearInterval(handle as ReturnType<typeof setInterval>))
    this.after = deps.after ?? ((fn, ms) => {
      const timer = setTimeout(fn, ms)
      return () => clearTimeout(timer)
    })
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Changes whenever an answer changes what a flag reads. */
  readonly snapshot = (): number => this.version

  /** Apply the product flags before the shell sees a new session. Full flag reads
   * still run in the background, and a previous sign-in cannot update the next one. */
  setSession(me: Me | null): void {
    const id = me?.session.id
    let changed = false
    if (!me || (this.sessionId && this.sessionId !== id)) {
      this.generation++
      this.loading.clear()
      changed = this.values.size > 0 || this.unanswered.size > 0
      this.values.clear()
      this.answered.clear()
      this.unanswered.clear()
    }
    this.sessionId = id
    if (me?.productFlags) {
      for (const { orgId, suspended } of me.memberships) {
        const products = me.productFlags[orgId]
        if (suspended || !products) continue
        const previous = this.values.get(orgId)
        if (previous?.['specs.enabled'] === products['specs.enabled'] && previous?.['studio.enabled'] === products['studio.enabled']
          && previous?.['cloud.cowork.direct'] === products['cloud.cowork.direct'] && previous?.['cloud.ai'] === products['cloud.ai']) continue
        const next = this.whileWriting(previous, { ...previous, ...products })
        if (JSON.stringify(previous) === JSON.stringify(next)) continue
        this.values.set(orgId, next)
        changed = true
      }
    }
    if (changed) this.changed()
  }

  /** Whether `key` is on in `scope`: off only when the platform said so. */
  isOn(scope: FlagScope, key: FlagKey): boolean {
    return this.values.get(scope)?.[key] !== false
  }

  /**
   * Whether the platform said `key` is on in `scope`. Unlike `isOn`, an answer not received yet, a failed load and a
   * key the answer does not have all read as off: for what is shown only while a flag is on (OPS-10's beta badge).
   */
  isSetOn(scope: FlagScope, key: FlagKey): boolean {
    return this.values.get(scope)?.[key] === true
  }

  /**
   * SWI-2: whether the platform said that one system of a connection is on in the organisation: its switch is, and this system behind it, which
   * is opened by itself. An older platform answers for the switch only.
   */
  isPlaceOn(orgId: string, place: TryPlace): boolean {
    return this.isSetOn(orgId, TRY_SWITCHES[place]) && !this.isPlaceOff(orgId, place)
  }

  /** Whether the platform said that this system is off, for what shows only while its switch is on anyway. */
  isPlaceOff(orgId: string, place: TryPlace): boolean {
    const values: Readonly<Record<string, boolean | undefined>> | undefined = this.values.get(orgId)
    return values?.[tryPlaceKey(place)] === false
  }

  /** Whether the whole answer for `scope` has arrived, not only what came with the session. */
  hasAnswer(scope: FlagScope): boolean {
    return this.answered.has(scope)
  }

  /** Whether the whole answer for `scope` is still on its way: what stands behind a flag may come yet. One that could not be asked is not waited for. */
  isWaiting(scope: FlagScope): boolean {
    return !this.answered.has(scope) && !this.unanswered.has(scope)
  }

  /**
   * What a page behind a flag that is off by default does (`FlagGate`): `wait` until the platform was asked once, then
   * `on` or `off` as it said (a key it does not name is off), and `on` when it could not be asked: the page then says
   * itself what is wrong.
   */
  readOffByDefault(scope: FlagScope, key: FlagKey): 'wait' | 'on' | 'off' {
    const said = this.values.get(scope)?.[key]
    if (said === undefined && !this.answered.has(scope)) return this.unanswered.has(scope) ? 'on' : 'wait'
    return said === true ? 'on' : 'off'
  }

  /** Reads `scope` now (one request at a time per scope). */
  load(scope: FlagScope): Promise<void> {
    const running = this.loading.get(scope)
    if (running) return running
    const generation = this.generation
    const run = (async () => {
      try {
        const answer = scope === 'me' ? await this.deps.client.call('flags.me', {}) : await this.deps.client.call('flags.org', { params: { orgId: scope } })
        if (generation !== this.generation) return
        const before = this.values.get(scope)
        const next = this.whileWriting(before, { ...answer.flags })
        this.values.set(scope, next)
        const isFirst = !this.answered.has(scope)
        this.answered.add(scope)
        if (isFirst || JSON.stringify(before) !== JSON.stringify(next)) this.changed()
      } catch (error) {
        if (generation !== this.generation) return
        this.deps.warn?.(`[flags] ${scope === 'me' ? 'GET /api/v1/me/flags' : 'GET /api/v1/orgs/:orgId/flags'} failed; keeping the last answer`, error)
        if (!this.answered.has(scope) && !this.unanswered.has(scope)) {
          this.unanswered.add(scope)
          this.changed()
        }
        // a "no" stays one: it is the session's, or somebody has to do something
        const status = statusOf(error) ?? 0
        if (status === 0 || status >= 500) this.askSoon(scope)
      } finally {
        if (generation === this.generation) this.loading.delete(scope)
      }
    })()
    this.loading.set(scope, run)
    return run
  }

  /** A page that needs `scope`: loads it now and every 60 s until every such page is gone. */
  watch(scope: FlagScope): () => void {
    const current = this.watchers.get(scope)
    if (current) current.count += 1
    else {
      void this.load(scope)
      this.watchers.set(scope, { count: 1, timer: this.every(() => void this.load(scope), FLAGS_REFRESH_MS), misses: 0, cancel: () => {} })
    }
    let stopped = false
    return () => {
      if (stopped) return
      stopped = true
      const w = this.watchers.get(scope)
      if (!w) return
      w.count -= 1
      if (w.count > 0) return
      this.stopEvery(w.timer)
      w.cancel()
      this.watchers.delete(scope)
    }
  }

  /** Nothing is known of a scope that a page needs: it is asked for again before the next refresh. */
  private askSoon(scope: FlagScope): void {
    const w = this.watchers.get(scope)
    if (!w || this.answered.has(scope)) return
    w.cancel()
    w.cancel = this.after(() => void this.load(scope), flagsRetryMs(w.misses++))
  }

  /** What was on and is off now stays on while somebody writes; the next read asks again. */
  private whileWriting(before: Readonly<Partial<Record<FlagKey, boolean>>> | undefined, next: Partial<Record<FlagKey, boolean>>): Partial<Record<FlagKey, boolean>> {
    const off = before ? (Object.keys(next) as FlagKey[]).filter((key) => next[key] === false && before[key] === true) : []
    return off.length > 0 && this.deps.isWriting?.() ? { ...next, ...Object.fromEntries(off.map((key) => [key, true])) } : next
  }

  private changed(): void {
    this.version += 1
    for (const listener of [...this.listeners]) listener()
  }
}

/** The tab's flags. */
export const flagsStore = new FlagsStore({ client: platform, isWriting: () => typeof document !== 'undefined' && typedNow(true).length > 0, warn: (message, error) => console.warn(message, error) })

/** Older servers omit the initial flags. Reveal the links together once the
 * first read settles, keeping Studio hidden if it wasn't explicitly enabled. */
export function useProductFlags(orgId: string) {
  useSyncExternalStore(flagsStore.subscribe, flagsStore.snapshot, flagsStore.snapshot)
  useEffect(() => flagsStore.watch(orgId), [orgId])
  return {
    pending: flagsStore.readOffByDefault(orgId, 'studio.enabled') === 'wait',
    specsOn: flagsStore.isOn(orgId, 'specs.enabled'),
    studioOn: flagsStore.isSetOn(orgId, 'studio.enabled'),
    mapOn: flagsStore.isSetOn(orgId, 'cloud.company_map'),
    /** False for an organisation that uses no AI (Settings > AI): Cowork is nothing but an agent. */
    aiOn: flagsStore.isOn(orgId, 'cloud.ai'),
  }
}

/**
 * Whether `key` is on for the person: in the organisation `orgId`, or without one (`null`). Loads
 * the scope and keeps it fresh while the component shows.
 */
export function useFlag(key: FlagKey, orgId: string | null, store: FlagsStore = flagsStore): boolean {
  const scope: FlagScope = orgId ?? 'me'
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => store.watch(scope), [store, scope])
  return store.isOn(scope, key)
}

/** `useFlag` for somebody who asks for many flags: what it answers changes when an answer does. */
export function useFlags(orgId: string | null, store: FlagsStore = flagsStore): (key: FlagKey) => boolean {
  const scope: FlagScope = orgId ?? 'me'
  const version = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => store.watch(scope), [store, scope])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the store's version says when its answers changed
  return useCallback((key: FlagKey) => store.isOn(scope, key), [store, scope, version])
}

/**
 * Whether the platform said `key` is on for the person in the organisation (`isSetOn`): for what must not show, not even
 * for a moment, while a flag that is off by default is off (STU-1's Studio in the product switch).
 */
export function useSetFlag(key: FlagKey, orgId: string | null, store: FlagsStore = flagsStore): boolean {
  const scope: FlagScope = orgId ?? 'me'
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => store.watch(scope), [store, scope])
  return store.isSetOn(scope, key)
}

/** `useSetFlag` for somebody who asks for many flags: what it answers changes when an answer does. */
export function useSetFlags(orgId: string | null, store: FlagsStore = flagsStore): (key: FlagKey) => boolean {
  const scope: FlagScope = orgId ?? 'me'
  const version = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => store.watch(scope), [store, scope])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the store's version says when its answers changed
  return useCallback((key: FlagKey) => store.isSetOn(scope, key), [store, scope, version])
}

/** `isWaiting` of the organisation, loaded and kept fresh while the component shows: a list of what is on may still get longer. */
export function useFlagsWait(orgId: string, store: FlagsStore = flagsStore): boolean {
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => store.watch(orgId), [store, orgId])
  return store.isWaiting(orgId)
}

/** `isPlaceOn` and `isPlaceOff` for the kind of any connection, kept fresh as `useSetFlag` keeps it. What is not opened by itself is on. */
export function useOpenSystems(orgId: string, store: FlagsStore = flagsStore): { isOn(kind: string): boolean; isOff(kind: string): boolean } {
  const version = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => store.watch(orgId), [store, orgId])
  return useMemo(
    () => ({ isOn: (kind: string) => !isTryPlace(kind) || store.isPlaceOn(orgId, kind), isOff: (kind: string) => isTryPlace(kind) && store.isPlaceOff(orgId, kind) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the store's version says when its answers changed
    [store, orgId, version],
  )
}

/** The spaces in which a flag that is off by default is on; `isKnown`: each of them has said it. */
export function useSpacesWith(key: FlagKey, orgIds: readonly string[], store: FlagsStore = flagsStore): { ids: string[]; isKnown: boolean } {
  const said = useFlagInAny(key, orgIds, store)
  return { ids: orgIds.filter((id) => store.isSetOn(id, key)), isKnown: said !== 'wait' && orgIds.every((id) => store.readOffByDefault(id, key) !== 'wait') }
}

/** After a switch was turned here: the menu and the pages follow at once, not with the next look a minute later. The answer may come from an instance that has not heard it yet. */
export async function followUntil(orgId: string, isSo: () => boolean, store: Pick<FlagsStore, 'load'> = flagsStore, pause = 300): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await store.load(orgId)
    if (isSo()) return
    await new Promise((resolve) => setTimeout(resolve, pause))
  }
}

/** `readOffByDefault` of `key` for the person, loaded and kept fresh while the component shows. */
export function useFlagOffByDefault(key: FlagKey, orgId: string | null, store: FlagsStore = flagsStore): 'wait' | 'on' | 'off' {
  const scope: FlagScope = orgId ?? 'me'
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => store.watch(scope), [store, scope])
  return store.readOffByDefault(scope, key)
}

/** `useFlagOffByDefault` for a page that several parts share: on as soon as one of them is, and off once all of them are. */
export function useAnyFlagOffByDefault(keys: readonly FlagKey[], orgId: string | null, store: FlagsStore = flagsStore): 'wait' | 'on' | 'off' {
  const scope: FlagScope = orgId ?? 'me'
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => store.watch(scope), [store, scope])
  const states = keys.map((key) => store.readOffByDefault(scope, key))
  return states.includes('on') ? 'on' : states.includes('wait') ? 'wait' : 'off'
}

/**
 * `useFlagOffByDefault` for a page that shows several of the person's spaces: `on` as soon as it is on in one of them, `off` once all have
 * answered, `wait` until then. A space that could not be asked counts as off: the page has nothing to show for it.
 */
export function useFlagInAny(key: FlagKey, orgIds: readonly string[], store: FlagsStore = flagsStore): 'wait' | 'on' | 'off' {
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const ids = orgIds.join(' ')
  useEffect(() => {
    const stops = ids.split(' ').filter(Boolean).map((id) => store.watch(id))
    return () => stops.forEach((stop) => stop())
  }, [store, ids])
  if (orgIds.some((id) => store.isSetOn(id, key))) return 'on'
  return orgIds.some((id) => store.readOffByDefault(id, key) === 'wait') ? 'wait' : 'off'
}
