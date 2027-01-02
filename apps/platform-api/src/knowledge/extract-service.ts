/**
 * The extract service (SAG-02 step 5, `KNOWLEDGE_EXTRACT_MODE=service`): `bun apps/platform-api/src/knowledge/extract-service.ts`
 * listens on KNOWLEDGE_EXTRACT_PORT and converts one knowledge file per request, so a parser bug in a crafted PDF or
 * Office file runs where there is no database, no storage key and no route out (a second instance of OPS-02's
 * `api-service` module, reachable only from platform-api; requested of OPS-02).
 *
 * - `POST /v1/extract` with `Authorization: Bearer <KNOWLEDGE_EXTRACT_TOKEN>` (compared with
 *   `crypto.timingSafeEqual`), `Content-Type: <the file's type>` and the bytes: 200
 *   `{ markdown, report, converterVersion, pictures }` (the reading report and the converter's version, DRD-1; the
 *   pictures nobody read, DRD-8), 422 `{ reason }` (`timeout`, `too_large`,
 *   `convert_error`, and `needs_password`, `wrong_password`, `rights_protected` for a locked file, DRD-13), 401 without the right token (nothing converted), 413 above
 *   KNOWLEDGE_FILE_MAX_BYTES and KNOWLEDGE_LARGE_FILE_MAX_BYTES (whichever is more; platform-api keeps to the one of the
 *   file's type), 415 for another type.
 *   Both answers carry `personalData`, the kinds and counts that were found (DSI-6), when the file could be looked at.
 * - `POST /v1/extract-locked`: the same for a file with a password, which comes before the bytes in the body
 *   (`password-frame.ts`). It is written nowhere.
 * - `POST /v1/extract-parts` with the number of the first part in `x-nexgile-part` (DRD-12), and `/v1/extract-parts-locked` for
 *   a file with a password before its bytes: 200 with one JSON object a line, `{ total, converterVersion, personalData }` and
 *   then each part as soon as it is read (`FilePart`, file-parts.ts). 422 `{ reason }` when nothing of the file can be read.
 * - `POST /v1/personal-data/hide` with what to hide in `x-nexgile-hide`: 200 with the file without those values, 422
 *   `{ reason }` (`cannot_hide` for a type whose values cannot be hidden); `POST /v1/personal-data/examples`: 200 with
 *   a few values of each kind, partly covered. The other answers are those of `/v1/extract`.
 * - `POST /v1/recognise` with the pages of a scan in `x-nexgile-pages` (`3,4,9`, at most 50) and a PDF or an image file
 *   (DRD-5): 200 with one JSON object a line, as soon as a page is read: `{ page, text, confidence }`, or
 *   `{ page, failed }` for one that cannot be read. 422 `{ reason }` when the file cannot be opened. The pictures of the
 *   pages are drawn in memory and never leave the service.
 * - `POST /v1/embed` (LNG-1.2, `embed/service.ts`), with the same token: vectors of passages and questions, from the model
 *   in KNOWLEDGE_EMBED_MODEL_DIR; 503 without one. Its processes and their queue are its own, so a file being converted
 *   and passages being computed do not wait for each other.
 * - `POST /v1/transcribe` (DRD-14, `recordings/service.ts`), with the same token: a recording after what was written down of
 *   it before (`recordings/protocol.ts`); 200 with one JSON object a line, each stretch as soon as it is heard, and an empty
 *   line now and then. 503 without the models in KNOWLEDGE_SPEECH_MODEL_DIR.
 * - `POST /v1/picture` with the key of a picture in `x-nexgile-picture` (DRD-8): 200 with the picture, 204 when the file
 *   has none with it. With the photo of an iPhone (`image/heic`) and the key `page-1`: that photo as a JPEG.
 * - `POST /v1/attachments` with a saved email (DRD-11) or a PDF: 200 with the files attached to it (`attached-files.ts`).
 * - `GET /healthz`: 200 `{ ok, oldOffice, recordings }`; `oldOffice` says whether LibreOffice is there for old Office files
 *   (without it one of those is answered 415), `recordings` whether the models of speech are.
 * Each file is converted by `ingest-worker.ts` in a child process with the same caps as `process` mode (timeout,
 * characters, memory), so one file cannot take the service down.
 *
 * Its environment may hold only its own variables: it refuses to start when it sees a database URL, an
 * OBJECT_STORAGE_* variable or a platform key, so a deployment that copies platform-api's environment fails loudly.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { isPersonalDataKind } from '@nexgile/shared/personal-data'
import { canHoldFiles, packFiles } from './attached-files.ts'
import { KNOWLEDGE_ENV, languageProblems } from './config.ts'
import { takeAwayLeft } from '@nexgile/file-readers/folders'
import { PAGE_KEY, PICTURE_KEY } from '@nexgile/file-readers/pictures'
import { processEmbedder, type KnowledgeEmbedder } from '@nexgile/text-vectors/embedder'
import { answerEmbed, EMBED_MAX_BODY_BYTES } from './embed/service.ts'
import { CannotHide, ExtractError, HIDE_HEADER, PAGES_HEADER, PART_HEADER, PICTURE_HEADER, processExtractor, type ExtractAnswer, type HideRequest, type KnowledgeExtractor } from './extractor.ts'
import { isKnowledgeContentType, isKnowledgeImageType } from './limits.ts'
import { PASSWORD_FRAME_BYTES, splitPassword } from './password-frame.ts'
import type { FileReading } from './parts-run.ts'
import { PHOTO_TYPE } from './pictures/phone-photo.ts'
import { isPageNumber, parsePageNumbers, type PageResult } from './recognise/pages.ts'
import { REQUEST_MAX_BYTES } from './recordings/protocol.ts'
import { answerTranscribe } from './recordings/service.ts'
import { processTranscriber, type KnowledgeTranscriber } from './recordings/transcriber.ts'

export const DEFAULT_EXTRACT_PORT = 4190

/** Variables the service must never see: credentials of platform-api. */
export const FORBIDDEN_ENV = /^(DATABASE_URL|[A-Z0-9_]*_DATABASE_URL|OBJECT_STORAGE_[A-Z0-9_]*|PLATFORM_MASTER_KEY[A-Z0-9_]*|PLATFORM_KEY_[A-Z0-9_]*|GITHUB_APP_[A-Z0-9_]*)$/

