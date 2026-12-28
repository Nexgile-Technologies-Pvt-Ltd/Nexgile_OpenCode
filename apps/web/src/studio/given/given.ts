/**
 * The files of a try and of a test, without React (FIL-1). One is made up: its name and its text, as a test of the package has it. Another one
 * was handed in from a computer, and Studio keeps it. In a value each stands where the shape has a file, and on the way to the service beside it.
 */
import { filesOfTest } from '@nexgile/agent-spec/places'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { takesType } from '@nexgile/agent-spec/file-kinds'
import { schemaAt } from '@nexgile/agent-spec/make-tests'
import { mediaTypeOf, PACKAGE_LIMITS, READABLE_ENDINGS, readPart, TestFileSchema, withFilesAs, withTextsAsFiles, type DataSchema, type Json, type ObjectData, type TestFile } from '@nexgile/agent-spec/schema'
import { putFilesIn, takeFilesOut } from '@nexgile/agent-spec/studio-link'
import { STUDIO_TRY_FILE_LIMITS, withoutBidiControls, type StudioKeptFile, type StudioTryFile } from '@nexgile/platform-client'

/** Signs of a made-up file. */
export const LONGEST_TEXT = PACKAGE_LIMITS.documentText
export const LONGEST_NAME = PACKAGE_LIMITS.title

/** `file`: the id of one that Studio keeps. `number`: one that a step of an earlier try had, and only its Runtime has it. */
export type GivenFile = TestFile | { name: string; file: string } | { name: string; number: string }

export const isMadeUp = (one: GivenFile): one is TestFile => !('file' in one) && !('number' in one)
const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
export const isGiven = (value: unknown): value is GivenFile =>
  isGroup(value) && typeof value.name === 'string' && ['text', 'file', 'number'].every((name) => value[name] === undefined || typeof value[name] === 'string')

/** What a field takes. */
export interface Takes {
  /** So many files. */
  most: number
  types: readonly string[] | null
  maxBytes: number
}

/** Null: at this place is no file and no list of files. */
export function takesAt(shape: DataSchema | null): Takes | null {
  if (shape?.type === 'array') {
    const one = takesAt(shape.items)
    return one && shape.items.type === 'string' ? { ...one, most: Math.min(shape.maxItems ?? STUDIO_TRY_FILE_LIMITS.perInput, STUDIO_TRY_FILE_LIMITS.perInput) } : null
  }
  return shape?.type === 'string' && shape.format === 'file' ? { most: 1, types: shape.types ?? null, maxBytes: Math.min(shape.max_bytes ?? Infinity, STUDIO_TRY_FILE_LIMITS.fileBytes) } : null
}
/** `id`: the place of the field as a form names it, `customer.letter`. */
export const takesInField = (shape: ObjectData, id: string): Takes | null => takesAt(schemaAt(shape, id.split('.')))
export const isList = (shape: ObjectData, id: string): boolean => schemaAt(shape, id.split('.'))?.type === 'array'

// --- What a package has -----------------------------------------------------------------------------------------------------------------

export interface ProjectFile {
  key: string
  from: 'tests' | 'documents'
  /** Of the test or the document. */
  title: string
  file: TestFile
}

/** The files that somebody made up for a test of the package, each once, and its documents. */
export function filesOfProject(model: PackageModel): ProjectFile[] {
  const known = new Map<string, ProjectFile>()
  for (const [id, test] of Object.entries(model.tests)) {
    for (const { file } of filesOfTest(test, model)) {
      const read = readPart(TestFileSchema, file)
      if (!read.ok) continue
      const key = JSON.stringify([read.value.name, read.value.text ?? null])
      if (!known.has(key)) known.set(key, { key, from: 'tests', title: test.title || id, file: read.value })
    }
  }
  // a document can be longer than the text of a made-up file
  const documents = Object.entries(model.documents).filter(([, { body }]) => body.length <= LONGEST_TEXT)
    .map(([id, { title, body }]): ProjectFile => ({ key: `documents/${id}`, from: 'documents', title, file: { name: `${id}.md`, text: body } }))
  return [...known.values(), ...documents]
}

