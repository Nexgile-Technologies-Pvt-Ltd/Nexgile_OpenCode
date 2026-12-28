/** Reads pages, each in a process of its own (`page-child.ts`), which has no secret and is ended when it takes too much time or memory. */
import { fileURLToPath } from 'node:url'
import { ownProcess } from '../own-process/index.ts'
import type { PageOrder, ReadPage } from './page.ts'

const CHILD = fileURLToPath(new URL('./page-child.ts', import.meta.url))
/** So many pages are read at the same time by one program. */
const AT_ONCE = 3
const MOST_MS = 20_000
const MOST_MEMORY = 768 * 1024 * 1024

/** `null`: the page is no text, or it took too much time or memory. Rejects only when the signal ends it. */
export type PageReader = (bytes: Uint8Array, order: PageOrder, signal?: AbortSignal) => Promise<ReadPage | null>

export function createPageReader({ child = CHILD, mostMs = MOST_MS }: { child?: string; mostMs?: number } = {}): PageReader {
  const readers = ownProcess({ child, atOnce: AT_ONCE, mostMs, mostMemory: MOST_MEMORY })
  return async (bytes, order, signal) => {
    const answer = await readers.run(bytes, { args: [JSON.stringify(order)], ...(signal && { signal }) })
    return answer.ok ? (JSON.parse(answer.said) as ReadPage | null) : null
  }
}
