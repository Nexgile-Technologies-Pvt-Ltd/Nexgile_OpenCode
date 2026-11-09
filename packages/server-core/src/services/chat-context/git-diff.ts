/**
 * `#git diff`: the uncommitted changes in the session's repository (staged and unstaged,
 * plus new untracked files). `#git staged` limits it to what is staged.
 */

import { join } from 'node:path'
import type { ResolvedChatContext } from '@nexgile/shared/protocol'
import { capText, git, gitTopLevel, isDirectory, readTextFile } from './files'

export interface GitDiffOptions {
  maxDiffChars?: number
  maxUntrackedFiles?: number
  maxUntrackedFileBytes?: number
}

export async function resolveGitDiffContext(
  argument: string | undefined,
  dir: string | undefined,
  options: GitDiffOptions = {},
): Promise<ResolvedChatContext> {
  const mode = (argument ?? 'diff').toLowerCase()
  if (mode !== 'diff' && mode !== 'staged') throw new Error(`Unknown #git option "${argument}". Use #git diff or #git staged`)
  if (!dir || !(await isDirectory(dir))) throw new Error('This session has no working folder, so there is no git diff')
  const top = await gitTopLevel(dir)
  if (!top) throw new Error(`Not a git repository: ${dir}`)

  const maxDiffChars = options.maxDiffChars ?? 150_000
  const hasHead = (await git(top, ['rev-parse', '--verify', '--quiet', 'HEAD'])).ok
  const diffArgs = ['--no-color', '--no-ext-diff']

  let diff: string
  let files: string[]
  if (mode === 'staged') {
    diff = (await git(top, ['diff', '--cached', ...diffArgs])).stdout
    files = lines((await git(top, ['diff', '--cached', '--name-only'])).stdout)
  } else if (hasHead) {
    // Against HEAD: staged and unstaged edits in one diff.
    diff = (await git(top, ['diff', 'HEAD', ...diffArgs])).stdout
    files = lines((await git(top, ['diff', 'HEAD', '--name-only'])).stdout)
  } else {
    // No commit yet: everything staged, then anything changed since staging.
    diff = [(await git(top, ['diff', '--cached', ...diffArgs])).stdout, (await git(top, ['diff', ...diffArgs])).stdout].filter(Boolean).join('\n')
    files = [...new Set([...lines((await git(top, ['diff', '--cached', '--name-only'])).stdout), ...lines((await git(top, ['diff', '--name-only'])).stdout)])]
  }

  const untracked = mode === 'staged' ? [] : lines((await git(top, ['ls-files', '--others', '--exclude-standard'])).stdout)
  if (!diff.trim() && untracked.length === 0) {
    throw new Error(mode === 'staged' ? 'Nothing is staged' : 'No uncommitted changes')
  }

  const parts: string[] = []
  const branch = (await git(top, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
  parts.push(`Repository: ${top}${branch && branch !== 'HEAD' ? ` (branch ${branch})` : ''}`)
  parts.push(mode === 'staged' ? 'Staged changes:' : hasHead ? 'Uncommitted changes against HEAD:' : 'Changes (no commits yet):')
  if (diff.trim()) parts.push('', capText(diff.trimEnd(), maxDiffChars, 'diff'))

  if (untracked.length > 0) {
    const maxFiles = options.maxUntrackedFiles ?? 20
    const maxBytes = options.maxUntrackedFileBytes ?? 16 * 1024
    parts.push('', `New untracked files (${untracked.length}):`)
    for (const file of untracked.slice(0, maxFiles)) {
      const read = await readTextFile(join(top, file), maxBytes)
      if (!read) {
        parts.push(`+++ ${file} (binary)`)
        continue
      }
      parts.push(`+++ ${file}${read.cut ? ' (cut)' : ''}`, read.text.split('\n').map(line => `+${line}`).join('\n'))
    }
    if (untracked.length > maxFiles) parts.push(`… and ${untracked.length - maxFiles} more untracked file(s)`)
  }

  const count = new Set([...files, ...untracked]).size
  return {
    label: `${mode === 'staged' ? 'git staged' : 'git diff'} (${count} file${count === 1 ? '' : 's'})`,
    body: parts.join('\n'),
    attrs: { repository: top, ...(mode === 'staged' ? { scope: 'staged' } : {}), language: 'diff' },
  }
}

function lines(text: string): string[] {
  return text.split('\n').map(line => line.trim()).filter(Boolean)
}
