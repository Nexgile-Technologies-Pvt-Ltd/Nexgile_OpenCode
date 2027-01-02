/**
 * Files kept in Git LFS, fetched one by one when the agent asks (RPO-11, `fetch_large_file`). A checkout has the
 * pointers only (the image's Git LFS brings no content by itself, `infra/runner/gitconfig`), which is also what the code index sees and counts.
 *
 * - **What.** A pointer in a checkout of a connected repository, in a thread's worktree of it, or in one of its submodules;
 *   source and documents by their name, up to 50 MB (`@nexgile/shared/large-files`).
 * - **From where.** The large file storage of the repository's own clone address (`<clone address>/info/lfs`), asked with its
 *   own connection's token. `.lfsconfig`, which can name any other server, is not read. The host answers with the address of
 *   the content, which gets the headers that the host named and never the token: on the repository's own host, or over HTTPS
 *   on a public one (`url-guard.ts`); the workspace's network policy holds for it as for every request.
 * - **What is kept.** Only content with the size and the SHA-256 that the pointer says. It takes the pointer's place, and
 *   Git goes on seeing the pointer (`noteFetchedLargeFile`).
 *
 * Each request is one `github.large_file` line (repository, result, megabytes, seconds); never a path or an address.
 */
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, createWriteStream, lstatSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { once } from 'node:events'
import type { RunnerRepository } from '@nexgile/platform-client/internal'
import { noteFetchedLargeFile } from '@nexgile/server-core/services/coding-repos/large-files'
import { LFS_POINTER_MAX_BYTES, lfsPointerOf, type LfsPointer } from '@nexgile/shared/codebase-index/git-pointers'
import { isFetchedType, LARGE_FILE_MAX_BYTES, type LargeFileAnswer, type LargeFileHost, type LargeFileRefusal } from '@nexgile/shared/large-files'
import { logEvent } from '../log.ts'
import { urlRefusal } from '../url-guard.ts'
import { egressRefusal } from './egress-probe.ts'
import { MIN_FREE_BYTES } from './submodules.ts'

const LFS_JSON = 'application/vnd.git-lfs+json'
const BATCH_TIMEOUT_MS = 30_000
const CONTENT_TIMEOUT_MS = 5 * 60_000
const ANSWER_MAX_BYTES = 256 * 1024
const REDIRECTS = 3

/** The checkout, worktree or submodule that a folder is in. */
export interface RepositoryAt {
  repo: RunnerRepository
  /** Its root folder. */
  top: string
  /** Its Git folder, on the same disk. */
  gitDir: string
}

export interface LargeFilesOptions {
  offered: () => boolean
  repositoryAt: (folder: string) => Promise<RepositoryAt | null>
  /** The user name and the token of the repository's connection; null when there is none now. */
  credentials: (repo: RunnerRepository) => Promise<{ username: string; password: string } | null>
  fetchImpl?: typeof fetch
  env?: () => NodeJS.ProcessEnv
  free?: (dir: string) => number | null
  now?: () => number
}

class Refused extends Error {
  constructor(readonly reason: LargeFileRefusal, readonly bytes?: number) {
    super(reason)
  }
}

const freeBytes = (dir: string): number | null => {
  try {
    const { bavail, bsize } = statfsSync(dir)
    return bavail * bsize
  } catch {
    return null
  }
}

/** The address of the storage's batch API, as Git LFS derives it from a clone address. */
export function batchUrl(cloneUrl: string): string {
  const base = cloneUrl.replace(/\/+$/, '')
  return `${base.endsWith('.git') ? base : `${base}.git`}/info/lfs/objects/batch`
}

interface Download {
  url: URL
  headers: Record<string, string>
}

