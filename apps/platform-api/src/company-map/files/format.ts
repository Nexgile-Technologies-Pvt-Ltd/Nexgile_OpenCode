/**
 * The company map as files (USE-9, docs/cloud/company-map-as-code.md): how each entry is called and written, and what a set of files says. Pure: it runs on a thread (`worker.ts`), because ten thousand
 * files take seconds.
 *
 * Each entry has a file in the format of a package, `ontology/numbers/turnover.yaml`. Two things are not in a package: a match across two lists has a folder of its own, and the head `company-map.yaml`
 * says to which area an entry belongs, which is no part of what it says. The same map gives the same bytes, whoever asks and whenever: nothing about a state, an approval or a day stands in them.
 */
import { MatchEntrySchema } from '@nexgile/data-across/match'
import { canonicalText, type EntryContent } from '@nexgile/agent-ontology/entry'
import { readYamlFile, yamlFileOf, type PackageFiles, type YamlProblem } from '@nexgile/agent-spec/files'
import { idProblem, PACKAGE_PARTS, readPart, type PartName } from '@nexgile/agent-spec/schema'
import { COMPANY_MAP_KINDS, COMPANY_MAP_LIMITS, noBidiControls, type CompanyMapKey, type CompanyMapKind } from '@nexgile/platform-client'
import { z } from 'zod'

export const HEAD = 'company-map.yaml'
const FORMAT = 'nexgile.company-map/v1'
const ROOT = 'ontology/'

const FOLDERS: Readonly<Record<CompanyMapKind, string>> = { object: 'objects', link: 'links', number: 'numbers', read: 'reads', rule: 'rules', action: 'actions', example: 'examples', thing: 'things', word: 'words', match: 'matches' }
const KIND_OF: ReadonlyMap<string, CompanyMapKind> = new Map(COMPANY_MAP_KINDS.map((kind) => [FOLDERS[kind], kind]))
/** What the file of an entry of this kind can say. */
export const schemaOf = (kind: CompanyMapKind): z.ZodType => (kind === 'match' ? MatchEntrySchema : PACKAGE_PARTS[FOLDERS[kind] as PartName].schema as z.ZodType)

export const fileOf = ({ kind, id }: CompanyMapKey): string => `${ROOT}${FOLDERS[kind]}/${id}.yaml`
/** The entry of a file, or null: no entry has a file of this name. */
export function keyOfFile(path: string): CompanyMapKey | null {
  const [, folder, id] = /^ontology\/([a-z]+)\/([^/]+)\.yaml$/.exec(path) ?? []
  const kind = folder === undefined ? undefined : KIND_OF.get(folder)
  return kind && id !== undefined ? { kind, id } : null
}

const AREA = z.string().trim().min(1).max(COMPANY_MAP_LIMITS.areaChars).refine((text) => !/[\n\r]/.test(text) && noBidiControls(text), { message: 'has to be one line' })
const HeadSchema = z.strictObject({ format: z.string(), areas: z.record(z.string(), AREA).optional() })

/** An entry as the files have it. */
export interface FiledEntry extends CompanyMapKey {
  content: EntryContent
  area: string | null
}

/** What no file says: what a program writes into an entry. */
const withoutState = ({ state: _state, approved: _approved, ...content }: Record<string, unknown>): Record<string, unknown> => content

/** An entry that is larger than a file can be. */
export class NoFile extends Error {
  constructor(readonly key: CompanyMapKey) { super('this entry does not fit into a file') }
}

export const bytesOfEntry = ({ kind, content }: Pick<FiledEntry, 'kind' | 'content'>, before?: Uint8Array): Uint8Array => yamlFileOf(withoutState(content), schemaOf(kind), before)

