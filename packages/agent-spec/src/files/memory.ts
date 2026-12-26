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
}
