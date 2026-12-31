/**
 * The files with which somebody tries a draft (FIL-1): those of its input, and those of an answer to a question of it. The order names them beside the
 * value. One is made up, and only its text is there, as in a test. Of another one Studio has the bytes: they come from there, and somebody looks
 * into them as into every file.
 */
import { mediaTypeOf, type ObjectData, type TestFile, withFilesAs } from '@nexgile/agent-spec/schema'
import { putFilesIn, type StudioLinkFile } from '@nexgile/agent-spec/studio-link'
import type { Json, JsonObject } from '../contracts/index.ts'
import { bytesTold, fieldOf, filePlaces, fileProblems, type Files, whyRefused } from '../files/index.ts'
import type { FileGiver, FileOfField, FileRow, ToldFile } from '../store/index.ts'

/** What stands in the place of a file as long as nobody has brought it. */
const HERE = 'file'
const GIVER: FileGiver = { kind: 'api', id: 'studio' }
/** A look for viruses takes seconds, and the person sees that the try begins. */
const LOOK_MS = 60_000

export interface TryFiles extends Pick<Files, 'tell' | 'begin' | 'receive' | 'sizesOf' | 'whenLookedAt'> {
  /** Whether the area takes files. */
  isOn(areaId: string): boolean
}

/** Why a file cannot be taken: a sentence for the person who tries the draft. */
export class FileNotTaken extends Error {
  override readonly name = 'FileNotTaken'
}

export type FetchKept = (id: string) => Promise<Uint8Array | null>

const nameOf = ({ path }: Pick<StudioLinkFile, 'path'>): string => fieldOf({ path })

/** The value with a word in the place of each file, so that it can be compared with its form. */
export function withPlaces(shape: ObjectData, value: unknown, files: readonly StudioLinkFile[]): JsonObject {
  const put = putFilesIn(shape, (value ?? {}) as Json, files.map(({ path }) => ({ path, file: HERE })))
  if (!put.ok) throw new FileNotTaken(`"${fieldOf({ path: put.path })}" takes no file.`)
  return put.value as JsonObject
}

/** Brings the files in. Gives the value with their numbers, and what of them belongs to the run. */
export async function bringIn(files: TryFiles, { areaId, shape, value, given, fetch }: { areaId: string; shape: ObjectData; value: JsonObject; given: readonly StudioLinkFile[]; fetch: FetchKept }): Promise<{ value: JsonObject; ofRun: FileOfField[] }> {
  if (given.length === 0) return { value, ofRun: [] }
  const found = new Map<string, FileRow>()
  const ids = new Map<string, string>()
  // one after the other: each can have 20 MB
  for (const file of given) {
    const row = await bring(files, areaId, file, fetch)
    found.set(row.id, row)
    ids.set(JSON.stringify(file.path), row.id)
  }
  const filled = withFilesAs(shape, value, (word, path) => ids.get(JSON.stringify(path)) ?? word) as JsonObject
  const places = filePlaces(shape, filled).filter(({ id }) => found.has(String(id)))
  const [problem] = fileProblems(places, found, files.sizesOf(areaId))
  if (problem) throw new FileNotTaken(`"${fieldOf(problem)}": ${problem.message}`)
  return { value: filled, ofRun: given.map((file) => {
    const id = ids.get(JSON.stringify(file.path))!
    return { id, field: nameOf(file), reading: places.find((place) => place.id === id)?.reading }
  }) }
}

/** Those that come with a message of a chat: they stand in no form, so what is said of one names it by its own name. */
export async function bringFiles(files: TryFiles, areaId: string, given: ReadonlyArray<Omit<StudioLinkFile, 'path'>>, fetch: FetchKept): Promise<FileRow[]> {
  const rows: FileRow[] = []
  for (const file of given) rows.push(await bring(files, areaId, { ...file, path: [file.name] }, fetch))
  const places = rows.map(({ id }, index) => ({ path: [given[index]!.name], id, types: undefined, maxBytes: null }))
  const [problem] = fileProblems(places, new Map(rows.map((row) => [row.id, row])), files.sizesOf(areaId))
  if (problem) throw new FileNotTaken(`"${fieldOf(problem)}": ${problem.message}`)
  return rows
}

async function bring(files: TryFiles, areaId: string, file: StudioLinkFile, fetch: FetchKept): Promise<FileRow> {
  const refuse = (message: string): FileNotTaken => new FileNotTaken(`"${nameOf(file)}": ${message}`)
  if (!file.kept) {
    const made = await files.tell(areaId, GIVER, madeUp(file))
    if (made.kind === 'refused') throw refuse(made.message)
    return made.file
  }
  const bytes = await keptBytes(file, fetch)
  const begun = await files.begin({ areaId, by: GIVER, name: file.name, type: mediaTypeOf(file.name), size: bytes.length, digest: file.kept.digest })
  if (begun.kind === 'refused') throw refuse(begun.message)
  const received = await files.receive({ areaId, id: begun.file.id, by: GIVER, from: 0, bytes: once(bytes) })
  if (received.kind === 'refused') throw refuse(received.message)
  const seen = await files.whenLookedAt(areaId, received.file, LOOK_MS)
  if (seen.state === 'refused') throw refuse(whyRefused(seen))
  if (seen.state !== 'ready') throw refuse('Nobody could look for viruses in this file yet, and this area takes none without. Start it again in a few minutes.')
  return seen
}

async function keptBytes({ name, path, kept }: StudioLinkFile, fetch: FetchKept): Promise<Uint8Array> {
  const bytes = await fetch(kept!.id)
  if (bytes === null) throw new FileNotTaken(`"${fieldOf({ path })}": Studio does not have the file "${name}" any more. Choose it again.`)
  return bytes
}

/** A file of an answer: its bytes, and what is known of them. */
export async function fileOfAnswer(file: StudioLinkFile, fetch: FetchKept): Promise<{ field: string; name: string; type: string; bytes: Uint8Array; told: ToldFile | null }> {
  const { path, name } = file
  const [field] = path
  if (path.length !== 1 || typeof field !== 'string') throw new FileNotTaken(`"${nameOf(file)}" takes no file.`)
  const about = { field, name, type: mediaTypeOf(name) }
  return file.kept ? { ...about, bytes: await keptBytes(file, fetch), told: null } : { ...about, ...bytesTold(madeUp(file)) }
}

const madeUp = ({ name, text, files }: StudioLinkFile): TestFile => ({ name, ...(text !== undefined && { text }), ...(files !== undefined && { files }) })

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}
