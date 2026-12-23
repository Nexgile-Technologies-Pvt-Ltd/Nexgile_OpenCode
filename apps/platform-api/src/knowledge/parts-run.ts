/**
 * Reads a file part by part in a child process (DRD-12): `ingest-worker.ts … parts <number>`, which answers part after
 * part. Each part has the time and the memory that a whole file has. A part that stops the converter (it takes too long,
 * needs too much memory, or crashes it) is tried once more by a new one, unless that one had read nothing before it; when
 * it stops that one too it is left out, and the next part goes on.
 */
import { converterOutput, type ConverterEnd, type ConverterLimits, type ExtractFailure } from './converter-process.ts'
import { parsePartLine, partLeftOut, type FilePart, type PartsStart } from './file-parts.ts'
import { withPassword } from './password-frame.ts'
import type { PersonalDataFinding } from '@nexgile/shared/personal-data'
import { linesOf } from './recognise/pages.ts'

/** First how many parts the file has, then each of them. */
export type FileReading = PartsStart | FilePart

export interface PartsRun extends Omit<ConverterLimits, 'perLine' | 'lowPriority'> {
  command: readonly string[]
  /** The most characters of one part. */
  maxChars: number
  /** The error for a file of which nothing can be read. */
  unreadable: (end: ConverterEnd, personalData: PersonalDataFinding[] | null) => Error
  /** The error for work that was stopped from outside. */
  stopped: () => Error
}

/** The parts from number `from` on. A file that cannot be opened, or whose only part cannot be read, throws before the first answer. */
export async function* partsInProcess(run: PartsRun, bytes: Uint8Array, contentType: string, opts: { from: number; password?: string; signal?: AbortSignal }): AsyncGenerator<FileReading> {
  const { command, maxChars, unreadable, stopped, ...limits } = run
  const input = opts.password === undefined ? bytes : withPassword(opts.password, bytes)
  let next = opts.from
  let own: PersonalDataFinding[] | null = null
  let start: PartsStart | null = null
  let isTold = false

  for (;;) {
    const first = next
    let end: ConverterEnd = { failure: null, code: null }
    const args = [contentType, String(maxChars), 'parts', String(first), ...(opts.password === undefined ? [] : ['password'])]
    const output = converterOutput([...command, ...args], input, { ...limits, perLine: true }, opts.signal)
    async function* pieces(): AsyncGenerator<Uint8Array> {
      end = yield* output
    }
    for await (const line of linesOf(pieces())) {
      const said = parsePartLine(line)
      if (!said) continue
      if ('total' in said) start ??= { ...said, personalData: own }
      else if (!('part' in said)) own ??= said.personalData
      else if (start && said.part === next) {
        const isLong = said.markdown.length > maxChars
        if (isLong && start.total === 1) throw unreadable({ failure: 'too_large', code: null }, own)
        if (!isTold) yield start
        isTold = true
        next += 1
        yield isLong ? partLeftOut(said.part, 'too_large') : said
      }
    }
    if (opts.signal?.aborted) throw stopped()
    if (!start) throw unreadable(end, own)
    if (next > start.total) {
      if (!isTold) yield start
      return
    }
    if (next > first) continue
    if (start.total === 1) throw unreadable(end, own)
    if (!isTold) yield start
    isTold = true
    const reason: ExtractFailure = end.failure ?? 'convert_error'
    yield partLeftOut(next, reason)
    next += 1
    if (next > start.total) return
  }
}
