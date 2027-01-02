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
 *
 * THR-16, for the PR watcher: `prView` (`gh pr view <n> -R <repo> --json …`), `prInlineComments`
 * (`gh api repos/<repo>/pulls/<n>/comments`, every page), `viewerLogin` (`gh api user`),
 * `mergeMethod` (what GitHub's Merge button offers the person: `gh repo view --json …`) and
 * `prMerge` (`gh pr merge <n> -R <repo> --<method> --match-head-commit <head>`, so a push after
 * the PR was read is never merged unread). Each names the PR's own host and repository, never the
 * worktree's checkout.
 *
 * #2305, for a repository with rules of its own: what `gh pr view` has no field for (`rulesOf`): whether the branch has a merge
 * queue, which `prMerge` then puts the PR into, which ways to merge its rules let through (`mergeMethod`), and why GitHub holds it.
 *
 * THR-13, for a thread across several repositories: `prBody` and `prEditBody` (`gh pr edit <n>
 * -R <repo> --body-file -`), so each PR's body links the others.
 */

import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import type { CheckAt } from '@nexgile/shared/threads/check-at'
import type { LogReader } from '@nexgile/shared/threads/check-logs'
import type { HostJob, JobLog, LogLines, RequestJobs } from '@nexgile/shared/threads/failed-jobs'
import { jobsOfChecks } from '@nexgile/shared/threads/host-jobs'
import { templatePath, type PrTemplate } from '@nexgile/shared/threads/pr-template'
import { readJobLog } from '@nexgile/shared/threads/read-job-log'
import { ENQUEUE, KNOWS_NO_QUEUE, baseOfRules, githubRulesOf, githubRulesQuery, githubWants, type GitHubRules } from '@nexgile/shared/threads/pr-holds'
import { prRepoOf } from '@nexgile/shared/threads/pull-requests'
import {
  PR_VIEW_FIELDS,
  PR_VIEW_OPTIONAL_FIELDS,
  checkFailed,
  checkPending,
  failingOf,
  latestChecks,
  parseInlineComments,
  parsePrView,
  pickMergeMethod,
  type BaseFailures,
  type PrInlineComment,
  type PrView,
} from '@nexgile/shared/threads/pr-watch'
import type { OpenedFor } from '@nexgile/shared/git/person-git'
import type { ThreadMergeMethod, ThreadPr } from '@nexgile/shared/threads/types'
import { parseRemoteUrl } from '../services/pr-watch/remote-url'
import { startFailure } from '../utils/start-failure'
import { GitHubWriters } from './github-writers'
import { repositoryTemplate, type TemplateFor } from './pr-template'

export interface CommandResult {
  code: number | null
  stdout: string
  stderr: string
  /** The command could not be started (`ENOENT`: not installed). */
  missing?: boolean
}

export interface CommandOptions {
  cwd: string
  input?: string
  timeoutMs: number
  /** Gets the output as it comes, which is then in no `stdout`; `false` ends the command: enough was read. */
  onStdout?: (chunk: Uint8Array) => boolean
}
export type CommandRunner = (command: string, args: readonly string[], options: CommandOptions) => Promise<CommandResult>

const VIEW_MS = 30_000
const CREATE_MS = 120_000
/** PRQ-8: reading a job's log, and how much of it at the most. */
const LOG_MS = 90_000
const LOG_BYTES_MAX = 128 * 1024 * 1024
/** #2305: how long the rules of a branch are taken as they were read. */
const RULES_FRESH_MS = 10 * 60_000
/** #2305: the states of a PR in which its rules say something that the state does not. */
const ASKS_RULES: ReadonlySet<string> = new Set(['CLEAN', 'HAS_HOOKS', 'BLOCKED'])

/** Runs a command with no shell, its output collected; never throws. */
export const runCommand: CommandRunner = (command, args, { cwd, input, timeoutMs, onStdout }) =>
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
    const child = spawn(programOnPath(command), [...args], {
      cwd,
      windowsHide: true,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1', GIT_TERMINAL_PROMPT: '0' },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      finish({ code: null, stdout, stderr: `${stderr}\nTimed out after ${Math.round(timeoutMs / 1000)} s.`.trim() })
    }, timeoutMs)
    // an umlaut can lie on the border of two chunks
    const decoder = new StringDecoder('utf8')
    child.stdout.on('data', (chunk: Buffer) => {
      if (!onStdout) stdout += decoder.write(chunk)
      else if (!settled && !onStdout(chunk)) {
        child.kill('SIGTERM')
        finish({ code: 0, stdout, stderr })
      }
    })
    child.stderr.setEncoding('utf8').on('data', (text: string) => { stderr += text })
    child.on('error', (error: NodeJS.ErrnoException) => {
      const { missing, message } = startFailure(error, cwd)
      finish({ code: null, stdout, stderr: message, missing })
    })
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
  author?: { is_bot?: boolean } | null
  baseRefName?: string
  reviewDecision?: string | null
  statusCheckRollup?: Array<{ name?: string; workflowName?: string; status?: string | null; conclusion?: string | null; state?: string | null; detailsUrl?: string | null; startedAt?: string | null }> | null
}

