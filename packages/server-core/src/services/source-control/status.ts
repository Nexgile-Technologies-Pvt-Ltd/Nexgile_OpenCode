/**
 * Repository status for the Source Control view: `git status --porcelain=v2 -z` parsed into the
 * staged, unstaged and conflicted file lists plus the branch and its upstream.
 */

import type {
  SourceControlFileChange,
  SourceControlFileStatus,
  SourceControlStatus,
} from '@nexgile/shared/protocol'

/** Entries kept per list; a huge untracked folder must not freeze the view. */
export const MAX_FILES_PER_LIST = 5_000

export interface ParsedStatus {
  branch: string | null
  head: string | null
  upstream: string | null
  ahead: number
  behind: number
  staged: SourceControlFileChange[]
  unstaged: SourceControlFileChange[]
  conflicts: SourceControlFileChange[]
  truncated: boolean
}

function statusFor(code: string): SourceControlFileStatus | null {
  switch (code) {
    case 'M': return 'modified'
    case 'A': return 'added'
    case 'D': return 'deleted'
    case 'R': return 'renamed'
    case 'C': return 'copied'
    case 'T': return 'type-changed'
    default: return null
  }
}

/**
 * Parses `git status --porcelain=v2 --branch -z` output.
 * Format: https://git-scm.com/docs/git-status#_porcelain_format_version_2
 */
export function parsePorcelainV2(output: string): ParsedStatus {
  const result: ParsedStatus = {
    branch: null,
    head: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    staged: [],
    unstaged: [],
    conflicts: [],
    truncated: false,
  }
  const push = (list: SourceControlFileChange[], change: SourceControlFileChange) => {
    if (list.length >= MAX_FILES_PER_LIST) result.truncated = true
    else list.push(change)
  }

  const fields = output.split('\0')
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i]!
    if (!entry) continue

    if (entry.startsWith('# ')) {
      const [, key, ...rest] = entry.split(' ')
      const value = rest.join(' ')
      if (key === 'branch.oid') result.head = value === '(initial)' ? null : value.slice(0, 7)
      else if (key === 'branch.head') result.branch = value === '(detached)' ? null : value
      else if (key === 'branch.upstream') result.upstream = value
      else if (key === 'branch.ab') {
        const match = /^\+(\d+) -(\d+)$/.exec(value)
        if (match) {
          result.ahead = Number(match[1])
          result.behind = Number(match[2])
        }
      }
      continue
    }

    const kind = entry[0]
    if (kind === '?') {
      push(result.unstaged, { path: entry.slice(2), status: 'untracked' })
      continue
    }
    if (kind === '!') continue

    if (kind === '1' || kind === '2') {
      // 1 XY sub mH mI mW hH hI path
      // 2 XY sub mH mI mW hH hI Xscore path NUL origPath
      const parts = entry.split(' ')
      const xy = parts[1] ?? '..'
      const path = parts.slice(kind === '1' ? 8 : 9).join(' ')
      const origPath = kind === '2' ? fields[++i] : undefined
      const indexStatus = statusFor(xy[0]!)
      const worktreeStatus = statusFor(xy[1]!)
      if (indexStatus) {
        push(result.staged, origPath && (indexStatus === 'renamed' || indexStatus === 'copied')
          ? { path, origPath, status: indexStatus }
          : { path, status: indexStatus })
      }
      if (worktreeStatus) {
        // A rename the index does not know of yet shows as delete + untracked, so a worktree-side
        // R/C only appears with intent-to-add; keep its origin for the diff
        push(result.unstaged, origPath && !indexStatus
          ? { path, origPath, status: worktreeStatus }
          : { path, status: worktreeStatus })
      }
      continue
    }

    if (kind === 'u') {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path
      push(result.conflicts, { path: entry.split(' ').slice(10).join(' '), status: 'conflicted' })
    }
  }
  return result
}

export function toStatus(parsed: ParsedStatus, repoRoot: string, remotes: string[]): SourceControlStatus {
  return {
    repoRoot,
    branch: parsed.branch,
    head: parsed.head,
    upstream: parsed.upstream,
    ahead: parsed.ahead,
    behind: parsed.behind,
    staged: parsed.staged,
    unstaged: parsed.unstaged,
    conflicts: parsed.conflicts,
    remotes,
    ...(parsed.truncated ? { truncated: true } : {}),
  }
}
