/**
 * Files that begin a run (FIL-1). A file comes in first, in parts, and gets a number. The Runtime looks into it, and only then a start can name it.
 * docs/agents/files.md is the page.
 *
 * - Repeat: a part that is there already is not taken twice: whoever sends one again hears how much has arrived. A look is done once.
 * - Restart: what has arrived stays. A look that nobody ended is done again 30 seconds later.
 * - Loss of the line: the bytes that came through stay, and the sender goes on behind them.
 */
import type { InformationClass } from '@nexgile/agent-spec/classes'
import { kindOfFile, type Readable, TYPES } from '@nexgile/agent-spec/file-kinds'
import { mediaTypeOf, type TestFile } from '@nexgile/agent-spec/schema'
import { zipSync } from 'fflate'
import { AtOnce } from '../clock/index.ts'
import { type Clock, type LinkedFound, LinkedRefused, type LinkedSystems, type LinkedWhy } from '../contracts/index.ts'
import { orLater } from '../engine/outage.ts'
import type { GivenBytes } from '../own-process/index.ts'
import { addAreaEvent, type RuntimeKeys } from '../record/index.ts'
import {
  addPartOfLink, type LinkOfFile, RUNTIME_FULL, type WholeRoom, addFile, addFilePart, addTrouble, type AreaActor, type AreaTx, asRuntime, type ClassSaid, dropFile, dropOldFiles, endFile, endLook, type FileFound, type FileGiver, type FileRow, getFile, getFiles, keepLook, letGoOfLook, settleTroubles, type Store, takeLook, type ToldFile,
} from '../store/index.ts'
import { sha256 } from '../store/objects.ts'
import { folderOfFile } from './folder.ts'
import { forgetGoneFiles, forgetOne } from './gone.ts'
import { FILE_ID, type FilePlace, type LinkProblem, mostOf } from './in-input.ts'
import type { LinkPlaces } from './link-places.ts'
import { linkedBytes, MOST_OF_A_LINK, mostOfLinked, type Pause, sameFile, staysElsewhere } from './linked.ts'
import { type FileToLookAt, lookInto } from './look.ts'
import { fileName } from './name.ts'
import { type Bytes, FileLost, FileParts, newFileKey, PART_BYTES } from './parts.ts'
import { type FileRules, type FileSizes, MOST_FOR_BASES, MOST_FOR_SOURCE, MOST_UNUSED, USUAL_MOST_OF_AN_AREA } from './rules.ts'
import { ScannerAway, type VirusScanner } from './viruses/index.ts'

/** The words are part of the API, so they never change. */
export type FileProblem =
  | 'file_empty'
  | 'file_too_large'
  | 'file_name'
  /** The sender has too many unused files here. */
  | 'too_many_files'
  /** The files of the area take all the room that its settings give them. */
  | 'area_full'
  /** The storage of the whole Runtime is full, where it has a limit. */
  | 'runtime_full'
  /** Nobody gave this caller such a file, or its time is over. */
  | 'file_unknown'
  /** The bytes do not go on where the last ones ended. */
  | 'other_place'
  /** More bytes came than the sender said at the beginning. */
  | 'more_than_said'
  /** A run has begun with it. */
  | 'file_used'
  | LinkProblem

export interface FileRefused {
  kind: 'refused'
  reason: FileProblem
  message: string
  /** How many bytes of the file are here. */
  received?: number
  /** Of a link, in the words of the system. */
  why?: LinkedWhy
}

/** Files that lie in another system, and of which somebody hands in a link (STP-7). */
export interface LinksOfAreas {
  /** The places from which the area takes links, by their names. */
  placesOf(areaId: string): LinkPlaces
  systems: LinkedSystems
  /** For a test: how it waits while a system is away. */
  pause?: Pause
  /** For a test: how long it may take to say what a file is that somebody hands in. */
  patienceMs?: number
}

export interface FileToClass {
  name: string
  /** What the look has found. */
  type: string
  /** By which the same file is known again. */
  digest: string
  hasPassword: boolean
  bytes: GivenBytes
  /** What whoever gave it has said. */
  stated: InformationClass | null
}

