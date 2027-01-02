/**
 * The New workspace page's rules (WEB-04 step 3), apart from the page so they are unit-tested
 * (`__tests__/new-workspace.test.ts`):
 *
 * - Repositories: 1 to 5 (`WORKSPACE_REPOSITORIES_MAX`), in the order chosen; the first is the main repository (the
 *   workspace page opens its project). Archived repositories are not offered. A choice survives a new search and
 *   "Load more", and may mix installations.
 * - Name: defaults to the first chosen repository's name until the person types one; 1 to 80 characters after
 *   trimming, no control characters (PLT-07's `WorkspaceName`).
 * - Time zone: an IANA name, preset to the browser's (`Intl.DateTimeFormat().resolvedOptions().timeZone`), else UTC.
 * - Create: one `Idempotency-Key` made when the page opens and sent on every try (a retry after a lost answer makes one
 *   workspace; the server releases the key on any refusal, so a corrected retry may reuse it), a new one only after a
 *   success; no second request while one is in flight; a 429 holds the button for its `Retry-After`.
 * - The repository list (`RepositoryBrowser`): the server's `query` 300 ms after the last keystroke, 100 a page with
 *   "Load more", one installation at a time; an answer for an older search is dropped.
 * - Opened from another page (HND-02's Run in cloud dialog): `?repository=owner/name` is chosen when the page opens
 *   (when the organisation has it and it is not archived; `upload/<name>` is uploaded code, RPO-17, chosen from its own
 *   list), and `?returnTo=<path>` is where the person goes on, with
 *   `workspace=<the new id>` added, once the workspace's page had them trust the repositories.
 */
import { browserTimeZone, currentZoneName } from '../../format'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { createIdempotencyKey, isTimeZone, WORKSPACE_NAME_MAX, WORKSPACE_REPOSITORIES_MAX, type GitInstallation, type MachineSystem, type Repository, type ResourceClassName, type Workspace } from '@nexgile/platform-client'
import { isAzureFullName } from '@nexgile/shared/threads/azure-devops'
import { codeOf, invalidFields, isHandledBySession, reasonOf, retryAfterOf } from '../../shell/errors'
import { hostNameKey } from '../../shell/git-host-name'
import { safeReturnTo } from '../../shell/return-to'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { withReturnTo } from './agents-model'
import type { AgentsClient } from './workspaces-store'

export const SEARCH_DEBOUNCE_MS = 300
/**
 * PLT-05 lists an installation's repositories in a background job after GitHub's callback, so right after an install
 * the list can still be empty: for this long after the installation was made, an empty first page is read again.
 */
export const FIRST_SYNC_WAIT_MS = 120_000
/** How often that empty first page is read again. */
export const FIRST_SYNC_POLL_MS = 2_000
/** After "Refresh list" is queued the job asks the host: soon after it the list is read again, and once more for a host that takes longer. */
export const SYNC_REREADS_MS = [3_000, 12_000] as const
export const REPOSITORIES_PAGE_SIZE = 100

export type NameFault = 'required' | 'tooLong' | 'invalid'

export const NAME_FAULT_KEYS: Readonly<Record<NameFault, string>> = {
  required: 'cloud.newWorkspace.name.required',
  tooLong: 'cloud.newWorkspace.name.tooLong',
  invalid: 'cloud.newWorkspace.name.invalid',
}

export function checkWorkspaceName(name: string): NameFault | undefined {
  const trimmed = name.trim()
  if (trimmed.length === 0) return 'required'
  // PLT-07's `WorkspaceName` counts UTF-16 code units (zod's `max`), so this does too
  if (trimmed.length > WORKSPACE_NAME_MAX) return 'tooLong'
  if (/\p{Cc}/u.test(trimmed)) return 'invalid'
  return undefined
}

/** The name a workspace gets from its first repository: the part after `owner/`, cut to 80 characters. */
export function defaultNameFor(fullName: string): string {
  const name = fullName.slice(fullName.lastIndexOf('/') + 1) || fullName
  return name.slice(0, WORKSPACE_NAME_MAX)
}

/**
 * The browser's time zone when it is an IANA name PLT-07 takes, else UTC. By its current name (`Asia/Kolkata`, where
 * Chromium and WebKit answer `Asia/Calcutta`; WEB-12, `format.ts`).
 */
