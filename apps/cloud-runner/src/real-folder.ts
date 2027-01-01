/**
 * Writing where commands write too: below a folder of `HOME` that they have (`tool-folders.ts`), or in the folder of a sandbox. A link that one of them put in the
 * place of a folder or of a file would lead the runner out of it, and the runner may write far more than a command. So each folder on the way is opened without
 * following a link, and stays the same one while the runner works in it; and a file comes into its place as a new one.
 */
import { randomBytes } from 'node:crypto'
import { closeSync, constants, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const A_FOLDER = constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0)

/** `work` in the folder `names` below `root`, which is the runner's own. What is missing is made. It throws where something else than a folder stands on the way. */
export function inRealFolder<T>(root: string, names: readonly string[], work: (folder: string) => T): T {
  const held: number[] = []
  const hold = (path: string, flags = A_FOLDER): string => {
    const folder = openSync(path, flags)
    held.push(folder)
    // Under this name it is the same folder, whatever a command puts in its place. Elsewhere than on Linux no command runs beside the runner's own account
    return process.platform === 'linux' ? `/proc/self/fd/${folder}` : path
  }
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    let folder = hold(root, A_FOLDER & ~(constants.O_NOFOLLOW ?? 0))
    for (const name of names) {
      const path = join(folder, name)
      try {
        mkdirSync(path, { mode: 0o700 })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
      folder = hold(path)
    }
    return work(folder)
  } finally {
    for (const folder of held) closeSync(folder)
  }
}

/** A file with this text, in the place of whatever has the name: a link goes, and what it led to stays as it is. */
export function putFile(folder: string, name: string, text: string): void {
  const next = join(folder, `.${name}.${randomBytes(6).toString('hex')}`)
  try {
    writeFileSync(next, text, { flag: 'wx' })
    renameSync(next, join(folder, name))
  } catch (error) {
    rmSync(next, { force: true })
    throw error
  }
}