/** The endings of a made-up file, the usual ones first. */
const ENDINGS = ['pdf', 'docx', 'txt', ...READABLE_ENDINGS, 'jpg', 'png', 'xlsx', 'eml', 'zip']
const endingFor = (types: Takes['types']): string => ENDINGS.find((ending) => takesType(types, mediaTypeOf(`a.${ending}`))) ?? 'pdf'
/** A new one: `letter.pdf` for the field `letter`. */
export const newName = (field: string, { types }: Pick<Takes, 'types'>): string => `${field.split('.').at(-1) || 'file'}.${endingFor(types)}`

/**
 * Those that fit into a field. A document of the package is a text in Markdown: a field for a PDF gets it as one, because the name alone says what a
 * made-up file is.
 */
export const fitting = (files: readonly ProjectFile[], { types }: Pick<Takes, 'types'>): ProjectFile[] =>
  files.flatMap((one) => {
    if (takesType(types, mediaTypeOf(one.file.name))) return [one]
    const ending = endingFor(types)
    return one.from === 'documents' && READABLE_ENDINGS.includes(ending) ? [{ ...one, file: { ...one.file, name: one.file.name.replace(/md$/, ending) } }] : []
  })

// --- What does not fit ------------------------------------------------------------------------------------------------------------------

export type FileProblem = { why: 'kind' | 'too_large' | 'gone'; name: string; takes: Takes; bytes?: number } | { text: string }

/** `kept`: the files that Studio has, or null as long as nobody knows them. */
export function problemOf(file: unknown, takes: Takes, kept: readonly StudioKeptFile[] | null): FileProblem | null {
  if (!isGiven(file) || isMadeUp(file)) {
    const read = readPart(TestFileSchema, file)
    if (!read.ok) return { text: read.problems[0]!.message }
    return takesType(takes.types, mediaTypeOf(read.value.name)) ? null : { why: 'kind', name: read.value.name, takes }
  }
  const { name } = file
  if ('number' in file) return null
  const there = kept?.find(({ id }) => id === file.file)
  if (kept && !there) return { why: 'gone', name, takes }
  if (!takesType(takes.types, mediaTypeOf(name))) return { why: 'kind', name, takes }
  return there && there.bytes > takes.maxBytes ? { why: 'too_large', name, takes, bytes: there.bytes } : null
}

/** Each file of a value that does not fit, with its place. */
export function problemsIn(shape: ObjectData, value: Json, kept: readonly StudioKeptFile[] | null): Array<{ path: Array<string | number>; problem: FileProblem }> {
  const found: Array<{ path: Array<string | number>; problem: FileProblem }> = []
  withFilesAs(shape, value, (file, path) => {
    const at = path as Array<string | number>
    const problem = problemOf(file, takesAt(schemaAt(shape, at.map(String))) ?? { most: 1, types: null, maxBytes: Infinity }, kept)
    if (problem) found.push({ path: at, problem })
    return file
  })
  return found
}

// --- On the way to the service and back -------------------------------------------------------------------------------------------------

/** Something in the place of each file, for a check of the rest. */
export const withStandIns = (shape: ObjectData, value: Json): Json => withFilesAs(shape, value, () => 'file')
/** A text stands for a file that has it: `letter.txt` in the field `letter`. */
export const withFiles = (shape: ObjectData, value: Json): Json => withTextsAsFiles(shape, value)
/** The other way round, for an area that takes no files: the text of a made-up one. Of any other nobody has it. */
export const withTexts = (shape: ObjectData, value: Json): Json => withFilesAs(shape, value, (file) => (isGiven(file) ? ((isMadeUp(file) ? file.text : null) ?? '') : file))

