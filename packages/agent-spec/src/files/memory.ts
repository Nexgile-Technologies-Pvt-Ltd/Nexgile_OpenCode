import type { Template } from '../file-templates/index.ts'
import type { TableFields, TableFileProblem } from '../own-tables/index.ts'
import type { PackageFiles } from './read.ts'

/**
 * What a program keeps that reads the same package again and again, such as an editor after each change (#1555). Reading YAML takes most of
 * the time, and nearly all files are as they were. Only files without a mistake are kept, so whatever is said about a file comes from
 * reading it.
 *
 * A file is known by its array, not by its content: whoever changes a file makes a new array, as `writePackage` does. An array that was read
 * is never written into. What nobody holds any more is forgotten.
 */
export class PackageMemory {
  /** The value of a file, which had no mistake under this path. */
  readonly right = new WeakMap<Uint8Array, { path: string; value: unknown }>()
  /** Files whose text holds nothing that looks like a key or a password. */
  readonly withoutSecret = new WeakSet<Uint8Array>()
  /** Files whose text holds no sign that nobody sees, and no letter that looks like another one. */
  readonly plain = new WeakSet<Uint8Array>()
  /** Templates as they were read (../file-templates). */
  readonly templates = new WeakMap<Uint8Array, Template>()
  /** What was found in the files of a table, by the first of them, as each business object describes it. */
  readonly tables = new WeakMap<Uint8Array, ReadonlyArray<{ fields: TableFields; key: readonly string[]; files: ReadonlyArray<Uint8Array | undefined>; problems: TableFileProblem[] }>>()
  /** The files that came last. */
  private last: PackageFiles = new Map()

  /**
   * The same files, each as the array that came before when it holds the same: for whoever gets all files anew each time, from a folder, an
   * archive or a database, and for whoever compares two versions.
   */
  known(files: PackageFiles): Map<string, Uint8Array> {
    const { last } = this
    const same = new Map([...files].map(([path, bytes]) => {
      const before = last.get(path)
      return [path, before !== undefined && sameBytes(before, bytes) ? before : bytes] as const
    }))
    this.last = same
    return same
  }
}

/** Whether two files hold the same. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let at = 0; at < a.length; at++) if (a[at] !== b[at]) return false
  return true
}
