/**
 * SCN-7 (docs/cloud/public-code-check.md): new code is compared with public code before a pull request is opened.
 *
 * - `gate`: a session's command that opens a pull request, or pushes to an open one, waits until its new lines were compared. Where the organisation wants
 *   them written anew, the command does not run, and the thread reads why.
 * - `codeCheck`: the same for a pull request that the app opens (**Create PR**, and the requests of hosts where the thread only pushes), and for one that is there,
 *   at each new commit: what a thread opened in a way that the gate does not see is found then.
 *
 * Fingerprints leave the workspace, no code: the platform compares them. The two first lines of a passage that was found follow, for the record.
 */
import { existsSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { setPullRequestGate, type GatedCall, type PullRequestGate } from '@nexgile/shared/agent/pull-request-gate'
import type { CodeCheck } from '@nexgile/shared/threads/code-check'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import type { CodeToCheck } from '@nexgile/server-core/github-host-hooks'
import type { RunnerPublicCode, RunnerPublicCodeCheck } from '@nexgile/platform-client/internal'
import { PUBLIC_CODE_LIMITS } from '@nexgile/platform-client/schemas/public-code'
import { isFeatureEnabled, onEnabledFeaturesChanged } from '../disabled-features.ts'
import type { GitHubAccessHandle } from '../github/access.ts'
import { logEvent } from '../log.ts'
import type { PlatformApi } from '../platform-api.ts'
import { gitIn } from '../trust/summary.ts'
import { createPublicCodeConnection, type PublicCodeConnection } from './connection.ts'
import { NoBase, newCode, type NewCode } from './new-lines.ts'
import { heldWords, rewriteWords, sectionOf } from './words.ts'

export const PUBLIC_CODE_FEATURE = 'cloud.public_code_check'
/** When a pull request that a session was let open is looked for, to write what was found into its text. A command may take a while before it opens it. */
const FOLLOW_MS = [15_000, 60_000, 300_000] as const
/** How often the organisation's choice is asked for ahead, so that it is known when a pull request comes while the platform is away. */
const AHEAD_MS = 600_000

export interface PublicCodeOptions {
  connection: PublicCodeConnection
  isOn: () => boolean
  /** The connected repository of a folder; null for any other. */
  repositoryAt: (folder: string) => Promise<{ id: string; top: string; defaultBranch: string } | null>
  /** The pull request of a branch at its Git server. */
  pullRequestOf: (cwd: string, branch: string) => Promise<ThreadPr | undefined>
  /** Writes the section into the text of a pull request. */
  keepSection: (cwd: string, pr: { number: number; url: string; repo: string }, section: string) => Promise<void>
  /** The pull requests of threads are followed by their watcher. */
  isThread: (sessionId: string) => boolean
  /** The ids of the connected repositories. */
  repositories?: () => string[]
  timeScale?: number
}

export interface PublicCodeCheck {
  gate: PullRequestGate
  codeCheck: (cwd: string, change: CodeToCheck) => Promise<CodeCheck | undefined>
  /** Asks what the organisation chose for each repository. */
  askAhead(): Promise<void>
  stop(): void
}

/** `isOpen`: it is asked again. */
const notCompared = (isPushed: boolean, waits: boolean | undefined): CodeCheck =>
  ({ section: sectionOf({ state: 'not_checked', hits: [] }), isOpen: true, ...(waits ? { refusal: heldWords(isPushed) } : {}) })
const commitOf = async (top: string, ref: string): Promise<string | undefined> => {
  const { code, stdout } = await gitIn(top, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`])
  return code === 0 ? stdout.trim() : undefined
}
const isOpen = (pr: ThreadPr | undefined): pr is ThreadPr => pr?.state === 'open' || pr?.state === 'draft'

/** The folders in which a command may work: the session's own, and those that it changes to. */
export function foldersOf({ workingDirectory, command }: Pick<GatedCall, 'workingDirectory' | 'command'>): string[] {
  const named = [...command.matchAll(/(?:\bcd|\bpushd|\s-C)\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|"']+))/g)].map((m) => m[1] ?? m[2] ?? m[3]!)
  return [...new Set([workingDirectory, ...named.slice(0, 10).map((folder) => (isAbsolute(folder) ? folder : resolve(workingDirectory, folder)))])].filter((folder) => existsSync(folder))
}
/** `--base main`, `-B main`, `--target-branch=main`; `-b` is the branch for `glab` only, for `gh` it is the text. A branch does not go into itself. */
export function baseOf(command: string, branch?: string): string | undefined {
  const base = (/\bglab\b/.test(command) ? /\s(?:--target-branch|-b)(?:\s+|=)["']?([\w./-]+)/ : /\s(?:--base|-B|--target-branch)(?:\s+|=)["']?([\w./-]+)/).exec(command)?.[1]?.replace(/^(?:refs\/heads\/|origin\/)/, '')
  return base === branch ? undefined : base
}

/** `--head work`, `-H owner:work`, `-f head=work` and `"head": "work"`; `--source-branch` and `-s` of the other programs. Undefined: the branch that is checked out. */
export function headOf(command: string): string | undefined {
  const isGh = /\bgh\b/.test(command)
  const found = (isGh ? /\s(?:--head|-H)(?:\s+|=)["']?(?:[\w.-]+:)?([\w./-]+)/ : /\s(?:--source-branch|-s)(?:\s+|=)["']?([\w./-]+)/).exec(command) ?? /["'\s](?:head|source_branch)["']?\s*[=:]\s*["']?(?:[\w.-]+:)?([\w./-]+)/.exec(command)
  return found?.[1]?.replace(/^refs\/heads\//, '')
}
const PUSHES = /\bgit\b[^\n;&|]*\spush\b|\s--push\b/

export function createPublicCodeCheck(o: PublicCodeOptions): PublicCodeCheck {
  /** How often a branch was told to write lines anew, until it was free. */
  const told = new Map<string, { times: number; key: string }>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let stopped = false

  /** What was found, with the first lines of each passage, goes into the record. */
  async function complete(answer: RunnerPublicCodeCheck, code: NewCode, pr: CodeToCheck['pr']): Promise<void> {
    if (!answer.checkId || !answer.hits.length) return
    const texts = new Map(code.files.map((f) => [f.path, f.text]))
    const lines = answer.hits.map((h, hit) => ({ hit, text: (texts.get(h.path) ?? []).slice(h.from - 1, h.to).filter((line) => line.trim()).slice(0, PUBLIC_CODE_LIMITS.linesShown).map((line) => line.replace(/\r$/, '').slice(0, 400)) }))
    await o.connection.lines({ checkId: answer.checkId, lines, pullRequest: pr ? { number: pr.number, url: pr.url } : null })
  }

  /** `isBehind`: what the Git server has of a branch whose newest commits did not go there yet. */
  async function codeCheck(cwd: string, change: CodeToCheck, isBehind = false): Promise<CodeCheck | undefined> {
    if (!o.isOn()) return undefined
    const repository = await o.repositoryAt(cwd)
    if (!repository) return undefined
    const choice = await o.connection.choice(repository.id)
    // the platform never said what the organisation wants: that it is silent here is in the log, and the watcher asks again
    if (!choice) return { section: '', isOpen: true }
    if (!choice.isOn) return undefined
    try {
      return await compared(cwd, change, repository, choice, isBehind)
    } catch (error) {
      // a check that breaks says neither yes nor no: what the organisation chose for that case holds
      logEvent('public_code.check', { result: 'error', repositoryId: repository.id, reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'error')
      return notCompared(change.pr !== undefined, choice.waits)
    }
  }

  async function compared(cwd: string, change: CodeToCheck, repository: { id: string; defaultBranch: string }, choice: RunnerPublicCode, isBehind: boolean): Promise<CodeCheck> {
    const began = performance.now()
    let code: NewCode
    try {
      code = await newCode(cwd, { base: change.base ?? repository.defaultBranch, ...(change.head !== undefined ? { head: change.head } : {}), withWfp: choice.service })
    } catch (error) {
      logEvent('public_code.check', { result: 'not_read', repositoryId: repository.id, reason: error instanceof NoBase ? error.message : error instanceof Error ? error.name : 'error' }, 'warn')
      // a commit of somebody else that did not come here yet: there is nothing to compare, and the pull request is there already
      return change.pr && change.head ? { section: '', isOpen: true } : notCompared(change.pr !== undefined, choice.waits)
    }
    const branch = `${repository.id} ${change.branch}`
    const { files, wfp, leftOut } = code
    if (!files.length && !leftOut) {
      told.delete(branch)
      return { section: '' }
    }
    const answer = await o.connection.check({
      repositoryId: repository.id, branch: change.branch.slice(0, 255), commit: change.head || null, pullRequest: change.pr ? { number: change.pr.number, url: change.pr.url } : null,
      files: files.map(({ path, lines, tokens, prints }) => ({ path, lines, tokens, prints })), wfp, leftOut,
    })
    const isPushed = change.pr !== undefined
    if (!answer) return notCompared(isPushed, choice.waits)
    await complete(answer, code, change.pr)
    logEvent('public_code.check', { result: answer.outcome, state: answer.state, repositoryId: repository.id, files: files.length, hits: answer.hits.length, ms: Math.round(performance.now() - began) })
    const section = sectionOf(answer)
    if (answer.outcome === 'held') return { section, refusal: heldWords(isPushed), isOpen: true }
    if (answer.outcome !== 'rewrite') {
      told.delete(branch)
      return { section }
    }
    if (isBehind) return { section, refusal: rewriteWords(answer.hits, 0, { isBehind }) }
    const before = told.get(branch)
    // the same lines looked at again, by the app after the gate, are no other try
    const key = change.head ?? `${performance.now()}`
    const times = before?.key === key ? before.times : (before?.times ?? 0) + 1
    told.set(branch, { times, key })
    return { section, refusal: rewriteWords(answer.hits, times, { isPushed }) }
  }

  /** The pull request that a session was let open gets what was found into its text. */
  function follow(cwd: string, change: CodeToCheck, tries: readonly number[] = FOLLOW_MS): void {
    const [first, ...rest] = tries
    if (first === undefined || stopped) return
    const timer = setTimeout(() => {
      timers.delete(timer)
      void (async () => {
        const pr = await o.pullRequestOf(cwd, change.branch)
        if (!isOpen(pr)) return follow(cwd, change, rest)
        const checked = await codeCheck(cwd, { ...change, pr })
        if (checked && !checked.isOpen) await o.keepSection(cwd, pr, checked.section)
      })().catch((error: unknown) => {
        logEvent('public_code.follow', { result: 'error', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
        follow(cwd, change, rest)
      })
    }, first * (o.timeScale ?? 1))
    timer.unref?.()
    timers.add(timer)
  }

  async function gate(call: GatedCall): Promise<string | undefined> {
    if (!o.isOn()) return undefined
    const seen = new Set<string>()
    for (const cwd of foldersOf(call)) {
      const repository = await o.repositoryAt(cwd)
      if (!repository || seen.has(repository.top)) continue
      const { top } = repository
      seen.add(top)
      const here = await gitIn(top, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
      const current = here.code === 0 ? here.stdout.trim() : ''
      const named = call.what === 'opens' ? headOf(call.command) : undefined
      // another branch than the one that is checked out: its commit is compared, not the folder
      const other = named && named !== current ? ((await commitOf(top, `refs/heads/${named}`)) ?? (await commitOf(top, `refs/remotes/origin/${named}`))) : undefined
      const branch = other ? named! : current
      if (!branch) continue
      let pr: ThreadPr | undefined
      if (call.what === 'pushes') {
        // most pull requests follow a push: what the organisation wants now is known then, also when the platform is away in that moment
        void o.connection.choice(repository.id)
        pr = await o.pullRequestOf(top, branch).catch(() => undefined)
        if (!isOpen(pr)) continue
      }
      const base = baseOf(call.command, branch)
      const change: CodeToCheck = { branch, ...(base ? { base } : {}), ...(pr ? { pr } : {}) }
      const checked = await codeCheck(top, { ...change, ...(other ? { head: other } : {}) })
      if (checked?.refusal) return checked.refusal
      if (checked && call.what === 'opens' && !PUSHES.test(call.command)) {
        // the pull request shows what the Git server has, and that may be the commit before the lines were written anew
        const there = await commitOf(top, `refs/remotes/origin/${branch}`)
        if (there && there !== (other ?? (await commitOf(top, 'HEAD')))) {
          const behind = await codeCheck(top, { ...change, head: there }, true)
          if (behind?.refusal && !behind.isOpen) return behind.refusal
        }
      }
      if (checked && !o.isThread(call.sessionId)) follow(top, change)
    }
    return undefined
  }

  return {
    gate,
    codeCheck: (cwd, change) => codeCheck(cwd, change),
    async askAhead() {
      for (const id of o.repositories?.() ?? []) if (o.isOn() && !stopped) await o.connection.choice(id)
    },
    stop() {
      stopped = true
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    },
  }
}

/** The check of a runner: what it asks the platform, and where it stands in the way. */
export function startPublicCodeCheck({ github, configDir, api, token, isThread, timeScale }: {
  github: GitHubAccessHandle
  configDir: string
  api: (timeoutMs: number, retries: number) => PlatformApi
  token: () => string
  isThread: (sessionId: string) => boolean
  timeScale: number
}): PublicCodeCheck {
  const service = createPublicCodeCheck({
    // an outside service has its own limit of time, and the platform answers after it in any case
    connection: createPublicCodeConnection({ api: api(4_000, 1), checkApi: api(60_000, 0), token, file: join(configDir, 'public-code.json') }),
    isOn: () => isFeatureEnabled(PUBLIC_CODE_FEATURE),
    repositoryAt: async (folder) => {
      const at = await github.checkouts.repositoryAt(folder)
      return at && { id: at.repo.id, top: at.top, defaultBranch: at.repo.defaultBranch }
    },
    pullRequestOf: github.pullRequestOf,
    keepSection: github.keepCodeCheck,
    isThread,
    repositories: () => github.checkouts.connected().map((r) => r.id),
    timeScale,
  })
  setPullRequestGate(service.gate)
  github.setCodeCheck(service.codeCheck)
  const ahead = (): void => void service.askAhead()
  const unheard = onEnabledFeaturesChanged(ahead)
  const timers = [setTimeout(ahead, 30_000 * timeScale), setInterval(ahead, AHEAD_MS * timeScale)]
  for (const timer of timers) timer.unref()
  return {
    ...service,
    stop() {
      unheard()
      for (const timer of timers) clearTimeout(timer)
      setPullRequestGate(null)
      github.setCodeCheck(undefined)
      service.stop()
    },
  }
}
