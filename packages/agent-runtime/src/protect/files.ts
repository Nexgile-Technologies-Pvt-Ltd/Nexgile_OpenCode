/**
 * Files that a step `protect` encrypts, opens, signs or checks (STP-1). They go through piece by piece, so none is ever whole in the memory. An opened
 * file is only right when its last byte is: until then no row names it, and what was written of it goes when the end is wrong.
 */
import { createHash } from 'node:crypto'
import type { ProtectDoes } from '@nexgile/agent-spec/protect'
import { type Checked, checkText, type FileBytes, kidOf, lockFile, type Locking, openFile, readSignedText, type Signing, signText } from '@nexgile/protect'
import { idFrom } from '../calculations/ids.ts'
import { type Clock, NotNow, type RunScope, type OpenedMark } from '../contracts/index.ts'
import { folderOfFile } from '../files/folder.ts'
import { fileName, type Files, FileLost, FileParts, MOST_OF_A_FILE } from '../files/index.ts'
import { newFileKey, PART_BYTES } from '../files/parts.ts'
import { ScannerAway } from '../files/viruses/index.ts'
import { fileOfCase } from '../people/case-files.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { addWrittenFile, classFile, type ClassSaid, type FilePart, type FileRow, getFile, loadFile, type MostWritten, type Store, type ToldFile } from '../store/index.ts'
import { MOST_WRITTEN, type WrittenBy } from '../written-files/index.ts'
import { namesOf, signersOf } from './values.ts'

/** What is around the encrypted text of a file, at the most: its head, its keys, its signatures and what divides it into pieces. */
const MOST_AROUND = 1024 * 1024

export type NotProtected = { kind: 'refused'; code: 'files_not_here' | 'file_not_there' | 'file_too_large' | 'file_not_taken' | 'too_many_files'; message: string }
export interface ProtectedFile {
  kind: 'done'
  /** `isNew`: whether this step has made it, and not another one the same before. */
  file: FileRow
  isNew: boolean
  /** With which key it was encrypted. */
  key: string
  /** The names of the keys of the area that have signed it. */
  signedBy: string[]
  /** The keys whose signature is in it, with their numbers, also when this step has put it there. */
  signers: string[]
}
export interface FileToProtect {
  /** The number of a file of the case. */
  file: string
  /** How the new one is called. Null: as the other one, with another ending. */
  name: string | null
}

export interface ProtectedFiles {
  /**
   * Encrypts a file, and keeps the new one for the case.
   *
   * - Repeat: the same step with the same file and key has the same file, and no second version.
   * - Restart: what was not kept is encrypted again.
   * - Cancel: nothing is kept then.
   */
  lock(by: WrittenBy, what: FileToProtect, locking: Locking, signal?: AbortSignal): Promise<ProtectedFile | NotProtected>
  /**
   * Opens a file, and keeps what was in it for the case. `opened`: what agents may read of it. Rejects with `ProtectProblem` when it cannot be opened, and nothing
   * of it is anywhere then.
   *
   * - Repeat: the file is gone through once more and not kept twice.
   * - Restart: what was not kept is opened again.
   * - Cancel: nothing is kept then.
   */
  open(by: WrittenBy, what: FileToProtect & { opened: OpenedMark }, locking: Locking, signal?: AbortSignal): Promise<ProtectedFile | NotProtected>
  /**
   * The signature of a file, which stands beside it.
   *
   * - Repeat: only reads.
   * - Restart: made again. With some ways it has other letters then, and is as right.
   * - Cancel: ends when `signal` is aborted.
   */
  sign(scope: RunScope, file: string, signing: Signing, signal?: AbortSignal): Promise<{ kind: 'signed'; signature: string; key: string } | NotProtected>
  /**
   * Whether a signature is right that stands beside a file or a text. It can be a file itself.
   *
   * - Repeat: only reads.
   * - Restart: the same answer, as long as the keys are the same.
   * - Cancel: ends when `signal` is aborted.
   */
  check(scope: RunScope, of: { file: string } | { text: Uint8Array }, signature: { file: string } | { text: string }, signing: Signing, signal?: AbortSignal): Promise<{ kind: 'checked'; checked: Checked } | NotProtected>
  /**
   * Looks at a file that has its signature in it, and keeps what was signed when that is right. `file`: null when it is not.
   *
   * - Repeat: the file is gone through once more and not kept twice.
   * - Restart: what was not kept is read again.
   * - Cancel: nothing is kept then.
   */
  readSigned(by: WrittenBy, what: FileToProtect, signing: Signing, signal?: AbortSignal): Promise<{ kind: 'checked'; checked: Checked; file: FileRow | null; isNew: boolean } | NotProtected>
}