/** The text of a head that says nothing about areas yet. Null: it does, or it is written in a way that this does not know. */
function withoutAreas(before: Uint8Array): string | null {
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(before)
  return /^\uFEFF?format: *\S+[ \t]*\r?$/m.test(text) && !/areas|[\0\uFFFD{]|^(\.\.\.|---)/m.test(text) ? text : null
}
export function headOf(entries: ReadonlyArray<Omit<FiledEntry, 'content'>>, before?: Uint8Array): Uint8Array {
  const areas = entries.flatMap(({ kind, id, area }) => (area === null ? [] : [[`${kind}/${id}`, area] as const])).sort(([left], [right]) => (left < right ? -1 : 1))
  const start = before ? withoutAreas(before) : `format: ${FORMAT}\n`
  if (start === null || areas.length === 0) return yamlFileOf({ format: FORMAT, ...(areas.length > 0 && { areas: Object.fromEntries(areas) }) }, HeadSchema, before)
  // a line for each entry, also for two of them: two people who add one each do not change the same line
  const lines = new TextDecoder().decode(yamlFileOf(Object.fromEntries(areas), undefined)).trimEnd().split('\n')
  const end = start.includes('\r\n') ? '\r\n' : '\n'
  return new TextEncoder().encode([`${start}${start.endsWith('\n') ? '' : end}areas:`, ...lines.map((line) => `  ${line}`), ''].join(end))
}

/** The files of these entries. Throws `NoFile`. */
export function filesOfMap(entries: readonly FiledEntry[]): Map<string, Uint8Array> {
  const files = new Map([[HEAD, headOf(entries)]])
  for (const entry of entries) {
    const bytes = bytesOfEntry(entry)
    if (bytes.byteLength > PACKAGE_FILE_BYTES) throw new NoFile({ kind: entry.kind, id: entry.id })
    files.set(fileOf(entry), bytes)
  }
  return files
}
/** As a reader takes it: `PACKAGE_LIMITS.fileBytes`. */
export const PACKAGE_FILE_BYTES = 1024 * 1024

/** An entry for a file that is there already, or that is new. */
export interface InPlace {
  path: string
  entry: FiledEntry
  before?: Uint8Array
}
/** These files as they have to be now: what people wrote around an entry, such as a remark, stays. `head`: the areas of all entries. Throws `NoFile`. */
export function filesInPlace(files: readonly InPlace[], head: { path: string; before?: Uint8Array; areas: ReadonlyArray<Omit<FiledEntry, 'content'>> } | null): Map<string, Uint8Array> {
  const written = new Map(files.map(({ path, entry, before }) => {
    const bytes = bytesOfEntry(entry, before)
    if (bytes.byteLength > PACKAGE_FILE_BYTES) throw new NoFile({ kind: entry.kind, id: entry.id })
    return [path, bytes] as const
  }))
  if (head) written.set(head.path, headOf(head.areas, head.before))
  return written
}

// ── in ───────────────────────────────────────────────────────────────────────

/** A mistake in a file: where it stands, and the field as `in.erp.key`. Without a line: it is about the file as a whole. */
export interface FileMistake {
  file: string
  line: number | null
  column: number | null
  field: string
  message: string
}
export interface ReadFile extends FiledEntry {
  /** As whoever sent it calls it. */
  file: string
  /** It says that it is approved, or in another state. Only people decide that, so it is not taken. */
  saysState: boolean
  /** What is missing or wrong in it by the format of such a file. An entry that the map has with just these words is no mistake. */
  mistakes: FileMistake[]
}
export interface ReadMap {
  entries: ReadFile[]
  /** Files that nobody can read as an entry. */
  mistakes: FileMistake[]
  /** Files that are none of the map, such as a README. */
  others: string[]
  hasHead: boolean
  /** What the head says about areas, by `number/turnover`, also of entries that have no file here. */
  areas: Record<string, string>
}

const fieldOf = (path: readonly (string | number)[]): string => path.join('.')
const mistakeAt = (file: string, { path, message, line, column }: YamlProblem): FileMistake => ({ file, line, column, field: fieldOf(path), message })
const mistakeIn = (file: string, message: string, field = ''): FileMistake => ({ file, line: null, column: null, field, message })
const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** macOS and Windows do not tell small letters from capital ones, and both endings of YAML are in use. */
const plainPath = (path: string): string => path.toLowerCase().replace(/\.yml$/, '.yaml')
export const isHead = (path: string): boolean => plainPath(path) === HEAD
/** Whether somebody means this file as one of the map, rightly or not. */
export const isOfMap = (path: string): boolean => isHead(path) || (plainPath(path).startsWith(ROOT) && !plainPath(path).endsWith('.md'))
/** The entry that a file is, as `readMap` takes its name. */
export const keyOfPath = (path: string): CompanyMapKey | null => keyOfFile(plainPath(path))
const FOLDER_NAMES = [...KIND_OF.keys()].map((folder) => `"${ROOT}${folder}/"`).join(', ')

function wrongPlace(path: string): string {
  if (path.split('/').includes('..') || path.startsWith('/')) return 'This name leads out of its folder.'
  if (!/^ontology\/[^/]+\/[^/]+$/i.test(path)) return `An entry has its file in a folder of its kind: ${FOLDER_NAMES}.`
  return /\.yaml$/.test(plainPath(path)) ? `There is no folder "${path.slice(0, path.lastIndexOf('/') + 1)}". Possible are ${FOLDER_NAMES}.` : 'The file of an entry ends with ".yaml".'
}

/** What these files say, by their paths from the folder in which the head or `ontology` stands. */
export function readMap(files: PackageFiles): ReadMap {
  const entries: ReadFile[] = []
  const mistakes: FileMistake[] = []
  const others: string[] = []
  const areas = new Map<string, { area: string; line: number; column: number }>()
  let head: string | null = null
  /** The files of entries, by the name that they have on every system. */
  const taken = new Map<string, string>()
  for (const [file, bytes] of files) {
    const path = plainPath(file)
    if (path === HEAD) {
      if (head !== null) { mistakes.push(mistakeIn(file, `"${head}" is there as well. The two are one file.`)); continue }
      head = file
      readHead(file, bytes, areas, mistakes)
      continue
    }
    if (!path.startsWith(ROOT) || path.endsWith('.md')) { others.push(file); continue }
    const key = keyOfFile(path)
    if (!key) { mistakes.push(mistakeIn(file, wrongPlace(file))); continue }
    const twin = taken.get(path)
    taken.set(path, twin ?? file)
    if (twin !== undefined) { mistakes.push(mistakeIn(file, `"${twin}" is there as well. The two are one file on Windows and on macOS.`)); continue }
    const wrongId = idProblem(key.id)
    if (wrongId !== null) { mistakes.push(mistakeIn(file, wrongId)); continue }
    const read = readEntry(file, key, bytes)
    if ('problems' in read) mistakes.push(...read.problems)
    else entries.push({ ...read, area: areas.get(`${key.kind}/${key.id}`)?.area ?? null })
  }
  // the head can come after the files that it speaks of
  const known = new Map(entries.map((entry) => [`${entry.kind}/${entry.id}`, entry]))
  for (const [name, { area }] of areas) { const entry = known.get(name); if (entry) entry.area = area }
  return { entries, mistakes, others, hasHead: head !== null, areas: Object.fromEntries([...areas].map(([name, { area }]) => [name, area])) }
}

function readHead(file: string, bytes: Uint8Array, areas: Map<string, { area: string; line: number; column: number }>, mistakes: FileMistake[]): void {
  const { value, problems, place } = readYamlFile(bytes)
  if (problems.length > 0) { mistakes.push(...problems.map((problem) => mistakeAt(file, problem))); return }
  const read = readPart(HeadSchema, value)
  if (!read.ok) { mistakes.push(...read.problems.map((problem) => mistakeAt(file, place(problem)))); return }
  if (read.value.format !== FORMAT) { mistakes.push(mistakeAt(file, place({ path: ['format'], code: 'wrong_value', message: `These files have the format "${read.value.format}", and this version knows "${FORMAT}".` }))); return }
  for (const [name, area] of Object.entries(read.value.areas ?? {})) {
    const at = place({ path: ['areas', name], code: 'wrong_value', message: 'An area belongs to an entry, which is written like "number/turnover".' })
    const [kind, id, more] = name.split('/')
    if (id === undefined || more !== undefined || !(COMPANY_MAP_KINDS as readonly string[]).includes(kind!)) mistakes.push(mistakeAt(file, at))
    else areas.set(name, { area: area.trim(), line: at.line, column: at.column })
  }
}

/** Where the value stands that no entry can have. */
function strangeIn(value: unknown, path: string[] = []): string[] | null {
  if (typeof value !== 'object' || value === null) { try { canonicalText([value]); return null } catch { return path } }
  for (const [name, inner] of Object.entries(value)) { const found = strangeIn(inner, [...path, name]); if (found) return found }
  return null
}

type Place = ReturnType<typeof readYamlFile>['place']

function readEntry(file: string, key: CompanyMapKey, bytes: Uint8Array): Omit<ReadFile, 'area'> | { problems: FileMistake[] } {
  const { value, problems, place } = readYamlFile(bytes)
  return problems.length > 0 ? { problems: problems.map((problem) => mistakeAt(file, problem)) } : entryIn(file, key, value, place)
}

/** One entry of which somebody sends the content of its file, and not the file. */
export function readContent(key: CompanyMapKey, value: Record<string, unknown>): ReadMap {
  const file = fileOf(key)
  const wrongId = idProblem(key.id)
  const read = wrongId === null ? entryIn(file, key, value, (problem) => ({ ...problem, line: 1, column: 1 })) : { problems: [mistakeIn(file, wrongId, 'id')] }
  return 'problems' in read ? { entries: [], mistakes: read.problems, others: [], hasHead: false, areas: {} } : { entries: [{ ...read, area: null }], mistakes: [], others: [], hasHead: false, areas: {} }
}

/** What stands in the file of an entry. */
function entryIn(file: string, key: CompanyMapKey, value: unknown, place: Place): Omit<ReadFile, 'area'> | { problems: FileMistake[] } {
  const at = (path: string[], message: string, code: 'wrong_value' | 'wrong_type' = 'wrong_value') => mistakeAt(file, place({ path, code, message }))
  if (!isGroup(value)) return { problems: [at([], 'The file of an entry has fields, such as "title".', 'wrong_type')] }
  if (value.id !== undefined && value.id !== key.id) return { problems: [at(['id'], `This is "${String(value.id)}", but the file is called "${key.id}". Both have to be the same.`)] }
  const content = { id: key.id, ...withoutState(value) } as EntryContent
  // whoever approves reads what is there, and not what such a sign turns it into
  if (!noBidiControls(JSON.stringify(content))) return { problems: [at([], 'There is a sign in this file that turns the direction of the text around. Nobody sees it, so take it out.')] }
  try { canonicalText(content) } catch { return { problems: [at(strangeIn(content) ?? [], 'No entry can have a value like this, such as a number with a point. Write it as a text, in quotes.')] } }
  const read = readPart(schemaOf(key.kind), { ...content, state: 'draft' })
  return { ...key, file, content, saysState: value.state !== undefined || value.approved !== undefined, mistakes: read.ok ? [] : read.problems.map((problem) => mistakeAt(file, place(problem))) }
}

/** The line and the column of a field of this file, for a mistake that was found with the rest of the map. */
export function placeIn(bytes: Uint8Array, mistake: FileMistake, path: readonly string[]): FileMistake {
  const { line, column } = readYamlFile(bytes).place({ path: path.map((part) => (/^\d+$/.test(part) ? Number(part) : part)), code: 'wrong_value', message: '' })
  return { ...mistake, line, column }
}
