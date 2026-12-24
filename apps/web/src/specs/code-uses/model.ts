/**
 * What uses a table or a routine (DBR-4), without React: the question a page's address holds, the plain words for how
 * code uses a thing, the uses in groups by kind and folder, and the sentence of everything that can stand in the way.
 */
import {
  CODE_USE_KINDS,
  CODE_USES_LIMITS,
  type CodeUse,
  type CodeUseKind,
  type CodeUsesAnswer,
  type CodeUsesAnswered,
  type CodeUsesNoGraph,
  type CodeUsesQuery,
} from '@nexgile/platform-client'
import { codeOf, detailString, reasonOf, statusOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

// ── the question ────────────────────────────────────────────────────────────

/** What is asked, as the page's address holds it. `repository` null: the person has not chosen one. */
export interface UsesSearch {
  repository: string | null
  name: string
  match: string | null
  column: string
  kind: CodeUseKind | null
  tests: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** One line of at most `max` characters: a pasted name often ends in a line break. */
export const oneLine = (text: string, max: number): string => text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max).trim()

export function usesSearchOf(search: string): UsesSearch {
  const q = new URLSearchParams(search)
  const repository = q.get('repository')
  const kind = q.get('kind')
  return {
    repository: repository && UUID.test(repository) ? repository.toLowerCase() : null,
    name: oneLine(q.get('name') ?? '', CODE_USES_LIMITS.symbolChars),
    match: oneLine(q.get('match') ?? '', CODE_USES_LIMITS.matchChars) || null,
    column: oneLine(q.get('column') ?? '', CODE_USES_LIMITS.columnChars),
    kind: CODE_USE_KINDS.find((k) => k === kind) ?? null,
    tests: q.get('tests') !== 'false',
  }
}

/**
 * The question for the platform; null while there is none. The page asks as far as can be asked: the screen that starts
 * a program is often four or five steps away from the file that the program writes.
 */
export function usesQuery(search: UsesSearch, repository: string | null = search.repository): CodeUsesQuery | null {
  if (!repository || !search.name) return null
  return {
    repository,
    symbol: search.name,
    steps: CODE_USES_LIMITS.maxSteps,
    ...(search.match ? { match: search.match } : {}),
    ...(search.column ? { column: search.column } : {}),
    ...(search.kind ? { kind: search.kind } : {}),
    ...(search.tests ? {} : { tests: 'false' as const }),
  }
}

// ── words ───────────────────────────────────────────────────────────────────

/** What a thing is, for a sentence about it. The engine names more kinds than people need words for. */
export type UsedThing = 'table' | 'view' | 'file' | 'routine' | 'program' | 'code' | 'topic' | 'other'
const USED_THINGS: Readonly<Record<string, UsedThing>> = {
  table: 'table',
  view: 'view',
  data_set: 'file',
  procedure: 'routine',
  function: 'routine',
  method: 'routine',
  trigger: 'routine',
  routine: 'routine',
  paragraph: 'routine',
  program: 'program',
  job: 'program',
  class: 'code',
  interface: 'code',
  type: 'code',
  enum: 'code',
  package: 'code',
  topic: 'topic',
}
export const usedThing = (what: string | undefined): UsedThing => (what !== undefined && Object.hasOwn(USED_THINGS, what) ? USED_THINGS[what]! : 'other')

const USE_KEYS: Readonly<Record<CodeUseKind, Partial<Record<UsedThing, string>> & { other: string }>> = {
  writes: { table: 'specs.codeUses.writes.table', view: 'specs.codeUses.writes.view', file: 'specs.codeUses.writes.file', topic: 'specs.codeUses.writes.topic', other: 'specs.codeUses.writes.other' },
  reads: { table: 'specs.codeUses.reads.table', view: 'specs.codeUses.reads.view', file: 'specs.codeUses.reads.file', topic: 'specs.codeUses.reads.topic', other: 'specs.codeUses.reads.other' },
  calls: { routine: 'specs.codeUses.calls.routine', program: 'specs.codeUses.calls.program', code: 'specs.codeUses.calls.code', other: 'specs.codeUses.calls.other' },
  runs: { routine: 'specs.codeUses.runs.routine', program: 'specs.codeUses.runs.program', other: 'specs.codeUses.runs.other' },
  uses: { other: 'specs.codeUses.uses.other' },
}
/** From two steps on: it does that to code that uses the thing, not to the thing. */
const INDIRECT_KEYS: Readonly<Record<CodeUseKind, string>> = {
  writes: 'specs.codeUses.indirect.writes',
  reads: 'specs.codeUses.indirect.reads',
  calls: 'specs.codeUses.indirect.calls',
  runs: 'specs.codeUses.indirect.runs',
  uses: 'specs.codeUses.indirect.uses',
}
export const howKey = (how: CodeUseKind, direct: boolean, what: string | undefined): string => (direct ? (USE_KEYS[how][usedThing(what)] ?? USE_KEYS[how].other) : INDIRECT_KEYS[how])

/** A kind of use as a filter. */
export const KIND_KEYS: Readonly<Record<CodeUseKind, string>> = {
  writes: 'specs.codeUses.kind.writes',
  reads: 'specs.codeUses.kind.reads',
  calls: 'specs.codeUses.kind.calls',
  runs: 'specs.codeUses.kind.runs',
  uses: 'specs.codeUses.kind.uses',
}

/** The kinds of code and data that have a word of their own; of any other the engine's word is shown. */
export const WHAT_KEYS: Readonly<Record<string, string>> = {
  table: 'specs.codeUses.what.table',
  view: 'specs.codeUses.what.view',
  column: 'specs.codeUses.what.column',
  field: 'specs.codeUses.what.field',
  record: 'specs.codeUses.what.record',
  data_set: 'specs.codeUses.what.dataSet',
  procedure: 'specs.codeUses.what.procedure',
  function: 'specs.codeUses.what.function',
  method: 'specs.codeUses.what.method',
  routine: 'specs.codeUses.what.routine',
  trigger: 'specs.codeUses.what.trigger',
  package: 'specs.codeUses.what.package',
  program: 'specs.codeUses.what.program',
  paragraph: 'specs.codeUses.what.paragraph',
  job: 'specs.codeUses.what.job',
  step: 'specs.codeUses.what.step',
  file: 'specs.codeUses.what.file',
  class: 'specs.codeUses.what.class',
  interface: 'specs.codeUses.what.interface',
  type: 'specs.codeUses.what.type',
  enum: 'specs.codeUses.what.enum',
  module: 'specs.codeUses.what.module',
  variable: 'specs.codeUses.what.variable',
  constant: 'specs.codeUses.what.constant',
  route: 'specs.codeUses.what.route',
  component: 'specs.codeUses.what.component',
  topic: 'specs.codeUses.what.topic',
  undeclared: 'specs.codeUses.what.undeclared',
}
export function whatWord(what: string, t: (key: string) => string): string {
  return Object.hasOwn(WHAT_KEYS, what) ? t(WHAT_KEYS[what]!) : what.replaceAll('_', ' ')
}

/** Why the repository has no graph to ask. */
export const NO_GRAPH_KEYS: Readonly<Record<CodeUsesNoGraph, string>> = {
  memory: 'specs.codeUses.noGraph.memory',
  no_memory: 'specs.codeUses.noGraph.memory',
  too_large: 'specs.codeUses.noGraph.tooLarge',
  timeout: 'specs.codeUses.noGraph.timeout',
  interrupted: 'specs.codeUses.noGraph.interrupted',
  disk_full: 'specs.codeUses.noGraph.diskFull',
  not_writable: 'specs.codeUses.noGraph.folder',
  unsafe_folder: 'specs.codeUses.noGraph.folder',
  folder_in_use: 'specs.codeUses.noGraph.folder',
  engine_error: 'specs.codeUses.noGraph.failed',
  not_available: 'specs.codeUses.noGraph.notAvailable',
  fetch_failed: 'specs.codeUses.noGraph.fetchFailed',
  off: 'specs.codeUses.noGraph.off',
}

type Unavailable = Extract<CodeUsesAnswer, { state: 'unavailable' }>['reason']
export const UNAVAILABLE_KEYS: Readonly<Record<Unavailable, string>> = {
  start_failed: 'specs.codeUses.unavailable.startFailed',
  too_many_repositories: 'specs.codeUses.unavailable.tooMany',
  old_version: 'specs.codeUses.unavailable.oldVersion',
  timeout: 'specs.codeUses.unavailable.timeout',
  no_answer: 'specs.codeUses.unavailable.noAnswer',
}
/** What another start, or the same question again, may mend. */
export const STARTS_AGAIN: ReadonlySet<Unavailable> = new Set(['start_failed'])
export const ASKS_AGAIN: ReadonlySet<Unavailable> = new Set(['timeout', 'no_answer'])

export function usesProblem(error: unknown): SpecsProblem {
  const reason = reasonOf(error)
  const code = codeOf(error)
  if (reason === 'repository_not_read') return { key: 'specs.codeUses.errors.notRead' }
  if (reason === 'repository_removed') return { key: 'specs.codeUses.errors.removed' }
  if (reason === 'no_repository') return { key: 'specs.codeUses.errors.noRepository' }
  if (reason === 'no_project_owner') return { key: 'specs.codeUses.errors.noOwner' }
  if (code === 'feature_disabled') return { key: detailString(error, 'flag') === 'cloud.code_graph' ? 'specs.codeUses.off' : 'specs.project.errors.disabled' }
  if (code === 'quota_exceeded' || statusOf(error) === 402) return { key: 'specs.codeUses.errors.plan' }
  if (code === 'capacity_full') return { key: 'cloud.capacity.full', retryable: true }
  if (code === 'runner_provider_not_configured') return { key: 'specs.codeUses.errors.noMachines' }
  const problem = specsProblem(error)
  // the repository was disconnected, or the project went meanwhile
  return problem.gone ? { key: 'specs.codeUses.errors.disconnected' } : problem
}

// ── the answer ──────────────────────────────────────────────────────────────

export const fileName = (file: string): string => file.slice(file.lastIndexOf('/') + 1)
/** `''` for a file in the repository's root. */
export const folderOf = (file: string): string => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '')

