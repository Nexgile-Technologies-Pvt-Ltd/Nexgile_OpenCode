/**
 * Files that an event brings along (FIL-1): in its own body as base64, or by their address. They come in as every other file does, get a number,
 * and the number takes their place in the input.
 *
 * - Repeat: the same event again gets the run of the first one, before anything is fetched.
 * - Restart: what had come in until then lies there unused, and goes when its time is over.
 * - Loss of the line: the address is asked again; when it stays away, no run begins, and the sender has to send the event again.
 */
import { z } from 'zod'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { FileGiver } from '../store/index.ts'
import type { FileProblem, FileRefused, Files } from './files.ts'
import { FILE_ID, type FileFieldCode, type FileFieldProblem, type FilePlace, mostOf, tooLargeTogether } from './in-input.ts'
import { mostFor, mostForLink } from './rules.ts'

/** Of one file in the body of an event. */
export const MOST_AS_BASE64 = 5 * 1024 * 1024
/** Files that one event brings along, or one form. */
export const MOST_WITH_A_START = 50
/** Files that are fetched at the same time for one event. */
const AT_ONCE = 4

interface ComingFile {
  name: string | null
  type: string | null
  size: number | null
  bytes: AsyncIterable<Uint8Array>
}

/** Gets a file by its address, with the sign-in of a connection of the area. `take` can come a second time. Null: the area takes none from there. */
export type FetchFile = (file: { areaId: string; address: string }, take: (file: ComingFile) => Promise<void>) => Promise<{ ok: true } | { ok: false; code: string; mayPass: boolean } | null>

const name = z.string().max(1000).optional()
/** SHA-256 in hexadecimal. When something else arrives, the file is refused. */
const digest = z.string().regex(/^[0-9a-fA-F]{64}$/).transform((v) => v.toLowerCase()).optional()
/** What stands in the place of a file. What else is there is left out, as everywhere in an event. */
const Brought = z.union([z.object({ link: z.object({ place: z.string().max(64), path: z.string().min(1).max(2000) }) }), z.string().transform((url): { url: string; name?: string; digest?: string } => ({ url })), z.object({ url: z.string(), name, digest }), z.object({ base64: z.string(), name: z.string().max(1000), digest })])
type Brought = z.infer<typeof Brought>

export type BroughtInput =
  | { kind: 'brought'; input: JsonObject }
  | { kind: 'refused'; problems: FileFieldProblem[] }
  /** Nothing is wrong with the event: the other system is away. */
  | { kind: 'away'; problems: FileFieldProblem[] }

/** The files of one event. A start that begins anew does not fetch them a second time. */
export class BroughtFiles {
  /** By what stood in their places. */
  private readonly ids = new Map<Json, string>()
  /** Bytes of all that came. */
  private bytes = 0

  constructor(
    private readonly files: Pick<Files, 'begin' | 'receive' | 'drop' | 'link' | 'sizesOf'>,
    private readonly fetch: FetchFile,
    private readonly areaId: string,
    private readonly by: FileGiver,
  ) {}

  /** The input with numbers in the places of its files. `places`: where the workflow has a field for one. */
  async into(input: JsonObject, places: readonly FilePlace[]): Promise<BroughtInput> {
    const coming = places.filter(({ id }) => !(typeof id === 'string' && FILE_ID.test(id)))
    if (coming.length === 0) return { kind: 'brought', input }
    if (new Set(coming.map(({ id }) => id)).size > MOST_WITH_A_START) return { kind: 'refused', problems: [problemAt(coming[MOST_WITH_A_START]!, 'too_many_files', `One event brings ${MOST_WITH_A_START} files at most.`)] }
    const problems: FileFieldProblem[] = []
    let isAway = false
    // the same address in two fields is one file
    const left = [...new Map(coming.map((place) => [place.id, place])).values()]
    const work = async (): Promise<void> => {
      // after the first no, the others would only lie here
      for (let place = left.shift(); place && problems.length === 0; place = left.shift()) {
        // from the time before the start began anew
        if (this.ids.has(place.id)) continue
        const result = await this.bring(place)
        if ('id' in result) {
          this.ids.set(place.id, result.id)
          this.bytes += result.size
          // nobody fetches the other ones, only to say no to all of them
          const tooMuch = problems.length > 0 ? null : tooLargeTogether([{ path: place.path, id: 'all' }], () => this.bytes, this.files.sizesOf(this.areaId))
          if (tooMuch) problems.push(tooMuch)
        } else {
          problems.push(problemAt(place, result.code, result.message))
          isAway = result.mayPass === true
        }
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, work))
    if (problems.length > 0) return { kind: isAway ? 'away' : 'refused', problems }
    const filled = structuredClone(input)
    for (const { path, id } of coming) put(filled, path, this.ids.get(id)!)
    return { kind: 'brought', input: filled }
  }

  /** No run has begun with them. One that cannot be deleted now goes when its time is over. */
  async drop(): Promise<void> {
    for (const id of this.ids.values()) await this.files.drop(this.areaId, id, this.by).catch(() => {})
  }

