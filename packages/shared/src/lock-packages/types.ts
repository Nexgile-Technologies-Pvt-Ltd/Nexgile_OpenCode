/**
 * The packages that the lock files of a repository name, with their versions (MCH-4: what two versions of an environment differ in; SCN-4: which
 * repositories have a package with a weakness). Pure, browser-safe: the caller gives the text of a file, and nothing here is run or fetched.
 */

/** Named as the open database of weaknesses names them (https://ossf.github.io/osv-schema/#affectedpackage-field). */
export const PACKAGE_ECOSYSTEMS = ['npm', 'PyPI', 'Maven', 'NuGet', 'Go', 'crates.io', 'Packagist', 'RubyGems', 'Debian'] as const
export type PackageEcosystem = (typeof PACKAGE_ECOSYSTEMS)[number]

export interface LockedPackage {
  name: string
  version: string
  /** The project itself asks for it, rather than one of its packages. Null: the file does not say. */
  isDirect: boolean | null
  /** Only for the work on the project, not for what runs. */
  isDev: boolean
  /** The packages of the same file that it needs, as `name@version`. */
  needs: string[]
  /** It comes from a repository and not from the registry: the commit, where the file says it. `version` is the number that it had there, or the address where the file says none. */
  git?: { commit: string | null }
}

/** A package that a file names without one exact version. */
export interface NamedPackage {
  name: string
  /** What the file asks for: `^4.17.0`, or an empty text for any. */
  asks: string
  isDev: boolean
}

export interface LockedFile {
  path: string
  ecosystem: PackageEcosystem
  packages: LockedPackage[]
  /** Named without an exact version. */
  named: NamedPackage[]
  /** Everything that is installed stands in it. False: what the project itself asks for, and not what those packages bring with them. */
  isWhole: boolean
}

/** Why the packages of a file are not known. */
export type LockProblem = 'too_large' | 'conflict' | 'binary' | 'not_readable'

export const packageId = (p: Pick<LockedPackage, 'name' | 'version'>): string => `${p.name}@${p.version}`

/** A file larger than this is not read. */
export const LOCK_FILE_MAX_CHARS = 32_000_000

/** Every package once: of two entries for the same version, what either says counts. */
export class PackageList {
  private readonly found = new Map<string, LockedPackage>()

  add(name: string, version: string, more: Partial<Omit<LockedPackage, 'name' | 'version'>> = {}): void {
    if (!isName(name) || !isVersion(version)) return
    const id = `${name}@${version}`
    const there = this.found.get(id)
    if (!there) {
      this.found.set(id, { name, version, isDirect: more.isDirect ?? null, isDev: more.isDev ?? false, needs: [...new Set(more.needs ?? [])], ...(more.git ? { git: more.git } : {}) })
      return
    }
    if (more.isDirect) there.isDirect = true
    else if (more.isDirect === false) there.isDirect ??= false
    there.isDev &&= more.isDev ?? false
    if (more.needs?.length) there.needs = [...new Set([...there.needs, ...more.needs])]
  }

  has(id: string): boolean {
    return this.found.has(id)
  }

  /** With what each one needs, of the packages that are there. `rootsAreDirect`: the file says nothing about the project, so what nobody needs is the project's own wish. */
  all(opts: { rootsAreDirect?: boolean } = {}): LockedPackage[] {
    const packages = [...this.found.values()]
    for (const p of packages) p.needs = p.needs.filter((id) => this.found.has(id) && id !== packageId(p)).sort()
    if (opts.rootsAreDirect) {
      const needed = new Set(packages.flatMap((p) => p.needs))
      for (const p of packages) p.isDirect ??= !needed.has(packageId(p))
    }
    return packages.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : a.version > b.version ? 1 : 0))
  }
}

/** `git+https://…#<commit>`, `github:owner/name#<commit>` and the archive of a commit at a Git host; null for anything else. */
export function gitOf(address: string | null | undefined): { commit: string | null } | null {
  if (!address || address.length > 2_000) return null
  const archive = /^https:\/\/(?:codeload\.github\.com|gitlab\.com|bitbucket\.org|api\.github\.com\/repos)\/.+?\/([0-9a-f]{40})(?:\.(?:tar\.gz|tgz|zip))?$/.exec(address)
  if (archive) return { commit: archive[1]! }
  if (!/^(?:git\+|git:\/\/|git@|github:|gitlab:|bitbucket:|ssh:\/\/git@)|\.git(?:[#?]|$)/.test(address)) return null
  return { commit: /[#@=]([0-9a-f]{40}(?:[0-9a-f]{24})?)$/.exec(address)?.[1] ?? null }
}

const isName = (name: string): boolean => name.length > 0 && name.length <= 300 && !/[\s\0-\x1f\x7f]/.test(name)
const isVersion = (version: string): boolean => version.length > 0 && version.length <= 200 && !/[\s\0-\x1f\x7f]/.test(version)

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
export const objectOf = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {})
export const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)
export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
