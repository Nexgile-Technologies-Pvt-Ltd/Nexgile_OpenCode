/**
 * RPO-14: the answers for the places of a change, from the files of a branch as its host has them now. A file that the
 * other branch has under another name is found by the renames of the two branches since they parted, and one that the change
 * made in another folder there by its name.
 */
import { decodeSource } from '@nexgile/shared/codebase-index/charset'
import type { CommitChanges, CommitComparison } from '../../modules/git/github/client.ts'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import { hostFailureOf } from '../repo-sync/host-errors.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import { atMost } from '../at-most.ts'
import { CODE_FILE_MAX_BYTES, READS_AT_ONCE } from '../rule-evidence/check.ts'
import { answerOf, fileKeys, sameThere, type Place } from './change.ts'
import type { AnsweredPlace } from './store.ts'

/** Files of one change that are read; the places in the others cannot be told. */
export const FILES_READ = 60

export interface FileThen {
  /** Its lines, as `fileKeys` keeps them; null for one that is no text, or too large. */
  keys: string[] | null
  blob: string | null
}

/** Reads the files of commits, each once. */
export class FilesAt {
  private readonly read = new Map<string, Promise<FileThen | null>>()
  private readonly turn = atMost(READS_AT_ONCE)

  constructor(
    readonly host: GitHostClient,
    readonly ref: RepoRef,
    private readonly repo: Pick<ConnectedRepository, 'codePage'>,
  ) {}

  /** Null when the commit has no such file. */
  file(commit: string, path: string): Promise<FileThen | null> {
    const key = `${commit}\n${path}`
    let found = this.read.get(key)
    if (!found) this.read.set(key, (found = this.turn(() => this.load(commit, path))))
    return found
  }

  private async load(commit: string, path: string): Promise<FileThen | null> {
    const at = await this.host.readFileAt(this.ref, commit, path, CODE_FILE_MAX_BYTES)
    if (!at) return null
    // the file as it is, not in words as the index reads it: it is compared with the lines of a diff
    const text = at.bytes && (decodeSource(at.bytes, this.repo.codePage)?.text ?? null)
    return { keys: typeof text === 'string' ? fileKeys(text) : null, blob: at.sha }
  }
}

export interface Between {
  from: string
  to: string
  /** Files with their diffs. */
  diffs: number
  /** The host failed several times: a comparison that it does not make is too much for it, and is left out. */
  leaveOut: boolean
}

/** The host's comparison; null when a commit is not there, or when it is too much for the host. */
export async function changesBetween(host: GitHostClient, ref: RepoRef, o: Between): Promise<CommitChanges | null> {
  try {
    return (await host.compareCommits?.(ref, o.from, o.to, { diffs: o.diffs })) ?? null
  } catch (err) {
    if (o.leaveOut && hostFailureOf(err)?.kind === 'unavailable') return null
    throw err
  }
}

/** Old path to new path, of the files a comparison says were renamed. */
export const renamesIn = (c: Pick<CommitComparison, 'files'> | null): Map<string, string> => new Map((c?.files ?? []).flatMap((f) => (f.status === 'renamed' && f.previousPath ? [[f.previousPath, f.path] as const] : [])))

/** Files of the same name that are read for one that the change made. */
const SAME_NAMES_READ = 3
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** The files that a comparison says came, with the name of `path` in another folder: Git puts a new file there when its folder was renamed. */
export const cameElsewhere = (c: Pick<CommitComparison, 'files'> | null, path: string): string[] =>
  (c?.files ?? []).flatMap((f) => (f.status === 'added' && f.path !== path && nameOf(f.path) === nameOf(path) ? [f.path] : [])).slice(0, SAME_NAMES_READ)

export interface OtherBranch {
  files: FilesAt
  /** The commit of the branch the change is looked for on. */
  commit: string
  /** The commit of the branch it was made on, for a place that says the same on both; null when that branch is gone. */
  madeOn: string | null
  /** The paths another branch may have a file at, beside its own; asked only when it is not there. */
  otherPaths(path: string): Promise<readonly string[]>
  /** For a file that the change made and the branch does not have: the ones of its name that came there. Only one with its lines counts. */
  elsewhere(path: string): Promise<readonly string[]>
}

/** Each place with its answer. */
export async function answered(places: readonly Place[], branch: OtherBranch): Promise<AnsweredPlace[]> {
  const { files, commit, madeOn } = branch
  const paths = new Set([...new Set(places.map((p) => p.path))].slice(0, FILES_READ))

  const there = async (place: Place & { at?: string }): Promise<{ file: FileThen; path: string } | null> => {
    const names = [...new Set([...(place.at ? [place.at] : []), place.path, ...(place.was ? [place.was] : [])])]
    for (const path of names) {
      const file = await files.file(commit, path)
      if (file) return { file, path }
    }
    for (const path of await branch.otherPaths(place.path)) {
      const file = names.includes(path) ? null : await files.file(commit, path)
      if (file) return { file, path }
    }
    return null
  }

  const one = async (p: Place): Promise<AnsweredPlace> => {
    const { at: _at, answer: _answer, ...place } = p as Place & Partial<AnsweredPlace>
    if (!paths.has(place.path)) return { ...place, answer: 'unclear' }
    const found = await there(p)
    if (!found && place.file === 'added') {
      for (const path of await branch.elsewhere(place.path)) {
        const file = await files.file(commit, path)
        if (file && answerOf(place, file.keys ?? [], file.blob) === 'there') return { ...place, at: path, answer: 'there' }
      }
    }
    const at = found && found.path !== place.path ? { at: found.path } : {}
    // a file that is there and has no lines to compare
    if (found && found.file.keys === null && place.blob === undefined && place.file !== 'removed') return { ...place, ...at, answer: 'unclear' }
    const answer = answerOf(place, found ? (found.file.keys ?? []) : null, found?.file.blob ?? null)
    if (answer === 'there' || !found || madeOn === null) return { ...place, ...at, answer }
    const own = await files.file(madeOn, place.path)
    return { ...place, ...at, answer: sameThere(place, own?.keys ?? null, found.file.keys) ? 'there' : answer }
  }
  return Promise.all(places.map(one))
}
