/** Has a file made in a process of its own, so that a large one holds up no other run. */
import { fileURLToPath } from 'node:url'
import { NotNow } from '../contracts/index.ts'
import { type OwnProcess, ownProcess } from '../own-process/index.ts'
import type { Counted } from '@nexgile/agent-spec/file-templates'
import type { FileMade, FileOrder } from './make.ts'

/** One file. A Word file with 30 pages and 5 tables takes less than a second. */
const MOST_MS = 60_000
const MOST_MEMORY = 1024 * 1024 * 1024
const AT_ONCE = 2

export type Made = { ok: true; bytes: Uint8Array; holds: Counted[] } | { ok: false; message: string }

export interface FileWriter {
  /** Throws `NotNow` when the server has no memory for it. */
  write(order: FileOrder, signal?: AbortSignal): Promise<Made>
}

export const createFileWriter = (of: Pick<OwnProcess, 'run'> = ownProcess({ child: fileURLToPath(new URL('./child.ts', import.meta.url)), atOnce: AT_ONCE, mostMs: MOST_MS, mostMemory: MOST_MEMORY })): FileWriter => ({
  async write(order, signal) {
    const answer = await of.run(new TextEncoder().encode(JSON.stringify(order)), { ...(signal && { signal }) })
    if (answer.ok) {
      const made = JSON.parse(answer.said) as FileMade
      return made.ok ? { ok: true, bytes: Uint8Array.from(Buffer.from(made.bytes, 'base64')), holds: made.holds } : made
    }
    if (answer.why === 'no_room') throw new NotNow('This server has no memory left to write a file.')
    if (answer.why === 'broken') throw new Error('The program that writes files ended with an error.')
    return { ok: false, message: 'Writing it took more time or memory than one file may. Give it less data, or write several files.' }
  },
})