export interface FilesOptions {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  rulesOf(areaId: string): FileRules
  /** Whether a file of this size still has room in the area. Left out: it always has. */
  hasRoom?(areaId: string, size: number): Promise<boolean>
  /** That of the whole Runtime, where it has a limit. */
  room?: WholeRoom | undefined
  /**
   * Which class a file has, by what stands in it (GRD-3). Null: none. Left out: nothing has a class here. Rejects with `LinkedRefused` when the system in which it lies does not
   * give it.
   */
  classOf?(areaId: string, file: FileToClass, signal: AbortSignal): Promise<ClassSaid | null>
  /** Whether somebody has to type in a password before such a file opens. Left out: what its first bytes say counts. Most PDFs with a lock open without one: it only keeps people from changing them. */
  needsPassword?(type: string, bytes: GivenBytes, signal: AbortSignal): Promise<boolean>
  /** A file has come that nobody can open without a password. Whoever waits for the look waits for this too. Left out: it stays closed until somebody opens it. */
  whenLocked?(areaId: string, id: string): Promise<void>
  /** Left out: nobody hands in a link. */
  links?: LinksOfAreas
  /** A look that broke for a reason that is none of the file. */
  onError(error: unknown, file: { areaId: string; id: string }): void
}

/** Whether it needs a password stands further in. */
const SAYS_IT_LATER: ReadonlySet<string> = new Set([TYPES.zip, TYPES.doc, TYPES.xls, TYPES.ppt])

/** So long a system may take to say what a file is that somebody hands in as a link. */
const PATIENCE_WITH_A_LINK_MS = 15_000

export interface NewComer {
  areaId: string
  by: FileGiver
  name: string
  /** What its sender says about it. It counts for nothing, and stands there until the Runtime has looked. */
  type?: string
  size: number
  /** SHA-256 of the whole file, when the sender has it. Another file than that is refused. */
  digest?: string
  /** It is for a knowledge base, and not for a run. `source`: something brings it that reads a whole site or folder. */
  forBase?: boolean | 'source'
  /** The class that its sender says. A marking in it can say a higher one. */
  class?: InformationClass
}

const newNumber = (): string => `file-${Bun.randomUUIDv7()}`
const LEASE_MS = 30_000
const AGAIN_MS = 10_000
/** Looks at the same moment. Each has two parts of a file in the memory, and what the program for viruses takes at once. */
const looking = new AtOnce(4)
/** The same for files that the Runtime gets or looks at over the line of another system. A slow one holds nobody up who has sent a file. */
const gettingLinks = new AtOnce(4)

export class Files {
  private readonly parts: FileParts
  /** The looks of this program. */
  private readonly looks = new Map<string, Promise<void>>()
  private readonly stopped = new AbortController()

  constructor(private readonly options: FilesOptions) {
    this.parts = new FileParts({ objects: options.store.objects, keys: options.keys, linked: options.links?.systems, pause: options.links?.pause })
  }

  /** Makes room for a file. Its bytes come with `receive`. `number`: whoever brings it knows how it is called here. */
  begin(file: NewComer, number?: string): Promise<{ kind: 'begun'; file: FileRow } | FileRefused> {
    return this.make(file, null, number)
  }

  /** How much the area takes now: of one file, and with one start. */
  sizesOf(areaId: string): FileSizes {
    return this.options.rulesOf(areaId).sizes
  }

  /** The largest file that the area takes. `isFromOutside`: a person, a program or an event brings it, and no run at work. */
  mostOf(areaId: string, isFromOutside = true): number {
    const { file } = this.sizesOf(areaId)
    return isFromOutside ? file : Math.max(file, USUAL_MOST_OF_AN_AREA)
  }

  /** A file that somebody made up for a try or a test, which is only its text. It is ready at once: there is nothing to look into. `number`: a test names it already. */
  async tell(areaId: string, by: FileGiver, made: TestFile & { bytes?: Uint8Array }, number?: string): Promise<{ kind: 'ready'; file: FileRow } | FileRefused> {
    const { bytes: own, told } = bytesTold(made)
    // somebody has encrypted it: when it is opened, it is this file again
    const bytes = made.bytes ?? own
    const begun = await this.make({ areaId, by, name: made.name, type: mediaTypeOf(made.name), size: bytes.length }, told, number)
    if (begun.kind === 'refused') return begun
    const { id, type } = begun.file
    const received = await this.receive({ areaId, id, by, from: 0, bytes: once(bytes) })
    if (received.kind === 'refused') return received
    const { store, clock } = this.options
    const file = await store.inArea(areaId, (tx) => endLook(tx, id, { state: 'ready', digest: sha256(bytes), type, hasPassword: false, lookedBy: null, at: clock.now() }), 'files.tell')
    return file ? { kind: 'ready', file } : UNKNOWN
  }

