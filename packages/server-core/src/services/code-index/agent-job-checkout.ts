/**
 * SAG-08 (#413): the detached checkout of an agent job on the cloud runner. A check reads the code at a known commit
 * without touching any checkout a thread or a person uses:
 *
 *   git -C <repositoryPath> fetch origin +<ref>:refs/nexgile/agent-jobs/<jobId>/head
 *   git -C <repositoryPath> worktree add --detach <workspace root>/.agent-jobs/<jobId> <commit>
 *
 * The turn's session works in that folder; after the turn (success, failure, cancel or timeout) the worktree is
 * removed with `git worktree remove --force` and the temporary refs deleted. A runner stopped during a turn leaves both
 * behind: the next checkout job removes every `.agent-jobs` folder and temporary ref of a job not running.
 *
 * Input checks first (`specAgentCheckoutProblem`, and `repositoryPath` must be one of the runner's connected
 * checkouts): a request that fails them ends `ref_not_found` before any `git` process of the job starts. A repository
 * the runner does not have or has not cloned (connected to the project after its agent workspace was made, before the
 * runner's next heartbeat) first makes the runner read its connected list again and clone what is new (`refresh`),
 * once. A repository that is opened on demand (RPO-5.1) is opened first (`openReading`), and stays open while the job
 * runs. Every `git` call gets its arguments as an array (the runner's `spawnCodeIndexGit`: no shell, hooks off, no
 * prompt). With `diffBase` (SAG-06) the base branch is fetched too and the changed files since the merge base are
 * summarised for `{{DIFF_STAT}}`.
 *
 * A fetch that fails is tried once more: another fetch of the same clone can hold a lock for a moment, and a Git host
 * drops a connection now and then. Errors carry short codes only, never Git's text (it can hold paths or a remote's
 * message); the log says of which kind the failure was.
 */
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  escapeUntrustedData,
  specAgentCheckoutProblem,
  SPEC_AGENT_DIFF_MAX_FILES_DEFAULT,
  type SpecAgentCheckoutError,
  type SpecAgentCheckoutRequest,
} from '@nexgile/shared/specs'
import { fillWorktreeSubmodules } from '../coding-repos/worktree-submodules.ts'
import type { CodeIndexGit } from './repo-code-indexes.ts'

/** The folder of the jobs' worktrees, inside the workspace root (beside the checkouts, never inside one). */
export const AGENT_JOB_CHECKOUT_FOLDER = '.agent-jobs'
/** The temporary refs' namespace in each clone: `<prefix><jobId>/head` and, with `diffBase`, `<prefix><jobId>/base`. */
export const AGENT_JOB_REF_PREFIX = 'refs/nexgile/agent-jobs/'

const FETCH_TIMEOUT_MS = 90_000
const WORKTREE_TIMEOUT_MS = 120_000
const LOCAL_TIMEOUT_MS = 30_000
/** Before the second try of a fetch. */
const FETCH_AGAIN_MS = 1_500

export interface AgentJobCheckoutDeps {
  /** `NEXGILE_WORKSPACE_ROOT`: the checkouts live below it, the jobs' worktrees in `<root>/.agent-jobs`. */
  workspaceRoot: string
  /** RUN-03's connected checkouts (their `mountPath`). */
  repositories(): ReadonlyArray<{ path: string }>
  /**
   * RUN-03: read the connected list again and clone what is new; resolves when that sync ended. Asked once when a
   * job names a repository the runner does not have, or has not cloned. Absent: no second look.
   */
  refresh?(): Promise<void>
  /**
   * RPO-5.1: opens the repository of that path for the job when it is one that is opened on demand, and waits for it;
   * null when it is not. The caller releases it when the job ends.
   */
  openReading?(repositoryPath: string, jobId: string): Promise<{ ok: boolean } | null>
  git: CodeIndexGit
  log?: (message: string) => void
  /** Before the second try of a fetch that failed (tests). */
  fetchAgainMs?: number
}

export type PreparedAgentJobCheckout =
  | { ok: true; path: string; repositoryPath: string; commit: string; diffStat?: string }
  | { ok: false; error: SpecAgentCheckoutError; detail: string }

export function agentJobCheckoutPath(workspaceRoot: string, jobId: string): string {
  return join(workspaceRoot, AGENT_JOB_CHECKOUT_FOLDER, jobId)
}

const tempRef = (jobId: string) => `${AGENT_JOB_REF_PREFIX}${jobId}/head`
const baseRef = (jobId: string) => `${AGENT_JOB_REF_PREFIX}${jobId}/base`
const COMMIT = /^[0-9a-f]{40,64}$/

