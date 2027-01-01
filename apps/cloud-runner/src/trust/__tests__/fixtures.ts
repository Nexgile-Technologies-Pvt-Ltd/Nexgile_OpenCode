/**
 * Fixtures of the trust tests: Git repositories made on disk, a bare upstream to push to, and the engine's
 * trusted-folders list put back as it was (the test preload's config folder is the whole run's).
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { addTrustedFolder, listTrustedFolders, removeTrustedFolder } from '@nexgile/shared/config'

export function git(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}

export function put(root: string, path: string, content: string): string {
  const full = join(root, ...path.split('/'))
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content)
  return full
}

/** A Git repository at `root` with `files`, committed. */
export function repoAt(root: string, files: Record<string, string>): string {
  mkdirSync(root, { recursive: true })
  git(root, 'init', '-q')
  for (const [path, content] of Object.entries(files)) put(root, path, content)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'fixture')
  return root
}

/** Commits `files` in `root` and returns the new HEAD. */
export function commit(root: string, files: Record<string, string>, message = 'change'): string {
  for (const [path, content] of Object.entries(files)) put(root, path, content)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', message)
  return git(root, 'rev-parse', 'HEAD')
}

/**
 * A checkout as RUN-03 makes one: `upstream` (a working repository), its bare copy, and a partial clone of that
 * at `checkout`. `push(files)` commits in the upstream and pushes to the bare copy; `fetch()` fetches in the checkout.
 */
export function clonedCheckout(base: string, name: string, checkout: string, files: Record<string, string>) {
  const upstream = repoAt(join(base, 'upstreams', name), files)
  const bare = join(base, 'upstreams', `${name}.git`)
  git(base, 'clone', '-q', '--bare', upstream, bare)
  mkdirSync(dirname(checkout), { recursive: true })
  git(base, 'clone', '-q', '--filter=blob:none', `file://${bare}`, checkout)
  return {
    checkout,
    push(more: Record<string, string>): string {
      const head = commit(upstream, more)
      git(upstream, 'push', '-q', bare, 'HEAD:main')
      return head
    },
    fetch(): void {
      git(checkout, 'fetch', '-q', '--prune', 'origin')
    },
  }
}

/** The trusted folders now, to put back with `restoreTrustedFolders`. */
export function saveTrustedFolders(): string[] {
  return listTrustedFolders().map(f => f.path)
}

export function restoreTrustedFolders(saved: string[]): void {
  for (const f of listTrustedFolders()) if (!saved.includes(f.path)) removeTrustedFolder(f.path)
  for (const path of saved) addTrustedFolder(path)
}

/** Takes every folder inside `base` off the engine's list. */
export function untrustAllIn(base: string): void {
  for (const f of listTrustedFolders()) if (f.path === base || f.path.startsWith(`${base}${sep}`)) removeTrustedFolder(f.path)
}
