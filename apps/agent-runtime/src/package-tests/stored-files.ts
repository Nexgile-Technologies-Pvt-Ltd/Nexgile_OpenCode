/**
 * The files of one test behind a connection to SharePoint or to a server for files (FIL-5, #2026). Nobody builds such a server for each test: its
 * files stand in the test, below `start`, and lie in the memory of the program while it runs. What a call does with them is the real work
 * (`packages/agent-runtime/src/connectors/file-places`), with its rules for names and for a file that is there already. Only the bytes go nowhere.
 */
import { createHash } from 'node:crypto'
import { CallFailure, type ComingBytes, fileCallsOf, isSameName, type Keeper, type NameRules, NameTaken, nameThere, outcomeOf, type Place, placeOfName, stillWritten, type There, wholeOf } from '@nexgile/agent-runtime/connectors/file-places'
import { NAMES_ON_A_SERVER } from '@nexgile/agent-runtime/connectors/sftp'
import { NAMES_IN_SHAREPOINT } from '@nexgile/agent-runtime/connectors/sharepoint'
import type { Json, JsonObject, SentFile, ToolCall, ToolConnector, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import { isFileCall, type TestStoredFile } from '@nexgile/agent-spec/schema'
import { type FaultLine, withFault } from './faults.ts'

interface Stored {
  id: string
  folder: readonly string[]
  name: string
  bytes: Uint8Array
  changedAt: string
  version: number
  /** Until then somebody still writes it. */
  wholeFrom: number | null
  /** What somebody puts in its place as soon as it was fetched. */
  next: Uint8Array | null
  /** What the run has fetched, when somebody has put something else in its place since: that change is the test's own, and no action's. */
  before?: Uint8Array
}

const refused = (code: string, message: string) => new CallFailure('refused', code, message)
const partsOf = (path: string): string[] => path.split('/').filter((part) => part !== '')
const digestOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

export interface StoredFilesOptions {
  kind: 'sftp' | 'sharepoint'
  connection: string
  files: readonly TestStoredFile[]
  /** The address of the folder, where a person can open its files. Null: nobody can. */
  at: string | null
  faults: FaultLine
  now(): Date
}

export class StoredFiles {
  private readonly all: Stored[] = []
  /** Those that a call has made, and not those that came with a file. */
  private readonly made: string[] = []
  /** By their paths. */
  private readonly folders = new Map<string, readonly string[]>([['', []]])
  private count = 0

  constructor(private readonly options: StoredFilesOptions) {
    const { files, now } = options
    for (const { name, folder = '', text, changed_at: changedAt = now().toISOString(), whole_from: wholeFrom, replaced_by: next } of files) {
      const file = this.add(partsOf(folder), name, new TextEncoder().encode(text), changedAt, wholeFrom)
      if (next !== undefined) file.next = new TextEncoder().encode(next)
    }
  }

  /** What a test compares: a file that comes, goes or gets other bytes is a change, and what `replaced_by` has done is none. */
  state(): JsonObject {
    return {
      files: this.all.map(({ id, folder, name, bytes: now, before: bytes = now }) => ({ id, folder: folder.join('/') || '/', name, size: bytes.length, sha256: digestOf(bytes) })),
      folders: this.made.map((id): Json => ({ id })),
    }
  }

  /** The connector with these files in place of those over there. A read that is about no file, such as a search for documents, goes on to it. */
  around(connector: ToolConnector): ToolConnector {
    const { kind, now } = this.options
    const files = fileCallsOf<string>({
      run: (way, call, work, signal) => this.run(way, call, work, signal),
      keeperOf: async (_, system) => this.keeper(system),
      now,
    })
    return {
      ...connector,
      kind,
      opens: files.opens,
      read: async (call, signal) => files.read(call, signal) ?? connector.read(call, signal),
      write: async (call, signal) => files.write(call, signal) ?? { kind: 'refused', code: 'bad_operation', message: 'Only files can be changed there.' },
      findWrite: async (call, signal) => files.findWrite(call, signal) ?? null,
    }
  }

  private async run(way: 'read' | 'write', call: ToolCall, work: (system: string) => Promise<ToolOutcome>, signal?: AbortSignal): Promise<ToolOutcome> {
    const system = `the system "${call.connection}"`
    try {
      if (this.options.kind === 'sharepoint' && call.forPerson === null) throw new CallFailure('not_sent', 'bad_connection', `Each person signs in to ${system} with their own account, and this call is for nobody.`)
      return await withFault(this.options.faults, way, call, () => work(system), signal)
    } catch (error) {
      if (error instanceof CallFailure) return outcomeOf(error, way)
      throw error
    }
  }

  private add(folder: readonly string[], name: string, bytes: Uint8Array, changedAt: string, wholeFrom?: string): Stored {
    for (let depth = 1; depth <= folder.length; depth++) {
      const parts = folder.slice(0, depth)
      if (!this.folderAt(parts)) this.folders.set(parts.join('/'), parts)
    }
    const path = [...folder, name].join('/')
    // the two systems know a file by another thing, and a package that takes the one for the other fails here too
    const file = { id: this.options.kind === 'sftp' ? path : `01${'FILE'.padEnd(26, 'A')}${numberIn(++this.count)}`, folder, name, bytes, changedAt, version: 1, wholeFrom: wholeFrom === undefined ? null : Date.parse(wholeFrom), next: null }
    this.all.push(file)
    return file
  }

  private get isExact(): boolean {
    return this.options.kind === 'sftp'
  }
  private readonly isSame = (a: string, b: string): boolean => (this.isExact ? a === b : isSameName(a, b))
  private folderAt = (parts: readonly string[]): readonly string[] | undefined => [...this.folders.values()].find((one) => one.length === parts.length && one.every((part, at) => this.isSame(part, parts[at]!)))
  private readonly isWhole = ({ wholeFrom }: Stored): boolean => wholeFrom === null || this.options.now().getTime() >= wholeFrom
  /** SharePoint shows a file when its last part has come. */
  private readonly isSeen = (file: Stored): boolean => this.isExact || this.isWhole(file)
  private filesIn = (folder: readonly string[]): Stored[] => this.all.filter((file) => this.isSeen(file) && file.folder.length === folder.length && file.folder.every((part, at) => this.isSame(part, folder[at]!)))

  private keeper(system: string): Keeper {
    const { kind, at, now } = this.options
    const names: NameRules = kind === 'sftp' ? NAMES_ON_A_SERVER : NAMES_IN_SHAREPOINT
    const folderOf = (place: Place): string[] => {
      if (!('folder' in place)) throw refused('bad_operation', `${system} has folders and no records.`)
      return place.folder.map((part) => nameThere(part, names))
    }
    const address = (parts: readonly string[]): string | null => (at === null ? null : `${at}/${parts.map(encodeURIComponent).join('/')}`)
    const thereOf = (file: Stored): There => {
      const { id, folder, name, bytes, changedAt, version, wholeFrom } = file
      const known = { id, name, mediaType: null, folder: folder.join('/') || '/', address: address([...folder, name]), version: kind === 'sftp' ? null : `${version}.0`, mark: `${id} ${version}`, place: placeOfName(...folder, name) }
      if (wholeFrom === null) return { ...known, size: bytes.length, changedAt }
      // what is written now was changed now, and its last byte comes at the time of the test
      if (this.isWhole(file)) return { ...known, size: bytes.length, changedAt: new Date(wholeFrom).toISOString() }
      return { ...known, size: Math.floor(bytes.length / 2), changedAt: now().toISOString(), unfinished: `"${name}" is still being written.` }
    }
    const folderThere = (parts: readonly string[]): There => ({ id: parts.join('/') || '/', name: parts.at(-1) ?? '/', mediaType: null, size: null, folder: parts.slice(0, -1).join('/') || '/', address: address(parts), changedAt: null, version: null, mark: '' })
    const stored = (id: string): Stored | undefined => this.all.find((file) => file.id === id && this.isSeen(file))
    const called = (folder: readonly string[], name: string): Stored[] => this.filesIn(folder).filter((file) => this.isSame(file.name, name))
    return {
      system,
      names,
      allowsTwins: false,
      say: (place) => `the folder "${folderOf(place).join('/') || '/'}" of ${system}`,
      list: async (place) => this.filesIn(folderOf(place)).map(thereOf),
      called: async (place, name) => called(folderOf(place), name).map(thereOf),
      async one(file, from) {
        if (from !== null) throw refused('bad_operation', `${system} has folders and no records. Leave out "from".`)
        const parts = partsOf(file)
        const found = stored(file) ?? called(parts.slice(0, -1), parts.at(-1) ?? '')[0]
        return found ? thereOf(found) : null
      },
      open: async (file, take) => {
        if (file.unfinished !== undefined) throw stillWritten(file.unfinished)
        const from = stored(file.id)!
        const came = await take({ name: file.name, mediaType: null, size: file.size, bytes: wholeOf(inParts(from.bytes), file, system) } satisfies ComingBytes)
        if (from.next) Object.assign(from, { bytes: from.next, changedAt: now().toISOString(), version: from.version + 1, next: null, before: from.bytes })
        return came
      },
      hasBytesOf: async (there, file) => digestOf(stored(there.id)!.bytes) === file.digest,
      mayWriteInto: () => false,
      send: async (place, name, file, inPlaceOf) => {
        const folder = folderOf(place)
        const bytes = await bytesOf(file)
        const before = inPlaceOf && stored(inPlaceOf.id)
        if (!before && called(folder, name).length > 0) throw new NameTaken()
        if (!before) return thereOf(this.add(this.folderAt(folder) ?? folder, name, bytes, now().toISOString()))
        Object.assign(before, { bytes, changedAt: now().toISOString(), version: before.version + 1, wholeFrom: null, next: null, before: undefined })
        return thereOf(before)
      },
      folder: async (folder) => {
        const found = this.folderAt(folderOf({ folder }))
        return found ? folderThere(found) : null
      },
      makeFolder: async (folder) => {
        const parts = folderOf({ folder })
        const known = this.folderAt(parts)
        for (let depth = 1; !known && depth <= parts.length; depth++) if (!this.folderAt(parts.slice(0, depth))) this.folders.set(parts.slice(0, depth).join('/'), parts.slice(0, depth))
        if (!known) this.made.push(parts.join('/'))
        return { folder: folderThere(known ?? parts), isNew: !known }
      },
      remove: async ({ id }) => {
        const place = this.all.findIndex((file) => file.id === id)
        if (place >= 0) this.all.splice(place, 1)
        return []
      },
      labelOf: async () => system,
    }
  }
}

/** Whether a call of a package is one about files. */
export const isAboutFiles = (call: JsonObject | null): boolean => call !== null && isFileCall(call)

/** Six signs of those that a number in SharePoint has. */
const numberIn = (count: number): string => count.toString(5).padStart(6, '0').replace(/\d/g, (digit) => 'ABCDE'[Number(digit)]!)

async function* inParts(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}

async function bytesOf(file: SentFile): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  for await (const part of file.read(new AbortController().signal)) parts.push(part)
  return new Uint8Array(Buffer.concat(parts))
}