  /** From where the area takes links. */
  placesOf(areaId: string): LinkPlaces {
    return this.options.links?.placesOf(areaId) ?? {}
  }

  /**
   * Takes a file by the way to it in a system that the area knows (STP-7). One that is no larger than the area takes comes in as a copy, and is as every other file from then on. A larger
   * one stays there. The Runtime gets or looks at it with the next question for the file (`whenLookedAt`).
   */
  async link({ areaId, by, place: name, at, class: stated, signal }: { areaId: string; by: FileGiver; place: string; at: string; class?: InformationClass | undefined; signal?: AbortSignal }): Promise<{ kind: 'linked'; file: FileRow } | FileRefused> {
    const { links, rulesOf } = this.options
    const places = this.placesOf(areaId)
    const place = Object.hasOwn(places, name) ? places[name]! : null
    if (place === null) return refused('place_unknown', `This area takes no links from a place "${name}".`)
    let found: LinkedFound
    // somebody stands before the page, or a program holds the line
    const ends = AbortSignal.timeout(links!.patienceMs ?? PATIENCE_WITH_A_LINK_MS)
    try {
      found = await links!.systems.find({ areaId, connection: place.connection, forPerson: by.kind === 'person' ? by.id : null }, { below: place.below ?? '', at }, signal ? AbortSignal.any([signal, ends]) : ends)
    } catch (error) {
      if (ends.aborted && !signal?.aborted) return { ...refused('link_away', `"${place.title}" has given no answer in time. Try again in a minute.`), why: 'away' }
      if (error instanceof LinkedRefused) return { ...refused(error.why === 'away' ? 'link_away' : 'link_refused', error.message), why: error.why }
      throw error
    }
    const stays = found.size > this.mostOf(areaId)
    if (stays && found.size > MOST_OF_A_LINK) return refused('file_too_large', `This file is larger than ${MOST_OF_A_LINK / 1024 ** 3} GB, and nobody reads such a file here.`)
    if (stays && rulesOf(areaId).scanner !== null && place.looksItself !== true)
      return refused('link_not_looked_at', `This area looks for viruses in every file, and this one is too large to be looked at: larger than ${mostOf(this.mostOf(areaId))}. An administrator can say of "${place.title}" that it looks for viruses itself.`)
    const link: LinkOfFile = { place: name, title: place.title, connection: place.connection, path: found.path, key: found.key, version: found.version, stays, looksItself: place.looksItself === true }
    const made = await this.make({ areaId, by, name: found.name, size: found.size, ...(stated && { class: stated }) }, null, undefined, link)
    return made.kind === 'refused' ? made : { kind: 'linked', file: made.file }
  }

