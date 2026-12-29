/**
 * A spec's approvals (SPC-07's `GET …/approvals`), shared by the workflow bar and the Approvals panel of one page: one
 * store per organisation and spec, read when first used and again when SPC-02's project event stream says something
 * changed (`approval.changed`, a member change) or after the person acted. A quiet read that fails keeps what is shown.
 * Five parts of the page ask at the same moment, so quiet reads go one after the other (`inTurn`) and each answer is shown: with one
 * read for each who asks and only the last answer shown, a colleague read who approved a second and a half after it was known.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { SpecApprovals, SpecPhase } from '@nexgile/platform-client'
import { inTurn } from '../hooks/in-turn'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'

export type ApprovalsState = { status: 'loading' } | { status: 'ready'; value: SpecApprovals } | { status: 'error'; error: unknown }

export class ApprovalsStore {
  private state: ApprovalsState = { status: 'loading' }
  private listeners = new Set<() => void>()
  private round = 0
  /** The read whose answer is shown, or the action that was answered since. */
  private shown = 0
  private readonly again = inTurn(() => this.read(true))
  private started = false

  constructor(
    private readonly client: SpecsClient,
    private readonly orgId: string,
    private readonly specId: string,
  ) {}

  snapshot = (): ApprovalsState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    if (!this.started) {
      this.started = true
      void this.load(false)
    }
    return () => this.listeners.delete(listener)
  }

  /** Reads again; `quiet` keeps what is shown while it reads, and after a failure that a retry may fix. */
  load(quiet = true): Promise<void> {
    return quiet ? this.again() : this.read(false)
  }

  private async read(quiet: boolean): Promise<void> {
    const mine = ++this.round
    if (!quiet) this.set({ status: 'loading' })
    try {
      const value = await this.client.call('specs.approvals.get', { params: { orgId: this.orgId, specId: this.specId } })
      // one that was slower than the read after it, or than an action, says nothing new
      if (mine <= this.shown) return
      this.shown = mine
      this.set({ status: 'ready', value })
    } catch (error) {
      if (mine !== this.round) return
      if (quiet && this.state.status === 'ready' && specsProblem(error).retryable) return
      this.set({ status: 'error', error })
    }
  }

  /** What an action answered, until the next read. */
  replace(value: SpecApprovals): void {
    this.shown = ++this.round
    this.set({ status: 'ready', value })
  }

  private set(next: ApprovalsState): void {
    this.state = next
    for (const listener of [...this.listeners]) listener()
  }
}

const stores = new Map<string, ApprovalsStore>()

export function approvalsStoreFor(client: SpecsClient, orgId: string, specId: string): ApprovalsStore {
  const key = `${orgId}:${specId}`
  let store = stores.get(key)
  if (!store) {
    store = new ApprovalsStore(client, orgId, specId)
    stores.set(key, store)
  }
  return store
}

/** The approvals of a spec and `reload` (quiet). */
export function useSpecApprovals(client: SpecsClient, orgId: string, specId: string | null): { state: ApprovalsState | null; reload(): Promise<void> } {
  const store = specId ? approvalsStoreFor(client, orgId, specId) : null
  const subscribe = useCallback((listener: () => void) => (store ? store.subscribe(listener) : () => undefined), [store])
  const state = useSyncExternalStore(subscribe, () => store?.snapshot() ?? null, () => store?.snapshot() ?? null)
  // a page opened again reads fresh approvals
  useEffect(() => {
    if (store && store.snapshot().status !== 'loading') void store.load(true)
  }, [store])
  const reload = useCallback(async () => {
    await store?.load(true)
  }, [store])
  return { state, reload }
}

/** Someone pressed Approve away from the workflow bar (the review bar, once nothing is left to review). */
export interface ApproveRequest {
  specId: string
  phase: SpecPhase
  seq: number
}

let approveRequest: ApproveRequest | null = null
const approveListeners = new Set<() => void>()

/** Opens the Approve dialog of the page's workflow bar for this document. */
export function requestApprove(specId: string, phase: SpecPhase): void {
  approveRequest = { specId, phase, seq: (approveRequest?.seq ?? 0) + 1 }
  for (const listener of [...approveListeners]) listener()
}

function subscribeApprove(listener: () => void): () => void {
  approveListeners.add(listener)
  return () => approveListeners.delete(listener)
}

export function useApproveRequest(): ApproveRequest | null {
  return useSyncExternalStore(subscribeApprove, () => approveRequest, () => approveRequest)
}
