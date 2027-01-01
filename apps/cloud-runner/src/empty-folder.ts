import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Empties the folder of a chat and leaves the folder itself. The chat's own program was given this one when it started (`agent-view.ts`), and would not see
 * another one of the same name that comes in its place.
 */
export function emptyFolder(folder: string): void {
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch {
    return // there is none
  }
  for (const name of names) rmSync(join(folder, name), { recursive: true, force: true })
}
