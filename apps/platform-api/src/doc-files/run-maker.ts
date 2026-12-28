/**
 * Starts the file maker (`maker.ts`, SGN-3) on a folder, as the knowledge converter is started
 * (knowledge/converter-process.ts): a child process with only PATH and TMPDIR in its environment, killed after its time
 * or above its memory (resident memory from /proc every 500 ms, on Linux). `inMakerFolder` gives the folder, new and
 * empty, and removes it whatever happens.
 *
 * What the child writes to stderr may quote a document: it is read, so a full pipe does not stop the child, and dropped.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { residentBytes } from '../knowledge/converter-process.ts'
import type { MakerOperation } from './maker.ts'

export const MAKER_PATH = fileURLToPath(new URL('./maker.ts', import.meta.url))

export const MAKER_LIMITS: Record<MakerOperation, { timeoutMs: number; maxRssMb: number }> = {
  make: { timeoutMs: 10 * 60_000, maxRssMb: 1024 },
  pages: { timeoutMs: 5 * 60_000, maxRssMb: 1024 },
  edits: { timeoutMs: 60_000, maxRssMb: 768 },
  template: { timeoutMs: 20_000, maxRssMb: 512 },
  returned: { timeoutMs: 60_000, maxRssMb: 768 },
  old_system: { timeoutMs: 5 * 60_000, maxRssMb: 1536 },
}

export type MakerFailure = 'timeout' | 'too_large' | 'no_font' | 'not_one_page' | 'failed'

export class MakerFailed extends Error {
  constructor(readonly reason: MakerFailure) {
    super(`the file maker ended: ${reason}`)
    this.name = 'MakerFailed'
  }
}

/** What `maker.ts` prints. */
export type MakerAnswer<T> = { ok: T } | { refused: string }

export interface RunMakerOptions {
  timeoutMs?: number
  maxRssMb?: number
  signal?: AbortSignal
  /** Tests only: another command than `bun maker.ts`. */
  command?: readonly string[]
  /** Called with the child's peak resident memory in bytes, where /proc tells it. */
  onPeakRss?: (bytes: number) => void
}

export async function inMakerFolder<T>(use: (folder: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-doc-file-'))
  try {
    return await use(folder)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

/** Runs one operation on the folder and answers what it printed. */
export async function runMaker<T>(folder: string, operation: MakerOperation, options: RunMakerOptions = {}): Promise<MakerAnswer<T>> {
  const limits = MAKER_LIMITS[operation]
  let failure: MakerFailure | null = null
  const child = Bun.spawn([...(options.command ?? [process.execPath, MAKER_PATH]), folder, operation], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', TMPDIR: folder },
  })
  const end = (reason: MakerFailure) => {
    failure ??= reason
    child.kill('SIGKILL')
  }
  const onAbort = () => end('timeout')
  const timer = setTimeout(() => end('timeout'), options.timeoutMs ?? limits.timeoutMs)
  options.signal?.addEventListener('abort', onAbort, { once: true })
  if (options.signal?.aborted) onAbort()
  let peak = 0
  const most = (options.maxRssMb ?? limits.maxRssMb) * 1024 * 1024
  const watch = setInterval(() => {
    void residentBytes(child.pid).then((bytes) => {
      if (bytes === null) return
      peak = Math.max(peak, bytes)
      if (bytes > most) end('too_large')
    })
  }, 500)
  try {
    const [printed] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).arrayBuffer()])
    const code = await child.exited
    if (peak > 0) options.onPeakRss?.(peak)
    if (failure) throw new MakerFailed(failure)
    const answer = code === 0 ? parsed(printed) : null
    if (!answer) throw new MakerFailed('failed')
    return answer as MakerAnswer<T>
  } finally {
    clearTimeout(timer)
    clearInterval(watch)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

function parsed(printed: string): object | null {
  try {
    const value: unknown = JSON.parse(printed)
    return typeof value === 'object' && value !== null && ('ok' in value || 'refused' in value) ? value : null
  } catch {
    return null
  }
}
