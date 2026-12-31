/**
 * What the start-up view shows (WEB-04 step 4), apart from the view so it is unit-tested with a fake platform and a
 * fake runner (`__tests__/startup-phases.test.ts`):
 *
 * 1. Platform: `workspaces.get` every 2 s while the workspace is `pending`, `provisioning`, `starting` or `stopping`
 *    ("Starting the workspace", with the time since the view opened and no promised duration, D2). `failed` shows the
 *    words for its `stateReason` with Try again (`workspaces.start`) and Delete; `stopped` offers Start; a 404 or a
 *    workspace being deleted is gone. Still not `running` after 5 minutes: one `workspace_startup_slow` breadcrumb
 *    with the workspace id and the last state (no names). While all workspaces are busy it waits in line (`waits`,
 *    TIM-4): read as often, with its place, and the time starts again when its turn has come.
 * 2. Runner, once `running` and WEB-05 has opened the runner connection: `cloud-workspace:get-status` and the push
 *    `cloud-workspace:status-changed` (RUN-03): each repository checking out, ready, failed (its words, RUN-03's
 *    message as text, and Try again: `cloud-workspace:sync-repositories`) or disconnected.
 * 3. Trust: each ready repository that is not trusted gets `cloud-workspace:get-trust-summary` (RUN-05). Its owner
 *    (D11) may trust it with `cloud-workspace:trust-repository(path, headSha)`, always the `headSha` of the summary
 *    shown. When the checkout moved meanwhile (`TRUST_STALE_HEAD`), the view says `cloud.trust.changed`, reads the
 *    summary again and does not trust by itself. Others wait for the owner. A checkout with links leading outside it
 *    cannot be trusted.
 *
 * The view is over once every repository is checked out: a chat works in a repository that nobody trusted yet (nothing of
 * it is loaded, and commands ask first), and asks for trust itself. Only whoever came here to trust one (`goesBack`) stays
 * until every repository is trusted. With a checkout that failed the person may open the workspace as it is.
 */
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { CloudRepositoryStatus, CloudWorkspaceStatus, TrustSummary } from '@nexgile/shared/protocol'
import type { Workspace, WorkspaceState } from '@nexgile/platform-client'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { isInLine, shownState } from './state-labels'
import type { AgentsClient } from './workspaces-store'

export const STARTUP_POLL_MS = 2_000
/** How often a stopped or failed workspace is read: somebody else may start it. */
export const STARTUP_SETTLED_POLL_MS = 5_000
/** Not running after this long: one `workspace_startup_slow` breadcrumb. */
export const STARTUP_SLOW_MS = 5 * 60_000

/** The runner connection WEB-05 opens (`WsRpcClient` fits it). */
export interface StartupRunner {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  on(channel: string, listener: (...args: unknown[]) => void): () => void
}

export interface StartupBreadcrumbs {
  addBreadcrumb(breadcrumb: { category: string; message: string; data?: Record<string, string | number> }): void
}

export type PlatformPhase = 'loading' | 'waits' | 'starting' | 'running' | 'stopped' | 'failed' | 'gone'

export interface TrustView {
  /** The summary shown, or null while it is read. */
  summary: TrustSummary | null
  loading: boolean
  /** A trust call is in flight. */
  trusting: boolean
  /** The checkout moved after the summary was shown (`cloud.trust.changed`). */
  changed: boolean
  problem: AgentsProblem | null
}

export interface StartupSnapshot {
  workspace: Workspace | null
  platform: PlatformPhase
  /** When the view opened (for the elapsed time). */
  openedAt: number
  /** The last platform call failed (polling goes on). */
  platformProblem: AgentsProblem | null
  /** A Try again, Start or sync the person pressed failed. */
  actionProblem: AgentsProblem | null
  /** Busy with Try again or Start. */
  acting: boolean
  /** RUN-03's checkouts, once the runner answered. */
  repositories: CloudRepositoryStatus[] | null
  runnerProblem: AgentsProblem | null
  syncing: boolean
  /** Per checkout path. */
  trust: Readonly<Record<string, TrustView>>
}

export interface StartupDeps {
  client: AgentsClient
  orgId: string
  workspaceId: string
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  crash?: StartupBreadcrumbs
  /** A workspace answer to put in the Agents cache too (`workspaces-store.ts`). */
  onWorkspace?: (workspace: Workspace) => void
}

const PLATFORM_OF: Record<WorkspaceState, PlatformPhase> = {
  pending: 'starting',
  provisioning: 'starting',
  starting: 'starting',
  stopping: 'starting',
  running: 'running',
  stopped: 'stopped',
  failed: 'failed',
  deleting: 'gone',
  deleted: 'gone',
}