export function presetTimeZone(resolve: () => string | null | undefined = browserTimeZone): string {
  try {
    const resolved = resolve()
    const zone = resolved ? currentZoneName(resolved) : null
    return zone && isTimeZone(zone) ? zone : 'UTC'
  } catch {
    return 'UTC'
  }
}

/** The time zone choices: every IANA name the browser knows (by its current name), with UTC and the preset, sorted, each once. */
export function timeZoneChoices(preset: string, supported: () => string[] = () => (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []): string[] {
  let names: string[]
  try {
    names = supported()
  } catch {
    names = []
  }
  return [...new Set([...names.map(currentZoneName), 'UTC', preset])].filter(isTimeZone).sort((a, b) => a.localeCompare(b, shownLocale()))
}

/** "GitHub account" while the organisation's code is on GitHub only, else "Git account". */
export function accountsLabelKey(installations: ReadonlyArray<Pick<GitInstallation, 'provider'>>): string {
  return installations.every(one => one.provider === 'github') ? 'cloud.newWorkspace.installation.label' : 'cloud.newWorkspace.installation.labelGit'
}

/**
 * The host beside each account's name (locale keys by installation), once there is another one than GitHub: the same
 * company often has one name on two hosts. A Git server's own name is its address already.
 */
export function accountHosts(installations: ReadonlyArray<Pick<GitInstallation, 'id' | 'provider'>>): ReadonlyMap<string, string> {
  if (installations.every(one => one.provider === 'github')) return new Map()
  return new Map(installations.filter(one => one.provider !== 'generic').map(one => [one.id, hostNameKey(one.provider)]))
}

/** Which repositories a workspace may use is changed on GitHub for an installation of the App, else in Settings, Git. */
export function changedOnGitHub(installation: Pick<GitInstallation, 'provider'> | null): boolean {
  return installation?.provider === 'github'
}

/** The sign-in of a connection that its host refuses, or that has ended: its repositories cannot be checked out until it is replaced. */
export function signInRefused(installation: Pick<GitInstallation, 'connection'> | null): boolean {
  return (installation?.connection?.credentialState ?? 'valid') !== 'valid'
}

/** The account that is chosen when the page opens: the first one whose repositories can be checked out. */
export function firstAccount<T extends Pick<GitInstallation, 'suspended' | 'connection'>>(installations: readonly T[]): T | undefined {
  return installations.find(one => !one.suspended && !signInRefused(one)) ?? installations[0]
}

/** The initials shown for an installation's account (no image is fetched): the first letters of its first two words. */
export function accountInitials(login: string): string {
  const words = login.split(/[-_.\s]+/).filter(Boolean)
  const letters = (words.length > 1 ? [words[0]![0], words[1]![0]] : [...(words[0] ?? login)].slice(0, 2)).join('')
  return letters.toUpperCase() || '?'
}

/** Repositories offered: not archived. */
export function offered(items: readonly Repository[]): Repository[] {
  return items.filter(r => !r.archived)
}

/** What a workspace is made of: a repository of a Git host, or uploaded code (RPO-17). */
export type WorkspaceRepository = Pick<Repository, 'id' | 'fullName'>

/** The chosen repositories, in the order chosen (the first is the main one). */
export class RepositorySelection {
  private readonly chosen: WorkspaceRepository[]

  constructor(chosen: readonly WorkspaceRepository[] = []) {
    this.chosen = [...chosen]
  }

  get items(): readonly WorkspaceRepository[] {
    return this.chosen
  }

  get size(): number {
    return this.chosen.length
  }

  get full(): boolean {
    return this.chosen.length >= WORKSPACE_REPOSITORIES_MAX
  }

  get main(): WorkspaceRepository | null {
    return this.chosen[0] ?? null
  }

  has(id: string): boolean {
    return this.chosen.some(r => r.id === id)
  }

  /** Whether the checkbox of this repository is disabled: five are chosen and it is not one of them. */
  locked(id: string): boolean {
    return this.full && !this.has(id)
  }

  /** A new selection with the repository added (at the end) or removed; adding a sixth does nothing. */
  toggle(repo: WorkspaceRepository): RepositorySelection {
    if (this.has(repo.id)) return new RepositorySelection(this.chosen.filter(r => r.id !== repo.id))
    if (this.full) return this
    return new RepositorySelection([...this.chosen, repo])
  }
}

/** The name field: follows the first repository until the person types; what Create sends. */
export interface NameState {
  value: string
  edited: boolean
}

export function nameAfterSelection(name: NameState, selection: RepositorySelection): NameState {
  if (name.edited) return name
  return { value: selection.main ? defaultNameFor(selection.main.fullName) : '', edited: false }
}

export interface CreateProblem extends AgentsProblem {
  /** Shown under this field instead of above the button. */
  field?: 'name' | 'timeZone' | 'repositories'
  retryAfterSeconds?: number
}

/** The words for a refused `workspaces.create` (PLT-07). */
export function createProblem(error: unknown): CreateProblem {
  const code = codeOf(error)
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    if (fields.includes('name')) return { field: 'name', key: 'cloud.newWorkspace.name.invalid' }
    if (fields.includes('timeZone')) return { field: 'timeZone', key: 'cloud.newWorkspace.timeZone.invalid' }
    if (fields.includes('repositoryIds')) return { field: 'repositories', key: 'cloud.newWorkspace.repositories.invalid' }
  }
  if (code === 'conflict' && reasonOf(error) === 'repository_removed') return { field: 'repositories', key: 'cloud.newWorkspace.repositories.removed' }
  if (code === 'not_found') return { field: 'repositories', key: 'cloud.newWorkspace.repositories.notFound' }
  if (code === 'rate_limited') {
    const seconds = retryAfterOf(error)
    return { key: 'web.common.rateLimited', values: { seconds }, retryAfterSeconds: seconds }
  }
  return agentsProblem(error)
}

