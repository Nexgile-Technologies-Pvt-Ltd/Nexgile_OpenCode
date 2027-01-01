/**
 * WHL-1: how the reading of a whole product is divided (docs/specs/recovery-runs.md, "The tree"). Pure.
 *
 * - Every file of a repository is of the code that is read, or left out with a reason before anybody read it.
 * - The code is cut into parts that one agent reads in one prompt, folder after folder, each repository by itself. A small
 *   product is read whole. Of a large one each file is shown as an outline (`file-outline.ts`).
 * - A very large product has more files than a run opens. Of each folder the most telling ones are opened, and the others go
 *   where the files beside them go; the tree says how many were read.
 */
import type { RecoveryUnreadKind } from '@nexgile/platform-client'
import type { TreeFile as RepositoryFile } from '../design-docs/tree-cache.ts'
import { isProductCode, isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { isFile, leftOutOf, type CoverageExclusions } from '../design-docs/coverage.ts'

export const READ_LIMITS = {
  /** Characters that one agent gets to read. */
  partChars: 120_000,
  /** Files of one part, so that an answer can name each of them. */
  partFiles: 160,
  /** A product of at most this many characters is read whole. */
  wholeChars: 1_200_000,
  /** Of a longer file only an outline is shown, also of a small product. */
  wholeFileChars: 24_000,
  outlineChars: 900,
  /** Around each file in the prompt. */
  frameChars: 90,
  /** Files that a run opens. */
  files: 3_000,
  /** Characters of documents that a run reads. */
  documentChars: 1_200_000,
} as const
export type ReadLimits = { readonly [K in keyof typeof READ_LIMITS]: number }

/** Why a file is no code of the product, as the tree says it. */
export type UnreadWhy = 'tests' | 'generated' | 'unused' | 'no_code' | 'tools'

/** What says it in more detail: which text the row of the tree has. */
export type UnreadKind = RecoveryUnreadKind
export const UNREAD_WHY: Record<UnreadKind, UnreadWhy> = {
  tests: 'tests',
  unused: 'unused',
  dependency: 'generated',
  generated: 'generated',
  tools: 'tools',
  project_document: 'no_code',
  ignored: 'no_code',
  // code all the same, which `.nexgileignore` keeps from agents
  hidden: 'no_code',
  too_large: 'no_code',
  settings: 'no_code',
  other: 'no_code',
}

export interface CodeFileToRead {
  path: string
  /** Null: the host does not say. */
  bytes: number | null
}

export interface SortedFiles {
  /** By path. */
  code: CodeFileToRead[]
  unread: Map<UnreadKind, string[]>
  /** All files of the repository: the code and the unread ones. */
  files: number
}

/** Each file of a repository in its one place: code to read, or not read and why. `withTests`: a person wants the tests read like the code. */
export function sortFiles(files: ReadonlyMap<string, Pick<RepositoryFile, 'size' | 'type' | 'link'>>, excluded: CoverageExclusions, unused: ReadonlySet<string>, withTests = false): SortedFiles {
  const code: CodeFileToRead[] = []
  const unread = new Map<UnreadKind, string[]>()
  let all = 0
  for (const [path, file] of files) {
    if (!isFile(file)) continue
    all++
    const kind = unreadKind(path, file, excluded, unused, withTests)
    if (kind === null) code.push({ path, bytes: file.size })
    else {
      const list = unread.get(kind)
      if (list) list.push(path)
      else unread.set(kind, [path])
    }
  }
  return { code: code.sort((a, b) => byName(a.path, b.path)), unread, files: all }
}

/** Texts for people: documents of the readers, or of nobody. */
const TEXT = /\.(?:md|mdx|markdown|rst|adoc|txt)$/i

function unreadKind(path: string, file: Pick<RepositoryFile, 'size' | 'type' | 'link'>, excluded: CoverageExclusions, unused: ReadonlySet<string>, withTests: boolean): UnreadKind | null {
  const out = leftOutOf(path, file, excluded)
  if (out) {
    if (isTestPath(path)) return 'tests'
    switch (out.reason) {
      case 'dependency':
      case 'generated':
      case 'project_document':
      case 'ignored':
      case 'too_large':
      case 'tests':
        return out.reason
      case 'setting':
      case 'lock_file':
        return 'settings'
      default:
        return 'other'
    }
  }
  // what only belongs to tests (a list of made-up orders) is no code, also when they are read
  if (isTestPath(path) && !(withTests && isProductCode(path))) return 'tests'
  if (unused.has(path)) return 'unused'
  if (isProductCode(path)) return null
  return TEXT.test(path) ? 'other' : 'settings'
}

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1)

