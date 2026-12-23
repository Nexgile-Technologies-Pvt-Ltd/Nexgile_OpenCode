/**
 * Where a recording is written down (DRD-14): `processTranscriber` beside platform-api, `serviceTranscriber` in the
 * extract service, where KNOWLEDGE_EXTRACT_MODE is `service`. Both give the same stretches for the same bytes.
 *
 * A recording is larger than a document and is never in memory as a whole: it is written into a temporary file, which
 * is removed in every case. The process that reads it has the limits of every converter (converter-process.ts): it is
 * stopped above its memory cap and when a stretch takes too long, and holds nothing of platform-api's.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { KnowledgeConfig } from '../config.ts'
import { converterOutput, type ConverterEnd } from '../converter-process.ts'
import { ExtractUnavailable } from '../extractor.ts'
import { linesOf } from '../recognise/pages.ts'
import { serviceSays } from '../service-health.ts'
import { hasSpeechModel } from './model.ts'
import { parseWorkerLine, withRequest, type RecordingFailure, type WriteDownRequest } from './protocol.ts'
import type { Speakers, Stretch } from './write-down.ts'

/** The recording cannot be written down: its file is marked `failed` with this reason, and not tried again by the job. */
export class CannotWriteDown extends Error {
  constructor(readonly reason: RecordingFailure) {
    super(`the recording cannot be written down: ${reason}`)
    this.name = 'CannotWriteDown'
  }
}

export interface KnowledgeTranscriber {
  /** Whether recordings can be written down here at all: the models are there. */
  isReady(): Promise<boolean>
  /**
   * The stretches after `request.from`, each as soon as it is done, and at the end whose voices they are. Throws
   * `CannotWriteDown`, or `ExtractUnavailable` when nobody could try. Leaving the loop early stops the work.
   */
  writeDown(recording: ReadableStream<Uint8Array>, request: WriteDownRequest, opts?: { signal?: AbortSignal }): AsyncGenerator<Stretch, Speakers>
}

export const RECORDING_WORKER_PATH = fileURLToPath(new URL('./worker.ts', import.meta.url))

/** The most of one line of the worker's output (bytes): five minutes of speech are some 10,000. */
const LINE_MAX_BYTES = 4 * 1024 * 1024

export interface ProcessTranscriberOptions {
  modelDir: string | null
  threads: number
  maxRssMb: number
  maxBytes: number
  maxSeconds: number
  /** Each stretch, and the time the models take to load. */
  stretchTimeoutMs: number
  /** Tests: another program than the worker, how often memory is read, and each start. */
  command?: readonly string[]
  rssIntervalMs?: number
  onSpawn?: (pid: number) => void
}

