/**
 * The digest of a package: one short text that stands for every byte of every file, however the files travel.
 *
 * It is the SHA-256 of a list with one line for each file, in the order of the bytes of the paths:
 *
 *   <SHA-256 of the file> <number of bytes> <path>\n
 *
 * The notes of people (`notes/`) are not in it: no release has them, so writing one gives no other digest (FLW-8).
 */
import { pathProblem, samePaths, type FileProblem, type PackageFiles } from '../files/index.ts'
import { idProblemOf, isNotePath, PACKAGE_LIMITS, partOfPath, withoutNotes } from '../schema/index.ts'
import { bytesOf, compareBytes, sha256 } from './bytes.ts'

/**
 * What is wrong with the path of a file in a release, or null. An id has only small letters a to z, digits and hyphens. The file of a
 * skill can have an umlaut, and then in one form only: macOS and Linux write it with different bytes.
 */
export function releasePathProblem(path: string): string | null {
  const problem = pathProblem(path)
  if (problem) return problem
  const { part, id } = partOfPath(path) ?? {}
  return part === undefined || id === undefined ? null : idProblemOf(part, id)
}

/** What makes these files no package that can be packed: too many, too large, or a path that is not the same everywhere. */
export function releaseProblems(files: PackageFiles): FileProblem[] {
  const problem = (file: string, code: FileProblem['code'], message: string): FileProblem => ({ file, path: [], code, message })
  if (files.size === 0) return [problem('', 'missing', 'There are no files here.')]
  if (files.size > PACKAGE_LIMITS.files) return [problem('', 'too_large', `A package has at most ${PACKAGE_LIMITS.files} files. Here are ${files.size}.`)]
  const problems: FileProblem[] = []
  let bytes = 0
  for (const [path, { length }] of files) {
    bytes += length
    const wrong = releasePathProblem(path)
    if (wrong) problems.push(problem(path, 'wrong_value', wrong))
    if (length > PACKAGE_LIMITS.fileBytes) problems.push(problem(path, 'too_large', `A file has at most ${PACKAGE_LIMITS.fileBytes} bytes (1 MB). This one has ${length}.`))
  }
  if (bytes > PACKAGE_LIMITS.packageBytes) problems.push(problem('', 'too_large', `A package has at most ${PACKAGE_LIMITS.packageBytes} bytes (20 MB). Here are ${bytes}.`))
  for (const { path, other } of samePaths(files.keys())) problems.push(problem(path, 'wrong_value', `"${other}" is there as well. The two are one file on Windows and macOS.`))
  return problems
}

/** The files in the one order that a file of ours has: by the bytes of their paths. */
export const inOrder = (files: PackageFiles): [string, Uint8Array][] =>
  [...files].map((entry) => ({ entry, key: bytesOf(entry[0]) })).sort((a, b) => compareBytes(a.key, b.key)).map(({ entry }) => entry)

export type DigestResult = { ok: true; digest: string; list: string } | { ok: false; problems: FileProblem[] }

const listOf = (lines: ReadonlyArray<readonly [path: string, bytes: number, sha256: string]>): string => lines.map(([path, bytes, sum]) => `${sum} ${bytes} ${path}\n`).join('')

/** The digest, and the list that was hashed for it. It does not look into the files: a package with a mistake has a digest too. */
export async function digestPackage(all: PackageFiles): Promise<DigestResult> {
  const files = withoutNotes(all)
  const problems = releaseProblems(files)
  if (problems.length > 0) return { ok: false, problems }
  const list = listOf(await Promise.all(inOrder(files).map(async ([path, bytes]) => [path, bytes.length, await sha256(bytes)] as const)))
  return { ok: true, digest: await sha256(bytesOf(list)), list }
}

/** The same digest for somebody who knows the size and the SHA-256 of each file, and has not the files at hand. It checks nothing. */
export function digestOfSums(files: ReadonlyArray<{ path: string; bytes: number; sha256: string }>): Promise<string> {
  const sorted = files.filter(({ path }) => !isNotePath(path)).map((file) => ({ file, key: bytesOf(file.path) })).sort((a, b) => compareBytes(a.key, b.key))
  return sha256(bytesOf(listOf(sorted.map(({ file: { path, bytes, sha256: sum } }) => [path, bytes, sum]))))
}
