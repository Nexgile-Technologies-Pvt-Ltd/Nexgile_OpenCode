/**
 * What a good build holds, for the page that compares two versions (MCH-4): the packages of the lock files that stand in its repositories, and the
 * Debian packages beside those of the image. Names and versions only; a file that cannot be read is left out.
 */
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isLockFile, LOCK_FILE_MAX_CHARS, manifestOf, readLockFile } from '@nexgile/shared/lock-packages'
import { ENVIRONMENT_BUILD_LIMITS as LIMITS, type EnvironmentBuildPackage } from '@nexgile/shared/protocol'

/** Lock files of one repository that are read; those nearest to its top first. */
const FILES = 60

function textOf(checkout: string, path: string): string | null {
  try {
    const at = join(checkout, path)
    // A link could lead to a file of somebody else
    const stat = lstatSync(at)
    return stat.isFile() && stat.size <= LOCK_FILE_MAX_CHARS ? readFileSync(at, 'utf8') : null
  } catch {
    return null
  }
}

/** `files`: the paths that Git keeps in each checkout. */
export async function packagesOf(checkouts: ReadonlyArray<{ path: string; files: readonly string[] }>, debian: ReadonlyArray<{ name: string; version: string; isAsked: boolean }>): Promise<EnvironmentBuildPackage[]> {
  const found = new Map<string, EnvironmentBuildPackage>()
  const add = (ecosystem: string, name: string, version: string, isDirect: boolean) => {
    const key = `${ecosystem} ${name} ${version}`
    const there = found.get(key)
    if (there) there[3] ||= isDirect ? 1 : 0
    else found.set(key, [ecosystem, name, version, isDirect ? 1 : 0])
  }
  for (const p of debian) add('Debian', p.name, p.version, p.isAsked)
  for (const { path, files } of checkouts) {
    const locks = files.filter((file) => isLockFile(file) && !file.includes('node_modules/')).sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : 1)).slice(0, FILES)
    for (const file of locks) {
      const text = textOf(path, file)
      const manifest = manifestOf(file)
      const lock = text === null ? null : readLockFile(file, text, manifest === null ? undefined : (textOf(path, manifest) ?? undefined))
      for (const p of lock?.packages ?? []) add(lock!.ecosystem, p.name, p.version, p.isDirect === true)
      // A large one takes a moment, and the runner answers others meanwhile
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
  }
  const all = [...found.values()].sort((a, b) => b[3] - a[3] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
  let chars = 0
  return all.slice(0, LIMITS.packages).filter(([ecosystem, name, version]) => (chars += ecosystem.length + name.length + version.length + 12) <= LIMITS.packagesChars)
}
