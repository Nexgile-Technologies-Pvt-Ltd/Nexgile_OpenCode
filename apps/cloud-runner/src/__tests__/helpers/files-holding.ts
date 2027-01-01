import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/** Every file under `dir`; none when there is no such folder. A name that is gone again when it is looked at is left out, or, with `all`, an ENOENT. */
export function walk(dir: string, all = false, out: string[] = []): string[] {
  if (!statSync(dir, { throwIfNoEntry: false })) return out
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const st = statSync(path, { throwIfNoEntry: all && !isLink(path) })
    if (!st) continue
    if (st.isDirectory()) walk(path, all, out)
    else if (st.isFile()) out.push(path)
  }
  return out
}

/** Windows says these of a file whose name another one takes at this moment. */
const IS_GONE = ['ENOENT', ...(process.platform === 'win32' ? ['EBUSY', 'EPERM', 'EACCES'] : [])]

/** Whether there is a link at `path`: one that leads nowhere is no file that is gone. */
const isLink = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false

/**
 * The files under `dir` whose bytes contain any of `needles` (`grep -rl`), relative to it. The runner goes on writing meanwhile (a
 * `.tmp` that is renamed into its place): when a file is gone before it was looked at or read, the whole search begins again,
 * so that what it became is read too.
 */
export function filesHolding(dir: string, needles: ReadonlyArray<string | Buffer>): string[] {
  const buffers = needles.map(needle => Buffer.from(needle))
  for (let left = 20; ; left--) {
    try {
      return walk(dir, true).filter(file => {
        const bytes = readFileSync(file)
        return buffers.some(buffer => bytes.includes(buffer))
      }).map(file => relative(dir, file))
    } catch (error) {
      if (!IS_GONE.includes(String((error as NodeJS.ErrnoException).code)) || left === 0) throw error
    }
  }
}
