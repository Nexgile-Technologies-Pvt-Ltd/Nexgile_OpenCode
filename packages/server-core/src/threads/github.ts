/**
 * A thread's pull request on GitHub (THR-15, issue #156), through the GitHub CLI as the Coding
 * Agent's `ThreadGitHub` does: `gh` uses the person's own login, runs with an argument list and no
 * shell, in the thread's worktree (so its `origin` names the repository), and never waits on a
 * prompt.
 *
 * - `prForBranch`: `gh pr list --head <branch> --state all --json …`, the open PR else the newest.
 * - `prCreate`: `gh pr create --head --base --title --body-file -`, the body on stdin; a branch that
 *   has an open PR already gets that one back.
 * - `branchOnRemote`: `git ls-remote --exit-code --heads origin refs/heads/<branch>`.
 */

import { spawn } from 'node:child_process'
import { prRepoOf } from '@nexgile/shared/threads/pull-requests'
import type { ThreadPr } from '@nexgile/shared/threads/types'

export interface CommandResult {
  code: number | null
  stdout: string
  stderr: string
  /** The command could not be started (`ENOENT`: not installed). */
  missing?: boolean
}

export type CommandRunner = (command: string, args: readonly string[], options: { cwd: string; input?: string; timeoutMs: number }) => Promise<CommandResult>

const VIEW_MS = 30_000
const CREATE_MS = 120_000

/** Runs a command with no shell, its output collected; never throws. */
export const runCommand: CommandRunner = (command, args, { cwd, input, timeoutMs }) =>
  new Promise((done) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (result: CommandResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      done(result)
    }
    const child = spawn(command, [...args], {
      cwd,
      windowsHide: true,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1', GIT_TERMINAL_PROMPT: '0' },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      finish({ code: null, stdout, stderr: `${stderr}\nTimed out after ${Math.round(timeoutMs / 1000)} s.`.trim() })
    }, timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    child.on('error', (error: NodeJS.ErrnoException) => finish({ code: null, stdout, stderr: error.message, missing: error.code === 'ENOENT' }))
    child.on('close', (code) => finish({ code, stdout, stderr }))
    child.stdin.on('error', () => {})
    child.stdin.end(input ?? '')
  })

export class GitHubCliError extends Error {}

/** What `gh pr list --json` gives for one PR. */
interface GhPr {
  number: number
  url: string
  title?: string
  state: string
  isDraft?: boolean
  mergeable?: string
  reviewDecision?: string | null
  statusCheckRollup?: Array<{ status?: string | null; conclusion?: string | null; state?: string | null }> | null
}

const PR_FIELDS = 'number,url,title,state,isDraft,mergeable,reviewDecision,statusCheckRollup'

const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR'])

/** The checks of a PR's head commit, as one word: failing beats running beats passing. */
export function checksOf(rollup: GhPr['statusCheckRollup']): ThreadPr['checks'] {
  if (!rollup || rollup.length === 0) return 'none'
  let pending = false
  for (const check of rollup) {
    const conclusion = (check.conclusion ?? '').toUpperCase()
    const state = (check.state ?? '').toUpperCase()
    if (FAILED.has(conclusion) || FAILED.has(state)) return 'failing'
    const status = (check.status ?? '').toUpperCase()
    if ((status && status !== 'COMPLETED') || state === 'PENDING' || state === 'EXPECTED') pending = true
  }
  return pending ? 'pending' : 'passing'
}

/** A `gh` PR as a thread record keeps it. */
export function threadPrOf(pr: GhPr, at: string): ThreadPr {
  const state = pr.state.toUpperCase()
  const review = (pr.reviewDecision ?? '').toUpperCase()
  const mergeable = (pr.mergeable ?? '').toUpperCase()
  return {
    number: pr.number,
    url: pr.url,
    repo: prRepoOf(pr.url) ?? '',
    ...(pr.title ? { title: pr.title } : {}),
    state: state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : pr.isDraft ? 'draft' : 'open',
    checks: checksOf(pr.statusCheckRollup),
    review: review === 'APPROVED' ? 'approved' : review === 'CHANGES_REQUESTED' ? 'changes_requested' : review === 'REVIEW_REQUIRED' ? 'review_required' : 'none',
    mergeable: mergeable === 'CONFLICTING' ? 'conflicting' : mergeable === 'MERGEABLE' ? 'mergeable' : 'unknown',
    at,
  }
}