export interface UseGroup {
  how: CodeUseKind
  /** It names the thing itself; false for what uses code that does. */
  direct: boolean
  uses: number
  /** False when some of them may be on a page that was not fetched. */
  whole: boolean
  folders: Array<{ folder: string; uses: CodeUse[] }>
}

/**
 * By how the code uses the thing, what names the thing itself first; in each by folder, folders and files by name. Of
 * `total` uses these are the nearest, by kind at one distance: a group before the last one shown has all of its uses.
 */
export function groupUses(uses: readonly CodeUse[], total = uses.length): UseGroup[] {
  const groups: UseGroup[] = []
  const last = uses.length < total ? uses.at(-1) : undefined
  for (const direct of [true, false]) {
    for (const how of CODE_USE_KINDS) {
      const mine = uses.filter((use) => use.how === how && use.steps <= 1 === direct)
      if (mine.length === 0) continue
      const folders = new Map<string, CodeUse[]>()
      for (const use of mine) {
        const folder = folderOf(use.file)
        const held = folders.get(folder)
        if (held) held.push(use)
        else folders.set(folder, [use])
      }
      groups.push({
        how,
        direct,
        uses: mine.length,
        whole: !last || (direct && (last.steps > 1 || CODE_USE_KINDS.indexOf(last.how) > CODE_USE_KINDS.indexOf(how))),
        folders: [...folders].sort(([a], [b]) => compare(a, b)).map(([folder, list]) => ({ folder, uses: list.sort((a, b) => compare(a.file, b.file) || a.line - b.line || compare(a.name, b.name)) })),
      })
    }
  }
  return groups
}
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Two answers from one graph: a second page of one goes under the first. */
export const sameGraph = (a: CodeUsesAnswered, b: CodeUsesAnswered): boolean => a.graph.builtAt === b.graph.builtAt && a.graph.commit === b.graph.commit
