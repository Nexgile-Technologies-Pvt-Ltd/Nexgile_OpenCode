/**
 * "Before you start" for a project whose threads open pull requests (THR-02, issue #143): is the
 * GitHub CLI installed and signed in? As in the Coding Agent, the check says what to do and never
 * blocks Create (a project needs no `gh` to answer questions).
 *
 * `gh auth status` runs with an argument list and no shell, in the project's folder when it can be
 * read (so the folder's own `gh` settings count), else in the home folder. It is the only call that
 * leaves the computer, to the person's own GitHub.
 *
 * A Git repository without any remote has nowhere to push to, so its threads open no pull request whatever `gh` says
 * (`no-remote`).
 *
 * Where the app opens the requests itself (`requestsBy` names the host: the cloud runner's GitLab, Azure
 * DevOps and Bitbucket), `gh` has no part in it and is not asked.
 */

import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { expandPath } from '@nexgile/shared/utils'
import type { RequestsBy } from '@nexgile/shared/threads/pull-requests'
import type { GitHubCliCheck } from '@nexgile/shared/threads/types'
import { startFailure } from '../utils/start-failure'

const GH_TIMEOUT_MS = 10_000

export interface GhProbeResult {
  /** `gh` could not be started at all (not installed, not on PATH). */
  missing: boolean
  /** It ran and exited 0. */
  ok: boolean
  /** It ran too long and was stopped. */
  timedOut?: boolean
  /** What it printed (stderr, else stdout). */
  output: string
}

export type GhProbe = (cwd: string) => Promise<GhProbeResult>

/** `gh auth status`: 0 when signed in to a GitHub host, 1 when not (or its token was refused). */
export const probeGhAuthStatus = (cwd: string, timeoutMs: number = GH_TIMEOUT_MS): Promise<GhProbeResult> =>
  new Promise((done) => {
    execFile(
      programOnPath('gh'),
      ['auth', 'status'],
      {
        cwd,
        timeout: timeoutMs,
        windowsHide: true,
        // Never wait on a prompt, never colour the output we may show.
        env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' },
      },
      (error, stdout, stderr) => {
        const output = (String(stderr).trim() || String(stdout).trim())
        if (!error) return done({ missing: false, ok: true, output })
        const err = error as NodeJS.ErrnoException & { killed?: boolean }
        const failure = startFailure(error, cwd)
        done({
          missing: failure.missing,
          ok: false,
          timedOut: err.killed === true,
          output: output || failure.message,
        })
      },
    )
  })

/** Whether the folder is in a Git repository that has no remote. A folder outside one, or without Git, says false: `gh` decides there. */
export const hasNoRemote = (cwd: string): Promise<boolean> =>
  new Promise((done) => {
    execFile(programOnPath('git'), ['remote'], { cwd, timeout: GH_TIMEOUT_MS, windowsHide: true }, (error, stdout) => done(!error && !String(stdout).trim()))
  })

/** Where `gh` runs: the folder when it is an absolute, existing folder, else the home folder. */
export function ghWorkingFolder(folder: string | undefined | null, home: string = homedir()): string {
  const trimmed = folder?.trim()
  if (!trimmed) return home
  const path = expandPath(trimmed)
  if (!isAbsolute(path)) return home
  try {
    return statSync(path).isDirectory() ? path : home
  } catch {
    return home
  }
}

/** The person's words for "not signed in", which say what to do already: no second line. */
const SIGNED_OUT_OUTPUT = /not logged in|gh auth login/i

export async function checkGitHubCli(
  folder?: string | null,
  probe: GhProbe = probeGhAuthStatus,
  requestsBy: (cwd: string) => Promise<RequestsBy> = async () => 'agent',
  noRemote: (cwd: string) => Promise<boolean> = hasNoRemote,
): Promise<GitHubCliCheck> {
  const cwd = ghWorkingFolder(folder)
  const requests = folder?.trim() ? await requestsBy(cwd) : 'agent'
  if (requests !== 'agent') return { ok: requests !== 'none', requests, checkedAt: Date.now() }
  if (folder?.trim() && await noRemote(cwd)) return { ok: false, problem: 'no-remote', checkedAt: Date.now() }
  const result = await probe(cwd)
  const checkedAt = Date.now()
  if (result.ok) return { ok: true, checkedAt }
  if (result.missing) return { ok: false, problem: 'gh-missing', checkedAt }
  if (result.timedOut) return { ok: false, problem: 'gh-error', detail: result.output, checkedAt }
  return SIGNED_OUT_OUTPUT.test(result.output)
    ? { ok: false, problem: 'gh-signed-out', checkedAt }
    : { ok: false, problem: 'gh-signed-out', detail: result.output, checkedAt }
}
