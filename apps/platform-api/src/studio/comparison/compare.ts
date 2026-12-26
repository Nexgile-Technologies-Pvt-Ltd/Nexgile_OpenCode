/**
 * Compares two versions of a package for people (STU-7): what is different, how much more it lets the agents do, which versions made it, and
 * which tests and agents it touches. Pure: it runs in a process of its own (`../reading`), because a large package takes seconds to read.
 */
import { RISKS, describeChanges, namedBy, shorten, usesIn, wordsBetween, type Change, type Named } from '@nexgile/agent-spec/changes'
import { migratePackage, PackageMemory, placesOfAll, readPackage, type Migration, type OpenPackage, type PackageFiles, type PackageModel } from '@nexgile/agent-spec/files'
import type { Json, PartName, ProblemPath } from '@nexgile/agent-spec/schema'
import { STUDIO_COMPARISON_LIMITS as L, type StudioChange, type StudioComparison, type StudioSideFormat, type StudioTouched } from '@nexgile/platform-client'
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

export type Compared = Pick<StudioComparison, 'changes' | 'total' | 'form' | 'unreadable' | 'touched' | 'format'>

/** What a person has to look at first, among changes of the same risk. */
const PARTS: readonly PartName[] = ['actions', 'connections', 'policies', 'agents', 'workflows', 'rules', 'reads', 'objects', 'links', 'skills', 'documents', 'facts', 'models', 'tests', 'manifest']

const encoder = new TextEncoder()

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
      return { ...what, ...valuesOf(change), line, ...makers.get(change)!, touches: touched.of(change) }
    }),
    form,
    unreadable,
    touched: touched.all,
    format,
  }
}

const nothing = (): Omit<Compared, 'format'> => ({ changes: [], total: { riskier: 0, unclear: 0, neutral: 0, safer: 0 }, form: [], unreadable: [], touched: [] })

function differentFiles(before: Texts, after: Texts): string[] {
  const [was, is] = [new Map(before), new Map(after)]
  return [...new Set([...was.keys(), ...is.keys()])].filter((path) => was.get(path) !== is.get(path)).sort()
}

/** The package in the newest format. */
function open(texts: Texts, migrations: readonly Migration[] | undefined, memory: PackageMemory): Side {
  const files = memory.known(new Map(texts.map(([path, content]) => [path, encoder.encode(content)])))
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

/** The values as the page needs them: the words of a long text, no more than a few thousand characters, and the quotes of a source by themselves. */
function valuesOf({ key, before, after }: Change): Pick<StudioChange, 'before' | 'after' | 'words' | 'quotes' | 'cut'> {
  if (typeof before === 'string' && typeof after === 'string' && Math.max(before.length, after.length) > L.shortText) {
    const { words, cut } = wordsBetween(before, after, L.valueChars)
    return { words, ...(cut && { cut }) }
  }
  const side = (value: Json | undefined) => (value === undefined ? undefined : shorten(withoutQuotes(key, value), L.valueChars))
  const [b, a] = [side(before), side(after)]
  const quotes = key === 'entry.source' ? { before: quotesOf(before), after: quotesOf(after) } : undefined
  return { ...(b && { before: b.value }), ...(a && { after: a.value }), ...(quotes && (quotes.before.length > 0 || quotes.after.length > 0) && { quotes }), ...((b?.cut || a?.cut) && { cut: true as const }) }
}

type Fields = { [key: string]: Json }
const listOf = (value: Json | undefined): Json[] => (value === undefined ? [] : Array.isArray(value) ? value : [value])
const quotesOf = (sources: Json | undefined) =>
  (listOf(sources) as Fields[]).flatMap(({ kind, ref, place, quote }) => (typeof quote === 'string' ? [{ kind: String(kind), ref: String(ref), ...(typeof place === 'string' && { place }), text: quote }] : []))
/** Whether this person may read a source is asked later, and a quote inside of a value would not be found there. */
function withoutQuotes(key: string, value: Json): Json {
  const plain = (source: Json): Json => {
    const { quote: _quote, ...rest } = source as Fields
    return rest
  }
  if (key === 'entry.source') return listOf(value).map(plain)
  if (key.includes('.') || typeof value !== 'object' || value === null || Array.isArray(value) || typeof value.source !== 'object') return value
  return { ...value, source: listOf(value.source).map(plain) }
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
