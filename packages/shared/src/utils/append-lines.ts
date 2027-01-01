import { appendFileSync, closeSync, openSync, readSync, statSync, truncateSync } from 'node:fs'

/**
 * Adds whole lines to a file of lines, one entry on each. A full disk takes the first part of a line and refuses the rest, and so does a
 * program that ends in the middle: the next line would then stand behind half a one, and a reader that leaves out what it cannot read
 * would lose both. So what was cut off now is taken away again, and what was cut off before gets its end.
 *
 * `text` ends with a line break. `append` is for tests.
 */
export function appendLinesSync(file: string, text: string, options: { mode?: number } = {}, append: typeof appendFileSync = appendFileSync): void {
  const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0
  try {
    append(file, `${size > 0 && !endsWithBreak(file, size) ? '\n' : ''}${text}`, { encoding: 'utf-8', ...options })
  } catch (error) {
    try {
      truncateSync(file, size)
    } catch {
      // There is no file, or it cannot be written at all
    }
    throw error
  }
}

function endsWithBreak(file: string, size: number): boolean {
  const last = Buffer.alloc(1)
  const fd = openSync(file, 'r')
  try {
    return readSync(fd, last, 0, 1, size - 1) !== 1 || last[0] === 0x0a
  } finally {
    closeSync(fd)
  }
}
