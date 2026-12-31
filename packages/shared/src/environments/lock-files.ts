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

/** What a pattern is made of. `folder`: any number of whole folders (two stars and a slash), `all`: anything, `part`: anything within a folder. */
type Token = string | { any: 'one' | 'part' | 'all' | 'folder' }

function tokensOf(pattern: string): Token[] {
  const out: Token[] = []
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!
    if (c === '?') out.push({ any: 'one' })
    else if (c !== '*') out.push(c)
    else if (pattern[i + 1] !== '*') out.push({ any: 'part' })
    else if (pattern[i + 2] === '/') {
      out.push({ any: 'folder' })
      i += 2
    } else {
      out.push({ any: 'all' })
      i++
    }
  }
  return out
}

/** Places of `*` in one pattern: whoever writes the description decides how much work each file of a push is. */
export const PATTERN_STARS = 8
export const starsOf = (pattern: string): number => pattern.replace(/\*\*/g, '*').split('*').length - 1

/**
 * A pattern as people write it in lists of files: `*` within a folder, `**` over folders, `?` one character. Goes through the path once with every
 * place of the pattern that it may stand at, because a regular expression made of a pattern can take minutes for one path.
 */
export function matchesPattern(path: string, pattern: string): boolean {
  const tokens = tokensOf(pattern)
  // A place is twice the number of its token; one more inside of a folder that two stars go over
  const reach = (places: Set<number>, at: number): void => {
    for (let i = at; !places.has(i); i += 2) {
      places.add(i)
      const token = tokens[i / 2]
      if (typeof token !== 'object' || token.any === 'one') return
    }
  }
  let places = new Set<number>()
  reach(places, 0)
  for (const c of path) {
    const next = new Set<number>()
    for (const place of places) {
      const token = tokens[place >> 1]
      if (token === undefined) continue
      if (typeof token === 'string') {
        if (token === c) reach(next, place + 2)
      } else if (token.any === 'all') reach(next, place)
      else if (token.any === 'folder') {
        if (c !== '/') next.add(place | 1)
        else if (place & 1) reach(next, place - 1)
      } else if (c !== '/') reach(next, token.any === 'one' ? place + 2 : place)
    }
    if (next.size === 0) return false
    places = next
  }
  return places.has(tokens.length * 2)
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
    if (watched === null && watch.some((pattern) => matchesPattern(inside, pattern) || (inside !== path && matchesPattern(path, pattern)))) watched = path
  }
  if (lock) return { reason: 'lock_file', path: lock }
  return watched ? { reason: 'watched', path: watched } : null
}
