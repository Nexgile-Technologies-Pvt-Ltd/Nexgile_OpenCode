/**
 * The lines around what a scanner found (SCN-1). A scanner names a file and a line; from the lines themselves the list knows a finding again
 * after its code moved, and the page shows them. So the files are read at the Git host at the commit that was looked at: a limited number, for
 * a limited time, and never as a condition. What cannot be read is taken in without lines.
 */
import { CONTEXT_LINES, type CodeWindow } from '@nexgile/shared/security-scan/fingerprint'
import type { AppDeps } from '../../http/deps.ts'
import type { GitHostClient, RepoRef } from '../../specs/repo-sync/git-host.ts'
import { hostOn, repoSyncHost } from '../../specs/repo-sync/hosts.ts'
import { readsFilesOf } from '../../specs/repo-sync/store.ts'
import { cleanPath } from './clean.ts'
import { candidates, inRepository, isOnMachine } from './paths.ts'
import type { IncomingFinding } from './types.ts'

export const CODE_READS = { files: 400, bytes: 1_000_000, atOnce: 8, seconds: 25 } as const

export interface ScannedRepository {
  id: string
  provider: string
  installationId: string
  fullName: string
}

/** Reads one file of the commit as text; null when it is not there, too large or no text. */
export type ReadCode = (path: string) => Promise<string | null>

/** A reader of the files at `commit`, or at the head of `branch`; null when this host is not read or the place is not there. */
export async function codeAt(deps: AppDeps, orgId: string, repository: ScannedRepository, place: { branch: string; commit: string | null }): Promise<{ commit: string; read: ReadCode } | null> {
  if (!readsFilesOf(repository.provider) || !hostOn(deps)(orgId, repository.provider)) return null
  const slash = repository.fullName.indexOf('/')
  const repo: RepoRef = { orgId, repositoryId: repository.id, owner: repository.fullName.slice(0, slash), name: repository.fullName.slice(slash + 1) }
  const host: GitHostClient = repoSyncHost(deps, 'repository_read')(orgId, { provider: repository.provider, installationId: repository.installationId, gitRepositoryId: repository.id })
  const at = place.commit ? await host.getCommit(repo, place.commit) : await host.getBranchHead(repo, place.branch)
  if (!at) return null
  return {
    commit: at.commitSha,
    read: async (path) => {
      const file = await host.readFileAt(repo, at.commitSha, path, CODE_READS.bytes)
      if (!file?.bytes || file.bytes.subarray(0, 8_000).includes(0)) return null
      return new TextDecoder().decode(file.bytes)
    },
  }
}

/** The window of a finding in a file; null when the file has no such line. */
export function windowOf(lines: readonly string[], startLine: number, endLine: number): CodeWindow | null {
  if (startLine > lines.length) return null
  const first = Math.max(1, startLine - CONTEXT_LINES)
  return { startLine: first, lines: lines.slice(first - 1, Math.min(lines.length, Math.max(startLine, endLine) + CONTEXT_LINES)) }
}

const RANK = { critical: 0, high: 1, medium: 2, low: 3 } as const

/**
 * The findings with their paths from the root of the repository and, as far as `read` and the time allow, with their lines. The files of the worst
 * are read first. `read` null: only the paths are put right.
 */
export async function withCode(findings: readonly IncomingFinding[], repositoryName: string, read: ReadCode | null, now: () => number = Date.now): Promise<IncomingFinding[]> {
  const until = now() + CODE_READS.seconds * 1_000
  const files = new Map<string, Promise<readonly string[] | null>>()
  let isAway = false
  const linesOf = (path: string): Promise<readonly string[] | null> => {
    const known = files.get(path)
    if (known) return known
    if (!read || isAway || files.size >= CODE_READS.files || now() >= until) return Promise.resolve(null)
    const lines = read(path).then((text) => (text === null ? null : text.split(/\r\n|\n|\r/)), () => {
      // the host gives no answer, or allows no more: nothing more is asked
      isAway = true
      return null
    })
    files.set(path, lines)
    return lines
  }

  // a path on a machine that says nothing: what stands before the repository there is found once, by the files that are there
  let before: string | null = null
  const inside = async (path: string): Promise<string | null> => {
    if (!isOnMachine(path)) return cleanPath(path)
    const unix = path.replace(/\\/g, '/')
    if (before !== null && unix.startsWith(before)) return cleanPath(unix.slice(before.length))
    const named = inRepository(path, repositoryName)
    if (!read) return named ?? cleanPath(path)
    const [whole, ...shorter] = candidates(path)
    for (const candidate of new Set([whole!, ...(named ? [named] : []), ...shorter])) {
      if (!(await linesOf(candidate))) continue
      before = unix.slice(0, unix.length - candidate.length)
      return candidate
    }
    return named ?? cleanPath(path)
  }

  const result = [...findings]
  const order = findings.map((_, i) => i).sort((a, b) => RANK[findings[a]!.severity] - RANK[findings[b]!.severity] || a - b)
  const one = async (i: number): Promise<void> => {
    const finding = findings[i]!
    if (!finding.path) return
    const path = await inside(finding.path)
    result[i] = { ...finding, path }
    if (path === null || !finding.startLine || finding.dependency) return
    const lines = await linesOf(path)
    const code = lines && windowOf(lines, finding.startLine, finding.endLine ?? finding.startLine)
    if (code) result[i]!.code = code
  }
  const work = async (): Promise<void> => {
    for (let i = order.shift(); i !== undefined; i = order.shift()) await one(i)
  }
  await Promise.all(Array.from({ length: CODE_READS.atOnce }, work))
  return result
}