export function processTranscriber(options: ProcessTranscriberOptions): KnowledgeTranscriber {
  const { modelDir } = options
  return {
    isReady: () => Promise.resolve(modelDir !== null && hasSpeechModel(modelDir)),
    async *writeDown(recording, request, opts = {}) {
      if (modelDir === null) {
        await recording.cancel().catch(() => undefined)
        throw new ExtractUnavailable('there are no speech models here')
      }
      const dir = await mkdtemp(join(tmpdir(), 'nexgile-recording-'))
      try {
        const file = join(dir, 'recording')
        await save(recording, file, options.maxBytes, opts.signal)
        const cmd = [...(options.command ?? [process.execPath, RECORDING_WORKER_PATH]), modelDir, file, String(options.threads), String(options.maxSeconds)]
        const limits = {
          timeoutMs: options.stretchTimeoutMs,
          capBytes: LINE_MAX_BYTES,
          maxRssMb: options.maxRssMb,
          perLine: true,
          lowPriority: true,
          ...(options.rssIntervalMs ? { rssIntervalMs: options.rssIntervalMs } : {}),
          ...(options.onSpawn ? { onSpawn: options.onSpawn } : {}),
        }
        return yield* answers(kept(converterOutput(cmd, new TextEncoder().encode(JSON.stringify(request)), limits, opts.signal), opts.signal))
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
  }
}

/** The process's output; throws why it was stopped, or that it broke. */
async function* kept(output: AsyncGenerator<Uint8Array, ConverterEnd>, signal: AbortSignal | undefined): AsyncGenerator<Uint8Array> {
  const end = yield* output
  signal?.throwIfAborted()
  if (end.failure) throw new CannotWriteDown(end.failure === 'timeout' || end.failure === 'too_large' ? end.failure : 'convert_error')
  if (end.code !== 0) throw new ExtractUnavailable(`the speech process ended with ${end.code ?? 'a signal'}`)
}

async function* answers(output: AsyncIterable<Uint8Array>): AsyncGenerator<Stretch, Speakers> {
  let speakers: Speakers | null = null
  for await (const line of linesOf(output)) {
    const said = parseWorkerLine(line)
    if (!said) continue
    if ('failed' in said) throw new CannotWriteDown(said.failed)
    if ('speakers' in said) speakers = said.speakers
    else yield said.stretch
  }
  if (!speakers) throw new ExtractUnavailable('the recording was not written down to its end')
  return speakers
}

async function save(recording: ReadableStream<Uint8Array>, path: string, maxBytes: number, signal: AbortSignal | undefined): Promise<void> {
  const out = Bun.file(path).writer()
  let total = 0
  try {
    for await (const piece of recording as unknown as AsyncIterable<Uint8Array>) {
      signal?.throwIfAborted()
      total += piece.byteLength
      if (total > maxBytes) throw new CannotWriteDown('too_large')
      out.write(piece)
      await out.flush()
    }
  } finally {
    await out.end()
  }
}

export interface ServiceTranscriberOptions {
  url: string
  token: string
  fetch?: typeof fetch
}

export function serviceTranscriber(options: ServiceTranscriberOptions): KnowledgeTranscriber {
  const doFetch = options.fetch ?? fetch
  const says = serviceSays({ url: options.url, fetch: doFetch }, 'recordings')
  return {
    // a service that does not answer now is not one that cannot: the upload is taken and waits for it
    isReady: async () => (await says()) ?? true,
    async *writeDown(recording, request, opts = {}) {
      let res: Response
      try {
        res = await doFetch(new URL('/v1/transcribe', options.url).toString(), {
          method: 'POST',
          headers: { authorization: `Bearer ${options.token}`, 'content-type': 'application/octet-stream' },
          body: withRequest(request, recording),
          duplex: 'half',
          signal: opts.signal ?? null,
        } as RequestInit)
      } catch (err) {
        opts.signal?.throwIfAborted()
        throw new ExtractUnavailable(`the extract service did not answer (${err instanceof Error ? err.name : 'error'})`)
      }
      if (res.status !== 200 || !res.body) {
        await res.body?.cancel().catch(() => undefined)
        if (res.status === 413) throw new CannotWriteDown('too_large')
        throw new ExtractUnavailable(`the extract service answered ${res.status}`, res.status)
      }
      try {
        return yield* answers(res.body as unknown as AsyncIterable<Uint8Array>)
      } catch (err) {
        opts.signal?.throwIfAborted()
        if (err instanceof CannotWriteDown || err instanceof ExtractUnavailable) throw err
        throw new ExtractUnavailable(`the extract service stopped answering (${err instanceof Error ? err.name : 'error'})`)
      }
    },
  }
}

type TranscriberConfig = Pick<
  KnowledgeConfig,
  'extractMode' | 'extractUrl' | 'extractToken' | 'speechModelDir' | 'speechThreads' | 'speechMaxRssMb' | 'speechStretchTimeoutMs' | 'recordingMaxBytes' | 'recordingMaxMinutes'
>

/** The transcriber of the configured mode. */
export function transcriberFor(config: TranscriberConfig): KnowledgeTranscriber {
  if (config.extractMode === 'service') {
    if (!config.extractUrl || !config.extractToken) throw new Error('knowledge: service mode needs KNOWLEDGE_EXTRACT_URL and KNOWLEDGE_EXTRACT_TOKEN')
    return serviceTranscriber({ url: config.extractUrl, token: config.extractToken })
  }
  return processTranscriber({
    modelDir: config.speechModelDir,
    threads: config.speechThreads,
    maxRssMb: config.speechMaxRssMb,
    maxBytes: config.recordingMaxBytes,
    maxSeconds: config.recordingMaxMinutes * 60,
    stretchTimeoutMs: config.speechStretchTimeoutMs,
  })
}
