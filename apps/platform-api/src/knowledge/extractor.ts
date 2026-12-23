/**
 * Where a knowledge file is converted to Markdown (SAG-02 step 5): `KnowledgeExtractor`, with two implementations
 * that give the same Markdown and the same reading report (DRD-1, reading-report.ts) for the same bytes
 * (`KNOWLEDGE_EXTRACT_MODE`, config.ts):
 *
 * - `processExtractor`: `ingest-worker.ts` as a child process (converter-process.ts) with only PATH and TMPDIR in its
 *   environment and the bytes on stdin. It is killed after the timeout (`timeout`), past the character cap of its
 *   output or above the memory cap (`too_large`); a non-zero exit, or output that is not the converter's JSON answer,
 *   is `convert_error`.
 * - `serviceExtractor`: one request per file to the extract service (`extract-service.ts`), with the bearer token,
 *   the same timeout and cap; the service answers 422 with the reason when the file cannot be converted. Anything
 *   else (no answer, 5xx, 401) is an `ExtractUnavailable`, which the ingest job retries. An answer without a report
 *   (a service older than this API) is read as an empty report of an unknown converter version.
 *
 * `ExtractError` carries a reason the file is marked `failed` with (not retried); it never carries file text.
 *
 * DSI-6: the same process looks for personal data (personal-data/file.ts) before it converts, and says so on a line of
 * its own, so that the findings of a file it then cannot convert are known too. `hide` gives the file with the chosen
 * values hidden, `examples` some of them partly covered; both run in the same way, under the same limits. So does
 * `picture` (DRD-8), which gives one picture of a file.
 *
 * DRD-11: `attachments` gives the files attached to a saved email, and `reads` tells whether files of a type can be read
 * at all: old Office files need LibreOffice, which the extract service's image has and platform-api's has not.
 *
 * DRD-5: `recognise` reads the text of scanned pages (recognise/run.ts), page after page.
 *
 * DRD-13: `extract` takes the password of a locked file, which goes to the converter before the file's bytes
 * (password-frame.ts) and is kept nowhere.
 */
import { fileURLToPath } from 'node:url'
import { KNOWLEDGE_LOCKED_REASONS, type KnowledgeReadingNote } from '@nexgile/platform-client/schemas/specs-knowledge'
import { isPersonalDataKind, type PersonalDataFinding, type PersonalDataKind } from '@nexgile/shared/personal-data'
import { unpackFiles, type AttachedFile } from './attached-files.ts'
import { DEFAULT_KNOWLEDGE_CONFIG, type KnowledgeConfig } from './config.ts'
import { CANNOT_HIDE_EXIT, LOCKED_EXITS, NO_PICTURE_EXIT } from './converter-exits.ts'
import { converterOutput, EXTRACT_FAILURES, type ConverterEnd, type ConverterLimits, type ExtractFailure } from './converter-process.ts'
import { isOldOfficeType, OFFICE_COMMAND } from './convert/file-types.ts'
import type { FilePicture } from './convert/pictures.ts'
import { parseFilePages, type FilePages } from './file-pages.ts'
import { parsePartLine, withoutNulls } from './file-parts.ts'
import type { HiddenLines } from './hidden-lines.ts'
import { IMAGE_MAX_BYTES } from './limits.ts'
import { partsInProcess, type FileReading } from './parts-run.ts'
import { withPassword } from './password-frame.ts'
import { parseFindings } from './personal-data/policy.ts'
import { parseConverterVersion, parsePictures, parseReadingReport } from './reading-report.ts'
import { linesOf, PAGES_PER_REQUEST, parsePageResult, type PageResult } from './recognise/pages.ts'
import { CannotOpen, CannotRecognise, recogniseInProcess, type RecogniseSettings } from './recognise/run.ts'

