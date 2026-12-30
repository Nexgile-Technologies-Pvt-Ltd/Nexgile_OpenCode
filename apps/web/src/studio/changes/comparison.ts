/** What the page of a comparison shows (STU-7), without React: its address, its parts, the files, and the words on the steps of the picture. */
import type { TFunction } from 'i18next'
import { STUDIO_PROJECT_LIMITS, type StudioChange, type StudioComparison, type StudioFileInfo } from '@nexgile/platform-client'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { walkSteps, type Workflow } from '@nexgile/agent-spec/schema'
import { diffLines, type DiffLine } from '@nexgile/shared/artifacts/version-diff'
import type { PictureStep } from '@nexgile/agent-picture'
import { workflowsOf } from '@nexgile/agent-picture/files'
import { lowerCase } from '../../format'
import { isId, studioProjectPath } from '../paths'
import type { StepTitles } from '../words'
import { placesOf } from './places'
import { sentenceOf, textOf, type Sentence } from './sentences'

// --- The address ------------------------------------------------------------------------------------------------------------------------

/** The ways to look at a comparison. The first one has the short address. */
export const FORMS = ['words', 'picture', 'files'] as const
export type Form = (typeof FORMS)[number]
export type Side = 'before' | 'after'

export interface Pair {
  /** Null: before the first version there is nothing. */
  from: number | null
  to: number
  /** The branch that `from` is a version of (BLD-8). Null or left out: the same one as `to`. */
  of?: string | null
}

const versionIn = (text: string): number | null => (/^[1-9]\d*$/.test(text) && Number(text) <= STUDIO_PROJECT_LIMITS.versionNumber ? Number(text) : null)

/**
 * `?from=3&to=7` compares two versions, and `?to=1` a version with nothing. `?from=3` compares with the newest one, so that a link from
 * "this version runs in a Runtime now" does not have to know it. `?of=<id>&from=3`: version 3 of that branch. Null: the list of versions.
 */
export function pairOf(query: URLSearchParams, newest: number): Pair | null {
  const [from, to] = [query.get('from'), query.get('to')]
  if (!from && !to) return null
  const pair = { from: from ? versionIn(from) : null, to: to ? versionIn(to) : newest }
  if (pair.to === null || (from && pair.from === null)) return null
  const of = query.get('of') ?? ''
  return { from: pair.from, to: pair.to, ...(pair.from !== null && isId(of) && { of: of.toLowerCase() }) }
}

export type Place = Pair & { form?: Form } & { [name in 'file' | 'line' | 'side' | 'workflow' | 'step']?: string | null }

export function comparisonPath(orgSlug: string, projectId: string, { from, to, of = null, form = FORMS[0], ...rest }: Place): string {
  return studioProjectPath(orgSlug, projectId, 'versions', { of: from === null ? null : of, from: from === null ? null : String(from), to: String(to), show: form === FORMS[0] ? null : form, ...rest })
}

// --- In words ---------------------------------------------------------------------------------------------------------------------------

/** What nobody can judge stands beside what is riskier. */
export const SECTIONS = ['riskier', 'neutral', 'safer'] as const
export type SectionName = (typeof SECTIONS)[number]

export interface Entry {
  change: StudioChange
  sentence: Sentence
  /** Where it is inside the file: the step, and the field of its form. */
  inside: string[]
}
/** The changes of one file: "Action Refund a customer". */
export interface Group {
  file: string
  title: string
  entries: Entry[]
}
export interface Section {
  name: SectionName
  /** How many there are, also those that the answer had no room for. */
  total: number
  groups: Group[]
}

export type TitlesOf = (workflow: string | undefined) => StepTitles
/** The titles of the steps of each workflow, for the conditions in a sentence. */
export function stepTitles(model: PackageModel): TitlesOf {
  const known = new Map<string, StepTitles>()
  return (id) => {
    const workflow = id !== undefined && Object.hasOwn(model.workflows, id) ? model.workflows[id] : undefined
    if (!workflow) return new Map()
    let titles = known.get(id!)
    if (!titles) {
      const found = new Map<string, string>()
      walkSteps(workflow as Workflow, (step) => found.set(step.id, step.title))
      known.set(id!, (titles = found))
    }
    return titles
  }
}

export const entryOf = (change: StudioChange, t: TFunction, titles: TitlesOf): Entry =>
  ({ change, sentence: sentenceOf(change, t, titles(change.part === 'workflows' ? change.id : undefined)), inside: placesOf(change, t).slice(1) })

