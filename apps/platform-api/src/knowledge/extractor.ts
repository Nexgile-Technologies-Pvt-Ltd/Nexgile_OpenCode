/**
 * Where a knowledge file is converted to Markdown (SAG-02 step 5): `KnowledgeExtractor`, with two implementations
 * that give the same Markdown and the same reading report (DRD-1, reading-report.ts) for the same bytes
 * (`KNOWLEDGE_EXTRACT_MODE`, config.ts):
 *
 * - `processExtractor`: `ingest-worker.ts` as a child process with only PATH and TMPDIR (a new empty folder) in its
 *   environment and the bytes on stdin. It is killed after the timeout (`timeout`), past the character cap of its
 *   output or above the memory cap (`too_large`; resident memory read from /proc/<pid>/status every 500 ms on
 *   Linux); a non-zero exit, or output that is not the converter's JSON answer, is `convert_error`. The temp folder is
 *   removed afterwards in every case.
 * - `serviceExtractor`: one request per file to the extract service (`extract-service.ts`), with the bearer token,
 *   the same timeout and cap; the service answers 422 with the reason when the file cannot be converted. Anything
 *   else (no answer, 5xx, 401) is an `ExtractUnavailable`, which the ingest job retries. An answer without a report
 *   (a service older than this API) is read as an empty report of an unknown converter version.
 *
 * `ExtractError` carries a reason the file is marked `failed` with (not retried); it never carries file text.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { KnowledgeReadingNote } from '@nexgile/platform-client/schemas/specs-knowledge'
import type { KnowledgeConfig } from './config.ts'
import { parseConverterVersion, parseReadingReport } from './reading-report.ts'

export const EXTRACT_FAILURES = ['timeout', 'too_large', 'convert_error'] as const
export type ExtractFailure = (typeof EXTRACT_FAILURES)[number]

/** The file cannot be converted: it is marked `failed` with this reason, and not tried again by the job. */
export class ExtractError extends Error {
  constructor(readonly reason: ExtractFailure) {
    super(`knowledge extraction failed: ${reason}`)
    this.name = 'ExtractError'
  }
}

/** The converter could not be reached or answered wrongly: the ingest job's attempt fails and PLT-02 retries it. */
export class ExtractUnavailable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExtractUnavailable'
  }
}

/** A file's text, what was found while reading it, and the version of the converter that read it (null: not known). */
export interface ExtractResult {
  markdown: string
  report: KnowledgeReadingNote[]
  converterVersion: number | null
}

export interface KnowledgeExtractor {
  readonly mode: 'process' | 'service'
  extract(bytes: Uint8Array, contentType: string, opts?: { signal?: AbortSignal }): Promise<ExtractResult>
}

/** The JSON object the converter prints and the service answers, checked; null when it holds no text. Half characters become U+FFFD (PostgreSQL stores none). */
export function parseExtractAnswer(value: unknown): ExtractResult | null {
  const body = (value ?? {}) as { markdown?: unknown; report?: unknown; converterVersion?: unknown }
  if (typeof body.markdown !== 'string') return null
  return { markdown: body.markdown.toWellFormed(), report: parseReadingReport(body.report), converterVersion: parseConverterVersion(body.converterVersion) }
}

/**
 * The most characters the converter's JSON answer takes for `maxChars` characters of text: JSON writes a control
 * character as six (`\u0001`), and the report beside it is small.
 */
const answerCap = (maxChars: number) => maxChars * 6 + 100_000

/** The converter script (`ingest-worker.ts`), as an absolute path. */
export const INGEST_WORKER_PATH = fileURLToPath(new URL('./ingest-worker.ts', import.meta.url))

