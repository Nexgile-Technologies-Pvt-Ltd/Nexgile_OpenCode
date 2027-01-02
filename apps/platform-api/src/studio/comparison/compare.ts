/**
 * Compares two versions of a package for people (STU-7): what is different, how much more it lets the agents do, which versions made it, and
 * which tests and agents it touches. Pure: it runs in a process of its own (`../reading`), because a large package takes seconds to read.
 */
import { RISKS, describeChanges, namedBy, shownValues, usesIn, type Change, type Named } from '@nexgile/agent-spec/changes'
import { bytesOfWords, migratePackage, type Migration, type OpenPackage, type PackageFiles, PackageMemory, type PackageModel, placesOfAll, readPackage } from '@nexgile/agent-spec/files'
import { noteLines } from '@nexgile/agent-spec/notes'
import type { PartName, ProblemPath } from '@nexgile/agent-spec/schema'
import type { StudioChange, StudioComparison, StudioSideFormat, StudioTouched } from '@nexgile/platform-client'
import { STUDIO_COMPARISON_LIMITS as L } from '@nexgile/platform-client/schemas/studio-projects'
import { oldFiles, whoChanged, type FileHistory } from './who.ts'

export type Texts = Array<[path: string, content: string]>

export interface ComparisonTask {
  /** All files of the two versions. Null: there is nothing before the first version. */
  before: Texts | null
  after: Texts
  /** Of each file that is different: what the versions in between did with it. */
  histories: FileHistory[]
  /** From a newer version to an older one. */
  backwards: boolean
}

export type Compared = Pick<StudioComparison, 'changes' | 'total' | 'form' | 'unreadable' | 'touched' | 'format' | 'notes'>

/** What a person has to look at first, among changes of the same risk. */
const PARTS: readonly PartName[] = ['actions', 'connections', 'policies', 'agents', 'workflows', 'rules', 'reads', 'objects', 'things', 'links', 'matches', 'numbers', 'words', 'examples', 'skills', 'tables', 'documents', 'facts', 'models', 'tests', 'manifest']

interface Side {
  package: OpenPackage
  format: StudioSideFormat
}

export function compareVersions({ before, after, histories, backwards }: ComparisonTask, migrations?: readonly Migration[]): Compared {
  // most files are the same in both, and those are read once
  const memory = new PackageMemory()
  const [was, is] = [before && open(before, migrations, memory), open(after, migrations, memory)]
  const format = { before: was && was.format, after: is.format }
  if (format.before === 'unknown' || format.after === 'unknown') return { ...nothing(), unreadable: differentFiles(before ?? [], after).map((file) => ({ file, before: format.before === 'unknown', after: format.after === 'unknown' })), format }
  const { changes, total, form, unreadable } = describeChanges(was && was.package, is.package)
  const oldFile = oldFiles(changes)
  const touched = touchedBy(was?.package ?? null, is.package)

  const risk = ({ risk }: Change) => RISKS.indexOf(risk)
  const inOrder = changes.map((change, index) => ({ change, index })).sort((a, b) => risk(a.change) - risk(b.change) || PARTS.indexOf(a.change.part) - PARTS.indexOf(b.change.part) || a.index - b.index).map(({ change }) => change)
  const shown = inOrder.slice(0, L.changes)
  const makers = whoChanged(changes, shown, histories, oldFile, backwards)
  const linesBefore = linesOf(was?.package.files, shown.map(({ file, path }) => ({ file: oldFile.get(file) ?? file, path: path.before })))
  const linesAfter = linesOf(is.package.files, shown.map(({ file, path }) => ({ file, path: path.after })))
  return {
    total,
    changes: shown.map((change, index): StudioChange => {
      const { path, before, after, ...what } = change
      const line = { ...(path.before && { before: linesBefore[index] }), ...(path.after && { after: linesAfter[index] }) }
      return { ...what, ...shownValues(change, L), line, ...makers.get(change)!, touches: touched.of(change) }
    }),
    form,
    unreadable,
    touched: touched.all,
    format,
    ...notesBetween(was?.package.files ?? new Map(), is.package.files),
  }
}

