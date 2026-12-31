/**
 * What a repository holds that a search for weaknesses begins with (SCN-2): how much code there is and in which languages, where something comes
 * in, and which places are dangerous. A program makes it, not a model, so it costs nothing, is the same each time, and says beforehand how much
 * there is to read. The runner makes it from a checkout (packages/server-core, `security:surveyRepository`); the platform cuts the work into parts by it.
 *
 * It never leaves anything out in silence: `leftOut` says what is not code of the team (copied libraries, generated files, tests), and `more` how
 * many files with something in them did not fit.
 */
import type { PathVerdict } from '../../codebase-index/file-rules.ts'
import { fileExtension } from '../../codebase-index/symbols.ts'
import { fileTypeOf } from '../../codebase-index/file-types.ts'
import { RepositoryRules, type RuleFile } from '../../codebase-index/repository-rules.ts'
import { isTestPath } from '../../codebase-index/worth-documenting.ts'
import type { WeaknessKind } from '../weakness-kinds.ts'
import { dangerousPlaces } from './dangerous.ts'
import { surveyLanguageOf } from './languages.ts'
import { Mentions } from './mentions.ts'
import { waysIn, type WayKind } from './ways-in.ts'

export const SURVEY_LIMITS = {
  /** Files with something in them that the survey names. */
  files: 6_000,
  /** Of all of these files together as JSON: the answer goes over a connection that carries other things too. */
  answerChars: 3_000_000,
  /** Ways in, and dangerous places, of one file. */
  waysOfFile: 80,
  dangersOfFile: 120,
  /** A larger file is no code that people write. */
  fileBytes: 1024 * 1024,
  /** Bytes of code that are read for it, the smaller files first. */
  readBytes: 300 * 1024 * 1024,
  changed: 5_000,
  folders: 400,
  notesChars: 20_000,
  examples: 5,
} as const

/** What the team tells the search, in the repository. */
export const NOTES_FILES = ['SECURITY-REVIEW.md', '.github/SECURITY-REVIEW.md', 'docs/SECURITY-REVIEW.md'] as const

export interface SurveyedFile {
  path: string
  lines: number
  bytes: number
  /** `[line, how, name]` */
  ways: Array<[line: number, how: WayKind, name: string]>
  /** The lines of each kind of dangerous place. */
  dangers: Partial<Record<WeaknessKind, number[]>>
}

export const LEFT_OUT = ['library', 'generated', 'test', 'ignored', 'too_large', 'not_read'] as const
export type LeftOutWhy = (typeof LEFT_OUT)[number]

export interface RepositorySurvey {
  commit: string
  /** The code of the team: what a search may read. */
  code: { files: number; bytes: number; lines: number }
  languages: Array<{ language: string; files: number; bytes: number }>
  /** Folders with their code, the largest first. */
  folders: Array<{ path: string; files: number; bytes: number }>
  /** Files with a way in or a dangerous place, and those that changed since `since`. */
  files: SurveyedFile[]
  /** Such files that did not fit. */
  more: number
  leftOut: Array<{ why: LeftOutWhy; files: number; examples: string[] }>
  notes: { path: string; text: string } | null
  /** What changed since `since`, and which files use that; null: all of the repository was asked for, or the older commit is not there any more. */
  since: { commit: string; changed: string[]; gone: string[]; users: string[]; isAll: boolean } | null
}

export interface SurveySource {
  commit: string
  /** Every file of the commit; `size` in bytes. */
  files: ReadonlyArray<{ path: string; size: number }>
  ruleFiles: readonly RuleFile[]
  /** The text of a file; null for one that is none, or is not there. */
  read(path: string): Promise<string | null>
  /** Files that are other ones than at an older commit, and those that are gone since. */
  since: { commit: string; changed: readonly string[]; gone: readonly string[] } | null
}

const WHY: Partial<Record<PathVerdict, LeftOutWhy>> = { dependency: 'library', generated: 'generated', lock_file: 'generated', ignored: 'ignored', setting: 'ignored', too_large: 'too_large', over_limit: 'not_read' }

const folderAt = (path: string, depth: number): string => {
  const parts = path.split('/').slice(0, -1)
  return parts.slice(0, depth).join('/')
}

/** Whether a search for weaknesses reads a file of this name at all: code, templates and settings, no texts and no pictures. */
function groupOf(path: string): 'code' | 'settings' | null {
  if (surveyLanguageOf(path) !== null) return 'code'
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  if (/^\.env(?:\.|$)/.test(name)) return 'settings'
  const type = fileTypeOf(name, fileExtension(path))
  if (type?.group === 'source') return 'code'
  return type?.group === 'build' || (type?.group === 'data' && /\.(?:ya?ml|json|toml|ini|cfg|conf|config|properties|xml|tfvars)$/.test(name)) ? 'settings' : null
}

/** Settings are read for keys and weak switches only, so a large one is data. */
const SETTINGS_MAX_BYTES = 64 * 1024

/** Whether a file counts as code that agents read, by its name and size alone: for a guess before anybody opened the repository. */
export const isSearchedCode = (path: string, size: number): boolean => size <= SURVEY_LIMITS.fileBytes && groupOf(path) === 'code' && !isTestPath(path)

