/** Which packages, in which versions: the lock files of eleven package managers (`readLockFile`), and what two lists differ in (`differenceOf`). */
import { readBun, readNpm, readPnpm, readYarn } from './node.ts'
import { readCargo, readComposer, readGemfile, readGoMod, readGradleLock, readNuget, readPipfileLock, readPom, readPythonToml, readRequirements } from './other.ts'
import { LOCK_FILE_MAX_CHARS, type LockedFile, type LockedPackage, type PackageEcosystem } from './types.ts'

export * from './types.ts'
export * from './difference.ts'
export { pythonName } from './other.ts'

interface Reader {
  ecosystem: PackageEcosystem
  read: (text: string, manifest?: string) => LockedPackage[]
  /** The file beside it that says what the project itself asks for, where the lock file does not. */
  manifest?: string
}

const READERS: Readonly<Record<string, Reader>> = {
  'package-lock.json': { ecosystem: 'npm', read: readNpm, manifest: 'package.json' },
  'npm-shrinkwrap.json': { ecosystem: 'npm', read: readNpm, manifest: 'package.json' },
  'pnpm-lock.yaml': { ecosystem: 'npm', read: readPnpm },
  'yarn.lock': { ecosystem: 'npm', read: readYarn, manifest: 'package.json' },
  'bun.lock': { ecosystem: 'npm', read: readBun },
  'poetry.lock': { ecosystem: 'PyPI', read: readPythonToml, manifest: 'pyproject.toml' },
  'pdm.lock': { ecosystem: 'PyPI', read: readPythonToml, manifest: 'pyproject.toml' },
  'uv.lock': { ecosystem: 'PyPI', read: readPythonToml },
  'pylock.toml': { ecosystem: 'PyPI', read: readPythonToml, manifest: 'pyproject.toml' },
  'pipfile.lock': { ecosystem: 'PyPI', read: readPipfileLock, manifest: 'Pipfile' },
  'gradle.lockfile': { ecosystem: 'Maven', read: readGradleLock },
  'pom.xml': { ecosystem: 'Maven', read: readPom },
  'packages.lock.json': { ecosystem: 'NuGet', read: readNuget },
  'go.mod': { ecosystem: 'Go', read: readGoMod },
  'cargo.lock': { ecosystem: 'crates.io', read: readCargo },
  'composer.lock': { ecosystem: 'Packagist', read: readComposer, manifest: 'composer.json' },
  'gemfile.lock': { ecosystem: 'RubyGems', read: readGemfile },
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).toLowerCase()
/** `requirements.txt`, `requirements-dev.txt`, `dev-requirements.txt`, `requirements/base.txt`. */
const isRequirements = (path: string): boolean => /(?:^|\/)(?:[\w.-]*requirements[\w.-]*\.txt|requirements\/[\w.-]+\.txt)$/i.test(path)
const readerOf = (path: string): Reader | null => READERS[nameOf(path)] ?? (isRequirements(path) ? { ecosystem: 'PyPI', read: readRequirements } : null)

/** Whether `readLockFile` reads a file of this name. */
export const isLockFile = (path: string): boolean => readerOf(path) !== null

/** The path of the file beside `path` whose text `readLockFile` takes as well; null when it needs none. */
export function manifestOf(path: string): string | null {
  const manifest = readerOf(path)?.manifest
  return manifest === undefined ? null : `${path.slice(0, path.lastIndexOf('/') + 1)}${manifest}`
}

/** The packages of one file; null for a file that is none of them, is too large, or cannot be read. */
export function readLockFile(path: string, text: string, manifest?: string): LockedFile | null {
  const reader = readerOf(path)
  if (!reader || text.length > LOCK_FILE_MAX_CHARS) return null
  try {
    return { path, ecosystem: reader.ecosystem, packages: reader.read(text.replace(/^\uFEFF/, ''), manifest) }
  } catch {
    return null
  }
}