/** Names of files that say more of what people do than others: pages, routes, jobs. */
const TELLING = /(?:page|screen|view|route|router|controller|handler|resource|endpoint|job|command|dialog|form|wizard|usecase|service)/i
const PAGES = /\.(?:tsx|jsx|vue|svelte|astro|jsp|jspx|aspx|cshtml|razor|erb|twig|php|html?|xhtml|ftl|bms|dfm|frm)$/i

/** The files that are opened when there are more than a run opens: of each folder the most telling one first, then its second. */
export function chosenFiles(files: readonly CodeFileToRead[], max: number): Set<string> {
  if (files.length <= max) return new Set(files.map((f) => f.path))
  // a test never takes the place of the code beside it
  const score = (f: CodeFileToRead): number => (PAGES.test(f.path) ? 2 : 0) + (TELLING.test(f.path.slice(folderOf(f.path).length)) ? 1 : 0) - (isTestPath(f.path) ? 4 : 0)
  const ranked = [...Map.groupBy(files, (f) => folderOf(f.path)).values()].flatMap((of) => of.toSorted((a, b) => score(b) - score(a) || (b.bytes ?? 0) - (a.bytes ?? 0) || byName(a.path, b.path)).map((f, rank) => ({ path: f.path, rank })))
  return new Set(ranked.sort((a, b) => a.rank - b.rank || byName(a.path, b.path)).slice(0, max).map((f) => f.path))
}

export interface CodePart {
  repositoryId: string
  /** The files that the agent gets to see, by path. */
  files: string[]
  /** Files beside them that nobody opens. */
  rest: string[]
}

/** The parts of a product's code, and whether its files are shown whole. */
export function codeParts(repositories: ReadonlyArray<{ id: string; code: readonly CodeFileToRead[] }>, limits: ReadLimits = READ_LIMITS): { parts: CodePart[]; isWhole: boolean; opened: number } {
  const chars = (f: CodeFileToRead): number => f.bytes ?? 4_000
  const all = repositories.reduce((n, r) => n + r.code.length, 0)
  const total = repositories.reduce((n, r) => n + r.code.reduce((m, f) => m + chars(f), 0), 0)
  const isWhole = total <= limits.wholeChars && all <= limits.files
  const size = (f: CodeFileToRead): number => limits.frameChars + (isWhole && chars(f) <= limits.wholeFileChars ? chars(f) : Math.min(chars(f), limits.outlineChars))
  const parts: CodePart[] = []
  let opened = 0
  for (const { id, code } of repositories) {
    // each repository gets its share, and at least a few files
    const chosen = chosenFiles(code, all <= limits.files ? code.length : Math.max(20, Math.floor((limits.files * code.length) / all)))
    opened += chosen.size
    parts.push(...partsOfRepository(id, code, chosen, size, limits))
  }
  return { parts, isWhole, opened }
}

