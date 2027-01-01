/**
 * The words and rules of uploaded code (RPO-17), with no React so the tests read them directly: which files may be picked,
 * what a version is called at first, the sentence of a file that did not become a version, and of a refused call.
 */
import {
  CODE_IMPORT_LIMITS,
  CODE_UPLOAD_FILE_ENDINGS,
  CODE_UPLOAD_LIMITS,
  codeVersionTag,
  type CodeImport,
  type CodeImportFailure,
  type CodeImportVersion,
  type CodeLeftOutReason,
  type SpecProjectRepository,
} from '@nexgile/platform-client'
import { formatBytes, formatNumber } from '../../format'
import { serverNow } from '../../server-clock'
import { codeOf, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** The guide with the commands that write such a file from Subversion, Team Foundation Server and Perforce. */
export const CODE_UPLOAD_GUIDE_URL = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/code-upload.md'

export const uploadsOf = (items: readonly CodeImport[]): CodeImport[] => items.filter((i) => i.kind === 'archive')

/** Of the project's repositories: code that was uploaded, not one of a Git host and not a database. */
export const isUploadedCode = (r: Pick<SpecProjectRepository, 'provider' | 'fullName'>): boolean => r.provider === 'import' && r.fullName.startsWith('upload/')

/** How many files a version has: as in its list, and as Git counts them, a link is one too. */
export const fileCount = (code: Pick<NonNullable<CodeImportVersion['code']>, 'files' | 'links'>): number => code.files + code.links

// ── the picked file ─────────────────────────────────────────────────────────

/** A browser knows the last ending of a name only. */
export const UPLOAD_ACCEPT = '.zip,.tar,.tgz,.gz'

const endingOf = (name: string): string | null => CODE_UPLOAD_FILE_ENDINGS.find((ending) => name.toLowerCase().endsWith(ending)) ?? null

export type UploadPickReason = 'type' | 'empty' | 'size' | 'name'

/** Why a picked file is refused before anything is sent; null for one that may go. */
export function uploadPickProblem(file: { name: string; size: number }): UploadPickReason | null {
  const name = file.name.trim()
  if (!endingOf(name)) return 'type'
  if (file.size === 0) return 'empty'
  if (file.size > CODE_UPLOAD_LIMITS.fileBytes) return 'size'
  return name.length > 255 || /[\p{Cc}/\\]/u.test(name) ? 'name' : null
}

export const UPLOAD_PICK_KEYS: Readonly<Record<UploadPickReason, string>> = {
  type: 'specs.uploads.pick.type',
  empty: 'specs.uploads.pick.empty',
  size: 'specs.uploads.pick.size',
  name: 'specs.uploads.pick.name',
}

/** What the code and its version are called until the person says otherwise: the file's name without its ending. */
export function nameOfFile(fileName: string): string {
  const name = fileName.trim()
  const bare = name.slice(0, name.length - (endingOf(name)?.length ?? 0)).replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim()
  return cutTo(bare || name, CODE_UPLOAD_LIMITS.nameChars)
}

/** Never cuts an emoji in half. */
function cutTo(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
}

/** Today where the person is, as a date field has it. */
export const dayOf = (at: Date): string => `${String(at.getFullYear()).padStart(4, '0')}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`

// ── the form ────────────────────────────────────────────────────────────────

export interface UploadValues {
  /** What the code is called; asked for the first version only. */
  name: string
  named: string
  dated: string
}
export type UploadField = keyof UploadValues | 'file'

/** A name in one line, as the platform takes it. */
function nameFault(value: string, required: string): string | null {
  const text = value.trim()
  if (text === '') return required
  if (text.length > CODE_UPLOAD_LIMITS.nameChars) return 'specs.uploads.form.tooLong'
  return /[\p{Cc}\p{Zl}\p{Zp}]/u.test(text) ? 'specs.uploads.form.oneLine' : null
}

/** What has to change before the file can go, by field. */
export function uploadFaults(values: UploadValues, first: boolean): Partial<Record<keyof UploadValues, string>> {
  const name = first ? nameFault(values.name, 'specs.uploads.form.nameRequired') : null
  const named = nameFault(values.named, 'specs.uploads.form.namedRequired')
  const day = /^\d{4}-\d\d-\d\d$/.test(values.dated) && values.dated >= '1970-01-02' && values.dated <= dayOf(new Date(serverNow())) && Number.isFinite(Date.parse(values.dated))
  return { ...(name ? { name } : {}), ...(named ? { named } : {}), ...(day ? {} : { dated: 'specs.uploads.form.datedInvalid' }) }
}

// ── what became of it ───────────────────────────────────────────────────────

const FAILURE_KEYS: Readonly<Partial<Record<CodeImportFailure, string>>> = {
  not_an_archive: 'specs.uploads.failure.notAnArchive',
  cut_off: 'specs.uploads.failure.cutOff',
  archive_damaged: 'specs.uploads.failure.damaged',
  encrypted: 'specs.uploads.failure.encrypted',
  archive_method: 'specs.uploads.failure.method',
  path_outside: 'specs.uploads.failure.pathOutside',
  link_outside: 'specs.uploads.failure.linkOutside',
  too_compressed: 'specs.uploads.failure.tooCompressed',
  too_many_files: 'specs.uploads.failure.tooManyFiles',
  too_large: 'specs.uploads.failure.tooLarge',
  no_files: 'specs.uploads.failure.noFiles',
  no_space: 'specs.uploads.failure.noSpace',
  too_slow: 'specs.uploads.failure.tooSlow',
  upload_stopped: 'specs.uploads.failure.stopped',
}

export interface UploadWords {
  key: string
  values: Record<string, string>
}

/** Why the newest file is no version. The file of the archive it is about stands under it, as the archive names it. */
export function failureWords(failure: CodeImportFailure | null): UploadWords {
  return {
    key: (failure && FAILURE_KEYS[failure]) ?? 'specs.uploads.failure.failed',
    values: { files: formatNumber(CODE_UPLOAD_LIMITS.files), size: formatBytes(CODE_UPLOAD_LIMITS.unpackedBytes), times: formatNumber(CODE_UPLOAD_LIMITS.growth) },
  }
}

/**
 * What the form says it does: with code nothing was taken of yet, whose first archive was refused, there is no version before
 * to compare with.
 */
export function uploadFormWords(first: boolean, item?: Pick<CodeImport, 'current'>): { title: string; intro: string } {
  if (first) return { title: 'specs.uploads.form.title', intro: 'specs.uploads.form.intro' }
  return item?.current ? { title: 'specs.uploads.form.titleNext', intro: 'specs.uploads.form.introNext' } : { title: 'specs.uploads.form.titleAgain', intro: 'specs.uploads.form.intro' }
}

export const LEFT_OUT_KEYS: Readonly<Record<CodeLeftOutReason, string>> = {
  too_large: 'specs.uploads.leftOut.tooLarge',
  special: 'specs.uploads.leftOut.special',
  name: 'specs.uploads.leftOut.name',
  system: 'specs.uploads.leftOut.system',
}

// ── versions ────────────────────────────────────────────────────────────────

/** Newest first. */
export const readyVersions = (versions: readonly CodeImportVersion[]): CodeImportVersion[] => versions.filter((v) => v.code !== null).sort((a, b) => b.number - a.number)

/**
 * The two versions that are compared: those of the address when both are there and differ, else the two newest. The
 * earlier one comes first whatever the order they were asked in.
 */
export function comparedVersions(ready: readonly CodeImportVersion[], asked: { from: number | null; to: number | null }): { from: CodeImportVersion; to: CodeImportVersion } | null {
  if (ready.length < 2) return null
  const at = (number: number | null) => ready.find((v) => v.number === number)
  const [a, b] = [at(asked.from), at(asked.to)]
  if (a && b && a !== b) return a.number < b.number ? { from: a, to: b } : { from: b, to: a }
  return { from: ready[1]!, to: ready[0]! }
}

/** The number a tag of an upload names; null for another. */
export const versionOfTag = (tag: string): number | null => {
  const number = Number(/^upload-([1-9]\d{0,5})$/.exec(tag)?.[1])
  return Number.isInteger(number) && codeVersionTag(number) === tag ? number : null
}

// ── refusals ────────────────────────────────────────────────────────────────

export function uploadProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'feature_disabled') return { key: 'specs.uploads.errors.off' }
  if (code === 'limit_reached') return { key: 'specs.uploads.errors.limit', values: { max: CODE_IMPORT_LIMITS.perProject, versions: CODE_IMPORT_LIMITS.versions } }
  if (code === 'conflict') {
    const reason = reasonOf(error)
    if (reason === 'import_running') return { key: 'specs.uploads.errors.running' }
    // somebody sent another file, or deleted the import, while this one was on its way
    if (reason === 'not_uploading' || reason === 'upload_gone') return { key: 'specs.uploads.errors.replaced' }
  }
  return specsProblem(error)
}
