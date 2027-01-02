/**
 * What the model gets of a command that printed much. The Claude program hands it the first 2 KB and the name of a file with the rest, in a folder of its own.
 * In the cloud no command sees that folder, which is everybody's (CTL-8), so `tail` found nothing, and the end is where a build says what went wrong. There the
 * model gets the beginning and the end, and a file that its commands and its file tools see.
 */
import { open } from 'node:fs/promises'
import { isSandboxForced } from '../../sandbox/settings.ts'
import { saveLargeResponse } from '../../utils/large-response.ts'
import type { SecretMask } from '../secret-output.ts'

/** What the program hands the model as it is. */
const INLINE = 30_000
const BEGINNING = 4_000
const END = 16_000
/** Looked through for values of secrets before it is cut, so that none is cut in two. */
const LOOKED_THROUGH = 256 * 1024

const kilobytes = (size: number) => Math.round(size / 1024)
const fromLine = (text: string) => text.slice(text.indexOf('\n') + 1)
const toLine = (text: string) => text.slice(0, text.lastIndexOf('\n') + 1 || undefined)
const beginningOf = (text: string) => toLine(text.slice(0, BEGINNING)).toWellFormed().trimEnd()
const endOf = (text: string) => (text.length > END ? fromLine(text.slice(-END)) || text.slice(-END) : text).toWellFormed().trimEnd()

/** The end of a file, and how long the file is. */
async function lastOf(path: string): Promise<{ last: string; size: number }> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const length = Math.min(size, LOOKED_THROUGH)
    const { bytesRead, buffer } = await file.read(Buffer.alloc(length), 0, length, size - length)
    return { last: buffer.toString('utf8', 0, bytesRead), size }
  } finally {
    await file.close()
  }
}

/** A Bash result of the program, whose values are replaced by their names already, as the model gets it. */
export async function withBothEnds(response: unknown, { mask, sessionPath }: { mask: SecretMask | null; sessionPath: string }): Promise<unknown> {
  if (!isSandboxForced() || typeof response !== 'object' || response === null) return response
  const { persistedOutputPath: kept, persistedOutputSize: size, ...rest } = response as { stdout?: unknown; persistedOutputPath?: unknown; persistedOutputSize?: unknown }
  const { stdout } = rest
  if (typeof stdout !== 'string' || (stdout.length <= INLINE && typeof kept !== 'string')) return response
  let end: string
  let where: string
  if (typeof kept === 'string') {
    try {
      const file = await lastOf(kept)
      // it keeps the first 64 MB
      if (typeof size === 'number' && file.size < size) {
        const note = `[This is the beginning of ${kilobytes(size)} KB of output. Only its first ${kilobytes(file.size)} KB were kept, in ${kept}, for Read and Grep; its end was not. To see the end, run the command again with \`2>&1 | tail -n 200\`.]`
        return { ...rest, stdout: `${beginningOf(stdout)}\n\n${note}` }
      }
      end = endOf(mask ? mask(file.last) : file.last)
    } catch {
      return response
    }
    where = `The whole output is in ${kept}: look in it with Read (offset and limit) or Grep. Commands do not see that file.`
  } else {
    const saved = saveLargeResponse(sessionPath, 'Bash', 'output', stdout)
    if (!saved) return response
    end = endOf(stdout)
    where = `Full output saved to: ${saved.absolutePath}`
  }
  return { ...rest, stdout: `${beginningOf(stdout)}\n\n[This is the beginning of ${kilobytes(typeof size === 'number' ? size : stdout.length)} KB of output, and its end stands below. ${where}]\n\n${end}` }
}