export type CreateOutcome =
  | { kind: 'invalid'; name?: NameFault; repositories?: 'none' }
  | { kind: 'busy' }
  | { kind: 'created'; workspace: Workspace }
  | { kind: 'failed'; problem: CreateProblem }
  /** A 401: the session shows what happens next; the page shows nothing. */
  | { kind: 'handled' }

export interface CreateValues {
  name: string
  repositories: readonly WorkspaceRepository[]
  timeZone: string
  size: ResourceClassName
  /** MCH-9: only where there is a choice; without it the platform decides. */
  place?: { runsOn: 'cloud' | 'own_machines' } | { poolId: string }
  /** MCH-11: what it is for; without it Linux. */
  system?: MachineSystem
}

export interface NewWorkspaceFormDeps {
  client: AgentsClient
  orgId: string
  now?: () => number
  newKey?: () => string
  /** The zone the page starts with, and what to do with a workspace that was given another one: its clock was chosen, so the page does not ask about it (`timezone-notice.ts`). */
  clock?: { preset: string; onChosen: (workspaceId: string) => void }
}

/** One open New workspace page: its idempotency key, whether a create is in flight, how long a 429 holds it. */
export class NewWorkspaceForm {
  private key: string
  private busy = false
  private holdUntil = 0
  private readonly now: () => number
  private readonly newKey: () => string

  constructor(private readonly deps: NewWorkspaceFormDeps) {
    this.newKey = deps.newKey ?? createIdempotencyKey
    this.key = this.newKey()
    this.now = deps.now ?? (() => Date.now())
  }

  get idempotencyKey(): string {
    return this.key
  }

  get inFlight(): boolean {
    return this.busy
  }

  heldSeconds(): number {
    return Math.max(0, Math.ceil((this.holdUntil - this.now()) / 1000))
  }

  async submit(values: CreateValues): Promise<CreateOutcome> {
    if (this.busy || this.heldSeconds() > 0) return { kind: 'busy' }
    const name = checkWorkspaceName(values.name)
    if (name || values.repositories.length === 0) {
      return { kind: 'invalid', ...(name ? { name } : {}), ...(values.repositories.length === 0 ? { repositories: 'none' as const } : {}) }
    }
    this.busy = true
    try {
      const body = {
        name: values.name.trim(),
        repositoryIds: values.repositories.slice(0, WORKSPACE_REPOSITORIES_MAX).map(r => r.id),
        timeZone: isTimeZone(values.timeZone) ? values.timeZone : 'UTC',
        resourceClass: values.size,
        ...values.place,
        ...(values.system ? { system: values.system } : {}),
      }
      const { workspace } = await this.deps.client.call('workspaces.create', { params: { orgId: this.deps.orgId }, body }, { idempotencyKey: this.key })
      this.key = this.newKey()
      if (this.deps.clock && body.timeZone !== this.deps.clock.preset) this.deps.clock.onChosen(workspace.id)
      return { kind: 'created', workspace }
    } catch (error) {
      if (isHandledBySession(error)) return { kind: 'handled' }
      const problem = createProblem(error)
      if (problem.retryAfterSeconds) this.holdUntil = this.now() + problem.retryAfterSeconds * 1000
      return { kind: 'failed', problem }
    } finally {
      this.busy = false
    }
  }
}