function realPathOf(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

/** The connected checkout `repositoryPath` names (compared as real paths), or null. */
export function connectedRepositoryOf(deps: Pick<AgentJobCheckoutDeps, 'repositories'>, repositoryPath: string): string | null {
  if (!repositoryPath.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(repositoryPath)) return null
  const wanted = resolve(repositoryPath)
  for (const r of deps.repositories()) {
    const path = resolve(r.path)
    if (path === wanted || realPathOf(path) === realPathOf(wanted)) return path
  }
  return null
}

/** Whether a job works or begins now. It is asked at each step of a clean-up and never copied: another job may begin while one goes on. */
export type JobsAtWork = Pick<ReadonlySet<string>, 'has'>

/** `ref_not_found` when the remote has no such ref, else `fetch_failed`: a code, never Git's text. */
function fetchError(stderr: string): SpecAgentCheckoutError {
  return /couldn't find remote ref|not our ref|no such ref|unknown revision|invalid refspec/i.test(stderr) ? 'ref_not_found' : 'fetch_failed'
}

/** What kind of failure it was, for the log: a word of ours, never Git's text. */
function fetchFailureKind(stderr: string): 'lock' | 'refused' | 'network' | 'other' {
  if (/\.lock'?: File exists|cannot lock ref|unable to (create|update|lock)|shallow file has changed/i.test(stderr)) return 'lock'
  if (/authentication failed|could not read username|permission denied|access denied|returned error: 40[134]|repository not found/i.test(stderr)) return 'refused'
  if (/could not resolve host|failed to connect|couldn't connect|connection (was )?(reset|refused|timed out|closed)|early EOF|hung up|RPC failed|returned error: 5\d\d|TLS|SSL/i.test(stderr)) return 'network'
  return 'other'
}

/** Fetches one ref into a temporary one, and tries once more when that failed in another way than by its time. */
async function fetchInto(deps: AgentJobCheckoutDeps, repo: string, from: string, to: string, step: string): Promise<{ error: SpecAgentCheckoutError; detail: string } | null> {
  for (let last = false; ; last = true) {
    const run = await deps.git(['-C', repo, 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', `+${from}:${to}`], { timeoutMs: FETCH_TIMEOUT_MS })
    if (run.code === 0) return null
    if (run.timedOut) return { error: 'fetch_failed', detail: `${step}_timeout` }
    const [error, kind] = [fetchError(run.stderr), fetchFailureKind(run.stderr)]
    if (error === 'ref_not_found') return { error, detail: step }
    if (last || kind === 'refused') return { error, detail: `${step}: ${kind}` }
    deps.log?.(`SPECS_AGENT_JOB: ${step} failed (${kind}), once more`)
    await new Promise((done) => setTimeout(done, deps.fetchAgainMs ?? FETCH_AGAIN_MS))
  }
}

/** Whether the clone has the commit. */
export async function hasCommit(git: CodeIndexGit, repo: string, commit: string): Promise<boolean> {
  return (await git(['-C', repo, 'cat-file', '-e', `${commit}^{commit}`], { timeoutMs: LOCAL_TIMEOUT_MS })).code === 0
}

/** SCN-2: puts the job's ref on exactly this commit; only what the clone does not have yet is fetched: by the ref, then by itself (not every Git host allows that). */
async function commitInto(deps: AgentJobCheckoutDeps, repo: string, jobId: string, ref: string, commit: string): Promise<{ error: SpecAgentCheckoutError; detail: string } | null> {
  if (!(await hasCommit(deps.git, repo, commit))) {
    const byRef = await fetchInto(deps, repo, ref, tempRef(jobId), 'fetch')
    if (byRef && byRef.error !== 'ref_not_found') return byRef
    if (!(await hasCommit(deps.git, repo, commit))) {
      const bySelf = await fetchInto(deps, repo, commit, tempRef(jobId), 'fetch_commit')
      if (bySelf) return bySelf.error === 'fetch_failed' && bySelf.detail.endsWith('other') ? { error: 'ref_not_found', detail: 'fetch_commit' } : bySelf
    }
  }
  const set = await deps.git(['-C', repo, 'update-ref', tempRef(jobId), commit], { timeoutMs: LOCAL_TIMEOUT_MS })
  return set.code === 0 ? null : { error: 'ref_not_found', detail: 'no_commit' }
}

/** Makes sure that the clone has this commit; null when it has. Nothing is left of the job. */
export async function fetchCommit(deps: AgentJobCheckoutDeps, repo: string, jobId: string, ref: string, commit: string): Promise<{ error: SpecAgentCheckoutError; detail: string } | null> {
  if (await hasCommit(deps.git, repo, commit)) return null
  const problem = await commitInto(deps, repo, jobId, ref, commit)
  await deps.git(['-C', repo, 'update-ref', '-d', tempRef(jobId)], { timeoutMs: LOCAL_TIMEOUT_MS })
  return problem
}

/** A path from Git's output as a line of the summary: no control character (a name cannot forge a line), no data tag. */
function safePath(path: string): string {
  return escapeUntrustedData(path.replace(/[\u0000-\u001f\u007f]/g, '?'))
}

/**
 * SAG-06's diff summary: `git diff --name-status` and `git diff --numstat` from the merge base to the commit (two
 * commands: given both options, Git prints only the name-status list), at most `maxFiles` files.
 */
async function diffSummary(git: CodeIndexGit, repo: string, mergeBase: string, commit: string, base: string, ref: string, maxFiles: number): Promise<string | null> {
  const names = await git(['-C', repo, 'diff', '--name-status', '--no-renames', '-z', mergeBase, commit], { timeoutMs: LOCAL_TIMEOUT_MS, maxStdoutBytes: 16 * 1024 * 1024 })
  const counts = await git(['-C', repo, 'diff', '--numstat', '--no-renames', '-z', mergeBase, commit], { timeoutMs: LOCAL_TIMEOUT_MS, maxStdoutBytes: 16 * 1024 * 1024 })
  if (names.code !== 0 || counts.code !== 0) return null
  const files: Array<{ status: string; path: string }> = []
  const n = names.stdout.split('\0')
  for (let i = 0; i + 1 < n.length; i += 2) if (n[i]) files.push({ status: n[i]!, path: n[i + 1]! })
  const lines = new Map<string, string>()
  for (const entry of counts.stdout.split('\0')) {
    const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(entry)
    if (m) lines.set(m[3]!, m[1] === '-' ? 'binary' : `+${m[1]} -${m[2]}`)
  }
  const shown = files.slice(0, maxFiles)
  const out = [
    `${files.length} file${files.length === 1 ? '' : 's'} changed between ${safePath(base)} (merge base ${mergeBase.slice(0, 12)}) and ${safePath(ref)} (${commit.slice(0, 12)}).`,
    ...shown.map((f) => `${f.status}\t${safePath(f.path)}\t${lines.get(f.path) ?? ''}`.trimEnd()),
  ]
  if (files.length > shown.length) out.push(`The check covered the first ${shown.length} of ${files.length} changed files.`)
  return out.join('\n')
}

/**
 * Removes the job's worktree and temporary refs (after its turn, and before a retry of the same job makes them again).
 * Never throws: what cannot be removed is left to the next sweep, and logged by code.
 */
export async function removeAgentJobCheckout(deps: AgentJobCheckoutDeps, jobId: string, repositoryPath: string): Promise<void> {
  const path = agentJobCheckoutPath(deps.workspaceRoot, jobId)
  if (existsSync(path)) {
    const removed = await deps.git(['-C', repositoryPath, 'worktree', 'remove', '--force', '--force', '--', path], { timeoutMs: LOCAL_TIMEOUT_MS })
    if (removed.code !== 0 || existsSync(path)) {
      try {
        rmSync(path, { recursive: true, force: true })
      } catch {
        deps.log?.(`SPECS_AGENT_JOB: job ${jobId} checkout folder not removed`)
      }
    }
  }
  await deps.git(['-C', repositoryPath, 'worktree', 'prune'], { timeoutMs: LOCAL_TIMEOUT_MS })
  for (const ref of [tempRef(jobId), baseRef(jobId)]) {
    await deps.git(['-C', repositoryPath, 'update-ref', '-d', ref], { timeoutMs: LOCAL_TIMEOUT_MS })
  }
}

/**
 * Removes what earlier jobs left (a runner stopped during a turn): every folder of `.agent-jobs` and every temporary
 * ref of a job not in `active`, in each connected checkout. Returns how many folders and refs went.
 */
export async function sweepAgentJobCheckouts(deps: AgentJobCheckoutDeps, active: JobsAtWork): Promise<number> {
  let removed = 0
  const folder = join(deps.workspaceRoot, AGENT_JOB_CHECKOUT_FOLDER)
  let entries: string[] = []
  try {
    entries = existsSync(folder) ? readdirSync(folder) : []
  } catch {
    entries = []
  }
  for (const name of entries) {
    if (active.has(name)) continue
    try {
      rmSync(join(folder, name), { recursive: true, force: true })
      removed++
    } catch {
      deps.log?.('SPECS_AGENT_JOB: a stale checkout folder was not removed')
    }
  }
  for (const r of deps.repositories()) {
    const repo = resolve(r.path)
    if (!existsSync(join(repo, '.git'))) continue
    await deps.git(['-C', repo, 'worktree', 'prune'], { timeoutMs: LOCAL_TIMEOUT_MS })
    const refs = await deps.git(['-C', repo, 'for-each-ref', '--format=%(refname)', AGENT_JOB_REF_PREFIX], { timeoutMs: LOCAL_TIMEOUT_MS })
    if (refs.code !== 0) continue
    for (const ref of refs.stdout.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const job = ref.slice(AGENT_JOB_REF_PREFIX.length).split('/')[0] ?? ''
      if (!ref.startsWith(AGENT_JOB_REF_PREFIX) || active.has(job)) continue
      if ((await deps.git(['-C', repo, 'update-ref', '-d', ref], { timeoutMs: LOCAL_TIMEOUT_MS })).code === 0) removed++
    }
  }
  return removed
}

/**
 * Makes the job's detached checkout. The checks of the request run first, with no `git` process; then what earlier
 * jobs left is swept, the ref (and `diffBase`) fetched into the temporary refs, and the worktree added at the commit.
 */
export async function prepareAgentJobCheckout(
  deps: AgentJobCheckoutDeps,
  jobId: string,
  req: SpecAgentCheckoutRequest,
  active: JobsAtWork = new Set<string>(),
): Promise<PreparedAgentJobCheckout> {
  const problem = specAgentCheckoutProblem(req)
  if (problem) return { ok: false, error: 'ref_not_found', detail: `invalid_${problem}` }
  let opened = (await deps.openReading?.(req.repositoryPath, jobId)) ?? null
  if (opened && !opened.ok) return { ok: false, error: 'fetch_failed', detail: 'not_opened' }
  let repo = connectedRepositoryOf(deps, req.repositoryPath)
  if ((!repo || !existsSync(join(repo, '.git'))) && deps.refresh) {
    // connected since the runner last read its list (SAG-01 follow-up): read it again, clone, look once more
    try {
      await deps.refresh()
    } catch {
      deps.log?.('SPECS_AGENT_JOB: the connected repositories could not be read again')
    }
    opened = (await deps.openReading?.(req.repositoryPath, jobId)) ?? null
    if (opened && !opened.ok) return { ok: false, error: 'fetch_failed', detail: 'not_opened' }
    repo = connectedRepositoryOf(deps, req.repositoryPath)
  }
  if (!repo) return { ok: false, error: 'ref_not_found', detail: 'unknown_repository' }
  if (!existsSync(join(repo, '.git'))) return { ok: false, error: 'ref_not_found', detail: 'no_clone' }
  const path = agentJobCheckoutPath(deps.workspaceRoot, jobId)

  await sweepAgentJobCheckouts(deps, { has: (id) => id === jobId || active.has(id) })
  // A retry of the same job (platform-api's queue delivers at least once) starts from nothing
  await removeAgentJobCheckout(deps, jobId, repo)

  const fail = async (error: SpecAgentCheckoutError, detail: string): Promise<PreparedAgentJobCheckout> => {
    await removeAgentJobCheckout(deps, jobId, repo)
    return { ok: false, error, detail }
  }
  const noHead = req.commit === undefined ? await fetchInto(deps, repo, req.ref, tempRef(jobId), 'fetch') : await commitInto(deps, repo, jobId, req.ref, req.commit)
  if (noHead) return fail(noHead.error, noHead.detail)
  const head = await deps.git(['-C', repo, 'rev-parse', '--verify', '--quiet', `${tempRef(jobId)}^{commit}`], { timeoutMs: LOCAL_TIMEOUT_MS })
  const commit = head.stdout.trim()
  if (head.code !== 0 || !COMMIT.test(commit)) return fail('ref_not_found', 'no_commit')

  let diffStat: string | undefined
  if (req.diffBase !== undefined) {
    const noBase = await fetchInto(deps, repo, `refs/heads/${req.diffBase}`, baseRef(jobId), 'base_fetch')
    if (noBase) return fail(noBase.error, noBase.detail)
    const mb = await deps.git(['-C', repo, 'merge-base', baseRef(jobId), commit], { timeoutMs: LOCAL_TIMEOUT_MS })
    const mergeBase = mb.stdout.trim()
    if (mb.code !== 0 || !COMMIT.test(mergeBase)) return fail('ref_not_found', 'no_merge_base')
    const summary = await diffSummary(deps.git, repo, mergeBase, commit, req.diffBase, req.ref, req.maxFiles ?? SPEC_AGENT_DIFF_MAX_FILES_DEFAULT)
    if (summary === null) return fail('fetch_failed', 'diff')
    diffStat = summary
  }

  try {
    mkdirSync(join(deps.workspaceRoot, AGENT_JOB_CHECKOUT_FOLDER), { recursive: true })
  } catch {
    return fail('fetch_failed', 'folder')
  }
  const added = await deps.git(['-C', repo, 'worktree', 'add', '--detach', '--force', '--', path, commit], { timeoutMs: WORKTREE_TIMEOUT_MS })
  if (added.code !== 0 || !existsSync(path)) return fail('fetch_failed', added.timedOut ? 'worktree_timeout' : 'worktree')
  await fillWorktreeSubmodules(path)
  return { ok: true, path, repositoryPath: repo, commit, ...(diffStat !== undefined ? { diffStat } : {}) }
}
