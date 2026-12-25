/**
 * Reads the text of files, each in a process of its own (`child.ts`). A file comes from people, and some of them are made to do harm: such a
 * process has no secret in its environment, and it is ended when it takes too much time or memory. The program itself goes on.
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { unreadable, type Converted } from './blocks.ts'
import type { Form } from './convert.ts'

/** So many files are read at the same time by one program. The others wait. */
const AT_ONCE = 3
/** A PDF stops by itself before that and gives what it has. */
const MOST_MS = 15_000
const MOST_MEMORY = 768 * 1024 * 1024
const LOOK_MS = 100
const CHILD = fileURLToPath(new URL('./child.ts', import.meta.url))

export interface DocumentReaderOptions {
  mostMs?: number
  mostMemory?: number
  /** For a test: another process in place of the reader. */
  child?: string
}

export interface DocumentReader {
  /** The text of a file. Rejects only when the signal ends it. */
  read(form: Form, bytes: Uint8Array, signal?: AbortSignal): Promise<Converted>
}

export function createDocumentReader({ mostMs = MOST_MS, mostMemory = MOST_MEMORY, child = CHILD }: DocumentReaderOptions = {}): DocumentReader {
  let open = 0
  const waiting: Array<() => void> = []

  async function enter(signal: AbortSignal | undefined): Promise<void> {
    if (open < AT_ONCE) {
      open++
      return
    }
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const stop = () => {
      const at = waiting.indexOf(resolve)
      if (at >= 0) waiting.splice(at, 1)
      reject(signal!.reason as Error)
    }
    waiting.push(resolve)
    signal?.addEventListener('abort', stop, { once: true })
    await promise.finally(() => signal?.removeEventListener('abort', stop))
  }
  /** The place goes to the next one, or it is free. */
  const leave = () => {
    const next = waiting.shift()
    if (next) next()
    else open--
  }

  async function run(form: Form, bytes: Uint8Array, signal: AbortSignal | undefined): Promise<Converted> {
    const process = Bun.spawn([globalThis.process.execPath, child, form], {
      // away from the settings of the program for Bun, and without anything that the program knows
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0', ...(globalThis.process.env.SystemRoot ? { SystemRoot: globalThis.process.env.SystemRoot } : {}) },
      stdin: bytes, stdout: 'pipe', stderr: 'ignore',
    })
    let isTooMuch = false
    const end = () => process.kill('SIGKILL')
    const tooMuch = () => {
      isTooMuch = true
      end()
    }
    const time = setTimeout(tooMuch, mostMs)
    const memory = setInterval(() => void residentBytes(process.pid).then((used) => { if (used > mostMemory) tooMuch() }), LOOK_MS)
    signal?.addEventListener('abort', end, { once: true })
    try {
      const said = await new Response(process.stdout).text()
      const code = await process.exited
      signal?.throwIfAborted()
      if (isTooMuch) return unreadable('too_much')
      // it says itself when a file is damaged; when it ends in another way, the file has brought it down
      return code === 0 ? (JSON.parse(said) as Converted) : unreadable('damaged')
    } finally {
      clearTimeout(time)
      clearInterval(memory)
      signal?.removeEventListener('abort', end)
    }
  }

  return {
    async read(form, bytes, signal) {
      signal?.throwIfAborted()
      await enter(signal)
      try {
        return await run(form, bytes, signal)
      } finally {
        leave()
      }
    },
  }
}

/** The memory of a process, where the system tells it (Linux). */
async function residentBytes(pid: number): Promise<number> {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '')
  return Number(/^VmRSS:\s+(\d+)\s+kB/m.exec(status)?.[1] ?? 0) * 1024
}
