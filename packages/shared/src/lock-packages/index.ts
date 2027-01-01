/**
 * Which packages, in which versions: the lock files of eleven package managers (`readLockFile`), and what two lists differ in (`differenceOf`).
 *
 * `packageFilesOf` says which files of a repository tell its packages, also where a project has no lock file; `readPackageFile` reads one of them and
 * says why it cannot, and `throughOf` through which package of the project another one came (SCN-4).
 */
import { readBun, readNpm, readPackageJson, readPnpm, readYarn } from './node.ts'
import {
  isCompiledRequirements, isWholeGoMod, namedInRequirements, readCargo, readCargoToml, readComposer, readComposerJson, readDotnetProject, readGemfile, readGemWishes, readGoMod, readGradleBuild, readGradleLock, readMavenBom, readMavenLockfile,
  readNuget, readPackagesConfig, readPipfile, readPipfileLock, readPom, readPyproject, readPythonToml, readRequirements, readVersionCatalogue,
} from './other.ts'
import { LOCK_FILE_MAX_CHARS, packageId, type LockedFile, type LockedPackage, type LockProblem, type NamedPackage, type PackageEcosystem } from './types.ts'

export * from './types.ts'
export * from './difference.ts'
export { pythonName } from './other.ts'

interface Reader {
  ecosystem: PackageEcosystem
  /** `beside`: the texts of the other files that it needs (`manifest`, `beside`). */
  read: (text: string, beside: readonly string[]) => LockedPackage[]
  /** The file beside it that says what the project itself asks for, where the lock file does not. */
  manifest?: string
  /** What it names without an exact version. */
  named?: (text: string, beside: readonly string[]) => NamedPackage[]
  /** Everything that is installed stands in it; without this it does. */
  isWhole?: (text: string) => boolean
}

const first = (read: (text: string, manifest?: string) => LockedPackage[]): Reader['read'] => (text, beside) => read(text, beside[0])
const never = () => false

const READERS: Readonly<Record<string, Reader>> = {
  'package-lock.json': { ecosystem: 'npm', read: readNpm, manifest: 'package.json' },
  'npm-shrinkwrap.json': { ecosystem: 'npm', read: readNpm, manifest: 'package.json' },
  'pnpm-lock.yaml': { ecosystem: 'npm', read: readPnpm },
  'yarn.lock': { ecosystem: 'npm', read: readYarn, manifest: 'package.json' },
  'bun.lock': { ecosystem: 'npm', read: readBun },
  'poetry.lock': { ecosystem: 'PyPI', read: first(readPythonToml), manifest: 'pyproject.toml' },
  'pdm.lock': { ecosystem: 'PyPI', read: first(readPythonToml), manifest: 'pyproject.toml' },
  'uv.lock': { ecosystem: 'PyPI', read: first(readPythonToml) },
  'pylock.toml': { ecosystem: 'PyPI', read: first(readPythonToml), manifest: 'pyproject.toml' },
  'pipfile.lock': { ecosystem: 'PyPI', read: first(readPipfileLock), manifest: 'Pipfile' },
  'gradle.lockfile': { ecosystem: 'Maven', read: readGradleLock },
  'pom.xml': { ecosystem: 'Maven', read: (text, beside) => readPom(text, beside).packages, named: (text, beside) => readPom(text, beside).named, isWhole: never },
  'packages.lock.json': { ecosystem: 'NuGet', read: readNuget },
  'packages.config': { ecosystem: 'NuGet', read: readPackagesConfig },
  'go.mod': { ecosystem: 'Go', read: readGoMod, isWhole: isWholeGoMod },
  'cargo.lock': { ecosystem: 'crates.io', read: readCargo },
  'composer.lock': { ecosystem: 'Packagist', read: first(readComposer), manifest: 'composer.json' },
  'gemfile.lock': { ecosystem: 'RubyGems', read: readGemfile },
  'gems.locked': { ecosystem: 'RubyGems', read: readGemfile },
}

/** Files that only say what a project asks for. They count where it has no lock file. */
const only = (ecosystem: PackageEcosystem, named: (text: string) => NamedPackage[]): Reader => ({ ecosystem, read: () => [], named, isWhole: never })
const both = (ecosystem: PackageEcosystem, read: (text: string, beside: readonly string[]) => { packages: LockedPackage[]; named: NamedPackage[] }): Reader =>
  ({ ecosystem, read: (text, beside) => read(text, beside).packages, named: (text, beside) => read(text, beside).named, isWhole: never })
