/**
 * From files to a package. A package is a map from path to bytes here: who has a disk, a Git repository or an archive brings the bytes
 * (ADK-2, RTM-6). A reader of a disk does not follow links.
 */
import {
  PACKAGE_FORMAT, PACKAGE_LIMITS, PACKAGE_PARTS, PART_NAMES, emptyPackage, filePath, partOfPath, readPackageParts,
  type AgentPackage, type Manifest, type PackageProblem, type PartName, type Problem,
} from '../schema/index.ts'
import type { PackageMemory } from './memory.ts'
import { pathProblem, samePaths } from './paths.ts'
import { decode, placesOf } from './text.ts'
import { offsetOf, quotesHint, readYaml, type YamlFile } from './yaml.ts'

/** The files of a package: from the path, with "/" between folders, to the bytes. */
export type PackageFiles = ReadonlyMap<string, Uint8Array>

/** What is wrong, and where. A problem with the package as a whole, or with the name of a file, has no line. */
export interface FileProblem extends PackageProblem {
  line?: number
  column?: number
}

/** A package that may lack its head and the files that cannot be read. */
export type PackageModel = Omit<AgentPackage, 'manifest'> & { manifest?: Manifest }

/** Files with what they say. `writePackage` compares a changed model with it. */
export interface OpenPackage<Model extends PackageModel = PackageModel> {
  /** Frozen: change a copy, for example with `structuredClone`, and give it to `writePackage`. */
  readonly model: Model
  readonly files: PackageFiles
  /** The files with a problem. They are not in the model, and `writePackage` gives them back as they are. */
  readonly broken: ReadonlySet<string>
}

export type ReadResult =
  | { ok: true; package: OpenPackage<AgentPackage>; problems: [] }
  /** `package` holds the files that are right, so that an editor can show them. Nothing may run from it. */
  | { ok: false; package: OpenPackage; problems: FileProblem[] }

/** The head of a Markdown file between two lines of `---`, and the text below it. */
const MARKDOWN = /^---[ \t]*\n((?:[\s\S]*?\n)?)---[ \t]*(?:\n((?:[ \t]*\n)*)([\s\S]*))?$/

export interface MarkdownFile {
  head: string
  headStart: number
  bodyStart: number
}
export function splitMarkdown(text: string): MarkdownFile | null {
  const parts = MARKDOWN.exec(text)
  if (!parts) return null
  return { head: parts[1]!, headStart: text.indexOf('\n') + 1, bodyStart: text.length - (parts[3]?.length ?? 0) }
}

interface Content {
  value: unknown
  yaml?: YamlFile
  /** Where the YAML begins in the text, and where the text of a Markdown file. */
  yamlStart: number
  bodyStart?: number
}

/** What a text says, as a value of the format. */
export function contentOf(format: 'yaml' | 'markdown' | 'text', text: string): Content | { message: string } {
  if (format === 'text') return { value: text, yamlStart: 0 }
  if (format === 'yaml') {
    const yaml = readYaml(text)
    return { value: yaml.value, yaml, yamlStart: 0 }
  }
  const parts = splitMarkdown(text)
  if (!parts) return { message: 'This file begins with a head between two lines of "---", with "name" and "description".' }
  const yaml = readYaml(parts.head)
  const { value } = yaml
  const whole = typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value, body: text.slice(parts.bodyStart) } : value
  if (!yaml.unreadable && Object.hasOwn((value ?? {}) as object, 'body')) {
    yaml.problems.push({ path: ['body'], code: 'unknown_field', offset: offsetOf(yaml.document, { path: ['body'], code: 'unknown_field' }), message: 'There is no field "body" here. The text stands below the second line of "---".' })
  }
  return { value: whole, yaml, yamlStart: parts.headStart, bodyStart: parts.bodyStart }
}

