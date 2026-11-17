/**
 * The window's side of Whisper on this computer (`whisper.worker.ts`): one worker, started on the
 * first dictation and let go after a few idle minutes (the model holds a few hundred MB).
 */

/** How long an idle worker (and its model) is kept for the next dictation. */
const IDLE_MS = 5 * 60 * 1000

export class LocalWhisperError extends Error {
  constructor(readonly stage: 'load' | 'transcribe', message: string) {
    super(message)
  }
}

type Reply =
  | { id: number; type: 'progress'; loaded: number; total: number }
  | { id: number; type: 'result'; text: string }
  | { id: number; type: 'error'; stage: 'load' | 'transcribe'; message: string }

let worker: Worker | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null
let nextId = 0
const pending = new Map<number, { resolve: (text: string) => void; reject: (error: Error) => void; onProgress?: (fraction: number) => void }>()

function getWorker(): Worker {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  if (worker) return worker
  worker = new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module', name: 'whisper' })
  worker.onmessage = (event: MessageEvent<Reply>) => {
    const reply = event.data
    const call = pending.get(reply.id)
    if (!call) return
    if (reply.type === 'progress') {
      if (reply.total > 0) call.onProgress?.(Math.min(1, reply.loaded / reply.total))
      return
    }
    pending.delete(reply.id)
    if (reply.type === 'result') call.resolve(reply.text)
    else call.reject(new LocalWhisperError(reply.stage, reply.message))
    scheduleRelease()
  }
  worker.onerror = event => {
    const error = new LocalWhisperError('load', event.message || 'The speech worker stopped')
    for (const call of pending.values()) call.reject(error)
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

function scheduleRelease() {
  if (pending.size > 0) return
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    if (pending.size > 0) return
    worker?.terminate()
    worker = null
  }, IDLE_MS)
}

/**
 * Transcribes 16 kHz mono samples on this computer. `onProgress` gets the model download's
 * progress (0 to 1) the first time; the samples' buffer is handed to the worker.
 */
export function transcribeLocally(audio: Float32Array, language: string, onProgress?: (fraction: number) => void): Promise<string> {
  const id = ++nextId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress })
    getWorker().postMessage({ id, audio, language }, [audio.buffer])
  })
}