export { EXTRACT_FAILURES, type ExtractFailure }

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
  constructor(
    message: string,
    /** What the extract service answered, when it did. */
    readonly status: number | null = null,
  ) {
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
  /** The pages of a PDF, and which of them are scans (DRD-5); absent for every other file. */
  filePages?: FilePages
  /** The lines of `markdown` that were hidden before it came here (DRD-9: a part of a long file is kept without its secrets). */
  hidden?: HiddenLines[]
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
  extract(bytes: Uint8Array, contentType: string, opts?: { signal?: AbortSignal; password?: string }): Promise<ExtractResult>
  /**
   * The file part by part (DRD-12), each with the limits of a whole one: how many parts it has, then each from number `from`
   * on. `ExtractError` for a file of which nothing can be read; `long-files.ts` puts the parts together.
   */
  parts(bytes: Uint8Array, contentType: string, opts: { from: number; signal?: AbortSignal; password?: string }): AsyncIterable<FileReading>
  /** The file with the chosen values hidden; `CannotHide` for one whose values cannot be. */
  hide(bytes: Uint8Array, contentType: string, request: HideRequest, opts?: { signal?: AbortSignal }): Promise<Uint8Array>
  /** The picture of a file with this key (`FilePicture.key`), or null when it has none, or a larger one than `IMAGE_MAX_BYTES`. */
  picture(bytes: Uint8Array, contentType: string, key: string, opts?: { signal?: AbortSignal }): Promise<Uint8Array | null>
  /** The files attached to a saved email that Knowledge can read, at most `KNOWLEDGE_ATTACHMENTS_MAX`. */
  attachments(bytes: Uint8Array, contentType: string, opts?: { signal?: AbortSignal }): Promise<AttachedFile[]>
  /** Whether files of this type can be read here (DRD-11); true while an extract service does not say. */
  reads(contentType: string): Promise<boolean>
  /** A few values of each kind, partly covered. */
  examples(bytes: Uint8Array, contentType: string, opts?: { signal?: AbortSignal }): Promise<PersonalDataExamples>
  /**
   * The text of scanned pages of a PDF, or of an image file (page 1): one result for each of `pages`, in their order.
   * `ExtractError` when the file cannot be opened.
   */
  recognise(bytes: Uint8Array, contentType: string, pages: readonly number[], opts?: { signal?: AbortSignal }): AsyncIterable<PageResult>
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
  const body = (value ?? {}) as { markdown?: unknown; report?: unknown; converterVersion?: unknown; personalData?: unknown; pictures?: unknown; filePages?: unknown }
  if (typeof body.markdown !== 'string') return null
  const written = body.markdown.toWellFormed()
  const { markdown, places: pictures } = withoutNulls(written, parsePictures(body.pictures, written))
  const pages = parseFilePages(body.filePages, written)
  const filePages = pages && { ...pages, starts: withoutNulls(written, pages.starts.map((at) => ({ at }))).places.map((p) => p.at) }
  return {
    markdown,
    report: parseReadingReport(body.report),
    converterVersion: parseConverterVersion(body.converterVersion),
    ...(Array.isArray(body.personalData) ? { personalData: parseFindings(body.personalData) } : {}),
    ...(pictures.length > 0 ? { pictures } : {}),
    ...(filePages ? { filePages } : {}),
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
 * character as six (`\u0001`), and the report, the pictures and the pages beside it are small.
 */
const answerCap = (maxChars: number) => maxChars * 6 + 300_000

/** The converter script (`ingest-worker.ts`), as an absolute path. */
export const INGEST_WORKER_PATH = fileURLToPath(new URL('./ingest-worker.ts', import.meta.url))

export interface ProcessExtractorOptions extends Pick<ConverterLimits, 'timeoutMs' | 'maxRssMb' | 'rssIntervalMs' | 'onSpawn' | 'onPeakRss'> {
  maxChars: number
  /** Tests only: the command to run instead of `bun ingest-worker.ts` (a script that sleeps, allocates or prints its environment). */
  command?: readonly string[]
  /** How scanned pages are read; the defaults of config.ts when absent. */
  recognise?: Partial<RecogniseSettings> & { command?: readonly string[] }
}

/** How scanned pages are read, from the service's settings. */
export const recogniseSettings = (config: Pick<KnowledgeConfig, 'ocrLanguages' | 'ocrLanguageDir' | 'ocrPageTimeoutMs'>): RecogniseSettings => ({
  languages: config.ocrLanguages,
  languageDir: config.ocrLanguageDir,
  pageTimeoutMs: config.ocrPageTimeoutMs,
})

/** The parsed JSON, or undefined for text that is none. */
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** What the converter's exit code says of a file it could not read. */
const failureOf = (code: number | null): ExtractFailure => KNOWLEDGE_LOCKED_REASONS.find((reason) => LOCKED_EXITS[reason] === code) ?? 'convert_error'

/** Hiding makes a file larger at most by its markers, and what is attached to an email is a part of it; twice the size and a megabyte is no answer. */
const partCap = (bytes: number) => bytes * 2 + 1024 * 1024

export function processExtractor(options: ProcessExtractorOptions): KnowledgeExtractor {
  const { command = [process.execPath, INGEST_WORKER_PATH], maxChars, timeoutMs, recognise, ...limits } = options

  /** Runs the converter on `bytes` and answers what it printed, at most `capBytes` of it, and how it ended. */
  async function run(args: readonly string[], bytes: Uint8Array, capBytes: number, signal: AbortSignal | undefined): Promise<{ out: Uint8Array } & ConverterEnd> {
    const output = converterOutput([...command, ...args], bytes, { ...limits, timeoutMs, capBytes }, signal)
    const pieces: Uint8Array[] = []
    for (;;) {
      const { value, done } = await output.next()
      if (done) return { out: new Uint8Array(Buffer.concat(pieces)), ...value }
      pieces.push(value)
    }
  }

  return {
    mode: 'process',
    async extract(bytes, contentType, opts = {}) {
      // one JSON object, up to what the character cap can take, after the line with the findings
      const { password } = opts
      const { out, failure, code } = await run([contentType, String(maxChars), ...(password === undefined ? [] : ['password'])], password === undefined ? bytes : withPassword(password, bytes), answerCap(maxChars), opts.signal)
      const printed = new TextDecoder().decode(out)
      const found = firstFindings(printed)
      if (failure) throw new ExtractError(failure, found)
      if (code !== 0) throw new ExtractError(failureOf(code), found)
      const answer = parseExtractAnswer(jsonOf(found ? printed.slice(printed.indexOf('\n') + 1) : printed))
      if (!answer) throw new ExtractError('convert_error', found)
      if (answer.markdown.length > maxChars) throw new ExtractError('too_large', answer.personalData ?? found)
      return answer
    },
    parts: (bytes, contentType, { signal, ...opts }) =>
      partsInProcess(
        {
          ...limits,
          command,
          timeoutMs,
          maxChars,
          capBytes: answerCap(maxChars),
          unreadable: ({ failure, code }, found) => new ExtractError(failure ?? failureOf(code), found),
          stopped: () => new ExtractUnavailable('the conversion was stopped'),
        },
        bytes,
        contentType,
        { ...opts, ...(signal ? { signal } : {}) },
      ),
    async hide(bytes, contentType, request, opts = {}) {
      const { out, failure, code } = await run([contentType, 'hide', JSON.stringify(request)], bytes, partCap(bytes.byteLength), opts.signal)
      if (failure) throw new ExtractError(failure)
      if (code === CANNOT_HIDE_EXIT) throw new CannotHide()
      if (code !== 0) throw new ExtractError(failureOf(code))
      return out
    },
    async picture(bytes, contentType, key, opts = {}) {
      const { out, failure, code } = await run([contentType, 'picture', key], bytes, IMAGE_MAX_BYTES, opts.signal)
      // a picture above the cap is one that nobody can be shown
      if (code === NO_PICTURE_EXIT || out.byteLength > IMAGE_MAX_BYTES) return null
      if (failure) throw new ExtractError(failure)
      if (code !== 0) throw new ExtractError(failureOf(code))
      return out
    },
    async attachments(bytes, contentType, opts = {}) {
      const { out, failure, code } = await run([contentType, 'attachments'], bytes, partCap(bytes.byteLength), opts.signal)
      if (failure) throw new ExtractError(failure)
      const files = code === 0 ? unpackFiles(out) : null
      if (!files) throw new ExtractError('convert_error')
      return files
    },
    reads: (contentType) => Promise.resolve(!isOldOfficeType(contentType) || Bun.which(OFFICE_COMMAND) !== null),
    async examples(bytes, contentType, opts = {}) {
      const { out, failure, code } = await run([contentType, 'examples', String(maxChars)], bytes, 100_000, opts.signal)
      if (failure) throw new ExtractError(failure)
      if (code !== 0) throw new ExtractError(failureOf(code))
      return parseExamples(jsonOf(new TextDecoder().decode(out)))
    },
    async *recognise(bytes, contentType, pages, opts = {}) {
      try {
        yield* recogniseInProcess({ ...recogniseSettings(DEFAULT_KNOWLEDGE_CONFIG), ...limits, ...recognise }, bytes, contentType, pages, opts.signal)
      } catch (err) {
        if (err instanceof CannotOpen) throw new ExtractError('convert_error')
        if (err instanceof CannotRecognise) throw new ExtractUnavailable(err.message)
        throw err
      }
    },
  }
}

/** How long an answer of the extract service about what it can read holds, and how long one is waited for. */
const READS_FRESH_MS = 60_000
const READS_TIMEOUT_MS = 3_000

/** What to hide, as JSON (`HideRequest`: codes of kinds and numbers of columns). */
export const HIDE_HEADER = 'x-nexgile-hide'
/** The number of the part that is read first. */
export const PART_HEADER = 'x-nexgile-part'
/** The scanned pages to read, as `3,4,9` (`parsePageNumbers`). */
export const PAGES_HEADER = 'x-nexgile-pages'
/** The key of the picture that is asked for. */
export const PICTURE_HEADER = 'x-nexgile-picture'

export interface ServiceExtractorOptions {
  url: string
  token: string
  timeoutMs: number
  maxChars: number
  /** The service's time limit for a scanned page; config.ts's default when absent. */
  pageTimeoutMs?: number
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

  // Whether the service has LibreOffice: asked once a minute at most; only the first upload of an old file waits for the answer
  let oldOffice: boolean | null = null
  let askedAt = -Infinity
  let asking: Promise<void> | null = null
  async function readsOldOffice(): Promise<boolean> {
    if (performance.now() - askedAt >= READS_FRESH_MS) asking ??= askOldOffice().finally(() => (asking = null))
    if (oldOffice === null) await asking
    return oldOffice ?? true
  }
  async function askOldOffice(): Promise<void> {
    askedAt = performance.now()
    try {
      const res = await doFetch(new URL('/healthz', options.url).toString(), { signal: AbortSignal.timeout(READS_TIMEOUT_MS) })
      // a service older than this API does not say, and cannot
      if (res.ok) oldOffice = ((await res.json()) as { oldOffice?: unknown }).oldOffice === true
    } catch {
      // it is starting or gone: a file sent now waits for it like any other
    }
  }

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
        const { password } = opts
        const res = password === undefined ? await call('/v1/extract', bytes, contentType, opts.signal) : await call('/v1/extract-locked', withPassword(password, bytes), contentType, opts.signal)
        const answer = parseExtractAnswer(await res.json().catch(() => undefined))
        if (!answer) throw new ExtractUnavailable('the extract service answered without Markdown')
        // Past the character cap is the file's own limit, not the service's fault.
        if (answer.markdown.length > options.maxChars) throw new ExtractError('too_large', answer.personalData ?? null)
        return answer
      }),
    async *parts(bytes, contentType, { from, signal, password }) {
      const headers = { [PART_HEADER]: String(from) }
      // a part that stops the converter is tried twice before there is an answer
      const waitMs = 2 * options.timeoutMs + 15_000
      const lines = password === undefined ? patientLines('/v1/extract-parts', bytes, contentType, signal, headers, waitMs) : patientLines('/v1/extract-parts-locked', withPassword(password, bytes), contentType, signal, headers, waitMs)
      let [next, total] = [from, 0]
      for await (const line of lines) {
        const said = parsePartLine(line)
        if (said && 'total' in said && total === 0) {
          total = said.total
          yield said
        } else if (said && 'part' in said && said.part === next && total > 0) {
          next += 1
          yield said
        } else break
      }
      if (total === 0 || next <= total) throw new ExtractUnavailable('the extract service answered without every part')
    },
    hide: (bytes, contentType, request, opts = {}) =>
      counted(async () => {
        const res = await call('/v1/personal-data/hide', bytes, contentType, opts.signal, { [HIDE_HEADER]: JSON.stringify(request) })
        return new Uint8Array(await res.arrayBuffer())
      }),
    async *recognise(bytes, contentType, pages, opts = {}) {
      for (let i = 0; i < pages.length; i += PAGES_PER_REQUEST) yield* recognisePages(bytes, contentType, pages.slice(i, i + PAGES_PER_REQUEST), opts.signal)
    },
    picture: (bytes, contentType, key, opts = {}) =>
      counted(async () => {
        const res = await call('/v1/picture', bytes, contentType, opts.signal, { [PICTURE_HEADER]: key })
        return res.status === 204 ? null : new Uint8Array(await res.arrayBuffer())
      }),
    attachments: (bytes, contentType, opts = {}) =>
      counted(async () => {
        const res = await call('/v1/attachments', bytes, contentType, opts.signal)
        const files = unpackFiles(new Uint8Array(await res.arrayBuffer()))
        if (!files) throw new ExtractUnavailable('the extract service answered without the attached files')
        return files
      }),
    reads: (contentType) => (isOldOfficeType(contentType) ? readsOldOffice() : Promise.resolve(true)),
    examples: (bytes, contentType, opts = {}) =>
      counted(async () => parseExamples(await (await call('/v1/personal-data/examples', bytes, contentType, opts.signal)).json().catch(() => undefined))),
  }

  /** One request for scanned pages: the service answers a line as soon as it has read a page. */
  async function* recognisePages(bytes: Uint8Array, contentType: string, pages: readonly number[], signal: AbortSignal | undefined): AsyncGenerator<PageResult> {
    const left = [...pages]
    // No page may take longer than the service's limit for one, and the first waits for the transfer and the start too
    const waitMs = (options.pageTimeoutMs ?? DEFAULT_KNOWLEDGE_CONFIG.ocrPageTimeoutMs) + options.timeoutMs
    for await (const line of patientLines('/v1/recognise', bytes, contentType, signal, { [PAGES_HEADER]: pages.join(',') }, waitMs)) {
      const result = parsePageResult(line)
      if (!result || result.page !== left[0]) break
      left.shift()
      yield result
    }
    if (left.length > 0) throw new ExtractUnavailable('the extract service answered without every page')
  }

  /** The lines of an answer that comes piece by piece. The next one is waited for `waitMs` after the one before was used. */
  async function* patientLines(path: string, bytes: Uint8Array, contentType: string, signal: AbortSignal | undefined, headers: Record<string, string>, waitMs: number): AsyncGenerator<string> {
    const patience = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const wait = () => {
      clearTimeout(timer)
      timer = setTimeout(() => patience.abort(), waitMs)
    }
    wait()
    try {
      const stop = signal ? AbortSignal.any([patience.signal, signal]) : patience.signal
      const answer = await counted(() => call(path, bytes, contentType, stop, headers, null))
      for await (const line of linesOf(answer.body ?? new Blob().stream())) {
        clearTimeout(timer)
        yield line
        wait()
      }
    } catch (err) {
      if (err instanceof ExtractError || err instanceof ExtractUnavailable) throw err
      throw new ExtractUnavailable('the extract service stopped answering')
    } finally {
      clearTimeout(timer)
      patience.abort()
    }
  }

  async function call(path: string, bytes: Uint8Array, contentType: string, signal: AbortSignal | undefined, headers: Record<string, string> = {}, timeoutMs: number | null = options.timeoutMs + 15_000): Promise<Response> {
    // The service has its own timeout; this one also covers the transfer of the bytes and of the answer.
    const signals = [...(timeoutMs === null ? [] : [AbortSignal.timeout(timeoutMs)]), ...(signal ? [signal] : [])]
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
    if (res.status !== 200 && res.status !== 204) {
      await res.body?.cancel().catch(() => undefined)
      throw new ExtractUnavailable(`the extract service answered ${res.status}`, res.status)
    }
    return res
  }
}

/** The extractor of the configured mode. */
export function extractorFor(
  config: Pick<KnowledgeConfig, 'extractMode' | 'extractUrl' | 'extractToken' | 'extractTimeoutMs' | 'extractMaxChars' | 'extractMaxRssMb' | 'ocrLanguages' | 'ocrLanguageDir' | 'ocrPageTimeoutMs'>,
  opts: Pick<ServiceExtractorOptions, 'onResult'> = {},
): KnowledgeExtractor {
  if (config.extractMode === 'service') {
    if (!config.extractUrl || !config.extractToken) throw new Error('knowledge: service mode needs KNOWLEDGE_EXTRACT_URL and KNOWLEDGE_EXTRACT_TOKEN')
    return serviceExtractor({ url: config.extractUrl, token: config.extractToken, timeoutMs: config.extractTimeoutMs, maxChars: config.extractMaxChars, pageTimeoutMs: config.ocrPageTimeoutMs, ...opts })
  }
  return processExtractor({ timeoutMs: config.extractTimeoutMs, maxChars: config.extractMaxChars, maxRssMb: config.extractMaxRssMb, recognise: recogniseSettings(config) })
}
