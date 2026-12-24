/**
 * A path's file name and extension, both in lower case, for looking up what kind of file it is. Reads `/` and `\\`; a dot
 * in a folder's name is no extension. A dot file is its own extension: `.gitignore` is `gitignore`, `.env.local` is `local`.
 */
export function fileNameParts(path: string): { name: string; extension: string } {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1).toLowerCase()
  const dot = name.lastIndexOf('.')
  return { name, extension: dot === -1 ? '' : name.slice(dot + 1) }
}

/** What the server puts before the name of a file attached to a chat, in the chat's `attachments/`: an id and `_`. */
const STORED_ATTACHMENT = /[\\/]attachments[\\/][\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}_(?=[^\\/]+$)/i

/** The last part of a path; a file attached to a chat has the name the person gave it, without the id it is stored under. */
export function fileNameOfPath(path: string): string {
  const stored = STORED_ATTACHMENT.exec(path)
  if (stored) return path.slice(stored.index + stored[0].length)
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

/** The name to show and to save under. Only an address has a query: `mast #1.png` is a file's whole name. */
export function displayFileName(path: string): string {
  const withoutQuery = /^[a-z][a-z\d+.-]+:/i.test(path) ? path.split(/[?#]/)[0]! : path
  return /[\\/]$/.test(withoutQuery) ? '' : fileNameOfPath(withoutQuery)
}