/** A branch name as an argument: never an option. */
function branchArg(branch: string): string {
  if (!branch || branch.startsWith('-') || /\s/.test(branch)) throw new GitHubCliError(`"${branch}" is not a branch name.`)
  return branch
}

function failure(result: CommandResult, what: string): GitHubCliError {
  if (result.missing) return new GitHubCliError('The GitHub CLI (gh) is not installed. Install it and sign in with gh auth login.')
  const said = (result.stderr.trim() || result.stdout.trim()).split('\n').slice(-3).join(' ')
  return new GitHubCliError(`${what}: ${said || `exit ${result.code}`}`)
}

export class ThreadGitHub {
  constructor(
    private readonly run: CommandRunner = runCommand,
    private readonly now: () => Date = () => new Date(),
    private readonly binary = 'gh',
  ) {}

  /** The PR whose head is `branch`: the open one, else the newest. Undefined when it has none. */
  async prForBranch(cwd: string, branch: string): Promise<ThreadPr | undefined> {
    const result = await this.run(this.binary, ['pr', 'list', '--head', branchArg(branch), '--state', 'all', '--limit', '20', '--json', PR_FIELDS], { cwd, timeoutMs: VIEW_MS })
    if (result.code !== 0) throw failure(result, `Could not read the pull requests of ${branch}`)
    let found: GhPr[]
    try {
      found = JSON.parse(result.stdout || '[]') as GhPr[]
    } catch {
      throw new GitHubCliError(`The GitHub CLI's answer for ${branch} could not be read.`)
    }
    if (!Array.isArray(found) || found.length === 0) return undefined
    const pick = found.find(pr => pr.state?.toUpperCase() === 'OPEN') ?? [...found].sort((a, b) => b.number - a.number)[0]!
    return threadPrOf(pick, this.now().toISOString())
  }

  /** **Create PR**: opens a PR from `head` (not a draft); an open one the branch has already is returned instead. */
  async prCreate(cwd: string, options: { head: string; base?: string; title: string; body: string }): Promise<ThreadPr> {
    const head = branchArg(options.head)
    const existing = await this.prForBranch(cwd, head)
    if (existing && (existing.state === 'open' || existing.state === 'draft')) return existing
    const result = await this.run(
      this.binary,
      ['pr', 'create', '--head', head, ...(options.base ? ['--base', branchArg(options.base)] : []), '--title', options.title, '--body-file', '-'],
      { cwd, input: options.body, timeoutMs: CREATE_MS },
    )
    if (result.code !== 0) throw failure(result, `Could not open a pull request from ${head}`)
    const created = await this.prForBranch(cwd, head)
    if (created) return created
    const url = result.stdout.match(/https:\/\/\S+\/pull\/\d+/g)?.at(-1)
    const number = Number(url && /\/pull\/(\d+)/.exec(url)?.[1])
    if (!url || !Number.isInteger(number) || number <= 0) throw new GitHubCliError('The GitHub CLI did not report the new pull request\'s address.')
    return { number, url, repo: prRepoOf(url) ?? '', title: options.title, state: 'open', checks: 'none', review: 'none', at: this.now().toISOString() }
  }

  /** Whether `branch` is on `origin` (`git ls-remote` exits 2 when it is not). */
  async branchOnRemote(cwd: string, branch: string): Promise<boolean> {
    const result = await this.run('git', ['ls-remote', '--exit-code', '--heads', 'origin', `refs/heads/${branchArg(branch)}`], { cwd, timeoutMs: VIEW_MS })
    if (result.code === 0) return result.stdout.trim().length > 0
    if (result.code === 2) return false
    throw failure(result, `Could not tell whether ${branch} is on its remote`)
  }
}