/** In the order of the answer: what may do most stands first, and the changes of one file stand together. */
export function sectionsOf({ changes, total }: Pick<StudioComparison, 'changes' | 'total'>, t: TFunction, titles: TitlesOf): Section[] {
  const sections = SECTIONS.map((name) => ({ name, total: name === 'riskier' ? total.riskier + total.unclear : total[name], groups: new Map<string, Group>() }))
  for (const change of changes) {
    const { groups } = sections.find(({ name }) => name === (change.risk === 'unclear' ? 'riskier' : change.risk))!
    let group = groups.get(change.file)
    if (!group) groups.set(change.file, (group = { file: change.file, title: placesOf(change, t)[0]!, entries: [] }))
    group.entries.push(entryOf(change, t, titles))
  }
  return sections.map((section) => ({ ...section, groups: [...section.groups.values()] }))
}

const plainText = (text: string) => lowerCase(text.normalize('NFKC'))
/** Every word must be there: in the sentence, in what stands below it, in its place or in the names of those who made it. */
export function filterSections(sections: readonly Section[], query: string, makers: (change: StudioChange) => string): Section[] {
  const words = plainText(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...sections]
  const fits = (group: Group, { change, sentence, inside }: Entry) => {
    const { below } = sentence
    const text = plainText([group.title, group.file, ...inside, textOf(sentence), below?.before, below?.after, ...(below?.words ?? []).map((piece) => piece.text), makers(change)].join(' '))
    return words.every((word) => text.includes(word))
  }
  return sections.map((section) => {
    const groups = section.groups.map((group) => ({ ...group, entries: group.entries.filter((entry) => fits(group, entry)) })).filter(({ entries }) => entries.length > 0)
    return { ...section, groups }
  })
}
export const countOf = (sections: readonly Section[]): number => sections.reduce((sum, { groups }) => sum + groups.reduce((all, { entries }) => all + entries.length, 0), 0)

// --- In the picture ---------------------------------------------------------------------------------------------------------------------

export const MARKS = ['new', 'deleted', 'changed', 'moved', 'movedChanged', 'uses'] as const
/** `uses`: the step is the same, but what it uses says something else, such as the limit of its action. */
export type Mark = (typeof MARKS)[number]

/** The files that a step uses, by the field of the step that names them. */
const USED = { action: 'actions', agent: 'agents', read: 'reads', rule: 'rules', workflow: 'workflows' } as const

/** The new ids by the older ones. */
const renamed = (changes: readonly StudioChange[], key: string): Map<string, string> =>
  new Map(changes.filter((change) => change.key === key && change.kind === 'renamed').map(({ before, after }) => [String(before), String(after)]))

export interface WorkflowPair {
  /** Its id in the newer version, or in the older one when it was deleted. */
  id: string
  title: string
  before: string | null
  after: string | null
  /** Changes in its file. */
  changes: number
}

/** The workflows of both versions, those with a change first. A file with a mistake is there too. */
export function workflowPairs(before: PackageFiles, after: PackageFiles, changes: readonly StudioChange[]): WorkflowPair[] {
  const newId = renamed(changes, 'workflow')
  const count = Map.groupBy(changes.filter(({ part }) => part === 'workflows'), ({ id }) => id)
  const pairs = new Map<string, WorkflowPair>(workflowsOf(after).map(({ id, title }) => [id, { id, title, before: null, after: id, changes: count.get(id)?.length ?? 0 }]))
  for (const { id, title } of workflowsOf(before)) {
    const same = pairs.get(newId.get(id) ?? id)
    if (same) same.before = id
    else pairs.set(id, { id, title, before: id, after: null, changes: count.get(id)?.length ?? 0 })
  }
  return [...pairs.values()].sort((a, b) => Number(b.changes > 0) - Number(a.changes > 0) || a.title.localeCompare(b.title))
}

export interface StepMark {
  mark: Mark
  changes: StudioChange[]
}

export type MarkOf = (step: Pick<PictureStep, 'id' | 'known' | 'value'>) => StepMark | null