  private async make({ areaId, by, name: given, type, size, digest, forBase = false, class: stated }: NewComer, told: ToldFile | null, id = newNumber(), link?: LinkOfFile): Promise<{ kind: 'begun'; file: FileRow } | FileRefused> {
    const { store, keys, clock } = this.options
    if (size === 0) return refused('file_empty', 'This file is empty. Choose the file again.')
    const isFromOutside = FROM_OUTSIDE.has(by.kind) || forBase !== false
    const most = this.mostOf(areaId, isFromOutside)
    if (size > most && !link?.stays) return refused('file_too_large', `This file is larger than ${mostOf(most)}, and nothing takes such a file here.`)
    const name = fileName(given)
    if (name === null) return refused('file_name', 'This file has no name that can be saved. Rename it, and choose it again.')
    // what a case at work gets and makes comes in in any case: no run ends because the room is full
    if (told === null && isFromOutside && !link?.stays) {
      if (this.options.room?.hasRoom(size) === false) return RUNTIME_FULL
      if ((await this.options.hasRoom?.(areaId, size)) === false) return AREA_FULL
    }
    const at = clock.now()
    const file = await store.inArea(areaId, async (tx) => {
      const row = { id, name, type: safeType(type), size, digest: digest ?? null, told, stated, givenBy: by, addedAt: at, dataKey: link?.stays ? null : newFileKey(keys, areaId, id), until: this.until(areaId, at), ...(link && { link }) }
      return (await addFile(tx, row, forBase === 'source' ? MOST_FOR_SOURCE : forBase ? MOST_FOR_BASES : MOST_UNUSED)) ? getFile(tx, id) : null
    }, 'files.begin')
    if (file) return { kind: 'begun', file }
    if (forBase === 'source') return refused('too_many_files', `${MOST_FOR_SOURCE.files.toLocaleString('en-US')} files of this source, or ${MOST_FOR_SOURCE.bytes / 1024 / 1024 / 1024} GB, are on their way into a knowledge base, and that is the most at one moment.`)
    if (forBase) return refused('too_many_files', `${MOST_FOR_BASES.files.toLocaleString('en-US')} files from you, or ${MOST_FOR_BASES.bytes / 1024 / 1024 / 1024} GB, are on their way into knowledge bases, and that is the most at one moment. Wait until these are taken in, and send this again.`)
    return refused('too_many_files', `You have ${MOST_UNUSED.files} files here, or ${MOST_UNUSED.bytes / 1024 / 1024 / 1024} GB, that no run has begun with. Start the runs, or delete some of the files.`)
  }

  /**
   * Takes the bytes that begin at `from`. When the line breaks, what came through is kept, and the error of `bytes` goes on to the caller.
   * `isEnd`: the file ends here, whatever its sender said about its size.
   */
  async receive({ areaId, id, by, from, bytes, isEnd = false }: { areaId: string; id: string; by: FileGiver; from: number; bytes: AsyncIterable<Uint8Array>; isEnd?: boolean }): Promise<{ kind: 'received'; file: FileRow } | FileRefused> {
    const { store, clock } = this.options
    const found = await this.get(areaId, id, by)
    if (found === null) return UNKNOWN
    // the last part came through, and only the answer to it was lost
    if (found.state !== 'coming') return from <= found.received ? { kind: 'received', file: found } : otherPlace(found)
    if (from !== found.received) return otherPlace(found)
    let file = found
    let problem: FileRefused | null = null

    const save = async (part: Uint8Array): Promise<boolean> => {
      const written = await this.parts.write(areaId, file, file.received, part)
      const next = await store.inArea(areaId, (tx) => addFilePart(tx, { id, from: file.received, part: written, until: this.until(areaId, clock.now()) }), 'files.part')
      if (next) {
        file = next
        return true
      }
      // somebody else sends the same file, or it was deleted meanwhile. The part that no row names goes with the folder of the file
      const now = await this.get(areaId, id, by)
      problem = now === null ? UNKNOWN : otherPlace(now)
      return false
    }

    let part = new Uint8Array(Math.min(PART_BYTES, file.size - file.received))
    let filled = 0
    try {
      for await (let piece of bytes) {
        while (piece.length > 0) {
          if (part.length === 0) return refused('more_than_said', `More bytes came than the ${file.size} that were said at the beginning. Begin with a new file.`, file.received)
          const taken = piece.subarray(0, part.length - filled)
          part.set(taken, filled)
          filled += taken.length
          piece = piece.subarray(taken.length)
          if (filled < part.length) continue
          // when this fails, it is not the bytes that did, and there is nothing to save any more
          filled = 0
          if (!(await save(part))) return problem!
          // the same room for each part: what was written of it is another copy, encrypted
          part = part.subarray(0, Math.min(PART_BYTES, file.size - file.received))
        }
      }
    } catch (error) {
      if (filled > 0) await save(part.subarray(0, filled))
      throw error
    }
    if (filled > 0 && !(await save(part.subarray(0, filled)))) return problem!
    if (isEnd && file.state === 'coming') {
      if (file.received === 0) {
        await this.drop(areaId, id, by)
        return refused('file_empty', 'This file is empty. Choose the file again.')
      }
      file = (await store.inArea(areaId, (tx) => endFile(tx, id), 'files.end')) ?? file
    }
    return { kind: 'received', file }
  }

