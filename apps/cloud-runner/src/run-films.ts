/**
 * The film of how the change of a cloud run was tried out, on its way to the platform (CWK-5): a video, a picture for each result, and what
 * was done, in words. The engine hands each try over once (`workItemThreadTried`), and again after a restart of the runner; the files lie in
 * the thread's folder of films until its next try, which takes them away.
 *
 * `POST run-films` says what is of the film and answers what is still missing, so one `send` is a walk that can begin again at any time:
 * begin, the missing pictures, the parts of the video, complete. When a call fails for a reason that passes (no answer, 5xx, 429, a session
 * token that was just replaced), the whole walk begins again after a while, for an hour at the most; the platform then says that there is
 * no video. What the platform refuses ends it: the run is not this workspace's, it was stopped, or a later try has a film already.
 *
 * One film at a time. A later try of the same thread ends the walk of the one before. No answer, log line or error carries a word of the
 * film, a file name or a path.
 */
import { createHash } from 'node:crypto'
import { readFile as fsReadFile } from 'node:fs/promises'
import { join } from 'node:path'
import { RUN_FILM_LIMITS } from '@nexgile/platform-client/schemas/cloud-run-film'
import {
  CONTENT_SHA256_HEADER,
  RUN_FILMS_ROUTE,
  RUN_PICTURE_TYPE,
  RunFilmBegin,
  RunFilmCompleted,
  RunFilmWanted,
  TRANSFER_CONTENT_TYPE,
  TRANSFER_PART_TIMEOUT_SECONDS,
} from '@nexgile/platform-client/internal'
import type { TryFilm } from '@nexgile/shared/threads/try-out'
import { logEvent } from './log.ts'
import { errorCode, INTERNAL_RUNNER_PREFIX } from './platform-api.ts'

/** For how long a film is tried to be sent: after that the platform has said that there is none. */
export const RUN_FILM_GIVE_UP_MS = 3_600_000
const LONGEST_WAIT_MS = 60_000

export interface RunFilmsOptions {
  /** platform-api's internal listener (`NEXGILE_PLATFORM_URL`). */
  baseUrl: string
  /** The runner's current session token (`nrs_…`, RUN-04). */
  token: () => string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  readFile?: (path: string) => Promise<Uint8Array>
  /** First wait before the walk begins again (default 1 s), doubled each time up to a minute, with ±50% jitter. */
  backoffMs?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  giveUpMs?: number
}

/** Of a try as the engine hands it over (`WorkItemThreadTried`): which one it is, and its film with the folder of its files. */
export interface TriedFilm {
  runId: string
  threadId: string
  round: number
  time: number
  at: string
  film?: TryFilm & { folder: string }
}

export interface RunFilms {
  /** Sends the film of a try; nothing to do for one without. */
  send(tried: TriedFilm): void
  /** When everything that was handed over is sent, refused or given up. */
  idle(): Promise<void>
  /** Stops (the runner is stopping): the walk goes on when the runner has started again and the engine hands the try over anew. */
  stop(): void
}

type Tried = TriedFilm & Required<Pick<TriedFilm, 'film'>>

/** A call that failed. `passes`: it may go well later. */
class FilmCallError extends Error {
  constructor(readonly reason: string, readonly passes: boolean, readonly retryAfterMs = 0) {
    super(reason)
    this.name = 'FilmCallError'
  }
}
class Outdated extends Error {}

const cut = (text: string, max: number): string => {
  const chars = [...text]
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text
}
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const HASTE = new Set([401, 408, 425, 429])

/** What the platform is told of a film and what it gets, without the files that are not there or that it would not take. */
export function filmBegin(tried: Tried, files: { video: Uint8Array | null; pictures: Array<Uint8Array | null> }): { begin: RunFilmBegin; video: Uint8Array | null; pictures: Uint8Array[] } {
  const { film } = tried
  const kept = film.pictures.flatMap((picture, i) => {
    const bytes = files.pictures[i]
    const of = picture.line !== undefined ? { line: picture.line } : picture.extra !== undefined ? { extra: picture.extra } : null
    return bytes && of && bytes.length > 0 && bytes.length <= RUN_FILM_LIMITS.pictureBytes ? [{ of, bytes }] : []
  }).slice(0, RUN_FILM_LIMITS.pictures)
  const video = files.video && files.video.length > 0 && files.video.length <= RUN_FILM_LIMITS.videoBytes ? files.video : null
  return {
    begin: {
      runId: tried.runId, threadId: tried.threadId, round: tried.round, time: tried.time, at: tried.at, width: film.width, height: film.height,
      ...(video && film.video ? { video: { seconds: Math.round(film.video.seconds), bytes: video.length, sha256: sha256(video) } } : {}),
      pictures: kept.map(({ of }) => of),
      steps: film.steps.slice(0, RUN_FILM_LIMITS.steps).map(({ second, did, what, browser }) => ({
        second, did, ...(what ? { what: cut(what, RUN_FILM_LIMITS.whatChars) } : {}), ...(browser ? { browser: cut(browser, RUN_FILM_LIMITS.browserChars) } : {}),
      })),
    },
    video,
    pictures: kept.map(({ bytes }) => bytes),
  }
}

