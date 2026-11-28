/**
 * JSON files the app reads as JSON with comments (JSONC): hooks.json (hooks finding 12). The
 * editor must not mark their `//` comments and trailing commas as errors. Kept apart from
 * monaco.ts so a settings page can name a file without loading the editor.
 */

/** Globs (matched against the file's URI) of the JSONC files every workspace has. */
export const JSONC_FILE_GLOBS: readonly string[] = ['**/.nexgile/hooks.json']

const extraPaths = new Set<string>()
const listeners = new Set<() => void>()

/** Read this file as JSONC in the editor too, e.g. the global hooks.json under a custom config folder. */
export function markJsoncFile(path: string): void {
  if (!path || extraPaths.has(path)) return
  extraPaths.add(path)
  for (const listener of listeners) listener()
}

/** Paths named with `markJsoncFile`, so far. */
export function markedJsoncFiles(): string[] {
  return [...extraPaths]
}

export function subscribeJsoncFiles(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