/** What people did with the notes on the pictures. It stands beside the changes: a note does nothing. */
function notesBetween(before: PackageFiles, after: PackageFiles): Pick<Compared, 'notes'> {
  const notes = noteLines(before, after, { most: L.notes, chars: L.noteChars })
  return notes.total > 0 ? { notes } : {}
}

const nothing = (): Omit<Compared, 'format'> => ({ changes: [], total: { riskier: 0, unclear: 0, neutral: 0, safer: 0 }, form: [], unreadable: [], touched: [] })

function differentFiles(before: Texts, after: Texts): string[] {
  const [was, is] = [new Map(before), new Map(after)]
  return [...new Set([...was.keys(), ...is.keys()])].filter((path) => was.get(path) !== is.get(path)).sort()
}

/** The package in the newest format. */
function open(texts: Texts, migrations: readonly Migration[] | undefined, memory: PackageMemory): Side {
  const files = memory.known(new Map(texts.map(([path, content]) => [path, bytesOfWords(content)])))
  const raised = migratePackage(files, migrations)
  const read = readPackage(raised.ok ? raised.files : files, memory)
  // a head that cannot be read is one broken file; a format that nobody knows makes the whole package unreadable
  const unknown = !raised.ok && files.size > 0 && read.package.broken.size === files.size && read.problems.length === 1 && read.problems[0]!.path[0] === 'format'
  return { package: read.package, format: unknown ? 'unknown' : raised.ok && raised.steps.length > 0 ? 'raised' : 'current' }
}

/** The line of each change that has a place in these files. */
function linesOf(files: PackageFiles | undefined, spots: ReadonlyArray<{ file: string; path: ProblemPath | undefined }>): Array<number | undefined> {
  const placed = spots.map(({ file, path }) => ({ file, path: path ?? [], code: 'wrong_value' as const, isThere: path !== undefined }))
  const there = placed.filter(({ isThere }) => isThere)
  const lines = new Map(placesOfAll(files ?? new Map(), there).map((place, index) => [there[index]!, place?.line]))
  return placed.map((spot) => lines.get(spot))
}

const PARTS_THAT_RUN: ReadonlySet<PartName> = new Set(['agents', 'workflows', 'tests'])
function titleIn(model: PackageModel, part: PartName, id: string): { title?: string } {
  const title = (model[part] as Record<string, { title?: string }> | undefined)?.[id]?.title
  return title === undefined ? {} : { title }
}

/** Who uses the thing that is different, on the side on which it is. The same answer is there once. */
function touchedBy(before: OpenPackage | null, after: OpenPackage) {
  const all: StudioTouched[] = []
  const places = new Map<string, number>()
  const known = new Map<string, number>()
  const [old, now] = [before && usesIn(before.model), usesIn(after.model)]
  const find = (part: PartName, id: string, gone: boolean): number => {
    const [model, users] = gone && before && old ? [before.model, old] : [after.model, now]
    const self = PARTS_THAT_RUN.has(part) ? [{ part, id, ...titleIn(model, part, id) }] : []
    // nobody names a policy: it names those for whom it holds
    const holders = part === 'policies' ? namedBy(model, { part, id }).filter((one) => PARTS_THAT_RUN.has(one.part)) : []
    const uses: Named[] = [...self, ...users({ part, id }), ...holders, ...holders.flatMap((one) => users(one))]
    const of = (kind: PartName) => {
      const list = [...new Map(uses.filter((use) => use.part === kind).map(({ id, title }) => [id, { id, ...(title !== undefined && { title }) }])).values()].sort((a, b) => (a.id < b.id ? -1 : 1))
      return { total: list.length, first: list.slice(0, L.touched) }
    }
    const found: StudioTouched = { agents: of('agents'), workflows: of('workflows'), tests: of('tests') }
    const text = JSON.stringify(found)
    if (!places.has(text)) places.set(text, all.push(found) - 1)
    return places.get(text)!
  }
  return {
    all,
    of({ part, id, inside, kind }: Change): number {
      const name = id ?? (part === 'connections' || part === 'models' ? inside[0]?.id : undefined)
      if (name === undefined) return find(part, '', false)
      const gone = kind === 'removed' && inside.length === (id === undefined ? 1 : 0)
      const key = `${part}/${name}/${gone}`
      if (!known.has(key)) known.set(key, find(part, name, gone))
      return known.get(key)!
    },
  }
}
