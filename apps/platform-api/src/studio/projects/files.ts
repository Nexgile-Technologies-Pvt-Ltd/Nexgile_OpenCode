/**
 * The files of a package as Studio's projects take them (STU-2): what a person may send, in which sizes, and a sentence for each file
 * that is refused.
 */
import { STUDIO_PROJECT_LIMITS as L, type StudioFileInput, type StudioFileProblem } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'

export interface PackageFile {
  path: string
  content: string
  sha256: string
  sizeBytes: number
}

export function packageFile(path: string, content: string): PackageFile {
  return { path, content, sha256: new Bun.CryptoHasher('sha256').update(content).digest('hex'), sizeBytes: Buffer.byteLength(content) }
}

/** 400 with every file that is wrong, so that a person repairs all of them at once. */
export function refuseFiles(problems: readonly StudioFileProblem[]): void {
  if (problems.length > 0) throw new ApiError('validation_failed', problems[0]!.message, { details: { reason: 'files', files: problems.slice(0, 100), total: problems.length } })
}

const LIMIT_NAMES = { projects: 'studio_projects_per_org', versions: 'studio_versions_per_project', storedBytes: 'studio_stored_bytes', files: 'studio_files_per_package', packageBytes: 'studio_package_bytes' } as const

export function refuseLimit(limit: keyof typeof LIMIT_NAMES, message: string): never {
  throw new ApiError('limit_reached', message, { details: { limit: LIMIT_NAMES[limit], max: L[limit] } })
}

/** Two paths that a computer of somebody else would take for one file. */
export const samePlace = (path: string): string => path.normalize('NFC').toLowerCase()

function pathProblem(path: string): string | null {
  if (path.length > L.path) return `The path is longer than ${L.path} characters.`
  if (!path.isWellFormed() || /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(path)) return 'The path has a character that no file name can have.'
  if (path.includes('\\')) return 'Write "/" between folders, not "\\".'
  if (path.startsWith('/') || /^[a-z]:/i.test(path)) return 'The path has to begin inside the package, such as "agents/invoice-checker.yaml".'
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..')) return 'The path must not have empty parts, "." or "..".'
  return null
}

function contentProblem(content: string): Omit<StudioFileProblem, 'file'> | null {
  if (!content.isWellFormed()) return { code: 'not_text', message: 'This is not a text in UTF-8.' }
  const nul = content.indexOf('\0')
  if (nul >= 0) return { code: 'not_text', message: 'This is not a text: it has a NUL character.', line: content.slice(0, nul).split('\n').length }
  if (Buffer.byteLength(content) > L.fileBytes) return { code: 'too_large', message: `A file can have at most ${L.fileBytes / 1024 / 1024} MB.` }
  return null
}

/** What was sent, checked file by file. The size of the whole package is checked once it is put together (`checkPackage`). */
export function readSent(files: readonly StudioFileInput[], deleted: readonly string[]): { files: PackageFile[]; deleted: string[] } {
  const problems: StudioFileProblem[] = []
  const seen = new Set<string>()
  for (const path of [...files.map((file) => file.path), ...deleted]) {
    const message = pathProblem(path)
    if (message) problems.push({ file: path.toWellFormed(), code: 'path', message })
    else if (seen.has(path)) problems.push({ file: path, code: 'twice', message: 'This file was sent twice in one change.' })
    seen.add(path)
  }
  for (const { path, content } of files) {
    const problem = contentProblem(content)
    if (problem) problems.push({ file: path.toWellFormed(), ...problem })
  }
  refuseFiles(problems)
  return { files: files.map((file) => packageFile(file.path, file.content)), deleted: [...deleted] }
}

/** The package that a save would make: its number of files, its size, and no two paths that differ only in capital letters. */
export function checkPackage(files: ReadonlyMap<string, { sizeBytes: number }>): { count: number; sizeBytes: number } {
  if (files.size > L.files) refuseLimit('files', `A package can have at most ${L.files} files.`)
  let sizeBytes = 0
  const places = new Map<string, string>()
  const problems: StudioFileProblem[] = []
  for (const [path, file] of files) {
    sizeBytes += file.sizeBytes
    const other = places.get(samePlace(path))
    if (other !== undefined) problems.push({ file: path, code: 'same_name', message: `"${other}" differs only in capital letters. On many computers both are the same file.` })
    places.set(samePlace(path), path)
  }
  refuseFiles(problems)
  if (sizeBytes > L.packageBytes) refuseLimit('packageBytes', `A package can have at most ${L.packageBytes / 1024 / 1024} MB.`)
  return { count: files.size, sizeBytes }
}