/** What happened to each step of a workflow, asked for the steps of one of the two versions. Null when a file with a mistake keeps it from being known. */
export function stepMarks(pair: WorkflowPair, before: PackageModel, after: PackageModel, changes: readonly StudioChange[], side: Side): MarkOf | null {
  const isUnknown = (model: PackageModel, id: string | null) => id !== null && !Object.hasOwn(model.workflows, id)
  if (isUnknown(before, pair.before) || isUnknown(after, pair.after)) return null
  const idsOf = (model: PackageModel, id: string | null) => {
    const ids = new Set<string>()
    if (id !== null) walkSteps(model.workflows[id] as Workflow, (step) => ids.add(step.id))
    return ids
  }
  const here = changes.filter(({ part, id }) => part === 'workflows' && id === pair.id)
  const newId = renamed(here, 'step')
  const old = new Set([...idsOf(before, pair.before)].map((id) => newId.get(id) ?? id))
  const now = idsOf(after, pair.after)
  const ofStep = Map.groupBy(here, ({ inside }) => inside.findLast(({ what }) => what === 'step')?.id)
  const ofFile = Map.groupBy(changes, ({ part, id }) => `${part}/${id}`)
  return ({ id: shown, known, value }) => {
    if (!shown) return null
    const id = side === 'before' ? (newId.get(shown) ?? shown) : shown
    const own = ofStep.get(id) ?? []
    if (side === 'after' && !old.has(id)) return { mark: 'new', changes: own }
    if (side === 'before' && !now.has(id)) return { mark: 'deleted', changes: own }
    const field = known && Object.hasOwn(USED, known) ? (known as keyof typeof USED) : null
    const used = field ? (ofFile.get(`${USED[field]}/${String(value[field])}`) ?? []) : []
    if (own.length === 0) return used.length > 0 ? { mark: 'uses', changes: used } : null
    const isMoved = own.some(({ key, kind }) => key === 'step' && kind === 'moved')
    return { mark: !isMoved ? 'changed' : own.length === 1 ? 'moved' : 'movedChanged', changes: [...own, ...used] }
  }
}

/** The steps of the older version that are not in the newer one, which its picture cannot show. */
export function deletedSteps(pair: WorkflowPair, before: PackageModel, after: PackageModel, changes: readonly StudioChange[]): number {
  const markOf = pair.before === null ? null : stepMarks(pair, before, after, changes, 'before')
  if (!markOf) return 0
  let count = 0
  walkSteps(before.workflows[pair.before!] as Workflow, ({ id }) => {
    if (markOf({ id, known: null, value: {} })?.mark === 'deleted') count++
  })
  return count
}

// --- In the files -----------------------------------------------------------------------------------------------------------------------

export interface FilePair {
  path: string
  what: 'new' | 'deleted' | 'changed'
}

/** The files with another content, by their names. */
export function filePairs(before: ReadonlyArray<Pick<StudioFileInfo, 'path' | 'sha256'>>, after: ReadonlyArray<Pick<StudioFileInfo, 'path' | 'sha256'>>): FilePair[] {
  const [old, now] = [new Map(before.map(({ path, sha256 }) => [path, sha256])), new Map(after.map(({ path, sha256 }) => [path, sha256]))]
  return [...new Set([...old.keys(), ...now.keys()])].sort().flatMap((path): FilePair[] => {
    if (old.get(path) === now.get(path)) return []
    return [{ path, what: !old.has(path) ? 'new' : !now.has(path) ? 'deleted' : 'changed' }]
  })
}

/** Lines that are different with some around them, or lines that are the same and were left out. */
export type Hunk = { lines: DiffLine[]; hidden: false } | { lines: DiffLine[]; hidden: true }
const AROUND = 3

export function hunksOf(before: string, after: string): Hunk[] {
  const lines = diffLines(before, after)
  const near = new Uint8Array(lines.length)
  lines.forEach(({ kind }, index) => {
    if (kind !== 'same') near.fill(1, Math.max(0, index - AROUND), index + AROUND + 1)
  })
  const hunks: Hunk[] = []
  let start = 0
  for (let index = 1; index <= lines.length; index++) {
    if (index < lines.length && near[index] === near[start]) continue
    // Hiding a few lines helps nobody
    hunks.push({ lines: lines.slice(start, index), hidden: near[start] === 0 && index - start > AROUND })
    start = index
  }
  return hunks
}
/** Characters of a line that are drawn. */
const LONGEST_LINE = 5_000
const BEFORE_CUT = 200
/** Where the drawn part of a very long line begins and ends: at what is different from the line that stood there before. */
export function cutLine(lines: readonly DiffLine[], index: number): { from: number; to: number } {
  const { kind, text } = lines[index]!
  if (text.length <= LONGEST_LINE) return { from: 0, to: text.length }
  let from = 0
  if (kind !== 'same') {
    // The removed lines of a place stand before the added ones, so the partner is as far from the first of its kind as this one
    const isRemoved = kind === 'removed'
    let first = index
    while (lines[first - 1]?.kind === kind) first--
    let other = first
    if (isRemoved) while (lines[other]?.kind === 'removed') other++
    else while (lines[other - 1]?.kind === 'removed') other--
    const partner = lines[other + index - first]
    if (partner && partner.kind === (isRemoved ? 'added' : 'removed')) {
      let same = 0
      while (same < text.length && text[same] === partner.text[same]) same++
      from = Math.max(0, Math.min(same - BEFORE_CUT, text.length - LONGEST_LINE))
    }
  }
  return { from, to: from + LONGEST_LINE }
}
/** The hunk with this line of one side. */
export const holdsLine = ({ lines }: Hunk, side: Side, line: number): boolean => lines.some(({ oldNo, newNo }) => (side === 'before' ? oldNo : newNo) === line)
