/**
 * Takes files and folders away. `rmSync` of Node.js 24 before 24.15 does nothing on Windows, and says nothing, when a letter of the path is no plain one, as in
 * `C:\Users\Jürgen`: a copy of a private key stayed beside it, and "deleted" was not true. So nothing here calls it, and a test holds that.
 */
import { unlinkSync } from 'node:fs'
import { rm } from 'node:fs/promises'

/** One file. Nothing, when it is not there. */
export function takeFile(path: string): void {
  try {
    unlinkSync(path)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
}

/** A folder with everything in it. Nothing, when it is not there. */
export const takeFolder = (path: string): Promise<void> => rm(path, { recursive: true, force: true })
