/**
 * From files to a package. A package is a map from path to bytes here: who has a disk, a Git repository or an archive brings the bytes
 * (ADK-2, RTM-6). A reader of a disk does not follow links.
 */
import {
  PACKAGE_FORMAT, PACKAGE_LIMITS, PACKAGE_PARTS, PART_NAMES, emptyPackage, filePath, partOfPath, readPackageParts,
  type AgentPackage, type Manifest, type PackagePart, type PackageProblem, type PartName, type Problem,
} from '../schema/index.ts'
import { wordsOf } from './bytes.ts'
import type { PackageMemory } from './memory.ts'
import { meantPath, pathProblem, samePaths } from './paths.ts'
import { decode, placesOf, tooLarge } from './text.ts'
import { between } from './tidy.ts'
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
export function contentOf({ format, head }: Pick<PackagePart, 'format' | 'head'>, text: string): Content | { message: string } {
  if (format === 'text' || format === 'file') return { value: text, yamlStart: 0 }
  if (format === 'yaml') {
    const yaml = readYaml(text)
    return { value: yaml.value, yaml, yamlStart: 0 }
  }
  const parts = splitMarkdown(text)
  if (!parts) return { message: `This file begins with a head between two lines of "---", with ${head}.` }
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
  const source = sourceOf(files, file)
  return source && ((of) => place(source.at, source.content, of))
}
function sourceOf(files: PackageFiles, file: string): { at: ReturnType<typeof placesOf>; content: Content } | undefined {
  const bytes = files.get(file)
  const part = partOfPath(file)
  // a file of Word, Excel or PowerPoint has no lines
  if (!bytes || !part || part.part === 'templates') return undefined
  const decoded = decode(bytes)
  if (!decoded.ok) return undefined
  const content = contentOf(PACKAGE_PARTS[part.part], decoded.file.text)
  return 'message' in content ? undefined : { at: placesOf(decoded.file.text), content }
}
/**
 * The same for places in any file of a package, in the order in which they came. It reads each file once, and has one of them in memory at a
 * time: what it takes to find a place in a file needs fifty times the size of the file.
 */
export function placesOfAll(files: PackageFiles, spots: ReadonlyArray<Pick<PackageProblem, 'file' | 'path' | 'code'>>): Array<{ line: number; column: number } | undefined> {
  const places = new Map<object, { line: number; column: number } | undefined>()
  for (const [file, some] of Map.groupBy(spots, (spot) => spot.file)) {
    between()
    const of = placesIn(files, file)
    for (const spot of some) places.set(spot, of?.(spot))
  }
  return spots.map((spot) => places.get(spot))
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
  const deeper = /^[^/]+\//.exec(paths[0] ?? '')?.[0]
  if (deeper !== undefined && files.has(deeper + filePath('manifest')) && paths.every((path) => path.startsWith(deeper))) {
    problems.push({ file: deeper + filePath('manifest'), path: [], code: 'wrong_value', message: `The package lies one folder deeper, in "${deeper}". Take that folder as the package.` })
    return failed()
  }
  for (const { path, other } of samePaths(paths.filter((path) => pathProblem(path) === null))) refuse(path, 'wrong_value', `"${other}" is there as well. The two differ only in capital letters, and are one file on Windows and macOS.`)

  /** What each file says that can be read. Not how: that takes fifty times the memory, and only a file with a problem needs it again. */
  const contents = new Map<string, unknown>()
  const value = emptyPackage(undefined as unknown as Manifest) as unknown as Record<string, unknown>
  const put = ({ part, id }: { part: PartName; id?: string }, content: unknown) => {
    if (id === undefined) value[part] = content
    else Object.defineProperty(value[part] as object, id, { value: content, enumerable: true, configurable: true, writable: true })
  }
  const known = new Set<unknown>()
  for (const path of paths) {
    between()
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
    if (PACKAGE_PARTS[part].format === 'file') {
      const all = files.get(path)!
      if (all.byteLength > PACKAGE_LIMITS.fileBytes) refuse(path, 'too_large', tooLarge(all.byteLength, part))
      else {
        contents.set(path, wordsOf(all))
        put(place, contents.get(path))
      }
      continue
    }
    const decoded = decode(files.get(path)!)
    if (!decoded.ok) {
      refuse(path, decoded.code, decoded.message)
      continue
    }
    const { text } = decoded.file
    const content = contentOf(PACKAGE_PARTS[part], text)
    if ('message' in content) {
      refuse(path, 'wrong_value', content.message, { line: 1, column: 1 })
      continue
    }
    const at = placesOf(text)
    for (const { offset, ...problem } of content.yaml?.problems ?? []) refuse(path, problem.code, problem.message, { ...problem, ...at(content.yamlStart + offset) })
    if (content.yaml?.unreadable) continue
    contents.set(path, content.value)
    put(place, content.value)
  }

  // A newer format has fields that this program does not know. One sentence about it is better than one for each field.
  const format = (contents.get(filePath('manifest')) as { format?: unknown } | undefined)?.format
  if (typeof format === 'string' && format !== PACKAGE_FORMAT && /^nexgile\.agents\/v\d+$/.test(format)) {
    problems.length = 0
    const newer = Number(format.split('/v')[1]) > Number(PACKAGE_FORMAT.split('/v')[1])
    const problem = { path: ['format'], code: 'wrong_value' as const }
    problems.push({ file: filePath('manifest'), ...problem, ...placeIn(files, { file: filePath('manifest'), ...problem }), message: newer ? `This package has the format "${format}", and this program knows "${PACKAGE_FORMAT}". Use a newer version of the program.` : `This package has the old format "${format}". Raise it to "${PACKAGE_FORMAT}" first (migratePackage).` })
    return failed()
  }

  const spot = ({ file, path }: PackageProblem) => JSON.stringify([file, path])
  const said = new Set(problems.map(spot))
  const checked = readPackageParts(value as unknown as AgentPackage, known)
  between()
  const found: Array<{ problem: FileProblem; hasSource: boolean }> = []
  for (const problem of checked.ok ? [] : checked.problems) {
    const whole = problem.path.length === 0 && problem.code === 'missing' && problem.file === filePath('manifest')
    // The head or the only agent may be a file that cannot be read. That was said already.
    if (whole && problems.length + found.length > 0 && (value.manifest !== undefined || files.has(problem.file) || paths.some((path) => meantPath(path) === problem.file))) continue
    // `version: 1.10` was said already, in better words.
    if (said.has(spot(problem)) && problem.path.length > 0) continue
    found.push({ problem, hasSource: contents.has(problem.file) && !whole })
  }
  // each file is read again once, however the problems follow each other
  for (const [file, some] of Map.groupBy(found, ({ problem }) => problem.file)) {
    const source = contents.has(file) ? sourceOf(files, file) : undefined
    for (const one of some) {
      const { problem, hasSource } = one
      const hint = source?.content.yaml && problem.code === 'wrong_type' && problem.path[0] !== 'body' ? quotesHint(source.content.yaml.document, problem.path) : ''
      if (hasSource) broken.add(file)
      one.problem = { ...problem, message: problem.message + hint, ...(source && hasSource ? place(source.at, source.content, problem) : {}) }
    }
  }
  for (const { problem } of found) problems.push(problem)
  const done = <Model extends PackageModel>(model: Model): Model => {
    for (const [path, value] of contents) if (!broken.has(path)) memory?.right.set(files.get(path)!, { path, value })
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
