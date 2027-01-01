/**
 * Recognises the text of a page, each page in a process of its own (`child.ts`). A picture comes from people, and some are made to do harm: such a
 * process has no secret in its environment, and it is ended when it takes too much time or memory. The program itself goes on.
 */
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import type { PageRead } from '@nexgile/text-recognition'
import { type GivenBytes, ownProcess } from '../own-process/index.ts'
import type { PageOrder } from './child.ts'

/** One page keeps one processor busy, for 3 to 9 seconds. The Runtime needs one too. */
const AT_ONCE = Math.max(1, Math.min(2, availableParallelism() - 1))
/** A picture of a whole web page is read in pieces, and takes a minute. */
const MOST_MS = 90_000
/** An A4 page takes 550 MB. */
const MOST_MEMORY = 1024 * 1024 * 1024
const CHILD = fileURLToPath(new URL('./child.ts', import.meta.url))

export type PageAnswer = { ok: true; read: PageRead } | { ok: false; why: 'too_much' | 'broken' } | { ok: false; why: 'no_room' }

export interface PageReader {
  /** Rejects only when the signal ends it. */
  read(bytes: GivenBytes, order: PageOrder, signal?: AbortSignal): Promise<PageAnswer>
}

export interface PageReaderOptions {
  mostMs?: number
  mostMemory?: number
  /** For a test: another process in place of the reader. */
  child?: string
}

export function createPageReader({ mostMs = MOST_MS, mostMemory = MOST_MEMORY, child = CHILD }: PageReaderOptions = {}): PageReader {
  const readers = ownProcess({ child, atOnce: AT_ONCE, mostMs, mostMemory })
  return {
    async read(bytes, order, signal) {
      const answer = await readers.run(bytes, { args: [JSON.stringify(order)], ...(signal && { signal }) })
      return answer.ok ? { ok: true, read: JSON.parse(answer.said) as PageRead } : { ok: false, why: answer.why }
    },
  }
}
