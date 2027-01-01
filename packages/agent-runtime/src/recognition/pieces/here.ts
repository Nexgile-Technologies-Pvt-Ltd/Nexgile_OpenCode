/** The small models on this machine as a reader of everything on a page. Nothing leaves the machine, and it costs nothing but time. */
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { NO_REPORTS } from '@nexgile/text-vectors/no-reports'
import { behind, type OwnProcess, ownProcess } from '../../own-process/index.ts'
import type { PiecesOrder } from './here-child.ts'
import type { KeptPieces } from './kept.ts'
import type { PageToRead, PiecesAnswer, PiecesReader } from './reader.ts'

const THREADS = Math.max(1, Math.min(4, availableParallelism() - 1))
/** An A4 page takes 4 to 10 seconds with four processors, and one that is full of writing a minute with one. */
const MOST_MS = 180_000
/** The models take 1 GB, and a page the rest. */
const MOST_MEMORY = 2_560 * 1024 * 1024
const CHILD = fileURLToPath(new URL('./here-child.ts', import.meta.url))

/** `folder`: where the files of the models are. */
export function readerHere(folder: string, { child = CHILD, mostMs = MOST_MS, process }: { child?: string; mostMs?: number; process?: OwnProcess } = {}): PiecesReader {
  // one page at a time: it takes all processors that the Runtime can spare
  const readers = process ?? ownProcess({ child, atOnce: 1, mostMs, mostMemory: MOST_MEMORY })
  return {
    async read({ bytes, form, page, inside, first }: PageToRead, signal): Promise<PiecesAnswer> {
      const head = new TextEncoder().encode(JSON.stringify(first === null ? { width: 0, angle: 0, words: [] } : { width: first.width, angle: first.angle, words: first.lines.flat(2).map(({ text, x, y, w, h, isSure }) => ({ text, x, y, w, h, isSure })) }))
      const before = new Uint8Array(4 + head.length)
      new DataView(before.buffer).setUint32(0, head.length, true)
      before.set(head, 4)
      const answer = await readers.run(behind(before, bytes), { args: [JSON.stringify({ form, page, inside: inside ?? null, folder, threads: THREADS } satisfies PiecesOrder)], env: NO_REPORTS, ...(signal && { signal }) })
      if (!answer.ok) return { kind: 'failed', why: answer.why === 'no_room' ? 'later' : answer.why, message: WORDS[answer.why] }
      return { kind: 'read', found: JSON.parse(answer.said) as KeptPieces, costUsd: null }
    },
  }
}
const WORDS = {
  too_much: 'It took longer or more memory than one page may.',
  no_room: 'This machine has no memory left for it now.',
  broken: 'The page could not be opened.',
} as const
