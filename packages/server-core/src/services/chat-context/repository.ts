/**
 * `#repository`: an overview of the session's repository: where it lives, branch,
 * remotes, recent commits, the file tree, the README and the project manifests.
 * Outside git it falls back to the working folder's structure.
 */

import { basename, join } from 'node:path'
import type { ResolvedChatContext } from '@nexgile/shared/protocol'
import { capText, git, gitTopLevel, isDirectory, listFiles, readTextFile, redactUrlCredentials } from './files'
import { ignoredFilesNote, type ContextIgnore } from './ignore'

const README_NAMES = ['README.md', 'README', 'README.rst', 'README.txt', 'readme.md', 'Readme.md']
const MANIFEST_NAMES = [
  'package.json', 'pyproject.toml', 'setup.py', 'requirements.txt', 'Cargo.toml', 'go.mod', 'pom.xml',
  'build.gradle', 'build.gradle.kts', 'Gemfile', 'composer.json', 'Package.swift', 'CMakeLists.txt', 'Makefile',
]

export interface RepositoryContextOptions {
  /** Most paths listed in the tree before it is summarized by folder */
  maxTreeFiles?: number
  /** The agent ignore files: excluded files are neither listed nor read */
  ignore?: ContextIgnore
}

export async function resolveRepositoryContext(
  dir: string | undefined,
  options: RepositoryContextOptions = {},
): Promise<ResolvedChatContext> {
  if (!dir || !(await isDirectory(dir))) throw new Error('This session has no working folder, so there is no repository to add')
  const maxTreeFiles = options.maxTreeFiles ?? 1500
  const gitTop = await gitTopLevel(dir)
  const top = gitTop ?? dir
  const isGit = gitTop !== null
  const name = basename(top) || top
  const parts: string[] = []

  parts.push(`Repository: ${top}${isGit ? '' : ' (not a git repository)'}`)
  if (isGit) {
    const branch = (await git(top, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
    if (branch) parts.push(`Branch: ${branch}`)
    const remotes = [...new Set((await git(top, ['remote', '-v'])).stdout.split('\n')
      .map(line => line.trim().replace(/\s+\((fetch|push)\)$/, ''))
      .filter(Boolean))]
    if (remotes.length > 0) parts.push(`Remotes:\n${remotes.map(r => `  ${redactUrlCredentials(r)}`).join('\n')}`)
    const status = (await git(top, ['--no-optional-locks', 'status', '--porcelain'])).stdout.split('\n').filter(Boolean).length
    parts.push(`Uncommitted changes: ${status === 0 ? 'none' : `${status} file(s)`}`)
    const log = (await git(top, ['log', '-n', '10', '--date=short', '--format=%h %ad %an: %s'])).stdout.trim()
    if (log) parts.push(`Recent commits:\n${log.split('\n').map(l => `  ${l}`).join('\n')}`)
  }

  const ignore = options.ignore?.withRoot(top)
  const listing = await listFiles(top, 50_000, ignore ? (path, isDir) => ignore.check(path, isDir) !== null : undefined)
  const files = listing.files
  parts.push('', `Files: ${files.length}${listing.truncated ? '+' : ''}`)
  if (listing.excluded > 0) parts.push(ignoredFilesNote(listing.excluded))
  if (files.length <= maxTreeFiles) {
    parts.push(...files)
  } else {
    // Too many to list: count per top-level folder, then list the top-level files.
    const counts = new Map<string, number>()
    const rootFiles: string[] = []
    for (const file of files) {
      const slash = file.indexOf('/')
      if (slash < 0) rootFiles.push(file)
      else counts.set(file.slice(0, slash), (counts.get(file.slice(0, slash)) ?? 0) + 1)
    }
    parts.push('(tree summarized by top-level folder)')
    for (const [folder, count] of [...counts.entries()].sort()) parts.push(`${folder}/ (${count} files)`)
    parts.push(...rootFiles)
  }

  const readable = (file: string) => files.includes(file) && !ignore?.checkRead(join(top, file), false)
  const readme = README_NAMES.find(readable)
  if (readme) {
    const read = await readTextFile(join(top, readme), 24 * 1024)
    if (read) parts.push('', `--- ${readme}${read.cut ? ' (cut)' : ''} ---`, read.text.trimEnd())
  }
  for (const manifest of MANIFEST_NAMES.filter(readable)) {
    const read = await readTextFile(join(top, manifest), 8 * 1024)
    if (read) parts.push('', `--- ${manifest}${read.cut ? ' (cut)' : ''} ---`, read.text.trimEnd())
  }

  return {
    label: `${name} repository`,
    body: capText(parts.join('\n'), 200_000, 'repository overview'),
    attrs: { repository: top },
  }
}
