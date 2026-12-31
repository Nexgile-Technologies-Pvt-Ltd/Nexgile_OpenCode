/**
 * What a repository holds that a search begins with (SCN-2): how much code there is and in which languages, where something comes
 * in, and which places are to be looked at: dangerous ones, or what one of the other searches looks for (SCN-5, marks.ts). A program makes it, not a model, so it costs nothing, is the same each time, and says beforehand how much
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
import { byWeight, type Coverage, COVERAGE_LIMITS, coverageOf, isCoverageFile } from '../coverage.ts'
import { barrierPlaces, hasPage, otherPageOf, pageKindOf, pagesIn } from './barriers.ts'
import { dangerousPlaces } from './dangerous.ts'
import { endingOf, surveyLanguageOf } from './languages.ts'
import { type Mark, routineOf, type SurveySearch } from './marks.ts'
import { Mentions } from './mentions.ts'
import { slowPlaces } from './slow.ts'
import { emptyTests, TestWords, untestedPlaces } from './untested.ts'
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
  /** Bytes of code that are read for it, the smaller files first; the same again of tests, for the search for missing ones. */
  readBytes: 300 * 1024 * 1024,
  coverageFiles: 40,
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
  /** The lines of each kind of dangerous place, or of what else the search looks for. */
  dangers: Record<string, number[]>
  /** For missing tests: tests that name the file, five at most, and the lines that tests run, of how many. */
  tests?: string[]
  covered?: [covered: number, lines: number]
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
  /** Languages with code of which this search knows no patterns: agents read it, and a program marked nothing in it. A runner of before sends none. */
  unknown?: string[]
  /** For missing tests: files with tests, and what the coverage files of the repository say. */
  tests?: { files: number; coverage: { file: string; percent: number } | null }
}

