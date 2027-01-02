/**
 * Files that a command writes for somebody. Half a file looks like a whole one, so it has its name only when everything is in it: not when the disk is full,
 * not after Ctrl+C, and not when the program is killed. What is there already stays as it is.
 */
import { randomBytes } from 'node:crypto'
import { link, lstat, open, rename, rm } from 'node:fs/promises'

type Code = NodeJS.ErrnoException

/** Somebody has told the program to stop. */
export class Stopped extends Error {}

export interface NewFile {
  write(text: string | Uint8Array): Promise<void>
  /** Gives it its name. Fails with the code `EEXIST` when somebody has taken that in the meantime. */
  finish(): Promise<void>
  /** Nothing of it is left. */
  undo(): Promise<void>
}

const taken = (path: string): Code => Object.assign(new Error(`${path} is there already`), { code: 'EEXIST' })
const isThere = (path: string): Promise<boolean> => lstat(path).then(() => true, (err: Code) => err.code !== 'ENOENT' && err.code !== 'ENOTDIR')

/** The name of a file or a folder that is not finished. Whoever finds one after a power failure sees what it is. */
export const unfinished = (path: string): string => `${path}.unfinished-${randomBytes(4).toString('hex')}`

/** Nobody but its owner can read it. */
export async function newFile(path: string): Promise<NewFile> {
  if (await isThere(path)) throw taken(path)
  const beside = unfinished(path)
  const file = await open(beside, 'wx', 0o600)
  let isOpen = true
  const close = async () => {
    if (isOpen) await file.close()
    isOpen = false
  }
  return {
    async write(text) {
      // `write` can take a part of it only, as on a disk that is nearly full
      await file.appendFile(text)
    },
    async finish() {
      await file.sync()
      await close()
      try {
        await link(beside, path)
      } catch (err) {
        if ((err as Code).code === 'EEXIST') throw err
        // a disk that knows no second name for a file, such as one of Windows on the network
        if (await isThere(path)) throw taken(path)
        return await rename(beside, path)
      }
      await rm(beside, { force: true })
    },
    async undo() {
      await close().catch(() => {})
      await rm(beside, { force: true })
    },
  }
}

/** A short one in one go. The answer is why it is not there, or null. */
export async function writeNewFile(path: string, text: string | Uint8Array): Promise<Code | null> {
  let file: NewFile | null = null
  try {
    file = await newFile(path)
    await file.write(text)
    await file.finish()
    return null
  } catch (err) {
    await file?.undo()
    return err as Code
  }
}

/** For a person who named the place of a new file. */
export const sayNotWritten = (path: string, { code }: Code): string => code === 'EEXIST' ? `${path} is there already. Name a new file.` : `${path} could not be written (${code ?? 'unknown error'})`