  /** Only for who gave it. */
  async get(areaId: string, id: string, by: FileGiver): Promise<FileRow | null> {
    if (!FILE_ID.test(id)) return null
    const file = await this.options.store.inArea(areaId, (tx) => getFile(tx, id), 'files.get')
    return file && isOf(file, by) ? file : null
  }

  /** The same, whoever it is from, also an agent. For a caller that has found out itself who may have it. */
  async named(areaId: string, id: string): Promise<FileRow | null> {
    return FILE_ID.test(id) ? await this.options.store.inArea(areaId, (tx) => getFile(tx, id), 'files.get') : null
  }

  /** The file, after somebody has looked at it, or after `patienceMs`. */
  async whenLookedAt(areaId: string, file: FileRow, patienceMs: number): Promise<FileRow> {
    if (file.state !== 'waiting') return file
    const look = this.look(areaId, file)
    let timer: Timer | undefined
    await Promise.race([look, new Promise((resolve) => (timer = setTimeout(resolve, patienceMs)))])
    clearTimeout(timer)
    return (await this.options.store.inArea(areaId, (tx) => getFile(tx, file.id), 'files.get')) ?? file
  }

  /** Those of `ids` that this one gave, each after a look, also those that a run has begun with. `patienceMs`: for all of them together. */
  async whenAllLookedAt(areaId: string, ids: readonly string[], by: FileGiver, patienceMs: number): Promise<Map<string, FileRow>> {
    const files = await this.of(areaId, ids, by)
    return new Map(await Promise.all([...files].map(async ([id, file]) => [id, await this.whenLookedAt(areaId, file, patienceMs)] as const)))
  }

  async of(areaId: string, ids: readonly string[], by: FileGiver): Promise<Map<string, FileRow>> {
    const wanted = [...new Set(ids)].filter((id) => FILE_ID.test(id))
    if (wanted.length === 0) return new Map()
    const files = await this.options.store.inArea(areaId, (tx) => getFiles(tx, wanted), 'files.get')
    return new Map([...files].filter(([, file]) => isOf(file, by)))
  }

  /** Deletes a file that no run has begun with, and that no knowledge base has. */
  async drop(areaId: string, id: string, by: FileGiver): Promise<{ kind: 'dropped' } | FileRefused> {
    const file = await this.get(areaId, id, by)
    if (file === null) return UNKNOWN
    const { store } = this.options
    if (!(await store.inArea(areaId, (tx) => dropFile(tx, id), 'files.drop'))) return refused('file_used', 'This file is in use by now: a run has begun with it, or a knowledge base has it. It goes with those.')
    // nobody has it any more. Its bytes go with the next round of `forgetGoneFiles`, when the database or the object store is away now
    await orLater(() => forgetOne(store, areaId, id))
    return { kind: 'dropped' }
  }

  /**
   * A look at a file that is whole in the memory, such as one that somebody gives with an answer. Nothing of it is kept here. Throws `ScannerAway`
   * when the area names a program for viruses, and that gives no answer.
   */
  lookAt(areaId: string, { id, name, bytes, by }: { id: string; name: string; bytes: Uint8Array; by: FileGiver }): Promise<FileFound> {
    const places = { size: bytes.length, read: async (from: number, to: number) => bytes.subarray(from, to) }
    return this.lookThrough(areaId, { id, name, places, bytes: async function* () { yield bytes }, by })
  }

  /** The same for one whose bytes lie in the object store already, without a row: it is never whole in the memory. */
  async lookThrough(areaId: string, { by, ...file }: Omit<FileToLookAt, 'said'> & { by: FileGiver }): Promise<FileFound> {
    const { store, clock, rulesOf } = this.options
    const { scanner } = rulesOf(areaId)
    const end = await looking.turn()
    try {
      const found = await lookInto({ ...file, said: null }, scanner, () => clock.now(), this.stopped.signal).then((one) => this.withLock(one, file.places, this.stopped.signal)).then((one) => this.withClass(areaId, { id: file.id, name: file.name, size: file.places.size, link: null, stated: null }, one, file.places, this.stopped.signal))
      if (isVirus(found)) await store.inArea(areaId, (tx) => tellOfVirus(tx, clock, { id: file.id, by, scanner: scanner!.name }, found), 'files.look')
      return found
    } finally {
      end()
    }
  }