const PR_FIELDS = 'number,url,title,state,isDraft,mergeable,reviewDecision,statusCheckRollup,author,baseRefName'

const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR'])

/** The checks of a PR's head commit, each as it last ran, as one word: failing beats running beats passing. */
export function checksOf(rollup: GhPr['statusCheckRollup']): ThreadPr['checks'] {
  if (!rollup || rollup.length === 0) return 'none'
  let pending = false
  for (const check of latestChecks(rollup)) {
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
    ...(checksOf(pr.statusCheckRollup) === 'failing' ? failingOf(pr) : {}),
    ...(pr.baseRefName ? { into: pr.baseRefName } : {}),
    at,
    ...(pr.author?.is_bot ? { isBots: true as const } : {}),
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

/** A PR as `gh` reaches it: its number, `owner/name` and address. */
export type PrAddress = Pick<ThreadPr, 'number' | 'repo' | 'url'>
/** For whom the app opens a pull request, for a host that can do it in their name (PRQ-6). */
export type PullRequestBy = OpenedFor
export interface PrToCreate {
  head: string
  base?: string
  title: string
  body: string
  by?: PullRequestBy
}

/** `for`: the people whose work the merge is, for a host that asks the Git server about them (CTL-5); left out where nobody known asked. */
export interface PrToMerge {
  method: ThreadMergeMethod
  head: string
  for?: readonly string[]
}

/** PRQ-8: the right that reading a job's log needs, as GitHub's settings name it. */
export const GITHUB_LOGS_RIGHT = 'the permission "Actions: Read"'

/** In the place of GitHub's word for somebody who belongs to the repository and may not write to it. */
const MAY_ONLY_READ = 'NONE'

const TEMPLATES_QUERY = 'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequestTemplates{filename body}}}'

const OWNER_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/

/**
 * Where `gh` reads a PR: `-R owner/name` on github.com, `-R host/owner/name` and `--hostname host`
 * on GitHub Enterprise, the host taken from the PR's own address so a call never goes elsewhere.
 */
export function prTarget(pr: PrAddress): { repo: string; ownerName: string; hostArgs: string[] } {
  const host = /^https:\/\/([^/\s]+)\//.exec(pr.url)?.[1]?.toLowerCase()
  if (!host || !OWNER_NAME.test(pr.repo) || !Number.isInteger(pr.number) || pr.number <= 0) {
    throw new GitHubCliError(`"${pr.repo}" #${pr.number} is not a pull request gh can read.`)
  }
  return host === 'github.com'
    ? { repo: pr.repo, ownerName: pr.repo, hostArgs: [] }
    : { repo: `${host}/${pr.repo}`, ownerName: pr.repo, hostArgs: ['--hostname', host] }
}

const VIEWER_LOGIN = /^[\w-]+(?:\[bot\])?$/

let fixedViewerLogin: string | null = null

/**
 * The login `viewerLogin` answers without asking `gh` (the cloud runner's App bot, `<slug>[bot]`), or null
 * to ask `gh` again. The desktop never sets it. Throws for a value GitHub would not give as a login.
 */
export function setGitHubViewerLogin(login: string | null): void {
  if (login !== null && !VIEWER_LOGIN.test(login)) throw new Error('setGitHubViewerLogin: not a GitHub login')
  fixedViewerLogin = login
}

export class ThreadGitHub {
  /** Fields this `gh` does not know: asked for once, then left out (an older `gh`). */
  private readonly unknownFields = new Set<string>()
  private readonly writers: GitHubWriters

  constructor(
    private readonly run: CommandRunner = runCommand,
    private readonly now: () => Date = () => new Date(),
    private readonly binary = 'gh',
  ) {
    this.writers = new GitHubWriters(run, binary, () => now().getTime())
  }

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
  async prCreate(cwd: string, options: PrToCreate): Promise<ThreadPr> {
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

  // ─── THR-13: pull requests that link each other ─────────────────────────

  /** A PR's body (`gh pr view <n> -R <repo> --json body`). */
  async prBody(cwd: string, pr: PrAddress): Promise<string> {
    const target = prTarget(pr)
    const result = await this.run(this.binary, ['pr', 'view', String(pr.number), '-R', target.repo, '--json', 'body'], { cwd, timeoutMs: VIEW_MS })
    if (result.code !== 0) throw failure(result, `Could not read the description of #${pr.number}`)
    try {
      const body = (JSON.parse(result.stdout) as { body?: unknown }).body
      return typeof body === 'string' ? body : ''
    } catch {
      throw new GitHubCliError(`The description of #${pr.number} could not be read.`)
    }
  }

  /** Replaces a PR's body (`gh pr edit <n> -R <repo> --body-file -`, the body on stdin). */
  async prEditBody(cwd: string, pr: PrAddress, body: string): Promise<void> {
    const target = prTarget(pr)
    const result = await this.run(this.binary, ['pr', 'edit', String(pr.number), '-R', target.repo, '--body-file', '-'], { cwd, input: body, timeoutMs: CREATE_MS })
    if (result.code !== 0) throw failure(result, `Could not change the description of #${pr.number}`)
  }

  // ─── PRQ-10: where a part of a stack goes ───────────────────────────────

  /** The branch that an open PR goes into (`gh pr edit <n> -R <repo> --base <branch>`). */
  async prSetBase(cwd: string, pr: PrAddress, base: string): Promise<void> {
    const result = await this.run(this.binary, ['pr', 'edit', String(pr.number), '-R', prTarget(pr).repo, '--base', branchArg(base)], { cwd, timeoutMs: CREATE_MS })
    if (result.code !== 0) throw failure(result, `#${pr.number} could not be changed to go into ${base}`)
  }

  async prReopen(cwd: string, pr: PrAddress): Promise<void> {
    const result = await this.run(this.binary, ['pr', 'reopen', String(pr.number), '-R', prTarget(pr).repo], { cwd, timeoutMs: CREATE_MS })
    if (result.code !== 0) throw failure(result, `#${pr.number} could not be opened again`)
  }

  // ─── PRQ-11: the team's template ────────────────────────────────────────

  /** The template in the repository, else the one of its owner's public repository `.github`, which GitHub gives with the repository's. */
  async prTemplate(cwd: string, change: TemplateFor): Promise<PrTemplate | undefined> {
    return (await repositoryTemplate(this.run, cwd, 'github', change)) ?? (await this.ownersTemplate(cwd, change))
  }

  /** https://docs.github.com/en/graphql/reference/repos#object-repository, `pullRequestTemplates` (2026-12-31). */
  private async ownersTemplate(cwd: string, { title }: TemplateFor): Promise<PrTemplate | undefined> {
    const remote = await this.run('git', ['remote', 'get-url', 'origin'], { cwd, timeoutMs: VIEW_MS })
    const address = remote.code === 0 ? remote.stdout.trim() : ''
    const at = parseRemoteUrl(address)
    if (!at) return undefined
    // gh takes no host with a port; where one is used (made-up GitHub of development), it knows its host itself
    const hostArgs = at.host === 'github.com' || /^https?:\/\/(?:[^/@]*@)?[^/@]*:\d+\//i.test(address) ? [] : ['--hostname', at.host]
    const result = await this.run(this.binary, ['api', 'graphql', ...hostArgs, '-f', `owner=${at.owner}`, '-f', `name=${at.repo}`, '-f', `query=${TEMPLATES_QUERY}`], { cwd, timeoutMs: VIEW_MS })
    if (result.code !== 0) throw failure(result, 'GitHub did not say which templates the owner has')
    const answer = JSON.parse(result.stdout) as { data?: { repository?: { pullRequestTemplates?: Array<{ filename?: unknown; body?: unknown }> | null } | null } }
    const files = (answer.data?.repository?.pullRequestTemplates ?? []).flatMap(({ filename, body }) => {
      const name = typeof filename === 'string' ? filename.split('/').at(-1)! : ''
      return typeof body === 'string' && name ? [{ body, path: /^pull_request_template\./i.test(name) ? `.github/${name}` : `.github/PULL_REQUEST_TEMPLATE/${name}` }] : []
    })
    const found = templatePath(files.map(f => f.path), 'github', { title })
    return found && { text: files.find(f => f.path === found.path)!.body, from: `${found.path} of ${at.owner}/.github`, ...(found.isChosen ? { isChosen: true as const } : {}) }
  }

  // ─── THR-16: watching and merging ───────────────────────────────────────

  /** `gh pr view <n> -R <repo> --json …`: state, checks, reviews, comments and mergeability. */
  async prView(cwd: string, pr: PrAddress): Promise<PrView> {
    const target = prTarget(pr)
    for (;;) {
      const fields = PR_VIEW_FIELDS.filter(field => !this.unknownFields.has(field))
      const result = await this.run(this.binary, ['pr', 'view', String(pr.number), '-R', target.repo, '--json', fields.join(',')], { cwd, timeoutMs: VIEW_MS })
      if (result.code === 0) {
        const view = parsePrView(result.stdout)
        const said = [...(view.comments ?? []), ...(view.reviews ?? [])]
        const readers = await this.writers.readersAmong(cwd, { repository: target.ownerName, hostArgs: target.hostArgs }, said.map(one => ({ login: one.author?.login, association: one.authorAssociation })))
        for (const one of said) if (readers.has(one.author?.login?.toLowerCase() ?? '')) one.authorAssociation = MAY_ONLY_READ
        return Object.assign(view, await this.heldBy(cwd, pr, view))
      }
      const unknown = /Unknown JSON field: "?(\w+)"?/i.exec(result.stderr)?.[1]
      if (!unknown || !PR_VIEW_OPTIONAL_FIELDS.includes(unknown) || this.unknownFields.has(unknown)) throw failure(result, `Could not read pull request #${pr.number}`)
      this.unknownFields.add(unknown)
    }
  }

  // ─── #2305: the merge queue and the rules of a branch ───────────────────

  /** Where GitHub knows no merge queues, by host: a GitHub Enterprise Server from before them. */
  private readonly withoutQueues = new Set<string>()
  /** The rules of sets, by repository and branch: people change them hardly ever. */
  private readonly ruleSets = new Map<string, { at: number; rules: unknown }>()

  /** What the queue and the rules of its branch say of a PR that nothing else holds. What cannot be read is left out. */
  private async heldBy(cwd: string, pr: PrAddress, view: PrView): Promise<Pick<PrView, 'queue' | 'wants'>> {
    const state = (view.mergeStateStatus ?? '').toUpperCase()
    if (view.state.toUpperCase() !== 'OPEN' || view.isDraft || !ASKS_RULES.has(state)) return {}
    const rules = await this.rulesOf(cwd, pr).catch(() => undefined)
    if (!rules) return {}
    const checks = latestChecks(view.statusCheckRollup)
    const isBlocked = state === 'BLOCKED' && !rules.queue?.isIn && !checks.some(check => checkFailed(check) || checkPending(check)) && !/^(?:REVIEW_REQUIRED|CHANGES_REQUESTED)$/i.test(view.reviewDecision ?? '')
    return { ...(rules.queue ? { queue: rules.queue } : {}), ...(isBlocked ? { wants: githubWants(rules, checks.map(check => check.name ?? check.context ?? '')) } : {}) }
  }

  private async rulesOf(cwd: string, pr: PrAddress): Promise<GitHubRules> {
    const target = prTarget(pr)
    const [owner, name] = target.ownerName.split('/')
    const host = target.hostArgs.join(' ')
    const ask = (hasQueues: boolean) => this.run(this.binary, ['api', 'graphql', ...target.hostArgs, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${pr.number}`, '-f', `query=${githubRulesQuery(hasQueues)}`], { cwd, timeoutMs: VIEW_MS })
    let result = await ask(!this.withoutQueues.has(host))
    if (result.code !== 0 && !this.withoutQueues.has(host) && KNOWS_NO_QUEUE.test(result.stderr)) {
      this.withoutQueues.add(host)
      result = await ask(false)
    }
    // a question that is answered in part has an error too: what a token may not see is left out
    const answer = answerOf(result.stdout)
    const base = baseOfRules(answer)
    if (result.code !== 0 && !base) throw failure(result, `Could not read the rules for #${pr.number}`)
    return githubRulesOf(answer, base ? await this.ruleSetsOf(cwd, target, base) : [])
  }

  /** `GET /repos/{owner}/{repo}/rules/branches/{branch}` (https://docs.github.com/en/rest/repos/rules, read 2 January 2027); none where the host has no such address, or has them only on a paid plan (403): the queue and the branch's own rules are known all the same. */
  private async ruleSetsOf(cwd: string, target: ReturnType<typeof prTarget>, branch: string): Promise<unknown> {
    const key = `${target.repo}\n${branch}`
    const kept = this.ruleSets.get(key)
    if (kept && Date.now() - kept.at < RULES_FRESH_MS) return kept.rules
    const result = await this.run(this.binary, ['api', ...target.hostArgs, `repos/${target.ownerName}/rules/branches/${branchArg(branch).split('/').map(encodeURIComponent).join('/')}?per_page=100`], { cwd, timeoutMs: VIEW_MS })
    const rules = result.code === 0 ? answerOf(result.stdout) : []
    if (result.code === 0 || /\(HTTP 40[34]\)/.test(result.stderr)) this.ruleSets.set(key, { at: Date.now(), rules })
    return rules
  }

  /** Puts a PR into the merge queue of its branch. The queue merges it in its own way, when its turn comes. */
  private async enqueue(cwd: string, pr: PrAddress, id: string, head: string): Promise<'queued'> {
    const input = JSON.stringify({ query: ENQUEUE, variables: { input: { pullRequestId: id, expectedHeadOid: head } } })
    const result = await this.run(this.binary, ['api', 'graphql', ...prTarget(pr).hostArgs, '--input', '-'], { cwd, input, timeoutMs: CREATE_MS })
    if (result.code !== 0 && !/already (?:in|queued)/i.test(result.stderr)) throw failure(result, `Pull request #${pr.number} was not put into the merge queue`)
    return 'queued'
  }

  // ─── PRQ-8: why a check failed ──────────────────────────────────────────

  /** The jobs of the newest checks of the PR's newest commit. Only a job of GitHub Actions has a log. */
  async prJobs(cwd: string, pr: PrAddress): Promise<RequestJobs> {
    return { jobs: jobsOfChecks((await this.prView(cwd, pr)).statusCheckRollup) }
  }

  /** `gh api repos/<repo>/actions/jobs/<id>/logs`, read as it comes: https://docs.github.com/en/rest/actions/workflow-jobs (2026-12-31). */
  async prJobLog(cwd: string, pr: PrAddress, job: HostJob, lines?: LogLines): Promise<JobLog> {
    const target = prTarget(pr)
    const log = async (open: () => LogReader) => {
      if (!/^\d+$/.test(job.id)) throw new GitHubCliError(`"${job.id}" is not a job of GitHub Actions.`)
      const reader = open()
      let bytes = 0
      const result = await this.run(this.binary, ['api', ...target.hostArgs, `repos/${target.ownerName}/actions/jobs/${job.id}/logs`], {
        cwd, timeoutMs: LOG_MS,
        onStdout: (chunk) => {
          reader.write(chunk)
          return !reader.isEnough && (bytes += chunk.byteLength) < LOG_BYTES_MAX
        },
      })
      if (result.code !== 0) throw Object.assign(failure(result, 'GitHub gave no log'), { status: Number(/\(HTTP (\d{3})\)/.exec(result.stderr)?.[1]) || null })
      return { reader, isWhole: bytes < LOG_BYTES_MAX }
    }
    const lacks = (error: unknown) => ((error as { status?: unknown }).status === 403 ? GITHUB_LOGS_RIGHT : null)
    return readJobLog({ host: 'GitHub', log, failedTests: async () => [], lacks }, job, lines)
  }

  /** The PR's inline review comments, every page (a `gh` older than `--slurp` reads the first hundred). */
  async prInlineComments(cwd: string, pr: PrAddress): Promise<PrInlineComment[]> {
    const target = prTarget(pr)
    const endpoint = `repos/${target.ownerName}/pulls/${pr.number}/comments?per_page=100`
    const read = (args: string[]) => this.run(this.binary, ['api', ...target.hostArgs, ...args, endpoint], { cwd, timeoutMs: VIEW_MS })
    let result = await read(['--paginate', '--slurp'])
    if (result.code !== 0 && /unknown flag:? .*slurp/i.test(result.stderr)) result = await read([])
    if (result.code !== 0) throw failure(result, `Could not read the review comments of #${pr.number}`)
    const comments = parseInlineComments(result.stdout)
    const readers = await this.writers.readersAmong(cwd, { repository: target.ownerName, hostArgs: target.hostArgs }, comments.map(one => ({ login: one.user?.login, association: one.author_association })))
    for (const one of comments) if (readers.has(one.user?.login?.toLowerCase() ?? '')) one.author_association = MAY_ONLY_READ
    return comments
  }

  /**
   * The login `gh` is signed in as on the PR's host: the person. A host that signs in as its App sets
   * the bot login instead (`setGitHubViewerLogin`, the cloud runner: an installation token cannot read
   * `/user`).
   */
  async viewerLogin(cwd: string, pr: PrAddress): Promise<string> {
    if (fixedViewerLogin) return fixedViewerLogin
    const target = prTarget(pr)
    const result = await this.run(this.binary, ['api', ...target.hostArgs, 'user', '--jq', '.login'], { cwd, timeoutMs: VIEW_MS })
    const login = result.stdout.trim()
    if (result.code !== 0 || !VIEWER_LOGIN.test(login)) throw failure(result, 'Could not tell who the GitHub CLI is signed in as')
    return login
  }

  /** The merge method GitHub's Merge button offers the person, else the first that the repository and the rules of the branch allow. */
  async mergeMethod(cwd: string, pr: PrAddress): Promise<ThreadMergeMethod> {
    const target = prTarget(pr)
    const result = await this.run(this.binary, ['repo', 'view', target.repo, '--json', 'viewerDefaultMergeMethod,mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed'], { cwd, timeoutMs: VIEW_MS })
    if (result.code !== 0) throw failure(result, `Could not read how ${pr.repo} merges pull requests`)
    let repo: unknown
    try {
      repo = JSON.parse(result.stdout)
    } catch {
      throw new GitHubCliError(`Could not read how ${pr.repo} merges pull requests.`)
    }
    const branch = (await this.rulesOf(cwd, pr).catch(() => undefined))?.methods
    const method = repo && typeof repo === 'object' ? pickMergeMethod(repo as Record<string, unknown>, branch) : undefined
    if (!method) throw new GitHubCliError(branch ? `The rules of its branch let no way to merge through that ${pr.repo} allows.` : `${pr.repo} allows no merge method that gh can use.`)
    return method
  }

  /**
   * THR-16: the checks that fail on a PR's base branch at its latest commit (check runs and commit
   * statuses), so a failure the PR did not cause can be told as "also fails on main at abc1234".
   */
  async baseFailingChecks(cwd: string, pr: PrAddress, branch: string): Promise<BaseFailures> {
    const target = prTarget(pr)
    if (!branch || /[\s~^:?*[\\]/.test(branch) || branch.startsWith('-')) throw new GitHubCliError(`"${branch}" is not a branch name.`)
    const ref = branch.split('/').map(encodeURIComponent).join('/')
    const api = (endpoint: string) => this.run(this.binary, ['api', ...target.hostArgs, endpoint], { cwd, timeoutMs: VIEW_MS })
    const runs = await api(`repos/${target.ownerName}/commits/${ref}/check-runs?per_page=100`)
    if (runs.code !== 0) throw failure(runs, `Could not read the checks of ${branch}`)
    const statuses = await api(`repos/${target.ownerName}/commits/${ref}/status`)
    if (statuses.code !== 0) throw failure(statuses, `Could not read the statuses of ${branch}`)
    return parseBaseFailures(branch, runs.stdout, statuses.stdout)
  }

  /** AUT-7: one check of a commit, by its name, for a goal that is measured by it. `_branch`: where the commit is, for a host that asks. */
  async checkAt(cwd: string, sha: string, name: string, _branch?: string): Promise<CheckAt> {
    if (!SHA.test(sha)) throw new GitHubCliError(`"${sha}" is not a commit.`)
    // gh reads the owner, the repository and the host from the folder's own remote
    const api = (endpoint: string) => this.run(this.binary, ['api', `repos/{owner}/{repo}/commits/${sha}/${endpoint}`], { cwd, timeoutMs: VIEW_MS })
    const runs = await api(`check-runs?per_page=100&filter=latest&check_name=${encodeURIComponent(name)}`)
    if (runs.code !== 0) throw failure(runs, `Could not read the check "${name}"`)
    const found = checkRunAt(runs.stdout, name)
    if (found.state !== 'none') return found
    const statuses = await api('status?per_page=100')
    if (statuses.code !== 0) throw failure(statuses, `Could not read the check "${name}"`)
    return statusAt(statuses.stdout, name)
  }

  /**
   * **Merge when ready**'s merge, at the head commit that was read. The branch is left on the remote. Where the branch has a merge queue it is put in
   * there (`queued`), and not merged past it: `gh pr merge` turns on GitHub's own auto-merge for that, which a repository may have switched off.
   */
  async prMerge(cwd: string, pr: PrAddress, options: PrToMerge): Promise<void | 'queued'> {
    const target = prTarget(pr)
    if (!['merge', 'squash', 'rebase'].includes(options.method) || !SHA.test(options.head)) {
      throw new GitHubCliError(`#${pr.number} cannot be merged at "${options.head}" with "${options.method}".`)
    }
    const rules = await this.rulesOf(cwd, pr).catch(() => undefined)
    if (rules?.queue?.isIn) return 'queued'
    if (rules?.queue && rules.id) return this.enqueue(cwd, pr, rules.id, options.head)
    const result = await this.run(this.binary, ['pr', 'merge', String(pr.number), '-R', target.repo, `--${options.method}`, '--match-head-commit', options.head], { cwd, timeoutMs: CREATE_MS })
    if (result.code !== 0) throw failure(result, `Pull request #${pr.number} was not merged`)
    // where GitHub did not say before that there is a queue
    if (/\bmerge queue\b/i.test(`${result.stdout}\n${result.stderr}`)) return 'queued'
  }
}

const answerOf = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const PASSED_CONCLUSIONS = new Set(['success', 'neutral'])
const jsonOf = (text: string, name: string): Record<string, unknown> => {
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new GitHubCliError(`The check "${name}" could not be read.`)
  }
}

/** One that failed measures nothing: a build that stops at once is not a fast one. */
export function checkRunAt(json: string, name: string): CheckAt {
  interface Run { name?: unknown; status?: unknown; conclusion?: unknown; started_at?: unknown; completed_at?: unknown; output?: { title?: unknown; summary?: unknown } | null }
  const runs = ((jsonOf(json, name).check_runs ?? []) as Run[]).filter(run => run.name === name)
  if (runs.length === 0) return { state: 'none' }
  if (runs.some(run => run.status !== 'completed')) return { state: 'running' }
  if (runs.some(run => !PASSED_CONCLUSIONS.has(String(run.conclusion)))) return { state: 'failed' }
  const times = runs.map(run => [Date.parse(String(run.started_at)), Date.parse(String(run.completed_at))] as const)
  const minutes = (Math.max(...times.map(([, end]) => end)) - Math.min(...times.map(([start]) => start))) / 60_000
  const texts = runs.flatMap(run => [run.output?.title, run.output?.summary]).filter((one): one is string => typeof one === 'string' && !!one.trim())
  return { state: 'done', ...(Number.isFinite(minutes) && minutes >= 0 ? { minutes } : {}), texts }
}

/** The same for a commit status, which knows no times: the newest of its name. */
export function statusAt(json: string, name: string): CheckAt {
  const status = ((jsonOf(json, name).statuses ?? []) as Array<{ context?: unknown; state?: unknown; description?: unknown }>).find(one => one.context === name)
  if (!status) return { state: 'none' }
  if (status.state !== 'success') return { state: status.state === 'pending' ? 'running' : 'failed' }
  return { state: 'done', texts: typeof status.description === 'string' ? [status.description] : [] }
}

const BASE_FAILED_CONCLUSIONS = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure'])

/** THR-16: what `baseFailingChecks` read: the commit and the names of what fails on it. */
export function parseBaseFailures(branch: string, runsJson: string, statusJson: string): BaseFailures {
  let sha = ''
  const names = new Set<string>()
  try {
    const runs = (JSON.parse(runsJson) as { check_runs?: Array<{ name?: unknown; conclusion?: unknown; head_sha?: unknown }> }).check_runs ?? []
    for (const run of runs) {
      if (!sha && typeof run.head_sha === 'string') sha = run.head_sha
      if (typeof run.name === 'string' && typeof run.conclusion === 'string' && BASE_FAILED_CONCLUSIONS.has(run.conclusion.toLowerCase())) names.add(run.name)
    }
  } catch {
    throw new GitHubCliError(`The checks of ${branch} could not be read.`)
  }
  try {
    const status = JSON.parse(statusJson) as { sha?: unknown; statuses?: Array<{ context?: unknown; state?: unknown }> }
    if (typeof status.sha === 'string') sha = status.sha
    for (const item of status.statuses ?? []) {
      if (typeof item.context === 'string' && (item.state === 'failure' || item.state === 'error')) names.add(item.context)
    }
  } catch {
    throw new GitHubCliError(`The statuses of ${branch} could not be read.`)
  }
  return { branch, sha, names: [...names] }
}
