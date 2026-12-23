/**
 * The code index line of a workspace's repository (SAG-07 step 5), as the Workspaces settings page shows it in its
 * "Code index" dialog: what state the runner's index of the default branch is in, how fresh, and whether the person may
 * ask for a rebuild. The page reads `workspaces.codeIndex.get`; the server still decides every request.
 *
 * | the status | the line |
 * |---|---|
 * | a commit pushed while the workspace was stopped | Waiting for the workspace to start (N pushes since) |
 * | `indexing` | Indexing… |
 * | `ready` | Ready, 12,345 files, at a1b2c3d, updated 3 minutes ago |
 * | `error` (no index to answer from) | The last update failed: <reason> |
 * | `idle` | Waiting to be indexed |
 * | `unknown` | Not indexed yet: the workspace indexes it when it starts |
 *
 * A `lastError` beside a usable index adds "The last update failed: <reason>. The previous index still answers.", and
 * a repository with more files than there is room for (`truncated`, RPO-6) says "Ready, 42,000 of 90,000 files, chosen by
 * area, …" and lists the folders that come first, or that those nearest the root are indexed.
 */
import { roleAllows, type CODE_INDEX_ERROR_CODES, type CodeIndexRepository, type OrgRole, type Workspace, type WorkspaceState } from '@nexgile/platform-client'

export interface CodeIndexText {
  key: string
  values?: Record<string, string | number>
}

export interface CodeIndexLine {
  /** The state's sentence. */
  main: CodeIndexText
  /** More sentences: the last failure, the file limit. */
  notes: CodeIndexText[]
  /** For `data-code-index-state` (tests, styling). */
  state: CodeIndexRepository['state'] | 'waiting'
}

/** The short form of a commit the line shows. */
export const shortCommit = (commit: string) => commit.slice(0, 7)

/** The reason words of each error code the status can carry (`CODE_INDEX_ERROR_CODES`, the runner's codes). */
const ERROR_REASON_KEYS: Readonly<Record<(typeof CODE_INDEX_ERROR_CODES)[number], string>> = {
  no_checkout: 'specs.codeIndex.error.no_checkout',
  worktree_failed: 'specs.codeIndex.error.worktree_failed',
  fetch_failed: 'specs.codeIndex.error.fetch_failed',
  commit_not_found: 'specs.codeIndex.error.commit_not_found',
  checkout_failed: 'specs.codeIndex.error.checkout_failed',
  index_failed: 'specs.codeIndex.error.index_failed',
}

/** The reason words of a runner's error code; a code this page does not know reads as unexpected. */
export function errorReasonKey(code: string): string {
  return Object.hasOwn(ERROR_REASON_KEYS, code) ? ERROR_REASON_KEYS[code as keyof typeof ERROR_REASON_KEYS] : 'specs.codeIndex.error.unexpected'
}

/**
 * The line of one repository. `formatCount` and `when` give the file count and the time of the last change in the
 * person's language (the page passes `Intl.NumberFormat` and `relativeTime`).
 */
export function codeIndexLine(repo: CodeIndexRepository, format: { count(n: number): string; when(iso: string): string | null }): CodeIndexLine {
  const notes: CodeIndexText[] = []
  const usable = repo.commit !== null && (repo.state === 'ready' || repo.state === 'indexing')
  if (repo.lastError && repo.state !== 'error') {
    notes.push({ key: usable ? 'specs.codeIndex.failedKept' : 'specs.codeIndex.failed', values: { reason: errorReasonKey(repo.lastError.code) } })
  }
  if (repo.truncated) notes.push({ key: repo.areas.length > 0 ? 'specs.codeIndex.areas' : 'specs.codeIndex.truncated' })
  if (repo.pendingCommit) {
    return { state: 'waiting', main: { key: 'specs.codeIndex.waiting', values: { count: Math.max(1, repo.pendingPushes) } }, notes }
  }
  switch (repo.state) {
    case 'ready': {
      const when = repo.indexedAt ? format.when(repo.indexedAt) : null
      const part = repo.truncated && repo.fileTotal !== null
      const values = { count: repo.fileCount, files: format.count(repo.fileCount), ...(part ? { total: format.count(repo.fileTotal!) } : {}), commit: repo.commit ? shortCommit(repo.commit) : '' }
      const [key, withoutTime] = !part
        ? ['specs.codeIndex.ready', 'specs.codeIndex.readyNoTime']
        : repo.areas.length > 0
          ? ['specs.codeIndex.readyAreas', 'specs.codeIndex.readyAreasNoTime']
          : ['specs.codeIndex.readyPart', 'specs.codeIndex.readyPartNoTime']
      return { state: 'ready', main: when ? { key, values: { ...values, when } } : { key: withoutTime, values }, notes }
    }
    case 'indexing':
      return { state: 'indexing', main: { key: 'specs.codeIndex.indexing' }, notes }
    case 'error':
      return { state: 'error', main: { key: 'specs.codeIndex.failed', values: { reason: errorReasonKey(repo.lastError?.code ?? '') } }, notes }
    case 'idle':
      return { state: 'idle', main: { key: 'specs.codeIndex.idle' }, notes }
    default:
      return { state: 'unknown', main: { key: 'specs.codeIndex.notYet' }, notes }
  }
}

/**
 * Whether the person may ask for a rebuild (the server's rule: the workspace's owner, or `workspace.manage`, which an
 * organisation owner or admin keeps when the owner also added them as editor or viewer).
 */
export function mayRebuild(ws: Pick<Workspace, 'myAccess'>, orgRole: OrgRole | undefined): boolean {
  if (!ws.myAccess) return false
  return ws.myAccess === 'owner' || ws.myAccess === 'manage' || (orgRole !== undefined && roleAllows(orgRole, 'workspace.manage'))
}

/** Whether a rebuild can be asked now: only a running workspace's runner rebuilds (409 `workspace_not_running`). */
export function canRebuildNow(ws: Pick<Workspace, 'state'>): boolean {
  return ws.state === 'running'
}

/**
 * How soon the open dialog reads the status again: every 10 seconds while something changes (a repository indexing,
 * waiting to be indexed or for the workspace to start, a rebuild the person asked for, or the workspace itself starting
 * or stopping, so Rebuild shows soon after it runs), else every 30 seconds, so a push shows its commit within a minute.
 * The route allows 60 reads a minute.
 */
export const CODE_INDEX_READ_MS = { changing: 10_000, steady: 30_000 } as const

/** Workspace states that stay until someone acts; any other is on its way to one of these. */
const SETTLED_STATES: ReadonlySet<WorkspaceState> = new Set<WorkspaceState>(['running', 'stopped', 'failed', 'deleted'])

export function nextReadMs(repositories: readonly CodeIndexRepository[], asked: boolean, workspaceState?: WorkspaceState): number {
  const changing = asked
    || (workspaceState !== undefined && !SETTLED_STATES.has(workspaceState))
    || repositories.some(r => r.pendingCommit !== null || (r.state !== 'ready' && r.state !== 'error'))
  return changing ? CODE_INDEX_READ_MS.changing : CODE_INDEX_READ_MS.steady
}