  /** A file can have a lock that keeps nobody from reading it. In an archive that opens, a file can have one, and the first bytes of a file from before 2007 do not say it. */
  private async withLock(found: FileFound, bytes: GivenBytes, signal: AbortSignal): Promise<FileFound> {
    const { needsPassword } = this.options
    if (found.state !== 'ready' || !needsPassword || !(found.hasPassword || SAYS_IT_LATER.has(found.type))) return found
    return { ...found, hasPassword: await needsPassword(found.type, bytes, signal) }
  }

  /** Before anybody works with it. A file of which nobody can say it counts as one that nobody can read. */
  private async withClass(areaId: string, { id, name, size, link, stated }: Pick<FileRow, 'id' | 'name' | 'size' | 'link' | 'stated'>, found: FileFound, bytes: GivenBytes, signal: AbortSignal): Promise<FileFound> {
    if (found.state !== 'ready' || !this.options.classOf) return found
    const ofClass = await this.options.classOf(areaId, { name, type: found.type, digest: sameFile({ digest: found.digest, link, size }) ?? id, hasPassword: found.hasPassword, bytes, stated }, signal)
    return ofClass ? { ...found, ofClass } : found
  }

  /** The bytes, one part after the other. Throws `FileLost`. */
  read(areaId: string, file: Bytes, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
    return this.parts.read(areaId, file, signal)
  }

  /** For whoever needs a few places of it, or gives it to a process that asks for them. Reading rejects with `FileLost`. */
  opened(areaId: string, file: Bytes, signal?: AbortSignal): Readable {
    return this.parts.readable(areaId, file, signal, { isWaited: true })
  }

  /** The whole file. Null: its bytes are lost, or stay elsewhere. */
  whole(areaId: string, file: Bytes & Pick<FileRow, 'digest'>): Promise<Uint8Array | null> {
    return this.parts.whole(areaId, file)
  }

  /** Deletes what nobody has used in its time, and the bytes of what is gone. How many. */
  async cleanUp(areaId: string): Promise<number> {
    const { store, clock } = this.options
    await store.inArea(areaId, (tx) => dropOldFiles(tx, clock.now()), 'files.old')
    return forgetGoneFiles(store, areaId)
  }

  async stop(): Promise<void> {
    this.stopped.abort(new Error('The program stops.'))
    await Promise.all(this.looks.values())
  }

  private until(areaId: string, at: Date): Date {
    return new Date(at.getTime() + this.options.rulesOf(areaId).keepUnusedMs)
  }

  /** Resolves when the look is over, and also when it came to nothing: whoever asks for the file the next time begins it again. */
  private look(areaId: string, { id, link }: Pick<FileRow, 'id' | 'link'>): Promise<void> {
    const key = `${areaId} ${id}`
    const going = this.looks.get(key)
    if (going) return going
    // whoever hands it in may not see what the look says of it
    const look = asRuntime(async () => {
      // after its turn: whoever opens it looks at what was in it, and waits for a turn of their own
      if (await this.lookOnce(areaId, id, link ? gettingLinks : looking)) await this.options.whenLocked?.(areaId, id)
    })
      .catch((error: unknown) => {
        if (!this.stopped.signal.aborted) this.options.onError(error, { areaId, id })
      })
      .finally(() => this.looks.delete(key))
    this.looks.set(key, look)
    return look
  }

