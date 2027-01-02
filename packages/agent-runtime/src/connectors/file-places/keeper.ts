/** A system that keeps files, during one call. The work itself is the same for all of them (`work.ts`). */
import { createHash } from 'node:crypto'
import type { MetFile, SentFile } from '../../contracts/index.ts'
import type { ComingBytes } from '../coming-files.ts'
import { STILL_AT_WORK } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import type { NameRules } from './names.ts'
import type { Place } from './operation.ts'

/** A file over there. */
export interface There {
  id: string
  name: string
  mediaType: string | null
  /** In bytes. Null: the system does not say it. */
  size: number | null
  /** Below the folder that the settings name: "Claims/2026", and "/" for that folder itself. Null for a file beside a record. */
  folder: string | null
  /** Where a person opens it. Null: there is no page for it. */
  address: string | null
  changedAt: string | null
  version: string | null
  /** As `MetFile.mark`. */
  mark: string
  /** Where it stands, with its name, when that is not its `id`: another file can stand there later. */
  place?: string
  /** What a person has to know about it, such as that nobody else sees it yet. */
  note?: string
  /** Why it is not there as a whole, in words for a person. Without it, nothing speaks against that. */
  unfinished?: string
}

/** Somebody over there still writes the file. The case asks again later. */
export const stillWritten = (why: string): CallFailure => new CallFailure('refused', STILL_AT_WORK, why)

/** `digest`: of its bytes, when they came or went. */
export const metAs = ({ id, place, mark, size }: There, digest: string | null): MetFile => ({ at: place === undefined ? [id] : [id, place], mark, size, digest })

/** The same file has the same place in whatever letters a package writes it. */
export const placeOfName = (...parts: readonly string[]): string => `/${parts.join('/')}`.normalize('NFC').toLowerCase()

/** Two names are the same for these systems when only small and capital letters differ. */
export const isSameName = (a: string, b: string): boolean => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

/** The bytes of an answer. One that ends too soon is no file. */
export async function* wholeOf(body: AsyncIterable<Uint8Array> | null, file: Pick<There, 'name' | 'size'>, system: string): AsyncGenerator<Uint8Array> {
  let size = 0
  for await (const part of body ?? []) {
    size += part.length
    yield part
  }
  if (file.size !== null && size !== file.size) throw new CallFailure('unusable', 'cut_off', `${system} gave ${size < file.size ? 'only a part of' : 'more than'} the file "${file.name}", so nothing of it is used.`, size < file.size)
}

/** Whether these bytes are those of the file: for a system that says no digest. */
export async function areBytesOf(file: Pick<SentFile, 'size' | 'digest'>, bytes: AsyncIterable<Uint8Array>): Promise<boolean> {
  const digest = createHash('sha256')
  let size = 0
  for await (const part of bytes) {
    size += part.length
    if (size > file.size) return false
    digest.update(part)
  }
  return digest.digest('hex') === file.digest
}

/** Somebody else was faster: a file with this name is there now. */
export class NameTaken extends CallFailure {
  constructor() {
    super('refused', 'exists', 'A file with this name is there.')
  }
}

/**
 * What a system does with files. What it cannot do rejects with a `CallFailure`. `system` is its name for the middle of a sentence. Only `send`,
 * `makeFolder` and `remove` change something.
 */
export interface Keeper {
  readonly system: string
  readonly names: NameRules
  /** Under this name a file lies there while it comes, when the system shows files before they are whole. The attempt remembers it for `forget`. */
  readonly draft?: string
  /** Takes away what an earlier try of the same call has left there under its `draft`, and gives `name` back what it held before. */
  forget?(place: Place, name: string, draft: string): Promise<void>
  /** Whether two files of one place can have the same name. */
  readonly allowsTwins: boolean
  /** Words for a person: "the folder "Claims/2026" of the system "contracts"". */
  say(place: Place): string
  /** All files of a place, in any order. A folder that is not there has none. Rejects with `not_found` for a record that is not there. */
  list(place: Place): Promise<There[]>
  /** Those with this name (`isSameName`): one at the most, unless the system allows twins. */
  called(place: Place, name: string): Promise<There[]>
  /** One file by its id or by its path. Null: it is not there, or not in `from`, or not below the folder of the settings. */
  one(file: string, from: Place | null): Promise<There | null>
  /**
   * For a system that shows a file before it is whole: looks at these once more, so that those that somebody still writes say so (`unfinished`). Without
   * it, each file is whole when it can be seen.
   */
  lookAgain?(files: readonly There[]): Promise<There[]>
  /** Its bytes, while they come. Rejects with `stillWritten` when it changes meanwhile. */
  open<T>(file: There, take: (coming: ComingBytes) => Promise<T>): Promise<T>
  /** Whether what is there has the bytes of `file`. It is asked only when that is possible by their sizes. */
  hasBytesOf(there: There, file: Pick<SentFile, 'size' | 'digest'>): Promise<boolean>
  /** Whether the system writes into files of this kind when they come, so that they have other bytes afterwards. */
  mayWriteInto(file: SentFile): boolean
  /**
   * Puts a file there, whole or not at all. `inPlaceOf`: the file that it takes the place of, and `NameTaken` when another one stands there by then. Without
   * it, `NameTaken` when one with this name is there, unless the system allows twins. A folder that is not there is made.
   */
  send(place: Place, name: string, file: SentFile, inPlaceOf: There | null): Promise<There>
  /** For a place where a second file says that the first one is whole: whether it is there, and puts it there. */
  readonly sign?: { isThere(file: There): Promise<boolean>; put(file: There): Promise<void> }
  /** Null: it is not there. Rejects for a system without folders. */
  folder(folder: readonly string[]): Promise<There | null>
  /** `isNew` is false when it was there. Rejects for a system without folders. */
  makeFolder(folder: readonly string[]): Promise<{ folder: There; isNew: boolean }>
  /** What a person has to know about it: that something else went with it. `NameTaken` when the system says that it is another file now. */
  remove(file: There): Promise<string[]>
  /** What a person knows the place by: the number of a ticket, "INC0012". */
  labelOf(place: Place): Promise<string>
}
