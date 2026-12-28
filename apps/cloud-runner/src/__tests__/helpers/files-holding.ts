import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/** Every file under `dir`; none when there is no such folder. */
export function walk(dir: string, out: string[] = []): string[] {
  if (!statSync(dir, { throwIfNoEntry: false })) return out
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const st = statSync(path, { throwIfNoEntry: false })
    if (!st) continue
    if (st.isDirectory()) walk(path, out)
    else if (st.isFile()) out.push(path)
  }
  return out
}

/**
 * The files under `dir` whose bytes contain any of `needles` (`grep -rl`), relative to it. The runner goes on writing meanwhile (a
 * `.tmp` that is renamed into its place): when a file is gone before it was read, the whole search begins again, so that what
 * it became is read too.
 */
export function filesHolding(dir: string, needles: ReadonlyArray<string | Buffer>): string[] {
  const buffers = needles.map(needle => Buffer.from(needle))
  for (let left = 20; ; left--) {
    try {
      return walk(dir).filter(file => {
        const bytes = readFileSync(file)
        return buffers.some(buffer => bytes.includes(buffer))
      }).map(file => relative(dir, file))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || left === 0) throw error
    }
  }
}
