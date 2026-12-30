/**
 * The files whose change makes a build old (MCH-3): the description itself, the lock files of the package managers, and
 * what the description names under `watch`. Pure.
 */
import { ENVIRONMENT_FILE } from './types.ts'

/** By their name, in any folder of the repository. */
export const LOCK_FILES: ReadonlySet<string> = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'deno.lock',
  'poetry.lock', 'uv.lock', 'pipfile.lock', 'pdm.lock', 'pylock.toml', 'requirements.txt', 'conda-lock.yml',
  'gemfile.lock', 'composer.lock', 'cargo.lock', 'go.sum', 'mix.lock', 'pubspec.lock',
  'gradle.lockfile', 'packages.lock.json', 'package.resolved', 'podfile.lock', 'paket.lock',
])

const base = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** Whether `path` is one of the files that describe an environment of `folder` ('' is the top of the repository). */
export function isDescriptionFile(path: string, folder: string): boolean {
  const inside = folder ? (path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : null) : path
  if (inside === null) return false
  return inside === ENVIRONMENT_FILE || inside === '.nexgile/environment.yml' || inside === '.devcontainer.json' || inside.startsWith('.devcontainer/')
}

/** A pattern as people write it in lists of files: `*` within a folder, `**` over folders, `?` one character. */
export function matchesPattern(path: string, pattern: string): boolean {
  let source = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!
    if (c === '*' && pattern[i + 1] === '*') {
      if (pattern[i + 2] === '/') {
        source += '(?:[^/]+/)*'
        i += 2
      } else {
        source += '.*'
        i++
      }
    } else if (c === '*') source += '[^/]*'
    else if (c === '?') source += '[^/]'
    else source += c.replace(/[\\^$.|+()[\]{}]/g, '\\$&')
  }
  return new RegExp(`^${source}$`).test(path)
}

export type ChangeReason = 'description' | 'lock_file' | 'watched'

/** Why a push that changed `paths` asks for a new build of the environment, or null. */
export function reasonToBuild(paths: readonly string[], folder: string, watch: readonly string[]): { reason: ChangeReason; path: string } | null {
  let lock: string | null = null
  let watched: string | null = null
  for (const path of paths) {
    if (isDescriptionFile(path, folder)) return { reason: 'description', path }
    const inside = folder && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path
    // One of a monorepo's top counts for each of its folders; one of a folder beside this one does not
    const above = !folder || path.startsWith(`${folder}/`) || !path.includes('/') || folder.startsWith(`${path.slice(0, path.lastIndexOf('/'))}/`)
    if (above) lock ??= LOCK_FILES.has(base(path).toLowerCase()) ? path : null
    if (watch.some((pattern) => matchesPattern(inside, pattern) || matchesPattern(path, pattern))) watched ??= path
  }
  if (lock) return { reason: 'lock_file', path: lock }
  return watched ? { reason: 'watched', path: watched } : null
}