export interface BrowserSnapshot {
  installationId: string | null
  query: string
  items: readonly Repository[]
  /** More pages wait behind "Load more". */
  more: boolean
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** "Load more" is reading the next page (the shown items stay). */
  loadingMore: boolean
  problem: AgentsProblem | null
  /** The installation is new and has no repository listed yet: the first sync may still run, and the list is read again. */
  waitingForSync: boolean
}

export interface RepositoryBrowserDeps {
  client: AgentsClient
  orgId: string
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** The clock for FIRST_SYNC_WAIT_MS (tests). */
  now?: () => number
}

/**
 * The repository list of one installation: search with the server's `query` (300 ms after the last keystroke), pages
 * of 100 with "Load more", archived ones left out. Each new search aborts the one before; a late answer is dropped.
 */
export class RepositoryBrowser {
  private snapshot: BrowserSnapshot = { installationId: null, query: '', items: [], more: false, status: 'idle', loadingMore: false, problem: null, waitingForSync: false }
  private readonly listeners = new Set<() => void>()
  private cursor: string | null = null
  private generation = 0
  private controller: AbortController | null = null
  private timer: unknown = null
  private rereads: unknown[] = []
  /** Until when an empty first page is read again (the installation's `createdAt` + FIRST_SYNC_WAIT_MS). */
  private syncWaitUntil = 0
  private seenUrl: string | undefined
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void