/** The names of forbidden variables in `env` (start-up refuses when there is one). */
export function forbiddenVariables(env: Record<string, string | undefined>): string[] {
  return Object.keys(env)
    .filter((k) => FORBIDDEN_ENV.test(k) && env[k] !== undefined && env[k] !== '')
    .sort()
}

export interface ExtractServiceOptions {
  token: string
  maxBytes: number
  extractor: KnowledgeExtractor
  /** Null: this service has no model, and `/v1/embed` answers 503. */
  embedder?: KnowledgeEmbedder | null
  /** Null: this service writes no recordings down, and `/v1/transcribe` answers 503. */
  transcriber?: KnowledgeTranscriber | null
}

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })

const file = (bytes: Uint8Array) => new Response(bytes, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })

const digest = (s: string) => createHash('sha256').update(s).digest()

/** Whether the request carries the token (both sides hashed first, so the comparison takes the same time for any length). */
export function hasToken(header: string | null, token: string): boolean {
  const m = /^Bearer (.+)$/.exec(header ?? '')
  if (!m) return false
  return timingSafeEqual(digest(m[1]!), digest(token))
}

const PATHS: ReadonlySet<string> = new Set(['/v1/extract', '/v1/extract-locked', '/v1/extract-parts', '/v1/extract-parts-locked', '/v1/personal-data/hide', '/v1/personal-data/examples', '/v1/picture', '/v1/attachments', '/v1/recognise', '/v1/embed', '/v1/transcribe'])

/** The request to hide as its header has it, or null. */
function hideRequestOf(header: string | null): HideRequest | null {
  try {
    const value = JSON.parse(header ?? '') as { hide?: unknown; leaveOut?: unknown }
    if (Array.isArray(value.hide) && value.hide.every(isPersonalDataKind) && Array.isArray(value.leaveOut) && value.leaveOut.every((c) => typeof c === 'string')) {
      return { hide: value.hide, leaveOut: value.leaveOut as string[] }
    }
  } catch {
    // answered 400
  }
  return null
}