  private async bring({ id: given, maxBytes }: FilePlace): Promise<{ id: string; size: number } | { code: FileFieldCode; message: string; mayPass?: true }> {
    const { success, data } = Brought.safeParse(given)
    if (!success) return { code: 'file_wrong', message: WRONG }
    const file: Brought = data
    if ('link' in file) return this.linked(file.link, maxBytes)
    const most = mostFor(maxBytes, this.files.sizesOf(this.areaId).file)
    if ('base64' in file) {
      const bytes = bytesOf(file.base64)
      if (bytes === null) return { code: 'file_wrong', message: 'What stands in "base64" is no base64.' }
      if (bytes.length > MOST_AS_BASE64) return { code: 'file_too_large', message: `As base64, a file has ${mostOf(MOST_AS_BASE64)} at most. Name the address of a larger one, or send it first.` }
      if (bytes.length > most) return tooLarge(most)
      return this.take(file, { name: null, type: null, size: bytes.length, bytes: (async function* () { yield bytes })() }, most)
    }
    let taken: Awaited<ReturnType<BroughtFiles['take']>> | null = null
    let own: { error: unknown } | null = null
    const result = await this.fetch({ areaId: this.areaId, address: file.url }, async (coming) => {
      let isBroken = false
      const bytes = (async function* () {
        try {
          yield* coming.bytes
        } catch (error) {
          isBroken = true
          throw error
        }
      })()
      try {
        taken = await this.take(file, { ...coming, name: coming.name ?? lastOf(file.url), bytes }, most)
      } catch (error) {
        // a mistake of our own is none of the line, and the other system is not asked again for it
        if (isBroken) throw error
        own = { error }
      }
    })
    if (own) throw (own as { error: unknown }).error
    if (result === null) return { code: 'file_not_allowed', message: 'This area does not fetch files from this address. An administrator names the connections from which it does in the settings of the area, as "files.from".' }
    if (!result.ok) return { code: 'file_not_fetched', message: `${result.mayPass ? 'The system that has this file does not give it now.' : (WHY_NOT[result.code] ?? 'The system that has this file does not give it.')} (${result.code})`, ...(result.mayPass && { mayPass: true }) }
    return taken!
  }

  /** A file in a system that the area knows (STP-7). One that stays there takes no room here, and only the package can say that it is too large. */
  private async linked({ place, path }: { place: string; path: string }, maxBytes: FilePlace['maxBytes']): ReturnType<BroughtFiles['bring']> {
    const { files, areaId, by } = this
    const found = await files.link({ areaId, by, place, at: path })
    if (found.kind === 'refused') return { ...asProblem(found, files.sizesOf(areaId).file), ...(found.reason === 'link_away' && { mayPass: true as const }) }
    const { id, size, link } = found.file
    const most = link!.stays ? mostForLink(maxBytes) : mostFor(maxBytes, files.sizesOf(areaId).file)
    if (size <= most) return { id, size: link!.stays ? 0 : size }
    await files.drop(areaId, id, by)
    return tooLarge(most)
  }

  private async take({ name, digest }: { name?: string; digest?: string }, coming: ComingFile, most: number): Promise<{ id: string; size: number } | { code: FileFieldCode; message: string }> {
    if (coming.size !== null && coming.size > most) return tooLarge(most)
    const { files, areaId, by } = this
    const begun = await files.begin({ areaId, by, name: name ?? coming.name ?? 'file', type: coming.type ?? undefined, size: coming.size ?? most, digest })
    if (begun.kind === 'refused') return asProblem(begun, most)
    const { id } = begun.file
    try {
      const received = await files.receive({ areaId, by, id, from: 0, bytes: coming.bytes, isEnd: true })
      if (received.kind === 'received') return { id, size: received.file.size }
      await files.drop(areaId, id, by)
      return asProblem(received, most)
    } catch (error) {
      await files.drop(areaId, id, by).catch(() => {})
      throw error
    }
  }
}

const WRONG = 'Here stands the address of a file, { "url": ..., "name": ... }, { "base64": ..., "name": ... } with the file itself, or { "link": { "place": ..., "path": ... } } to one that lies in a system of the area.'
/** What the other system says is told to nobody here: its words go to the sender of the event, and to the operators, before anybody has looked at them. */
const WHY_NOT: Record<string, string> = {
  not_found: 'There is no file at this address.',
  sign_in_needed: 'The system that has this file does not accept the sign-in of the connection.',
  not_allowed: 'The account of the connection may not read this file.',
  redirected: 'This address leads to another server, and nobody follows it there.',
}
const problemAt = ({ path }: FilePlace, code: FileFieldCode, message: string): FileFieldProblem => ({ path, code, message })
const tooLarge = (most: number) => ({ code: 'file_too_large' as const, message: `This file is larger than ${mostOf(most)}.` })
const asProblem = ({ reason, message }: FileRefused, most: number): { code: FileFieldCode; message: string } =>
  reason === 'more_than_said' ? tooLarge(most) : AS_THEY_ARE.has(reason) ? { code: reason as FileFieldCode, message } : { code: 'file_wrong', message }
const AS_THEY_ARE: ReadonlySet<FileProblem> = new Set<FileProblem & FileFieldCode>(['file_too_large', 'file_empty', 'too_many_files', 'area_full', 'runtime_full', 'place_unknown', 'link_refused', 'link_away', 'link_not_looked_at'])

function bytesOf(base64: string): Uint8Array | null {
  try {
    return Uint8Array.fromBase64(base64)
  } catch {
    return null
  }
}

/** The last part of the path of an address: `https://files.example.com/2026/A-17.pdf?key=1` is `A-17.pdf`. */
function lastOf(address: string): string | null {
  const last = URL.parse(address)?.pathname.split('/').findLast((part) => part !== '')
  if (last === undefined) return null
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

function put(input: JsonObject, path: FilePlace['path'], value: string): void {
  let at = input as Record<string | number, unknown>
  for (const part of path.slice(0, -1)) at = at[part] as Record<string | number, unknown>
  at[path.at(-1)!] = value
}