  /** Whether nobody can open it without a password. */
  private async lookOnce(areaId: string, id: string, places: AtOnce): Promise<boolean> {
    const end = await places.turn()
    try {
      const { store, clock, rulesOf } = this.options
      const lease = () => new Date(clock.now().getTime() + LEASE_MS)
      const file = await store.inArea(areaId, (tx) => takeLook(tx, id, clock.now(), lease()), 'files.look')
      if (file === null) return false
      const { scanner, whenAway } = rulesOf(areaId)
      const lost = new AbortController()
      const holding = setInterval(() => {
        store.inArea(areaId, (tx) => keepLook(tx, id, lease()), 'files.look').then((isOurs) => isOurs || lost.abort(new Error('The file is gone.')), () => {})
      }, AGAIN_MS)
      try {
        const signal = AbortSignal.any([this.stopped.signal, lost.signal])
        const found = await this.lookAtRow(areaId, file, scanner, signal)
        await store.inArea(areaId, async (tx) => {
          const done = await endLook(tx, id, found)
          if (scanner) await settleTroubles(tx, SCANNER_AWAY, [], clock.now())
          if (done !== null && isVirus(found)) await tellOfVirus(tx, clock, { id, by: file.givenBy, scanner: scanner!.name }, found)
        }, 'files.look')
        if (found.state === 'refused') await store.objects.deleteUnder(folderOfFile(areaId, id))
        return found.state === 'ready' && found.hasPassword
      } catch (error) {
        if (error instanceof LinkedRefused && error.why !== 'away') {
          await store.inArea(areaId, (tx) => endLook(tx, id, notGiven(file, error.why, clock.now())), 'files.look')
          await store.objects.deleteUnder(folderOfFile(areaId, id))
        } else if (error instanceof LinkedRefused) await store.inArea(areaId, (tx) => letGoOfLook(tx, id), 'files.look')
        else if (error instanceof FileLost) await store.inArea(areaId, (tx) => endLook(tx, id, nothingSeen(file, 'lost', clock.now())), 'files.look')
        else if (error instanceof ScannerAway) {
          await store.inArea(areaId, async (tx) => {
            if (whenAway === 'refuse') await endLook(tx, id, nothingSeen(file, 'not_looked_at', clock.now()))
            else await letGoOfLook(tx, id)
            await settleTroubles(tx, SCANNER_AWAY, [{ about: {}, message: `The program that looks for viruses (${scanner!.name}) gives no answer: ${error.message} ${whenAway === 'refuse' ? 'Files are refused until it does.' : 'Files wait until it does.'}` }], clock.now())
          }, 'files.look')
          if (whenAway === 'refuse') await store.objects.deleteUnder(folderOfFile(areaId, id))
        } else {
          await store.inArea(areaId, (tx) => letGoOfLook(tx, id), 'files.look')
          throw error
        }
        return false
      } finally {
        clearInterval(holding)
      }
    } finally {
      end()
    }
  }

  /** Rejects with `LinkedRefused`, `FileLost` or `ScannerAway`. */
  private async lookAtRow(areaId: string, given: FileRow, scanner: VirusScanner | null, signal: AbortSignal): Promise<FileFound> {
    const { clock } = this.options
    if (staysElsewhere(given)) {
      const bytes = linkedBytes(this.systems(), areaId, given, { signal, pause: this.options.links?.pause })
      const { type, also, hasPassword } = await kindOfFile(bytes, given.name)
      const found = { digest: null, type, hasPassword, lookedBy: given.link.looksItself ? given.link.title : null, at: clock.now() }
      if (also !== null) return { ...found, state: 'refused', why: 'two_kinds', finding: also }
      if (given.size > mostOfLinked(type)) return { ...found, state: 'refused', why: 'too_large', finding: null }
      const ready = await this.withClass(areaId, given, await this.withLock({ ...found, state: 'ready' }, bytes, signal), bytes, signal)
      await bytes.settled()
      return ready
    }
    const file = given.link ? await this.fetched(areaId, { ...given, link: given.link }, signal) : given
    const places = this.parts.readable(areaId, file)
    const found = await lookInto({ id: file.id, name: file.name, said: file.digest, places, bytes: () => this.parts.read(areaId, file, signal), areCopies: true }, scanner, () => clock.now(), signal)
    return this.withClass(areaId, file, await this.withLock(found, places, signal), places, signal)
  }

  private systems(): LinkedSystems {
    const { links } = this.options
    if (!links) throw new LinkedRefused('wrong_place', 'Nobody gets files by a link here.')
    return links.systems
  }