/** The line and the column of a place in a file, for a problem that another check has found (PKG-4). */
export function placeIn(files: PackageFiles, { file, path, code }: Pick<PackageProblem, 'file' | 'path' | 'code'>): { line: number; column: number } | undefined {
  return placesIn(files, file)?.({ path, code })
}
/** The same for many places of one file, which is read once. */
export function placesIn(files: PackageFiles, file: string): ((of: Pick<Problem, 'path' | 'code'>) => { line: number; column: number }) | undefined {
  const bytes = files.get(file)
  const part = partOfPath(file)
  if (!bytes || !part) return undefined
  const decoded = decode(bytes)
  if (!decoded.ok) return undefined
  const content = contentOf(PACKAGE_PARTS[part.part].format, decoded.file.text)
  if ('message' in content) return undefined
  const at = placesOf(decoded.file.text)
  return (of) => place(at, content, of)
}
/** The same for places in any file of a package. It reads each file once. */
export function placeFinder(files: PackageFiles): (spot: Pick<PackageProblem, 'file' | 'path' | 'code'>) => { line: number; column: number } | undefined {
  const read = new Map<string, ReturnType<typeof placesIn>>()
  return ({ file, path, code }) => {
    if (!read.has(file)) read.set(file, placesIn(files, file))
    return read.get(file)?.({ path, code })
  }
}
function place(at: ReturnType<typeof placesOf>, content: Content, problem: Pick<Problem, 'path' | 'code'>): { line: number; column: number } {
  if (content.bodyStart !== undefined && problem.path[0] === 'body' && problem.code !== 'unknown_field') return at(content.bodyStart)
  return at(content.yaml ? content.yamlStart + offsetOf(content.yaml.document, problem) : 0)
}

function freeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) freeze(item)
    Object.freeze(value)
  }
  return value
}

/**
 * Reads the files of a package. It gives every problem of every file, and never throws because of what a file holds. With a `memory` it reads
 * only the files that are new to it or have a mistake.
 */