export interface ProtectedFilesOptions {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  files: Pick<Files, 'lookThrough'>
  /** Whether an area works with files. */
  isOn(areaId: string): boolean
  most?: MostWritten
}

interface Source extends FileBytes {
  id: string
  name: string
  digest: string
  told: ToldFile | null
  opened: OpenedMark | null
}
interface New {
  name: string
  does: ProtectDoes
  /** What is another file when this is another one: the key. */
  with: string
  opened: OpenedMark | null
  /** What was opened comes from outside. What we have encrypted, nobody can look into. */
  isLookedAt: boolean
}
/** What was found when the last byte was there. */
type Ended = Pick<ProtectedFile, 'key' | 'signedBy' | 'signers'>

export class StoredProtectedFiles implements ProtectedFiles {
  private readonly parts: FileParts

  constructor(private readonly options: ProtectedFilesOptions) {
    this.parts = new FileParts({ objects: options.store.objects, keys: options.keys })
  }

  async lock(by: WrittenBy, { file, name: given }: FileToProtect, locking: Locking, signal?: AbortSignal): Promise<ProtectedFile | NotProtected> {
    const source = await this.source(by.scope, file, signal)
    if ('kind' in source) return source
    const name = given === null ? nameOfLocked(source.name, locking.way) : fileName(given)
    if (name === null) return NO_NAME
    const { bytes, key } = lockFile(source, locking)
    const { signer } = locking
    const ended: Ended = { key, signedBy: [], signers: signer ? [kidOf(signer, signer.keys[0]!)] : [] }
    const known = await this.known(by, source, { name, does: 'encrypt', with: key })
    if (known) return { kind: 'done', file: known, isNew: true, ...ended }
    return this.make(by, source, { name, does: 'encrypt', with: key, opened: null, isLookedAt: false }, bytes, () => ended, signal)
  }

  async open(by: WrittenBy, { file, name: given, opened }: FileToProtect & { opened: OpenedMark }, locking: Locking, signal?: AbortSignal): Promise<ProtectedFile | NotProtected> {
    const source = await this.source(by.scope, file, signal)
    if ('kind' in source) return source
    const name = given === null ? nameOfOpened(source.name) : fileName(given)
    if (name === null) return NO_NAME
    let ended: Ended | null = null
    const bytes = openFile(source, locking, ({ key, signatures }) => { ended = { key, signedBy: namesOf(signatures), signers: signersOf(signatures) } })
    const what: New = { name, does: 'decrypt', with: JSON.stringify([kidOf(locking.rings[0]!, locking.rings[0]!.keys[0]!), opened]), opened, isLookedAt: true }
    return this.makeOrFind(by, source, what, bytes, () => ended!, signal)
  }

  async sign(scope: RunScope, file: string, signing: Signing, signal?: AbortSignal): Promise<{ kind: 'signed'; signature: string; key: string } | NotProtected> {
    const source = await this.source(scope, file, signal)
    return 'kind' in source ? source : { kind: 'signed', ...(await signText(source.read(0, source.size), signing)) }
  }

  async check(scope: RunScope, of: { file: string } | { text: Uint8Array }, signature: { file: string } | { text: string }, signing: Signing, signal?: AbortSignal): Promise<{ kind: 'checked'; checked: Checked } | NotProtected> {
    const source = 'text' in of ? ofText(of.text) : await this.source(scope, of.file, signal)
    if ('kind' in source) return source
    let beside: string | Uint8Array
    if ('text' in signature) beside = signature.text
    else {
      const file = await this.source(scope, signature.file, signal)
      if ('kind' in file) return file
      // nobody has a signature that is longer: it would only fill the memory
      if (file.size > MOST_AROUND) return { kind: 'checked', checked: { valid: false, problem: 'no_signature', signatures: [] } }
      const bytes = Buffer.concat(await Array.fromAsync(file.read(0, file.size)))
      const text = bytes.toString('latin1').trim()
      // in a file it can stand as letters or as the bytes themselves
      beside = /^[\x09\x0a\x0d\x20-\x7e]*$/.test(text) ? text : new Uint8Array(bytes)
    }
    return { kind: 'checked', checked: await checkText(source.read(0, source.size), beside, signing) }
  }

