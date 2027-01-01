/** The files of a call, for its function (docs/agents/workers.md#files): in the input and in the output stands a text for each of them. */
import { FunctionFailure } from './function.ts'
import { Interrupted } from './run-call.ts'
import { type CallFile, LIMITS, NotTaken, type Wire, WorkerRefused } from './wire.ts'

export interface GivenFile {
  /** With its end, as people shall see it: `letter.pdf`. */
  name: string
  bytes: Uint8Array
  /** What it is, when you know it: `application/pdf`. The Runtime looks for itself. */
  type?: string
}

export interface CallFiles {
  /**
   * The bytes of a file whose number stands in the input. In a read or an action of the business map the rules of the area for the content were asked before the function
   * began. In a step of a workflow they are asked now, and the function fails with the code `file_held` when they do not let it go.
   *
   * @example
   * const { name, bytes } = await files.read(input.contract)
   */
  read(file: string): Promise<CallFile>
  /**
   * Hands a file over that the function has made, of 50 MB at most, or as much as the area takes when that is more: 100 MB. What it gives stands for the file in the output, at a field with the format "file". One that is in no output is deleted.
   *
   * @example
   * return { letter: await files.give({ name: 'letter.pdf', bytes }) }
   */
  give(file: GivenFile): Promise<string>
}

/** What a function hears when the Runtime does not do it. `again`: later it may go well. */
const FAILURES: Record<string, { code: string; again: boolean }> = {
  not_there: { code: 'file_not_there', again: false },
  file_lost: { code: 'file_lost', again: false },
  held: { code: 'file_held', again: false },
  not_taken: { code: 'file_not_taken', again: false },
}
const OVER = new Set(['canceled', 'too_late', 'unknown', 'not_begun'])

function reasonOf(error: unknown): unknown {
  if (error instanceof WorkerRefused) return new Interrupted('canceled', 'The Runtime does not take the access key any longer.')
  if (!(error instanceof NotTaken)) return error
  const { status, reason, message } = error
  if (reason !== null && OVER.has(reason)) return new Interrupted('canceled', message)
  if (status === 413) return new FunctionFailure('The file is too large for the Runtime, or for a proxy in front of it.', { code: 'too_large', again: false })
  if (status === 404 && reason === null) return new FunctionFailure('This Runtime has no files for workers. It is older than this worker.', { code: 'no_files', again: false })
  return new FunctionFailure(message, FAILURES[reason ?? ''] ?? { code: 'file_not_taken', again: false })
}

/** Those of one call. With `signal`, nobody waits for them any longer. */
export function filesOf(wire: Pick<Wire, 'readFile' | 'giveFile'>, ticket: string): (signal: AbortSignal) => CallFiles {
  return (signal) => ({
    async read(file) {
      if (typeof file !== 'string' || file === '') throw new TypeError('files.read takes the text that stands in the input for the file.')
      return wire.readFile(ticket, file, signal).catch((error: unknown) => {
        throw reasonOf(error)
      })
    },
    async give({ name, bytes, type }) {
      if (typeof name !== 'string' || name.trim() === '' || name.length > LIMITS.fileName) throw new TypeError(`The name of a file has 1 to ${LIMITS.fileName} characters.`)
      if (!(bytes instanceof Uint8Array)) throw new TypeError(`${name}: "bytes" is a Uint8Array, such as the Buffer of readFile.`)
      if (bytes.length > LIMITS.fileBytes) throw new FunctionFailure(`The file "${name}" is larger than ${LIMITS.fileBytes / 1024 / 1024} MB, and the Runtime takes none that is.`, { code: 'too_large', again: false })
      return wire.giveFile(ticket, { name, type, bytes }, signal).catch((error: unknown) => {
        throw reasonOf(error)
      })
    },
  })
}
