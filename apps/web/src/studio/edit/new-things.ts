/**
 * What a new step and a new thing say before the person has filled them in. Only what follows from their kind, or from the project, stands
 * there. Everything that is a decision is missing, and the form says so: nobody should overlook a value that looks harmless.
 */
import { idFrom, type NewStep } from '@nexgile/agent-spec/edit'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, PACKAGE_PARTS, PART_NAMES, partOfPath, type Json, type PartName, type StepKind } from '@nexgile/agent-spec/schema'
import { newFile } from '@nexgile/agent-spec/starters'

/** Steps with others inside have a place for them from the beginning. */
const INSIDE: Partial<Record<StepKind, Record<string, Json>>> = {
  choose: { branches: [{ id: 'branch', steps: [] }] },
  parallel: { branches: [{ id: 'branch', steps: [] }, { id: 'branch-2', steps: [] }] },
  each: { steps: [] },
  repeat: { steps: [] },
}
export const newStep = (kind: StepKind, title: string, more: Record<string, Json> = {}): NewStep => ({ title, kind, ...more, ...structuredClone(INSIDE[kind]) })

/** The kinds that a person makes on the canvas, in the order of a new project. The head and what stands in one file are there once. */
export const isNamed = (part: PartName): boolean => PACKAGE_PARTS[part].after !== undefined || part === 'connections' || part === 'models'
/** The kinds in the lists of what a project has, and of what can be made. A note is written on the picture, where it stands (`../notes`). */
export const LISTED_PARTS: readonly PartName[] = PART_NAMES.filter((part) => part !== 'notes')

const NO_FIELDS = { type: 'object', properties: {}, required: [] } satisfies Json

/** Today where the person is, as the year, the month and the day. */
export const today = (): string => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10)

export interface NewThing {
  title: string
  files: PackageFiles
  /** As the year, the month and the day. */
  day: string
  /** The workflow on the page, for a test. */
  workflow?: string
  timeZone?: string
}

/** Who is responsible for the project, as its head says. */
export function ownerOf(files: PackageFiles): string | undefined {
  const { owner } = (lookAt(files, filePath('manifest'))?.value ?? {}) as { owner?: unknown }
  return typeof owner === 'string' ? owner : undefined
}

/** The value of a new thing for `addThing`. */
export function newThing(part: PartName, id: string, { title, files, day, workflow, timeZone = 'UTC' }: NewThing): Json {
  const owner = ownerOf(files)
  /** The last lines of each entry of the business map. Who said it is asked for. */
  const entry = { state: 'draft', ...(owner !== undefined && { owner }), valid: { from: day, until: null } }
  switch (part) {
    case 'agents': return { title, mode: 'read', tools: [], input: NO_FIELDS, output: NO_FIELDS }
    case 'workflows': return { title, time_zone: timeZone, case: { key: '${run.id}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: NO_FIELDS, steps: [] }
    case 'objects': return { title, key: [], fields: {}, ...entry }
    case 'reads':
    case 'actions':
    case 'rules': return { title, input: NO_FIELDS, output: NO_FIELDS, ...entry }
    // What is counted, and over which rows, is the decision itself
    case 'numbers':
    case 'links': return { title, ...entry }
    case 'connections': return { title }
    case 'models': return title === id ? {} : { description: title }
    case 'skills': return { description: title, body: '' }
    case 'documents': return { title, body: '' }
    // What it asks and how it counts are decisions, so the form asks for them
    case 'judges': return { title }
    case 'facts': return { things: {}, facts: [] }
    case 'tests': return { title, ...(workflow !== undefined && { workflow }), input: {}, expect: {} }
    // Texts of their own kind, which name what is there: an agent and a read, a workflow
    case 'policies':
    case 'notes': return newFile(part, id, files, day)
    case 'manifest': return { format: 'nexgile.agents/v1', name: id, version: '0.1.0', title }
  }
}

/** The id that a title gives, such as `book-refund`. */
export const idOf = (title: string, part: PartName, taken: ReadonlySet<string>): string => idFrom(title, part === 'policies' ? 'policy' : part.replace(/s$/, ''), taken)

/** The ids of the things of this kind that the package has. */
export function idsOf(files: PackageFiles, part: PartName): string[] {
  if (part === 'connections' || part === 'models') {
    const value = lookAt(files, filePath(part))?.value as Record<string, unknown> | undefined
    const entries = value?.[part]
    return typeof entries === 'object' && entries !== null ? Object.keys(entries) : []
  }
  return [...files.keys()].flatMap((path) => {
    const place = partOfPath(path)
    return place?.part === part && place.id !== undefined ? [place.id] : []
  }).sort()
}
