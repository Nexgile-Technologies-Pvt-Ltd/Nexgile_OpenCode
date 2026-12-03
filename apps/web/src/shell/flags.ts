/**
 * Feature flags in the web app (OPS-16 step 3): which features are on for the person, so the app
 * hides or disables what is off instead of showing buttons that the platform would refuse. The
 * platform's own check (403 `feature_disabled`, the gateway's `FEATURE_DISABLED`) is the real
 * control; this only avoids dead buttons.
 *
 * - Inside an organisation (`/o/:orgSlug/…`) the answer of `GET /api/v1/orgs/:orgId/flags`
 *   (`flags.org`), evaluated for that organisation and the person; elsewhere (sign-up, the
 *   organisation picker) `GET /api/v1/me/flags` (`flags.me`), evaluated without an organisation.
 * - Loaded when the first page that needs a scope shows, then every 60 s while one does.
 * - A key the answer does not have, an answer not received yet and a failed load all count as on:
 *   the web app never hides a feature because it could not ask (a failed refresh keeps the last
 *   answer). A 401 is the session's (`platform.ts`).
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { FlagKey, PlatformClient } from '@nexgile/platform-client'
import { platform } from './platform'

/** How often a shown scope is read again. */
export const FLAGS_REFRESH_MS = 60_000

/** `me` (no organisation) or an organisation id. */
export type FlagScope = 'me' | (string & {})

export interface FlagsStoreDeps {
  client: Pick<PlatformClient, 'call'>
  setInterval?: (fn: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
  /** Logs a load that failed (kept, not shown). */
  warn?: (message: string, error: unknown) => void
}

export class FlagsStore {
  private readonly values = new Map<FlagScope, Readonly<Partial<Record<FlagKey, boolean>>>>()
  private readonly watchers = new Map<FlagScope, { count: number; timer: unknown }>()
  private readonly loading = new Map<FlagScope, Promise<void>>()
  private readonly listeners = new Set<() => void>()
  private version = 0
  private readonly every: (fn: () => void, ms: number) => unknown
  private readonly stopEvery: (handle: unknown) => void

  constructor(private readonly deps: FlagsStoreDeps) {
    this.every = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms))
    this.stopEvery = deps.clearInterval ?? (handle => clearInterval(handle as ReturnType<typeof setInterval>))
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Changes whenever an answer changes what a flag reads. */
  readonly snapshot = (): number => this.version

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

  /** Whether an answer for `scope` has arrived. */
  hasAnswer(scope: FlagScope): boolean {
    return this.values.has(scope)
  }

  /** Reads `scope` now (one request at a time per scope). */
  load(scope: FlagScope): Promise<void> {
    const running = this.loading.get(scope)
    if (running) return running
    const run = (async () => {
      try {
        const answer = scope === 'me' ? await this.deps.client.call('flags.me', {}) : await this.deps.client.call('flags.org', { params: { orgId: scope } })
        const before = this.values.get(scope)
        const next = { ...answer.flags } as Partial<Record<FlagKey, boolean>>
        this.values.set(scope, next)
        if (!before || JSON.stringify(before) !== JSON.stringify(next)) this.changed()
      } catch (error) {
        this.deps.warn?.(`[flags] ${scope === 'me' ? 'GET /api/v1/me/flags' : 'GET /api/v1/orgs/:orgId/flags'} failed; keeping the last answer`, error)
      } finally {
        this.loading.delete(scope)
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
      this.watchers.set(scope, { count: 1, timer: this.every(() => void this.load(scope), FLAGS_REFRESH_MS) })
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
      this.watchers.delete(scope)
    }
  }

  private changed(): void {
    this.version += 1
    for (const listener of [...this.listeners]) listener()
  }
}

/** The tab's flags. */
export const flagsStore = new FlagsStore({ client: platform, warn: (message, error) => console.warn(message, error) })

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