  async readSigned(by: WrittenBy, { file, name: given }: FileToProtect, signing: Signing, signal?: AbortSignal): Promise<{ kind: 'checked'; checked: Checked; file: FileRow | null; isNew: boolean } | NotProtected> {
    const source = await this.source(by.scope, file, signal)
    if ('kind' in source) return source
    const name = given === null ? nameOfOpened(source.name) : fileName(given)
    if (name === null) return NO_NAME
    const found: { checked?: Checked } = {}
    const read = readSignedText(source.read(0, source.size), signing, (checked) => { found.checked = checked })
    const bytes = (async function* () {
      yield* read
      if (!found.checked?.valid) throw new NotSigned()
    })()
    const [ring] = signing.rings
    try {
      const made = await this.makeOrFind(by, source, { name, does: 'check', with: kidOf(ring!, ring!.keys[0]!), opened: source.opened, isLookedAt: true }, bytes, () => ({ key: '', signedBy: [], signers: [] }), signal)
      return made.kind === 'refused' ? made : { kind: 'checked', checked: found.checked!, file: made.file, isNew: made.isNew }
    } catch (error) {
      if (error instanceof NotSigned) return { kind: 'checked', checked: found.checked!, file: null, isNew: false }
      throw error
    }
  }

  /** What was opened before is gone through once more: its key and its signatures stand only in the file. */
  private async makeOrFind(by: WrittenBy, source: Source, what: New, bytes: AsyncIterable<Uint8Array>, ended: () => Ended, signal: AbortSignal | undefined): Promise<ProtectedFile | NotProtected> {
    const known = await this.known(by, source, what)
    if (!known) return this.make(by, source, what, bytes, ended, signal)
    for await (const _piece of bytes) signal?.throwIfAborted()
    return { kind: 'done', file: known, isNew: true, ...ended() }
  }

  private async known(by: WrittenBy, source: Source, what: Pick<New, 'name' | 'does' | 'with'>): Promise<FileRow | null> {
    const file = await this.options.store.inArea(by.scope.areaId, (tx) => getFile(tx, idOf(by, source, what)), 'files.protected')
    return file?.state === 'ready' ? file : null
  }

  private async make(by: WrittenBy, source: Source, what: New, bytes: AsyncIterable<Uint8Array>, ended: () => Ended, signal: AbortSignal | undefined): Promise<ProtectedFile | NotProtected> {
    const { store, keys, clock, files, most = MOST_WRITTEN } = this.options
    const { areaId, runId, caseId } = by.scope
    const { name, opened, isLookedAt } = what
    const id = idOf(by, source, what)
    const row = { id, dataKey: newFileKey(keys, areaId, id) }
    const parts: FilePart[] = []
    let isKept = false
    try {
      const hash = createHash('sha256')
      let size = 0
      for await (const piece of inParts(bytes)) {
        signal?.throwIfAborted()
        if (size + piece.length > MOST_OF_A_FILE + (isLookedAt ? 0 : MOST_AROUND)) return refused('file_too_large', `${name} would be larger than ${MOST_OF_A_FILE / 1024 / 1024} MB, and no file here may be.`)
        hash.update(piece)
        parts.push(await this.parts.write(areaId, row, size, piece))
        size += piece.length
      }
      const digest = hash.digest('hex')
      const end = ended()
      const written = { ...row, size, parts, link: null, givenBy: by.by }
      let [type, hasPassword, lookedBy]: [string, boolean, string | null] = [LOCKED_TYPE, false, null]
      // of what is opened: its text can say one that nobody could read before
      let ofClass: ClassSaid | undefined
      if (isLookedAt) {
        const found = await files.lookThrough(areaId, { id, name, by: by.by, places: this.parts.readable(areaId, written), bytes: () => this.parts.read(areaId, written, signal), areCopies: true })
        if (found.state === 'refused') return refused('file_not_taken', found.why === 'virus' ? 'The program that looks for viruses found one in the opened file, so nobody gets it.' : `The look into the opened file has refused it${found.why === 'two_kinds' ? ': for one program it is one kind of file, and for the next one another' : ''}.`)
        type = found.type
        hasPassword = found.hasPassword
        lookedBy = found.lookedBy
        ofClass = found.ofClass
      }
      signal?.throwIfAborted()
      const kept = await store.inArea(areaId, async (tx) => {
        const kept = await addWrittenFile(tx, {
          ...written, name, type, digest, hasPassword, lookedBy, givenBy: by.by, addedAt: clock.now(), runId, caseId, step: by.step, requestKey: by.requestKey ?? by.step, template: null, madeFrom: null, holds: null, told: source.told, opened,
        }, most)
        if (kept.kind !== 'too_many' && kept.isNew && ofClass) await classFile(tx, kept.file.id, ofClass)
        return kept
      }, 'files.protected')
      if (kept.kind === 'too_many') return refused('too_many_files', `This case has as many written files as one may have: ${most.files.toLocaleString('en-US')}, or ${most.bytes / 1024 / 1024 / 1024} GB.`)
      isKept = kept.file.id === id && kept.isNew
      return { kind: 'done', file: kept.file, isNew: isKept, ...end }
    } catch (error) {
      if (error instanceof ScannerAway) throw new NotNow('The opened file cannot be looked at, because the program that looks for viruses gives no answer now.')
      throw error
    } finally {
      // only what this one has written: another program can be at the same step for a moment
      if (!isKept) for (const { name: part } of parts) await store.objects.delete(`${folderOfFile(areaId, id)}${part}`).catch(() => {})
    }
  }