/** The download that the storage's answer names, or why there is none. */
export function downloadOf(raw: unknown, pointer: LfsPointer): Download {
  const objects = raw && typeof raw === 'object' ? (raw as { objects?: unknown }).objects : null
  const object = Array.isArray(objects) ? (objects as Array<Record<string, unknown> | null>).find(o => o?.oid === pointer.oid) : null
  if (!object) throw new Refused('failed')
  const code = (object.error as { code?: unknown } | undefined)?.code
  if (code !== undefined) throw new Refused(code === 404 || code === 410 ? 'missing' : code === 401 || code === 403 ? 'no_access' : 'failed')
  const action = (object.actions as { download?: { href?: unknown; header?: unknown } } | undefined)?.download
  if (typeof action?.href !== 'string') throw new Refused('missing')
  let url: URL
  try {
    url = new URL(action.href)
  } catch {
    throw new Refused('failed')
  }
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(action.header && typeof action.header === 'object' ? action.header : {})) {
    if (typeof value === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(name) && !/^(?:host|connection|content-length|transfer-encoding|proxy-.*)$/i.test(name)) headers[name] = value
  }
  return { url, headers }
}

export class LargeFiles implements LargeFileHost {
  /** One at a time: two agents that ask for one file share the disk and the network anyway. */
  private last: Promise<unknown> = Promise.resolve()
  private readonly now: () => number

  constructor(private readonly opts: LargeFilesOptions) {
    this.now = opts.now ?? Date.now
  }

  offered(): boolean {
    return this.opts.offered()
  }

  fetch(request: { folder: string; path: string }): Promise<LargeFileAnswer> {
    const mine = this.last.then(() => this.answer(request))
    this.last = mine.catch(() => undefined)
    return mine
  }

  private async answer(request: { folder: string; path: string }): Promise<LargeFileAnswer> {
    const started = this.now()
    let repository: string | null = null
    let answer: LargeFileAnswer
    try {
      const { path, bytes } = await this.take(request, name => (repository = name))
      answer = { ok: true, path, bytes }
    } catch (error) {
      answer = error instanceof Refused ? { ok: false, reason: error.reason, ...(error.bytes !== undefined ? { bytes: error.bytes } : {}) } : { ok: false, reason: 'failed' }
    }
    const bytes = answer.bytes
    logEvent('github.large_file', {
      repository,
      result: answer.ok ? 'ok' : answer.reason,
      ...(bytes !== undefined ? { megabytes: Math.round((bytes / 1024 / 1024) * 10) / 10 } : {}),
      seconds: Math.round((this.now() - started) / 100) / 10,
    }, answer.ok ? 'info' : 'warn')
    return answer
  }

  private async take(request: { folder: string; path: string }, found: (repository: string) => void): Promise<{ path: string; bytes: number }> {
    if (!this.opts.offered()) throw new Refused('off')
    const asked = isAbsolute(request.path) ? request.path : resolve(request.folder, request.path)
    // The folder by its real name: a symbolic link must not lead out of the checkout, and the file itself is none
    let path: string
    try {
      path = join(realpathSync.native(dirname(asked)), basename(asked))
    } catch {
      throw new Refused('not_found')
    }
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat?.isFile()) throw new Refused('not_found')
    const at = await this.opts.repositoryAt(dirname(path))
    if (!at || !path.startsWith(at.top + sep)) throw new Refused('not_in_repository')
    found(at.repo.fullName)
    const pointer = stat.size < LFS_POINTER_MAX_BYTES ? lfsPointerOf(readFileSync(path, 'utf8')) : null
    if (!pointer) throw new Refused('not_a_pointer')
    if (!isFetchedType(path)) throw new Refused('type')
    if (pointer.size > LARGE_FILE_MAX_BYTES) throw new Refused('too_large', pointer.size)
    const free = (this.opts.free ?? freeBytes)(at.top)
    if (free !== null && free - pointer.size < MIN_FREE_BYTES) throw new Refused('no_space')