/** In a list the files that the Runtime has already come first: those of Studio go in behind them. */
function numbersFirst(value: Json): Json {
  if (Array.isArray(value)) {
    const all = value.map(numbersFirst)
    return all.every(isGiven) ? [...all.filter((one) => 'number' in one), ...all.filter((one) => !('number' in one))] : all
  }
  return isGroup(value) && !isGiven(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, numbersFirst(one as Json)])) : value
}

/** One that Studio gets. The name of a made-up one in the package may hold signs that turn its letters round, and nobody sees them. */
export const asSent = (one: Exclude<GivenFile, { number: string }>, path: Array<string | number>): StudioTryFile =>
  ({ path, name: withoutBidiControls(one.name), ...('file' in one ? { file: one.file } : one.text !== undefined && { text: one.text }) })

export interface ToSend {
  value: Record<string, unknown>
  files: StudioTryFile[]
}
export function toSend(shape: ObjectData, given: Json): ToSend {
  const taken = takeFilesOut(shape, numbersFirst(given))
  const files = taken.files as unknown as Array<{ path: Array<string | number>; file: GivenFile }>
  const numbers = files.flatMap(({ path, file }) => ('number' in file ? [{ path, file: file.number }] : []))
  const put = putFilesIn(shape, taken.value, numbers)
  return {
    value: (put.ok ? put.value : taken.value) as Record<string, unknown>,
    files: files.flatMap(({ path, file }) => ('number' in file ? [] : [asSent(file, path)])),
  }
}

/** A value of an earlier try, as somebody gave it. */
export function withGiven(shape: ObjectData, value: unknown, files: readonly StudioTryFile[]): Json {
  const put = putFilesIn(shape, (value ?? {}) as Json, files.map(({ path, ...file }) => ({ path, file: file as unknown as Json })))
  // the package may have another shape by now: then the files are not those of its fields any more
  return put.ok ? put.value : (value as Json)
}

/** Its files by their names, for the eye. */
export function withFileNames(shape: ObjectData, value: unknown, files: readonly StudioTryFile[]): unknown {
  const put = putFilesIn(shape, (value ?? {}) as Json, files.map(({ path, name }) => ({ path, file: name })))
  return put.ok ? put.value : value
}

/**
 * What a test of the package has in the place of each file: a made-up one as it is, and of one that was handed in what `kept` says. Null: it stays out, and
 * those behind it in a list move up.
 */
export function asMadeUp(files: readonly StudioTryFile[], kept: (id: string) => TestFile | null): StudioTryFile[] {
  const counts = new Map<string, number>()
  return files.flatMap(({ path, name, text, file }): StudioTryFile[] => {
    const made = file === undefined ? { name, ...(text !== undefined && { text }) } : kept(file)
    if (made === null) return []
    const list = JSON.stringify(path.slice(0, -1))
    if (typeof path.at(-1) !== 'number') return [{ path, ...made }]
    const index = counts.get(list) ?? 0
    counts.set(list, index + 1)
    return [{ path: [...path.slice(0, -1), index], ...made }]
  })
}

/** What a step of a try got: the numbers of its files are those of the Runtime, and only their names say something. */
export const withNumbers = (shape: ObjectData, value: Json, names: Readonly<Record<string, string>>): Json =>
  withFilesAs(shape, value, (file) => (typeof file === 'string' && Object.hasOwn(names, file) ? { name: names[file]!, number: file } : file))

/** For the eye: the name in the place of each number, and one text for a list of files. */
export function withNames(value: unknown, names: Readonly<Record<string, string>> | undefined): unknown {
  if (names === undefined) return value
  const isFile = (one: unknown): one is string => typeof one === 'string' && Object.hasOwn(names, one)
  if (isFile(value)) return names[value]
  if (Array.isArray(value)) return value.length > 0 && value.every(isFile) ? value.map((one) => names[one]).join(', ') : value.map((one) => withNames(one, names))
  return isGroup(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, withNames(one, names)])) : value
}
