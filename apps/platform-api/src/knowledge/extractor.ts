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
 *
 * DSI-6: the same process looks for personal data (personal-data/file.ts) before it converts, and says so on a line of
 * its own, so that the findings of a file it then cannot convert are known too. `hide` gives the file with the chosen
 * values hidden, `examples` some of them partly covered; both run in the same way, under the same limits.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { KnowledgeReadingNote } from '@nexgile/platform-client/schemas/specs-knowledge'
import { isPersonalDataKind, type PersonalDataFinding, type PersonalDataKind } from '@nexgile/shared/personal-data'
import type { KnowledgeConfig } from './config.ts'
import type { FilePicture } from './convert/pictures.ts'
import { parseFindings } from './personal-data/policy.ts'
import { parseConverterVersion, parsePictures, parseReadingReport } from './reading-report.ts'

export const EXTRACT_FAILURES = ['timeout', 'too_large', 'convert_error'] as const
export type ExtractFailure = (typeof EXTRACT_FAILURES)[number]

/** The file cannot be converted: it is marked `failed` with this reason, and not tried again by the job. */
export class ExtractError extends Error {
  constructor(
    readonly reason: ExtractFailure,
    /** The personal data that was found before the conversion failed; null when nobody could look. */
    readonly personalData: PersonalDataFinding[] | null = null,
  ) {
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
  /** The personal data in it, kinds and counts; absent when the converter did not look (a service older than this API). */
  personalData?: PersonalDataFinding[]
  /** The pictures whose content is not in the text (DRD-8); absent when there are none. */
  pictures?: FilePicture[]
}

/** What `hide` hides: whole kinds, and columns (`<table>:<column>` of a finding) whose values are left out. */
export interface HideRequest {
  hide: readonly PersonalDataKind[]
  leaveOut: readonly string[]
}

/** The values of this file cannot be hidden (a PDF, or an Office file with a part nobody can read). */
export class CannotHide extends Error {
  constructor() {
    super('personal data in this file cannot be hidden')
    this.name = 'CannotHide'
  }
}

export interface KnowledgeExtractor {
  readonly mode: 'process' | 'service'
  extract(bytes: Uint8Array, contentType: string, opts?: { signal?: AbortSignal }): Promise<ExtractResult>
  /** The file with the chosen values hidden; `CannotHide` for one whose values cannot be. */
  hide(bytes: Uint8Array, contentType: string, request: HideRequest, opts?: { signal?: AbortSignal }): Promise<Uint8Array>
  /** A few values of each kind, partly covered. */
  examples(bytes: Uint8Array, contentType: string, opts?: { signal?: AbortSignal }): Promise<PersonalDataExamples>
}

export type PersonalDataExamples = Partial<Record<PersonalDataKind, string[]>>

/** The covered examples of an answer, checked: at most 5 of a kind, 200 characters each. */
export function parseExamples(value: unknown): PersonalDataExamples {
  const out: PersonalDataExamples = {}
  for (const [kind, list] of Object.entries((value ?? {}) as Record<string, unknown>)) {
    if (isPersonalDataKind(kind) && Array.isArray(list)) out[kind] = list.filter((v): v is string => typeof v === 'string').slice(0, 5).map((v) => v.slice(0, 200).toWellFormed())
  }
  return out
}

/** The JSON object the converter prints and the service answers, checked; null when it holds no text. Half characters become U+FFFD (PostgreSQL stores none). */
export function parseExtractAnswer(value: unknown): ExtractResult | null {
  const body = (value ?? {}) as { markdown?: unknown; report?: unknown; converterVersion?: unknown; personalData?: unknown; pictures?: unknown }
  if (typeof body.markdown !== 'string') return null
  const markdown = body.markdown.toWellFormed()
  const pictures = parsePictures(body.pictures, markdown)
  return {
    markdown,
    report: parseReadingReport(body.report),
    converterVersion: parseConverterVersion(body.converterVersion),
    ...(Array.isArray(body.personalData) ? { personalData: parseFindings(body.personalData) } : {}),
    ...(pictures.length > 0 ? { pictures } : {}),
  }
}

/** The findings the converter prints on a line of their own before it converts, or null. */
function firstFindings(printed: string): PersonalDataFinding[] | null {
  const end = printed.indexOf('\n')
  const first = end === -1 ? undefined : (jsonOf(printed.slice(0, end)) as { personalData?: unknown } | undefined)
  return Array.isArray(first?.personalData) ? parseFindings(first.personalData) : null
}

/**
 * The most characters the converter's JSON answer takes for `maxChars` characters of text: JSON writes a control
 * character as six (`\u0001`), and the report and the pictures beside it are small.
 */
const answerCap = (maxChars: number) => maxChars * 6 + 300_000

/** The converter's exit code for a file whose values cannot be hidden. */
export const CANNOT_HIDE_EXIT = 3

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

/** Hiding makes a file larger at most by its markers; a file of twice the size and a megabyte is no answer. */
const hiddenCap = (bytes: number) => bytes * 2 + 1024 * 1024

export function processExtractor(options: ProcessExtractorOptions): KnowledgeExtractor {
  /** Runs the converter on `bytes` and answers what it printed, at most `cap` bytes; `failure` when it was stopped. */
  async function run(args: readonly string[], bytes: Uint8Array, cap: number, signal: AbortSignal | undefined): Promise<{ out: Uint8Array; failure: ExtractFailure | null; code: number | null }> {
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
    const onAbort = () => kill('timeout')
    try {
      const cmd = options.command ? [...options.command, ...args] : [process.execPath, INGEST_WORKER_PATH, ...args]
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
      signal?.addEventListener('abort', onAbort, { once: true })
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
      const pieces: Uint8Array[] = []
      let size = 0
      const reader = (child.stdout as ReadableStream<Uint8Array>).getReader()
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        pieces.push(value)
        size += value.byteLength
        if (size > cap) {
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
      if (peak > 0) options.onPeakRss?.(peak)
      return { out: new Uint8Array(Buffer.concat(pieces)), failure, code }
    } finally {
      signal?.removeEventListener('abort', onAbort)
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
  }

  return {
    mode: 'process',
    async extract(bytes, contentType, opts = {}) {
      // one JSON object, up to what the character cap can take, after the line with the findings
      const { out, failure, code } = await run([contentType, String(options.maxChars)], bytes, answerCap(options.maxChars), opts.signal)
      const printed = new TextDecoder().decode(out)
      const found = firstFindings(printed)
      if (failure) throw new ExtractError(failure, found)
      if (code !== 0) throw new ExtractError('convert_error', found)
      const answer = parseExtractAnswer(jsonOf(found ? printed.slice(printed.indexOf('\n') + 1) : printed))
      if (!answer) throw new ExtractError('convert_error', found)
      if (answer.markdown.length > options.maxChars) throw new ExtractError('too_large', answer.personalData ?? found)
      return answer
    },
    async hide(bytes, contentType, request, opts = {}) {
      const { out, failure, code } = await run([contentType, 'hide', JSON.stringify(request)], bytes, hiddenCap(bytes.byteLength), opts.signal)
      if (failure) throw new ExtractError(failure)
      if (code === CANNOT_HIDE_EXIT) throw new CannotHide()
      if (code !== 0) throw new ExtractError('convert_error')
      return out
    },
    async examples(bytes, contentType, opts = {}) {
      const { out, failure, code } = await run([contentType, 'examples', String(options.maxChars)], bytes, 100_000, opts.signal)
      if (failure) throw new ExtractError(failure)
      if (code !== 0) throw new ExtractError('convert_error')
      return parseExamples(jsonOf(new TextDecoder().decode(out)))
    },
  }
}

/** What to hide, as JSON (`HideRequest`: codes of kinds and numbers of columns). */
export const HIDE_HEADER = 'x-nexgile-hide'

export interface ServiceExtractorOptions {
  url: string
  token: string
  timeoutMs: number
  maxChars: number
  fetch?: typeof fetch
  /** Each file's result (`knowledge_extract_requests_total{result}`): converted, refused with a reason, or no usable answer. */
  onResult?: (result: 'ok' | 'refused' | 'error') => void
}

/**
 * What the extract service answers: 200 with all but `reason` (`report` and `converterVersion` since DRD-1,
 * `personalData` since DSI-6), 422 with `reason` and the findings when there are any.
 */
export interface ExtractAnswer {
  markdown?: string
  personalData?: PersonalDataFinding[]
  report?: KnowledgeReadingNote[]
  converterVersion?: number | null
  /** Since DRD-8. */
  pictures?: FilePicture[]
  reason?: ExtractFailure
}

export function serviceExtractor(options: ServiceExtractorOptions): KnowledgeExtractor {
  const doFetch = options.fetch ?? fetch

  /** One request, counted: `ok`, `refused` (the file cannot be read) or `error`. */
  async function counted<T>(work: () => Promise<T>): Promise<T> {
    try {
      const out = await work()
      options.onResult?.('ok')
      return out
    } catch (err) {
      options.onResult?.(err instanceof ExtractError || err instanceof CannotHide ? 'refused' : 'error')
      throw err
    }
  }

  return {
    mode: 'service',
    extract: (bytes, contentType, opts = {}) =>
      counted(async () => {
        const res = await call('/v1/extract', bytes, contentType, opts.signal)
        const answer = parseExtractAnswer(await res.json().catch(() => undefined))
        if (!answer) throw new ExtractUnavailable('the extract service answered without Markdown')
        // Past the character cap is the file's own limit, not the service's fault.
        if (answer.markdown.length > options.maxChars) throw new ExtractError('too_large', answer.personalData ?? null)
        return answer
      }),
    hide: (bytes, contentType, request, opts = {}) =>
      counted(async () => {
        const res = await call('/v1/personal-data/hide', bytes, contentType, opts.signal, { [HIDE_HEADER]: JSON.stringify(request) })
        return new Uint8Array(await res.arrayBuffer())
      }),
    examples: (bytes, contentType, opts = {}) =>
      counted(async () => parseExamples(await (await call('/v1/personal-data/examples', bytes, contentType, opts.signal)).json().catch(() => undefined))),
  }

  async function call(path: string, bytes: Uint8Array, contentType: string, signal: AbortSignal | undefined, headers: Record<string, string> = {}): Promise<Response> {
    // The service has its own timeout; this one also covers the transfer of the bytes and of the answer.
    const signals = [AbortSignal.timeout(options.timeoutMs + 15_000), ...(signal ? [signal] : [])]
    let res: Response
    try {
      res = await doFetch(new URL(path, options.url).toString(), {
        method: 'POST',
        headers: { ...headers, authorization: `Bearer ${options.token}`, 'content-type': contentType },
        body: bytes,
        signal: AbortSignal.any(signals),
      })
    } catch (err) {
      throw new ExtractUnavailable(`the extract service did not answer (${err instanceof Error ? err.name : 'error'})`)
    }
    if (res.status === 422) {
      const body = (await res.json().catch(() => ({}))) as ExtractAnswer & { reason?: string }
      if ((body.reason as string | undefined) === 'cannot_hide') throw new CannotHide()
      if (body.reason && (EXTRACT_FAILURES as readonly string[]).includes(body.reason)) throw new ExtractError(body.reason as ExtractFailure, Array.isArray(body.personalData) ? parseFindings(body.personalData) : null)
      throw new ExtractUnavailable('the extract service answered 422 without a reason')
    }
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined)
      throw new ExtractUnavailable(`the extract service answered ${res.status}`)
    }
    return res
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
