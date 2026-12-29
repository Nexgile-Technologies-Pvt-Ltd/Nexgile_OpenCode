/**
 * One run of a converter script (`ingest-worker.ts`, `recognise/worker.ts`) as a child process, with the limits that
 * keep a crafted or a very large file from hurting anything else: only PATH and TMPDIR (a new empty folder, removed
 * afterwards in every case) in its environment, the file's bytes on stdin, and a kill after the time limit, past the
 * cap of its output or above the memory cap (resident memory read from /proc/<pid>/status every 500 ms on Linux). A
 * converter may start a program of its own (LibreOffice, DRD-11): each limit counts for all of them, and what is stopped
 * is the whole group.
 * Its stderr is read and dropped, because it may quote the file.
 */
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { setPriority, tmpdir } from 'node:os'
import { join } from 'node:path'
import { KNOWLEDGE_LOCKED_REASONS } from '@nexgile/platform-client/schemas/specs-knowledge'
import { isDiskFull } from '@nexgile/file-readers/office-run'
import { residentBytes } from '@nexgile/text-vectors/memory'
import { NO_ROOM_EXIT } from './converter-exits.ts'

export { residentBytes }

/** Why a converter was stopped, or could not read the file. */
export const EXTRACT_FAILURES = ['timeout', 'too_large', 'convert_error', ...KNOWLEDGE_LOCKED_REASONS] as const
export type ExtractFailure = (typeof EXTRACT_FAILURES)[number]

/** The converter could not be reached, had no room on its disk, or answered wrongly: the ingest job's attempt fails and PLT-02 retries it. */
export class ExtractUnavailable extends Error {
  constructor(
    message: string,
    /** What the extract service answered, when it did. */
    readonly status: number | null = null,
  ) {
    super(message)
    this.name = 'ExtractUnavailable'
  }
}

const NO_ROOM = 'the disk for temporary files is full'

export interface ConverterLimits {
  /** The run may take this long, or with `perLine` each line of its output. */
  timeoutMs: number
  /** The most bytes of output, or with `perLine` of one line. */
  capBytes: number
  maxRssMb: number
  perLine?: boolean
  /** Lets everything else go first when the machine is busy (for work nobody waits for). */
  lowPriority?: boolean
  /** How often resident memory is read (ms); default 500. */
  rssIntervalMs?: number
  /** Called with the child's pid once it started (tests check it is gone afterwards). */
  onSpawn?: (pid: number) => void
  /** Called with the child's peak resident memory in bytes, where /proc tells it (ingest-worker.test.ts prints it). */
  onPeakRss?: (bytes: number) => void
}

/** How a run ended: why it was stopped (null when it was not), and its exit code. */
export interface ConverterEnd {
  failure: ExtractFailure | null
  code: number | null
}

/** The process and all it started, as far as /proc tells. */
async function treeOf(pid: number): Promise<number[]> {
  const threads = await readdir(`/proc/${pid}/task`).catch(() => [])
  const children = await Promise.all(threads.map((thread) => readFile(`/proc/${pid}/task/${thread}/children`, 'utf8').catch(() => '')))
  const pids = children.flatMap((line) => line.split(' ').map(Number).filter((n) => n > 0))
  return [pid, ...(await Promise.all(pids.map(treeOf))).flat()]
}

/** Resident memory of a process and all it started, in bytes; null where there is no /proc. */
async function residentBytesOfTree(pid: number): Promise<number | null> {
  const sizes = (await Promise.all((await treeOf(pid)).map(residentBytes))).filter((size) => size !== null)
  return sizes.length > 0 ? sizes.reduce((sum, size) => sum + size, 0) : null
}

/** A process group is how all that a converter started can be stopped at once; Windows has none. */
const GROUPS = process.platform !== 'win32'

const NEWLINE = 10

/** Runs `cmd` on `bytes` and gives its output piece by piece, then how it ended. Leaving the loop early stops the child. */
export async function* converterOutput(cmd: readonly string[], bytes: Uint8Array, limits: ConverterLimits, signal?: AbortSignal): AsyncGenerator<Uint8Array, ConverterEnd> {
  const dir = await mkdtemp(join(tmpdir(), 'nexgile-knowledge-')).catch((err: unknown) => {
    throw isDiskFull(err) ? new ExtractUnavailable(NO_ROOM) : err
  })
  let failure: ExtractFailure | null = null
  let child: ReturnType<typeof Bun.spawn> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let watch: ReturnType<typeof setInterval> | null = null
  const stop = () => {
    if (!child) return
    try {
      if (GROUPS) process.kill(-child.pid, 'SIGKILL')
      else child.kill('SIGKILL')
    } catch {
      // already gone
    }
  }
  const kill = (reason: ExtractFailure) => {
    failure ??= reason
    stop()
  }
  const startTimer = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => kill('timeout'), limits.timeoutMs)
  }
  const onAbort = () => kill('timeout')
  try {
    child = Bun.spawn([...cmd], {
      stdin: bytes,
      stdout: 'pipe',
      stderr: 'pipe',
      detached: GROUPS,
      // Only these two: the child must hold no DATABASE_URL, storage keys or tokens.
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', TMPDIR: dir },
    })
    const pid = child.pid
    limits.onSpawn?.(pid)
    if (limits.lowPriority) {
      try {
        setPriority(pid, 10)
      } catch {
        // it ended already, or this system has no priorities
      }
    }
    // stderr is drained from the start (a full pipe would stall the child) and dropped: it may quote the file.
    const stderrDrained = new Response(child.stderr as ReadableStream<Uint8Array>).arrayBuffer().catch(() => undefined)
    startTimer()
    if (signal?.aborted) onAbort()
    signal?.addEventListener('abort', onAbort, { once: true })
    let peak = 0
    const rssLimit = limits.maxRssMb * 1024 * 1024
    watch = setInterval(() => {
      void residentBytesOfTree(pid).then((rss) => {
        if (rss === null) return
        peak = Math.max(peak, rss)
        if (rss > rssLimit) kill('too_large')
      })
    }, limits.rssIntervalMs ?? 500)
    let size = 0
    const reader = (child.stdout as ReadableStream<Uint8Array>).getReader()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      const lineEnd = limits.perLine ? value.lastIndexOf(NEWLINE) : -1
      if (lineEnd !== -1) startTimer()
      size = lineEnd === -1 ? size + value.byteLength : value.byteLength - lineEnd - 1
      yield value
      if (size > limits.capBytes) {
        kill('too_large')
        await reader.cancel().catch(() => undefined)
        break
      }
    }
    // One more sample as the output ends, while the child is most likely still there: a conversion shorter than
    // one interval has no other (a reaped child has no /proc entry, so a sample after exit reads nothing)
    const last = await residentBytes(pid)
    if (last !== null) peak = Math.max(peak, last)
    const code = await child.exited
    await stderrDrained
    if (peak > 0) limits.onPeakRss?.(peak)
    if (code === NO_ROOM_EXIT) throw new ExtractUnavailable(NO_ROOM)
    return { failure, code }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    if (timer) clearTimeout(timer)
    if (watch) clearInterval(watch)
    // also what a converter that ended by itself left behind
    stop()
    await child?.exited.catch(() => undefined)
    await rm(dir, { recursive: true, force: true })
  }
}