  /** The bytes of a file that came as a link and that the area takes, from where the last look at it has ended. */
  private async fetched(areaId: string, given: FileRow & { link: LinkOfFile }, signal: AbortSignal): Promise<FileRow> {
    if (given.received === given.size) return given
    const { store, links } = this.options
    const bytes = linkedBytes(this.systems(), areaId, given, { signal, pause: links?.pause, most: Infinity })
    let file: FileRow = given
    while (file.received < file.size) {
      const part = await bytes.read(file.received, Math.min(file.received + PART_BYTES, file.size))
      const written = await this.parts.write(areaId, file, file.received, part)
      const next = await store.inArea(areaId, (tx) => addPartOfLink(tx, { id: file.id, from: file.received, part: written }), 'files.part')
      if (next === null) throw new Error('Somebody else gets this file, or it is gone.')
      file = next
    }
    await bytes.settled()
    return file
  }
}

const SCANNER_AWAY = 'files.scanner_away'

type Virus = Extract<FileFound, { state: 'refused' }>
const isVirus = (found: FileFound): found is Virus => found.state === 'refused' && found.why === 'virus'
/** The operators hear of it, and the record of the area says it. */
async function tellOfVirus(tx: AreaTx, clock: Pick<Clock, 'now'>, { id, by, scanner }: { id: string; by: FileGiver; scanner: string }, { digest, finding, lookedBy }: Virus): Promise<void> {
  await addTrouble(tx, { code: 'files.virus', about: { file: id }, message: `${scanner} found "${finding}" in a file that ${by.kind === 'agent' || by.kind === 'workflow' ? `${by.kind === 'agent' ? 'a program of the agent' : 'the workflow'} "${by.id}" has written. No person gets it` : 'somebody handed in. No agent has seen it, and nobody can open it'}.`, at: clock.now() })
  await addAreaEvent(tx, clock, { type: 'file.refused', v: 1, actor: actorOf(by), details: { file: id, why: 'virus', digest, found: finding, lookedBy } })
}

/**
 * What the area keeps of a file that somebody made up. An empty file is none, so one in which nobody can read anything has a sentence that says so.
 * An archive is a real one, and is read like one that somebody has handed in.
 */
export const bytesTold = ({ text, files }: TestFile): { bytes: Uint8Array; told: ToldFile | null } =>
  files !== undefined ? { bytes: zipSync(Object.fromEntries(files.map((one) => [one.name, new TextEncoder().encode(one.text)])), { mtime: OLD }), told: null } : text === undefined ? { bytes: new TextEncoder().encode('Somebody made this file up. Nobody can read a text in it.'), told: 'nothing' } : { bytes: new TextEncoder().encode(text), told: 'text' }
/** The same archive has the same bytes, whenever it is made. */
const OLD = new Date(2000, 0, 1)
async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}

const refused = (reason: FileProblem, message: string, received?: number): FileRefused => ({ kind: 'refused', reason, message, ...(received !== undefined && { received }) })
const AREA_FULL = refused('area_full', 'The files of this area take all the room that they may have, so no new one comes in. Whoever looks after the area can delete old files, or give them more room.')
/** Those that hand in a file before anything works with it. */
const FROM_OUTSIDE: ReadonlySet<FileGiver['kind']> = new Set(['person', 'api', 'event'])
const UNKNOWN = refused('file_unknown', 'You gave no such file here, or its time is over.')
const otherPlace = ({ received }: FileRow): FileRefused => refused('other_place', `${received} bytes of this file are here. Go on behind them.`, received)
const isOf = ({ givenBy }: FileRow, by: FileGiver): boolean => givenBy.kind === by.kind && givenBy.id === by.id
const actorOf = ({ kind, id }: FileGiver): AreaActor => (kind === 'person' ? { kind, id } : kind === 'api' ? { kind: 'access_key', id } : { kind: 'system' })
const safeType = (type = ''): string => (/^[\w.+-]{1,100}\/[\w.+-]{1,100}$/.test(type) ? type.toLowerCase() : 'application/octet-stream')
/** Of one that came as a link. */
const notGiven = ({ type }: FileRow, why: LinkedWhy, at: Date) => ({
  state: 'refused' as const, digest: null, type, hasPassword: false, lookedBy: null, at,
  ...(why === 'changed' || why === 'only_whole' || why === 'virus' ? { why, finding: null } : { why: 'not_given' as const, finding: why }),
})
const nothingSeen = ({ type, digest }: FileRow, why: 'lost' | 'not_looked_at', at: Date) => ({ state: 'refused' as const, why, finding: null, digest, type, hasPassword: false, lookedBy: null, at })