const score = (file: SurveyedFile): number => {
  const kinds = Object.keys(file.dangers).length
  return (file.ways.length > 0 ? 100 + Math.min(50, file.ways.length) : 0) + kinds * 10
}

export async function surveyRepository(source: SurveySource): Promise<RepositorySurvey> {
  const L = SURVEY_LIMITS
  const rules = new RepositoryRules({ files: source.files.map((f) => f.path), ruleFiles: source.ruleFiles, maxBytes: L.fileBytes })
  const left = new Map<LeftOutWhy, { files: number; examples: string[] }>()
  const leaveOut = (why: LeftOutWhy, path: string): void => {
    const row = left.get(why) ?? { files: 0, examples: [] }
    row.files++
    if (row.examples.length < L.examples) row.examples.push(path)
    left.set(why, row)
  }
  const wanted: Array<{ path: string; size: number; group: 'code' | 'settings' }> = []
  for (const { path, size } of source.files) {
    const group = groupOf(path)
    if (!group) continue
    const { verdict } = rules.verdict(path, size)
    const why = WHY[verdict]
    if (why) leaveOut(why, path)
    else if (isTestPath(path)) leaveOut('test', path)
    else if (group === 'settings' && size > SETTINGS_MAX_BYTES) continue
    else if (size > L.fileBytes) leaveOut('too_large', path)
    else wanted.push({ path, size, group })
  }

  const code = { files: 0, bytes: 0, lines: 0 }
  const languages = new Map<string, { files: number; bytes: number }>()
  const folders = new Map<string, { files: number; bytes: number }>()
  const found: SurveyedFile[] = []
  const isChanged = new Set(source.since?.changed ?? [])
  const mentions = source.since ? new Mentions(wanted.map((f) => f.path)) : null
  let room: number = L.readBytes
  // the smaller ones first, so that a few very large files do not take the room of all others
  const order = wanted.map((_, i) => i).sort((a, b) => wanted[a]!.size - wanted[b]!.size || a - b)
  for (const i of order) {
    const { path, size, group } = wanted[i]!
    if (size > room) {
      leaveOut('not_read', path)
      continue
    }
    room -= size
    const text = await source.read(path)
    if (text === null) {
      if (group === 'code') leaveOut('not_read', path)
      continue
    }
    const lines = text.split(/\r\n|\n|\r/)
    if (group === 'code') {
      code.files++
      code.bytes += size
      code.lines += lines.length
      const language = fileTypeOf(path.slice(path.lastIndexOf('/') + 1).toLowerCase(), fileExtension(path))?.language ?? fileExtension(path)
      const ofLanguage = languages.get(language) ?? { files: 0, bytes: 0 }
      languages.set(language, { files: ofLanguage.files + 1, bytes: ofLanguage.bytes + size })
      const folder = folderAt(path, 3)
      const ofFolder = folders.get(folder) ?? { files: 0, bytes: 0 }
      folders.set(folder, { files: ofFolder.files + 1, bytes: ofFolder.bytes + size })
      mentions?.read(i, lines)
    }
    const language = surveyLanguageOf(path)
    const ways = language && language !== 'page' ? waysIn(lines, language, L.waysOfFile) : []
    const dangers: SurveyedFile['dangers'] = {}
    for (const { line, kind } of dangerousPlaces(lines, language, L.dangersOfFile)) (dangers[kind] ??= []).push(line)
    // what changed is read also when nothing in it is marked: a check may be gone that stood there
    if (ways.length > 0 || Object.keys(dangers).length > 0 || (group === 'code' && isChanged.has(path))) found.push({ path, lines: lines.length, bytes: size, ways: ways.map(({ line, how, name }) => [line, how, name]), dangers })
  }

  let since: RepositorySurvey['since'] = null
  if (source.since && mentions) {
    const isCode = new Set(wanted.map((f) => f.path))
    const changed = source.since.changed.filter((path) => isCode.has(path)).sort()
    since = { commit: source.since.commit, changed: changed.slice(0, L.changed), gone: source.since.gone.slice(0, L.changed), users: mentions.usersOf(changed), isAll: changed.length <= L.changed && source.since.gone.length <= L.changed }
  }
  const near = since ? new Set([...since.changed, ...since.users]) : null
  found.sort((a, b) => (near ? Number(near.has(b.path)) - Number(near.has(a.path)) : 0) || score(b) - score(a) || (a.path < b.path ? -1 : 1))

  let chars = 0
  const named = found.slice(0, L.files).filter((file) => (chars += JSON.stringify(file).length) <= L.answerChars)

  const notesPath = NOTES_FILES.find((name) => source.files.some((f) => f.path === name))
  const notes = notesPath ? await source.read(notesPath) : null
  const bySize = <T extends { bytes: number }>(a: T, b: T) => b.bytes - a.bytes
  return {
    commit: source.commit,
    code,
    languages: [...languages].map(([language, of]) => ({ language, ...of })).sort(bySize),
    folders: [...folders].map(([path, of]) => ({ path, ...of })).sort(bySize).slice(0, L.folders),
    files: named,
    more: found.length - named.length,
    leftOut: LEFT_OUT.flatMap((why) => (left.has(why) ? [{ why, ...left.get(why)! }] : [])),
    notes: notesPath && notes ? { path: notesPath, text: notes.slice(0, L.notesChars) } : null,
    since,
  }
}
