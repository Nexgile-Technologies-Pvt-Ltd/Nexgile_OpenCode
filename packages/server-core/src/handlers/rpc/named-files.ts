/**
 * The files outside a chat's folders that a language server named as a definition or a use (#28): the source of Go's
 * standard library, a C++ header in /usr/include. The editor may read exactly these, never write them.
 */

/** More than any walk through a library; the oldest are forgotten first */
const MAX_NAMED = 5_000

const named = new Set<string>()

export function rememberNamedFiles(paths: readonly string[]): void {
  for (const path of paths) {
    named.delete(path)
    named.add(path)
  }
  for (const path of named) {
    if (named.size <= MAX_NAMED) break
    named.delete(path)
  }
}

export function isNamedFile(path: string): boolean {
  return named.has(path)
}