export function platformPhaseOf(ws: Pick<Workspace, 'state' | 'desiredState' | 'line'>): PlatformPhase {
  if (ws.desiredState === 'deleted') return 'gone'
  if (isInLine(ws)) return 'waits'
  return PLATFORM_OF[shownState(ws)] ?? 'starting'
}

/** A checkout still waiting for trust: ready, not trusted. */
export function needsTrust(repo: CloudRepositoryStatus): boolean {
  return repo.state === 'ready' && !repo.trusted
}

/** Every checkout ready and trusted: the workspace page can show its project. */
export function allReady(repositories: readonly CloudRepositoryStatus[] | null): boolean {
  return repositories !== null && repositories.length > 0 && repositories.every(r => r.state === 'ready' && !!r.trusted)
}

/** Every checkout is there, trusted or not: the shared app opens, and asks for trust where something waits for it. */
export function allCheckedOut(repositories: readonly CloudRepositoryStatus[] | null): boolean {
  return repositories !== null && repositories.length > 0 && repositories.every(r => r.state === 'ready')
}

const OPENED_KEY = 'nexgile.web.workspaceOpened:'

/** What is still open about the checkouts: the ones that are not ready and trusted, and how each of them stands. */
function openQuestions(repositories: readonly CloudRepositoryStatus[]): string {
  return JSON.stringify(repositories.filter(r => r.state !== 'ready' || !r.trusted).map(r => [r.path, r.state, !!r.trusted]).sort())
}

/** The person opened the workspace although a checkout failed or waits for trust: a reload of the tab does not ask again. */
export function rememberOpened(storage: Pick<Storage, 'setItem'> | null, workspaceId: string, repositories: readonly CloudRepositoryStatus[] | null): void {
  if (!repositories) return
  try {
    storage?.setItem(OPENED_KEY + workspaceId, openQuestions(repositories))
  } catch {
    // A browser that keeps nothing asks again
  }
}

/** Whether the person opened the workspace in this tab with its checkouts exactly as they are now. */
export function openedAsItIs(storage: Pick<Storage, 'getItem'> | null, workspaceId: string, repositories: readonly CloudRepositoryStatus[] | null): boolean {
  if (!repositories || repositories.length === 0) return false
  try {
    return storage?.getItem(OPENED_KEY + workspaceId) === openQuestions(repositories)
  } catch {
    return false
  }
}

/** Whether a runner answer is RUN-03's status (it is data from the runner: checked before it is shown). */
export function isWorkspaceStatus(value: unknown): value is CloudWorkspaceStatus {
  if (!value || typeof value !== 'object') return false
  const repos = (value as { repositories?: unknown }).repositories
  return Array.isArray(repos) && repos.every(r => !!r && typeof r === 'object' && typeof (r as CloudRepositoryStatus).nameWithOwner === 'string' && typeof (r as CloudRepositoryStatus).path === 'string' && typeof (r as CloudRepositoryStatus).state === 'string')
}

export function isTrustSummary(value: unknown): value is TrustSummary {
  if (!value || typeof value !== 'object') return false
  const s = value as TrustSummary
  return typeof s.path === 'string' && typeof s.headSha === 'string' && !!s.wouldLoad && typeof s.wouldLoad === 'object' && Array.isArray(s.outsideLinks)
}

function runnerCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : undefined
}

/** The words for a refused runner call (RUN-10's guard and RUN-05's checks). */
export function runnerProblem(error: unknown): AgentsProblem {
  switch (runnerCode(error)) {
    case 'FORBIDDEN_ROLE':
    case 'AUTH_FAILED':
      return { key: 'cloud.common.notAllowed' }
    case 'TRUST_STALE_HEAD':
      return { key: 'cloud.trust.changed' }
    case 'TRUST_OUTSIDE_LINKS':
      return { key: 'cloud.trust.outsideLinks' }
    default:
      return { key: 'cloud.trust.runnerError' }
  }
}

const EMPTY_TRUST: TrustView = { summary: null, loading: false, trusting: false, changed: false, problem: null }

export class WorkspaceStartup {
  private snapshot: StartupSnapshot
  private readonly listeners = new Set<() => void>()
  private timer: unknown = null
  private polling = false
  private slowReported = false
  private runner: StartupRunner | null = null
  private stopRunner: (() => void) | null = null
  private disposed = false
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void