const WISHES: Readonly<Record<string, Reader>> = {
  'package.json': only('npm', readPackageJson),
  'pyproject.toml': only('PyPI', readPyproject),
  pipfile: only('PyPI', readPipfile),
  'cargo.toml': only('crates.io', readCargoToml),
  'composer.json': only('Packagist', readComposerJson),
  gemfile: only('RubyGems', readGemWishes),
  'gems.rb': only('RubyGems', readGemWishes),
  'build.gradle': both('Maven', readGradleBuild),
  'build.gradle.kts': both('Maven', readGradleBuild),
  'libs.versions.toml': both('Maven', readVersionCatalogue),
}
const DOTNET = both('NuGet', readDotnetProject)
/** Lists that a tool wrote beside a project of Maven or Gradle, which have no lock file of their own or seldom one. The project's own files count as well: a `bom.json` leaves out what is only for its tests. */
const LISTS: Readonly<Record<string, Reader>> = {
  'lockfile.json': { ecosystem: 'Maven', read: readMavenLockfile },
  'bom.json': { ecosystem: 'Maven', read: readMavenBom },
}

const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1)
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).toLowerCase()
/** `requirements.txt`, `requirements-dev.txt`, `dev-requirements.txt`, `requirements/base.txt`. */
const isRequirements = (path: string): boolean => /(?:^|\/)(?:[\w.-]*requirements[\w.-]*\.txt|requirements\/[\w.-]+\.txt)$/i.test(path)
const REQUIREMENTS: Reader = { ecosystem: 'PyPI', read: readRequirements, named: namedInRequirements, isWhole: isCompiledRequirements }
/** `pylock.dev.toml`, `buildscript-gradle.lockfile`, and one file for each configuration as older versions of Gradle wrote them. */
const isGradleLock = (path: string): boolean => /(?:^|\/)(?:buildscript-gradle|settings-gradle)\.lockfile$|(?:^|\/)gradle\/dependency-locks\/[^/]+\.lockfile$/i.test(path)
const readerOf = (path: string): Reader | null => {
  const known = READERS[nameOf(path)]
  if (known) return known
  if (isRequirements(path)) return REQUIREMENTS
  if (/^pylock\.[\w-]+\.toml$/.test(nameOf(path))) return READERS['pylock.toml']!
  return isGradleLock(path) ? READERS['gradle.lockfile']! : null
}
const isDotnetProject = (path: string): boolean => /\.(?:cs|fs|vb)proj$/.test(nameOf(path))
const anyReaderOf = (path: string): Reader | null => readerOf(path) ?? WISHES[nameOf(path)] ?? LISTS[nameOf(path)] ?? (isDotnetProject(path) ? DOTNET : null)

/** Whether `readLockFile` reads a file of this name. */
export const isLockFile = (path: string): boolean => readerOf(path) !== null

/** The path of the file beside `path` whose text `readLockFile` takes as well; null when it needs none. */
export function manifestOf(path: string): string | null {
  const manifest = readerOf(path)?.manifest
  return manifest === undefined ? null : `${folderOf(path)}${manifest}`
}

/** The packages of one file; null for a file that is none of them, is too large, or cannot be read. */
export function readLockFile(path: string, text: string, manifest?: string): LockedFile | null {
  const read = isLockFile(path) ? readPackageFile(path, text, manifest === undefined ? [] : [manifest]) : null
  return read && 'packages' in read ? read : null
}

/** The system whose packages a file tells. */
export const ecosystemOfFile = (path: string): PackageEcosystem => anyReaderOf(path)?.ecosystem ?? (/\.props$/i.test(path) ? 'NuGet' : 'npm')

