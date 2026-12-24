/**
 * A path's file name and extension, both in lower case, for looking up what kind of file it is. Reads `/` and `\\`; a dot
 * in a folder's name is no extension. A dot file is its own extension: `.gitignore` is `gitignore`, `.env.local` is `local`.
 */
export function fileNameParts(path: string): { name: string; extension: string } {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1).toLowerCase()
  const dot = name.lastIndexOf('.')
  return { name, extension: dot === -1 ? '' : name.slice(dot + 1) }
}

/** The name to show and to save under. Only an address has a query: `mast #1.png` is a file's whole name. */
export function displayFileName(path: string): string {
  const withoutQuery = /^[a-z][a-z\d+.-]+:/i.test(path) ? path.split(/[?#]/)[0]! : path
  return withoutQuery.split(/[\\/]/).pop() ?? ''
}
