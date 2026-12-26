/** File paths as the `file:` URIs of the Language Server Protocol, and back. */
import { fileURLToPath, pathToFileURL } from 'node:url'

export function fileUri(path: string): string {
  return pathToFileURL(path).href
}

/** The file path of a `file:` URI (null for other schemes); Windows drive letters upper-cased. */
export function uriToPath(uri: string): string | null {
  if (!uri.startsWith('file:')) return null
  try {
    const path = fileURLToPath(uri)
    return /^[a-z]:\\/.test(path) ? path[0]!.toUpperCase() + path.slice(1) : path
  } catch {
    return null
  }
}
