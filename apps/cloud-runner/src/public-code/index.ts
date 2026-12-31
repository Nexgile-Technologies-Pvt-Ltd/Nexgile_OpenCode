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
import { isAbsolute, resolve } from 'node:path'
import { setPullRequestGate, type GatedCall, type PullRequestGate } from '@nexgile/shared/agent/pull-request-gate'
import type { CodeCheck } from '@nexgile/shared/threads/code-check'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import type { CodeToCheck } from '@nexgile/server-core/github-host-hooks'
import type { RunnerPublicCode, RunnerPublicCodeCheck } from '@nexgile/platform-client/internal'
import { PUBLIC_CODE_LIMITS } from '@nexgile/platform-client'
import { isFeatureEnabled } from '../disabled-features.ts'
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
  timeScale?: number
}

export interface PublicCodeCheck {
  gate: PullRequestGate
  codeCheck: (cwd: string, change: CodeToCheck) => Promise<CodeCheck | undefined>
  stop(): void
}

/** `isOpen`: it is asked again. */
const notCompared = (isPushed: boolean, waits: boolean | undefined): CodeCheck =>
  ({ section: sectionOf({ state: 'not_checked', hits: [] }), isOpen: true, ...(waits ? { refusal: heldWords(isPushed) } : {}) })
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

  async function codeCheck(cwd: string, change: CodeToCheck): Promise<CodeCheck | undefined> {
    if (!o.isOn()) return undefined
    const repository = await o.repositoryAt(cwd)
    if (!repository) return undefined
    const choice = await o.connection.choice(repository.id)
    // the platform never said what the organisation wants: that it is silent here is in the log, and the watcher asks again
    if (!choice) return { section: '', isOpen: true }
    if (!choice.isOn) return undefined
    try {
      return await compared(cwd, change, repository, choice)
    } catch (error) {
      // a check that breaks says neither yes nor no: what the organisation chose for that case holds
      logEvent('public_code.check', { result: 'error', repositoryId: repository.id, reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'error')
      return notCompared(change.pr !== undefined, choice.waits)
    }
  }

  async function compared(cwd: string, change: CodeToCheck, repository: { id: string; defaultBranch: string }, choice: RunnerPublicCode): Promise<CodeCheck> {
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
      const head = await gitIn(top, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
      const branch = head.stdout.trim()
      if (head.code !== 0 || !branch) continue
      let pr: ThreadPr | undefined
      if (call.what === 'pushes') {
        pr = await o.pullRequestOf(top, branch).catch(() => undefined)
        if (!isOpen(pr)) continue
      }
      const base = baseOf(call.command, branch)
      const change: CodeToCheck = { branch, ...(base ? { base } : {}), ...(pr ? { pr } : {}) }
      const checked = await codeCheck(top, change)
      if (checked?.refusal) return checked.refusal
      if (checked && !o.isThread(call.sessionId)) follow(top, change)
    }
    return undefined
  }

  return {
    gate,
    codeCheck,
    stop() {
      stopped = true
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    },
  }
}

/** The check of a runner: what it asks the platform, and where it stands in the way. */
export function startPublicCodeCheck({ github, api, token, isThread, timeScale }: {
  github: GitHubAccessHandle
  api: (timeoutMs: number, retries: number) => PlatformApi
  token: () => string
  isThread: (sessionId: string) => boolean
  timeScale: number
}): PublicCodeCheck {
  const service = createPublicCodeCheck({
    // an outside service has its own limit of time, and the platform answers after it in any case
    connection: createPublicCodeConnection({ api: api(4_000, 1), checkApi: api(60_000, 0), token }),
    isOn: () => isFeatureEnabled(PUBLIC_CODE_FEATURE),
    repositoryAt: async (folder) => {
      const at = await github.checkouts.repositoryAt(folder)
      return at && { id: at.repo.id, top: at.top, defaultBranch: at.repo.defaultBranch }
    },
    pullRequestOf: github.pullRequestOf,
    keepSection: github.keepCodeCheck,
    isThread,
    timeScale,
  })
  setPullRequestGate(service.gate)
  github.setCodeCheck(service.codeCheck)
  return {
    ...service,
    stop() {
      setPullRequestGate(null)
      github.setCodeCheck(undefined)
      service.stop()
    },
  }
}
