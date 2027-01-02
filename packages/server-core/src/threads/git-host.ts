/**
 * RUN-19 step 4: the Git host a thread's pull request lives on. The desktop keeps `ThreadGitHub` (the person's `gh`);
 * the cloud runner installs its own with `setThreadGitHost` (GitHub through `gh`, GitLab's merge requests and the pull
 * requests of Azure DevOps and Bitbucket through their APIs), read at each call so it may come after the threads service
 * was made.
 *
 * A host whose requests the agent cannot open itself (no CLI for them on the runner) answers `requestsBy` with its name
 * (`gitlab`, RPO-3.3: `azure_devops`, RPO-4: `bitbucket`): the thread then only pushes its branch, and the runner opens the request when the thread's turn ends (as the project's landing says) and
 * merges it on **Merge it**. RPO-17: `none` for a read-only copy of uploaded code, where the thread pushes nothing.
 */
import type { CodeCheck } from '@nexgile/shared/threads/code-check'
import type { PrTemplate } from '@nexgile/shared/threads/pr-template'
import type { RequestsBy } from '@nexgile/shared/threads/pull-requests'
import { ThreadGitHub, type PrAddress } from './github'
import type { TemplateFor } from './pr-template'
import type { AnswerWritten, RequestAnswer } from './request-reviews'

/** SCN-7: the new code of which branch is compared with public code. */
export interface CodeToCheck {
  branch: string
  /** The branch that it goes into, without `origin/`; the default branch when absent. */
  base?: string
  /** This commit; without it the folder as it lies there. */
  head?: string
  /** The pull request that is open already. */
  pr?: { number: number; url: string }
}

export type ThreadGitHost = Pick<
  ThreadGitHub,
  'prForBranch' | 'prCreate' | 'branchOnRemote' | 'prBody' | 'prEditBody' | 'prView' | 'prInlineComments' | 'viewerLogin' | 'mergeMethod' | 'prMerge'
> &
  Partial<Pick<ThreadGitHub, 'baseFailingChecks' | 'prJobs' | 'prJobLog' | 'checkAt' | 'prSetBase' | 'prReopen'>> & {
    /** PRQ-11: the team's template for pull requests, for the repository at `cwd`; undefined without one. Throws `TemplateProblem` for one that cannot be used. */
    prTemplate?(cwd: string, change: TemplateFor): Promise<PrTemplate | undefined>
    /** Who opens and merges the requests of the repository at `cwd`: the thread with `gh` (`agent`, the default) or this host. */
    requestsBy?(cwd: string): Promise<RequestsBy>
    /** SCN-7: whether the new lines of a change are like public code, and what the organisation wants then; undefined where nobody looks. */
    codeCheck?(cwd: string, change: CodeToCheck): Promise<CodeCheck | undefined>
    /** #2305: writes these answers to the comments of a pull request, one after the other; absent where the agent answers with a command line (`gh`). */
    prAnswer?(cwd: string, pr: PrAddress, answers: readonly RequestAnswer[]): Promise<AnswerWritten[]>
    /** PRQ-10: throws, in words, when one of these people may not write to the repository at `cwd` (CTL-5); absent where nobody is asked. */
    mayWrite?(cwd: string, people: readonly string[]): Promise<void>
  }

let installed: ThreadGitHost | null = null

/** The host's own Git host for threads (the cloud runner), or null for `gh` again. The desktop never sets it. */
export function setThreadGitHost(host: ThreadGitHost | null): void {
  installed = host
}

/** The installed host's answer for `cwd`, else `agent`. */
export async function requestsByOf(host: ThreadGitHost, cwd: string): Promise<RequestsBy> {
  return (await host.requestsBy?.(cwd).catch(() => 'agent' as const)) ?? 'agent'
}

/** `setThreadGitHost`'s host when one is set, else `fallback`: decided at each call. */
export function routedThreadGitHost(fallback: ThreadGitHost): ThreadGitHost {
  const pick = (): ThreadGitHost => installed ?? fallback
  return {
    prForBranch: (cwd, branch) => pick().prForBranch(cwd, branch),
    prCreate: (cwd, options) => pick().prCreate(cwd, options),
    branchOnRemote: (cwd, branch) => pick().branchOnRemote(cwd, branch),
    prBody: (cwd, pr) => pick().prBody(cwd, pr),
    prEditBody: (cwd, pr, body) => pick().prEditBody(cwd, pr, body),
    prView: (cwd, pr) => pick().prView(cwd, pr),
    prInlineComments: (cwd, pr) => pick().prInlineComments(cwd, pr),
    viewerLogin: (cwd, pr) => pick().viewerLogin(cwd, pr),
    mergeMethod: (cwd, pr) => pick().mergeMethod(cwd, pr),
    prMerge: (cwd, pr, options) => pick().prMerge(cwd, pr, options),
    baseFailingChecks: async (cwd, pr, branch) => {
      const host = pick()
      if (!host.baseFailingChecks) throw new Error('This Git host cannot tell what fails on the base branch.')
      return host.baseFailingChecks(cwd, pr, branch)
    },
    prJobs: async (cwd, pr) => {
      const host = pick()
      if (!host.prJobs) throw new Error('This Git host cannot list the jobs of a pull request.')
      return host.prJobs(cwd, pr)
    },
    prJobLog: async (cwd, pr, job, lines) => {
      const host = pick()
      if (!host.prJobLog) throw new Error('This Git host cannot give the log of a job.')
      return host.prJobLog(cwd, pr, job, lines)
    },
    checkAt: async (cwd, sha, name, branch) => {
      const host = pick()
      if (!host.checkAt) throw new Error('The checks of this Git host cannot be read here.')
      return host.checkAt(cwd, sha, name, branch)
    },
    prSetBase: async (cwd, pr, base) => {
      const host = pick()
      if (!host.prSetBase) throw new Error('This Git host cannot change into which branch a pull request goes.')
      return host.prSetBase(cwd, pr, base)
    },
    prReopen: async (cwd, pr) => {
      const host = pick()
      if (!host.prReopen) throw new Error('This Git host cannot open a closed pull request again.')
      return host.prReopen(cwd, pr)
    },
    prAnswer: async (cwd, pr, answers) => {
      const host = pick()
      if (!host.prAnswer) throw new Error('This Git host cannot be answered from here.')
      return host.prAnswer(cwd, pr, answers)
    },
    mayWrite: async (cwd, people) => pick().mayWrite?.(cwd, people),
    prTemplate: async (cwd, change) => pick().prTemplate?.(cwd, change),
    requestsBy: async cwd => (await pick().requestsBy?.(cwd)) ?? 'agent',
    codeCheck: async (cwd, change) => pick().codeCheck?.(cwd, change),
  }
}

/** The default for a thread service without a `github` of its own: `gh`, unless the host installed its own. */
export function defaultThreadGitHost(): ThreadGitHost {
  return routedThreadGitHost(new ThreadGitHub())
}
