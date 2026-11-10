/**
 * `#git diff`: the uncommitted changes in the session's repository (staged and unstaged,
 * plus new untracked files). `#git staged` limits it to what is staged.
 */

import { join } from 'node:path'
import type { ResolvedChatContext } from '@nexgile/shared/protocol'
import { capText, git, gitTopLevel, isDirectory, readTextFile } from './files'
import { ignoredFilesNote, type ContextIgnore } from './ignore'

export interface GitDiffOptions {
  maxDiffChars?: number
  maxUntrackedFiles?: number
  maxUntrackedFileBytes?: number
  /** The agent ignore files: changes to excluded files are left out */
  ignore?: ContextIgnore
}

/** Most paths given to one git command (Windows limits a command line to 32,767 characters). */
const PATHS_PER_COMMAND = 100

/** `:(literal)` so a name with `*`, `?` or `[` is taken as written. */
function literalPathspec(path: string): string {
  return `:(literal)${path}`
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
  const ignore = options.ignore?.withRoot(top)
  // With ignore rules, --no-renames: a file moved out of an ignored folder shows as a delete plus
  // an add, so the ignored side can be left out on its own.
  const diffArgs = ['--no-color', '--no-ext-diff', ...(ignore?.active ? ['--no-renames'] : [])]
  const isIgnored = (file: string) => !!ignore?.check(join(top, file), false)

  // The diff commands for this mode, each given the paths to show (none = all).
  const diffRuns: string[][] = mode === 'staged'
    ? [['diff', '--cached', ...diffArgs]]
    : hasHead
      // Against HEAD: staged and unstaged edits in one diff.
      ? [['diff', 'HEAD', ...diffArgs]]
      // No commit yet: everything staged, then anything changed since staging.
      : [['diff', '--cached', ...diffArgs], ['diff', ...diffArgs]]
  const nameRuns = diffRuns.map(args => [...args, '--name-only', '-z'])

  let files: string[] = []
  for (const args of nameRuns) files.push(...nulList((await git(top, args)).stdout))
  files = [...new Set(files)]
  const hiddenChanged = files.filter(isIgnored)
  files = files.filter(file => !isIgnored(file))

  let diff: string
  if (hiddenChanged.length === 0) {
    diff = (await Promise.all(diffRuns.map(async args => (await git(top, args)).stdout))).filter(Boolean).join('\n')
  } else {
    // Only the files the ignore files allow, a batch at a time.
    const chunks: string[] = []
    for (const args of diffRuns) {
      for (let i = 0; i < files.length; i += PATHS_PER_COMMAND) {
        const out = (await git(top, [...args, '--', ...files.slice(i, i + PATHS_PER_COMMAND).map(literalPathspec)])).stdout
        if (out) chunks.push(out)
      }
    }
    diff = chunks.join('\n')
  }

  const untrackedAll = mode === 'staged' ? [] : nulList((await git(top, ['ls-files', '-z', '--others', '--exclude-standard'])).stdout)
  const untracked = untrackedAll.filter(file => !isIgnored(file))
  const hidden = hiddenChanged.length + (untrackedAll.length - untracked.length)
  if (!diff.trim() && untracked.length === 0) {
    if (hidden > 0) throw new Error(`The only ${mode === 'staged' ? 'staged' : 'uncommitted'} changes are in files the agent ignore files exclude, so nothing was added`)
    throw new Error(mode === 'staged' ? 'Nothing is staged' : 'No uncommitted changes')
  }

  const parts: string[] = []
  const branch = (await git(top, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
  parts.push(`Repository: ${top}${branch && branch !== 'HEAD' ? ` (branch ${branch})` : ''}`)
  parts.push(mode === 'staged' ? 'Staged changes:' : hasHead ? 'Uncommitted changes against HEAD:' : 'Changes (no commits yet):')
  if (diff.trim()) parts.push('', capText(diff.trimEnd(), maxDiffChars, 'diff'))
  if (hidden > 0) parts.push('', ignoredFilesNote(hidden))

  if (untracked.length > 0) {
    const maxFiles = options.maxUntrackedFiles ?? 20
    const maxBytes = options.maxUntrackedFileBytes ?? 16 * 1024
    parts.push('', `New untracked files (${untracked.length}):`)
    for (const file of untracked.slice(0, maxFiles)) {
      // By its real path too: an untracked link may point at an ignored file.
      if (ignore?.checkRead(join(top, file), false)) {
        parts.push(`+++ ${file} (left out: links to a file the agent ignore files exclude)`)
        continue
      }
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

/** Names from a `-z` (NUL-separated) git listing, as they are (no quoting). */
function nulList(text: string): string[] {
  return text.split('\0').filter(Boolean)
}
