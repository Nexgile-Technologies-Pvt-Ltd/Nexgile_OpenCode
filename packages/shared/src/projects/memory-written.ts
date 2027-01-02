/**
 * Somebody wrote in the notes of a project (its MEMORY.md): a person in the settings, a colleague, an agent, the look through
 * the notes. Whoever shows the notes hears of it: without that they stood there as they were until somebody pressed Refresh.
 */
let heard: ((memoryFile: string) => void) | null = null

/** One listener for the program: the one that tells the windows (`handlers/rpc/projects.ts` of server-core). */
export function onMemoryWritten(listener: ((memoryFile: string) => void) | null): void {
  heard = listener
}

/** Call it after each write of a MEMORY.md. */
export function memoryWritten(memoryFile: string): void {
  heard?.(memoryFile)
}