  private async source({ areaId, caseId }: RunScope, id: string, signal: AbortSignal | undefined): Promise<Source | NotProtected> {
    const { store, isOn } = this.options
    if (!isOn(areaId)) return refused('files_not_here', 'This area does not work with files. An operator can switch that on.')
    const found = await store.inArea(areaId, (tx) => fileOfCase(tx, caseId, id), 'files.to_protect')
    if (found?.ofRun?.state === 'ready' && found.ofRun.digest !== null) {
      const { name, size, digest, told, opened } = found.ofRun
      const places = this.parts.readable(areaId, found.ofRun)
      return { id, name, size, digest, told, opened, read: (from, to) => pieces((at, end) => places.read(at, end), from, to, signal) }
    }
    if (found?.ofAnswer) {
      const { name, size, digest, told } = found.ofAnswer
      const bytes = await loadFile(store.objects, areaId, found.ofAnswer)
      if (bytes === null) throw new FileLost(`The bytes of the file ${id} are gone from the object store.`)
      return { id, name, size, digest, told, opened: null, read: (from, to) => pieces(async (at, end) => bytes.subarray(at, end), from, to, signal) }
    }
    const link = found?.ofRun?.link
    if (link?.stays) return refused('file_not_there', `The file stays in "${link.title}", and the Runtime has only a link to it, so it cannot be worked on here.`)
    return refused('file_not_there', 'The file is not one of this case, or nobody gets it because the look into it has refused it.')
  }
}
class NotSigned extends Error {}

const LOCKED_TYPE = 'application/octet-stream'
const refused = (code: NotProtected['code'], message: string): NotProtected => ({ kind: 'refused', code, message })
const NO_NAME = refused('file_not_taken', 'The name of the new file is empty.')
const idOf = ({ scope: { areaId, runId }, step, requestKey = step }: WrittenBy, source: Pick<Source, 'digest'>, what: Pick<New, 'name' | 'does' | 'with'>): string =>
  idFrom('file', [areaId, runId, requestKey, what.does, what.name, source.digest, what.with])

const ofText = (text: Uint8Array): Source => ({ id: '', name: '', size: text.length, digest: '', told: null, opened: null, read: (from, to) => pieces(async (at, end) => text.subarray(at, end), from, to, undefined) })

async function* pieces(read: (from: number, to: number) => Promise<Uint8Array>, from: number, to: number, signal: AbortSignal | undefined): AsyncGenerator<Uint8Array> {
  for (let at = from; at < to; ) {
    signal?.throwIfAborted()
    // as the parts lie in the store, so that none is loaded twice
    const end = Math.min(to, (Math.floor(at / PART_BYTES) + 1) * PART_BYTES)
    yield await read(at, end)
    at = end
  }
}

/** The same bytes in pieces of `PART_BYTES`. Each has memory of its own. */
export async function* inParts(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  let part = new Uint8Array(PART_BYTES)
  let filled = 0
  for await (const piece of bytes) {
    for (let at = 0; at < piece.length; ) {
      const next = piece.subarray(at, at + PART_BYTES - filled)
      part.set(next, filled)
      filled += next.length
      at += next.length
      if (filled < PART_BYTES) continue
      yield part
      part = new Uint8Array(PART_BYTES)
      filled = 0
    }
  }
  if (filled > 0) yield part.slice(0, filled)
}

/** `salaries.csv.pgp`, or `salaries.csv.locked`. */
export const nameOfLocked = (name: string, way: Locking['way']): string => fileName(`${name}${way === 'openpgp' ? '.pgp' : '.locked'}`)!
const LOCKED_ENDING = /\.(?:pgp|gpg|asc|locked|enc|sig|signed)$/i
export const nameSaysLocked = (name: string): boolean => LOCKED_ENDING.test(name)
/** The name of before. Where the name does not say that it was encrypted, the new file says that it is the opened one. */
export function nameOfOpened(name: string): string {
  const stem = name.replace(LOCKED_ENDING, '')
  if (stem !== name && fileName(stem) !== null) return stem
  const ending = /\.[a-z0-9]{1,10}$/i.exec(name)?.[0] ?? ''
  return fileName(`${name.slice(0, name.length - ending.length)}-opened${ending}`)!
}