export interface ProcessExtractorOptions {
  timeoutMs: number
  maxChars: number
  maxRssMb: number
  /** Tests only: the command to run instead of `bun ingest-worker.ts` (a script that sleeps, allocates or prints its environment). */
  command?: readonly string[]
  /** How often resident memory is read (ms); default 500. */
  rssIntervalMs?: number
  /** Called with the child's pid once it started (tests check it is gone afterwards). */
  onSpawn?: (pid: number) => void
  /** Called with the child's peak resident memory in bytes, where /proc tells it (ingest-worker.test.ts prints it). */
  onPeakRss?: (bytes: number) => void
}

/** Resident memory of a process in bytes from /proc (Linux), or null where there is none. */
export async function residentBytes(pid: number): Promise<number | null> {
  try {
    const status = await readFile(`/proc/${pid}/status`, 'utf8')
    const m = /^VmRSS:\s+(\d+)\s+kB/m.exec(status)
    return m ? Number(m[1]) * 1024 : null
  } catch {
    return null
  }
}

/** The parsed JSON, or undefined for text that is none. */
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export function processExtractor(options: ProcessExtractorOptions): KnowledgeExtractor {
  return {
    mode: 'process',
    async extract(bytes, contentType, opts = {}) {
      const dir = await mkdtemp(join(tmpdir(), 'nexgile-knowledge-'))
      let failure: ExtractFailure | null = null
      let child: ReturnType<typeof Bun.spawn> | null = null
      const timers: Array<ReturnType<typeof setTimeout>> = []
      let watch: ReturnType<typeof setInterval> | null = null
      const kill = (reason: ExtractFailure) => {
        failure ??= reason
        try {
          child?.kill('SIGKILL')
        } catch {
          // already gone
        }
      }
      try {
        const cmd = options.command ? [...options.command, contentType] : [process.execPath, INGEST_WORKER_PATH, contentType, String(options.maxChars)]
        child = Bun.spawn(cmd, {
          stdin: bytes,
          stdout: 'pipe',
          stderr: 'pipe',
          // Only these two: the child must hold no DATABASE_URL, storage keys or tokens.
          env: { PATH: process.env.PATH ?? '/usr/bin:/bin', TMPDIR: dir },
        })
        options.onSpawn?.(child.pid)
        // stderr is drained from the start (a full pipe would stall the child) and dropped: it may quote the file.
        const stderrDrained = new Response(child.stderr as ReadableStream<Uint8Array>).arrayBuffer().catch(() => undefined)
        timers.push(setTimeout(() => kill('timeout'), options.timeoutMs))
        const onAbort = () => kill('timeout')
        opts.signal?.addEventListener('abort', onAbort, { once: true })
        let peak = 0
        const pid = child.pid
        const rssLimit = options.maxRssMb * 1024 * 1024
        watch = setInterval(() => {
          void residentBytes(pid).then((rss) => {
            if (rss === null) return
            peak = Math.max(peak, rss)
            if (rss > rssLimit) kill('too_large')
          })
        }, options.rssIntervalMs ?? 500)
        // stdout: one JSON object, up to what the character cap can take
        const decoder = new TextDecoder()
        const cap = answerCap(options.maxChars)
        let printed = ''
        const reader = (child.stdout as ReadableStream<Uint8Array>).getReader()
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          printed += decoder.decode(value, { stream: true })
          if (printed.length > cap) {
            kill('too_large')
            await reader.cancel().catch(() => undefined)
            break
          }
        }
        printed += decoder.decode()
        // One more sample as the output ends, while the child is most likely still there: a conversion shorter than
        // one interval has no other (a reaped child has no /proc entry, so a sample after exit reads nothing)
        const last = await residentBytes(pid)
        if (last !== null) peak = Math.max(peak, last)
        const code = await child.exited
        await stderrDrained
        opts.signal?.removeEventListener('abort', onAbort)
        if (peak > 0) options.onPeakRss?.(peak)
        if (failure) throw new ExtractError(failure)
        if (code !== 0) throw new ExtractError('convert_error')
        const answer = parseExtractAnswer(jsonOf(printed))
        if (!answer) throw new ExtractError('convert_error')
        if (answer.markdown.length > options.maxChars) throw new ExtractError('too_large')
        return answer
      } finally {
        for (const t of timers) clearTimeout(t)
        if (watch) clearInterval(watch)
        if (child && child.exitCode === null && child.signalCode === null) {
          try {
            child.kill('SIGKILL')
          } catch {
            // gone
          }
          await child.exited.catch(() => undefined)
        }
        await rm(dir, { recursive: true, force: true })
      }
    },
  }
}