export interface SurveySource {
  /** What is looked for; left out: weaknesses. */
  search?: SurveySearch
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

/** Whether a search reads a file of this name at all: code, templates and settings, no texts and no pictures. */
function groupOf(path: string, search: SurveySearch = 'weaknesses'): 'code' | 'settings' | null {
  const ending = endingOf(path)
  if (search === 'barriers') return pageKindOf(path, ending) !== null || otherPageOf(ending) !== null ? 'code' : null
  if (surveyLanguageOf(path) !== null) return 'code'
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  if (search !== 'weaknesses') return fileTypeOf(name, fileExtension(path))?.group === 'source' || (search === 'slow_places' && ending === 'sql') ? 'code' : null
  if (/^\.env(?:\.|$)/.test(name)) return 'settings'
  const type = fileTypeOf(name, fileExtension(path))
  if (type?.group === 'source') return 'code'
  return type?.group === 'build' || (type?.group === 'data' && /\.(?:ya?ml|json|toml|ini|cfg|conf|config|properties|xml|tfvars)$/.test(name)) ? 'settings' : null
}

/** Settings are read for keys and weak switches only, so a large one is data. */
const SETTINGS_MAX_BYTES = 64 * 1024

/** Whether a file counts as code that agents read, by its name and size alone: for a guess before anybody opened the repository. */
export const isSearchedCode = (path: string, size: number, search?: SurveySearch): boolean => size <= SURVEY_LIMITS.fileBytes && groupOf(path, search) === 'code' && !isTestPath(path)

const languageName = (path: string): string => fileTypeOf(path.slice(path.lastIndexOf('/') + 1).toLowerCase(), fileExtension(path))?.language ?? fileExtension(path)

/** What was read of the whole repository before its files are marked. */
export interface SurveyContext {
  tests: TestWords
  coverage: Coverage | null
}
const NOTHING_KNOWN: SurveyContext = { tests: new TestWords(), coverage: null }

/** What this search marks in a file: the ways in and the places. Also used for a guess of the cost, on some files of a repository. */
export function markedIn(search: SurveySearch, path: string, text: string, lines: readonly string[], known: SurveyContext = NOTHING_KNOWN): Pick<SurveyedFile, 'ways' | 'dangers'> {
  const L = SURVEY_LIMITS
  const language = surveyLanguageOf(path)
  const code = language === 'page' ? null : language
  const ways: SurveyedFile['ways'] =
    search === 'unused_code' ? [] : search === 'barriers' ? pagesIn(path, lines, pageKindOf(path, endingOf(path))).map(({ line, name }) => [line, 'page', name]) : code ? waysIn(lines, code, L.waysOfFile).map(({ line, how, name }) => [line, how, name]) : []
  const places = (): Mark[] => {
    if (search === 'weaknesses') return dangerousPlaces(lines, language, L.dangersOfFile)
    if (search === 'unused_code') return []
    if (search === 'barriers') {
      const kind = pageKindOf(path, endingOf(path))
      return kind ? barrierPlaces(text, kind, L.dangersOfFile) : []
    }
    const routines = lines.map((line) => routineOf(line, code))
    return search === 'slow_places' ? slowPlaces(lines, language, routines, L.dangersOfFile) : untestedPlaces(lines, code, routines, known.tests, known.coverage?.files.get(path) ?? null, L.dangersOfFile)
  }
  const dangers: SurveyedFile['dangers'] = {}
  for (const { line, kind } of places()) (dangers[kind] ??= []).push(line)
  return { ways, dangers }
}

/** Whether a program knows what to mark in this file. */
const isKnown = (search: SurveySearch, path: string): boolean => {
  if (search === 'barriers') return otherPageOf(endingOf(path)) === null
  // that search asks the code graph, which reads more languages than there are patterns for here
  if (search === 'unused_code') return fileTypeOf(path.slice(path.lastIndexOf('/') + 1).toLowerCase(), fileExtension(path))?.graph !== undefined
  return surveyLanguageOf(path) !== null || endingOf(path) === 'sql'
}

const score = (file: SurveyedFile): number => {
  const kinds = Object.keys(file.dangers).length
  return (file.ways.length > 0 ? 100 + Math.min(50, file.ways.length) : 0) + kinds * 10
}

export async function surveyRepository(source: SurveySource): Promise<RepositorySurvey> {
  const L = SURVEY_LIMITS
  const search = source.search ?? 'weaknesses'
  const rules = new RepositoryRules({ files: source.files.map((f) => f.path), ruleFiles: source.ruleFiles, maxBytes: L.fileBytes })
  const left = new Map<LeftOutWhy, { files: number; examples: string[] }>()
  const leaveOut = (why: LeftOutWhy, path: string): void => {
    const row = left.get(why) ?? { files: 0, examples: [] }
    row.files++
    if (row.examples.length < L.examples) row.examples.push(path)
    left.set(why, row)
  }
  const wanted: Array<{ path: string; size: number; group: 'code' | 'settings' }> = []
  const tests: Array<{ path: string; size: number }> = []
  for (const { path, size } of source.files) {
    const group = groupOf(path, search)
    if (!group) continue
    const { verdict } = rules.verdict(path, size)
    const why = WHY[verdict]
    if (why) leaveOut(why, path)
    else if (isTestPath(path)) search === 'missing_tests' && size <= L.fileBytes ? tests.push({ path, size }) : leaveOut('test', path)
    else if (group === 'settings' && size > SETTINGS_MAX_BYTES) continue
    else if (size > L.fileBytes) leaveOut('too_large', path)
    else wanted.push({ path, size, group })
  }

  const known = search === 'missing_tests' ? await testsOf(source, tests, wanted) : null
  const code = { files: 0, bytes: 0, lines: 0 }
  const unknown = new Set<string>()
  const languages = new Map<string, { files: number; bytes: number }>()
  const folders = new Map<string, { files: number; bytes: number }>()
  const found: SurveyedFile[] = known?.empty ?? []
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
    // most scripts of a program write no page
    if (search === 'barriers' && !hasPage(text, pageKindOf(path, endingOf(path)))) continue
    const lines = text.split(/\r\n|\n|\r/)
    if (group === 'code') {
      code.files++
      code.bytes += size
      code.lines += lines.length
      const language = languageName(path)
      if (search !== 'weaknesses' && !isKnown(search, path)) unknown.add(language)
      const ofLanguage = languages.get(language) ?? { files: 0, bytes: 0 }
      languages.set(language, { files: ofLanguage.files + 1, bytes: ofLanguage.bytes + size })
      const folder = folderAt(path, 3)
      const ofFolder = folders.get(folder) ?? { files: 0, bytes: 0 }
      folders.set(folder, { files: ofFolder.files + 1, bytes: ofFolder.bytes + size })
      mentions?.read(i, lines)
    }
    const { ways, dangers } = markedIn(search, path, text, lines, known?.context)
    const isMarked = Object.keys(dangers).length > 0
    // what changed is read also when nothing in it is marked: a check may be gone that stood there. A route alone says something only of who comes in
    const isRead = search === 'weaknesses' || search === 'slow_places' ? ways.length > 0 || isMarked : isMarked
    if (isRead || (search !== 'unused_code' && group === 'code' && (isChanged.has(path) || (search !== 'weaknesses' && !isKnown(search, path))))) {
      const of = known?.context.coverage?.files.get(path)
      const named = known?.context.tests.of(path) ?? []
      found.push({ path, lines: lines.length, bytes: size, ways, dangers, ...(named.length > 0 ? { tests: named } : {}), ...(of ? { covered: [of.covered, of.lines] } : {}) })
    }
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

  // that file is about attacks: what is trusted, and who comes in from outside
  const notesPath = search === 'weaknesses' ? NOTES_FILES.find((name) => source.files.some((f) => f.path === name)) : undefined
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
    ...(unknown.size > 0 ? { unknown: [...unknown].sort().slice(0, 30) } : {}),
    ...(known ? { tests: { files: tests.length, coverage: known.coverage } } : {}),
  }
}

/** What the tests of the repository say, and its coverage files: read before the code, because a mark hangs on both. */
async function testsOf(source: SurveySource, tests: ReadonlyArray<{ path: string; size: number }>, code: ReadonlyArray<{ path: string }>) {
  const L = SURVEY_LIMITS
  const words = new TestWords()
  const empty: SurveyedFile[] = []
  let room: number = L.readBytes
  for (const { path, size } of [...tests].sort((a, b) => a.size - b.size || (a.path < b.path ? -1 : 1))) {
    if (size > room) break
    room -= size
    const text = await source.read(path)
    if (text === null) continue
    const lines = text.split(/\r\n|\n|\r/)
    words.read(path, lines)
    const language = surveyLanguageOf(path)
    const marked = emptyTests(lines, language === 'page' ? null : language)
    if (marked.length > 0) empty.push({ path, lines: lines.length, bytes: size, ways: [], dangers: { test_checks_nothing: marked.map(({ line }) => line) } })
  }
  const files = source.files.filter(({ path, size }) => isCoverageFile(path) && size <= COVERAGE_LIMITS.fileBytes).map(({ path }) => path).sort(byWeight).slice(0, L.coverageFiles)
  const texts: string[] = []
  let bytes = 0
  for (const path of files) {
    const text = bytes < COVERAGE_LIMITS.fileBytes ? await source.read(path) : null
    if (text === null) continue
    bytes += text.length
    texts.push(text)
  }
  const coverage = texts.length > 0 ? coverageOf(texts, code.map(({ path }) => path)) : null
  return { context: { tests: words, coverage } satisfies SurveyContext, empty, coverage: coverage?.percent == null ? null : { file: files[0]!, percent: coverage.percent } }
}