  constructor(private readonly deps: RepositoryBrowserDeps) {
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = deps.clearTimer ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>))
  }

  readonly getSnapshot = (): BrowserSnapshot => this.snapshot

  /** The page of one of the installation's repositories at its host, also while the list is read again or a search finds none. */
  readonly repositoryUrl = (): string | undefined => this.seenUrl

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Shows another installation's repositories (now, no wait), keeping the search text. `createdAt` is the
   * installation's: while it is newer than FIRST_SYNC_WAIT_MS, an empty list is read again every FIRST_SYNC_POLL_MS.
   */
  selectInstallation(installationId: string, createdAt?: string): Promise<void> {
    if (installationId === this.snapshot.installationId && this.snapshot.status !== 'idle') return Promise.resolve()
    const made = createdAt ? Date.parse(createdAt) : Number.NaN
    this.syncWaitUntil = Number.isFinite(made) ? made + FIRST_SYNC_WAIT_MS : 0
    this.seenUrl = undefined
    this.set({ installationId, waitingForSync: false })
    return this.reload()
  }

  /** The search text: read 300 ms after the last change. */
  search(query: string): void {
    this.set({ query })
    this.cancelTimer()
    this.timer = this.setTimer(() => {
      this.timer = null
      void this.reload()
    }, SEARCH_DEBOUNCE_MS)
  }

  /** Reads the first page again (after a search, a sync, or Retry). */
  reload(): Promise<void> {
    this.cancelTimer()
    return this.read(false)
  }

  /** "Refresh list" is queued: what the host answers comes into the list by itself. `onDone`: after the last look. */
  synced(onDone: () => void): Promise<void> {
    this.cancelRereads()
    this.rereads = SYNC_REREADS_MS.map((ms, n) => this.setTimer(() => {
      // further pages that were loaded meanwhile stay, and so does what is being read just now
      const isReread = this.snapshot.status === 'ready' && !this.snapshot.loadingMore && this.snapshot.items.length <= REPOSITORIES_PAGE_SIZE
      void (isReread ? this.read(false, true) : Promise.resolve()).then(() => { if (n === SYNC_REREADS_MS.length - 1) onDone() })
    }, ms))
    return this.reload()
  }

  loadMore(): Promise<void> {
    if (!this.snapshot.more || this.snapshot.loadingMore || this.snapshot.status === 'loading') return Promise.resolve()
    return this.read(true)
  }

  /** Stops timers and requests (the page closed). */
  dispose(): void {
    this.cancelTimer()
    this.cancelRereads()
    this.controller?.abort()
    this.listeners.clear()
  }

  /** `isReread`: nobody asked for it, so it says nothing of itself, and when it fails the list stays. */
  private async read(append: boolean, isReread = false): Promise<void> {
    const installationId = this.snapshot.installationId
    if (!installationId) return
    this.controller?.abort()
    const controller = new AbortController()
    this.controller = controller
    const generation = ++this.generation
    const query = this.snapshot.query.trim().slice(0, 100)
    // A read again while waiting for the first sync keeps its status line instead of flashing "Loading"
    const quiet = isReread || (!append && this.snapshot.waitingForSync)
    if (!quiet) this.set(append ? { loadingMore: true, problem: null } : { status: 'loading', items: [], more: false, problem: null, loadingMore: false })
    try {
      const answer = await this.deps.client.call(
        'repositories.list',
        {
          params: { orgId: this.deps.orgId },
          query: { installationId, limit: REPOSITORIES_PAGE_SIZE, ...(query ? { query } : {}), ...(append && this.cursor ? { cursor: this.cursor } : {}) },
        },
        { signal: controller.signal },
      )
      if (generation !== this.generation) return
      this.cursor = answer.nextCursor
      this.seenUrl = answer.items[0]?.htmlUrl ?? this.seenUrl
      const known = new Set(append ? this.snapshot.items.map(r => r.id) : [])
      const fresh = offered(answer.items).filter(r => !known.has(r.id))
      const waitingForSync = !append && !query && answer.items.length === 0 && (this.deps.now ?? Date.now)() < this.syncWaitUntil
      this.set({ items: append ? [...this.snapshot.items, ...fresh] : fresh, more: answer.nextCursor !== null, status: 'ready', loadingMore: false, problem: null, waitingForSync })
      if (waitingForSync) {
        this.timer = this.setTimer(() => {
          this.timer = null
          void this.read(false)
        }, FIRST_SYNC_POLL_MS)
      }
    } catch (error) {
      if (generation !== this.generation || controller.signal.aborted || isReread) return
      const problem = agentsProblem(error)
      this.set(append ? { loadingMore: false, problem } : { status: 'error', loadingMore: false, problem, waitingForSync: false })
    }
  }

  private cancelRereads(): void {
    for (const reread of this.rereads) this.clearTimer(reread)
    this.rereads = []
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer)
    this.timer = null
  }

  private set(change: Partial<BrowserSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change }
    for (const listener of this.listeners) listener()
  }
}

/** What the address asks of the page: a repository to choose, and where to go on afterwards (a checked path). */
export function newWorkspaceRequest(search: string): { repository: string | null; returnTo: string | null } {
  const params = new URLSearchParams(search)
  const repository = params.get('repository')?.trim() ?? ''
  const back = safeReturnTo(params.get('returnTo'))
  // `owner/name`, a GitLab project's path through its groups, or an Azure DevOps organisation, project and repository, which
  // may have spaces (RPO-3.3); at most what a workspace's repository name may have
  const path = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+$/.test(repository) && !repository.split('/').some(part => part === '.' || part === '..')
  const named = repository.length <= 200 && (path || isAzureFullName(repository))
  return { repository: named ? repository : null, returnTo: back === '/' ? null : back }
}

/** The repository the address names, among a search's answer: same `owner/name` without case, not archived. */
export function requestedRepository(items: readonly Repository[], fullName: string): Repository | null {
  const wanted = fullName.toLowerCase()
  return offered(items).find(r => r.fullName.toLowerCase() === wanted) ?? null
}

/**
 * Where Create goes: the workspace's page. With `returnTo`, that page starts the workspace, has its owner trust the
 * repositories, and then goes to `returnTo` with the new workspace's id: nothing runs in a repository nobody trusted.
 */
export function afterCreatePath(returnTo: string | null, workspaceId: string, workspacePage: string): string {
  if (!returnTo) return workspacePage
  const at = returnTo.indexOf('?')
  const params = new URLSearchParams(at === -1 ? '' : returnTo.slice(at + 1))
  params.set('workspace', workspaceId)
  return withReturnTo(workspacePage, `${at === -1 ? returnTo : returnTo.slice(0, at)}?${params.toString()}`)
}