export interface ServiceExtractorOptions {
  url: string
  token: string
  timeoutMs: number
  maxChars: number
  fetch?: typeof fetch
  /** Each file's result (`knowledge_extract_requests_total{result}`): converted, refused with a reason, or no usable answer. */
  onResult?: (result: 'ok' | 'refused' | 'error') => void
}

/** What the extract service answers: 200 with the first three (`report` and `converterVersion` since DRD-1), 422 with `reason`. */
export interface ExtractAnswer {
  markdown?: string
  report?: KnowledgeReadingNote[]
  converterVersion?: number | null
  reason?: ExtractFailure
}

export function serviceExtractor(options: ServiceExtractorOptions): KnowledgeExtractor {
  const doFetch = options.fetch ?? fetch
  const endpoint = new URL('/v1/extract', options.url).toString()
  return {
    mode: 'service',
    async extract(bytes, contentType, opts = {}) {
      try {
        const out = await call(bytes, contentType, opts.signal)
        options.onResult?.('ok')
        return out
      } catch (err) {
        options.onResult?.(err instanceof ExtractError ? 'refused' : 'error')
        throw err
      }
    },
  }

  async function call(bytes: Uint8Array, contentType: string, signal: AbortSignal | undefined): Promise<ExtractResult> {
    // The service has its own timeout; this one also covers the transfer of the bytes and of the answer.
    const signals = [AbortSignal.timeout(options.timeoutMs + 15_000), ...(signal ? [signal] : [])]
    let res: Response
    try {
      res = await doFetch(endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${options.token}`, 'content-type': contentType },
        body: bytes,
        signal: AbortSignal.any(signals),
      })
    } catch (err) {
      throw new ExtractUnavailable(`the extract service did not answer (${err instanceof Error ? err.name : 'error'})`)
    }
    if (res.status === 422) {
      const body = (await res.json().catch(() => ({}))) as ExtractAnswer
      if (body.reason && (EXTRACT_FAILURES as readonly string[]).includes(body.reason)) throw new ExtractError(body.reason)
      throw new ExtractUnavailable('the extract service answered 422 without a reason')
    }
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined)
      throw new ExtractUnavailable(`the extract service answered ${res.status}`)
    }
    const answer = parseExtractAnswer(await res.json().catch(() => undefined))
    if (!answer) throw new ExtractUnavailable('the extract service answered without Markdown')
    // Past the character cap is the file's own limit, not the service's fault.
    if (answer.markdown.length > options.maxChars) throw new ExtractError('too_large')
    return answer
  }
}

/** The extractor of the configured mode. */
export function extractorFor(
  config: Pick<KnowledgeConfig, 'extractMode' | 'extractUrl' | 'extractToken' | 'extractTimeoutMs' | 'extractMaxChars' | 'extractMaxRssMb'>,
  opts: Pick<ServiceExtractorOptions, 'onResult'> = {},
): KnowledgeExtractor {
  if (config.extractMode === 'service') {
    if (!config.extractUrl || !config.extractToken) throw new Error('knowledge: service mode needs KNOWLEDGE_EXTRACT_URL and KNOWLEDGE_EXTRACT_TOKEN')
    return serviceExtractor({ url: config.extractUrl, token: config.extractToken, timeoutMs: config.extractTimeoutMs, maxChars: config.extractMaxChars, ...opts })
  }
  return processExtractor({ timeoutMs: config.extractTimeoutMs, maxChars: config.extractMaxChars, maxRssMb: config.extractMaxRssMb })
}