export function createRunFilms(opts: RunFilmsOptions): RunFilms {
  const baseUrl = opts.baseUrl.replace(/\/+$/, '')
  const doFetch = opts.fetch ?? ((url, init) => fetch(url, init))
  const readFile = opts.readFile ?? (path => fsReadFile(path))
  const now = opts.now ?? Date.now
  const backoffMs = opts.backoffMs ?? 1000
  const giveUpMs = opts.giveUpMs ?? RUN_FILM_GIVE_UP_MS
  const stopping = new AbortController()
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms)
    function done() { clearTimeout(timer); stopping.signal.removeEventListener('abort', done); resolve() }
    stopping.signal.addEventListener('abort', done)
  }))
  /** The last try of each thread that was handed over: an earlier one has no files any more. */
  const newest = new Map<string, Tried>()
  let line: Promise<void> = Promise.resolve()

  async function call(method: 'POST' | 'PUT', route: string, body?: { json: unknown } | { bytes: Uint8Array; type: string }): Promise<unknown> {
    let response: Response
    try {
      response = await doFetch(`${baseUrl}${INTERNAL_RUNNER_PREFIX}${RUN_FILMS_ROUTE}${route}`, {
        method,
        headers: {
          authorization: `Bearer ${opts.token()}`,
          accept: 'application/json',
          ...(!body ? {} : 'json' in body ? { 'content-type': 'application/json' } : { 'content-type': body.type, [CONTENT_SHA256_HEADER]: sha256(body.bytes) }),
        },
        ...(!body ? {} : { body: 'json' in body ? JSON.stringify(body.json) : body.bytes }),
        signal: AbortSignal.any([AbortSignal.timeout(TRANSFER_PART_TIMEOUT_SECONDS * 1000), stopping.signal]),
      })
      if (response.ok) return await response.json()
    } catch (error) {
      throw new FilmCallError(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network', true)
    }
    const code = await errorCode(response) ?? `status_${response.status}`
    const wait = Number(response.headers.get('retry-after'))
    // bytes that changed on the way, and parts that are missing at the end, are sent again
    const passes = response.status >= 500 || HASTE.has(response.status) || code === 'checksum_mismatch' || code === 'parts_missing'
    throw new FilmCallError(code, passes, Number.isFinite(wait) && wait > 0 ? wait * 1000 : 0)
  }

  /** One walk; answers how much was sent. */
  async function walk(tried: Tried): Promise<{ bytes: number; pictures: number; video: boolean }> {
    const isNewest = () => { if (newest.get(tried.threadId) !== tried) throw new Outdated() }
    const read = (file: string) => readFile(join(tried.film.folder, file)).catch(() => null)
    const files = { video: tried.film.video ? await read(tried.film.video.file) : null, pictures: await Promise.all(tried.film.pictures.map(({ file }) => read(file))) }
    isNewest()
    // the next try took them away, or the volume is a new one
    if (tried.film.video && !files.video) throw new FilmCallError('files_gone', false)
    const { begin, video, pictures } = filmBegin(tried, files)
    const wanted = RunFilmWanted.safeParse(await call('POST', '', { json: begin }))
    if (!wanted.success) throw new FilmCallError('invalid_answer', false)
    const { id, arrived, video: parts, pictures: missing } = wanted.data
    if (arrived) return { bytes: 0, pictures: 0, video: false }
    let bytes = 0
    for (const place of missing) {
      isNewest()
      const picture = pictures[place]
      if (!picture) continue
      await call('PUT', `/${id}/pictures/${place}`, { bytes: picture, type: RUN_PICTURE_TYPE })
      bytes += picture.length
    }
    for (let n = 1; parts && video && n <= parts.partCount; n++) {
      isNewest()
      const part = video.subarray((n - 1) * parts.partBytes, n * parts.partBytes)
      await call('PUT', `/${id}/parts/${n}`, { bytes: part, type: TRANSFER_CONTENT_TYPE })
      bytes += part.length
    }
    isNewest()
    const completed = RunFilmCompleted.safeParse(await call('POST', `/${id}/complete`))
    return { bytes, pictures: missing.length, video: completed.success && completed.data.video }
  }

  async function sendOne(tried: Tried): Promise<void> {
    const started = now()
    const say = (outcome: string, more: Record<string, string | number | boolean>, level: 'info' | 'warn' = 'info') =>
      logEvent('runner.run_film', { outcome, runId: tried.runId, round: tried.round, time: tried.time, ms: Math.round(now() - started), ...more }, level)
    for (let attempt = 1; ; attempt++) {
      if (stopping.signal.aborted || newest.get(tried.threadId) !== tried) return
      try {
        return say('sent', { ...await walk(tried), attempt })
      } catch (error) {
        if (error instanceof Outdated || stopping.signal.aborted) return
        const reason = error instanceof FilmCallError ? error.reason : 'error'
        if (!(error instanceof FilmCallError) || !error.passes) return say('refused', { reason, attempt }, 'warn')
        const wait = Math.max(error.retryAfterMs, Math.min(LONGEST_WAIT_MS, backoffMs * 2 ** (attempt - 1)) * (0.5 + Math.random()))
        if (now() + wait - started > giveUpMs) return say('given_up', { reason, attempt }, 'warn')
        say('waits', { reason, attempt }, 'warn')
        await sleep(wait)
      }
    }
  }

  return {
    send(tried) {
      if (!tried.film || stopping.signal.aborted) return
      const one: Tried = { ...tried, film: tried.film }
      newest.set(tried.threadId, one)
      line = line.then(() => sendOne(one)).catch(() => {}).finally(() => { if (newest.get(one.threadId) === one) newest.delete(one.threadId) })
    },
    idle: () => line,
    stop: () => stopping.abort(),
  }
}
