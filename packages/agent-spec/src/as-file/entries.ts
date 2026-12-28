/** What an archive of any program holds: the names first, and the bytes of an entry only when somebody asks for them. */

/** Why a file cannot be opened at all. `count` and `text` stand in the sentence that the page says. */
export type NoArchiveWhy =
  /** It is broken, or a part of it is missing. */
  | 'damaged'
  /** A password is needed. */
  | 'locked'
  /** More comes out of it than any package has. */
  | 'too_much'
  | 'too_many'
  /** Packed in a way that is not read here. */
  | 'other_way'

export class NoArchive extends Error {
  readonly why: NoArchiveWhy
  constructor(why: NoArchiveWhy) {
    super(why)
    this.why = why
  }
}

export type EntryKind = 'file' | 'folder' | 'link' | 'other'
export interface ArchiveEntry {
  /** As the archive says it, with `/` between the folders. */
  name: string
  kind: EntryKind
  size: number
  /** The bytes. Never more than `size`. Throws `NoArchive` when they are not what the archive says about them. */
  read(): Uint8Array
}

/** Entries of one archive: a package has 2,000 files, and a folder of a person's machine holds more beside them. */
export const MOST_ENTRIES = 20_000
/** What a `tar.gz` may hold unpacked, with everything that is no part of the package: it can only be read as a whole. */
export const MOST_UNPACKED = 100 * 1024 * 1024
/** Bytes of a file that is opened. Whatever is larger is no package. */
export const MOST_FILE_BYTES = 50 * 1024 * 1024