/** The packages of one of the files that `packageFilesOf` found, or why they are not known. `beside`: the texts of its `beside`, those that are there. */
export function readPackageFile(path: string, text: string, beside: readonly string[] = []): LockedFile | { problem: LockProblem } {
  const reader = anyReaderOf(path)
  if (!reader) return { problem: 'not_readable' }
  if (text.length > LOCK_FILE_MAX_CHARS) return { problem: 'too_large' }
  if (text.slice(0, 8_000).includes('\0')) return { problem: 'binary' }
  // Left by a merge that nobody finished: half of it would be read twice
  if (/^<{7}(?: |$)/m.test(text) && /^>{7}(?: |$)/m.test(text)) return { problem: 'conflict' }
  const clean = text.replace(/^\uFEFF/, '')
  try {
    const packages = reader.read(clean, beside)
    const there = new Set(packages.map((p) => p.name))
    const named = new Map((reader.named?.(clean, beside) ?? []).flatMap((p) => (there.has(p.name) || p.name.length > 300 ? [] : [[p.name, { ...p, asks: p.asks.slice(0, 200) }]])))
    return { path, ecosystem: reader.ecosystem, packages, named: [...named.values()], isWhole: reader.isWhole?.(clean) ?? true }
  } catch {
    return { problem: 'not_readable' }
  }
}

/** A file that tells packages of a repository. */
export interface PackageFile {
  path: string
  /** Other files whose texts `readPackageFile` takes as well, where they are there. */
  beside: string[]
}

/** Folders with the code of others, whose lock files say nothing about this project. */
const OTHERS_CODE = /(?:^|\/)(?:node_modules|bower_components|vendor|site-packages|\.venv|venv|\.yarn|\.git)\//i
/** Whether a file can tell packages of this repository, by its path alone. */
export const mayTellPackages = (path: string): boolean => !OTHERS_CODE.test(path) && (anyReaderOf(path) !== null || /^(?:bun\.lockb|directory\.packages\.props)$/.test(nameOf(path)))
/** Files beside one file that are read at most: the parts of a large project. */
const BESIDE_AT_MOST = 200

/**
 * Which files of a repository tell its packages: every lock file, and what a project asks for where it has none. `unread`: files that are there and
 * that nothing can read (`bun.lockb` without a `bun.lock`).
 */