export function readPackage(files: PackageFiles, memory?: PackageMemory): ReadResult {
  const problems: FileProblem[] = []
  const broken = new Set<string>()
  const refuse = (file: string, code: Problem['code'], message: string, more: Partial<FileProblem> = {}) => {
    broken.add(file)
    problems.push({ file, path: [], code, message, ...more })
  }
  const failed = (): ReadResult => ({ ok: false, package: { model: freeze({ ...emptyPackage(undefined as unknown as Manifest) }), files, broken: new Set(files.keys()) }, problems })

  if (files.size > PACKAGE_LIMITS.files) {
    problems.push({ file: '', path: [], code: 'too_large', message: `A package has at most ${PACKAGE_LIMITS.files} files. Here are ${files.size}.` })
    return failed()
  }
  const bytes = [...files.values()].reduce((sum, { byteLength }) => sum + byteLength, 0)
  if (bytes > PACKAGE_LIMITS.packageBytes) {
    problems.push({ file: '', path: [], code: 'too_large', message: `A package has at most ${PACKAGE_LIMITS.packageBytes} bytes (20 MB). Here are ${bytes}.` })
    return failed()
  }

  const paths = [...files.keys()].sort()
  for (const { path, other } of samePaths(paths.filter((path) => pathProblem(path) === null))) refuse(path, 'wrong_value', `"${other}" is there as well. The two differ only in capital letters, and are one file on Windows and macOS.`)

  const contents = new Map<string, { at: ReturnType<typeof placesOf>; content: Content }>()
  const value = emptyPackage(undefined as unknown as Manifest) as unknown as Record<string, unknown>
  const put = ({ part, id }: { part: PartName; id?: string }, content: unknown) => {
    if (id === undefined) value[part] = content
    else Object.defineProperty(value[part] as object, id, { value: content, enumerable: true, configurable: true, writable: true })
  }
  const known = new Set<unknown>()
  for (const path of paths) {
    const wrong = pathProblem(path)
    if (wrong) {
      refuse(path, 'wrong_value', wrong)
      continue
    }
    const place = partOfPath(path)!
    const before = memory?.right.get(files.get(path)!)
    if (before?.path === path) {
      known.add(before.value)
      put(place, before.value)
      continue
    }
    const { part } = place
    const decoded = decode(files.get(path)!)
    if (!decoded.ok) {
      refuse(path, decoded.code, decoded.message)
      continue
    }
    const { text } = decoded.file
    const content = contentOf(PACKAGE_PARTS[part].format, text)
    if ('message' in content) {
      refuse(path, 'wrong_value', content.message, { line: 1, column: 1 })
      continue
    }
    const at = placesOf(text)
    for (const { offset, ...problem } of content.yaml?.problems ?? []) refuse(path, problem.code, problem.message, { ...problem, ...at(content.yamlStart + offset) })
    if (content.yaml?.unreadable) continue
    contents.set(path, { at, content })
    put(place, content.value)
  }

  // A newer format has fields that this program does not know. One sentence about it is better than one for each field.
  const manifest = contents.get(filePath('manifest'))
  const format = (manifest?.content.value as { format?: unknown } | undefined)?.format
  if (typeof format === 'string' && format !== PACKAGE_FORMAT && /^nexgile\.agents\/v\d+$/.test(format)) {
    problems.length = 0
    const newer = Number(format.split('/v')[1]) > Number(PACKAGE_FORMAT.split('/v')[1])
    const problem = { path: ['format'], code: 'wrong_value' as const }
    problems.push({ file: filePath('manifest'), ...problem, ...place(manifest!.at, manifest!.content, problem), message: newer ? `This package has the format "${format}", and this program knows "${PACKAGE_FORMAT}". Use a newer version of the program.` : `This package has the old format "${format}". Raise it to "${PACKAGE_FORMAT}" first (migratePackage).` })
    return failed()
  }

  const spot = ({ file, path }: PackageProblem) => JSON.stringify([file, path])
  const said = new Set(problems.map(spot))
  const checked = readPackageParts(value as unknown as AgentPackage, known)
  for (const problem of checked.ok ? [] : checked.problems) {
    const whole = problem.path.length === 0 && problem.code === 'missing' && problem.file === filePath('manifest')
    // The head or the only agent may be a file that cannot be read. That was said already.
    if (whole && problems.length > 0 && (value.manifest !== undefined || files.has(problem.file))) continue
    // `version: 1.10` was said already, in better words.
    if (said.has(spot(problem)) && problem.path.length > 0) continue
    const source = contents.get(problem.file)
    if (source && !whole) broken.add(problem.file)
    const hint = source?.content.yaml && problem.code === 'wrong_type' && problem.path[0] !== 'body' ? quotesHint(source.content.yaml.document, problem.path) : ''
    problems.push({ ...problem, message: problem.message + hint, ...(source && !whole ? place(source.at, source.content, problem) : {}) })
  }
  const done = <Model extends PackageModel>(model: Model): Model => {
    for (const [path, { content }] of contents) if (!broken.has(path)) memory?.right.set(files.get(path)!, { path, value: content.value })
    return freeze(model)
  }
  if (problems.length === 0) return { ok: true, package: { model: done(value as unknown as AgentPackage), files, broken }, problems: [] }

  // Files above the largest number of a kind were not checked.
  for (const part of PART_NAMES) {
    if (PACKAGE_PARTS[part].after === undefined) continue
    for (const id of Object.keys(value[part] as object).slice(PACKAGE_PARTS[part].max)) broken.add(filePath(part, id))
  }
  for (const path of broken) {
    const place = partOfPath(path)
    if (!place) continue
    if (place.id === undefined) delete value[place.part]
    else delete (value[place.part] as Record<string, unknown>)[place.id]
  }
  const inOrder = [...problems].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0)))
  return { ok: false, package: { model: done(value as unknown as PackageModel), files, broken }, problems: inOrder }
}