  constructor(private readonly deps: StartupDeps) {
    this.now = deps.now ?? (() => Date.now())
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = deps.clearTimer ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>))
    this.snapshot = {
      workspace: null,
      platform: 'loading',
      openedAt: this.now(),
      platformProblem: null,
      actionProblem: null,
      acting: false,
      repositories: null,
      runnerProblem: null,
      syncing: false,
      trust: {},
    }
  }

  readonly getSnapshot = (): StartupSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Reads the workspace now, then every 2 s until it runs or is gone, every 5 s while it is stopped or failed. */
  start(): Promise<void> {
    this.polling = true
    return this.poll()
  }

  /**
   * The workspace as the page's connector read it: opening a stopped workspace starts it, after this view read it as
   * stopped and stopped reading.
   */
  seen(workspace: Workspace): void {
    if (this.disposed || workspace.id !== this.deps.workspaceId) return
    this.applyWorkspace(workspace)
    this.plan()
  }

  /** WEB-05's runner connection, once open (null when it closes). */
  attachRunner(runner: StartupRunner | null): Promise<void> {
    if (runner === this.runner) return Promise.resolve()
    this.stopRunner?.()
    this.stopRunner = null
    this.runner = runner
    if (!runner) return Promise.resolve()
    this.stopRunner = runner.on(RPC_CHANNELS.cloudWorkspace.STATUS_CHANGED, (status: unknown) => {
      if (isWorkspaceStatus(status)) void this.applyStatus(status)
    })
    return this.readStatus()
  }

  dispose(): void {
    this.disposed = true
    this.cancelTimer()
    this.stopRunner?.()
    this.stopRunner = null
    this.listeners.clear()
  }

  /** Try again on a failed workspace, or Start on a stopped one. */
  async startWorkspace(): Promise<void> {
    if (this.snapshot.acting) return
    this.set({ acting: true, actionProblem: null })
    try {
      const { workspace } = await this.deps.client.call('workspaces.start', { params: { orgId: this.deps.orgId, workspaceId: this.deps.workspaceId } })
      this.slowReported = false
      this.set({ openedAt: this.now() })
      this.applyWorkspace(workspace)
      this.plan()
    } catch (error) {
      const problem = agentsProblem(error, { onWorkspace: true })
      if (problem.gone) this.set({ platform: 'gone' })
      else if (!problem.silent) this.set({ actionProblem: problem })
    } finally {
      this.set({ acting: false })
    }
  }

  /** Takes it out of the line for a free workspace. Throws when the platform refused: it began meanwhile, or is not reached. */
  async leaveLine(): Promise<void> {
    const { workspace } = await this.deps.client.call('workspaces.stop', { params: { orgId: this.deps.orgId, workspaceId: this.deps.workspaceId } })
    if (this.disposed) return
    this.applyWorkspace(workspace)
    this.plan()
  }

  /** Try again on a failed checkout: RUN-03 fetches or clones every connected repository again. */
  async syncRepositories(): Promise<void> {
    const runner = this.runner
    if (!runner || this.snapshot.syncing) return
    this.set({ syncing: true, actionProblem: null })
    try {
      const status = await runner.invoke(RPC_CHANNELS.cloudWorkspace.SYNC_REPOSITORIES)
      if (isWorkspaceStatus(status)) await this.applyStatus(status)
    } catch (error) {
      this.set({ actionProblem: runnerProblem(error) })
    } finally {
      this.set({ syncing: false })
    }
  }

  /** Trust this repository: sends the `headSha` of the summary shown, never a newer one. */
  async trust(path: string): Promise<void> {
    const runner = this.runner
    const view = this.snapshot.trust[path]
    if (!runner || !view?.summary || view.trusting || view.loading) return
    const shown = view.summary
    this.setTrust(path, { trusting: true, problem: null, changed: false })
    try {
      const answer = await runner.invoke(RPC_CHANNELS.cloudWorkspace.TRUST_REPOSITORY, path, shown.headSha)
      if (!isTrustSummary(answer)) throw Object.assign(new Error('unexpected answer'), { code: 'HANDLER_ERROR' })
      this.setTrust(path, { summary: answer, trusting: false })
      if (answer.trusted) this.markTrusted(path, answer)
    } catch (error) {
      if (runnerCode(error) === 'TRUST_STALE_HEAD') {
        // The checkout moved: show what it loads now, and let the person review it again
        this.setTrust(path, { trusting: false, changed: true })
        await this.readSummary(path, true)
        return
      }
      this.setTrust(path, { trusting: false, problem: runnerProblem(error) })
    }
  }

  /** Reads a summary again (Retry). */
  reloadSummary(path: string): Promise<void> {
    return this.readSummary(path, this.snapshot.trust[path]?.changed ?? false)
  }

  private async poll(): Promise<void> {
    if (this.disposed) return
    this.cancelTimer()
    try {
      const { workspace } = await this.deps.client.call('workspaces.get', { params: { orgId: this.deps.orgId, workspaceId: this.deps.workspaceId } })
      if (this.disposed) return
      this.set({ platformProblem: null })
      this.applyWorkspace(workspace)
    } catch (error) {
      if (this.disposed) return
      const problem = agentsProblem(error, { onWorkspace: true })
      if (problem.gone) {
        this.set({ platform: 'gone', platformProblem: null })
        return
      }
      if (!problem.silent) this.set({ platformProblem: problem })
    }
    this.plan()
  }

  private applyWorkspace(workspace: Workspace): void {
    // An answer that was on its way while a newer one came
    const shown = this.snapshot.workspace
    if (shown && Date.parse(workspace.stateChangedAt) < Date.parse(shown.stateChangedAt)) return
    this.deps.onWorkspace?.(workspace)
    const platform = platformPhaseOf(workspace)
    const hasBegun = this.snapshot.platform === 'waits' && platform !== 'waits'
    if (hasBegun) this.slowReported = false
    this.set({ workspace, platform, ...(hasBegun ? { openedAt: this.now() } : {}) })
    if (platform === 'starting' && !this.slowReported && this.now() - this.snapshot.openedAt >= STARTUP_SLOW_MS) {
      this.slowReported = true
      this.deps.crash?.addBreadcrumb({ category: 'agents', message: 'workspace_startup_slow', data: { workspaceId: workspace.id, state: workspace.state } })
    }
    if (platform === 'running' && this.runner && this.snapshot.repositories === null) void this.readStatus()
  }

  /** The next read: every 2 s while the workspace is on its way (or the last read failed), every 5 s while it waits for somebody to start it. */
  private plan(): void {
    this.cancelTimer()
    // The page's connector already polls and pushes its results through seen().
    // Only a standalone startup view starts its own polling loop.
    if (this.disposed || !this.polling) return
    const { platform, platformProblem } = this.snapshot
    if (platform === 'gone' || (platform === 'running' && !platformProblem)) return
    const waits = (platform === 'stopped' || platform === 'failed') && !platformProblem
    this.timer = this.setTimer(() => {
      this.timer = null
      void this.poll()
    }, waits ? STARTUP_SETTLED_POLL_MS : STARTUP_POLL_MS)
  }

  private async readStatus(): Promise<void> {
    const runner = this.runner
    if (!runner) return
    try {
      const status = await runner.invoke(RPC_CHANNELS.cloudWorkspace.GET_STATUS)
      if (runner !== this.runner || this.disposed) return
      if (!isWorkspaceStatus(status)) throw Object.assign(new Error('unexpected answer'), { code: 'HANDLER_ERROR' })
      this.set({ runnerProblem: null })
      await this.applyStatus(status)
    } catch (error) {
      if (runner === this.runner && !this.disposed) this.set({ runnerProblem: runnerProblem(error) })
    }
  }

  private async applyStatus(status: CloudWorkspaceStatus): Promise<void> {
    this.set({ repositories: status.repositories })
    const reads: Array<Promise<void>> = []
    for (const repo of status.repositories) {
      const view = this.snapshot.trust[repo.path]
      if (needsTrust(repo) && !view?.summary && !view?.loading) reads.push(this.readSummary(repo.path, false))
    }
    await Promise.all(reads)
  }

  private async readSummary(path: string, changed: boolean): Promise<void> {
    const runner = this.runner
    if (!runner) return
    this.setTrust(path, { loading: true, problem: null, changed })
    try {
      const summary = await runner.invoke(RPC_CHANNELS.cloudWorkspace.GET_TRUST_SUMMARY, path)
      if (!isTrustSummary(summary)) throw Object.assign(new Error('unexpected answer'), { code: 'HANDLER_ERROR' })
      this.setTrust(path, { summary, loading: false })
      if (summary.trusted) this.markTrusted(path, summary)
    } catch (error) {
      this.setTrust(path, { loading: false, problem: runnerProblem(error) })
    }
  }

  /** A trust the runner confirmed: the checkout shows as trusted before the next status push. */
  private markTrusted(path: string, summary: TrustSummary): void {
    const repos = this.snapshot.repositories
    if (!repos) return
    this.set({ repositories: repos.map(r => (r.path === path ? { ...r, trusted: summary.trusted, changedSinceTrust: summary.changedSinceTrust } : r)) })
  }

  private setTrust(path: string, change: Partial<TrustView>): void {
    const current = this.snapshot.trust[path] ?? EMPTY_TRUST
    this.set({ trust: { ...this.snapshot.trust, [path]: { ...current, ...change } } })
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer)
    this.timer = null
  }

  private set(change: Partial<StartupSnapshot>): void {
    if (this.disposed) return
    this.snapshot = { ...this.snapshot, ...change }
    for (const listener of this.listeners) listener()
  }
}
