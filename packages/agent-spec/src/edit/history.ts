/**
 * Taking a change back, and doing it again (STU-5). Meanwhile somebody else may have changed the package, so nothing is put back as it was:
 * the change is taken out of what is there now, as two people's changes are joined (`../merge`). Where somebody else has changed the same,
 * nothing happens, and the answer names the places.
 */
import { joinPackages, type Conflict } from '../merge/index.ts'
import type { PackageFiles } from '../files/read.ts'

/** The whole texts of the files that a change has touched, before and after it. Null: there was no such file. */
export type Change = ReadonlyMap<string, { before: string | null; after: string | null }>

export type Undone =
  | { ok: true; files: PackageFiles; change: Change }
  /** Somebody has changed these places since. */
  | { ok: false; places: Conflict[] }

/** The same change the other way round. */
export const turned = (change: Change): Change => new Map([...change].map(([file, { before, after }]) => [file, { before: after, after: before }]))

const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
/** With its byte order mark and its line ends. */
export const wholeText = (files: PackageFiles, path: string): string | null => (files.has(path) ? decoder.decode(files.get(path)) : null)

/** Takes a change out of the files as they are now. `redo` is the same with the change `turned`. */
export function undo(now: PackageFiles, change: Change): Undone {
  const side = (texts: Iterable<[string, string | null]>) => new Map([...texts].filter((one): one is [string, string] => one[1] !== null))
  const paths = [...change.keys()]
  const theirs = side(paths.map((path) => [path, wholeText(now, path)]))
  const joined = joinPackages(side(paths.map((path) => [path, change.get(path)!.after])), theirs, side(paths.map((path) => [path, change.get(path)!.before])))
  if (joined.kind === 'conflict') return { ok: false, places: joined.conflicts }
  const files = new Map(now)
  const done = new Map<string, { before: string | null; after: string | null }>()
  for (const path of paths) {
    const [before, after] = [theirs.get(path) ?? null, joined.files.get(path) ?? null]
    if (before === after) continue
    done.set(path, { before, after })
    if (after === null) files.delete(path)
    else files.set(path, new TextEncoder().encode(after))
  }
  return { ok: true, files, change: done }
}
export const redo = (now: PackageFiles, change: Change): Undone => undo(now, turned(change))
