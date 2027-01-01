/**
 * What a new step and a new thing say before the person has filled them in. Only what follows from their kind, or from the project, stands
 * there. Everything that is a decision is missing, and the form says so: nobody should overlook a value that looks harmless.
 */
import { idFrom, type Command, type NewStep } from '@nexgile/agent-spec/edit'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { GROUP_OF_PART, type GroupsOn } from '@nexgile/agent-spec/new-parts'
import { filePath, isScriptLanguage, PACKAGE_PARTS, PART_NAMES, partOfPath, type Json, type PartName, type ScriptLanguage, type StepKind } from '@nexgile/agent-spec/schema'
import { newFile } from '@nexgile/agent-spec/starters'
import { dateTimeFormat } from '../../format'
import { serverNow } from '../../server-clock'

/** Steps with others inside have a place for them from the beginning. */
const INSIDE: Partial<Record<StepKind, Record<string, Json>>> = {
  choose: { branches: [{ id: 'branch', steps: [] }] },
  parallel: { branches: [{ id: 'branch', steps: [] }, { id: 'branch-2', steps: [] }] },
  each: { steps: [] },
  repeat: { steps: [] },
}
export const newStep = (kind: StepKind, title: string, more: Record<string, Json> = {}): NewStep => ({ title, kind, ...more, ...structuredClone(INSIDE[kind]) })

/** A new step with code begins with its file, whose first lines a person goes on with. Both have the name that comes from the title. */
export function newScript(language: ScriptLanguage, title: string, files: PackageFiles, day: string): { file: Command; step: NewStep } {
  const id = idOf(title, language, new Set(idsOf(files, language)))
  return { file: { do: 'addThing', part: language, id, value: newFile(language, id, files, day) }, step: newStep('script', title, { language, script: id }) }
}

/** The kinds that a person makes on the canvas, in the order of a new project. The head and what stands in one file are there once. */
export const isNamed = (part: PartName): boolean => PACKAGE_PARTS[part].after !== undefined || part === 'connections' || part === 'models'
/**
 * The kinds in the lists of what a project has, and of what can be made. A note is written on the picture, where it stands (`../notes`),
 * and a file of a skill belongs to its skill.
 */
export const LISTED_PARTS: readonly PartName[] = PART_NAMES.filter((part) => part !== 'notes' && part !== 'skillFiles')
const isOffered = (part: PartName, on: GroupsOn): boolean => !Object.hasOwn(GROUP_OF_PART, part) || on.has(GROUP_OF_PART[part as keyof typeof GROUP_OF_PART])
/** Those of a project. Where the switch of a kind is off, only a project that has one already lists it. */
export const partsListed = (files: PackageFiles, on: GroupsOn): PartName[] => LISTED_PARTS.filter((part) => isOffered(part, on) || idsOf(files, part).length > 0)
/** Whether a skill may get a file of its own: as above, a project that has one goes on with it. */
export const takesSkillFiles = (files: PackageFiles, on: GroupsOn): boolean => isOffered('skillFiles', on) || idsOf(files, 'skillFiles').length > 0

/** The name of a template from the name of its file: "Claim letter.DOCX" becomes "claim-letter.docx". */
export function templateName(file: string, taken: ReadonlySet<string> = new Set()): string {
  const [, stem = file, ending = ''] = /^(.*?)(\.[^.]*)?$/s.exec(file)!
  const end = ending.toLowerCase()
  return `${idFrom(stem, 'template', new Set([...taken].filter((name) => name.endsWith(end)).map((name) => name.slice(0, name.length - end.length))))}${end}`
}

const NO_FIELDS = { type: 'object', properties: {}, required: [] } satisfies Json

/** Today where the person is, as the year, the month and the day. */
export const today = (): string => new Date(serverNow() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10)

/**
 * The first day of a new entry of the business map, so that it holds at once. Whatever uses it asks what day it is by a clock of the project: an
 * agent by that of its conversations, a workflow by its own. In the morning in Sydney it is still the day before in Berlin, and an entry "from
 * today on" would be refused there until the evening. So: the earliest of today where the person is, in UTC, and by each clock of the project.
 */
export function startsOn(files: PackageFiles): string {
  const now = new Date(serverNow())
  const clocks = [
    ...idsOf(files, 'agents').map((id) => (lookAt(files, filePath('agents', id))?.value as { chat?: { time_zone?: unknown } } | null | undefined)?.chat?.time_zone),
    ...idsOf(files, 'workflows').map((id) => (lookAt(files, filePath('workflows', id))?.value as { time_zone?: unknown } | null | undefined)?.time_zone),
  ]
  const days = [...new Set(clocks)].flatMap((timeZone) => {
    if (typeof timeZone !== 'string') return []
    // a zone that somebody wrote by hand may be none
    try { return [dateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)] } catch { return [] }
  })
  return [today(), now.toISOString().slice(0, 10), ...days].sort()[0]!
}

export interface NewThing {
  title: string
  files: PackageFiles
  /** From which an entry holds: `startsOn`. Of a note: when it was written. */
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
    case 'examples':
    case 'links':
    // In which sources a thing lies, and what a word means, is the decision too
    case 'things':
    case 'words': return { title, ...entry }
    case 'connections': return { title }
    case 'models': return title === id ? {} : { description: title }
    case 'skills': return { description: title, body: '' }
    case 'documents': return { title, body: '' }
    // What it asks and how it counts are decisions, so the form asks for them
    case 'judges':
    // Who somebody is, and what they want of whom, are decisions too
    case 'personas':
    case 'wishes': return { title }
    case 'facts': return { things: {}, facts: [] }
    case 'tests': return { title, ...(workflow !== undefined && { workflow }), input: {}, expect: {} }
    // Texts of their own kind. A policy and a note name what is there: an agent and a read, a workflow.
    case 'policies':
    case 'python':
    case 'javascript':
    case 'tables':
    case 'notes': return newFile(part, id, files, day)
    // Such a file comes with its skill, and is written in the code
    case 'skillFiles': return ''
    // It is made in Word, Excel or PowerPoint, and chosen as a file
    case 'templates': return ''
    case 'manifest': return { format: 'nexgile.agents/v1', name: id, version: '0.1.0', title }
  }
}

/** The id that a title gives, such as `book-refund`. A title without a letter for it has the word of its kind. */
export const idOf = (title: string, part: PartName, taken: ReadonlySet<string>): string => idFrom(title, isScriptLanguage(part) ? 'script' : part === 'policies' ? 'policy' : part.replace(/s$/, ''), taken)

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
