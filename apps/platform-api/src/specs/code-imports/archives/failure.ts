/** Why an archive is not taken, and the limits it is held to (RPO-17, docs/cloud/code-upload.md). */

/**
 * - `not_an_archive`: neither zip nor tar nor tar.gz. `cut_off`: its end is missing. `archive_damaged`: something in it
 *   does not fit together. `encrypted`: a file needs a password. `archive_method`: packed in a way that is not read here.
 * - `path_outside`: a file would be written outside of the folder. `link_outside`: a link leads out of it.
 * - `too_compressed`: a file, or the whole, grows beyond what files do. `too_many_files`, `too_large`: over the limits.
 * - `no_files`: nothing is left that could be kept. `too_slow`: reading it took too long.
 */
export type ArchiveFailure =
  | 'not_an_archive'
  | 'cut_off'
  | 'archive_damaged'
  | 'encrypted'
  | 'archive_method'
  | 'path_outside'
  | 'link_outside'
  | 'too_compressed'
  | 'too_many_files'
  | 'too_large'
  | 'no_files'
  | 'too_slow'

/** `path`: the file it is about, as the archive names it; shown to the people of the project, never logged. */
export class ArchiveError extends Error {
  constructor(
    readonly code: ArchiveFailure,
    readonly path: string | null = null,
  ) {
    super(code)
    this.name = 'ArchiveError'
  }
}

/**
 * Why a file is not part of the version although the archive is taken: it is larger than one file may be (`too_large`), a
 * device or another thing that no repository holds (`special`), it has a name that no repository can hold (`name`), or it
 * is a folder in which another version control system or an archive program keeps its own files (`system`).
 */
export type LeftOutReason = 'too_large' | 'special' | 'name' | 'system'

export interface ArchiveLimits {
  /** Files and links. */
  files: number
  /** Bytes of all files, unpacked. */
  bytes: number
  /** Bytes of one file; a larger one is left out. */
  fileBytes: number
  /** A file may be so many times larger than it is packed… */
  growth: number
  /** …once it is larger than this. */
  growthFromBytes: number
  /** Entries of the list of what was left out; its total counts all of them. */
  listed: number
}