/** The results as lines, written as they come. The first one is waited for, so that a file that cannot be opened is answered 422. */
async function resultLines(results: AsyncIterable<PageResult | FileReading>): Promise<Response> {
  const pages = results[Symbol.asyncIterator]()
  const first = await pages.next()
  const encoder = new TextEncoder()
  const lines = new ReadableStream<Uint8Array>({
    start(controller) {
      if (first.done) controller.close()
      else controller.enqueue(encoder.encode(`${JSON.stringify(first.value)}\n`))
    },
    async pull(controller) {
      const { value, done } = await pages.next()
      if (done) controller.close()
      else controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`))
    },
    // platform-api went away: the page at hand is stopped, the others are not started
    async cancel() {
      await pages.return?.()
    },
  })
  return new Response(lines, { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}

/** The service's request handler (tests call it in process; `main` serves it). */
export function createExtractService(options: ExtractServiceOptions): (req: Request) => Promise<Response> {
  if (options.token.length < 32) throw new Error('KNOWLEDGE_EXTRACT_TOKEN must be at least 32 characters')
  return async (req) => {
    const url = new URL(req.url)
    if (url.pathname === '/healthz' && req.method === 'GET') {
      return json(200, { ok: true, oldOffice: await options.extractor.reads('application/msword'), recordings: (await options.transcriber?.isReady()) ?? false })
    }
    if (!PATHS.has(url.pathname)) return json(404, { error: 'not_found' })
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' })
    if (!hasToken(req.headers.get('authorization'), options.token)) {
      await req.body?.cancel().catch(() => undefined)
      return json(401, { error: 'unauthenticated' })
    }
    if (url.pathname === '/v1/embed') {
      if (Number(req.headers.get('content-length') ?? '0') > EMBED_MAX_BODY_BYTES) {
        await req.body?.cancel().catch(() => undefined)
        return json(413, { error: 'payload_too_large' })
      }
      const answer = await answerEmbed(await req.json().catch(() => null), options.embedder ?? null, req.signal)
      return json(answer.status, answer.body)
    }
    if (url.pathname === '/v1/transcribe') return answerTranscribe(req, options.transcriber ?? null)
    const contentType = (req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
    // no file of Knowledge, and it becomes one: the photo of an iPhone that came with an email
    const isPhoto = url.pathname === '/v1/picture' && contentType === PHOTO_TYPE
    if (!isPhoto && (!isKnowledgeContentType(contentType) || !(await options.extractor.reads(contentType)))) {
      await req.body?.cancel().catch(() => undefined)
      return json(415, { error: 'unsupported_media_type' })
    }
    const isLocked = url.pathname.endsWith('-locked')
    const declared = Number(req.headers.get('content-length') ?? '0')
    if (declared > options.maxBytes + (isLocked ? PASSWORD_FRAME_BYTES : 0)) {
      await req.body?.cancel().catch(() => undefined)
      return json(413, { error: 'payload_too_large' })
    }
    const body = new Uint8Array(await req.arrayBuffer())
    const locked = isLocked ? splitPassword(body) : null
    if (isLocked && !locked) return json(400, { error: 'validation_failed' })
    const bytes = locked?.bytes ?? body
    if (bytes.byteLength > options.maxBytes) return json(413, { error: 'payload_too_large' })
    try {
      if (url.pathname === '/v1/personal-data/examples') return json(200, await options.extractor.examples(bytes, contentType))
      if (url.pathname === '/v1/personal-data/hide') {
        const request = hideRequestOf(req.headers.get(HIDE_HEADER))
        if (!request) return json(400, { error: 'validation_failed' })
        return file(await options.extractor.hide(bytes, contentType, request))
      }
      if (url.pathname.startsWith('/v1/extract-parts')) {
        const from = Number(req.headers.get(PART_HEADER) ?? '1')
        if (!isPageNumber(from)) return json(400, { error: 'validation_failed' })
        return await resultLines(options.extractor.parts(bytes, contentType, { from, signal: req.signal, ...(locked ? { password: locked.password } : {}) }))
      }
      if (url.pathname === '/v1/picture') {
        const key = req.headers.get(PICTURE_HEADER) ?? ''
        if (!PICTURE_KEY.test(key) && !PAGE_KEY.test(key)) return json(400, { error: 'validation_failed' })
        const picture = await options.extractor.picture(bytes, contentType, key)
        return picture ? file(picture) : new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
      }
      if (url.pathname === '/v1/attachments') {
        if (!canHoldFiles(contentType)) return json(415, { error: 'unsupported_media_type' })
        return file(packFiles(await options.extractor.attachments(bytes, contentType)))
      }
      if (url.pathname === '/v1/recognise') {
        const pages = parsePageNumbers(req.headers.get(PAGES_HEADER))
        if (!pages) return json(400, { error: 'validation_failed' })
        if (contentType !== 'application/pdf' && !isKnowledgeImageType(contentType)) return json(415, { error: 'unsupported_media_type' })
        return await resultLines(options.extractor.recognise(bytes, contentType, pages, { signal: req.signal }))
      }
      const answer: ExtractAnswer = await options.extractor.extract(bytes, contentType, locked ? { password: locked.password } : {})
      return json(200, answer)
    } catch (err) {
      if (err instanceof CannotHide) return json(422, { reason: 'cannot_hide' })
      if (err instanceof ExtractError) return json(422, { reason: err.reason, ...(err.personalData ? { personalData: err.personalData } : {}) })
      return json(500, { error: 'internal' })
    }
  }
}

const ServiceEnv = z.object({
  KNOWLEDGE_EXTRACT_TOKEN: z.string().min(32, 'must be at least 32 characters'),
  KNOWLEDGE_EXTRACT_PORT: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(65_535))
    .default(DEFAULT_EXTRACT_PORT),
  KNOWLEDGE_FILE_MAX_BYTES: KNOWLEDGE_ENV.KNOWLEDGE_FILE_MAX_BYTES,
  KNOWLEDGE_LARGE_FILE_MAX_BYTES: KNOWLEDGE_ENV.KNOWLEDGE_LARGE_FILE_MAX_BYTES,
  KNOWLEDGE_EXTRACT_TIMEOUT_MS: KNOWLEDGE_ENV.KNOWLEDGE_EXTRACT_TIMEOUT_MS,
  KNOWLEDGE_EXTRACT_MAX_CHARS: KNOWLEDGE_ENV.KNOWLEDGE_EXTRACT_MAX_CHARS,
  KNOWLEDGE_EXTRACT_MAX_RSS_MB: KNOWLEDGE_ENV.KNOWLEDGE_EXTRACT_MAX_RSS_MB,
  KNOWLEDGE_OCR_LANGUAGES: KNOWLEDGE_ENV.KNOWLEDGE_OCR_LANGUAGES,
  KNOWLEDGE_OCR_LANGUAGE_DIR: KNOWLEDGE_ENV.KNOWLEDGE_OCR_LANGUAGE_DIR,
  KNOWLEDGE_OCR_PAGE_TIMEOUT_MS: KNOWLEDGE_ENV.KNOWLEDGE_OCR_PAGE_TIMEOUT_MS,
  KNOWLEDGE_EMBED_MODEL_DIR: KNOWLEDGE_ENV.KNOWLEDGE_EMBED_MODEL_DIR,
  KNOWLEDGE_EMBED_THREADS: KNOWLEDGE_ENV.KNOWLEDGE_EMBED_THREADS,
  KNOWLEDGE_EMBED_MAX_RSS_MB: KNOWLEDGE_ENV.KNOWLEDGE_EMBED_MAX_RSS_MB,
  KNOWLEDGE_RECORDING_MAX_BYTES: KNOWLEDGE_ENV.KNOWLEDGE_RECORDING_MAX_BYTES,
  KNOWLEDGE_RECORDING_MAX_MINUTES: KNOWLEDGE_ENV.KNOWLEDGE_RECORDING_MAX_MINUTES,
  KNOWLEDGE_SPEECH_MODEL_DIR: KNOWLEDGE_ENV.KNOWLEDGE_SPEECH_MODEL_DIR,
  KNOWLEDGE_SPEECH_THREADS: KNOWLEDGE_ENV.KNOWLEDGE_SPEECH_THREADS,
  KNOWLEDGE_SPEECH_MAX_RSS_MB: KNOWLEDGE_ENV.KNOWLEDGE_SPEECH_MAX_RSS_MB,
  KNOWLEDGE_SPEECH_STRETCH_TIMEOUT_MS: KNOWLEDGE_ENV.KNOWLEDGE_SPEECH_STRETCH_TIMEOUT_MS,
})

/** Bun closes a connection on which nothing was sent for this many seconds; a slow page says nothing for longer than its default of 10. */
const IDLE_SECONDS = 255

async function main(): Promise<void> {
  const forbidden = forbiddenVariables(process.env)
  if (forbidden.length > 0) {
    process.stderr.write(`extract service: refusing to start with platform credentials in its environment: ${forbidden.join(', ')}\n`)
    process.exit(78)
  }
  const parsed = ServiceEnv.safeParse(process.env)
  if (!parsed.success) {
    process.stderr.write(`extract service: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}\n`)
    process.exit(78)
  }
  const e = parsed.data
  const languageDir = e.KNOWLEDGE_OCR_LANGUAGE_DIR?.trim() || null
  const problems = languageProblems(e.KNOWLEDGE_OCR_LANGUAGES, languageDir)
  if (problems.length > 0) {
    process.stderr.write(`extract service: ${problems.join('; ')}\n`)
    process.exit(78)
  }
  const maxBytes = Math.max(e.KNOWLEDGE_FILE_MAX_BYTES, e.KNOWLEDGE_LARGE_FILE_MAX_BYTES)
  const modelDir = e.KNOWLEDGE_EMBED_MODEL_DIR?.trim()
  const embedder = modelDir ? processEmbedder({ modelDir, threads: e.KNOWLEDGE_EMBED_THREADS, maxRssMb: e.KNOWLEDGE_EMBED_MAX_RSS_MB }) : null
  const transcriber = processTranscriber({
    modelDir: e.KNOWLEDGE_SPEECH_MODEL_DIR?.trim() || null,
    threads: e.KNOWLEDGE_SPEECH_THREADS,
    maxRssMb: e.KNOWLEDGE_SPEECH_MAX_RSS_MB,
    maxBytes: e.KNOWLEDGE_RECORDING_MAX_BYTES,
    maxSeconds: e.KNOWLEDGE_RECORDING_MAX_MINUTES * 60,
    stretchTimeoutMs: e.KNOWLEDGE_SPEECH_STRETCH_TIMEOUT_MS,
  })
  const handler = createExtractService({
    embedder,
    transcriber,
    token: e.KNOWLEDGE_EXTRACT_TOKEN,
    maxBytes,
    extractor: processExtractor({ timeoutMs: e.KNOWLEDGE_EXTRACT_TIMEOUT_MS, maxChars: e.KNOWLEDGE_EXTRACT_MAX_CHARS, maxRssMb: e.KNOWLEDGE_EXTRACT_MAX_RSS_MB, recognise: { languages: e.KNOWLEDGE_OCR_LANGUAGES, languageDir, pageTimeoutMs: e.KNOWLEDGE_OCR_PAGE_TIMEOUT_MS } }),
  })
  const server = Bun.serve({ port: e.KNOWLEDGE_EXTRACT_PORT, maxRequestBodySize: Math.max(maxBytes + PASSWORD_FRAME_BYTES, EMBED_MAX_BODY_BYTES, e.KNOWLEDGE_RECORDING_MAX_BYTES + REQUEST_MAX_BYTES) + 1024, idleTimeout: IDLE_SECONDS, fetch: handler })
  takeAwayLeft()
  process.stdout.write(`${JSON.stringify({ level: 'info', event: 'knowledge.extract_service_started', port: server.port })}\n`)
  const stop = () => {
    void server.stop()
    void embedder?.close()
    process.exit(0)
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

if (import.meta.main) await main()
