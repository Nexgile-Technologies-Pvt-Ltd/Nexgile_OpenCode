/**
 * The files of a package as Studio's projects take them (STU-2): what a person may send, in which sizes, and a sentence for each file
 * that is refused.
 */
import { areNoBytes, bytesOfWords, isNoText, NOT_A_TEXT, wordsOf } from '@nexgile/agent-spec/files'
import { STUDIO_PROJECT_LIMITS as L, type StudioFileInput, type StudioFileProblem } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { packageReading } from '../reading/index.ts'

export interface PackageFile {
  path: string
  content: string
  sha256: string
  sizeBytes: number
}

/**
 * `sent`: the text of the file, or its bytes as Base64 behind a mark, as a program sends the bytes of any file. The project keeps one way
 * to write them (`wordsOf`), so a text stays a text for people, for the comparison and for the check.
 */
export function packageFile(path: string, sent: string): PackageFile {
  const bytes = bytesOfWords(sent)
  return { path, content: isNoText(sent) ? wordsOf(bytes) : sent, sha256: new Bun.CryptoHasher('sha256').update(bytes).digest('hex'), sizeBytes: bytes.byteLength }
}

/** 400 with every file that is wrong, so that a person repairs all of them at once. */
export function refuseFiles(problems: readonly StudioFileProblem[]): void {
  if (problems.length > 0) throw new ApiError('validation_failed', problems[0]!.message, { details: { reason: 'files', files: problems.slice(0, 100), total: problems.length } })
}

const LIMIT_NAMES = { projects: 'studio_projects_per_org', versions: 'studio_versions_per_project', storedBytes: 'studio_stored_bytes', files: 'studio_files_per_package', packageBytes: 'studio_package_bytes' } as const

export function refuseLimit(limit: keyof typeof LIMIT_NAMES, message: string): never {
  throw new ApiError('limit_reached', message, { details: { limit: LIMIT_NAMES[limit], max: L[limit] } })
}

/** A text that the database would give back as something else, or not at all. */
function noText({ path, content }: StudioFileInput): StudioFileProblem | null {
  if (!path.isWellFormed() || !content.isWellFormed()) return { file: path.toWellFormed(), code: 'not_text', message: 'This is not a text in UTF-8.' }
  if (areNoBytes(content)) return { file: path, code: 'not_text', message: `These are not the bytes of a file: only Base64 can stand behind "${NOT_A_TEXT}".` }
  const nul = content.indexOf('\0')
  return nul < 0 ? null : { file: path, code: 'not_text', message: 'This is not a text: it has a NUL character.', line: content.slice(0, nul).split('\n').length }
}

/**
 * What was sent, read file by file: a file that nobody could read, neither the canvas nor the check of a release, is refused. A half-written
 * file is a draft and no problem. The size of the whole package is checked once it is put together (`checkPackage`).
 */
export async function readSent(files: readonly StudioFileInput[], deleted: readonly string[], areRead = false): Promise<{ files: PackageFile[]; deleted: string[] }> {
  const problems: StudioFileProblem[] = []
  const seen = new Set<string>()
  // A deleted file needs no good name: a project can hold a file that a later version of the format does not know any more.
  for (const path of [...files.map((file) => file.path), ...deleted]) {
    if (seen.has(path)) problems.push({ file: path.toWellFormed(), code: 'twice', message: 'This file was sent twice in one change.' })
    seen.add(path)
  }
  const texts = files.filter((file) => {
    const problem = noText(file)
    if (problem) problems.push(problem)
    return !problem
  })
  for (const { file, line, column, code, message } of areRead ? [] : await packageReading().problems(texts)) {
    problems.push({ file, code: line !== undefined ? 'not_readable' : code === 'too_large' ? 'too_large' : 'path', message, ...(line !== undefined && { line, column }) })
  }
  refuseFiles(problems)
  return { files: files.map((file) => packageFile(file.path, file.content)), deleted: deleted.filter((path) => path.isWellFormed()) }
}

/** The package that a save would make: its number of files and its size. */
export function checkPackage(files: ReadonlyMap<string, { sizeBytes: number }>): { count: number; sizeBytes: number } {
  if (files.size > L.files) refuseLimit('files', `A package can have at most ${L.files} files.`)
  let sizeBytes = 0
  for (const file of files.values()) sizeBytes += file.sizeBytes
  if (sizeBytes > L.packageBytes) refuseLimit('packageBytes', `A package can have at most ${L.packageBytes / 1024 / 1024} MB.`)
  return { count: files.size, sizeBytes }
}