    // In the Git folder, where no index and no status looks, and on the same disk as the file
    const partial = join(at.gitDir, `nexgile-large-file-${randomUUID()}.partial`)
    try {
      await this.download(at.repo, pointer, partial)
      // Git first: from here on it takes the file as unchanged, whatever is in it
      if (!(await noteFetchedLargeFile(at.top, relative(at.top, path).split(sep).join('/')))) throw new Refused('not_in_repository')
      chmodSync(partial, stat.mode & 0o777)
      renameSync(partial, path)
    } finally {
      rmSync(partial, { force: true })
    }
    return { path: asked, bytes: pointer.size }
  }

  private async download(repo: RunnerRepository, pointer: LfsPointer, to: string): Promise<void> {
    const credentials = await this.opts.credentials(repo)
    if (!credentials) throw new Refused('no_access')
    const own = new URL(batchUrl(repo.cloneUrl))
    const asked = await this.request(own, {
      method: 'POST',
      headers: { accept: LFS_JSON, 'content-type': LFS_JSON, authorization: `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')}` },
      body: JSON.stringify({ operation: 'download', transfers: ['basic'], objects: [{ oid: pointer.oid, size: pointer.size }], hash_algo: 'sha256' }),
    }, BATCH_TIMEOUT_MS)
    if (asked.status === 401 || asked.status === 403) throw new Refused('no_access')
    // 501: the server keeps no large files
    if (asked.status === 404 || asked.status === 410 || asked.status === 501) throw new Refused('missing')
    if (asked.status !== 200) throw new Refused('failed')
    let { url, headers } = downloadOf(await jsonOf(asked), pointer)
    for (let hop = 0; ; hop++) {
      await this.check(url, own)
      const res = await this.request(url, { headers }, CONTENT_TIMEOUT_MS)
      const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
      if (next === null) {
        if (res.status === 404 || res.status === 410) throw new Refused('missing')
        if (res.status === 401 || res.status === 403) throw new Refused('no_access')
        if (res.status !== 200 || !res.body) throw new Refused('failed')
        await keep(res.body, pointer, to)
        return
      }
      await res.body?.cancel().catch(() => undefined)
      if (hop >= REDIRECTS) throw new Refused('failed')
      const from = url.origin
      url = new URL(next, url)
      // What the host gave for one server is not for another
      if (url.origin !== from) headers = {}
    }
  }

  /** The content may be on the repository's own host, or on a public one over HTTPS. */
  private async check(url: URL, own: URL): Promise<void> {
    if (url.origin === own.origin) return
    if (url.protocol !== 'https:' || (await urlRefusal(url)) !== null) throw new Refused('blocked_host')
  }

  private async request(url: URL, init: RequestInit, timeoutMs: number): Promise<Response> {
    try {
      return await (this.opts.fetchImpl ?? fetch)(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
    } catch {
      throw new Refused((await egressRefusal(url.href, this.opts.env?.() ?? process.env)) ? 'blocked_host' : 'failed')
    }
  }
}

/** A short JSON answer; null for any other. */
async function jsonOf(res: Response): Promise<unknown> {
  const chunks: Uint8Array[] = []
  let bytes = 0
  for await (const chunk of res.body ?? []) {
    bytes += chunk.length
    if (bytes > ANSWER_MAX_BYTES) return null
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return null
  }
}

/**
 * Writes the content to `to`, and refuses it as soon as it is longer than, or at its end not, what the pointer says. It is whole only when the disk took
 * all of it: the last bytes are written after the last ones came, and a disk can become full in between. Exported for its test.
 */
export async function keep(body: ReadableStream<Uint8Array>, pointer: LfsPointer, to: string): Promise<void> {
  const hash = createHash('sha256')
  const file = createWriteStream(to, { flags: 'wx', mode: 0o600 })
  const failed = new Promise<never>((_, reject) => { file.on('error', reject) })
  failed.catch(() => undefined)
  const closed = new Promise<void>((done) => { file.once('close', () => done()) })
  let bytes = 0
  try {
    for await (const chunk of body) {
      bytes += chunk.length
      if (bytes > pointer.size) throw new Refused('wrong_content')
      hash.update(chunk)
      if (!file.write(chunk)) await Promise.race([once(file, 'drain'), failed])
    }
    file.end()
    await Promise.race([closed, failed])
  } catch (error) {
    throw ['ENOSPC', 'EDQUOT'].includes(String((error as NodeJS.ErrnoException).code)) ? new Refused('no_space') : error
  } finally {
    file.destroy()
    await closed
  }
  if (bytes !== pointer.size || hash.digest('hex') !== pointer.oid) throw new Refused('wrong_content')
}
