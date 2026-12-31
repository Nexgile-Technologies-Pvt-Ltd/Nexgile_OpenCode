/**
 * The page's side of a speech model on this computer (EVR-3): one worker, started when somebody first dictates with it and let go after a while.
 */
import type { DictationDevice, DictationLanguage, DictationModelId } from '@nexgile/shared/dictation'
import type { SpeechEngine } from './session'
import type { HearRequest, LoadRequest, ModelAddresses } from './speech-model'

export type SpeechCall =
  | { id: number; type: 'load'; request: Omit<LoadRequest, 'threads'> }
  | { id: number; type: 'hear'; request: HearRequest }
export type SpeechReply =
  | { id: number; type: 'progress'; loaded: number; total: number }
  | { id: number; type: 'done' }
  | { id: number; type: 'heard'; text: string; language: DictationLanguage | null }
  | { id: number; type: 'failed'; message: string }

/** What a worker and the port of a frame have in common. */
export interface SpeechPort {
  postMessage(message: SpeechCall, transfer: Transferable[]): void
  onReply(listener: (reply: SpeechReply) => void, onBroken: (message: string) => void): void
  close(): void
}

/** An idle model holds several hundred megabytes of memory. */
export const IDLE_MS = 5 * 60 * 1000

export interface ModelChoice {
  model: DictationModelId
  device: DictationDevice
}

export class BrowserSpeech {
  private port: Promise<SpeechPort> | null = null
  private count = 0
  private readonly open = new Map<number, { resolve: (reply: SpeechReply) => void; reject: (error: Error) => void; onProgress?: (loaded: number, total: number) => void }>()
  private ready: { key: string; done: Promise<void> } | null = null
  private idle: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly connect: () => Promise<SpeechPort>,
    /** Where the files of the model are. */
    private readonly addressesOf: (choice: ModelChoice) => Promise<ModelAddresses>,
  ) {}

  /** Has the model in memory; what is not on this computer yet is fetched first. */
  load(choice: ModelChoice, onProgress?: (loaded: number, total: number) => void): Promise<void> {
    const key = `${choice.model} ${choice.device}`
    if (this.ready?.key === key) return this.ready.done
    if (this.ready) this.close()
    const done = (async () => {
      const addresses = await this.addressesOf(choice)
      await this.call({ type: 'load', request: { ...choice, addresses } }, [], onProgress)
    })()
    this.ready = { key, done }
    done.catch(() => { if (this.ready?.done === done) this.close() })
    return done
  }

  /** Listens with the model; `names` and `likely` are asked again for each piece. */
  engine(choice: ModelChoice, { names, likely }: { names: () => readonly string[]; likely: () => readonly DictationLanguage[] }): SpeechEngine {
    return {
      isMetered: false,
      atOnce: 1,
      hear: async ({ samples, language, before }) => {
        try {
          await this.load(choice)
          // a copy: the piece may be asked for again
          const sound = samples.slice()
          const reply = await this.call({ type: 'hear', request: { samples: sound, language, before, names: names(), likely: likely() } }, [sound.buffer])
          return reply.type === 'heard' ? { ok: true, text: reply.text, language: reply.language } : { ok: false, code: 'model' }
        } catch (error) {
          return { ok: false, code: 'model', message: error instanceof Error ? error.message : String(error) }
        }
      },
    }
  }

  close(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    this.ready = null
    void this.port?.then((port) => port.close(), () => {})
    this.port = null
    for (const { reject } of this.open.values()) reject(new Error('the speech model was closed'))
    this.open.clear()
  }

  private async call(call: { type: 'load'; request: Omit<LoadRequest, 'threads'> } | { type: 'hear'; request: HearRequest }, transfer: Transferable[], onProgress?: (loaded: number, total: number) => void): Promise<SpeechReply> {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    const port = await (this.port ??= this.opened())
    const id = ++this.count
    try {
      return await new Promise<SpeechReply>((resolve, reject) => {
        this.open.set(id, { resolve, reject, ...(onProgress ? { onProgress } : {}) })
        port.postMessage({ ...call, id }, transfer)
      })
    } finally {
      if (this.open.size === 0 && this.port !== null) this.idle = setTimeout(() => this.close(), IDLE_MS)
    }
  }

  private async opened(): Promise<SpeechPort> {
    const port = await this.connect()
    port.onReply((reply) => {
      const waiting = this.open.get(reply.id)
      if (!waiting) return
      if (reply.type === 'progress') {
        waiting.onProgress?.(reply.loaded, reply.total)
        return
      }
      this.open.delete(reply.id)
      if (reply.type === 'failed') waiting.reject(new Error(reply.message))
      else waiting.resolve(reply)
    }, (message) => {
      const lost = [...this.open.values()]
      this.open.clear()
      this.close()
      for (const { reject } of lost) reject(new Error(message))
    })
    return port
  }
}

/** A worker of this page as the port of a speech model. */
export function workerPort(worker: Worker): SpeechPort {
  return {
    postMessage: (message, transfer) => worker.postMessage(message, transfer),
    onReply: (listener, onBroken) => {
      worker.onmessage = (event: MessageEvent<SpeechReply>) => listener(event.data)
      worker.onerror = (event) => onBroken(event.message || 'the worker of the speech model stopped')
    },
    close: () => worker.terminate(),
  }
}

/** Whether the graphics card can run a model here: WebGPU with 16-bit numbers. */
export async function hasSpeechGpu(): Promise<boolean> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: ReadonlySet<string>; info?: { isFallbackAdapter?: boolean } } | null> } }).gpu
    const adapter = await gpu?.requestAdapter()
    return !!adapter && adapter.features.has('shader-f16') && adapter.info?.isFallbackAdapter !== true
  } catch {
    return false
  }
}
