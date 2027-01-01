/**
 * The instructions that a repository has for the Claude program: `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, `.claude/rules/*.md`, and the files that
 * these name with an `@`. The program does not read them itself (agent/claude-agent/own-files.ts): it would do so in a folder that nobody trusts, and follow a
 * link out of it. Here they are found and read; whether the folder is trusted is the question of whoever calls.
 *
 * As the program has it: the folders from the checkout down to the project, then those on the way to a file that the chat works on. A rule with `paths` counts
 * once the chat works on such a file. Every other rule, and every file named with an `@`, always comes with what names it.
 */
import { readdirSync, realpathSync, statSync } from '../utils/guarded-fs.ts'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import matter from '@nexgile/session-tools-core/front-matter'
import { checkoutOf, placeOutsideProject } from '../config/project-boundary.ts'
import { matchesAnyGlob } from '../utils/glob-match.ts'
import { readInside } from '../utils/read-inside.ts'
import type { SteeringIncludeReason } from './types.ts'

const MOST_BYTES = 256 * 1024
const MOST_RULES = 100
const RULES_DEPTH = 5
const IMPORT_DEPTH = 4
const MOST_FILES = 60

export interface ClaudeInstruction {
  /** From the project with `/`; a file above it as `../CLAUDE.md`. */
  name: string
  path: string
  body: string
  reason: Extract<SteeringIncludeReason, { kind: 'agents-md' | 'fileMatch' }>
}

export interface ClaudeInstructionsInput {
  projectRoot: string
  /** Files the chat works on, as absolute paths. */
  involvedFiles?: readonly string[]
  /** The agent ignore files: a file that is named with an `@` and matches does not come along. */
  isIgnored?: (relativePath: string) => boolean
}

const entriesOf = (folder: string): string[] => {
  try {
    return readdirSync(folder).sort()
  } catch {
    return []
  }
}
const isFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}
const realOf = (path: string): string => {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

/** The file of this name in any letter case, as the prompt's list of files has it (`prompts/system.ts`). */
const named = (folder: string, name: string): string[] => entriesOf(folder).filter((entry) => entry.toLowerCase() === name).slice(0, 1).map((entry) => join(folder, entry))

function rulesIn(folder: string, depth = RULES_DEPTH): string[] {
  return entriesOf(folder).flatMap((entry) => {
    const path = join(folder, entry)
    if (/\.md$/i.test(entry)) return [path]
    return depth > 1 && isFolder(path) ? rulesIn(path, depth - 1) : []
  })
}

/** The folders between the project and a file below it, the outermost first. */
function foldersTo(projectRoot: string, file: string): string[] {
  const way = relative(projectRoot, dirname(file))
  if (!way || way.startsWith('..') || isAbsolute(way)) return []
  const parts = way.split(sep)
  return parts.map((_, index) => join(projectRoot, ...parts.slice(0, index + 1)))
}

/** What a text names with an `@`, outside of code: paths from the folder of the text. */
export function importsOf(text: string): string[] {
  const found: string[] = []
  let fence: string | null = null
  for (const line of text.split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (mark && (fence === null || mark.startsWith(fence))) fence = fence === null ? mark : null
    if (mark || fence !== null) continue
    const prose = line.replace(/(?<!`)(`{1,9})(?!`)[^`]*\1/g, ' ')
    for (const match of prose.matchAll(/(?<!\S)@((?:[^\s\\]|\\ )+)/g)) {
      const path = match[1]!.replace(/\\ /g, ' ').replace(/#.*$|[.,;:!?)]+$/, '')
      if (/^(?:[\w.-]|~\/|\/)/.test(path)) found.push(path)
    }
  }
  return found
}

export function findClaudeInstructions(input: ClaudeInstructionsInput): ClaudeInstruction[] {
  const projectRoot = resolve(input.projectRoot)
  const isOutside = placeOutsideProject(projectRoot)
  const found: ClaudeInstruction[] = []
  const places = new Set<string>()
  const nameOf = (path: string) => (relative(projectRoot, path) || path).split(sep).join('/')

  const add = (path: string, reason: ClaudeInstruction['reason'], body?: string, depth = 0): void => {
    const place = realOf(path)
    if (places.has(place) || found.length >= MOST_FILES) return
    const text = body ?? readInside(path, isOutside, MOST_BYTES)
    if (!text?.trim() || text.includes('\0')) return
    places.add(place)
    found.push({ name: nameOf(path), path, body: text, reason })
    if (depth >= IMPORT_DEPTH) return
    for (const target of importsOf(text)) {
      if (target.startsWith('~')) continue // a place of the person, which is not the repository's to name
      const file = resolve(dirname(place), target)
      const inProject = relative(projectRoot, file).split(sep).join('/')
      if (!inProject.startsWith('..') && input.isIgnored?.(inProject)) continue
      add(file, reason, undefined, depth + 1)
    }
  }

  const addFolder = (folder: string, files?: string[]): void => {
    const reason: ClaudeInstruction['reason'] = { kind: 'agents-md', ...(files ? { files } : {}) }
    for (const path of [...named(folder, 'claude.md'), ...named(join(folder, '.claude'), 'claude.md')]) add(path, reason)
    for (const path of rulesIn(join(folder, '.claude', 'rules')).slice(0, MOST_RULES)) {
      const text = readInside(path, isOutside, MOST_BYTES)
      if (text === null) continue
      let rule: { body: string; paths: string[] }
      try {
        const { data, content } = matter(text)
        rule = { body: content, paths: [data.paths].flat().filter((glob): glob is string => typeof glob === 'string' && glob.trim() !== '') }
      } catch {
        rule = { body: text, paths: [] }
      }
      if (rule.paths.length === 0) {
        add(path, reason, rule.body)
        continue
      }
      const matched = (input.involvedFiles ?? []).filter((file) => {
        const inFolder = relative(folder, resolve(file)).split(sep).join('/')
        return inFolder !== '' && !inFolder.startsWith('..') && !isAbsolute(inFolder) && matchesAnyGlob(inFolder, rule.paths)
      })
      if (matched.length) add(path, { kind: 'fileMatch', files: matched.map(nameOf) }, rule.body)
    }
    for (const path of named(folder, 'claude.local.md')) add(path, reason)
  }

  const above: string[] = []
  const checkout = checkoutOf(projectRoot)
  for (let folder = realOf(projectRoot); folder !== checkout; folder = dirname(folder)) above.unshift(dirname(folder))
  for (const folder of [...above, projectRoot]) addFolder(folder)

  const below = new Map<string, string[]>()
  for (const file of input.involvedFiles ?? []) for (const folder of foldersTo(projectRoot, resolve(file))) below.set(folder, [...(below.get(folder) ?? []), nameOf(resolve(file))])
  for (const [folder, files] of [...below].sort(([a], [b]) => a.split(sep).length - b.split(sep).length || (a < b ? -1 : 1))) addFolder(folder, [...new Set(files)])
  return found
}
