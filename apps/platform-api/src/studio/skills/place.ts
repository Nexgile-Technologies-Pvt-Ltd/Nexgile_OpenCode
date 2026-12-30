/**
 * A place where skills stand (LIB-2, BLD-7): a repository that the organisation has connected, read with the sign-in of its connection
 * (`connected-place.ts`), or one that is open to everybody, read over Git without any (`from/open-place.ts`). Both answer the same questions. What
 * they cannot answer is an `ApiError` that says why.
 */
import type { StudioSkillRef } from '@nexgile/platform-client'
import type { GitTreeEntry } from '../../specs/repo-sync/git-host.ts'
import type { LastChange, OpenTree } from '../../specs/repo-sync/open-git.ts'
import type { Behind, HostKind } from './from/address.ts'

/** What a person chose in a repository: a branch, a tag or a commit, with the commit that it is at now, and a folder or a file. */
export interface Chosen {
  ref: StudioSkillRef
  commit: string
  path: string
}
/** Bytes of one file, and of all files together that one look reads. */
export interface ReadLimits {
  each: number
  all: number
}

export interface SkillPlace {
  readonly isConnected: boolean
  /** `acme/skills`. */
  readonly name: string
  /** Its page. */
  readonly url: string | null
  readonly host: HostKind | null
  pageOf(commit: string): string | null
  /** What stands behind a link, or behind the name of a branch, a tag or a commit. */
  choose(behind: Behind): Promise<Chosen>
  /** What is in a folder of a commit, `''` for all of it. */
  tree(commit: string, folder: string): Promise<OpenTree>
  /** The files by their ids. Null: this one is larger than `each`. A `FilesTooLarge` when all of them are more than `all`. */
  files(commit: string, entries: readonly GitTreeEntry[], limits: ReadLimits): Promise<Map<string, Uint8Array | null>>
  /** When these folders changed last. A folder that is not in the answer: the host does not say it. */
  changes(commit: string, folders: readonly string[]): Promise<Map<string, LastChange>>
  /** Whether `before` is a commit that `now` was made on. Null: nobody can say. */
  isAbove(before: string, now: string): Promise<'yes' | 'gone' | null>
}

export class FilesTooLarge extends Error {
  override readonly name = 'FilesTooLarge'
}