function partsOfRepository(repositoryId: string, code: readonly CodeFileToRead[], chosen: ReadonlySet<string>, size: (f: CodeFileToRead) => number, limits: ReadLimits): CodePart[] {
  const need = code.reduce((n, f) => n + (chosen.has(f.path) ? size(f) : 0), 0)
  if (code.length === 0) return []
  // as many parts as are needed, each about as full as the others: a last part of one file would be read without its context
  const count = Math.max(Math.ceil(need / limits.partChars), Math.ceil(chosen.size / limits.partFiles), 1)
  const fair = need / count
  const out: CodePart[] = []
  let part: CodePart = { repositoryId, files: [], rest: [] }
  let filled = 0
  // what is behind the part that is being filled: a part that ends early must not make one more necessary
  let restChars = need
  let restFiles = chosen.size
  const restFits = (): boolean => {
    const parts = count - out.length - 1
    return parts > 0 && restChars <= parts * limits.partChars * 0.95 && restFiles <= parts * limits.partFiles
  }
  let folder = ''
  const close = (): void => {
    if (part.files.length > 0 || part.rest.length > 0) out.push(part)
    part = { repositoryId, files: [], rest: [] }
    filled = 0
  }
  for (const f of code) {
    const here = topOf(f.path)
    if (chosen.has(f.path)) {
      const add = size(f)
      const isFull = filled + add > limits.partChars || part.files.length >= limits.partFiles
      // a part that is about full ends where another folder begins; what is left after the last one stays in it
      if (part.files.length > 0 && (isFull || (filled >= fair * 0.9 && here !== folder && restFits()))) close()
      part.files.push(f.path)
      filled += add
      restChars -= add
      restFiles--
    } else part.rest.push(f.path)
    folder = here
  }
  close()
  // files that nobody opens at the end of the list belong to the last part that has some
  const last = out.at(-1)
  if (last && last.files.length === 0 && out.length > 1) {
    out.at(-2)!.rest.push(...last.rest)
    out.pop()
  }
  return out
}

/** The folder in which a part may end: two levels are enough to keep what belongs together. */
const topOf = (path: string): string => path.split('/').slice(0, -1).slice(0, 3).join('/')

/** A document as the plan of the reading knows it. */
export interface DocumentToRead {
  /** Of a product without code also its pages, its description and the answers in Get started (new-product.ts). */
  kind: 'knowledge' | 'repository' | 'page' | 'description' | 'answers'
  /** The file of Knowledge, the connection of the repository, or the page; else the project. */
  id: string
  /** Its title; the path of a file of a repository. */
  title: string
  chars: number
}
/** A piece of a document: characters from `from` to `to` of its text. */
export interface DocumentPiece extends Pick<DocumentToRead, 'kind' | 'id' | 'title'> {
  from: number
  to: number
  /** It goes on to the end of the document, however long that is: its length is only about known before it is read. */
  isLast?: true
}

/** The parts of the documents, in the order in which they are given, as far as a run reads them. A long one is cut into pieces. */
export function documentParts(documents: readonly DocumentToRead[], limits: ReadLimits = READ_LIMITS): { parts: DocumentPiece[][]; read: number } {
  const parts: DocumentPiece[][] = []
  let part: DocumentPiece[] = []
  let filled = 0
  let room = limits.documentChars
  let read = 0
  for (const d of documents) {
    if (d.chars <= 0) continue
    if (room <= 0) break
    read++
    const chars = Math.min(d.chars, room)
    for (let from = 0; from < chars; ) {
      if (filled >= limits.partChars * 0.9) {
        parts.push(part)
        part = []
        filled = 0
      }
      // the rest of a document goes into the next part whole, when it fits there
      const left = chars - from
      const space = limits.partChars - filled
      if (left > space && filled > 0 && left <= limits.partChars) {
        parts.push(part)
        part = []
        filled = 0
        continue
      }
      const to = from + Math.min(left, space)
      part.push({ kind: d.kind, id: d.id, title: d.title, from, to, ...(to >= d.chars ? { isLast: true } : {}) })
      filled += to - from
      from = to
    }
    room -= chars
  }
  if (part.length > 0) parts.push(part)
  return { parts, read }
}