export function packageFilesOf(paths: readonly string[]): { files: PackageFile[]; unread: Array<{ path: string; problem: LockProblem }> } {
  const own = paths.filter(mayTellPackages)
  /** The folders in which a file of these names lies, in small letters. */
  const byName = Map.groupBy(own, nameOf)
  const foldersOf = (...names: string[]) => new Set(names.flatMap((name) => (byName.get(name) ?? []).map(folderOf)))
  const locks = {
    npm: foldersOf('package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'),
    python: new Set([...foldersOf('poetry.lock', 'pdm.lock', 'uv.lock', 'pylock.toml', 'pipfile.lock'), ...own.filter((path) => isRequirements(path) || /^pylock\./.test(nameOf(path))).flatMap((path) => [folderOf(path), folderOf(path).replace(/requirements\/$/i, '')])]),
    cargo: foldersOf('cargo.lock'),
    gradle: new Set(own.filter((path) => readerOf(path)?.read === readGradleLock).map((path) => folderOf(path).replace(/gradle\/dependency-locks\/$/i, ''))),
    bom: new Set([...foldersOf('bom.json')].filter((folder) => foldersOf('pom.xml', 'build.gradle', 'build.gradle.kts').has(folder))),
    lockfileJson: new Set([...foldersOf('lockfile.json')].filter((folder) => foldersOf('pom.xml').has(folder))),
  }
  const isIn = (folders: ReadonlySet<string>, path: string) => folders.has(folderOf(path))
  /** There, or in a folder above: one lock file for all parts of a project. */
  const isBelow = (folders: ReadonlySet<string>, path: string) => {
    for (let folder = folderOf(path); ; folder = folder.slice(0, folder.lastIndexOf('/', folder.length - 2) + 1)) {
      if (folders.has(folder)) return true
      if (folder === '') return false
    }
  }
  const counts = (path: string): boolean => {
    switch (nameOf(path)) {
      case 'package-lock.json': return !foldersOf('npm-shrinkwrap.json').has(folderOf(path))
      case 'package.json': return !isBelow(locks.npm, path)
      case 'pyproject.toml': case 'pipfile': return !isBelow(locks.python, path)
      case 'cargo.toml': return !isBelow(locks.cargo, path)
      case 'composer.json': return !isIn(foldersOf('composer.lock'), path)
      case 'gemfile': return !isIn(foldersOf('gemfile.lock'), path)
      case 'gems.rb': return !isIn(foldersOf('gems.locked'), path)
      case 'pom.xml': return !isIn(locks.lockfileJson, path)
      case 'build.gradle': case 'build.gradle.kts': return !isIn(locks.gradle, path)
      // It lies in the folder `gradle/` of the project
      case 'libs.versions.toml': return ![...locks.gradle].some((folder) => folder.startsWith(folderOf(path).replace(/gradle\/$/i, '')))
      case 'lockfile.json': return isIn(locks.lockfileJson, path)
      case 'bom.json': return isIn(locks.bom, path)
      case 'bun.lockb': case 'directory.packages.props': return false
      default: return !isDotnetProject(path) || !['packages.lock.json', 'packages.config'].some((name) => isIn(foldersOf(name), path))
    }
  }
  const named = (...names: string[]) => names.flatMap((name) => byName.get(name) ?? [])
  const besideOf = (path: string): string[] => {
    const [name, folder] = [nameOf(path), folderOf(path)]
    if (name === 'yarn.lock') return named('package.json').filter((one) => one.startsWith(folder))
    if (name === 'pom.xml' || name === 'bom.json') return named('pom.xml').filter((one) => one !== path)
    if (readerOf(path)?.read === readGradleLock) {
      const root = folder.replace(/gradle\/dependency-locks\/$/i, '')
      return [...named('build.gradle', 'build.gradle.kts').filter((one) => folderOf(one) === root), ...named('libs.versions.toml').filter((one) => root.startsWith(folderOf(one).replace(/gradle\/$/i, '')))]
    }
    if (isDotnetProject(path)) return named('directory.packages.props').filter((one) => path.startsWith(folderOf(one)))
    const manifest = manifestOf(path)
    return manifest === null ? [] : own.filter((one) => one === manifest)
  }
  const files = own.filter(counts).map((path) => ({ path, beside: besideOf(path).sort(byDepth).slice(0, BESIDE_AT_MOST) })).sort((a, b) => byDepth(a.path, b.path))
  const unread = named('bun.lockb').filter((path) => !foldersOf('bun.lock').has(folderOf(path))).map((path) => ({ path, problem: 'binary' as const }))
  return { files, unread }
}
const byDepth = (a: string, b: string): number => a.split('/').length - b.split('/').length || (a < b ? -1 : a > b ? 1 : 0)

/** Whether the text of a file needs its `beside` at all: only some forms of a file leave out what the project itself asks for. */
export function needsBeside(path: string, text: string): boolean {
  const name = nameOf(path)
  if (name === 'yarn.lock') return !/^__metadata:/m.test(text)
  if (name === 'package-lock.json' || name === 'npm-shrinkwrap.json') return !/^\s*"packages"\s*:/m.test(text)
  return true
}

/** Packages that are named at most for one: more help nobody. */
export const THROUGH_AT_MOST = 5
/**
 * For each package that the project does not ask for itself: the packages of the project that brought it, the nearest first. Null where the file does
 * not say who needs whom.
 */
export function throughOf(packages: readonly LockedPackage[]): Map<string, string[]> | null {
  const direct = packages.filter((p) => p.isDirect)
  if (direct.length === 0 || packages.every((p) => p.needs.length === 0)) return null
  const byId = new Map(packages.map((p) => [packageId(p), p]))
  const found = new Map<string, string[]>()
  // The nearest of all at once: whoever has as many as are named passes on nothing further, because what it needs reached those as well
  let round = direct.map((p) => ({ at: p, from: p.name }))
  const isKnown = new Set(round.map(({ at, from }) => `${packageId(at)}\n${from}`))
  while (round.length > 0) {
    const next: typeof round = []
    for (const { at, from } of round) {
      for (const id of at.needs) {
        const there = found.get(id) ?? []
        const needed = byId.get(id)
        if (!needed || there.length >= THROUGH_AT_MOST || isKnown.has(`${id}\n${from}`)) continue
        isKnown.add(`${id}\n${from}`)
        found.set(id, [...there, from])
        next.push({ at: needed, from })
      }
    }
    round = next
  }
  return found
}
