/**
 * The code index of a repository as files for platform-api (WIS-1, `@nexgile/protocol`'s code-packs.ts, docs/cloud/code-index-on-the-platform.md):
 *
 * - **What.** `index`: the portable form of the code index (`@nexgile/shared/codebase-index/portable`), for words and names. `graph`: that of the
 *   code graph (`packages/code-graph/host/portable.cjs`), for who uses something. Both of the default branch.
 * - **How.** `ask` begins the work and says how far it is. The repository is brought to the commit first, opened on demand where the workspace
 *   does not keep it checked out. The files are written by processes of their own, at low priority, while no job of the repository moves its files
 *   (`RepoCodeIndexes.still`).
 * - **Where.** In `folder`, one file for each repository and kind. It goes half an hour after the last piece was read; what an earlier process left goes
 *   at the start.
 * - **Logs** name the repository, sizes and seconds; never a path or a word of the code.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, mkdirSync, openSync, readSync, closeSync, renameSync, rmSync, statfsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createZstdCompress } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import {
  CODE_PACK_ERRORS,
  CODE_PACK_LIMITS,
  type CodeIndexErrorCode,
  type CodeIndexRepoStatus,
  type CodePackAnswer,
  type CodePackError,
  type CodePackKind,
  type CodePackPiece,
  type CodePackReadRequest,
  type CodePackRequest,
} from '@nexgile/shared/protocol'
import type { RepoCodeIndexes, StillIndex } from './repo-code-indexes.ts'

/** Ends a pack with one of the codes that the platform knows. */
export class CodePackFailure extends Error {
  constructor(readonly code: CodePackError, readonly detail = '') {
    super(`code pack: ${code}`)
    this.name = 'CodePackFailure'
  }
}

/** The code graph's part: writes the portable form of the graph at `commit` to `out`, or throws a `CodePackFailure`. */
export type GraphPacker = (at: { repository: string; path: string; commit: string; workspaceRootPath: string }, out: string) => Promise<{ files: number; version: number; commit: string }>

export interface CodePacksOptions {
  indexes: Pick<RepoCodeIndexes, 'commitOf' | 'hasNoCommit' | 'open' | 'refresh' | 'still'>
  /** The name of a repository of the workspace, and whether it is opened on demand; null for one that is not the workspace's. */
  repositoryOf: (repositoryId: string) => Promise<{ name: string; onDemand: boolean } | null>
  /**
   * Clones or fetches one that is opened on demand, and indexes it; `newest`: also when it was fetched a moment ago. `failed`: why it is not
   * open. `old`: why it is open as it was fetched before: the Git host did not give what was pushed since.
   */
  open?: (repositoryId: string, newest: boolean) => Promise<{ failed: string | null; old: string | null }>
  graph?: GraphPacker | null
  folder: string
  /** Tests. */
  writeIndex?: (at: StillIndex, out: string) => Promise<{ files: number; total: number; version: number }>
  minFreeBytes?: number
  now?: () => number
  log?: (event: 'code_index.pack', fields: Record<string, unknown>, level?: 'info' | 'warn') => void
}

interface Pack {
  /** Whose tries it answers. */
  asks: Set<string>
  answer: CodePackAnswer
  file: string
  usedAt: number
  work: Promise<void> | null
}

const MIN_FREE_BYTES = 512 * 1024 * 1024
const SWEEP_MS = 60_000
/** A file of 500,000 files takes a few minutes. */
const WRITE_TIMEOUT_MS = 30 * 60_000

/** What went wrong with an index, in the platform's words. */
const CODE_OF_INDEX: Record<CodeIndexErrorCode, CodePackError> = {
  unknown_repository: 'unknown_repository',
  invalid_commit: 'commit_not_found',
  invalid_argument: 'index_failed',
  no_checkout: 'fetch_failed',
  worktree_failed: 'index_failed',
  fetch_failed: 'fetch_failed',
  commit_not_found: 'commit_not_found',
  checkout_failed: 'index_failed',
  index_failed: 'index_failed',
}
/** And with a clone (`CloudRepositoryErrorCode`, `CodeReadingErrorCode`). */
const CODE_OF_CLONE: Record<string, CodePackError> = { auth_failed: 'auth_failed', not_found: 'not_found', too_large: 'too_large', cache_full: 'low_disk', low_disk: 'low_disk', disk_full: 'low_disk' }
const cloneFailure = (code: string) => new CodePackFailure(CODE_OF_CLONE[code] ?? 'fetch_failed', code)
/** What an index says of a commit that the clone does not have, because the Git host did not give it. */
const NOT_FETCHED: ReadonlySet<CodeIndexErrorCode> = new Set(['fetch_failed', 'commit_not_found'])

export class CodePacks {
  private readonly packs = new Map<string, Pack>()
  private readonly timer: ReturnType<typeof setInterval>
  private readonly now: () => number
  private count = 0

  constructor(private readonly opts: CodePacksOptions) {
    this.now = opts.now ?? Date.now
    rmSync(opts.folder, { recursive: true, force: true })
    mkdirSync(opts.folder, { recursive: true, mode: 0o700 })
    this.timer = setInterval(() => this.sweep(), SWEEP_MS)
    this.timer.unref?.()
  }

  /** A file is being made (the runner is busy). */
  busy(): boolean {
    return [...this.packs.values()].some(pack => pack.work !== null)
  }

  /** `workspaceRootPath`: the workspace's folder, whose rules say which files the agent may not see. */
  async ask(request: CodePackRequest, workspaceRootPath: string): Promise<CodePackAnswer> {
    const key = `${request.kind}-${request.repositoryId}`
    const known = this.packs.get(key)
    if (known && (known.work || known.asks.has(request.ask))) {
      known.asks.add(request.ask)
      known.usedAt = this.now()
      // One is being made: whoever asks now gets that one, and asks again if it is of another commit
      if (known.work || this.isThere(known) || known.answer.state === 'failed') return known.answer
    }
    if (known?.answer.state === 'ready' && this.isThere(known) && request.commit === known.answer.commit) {
      known.asks.add(request.ask)
      known.usedAt = this.now()
      return known.answer
    }
    if (known) this.drop(key, known)
    const pack: Pack = { asks: new Set([request.ask]), answer: { state: 'making', step: 'indexing' }, file: join(this.opts.folder, `${key}-${++this.count}`), usedAt: this.now(), work: null }
    this.packs.set(key, pack)
    pack.work = this.make(request, workspaceRootPath, pack).finally(() => {
      pack.work = null
      pack.usedAt = this.now()
    })
    return pack.answer
  }

  read(request: CodePackReadRequest): CodePackPiece {
    const pack = this.packs.get(`${request.kind}-${request.repositoryId}`)
    if (pack?.answer.state !== 'ready' || pack.answer.sha256 !== request.sha256 || !this.isThere(pack)) return { data: null }
    pack.usedAt = this.now()
    const piece = Buffer.allocUnsafe(Math.max(0, Math.min(request.length, CODE_PACK_LIMITS.pieceBytes, pack.answer.bytes - request.from)))
    const fd = openSync(pack.file, 'r')
    try {
      for (let at = 0; at < piece.length;) {
        const got = readSync(fd, piece, at, piece.length - at, request.from + at)
        if (got === 0) return { data: null }
        at += got
      }
    } finally {
      closeSync(fd)
    }
    return { data: piece.toString('base64') }
  }

  /** Resolves when nothing is being made (tests, shutdown). */
  async settled(): Promise<void> {
    await Promise.all([...this.packs.values()].map(pack => pack.work))
  }

  dispose(): void {
    clearInterval(this.timer)
    for (const [key, pack] of this.packs) if (!pack.work) this.drop(key, pack)
  }

  // ---------------------------------------------------------------------------

  private isThere(pack: Pack): boolean {
    return pack.answer.state === 'ready' && statSync(pack.file, { throwIfNoEntry: false })?.size === pack.answer.bytes
  }

  private drop(key: string, pack: Pack): void {
    this.packs.delete(key)
    rmSync(pack.file, { force: true })
  }

  private sweep(): void {
    for (const [key, pack] of this.packs) if (!pack.work && this.now() - pack.usedAt > CODE_PACK_LIMITS.keptMs) this.drop(key, pack)
  }

  private async make(request: CodePackRequest, workspaceRootPath: string, pack: Pack): Promise<void> {
    const started = this.now()
    let repository: string | null = null
    try {
      const found = await this.opts.repositoryOf(request.repositoryId)
      if (!found) throw new CodePackFailure('unknown_repository')
      repository = found.name
      await this.bringTo(request, found, pack)
      pack.answer = { state: 'making', step: 'writing' }
      const made = request.kind === 'index' ? await this.writeIndex(found.name, pack.file) : await this.writeGraph(found.name, workspaceRootPath, pack.file)
      pack.answer = { state: 'ready', ...made, bytes: statSync(pack.file).size, sha256: await sha256Of(pack.file) }
      this.opts.log?.('code_index.pack', {
        repository, kind: request.kind, result: 'ok', commit: made.commit.slice(0, 12), files: made.files, bytes: pack.answer.bytes, seconds: this.seconds(started),
      })
    } catch (error) {
      rmSync(pack.file, { force: true })
      const failure = error instanceof CodePackFailure ? error : new CodePackFailure(isDiskFull(error) ? 'low_disk' : 'index_failed', error instanceof Error ? error.name : 'error')
      pack.answer = { state: 'failed', code: failure.code }
      this.opts.log?.('code_index.pack', { repository, kind: request.kind, result: 'error', code: failure.code, ...(failure.detail ? { detail: failure.detail } : {}), seconds: this.seconds(started) }, 'warn')
    }
  }

  private seconds(since: number): number {
    return Math.round((this.now() - since) / 100) / 10
  }

  /** Has the repository's index at the commit, or at a newer one of the default branch. */
  private async bringTo(request: CodePackRequest, { name, onDemand }: { name: string; onDemand: boolean }, pack: Pack): Promise<void> {
    const { indexes } = this.opts
    const isAt = () => (request.commit ? indexes.commitOf(name) === request.commit : indexes.commitOf(name) !== '')
    let old: string | null = null
    if (onDemand) {
      // It stays open for a while after its last use: the next push needs a fetch and no clone
      pack.answer = { state: 'making', step: 'cloning' }
      const opened = this.opts.open ? await this.opts.open(request.repositoryId, !request.commit) : { failed: 'unknown_repository', old: null }
      if (opened.failed) throw cloneFailure(opened.failed)
      old = opened.old
      // The files of before are no answer to the question for the newest commit: they would look as if they were
      if (old && !request.commit) throw cloneFailure(old)
      pack.answer = { state: 'making', step: 'indexing' }
    }
    if (isAt()) return
    const status: CodeIndexRepoStatus = request.commit ? await indexes.refresh({ repository: name, commit: request.commit }) : await indexes.open(name)
    if (status.lastError?.code === 'commit_not_found' && !old && (await indexes.hasNoCommit(name))) throw new CodePackFailure('empty')
    if (status.lastError) throw old && NOT_FETCHED.has(status.lastError.code) ? cloneFailure(old) : new CodePackFailure(CODE_OF_INDEX[status.lastError.code], status.lastError.code)
    if (!status.commit) throw new CodePackFailure('empty')
  }

  private assertRoom(): void {
    const { bavail, bsize } = statfsSync(this.opts.folder)
    if (bavail * bsize < (this.opts.minFreeBytes ?? MIN_FREE_BYTES)) throw new CodePackFailure('low_disk')
  }

  private async writeIndex(repository: string, out: string): Promise<{ commit: string; files: number; filesTotal: number; version: number }> {
    this.assertRoom()
    const made = await this.opts.indexes.still(repository, async at => ({ at, head: await (this.opts.writeIndex ?? writeIndexInProcess)(at, out) }))
    if (!made) throw new CodePackFailure('index_failed', 'no_index')
    return { commit: made.at.commit, files: made.head.files, filesTotal: made.head.total, version: made.head.version }
  }

  private async writeGraph(repository: string, workspaceRootPath: string, out: string): Promise<{ commit: string; files: number; filesTotal: number; version: number }> {
    if (!this.opts.graph) throw new CodePackFailure('not_available')
    this.assertRoom()
    const at = await this.opts.indexes.still(repository, async still => still)
    if (!at) throw new CodePackFailure('index_failed', 'no_index')
    const plain = `${out}.db`
    try {
      const { files, version, commit } = await this.opts.graph({ repository, path: at.root, commit: at.commit, workspaceRootPath }, plain)
      await pipeline(createReadStream(plain), createZstdCompress(), createWriteStream(`${out}.part`, { mode: 0o600 }))
      renameSync(`${out}.part`, out)
      return { commit, files, filesTotal: files, version }
    } finally {
      rmSync(plain, { force: true })
      rmSync(`${out}.part`, { force: true })
    }
  }
}

const isDiskFull = (error: unknown): boolean => ['ENOSPC', 'EDQUOT'].includes(String((error as NodeJS.ErrnoException | null)?.code))

async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

/** What code-pack-worker.ts reads on its stdin, and the one line it answers with. */
export interface WriteIndexRequest {
  copy: string
  root: string
  out: string
  commit: string
  total: number
  codeRules?: StillIndex['codeRules']
}
export type WriteIndexAnswer = { ok: true; files: number; total: number; version: number } | { ok: false; code: CodePackError; detail: string }

/** Writes the portable form in a process of its own: it goes over the whole index without a pause, and its memory is given back at once. */
async function writeIndexInProcess(at: StillIndex, out: string): Promise<{ files: number; total: number; version: number }> {
  const request: WriteIndexRequest = { copy: at.copy, root: at.root, out, commit: at.commit, total: at.total, ...(at.codeRules ? { codeRules: at.codeRules } : {}) }
  const answer = await new Promise<WriteIndexAnswer>((resolve, reject) => {
    const command = [process.execPath, fileURLToPath(new URL('./code-pack-worker.ts', import.meta.url))]
    const [file, args] = process.platform === 'win32' ? [command[0]!, command.slice(1)] : ['nice', ['-n', '10', ...command]]
    const child = spawn(file, args, { env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' }, stdio: ['pipe', 'pipe', 'ignore'], timeout: WRITE_TIMEOUT_MS, killSignal: 'SIGKILL', windowsHide: true })
    let said = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { said += chunk })
    child.once('error', reject)
    child.once('close', (code, signal) => {
      try {
        resolve(JSON.parse(said) as WriteIndexAnswer)
      } catch {
        // Ended without a word: the kernel takes this process first when the machine has no memory left
        resolve({ ok: false, code: signal === 'SIGKILL' || code === 137 ? 'memory' : 'index_failed', detail: signal ?? `exit_${code}` })
      }
    })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(request))
  })
  if (!answer.ok) throw new CodePackFailure(CODE_PACK_ERRORS.includes(answer.code) ? answer.code : 'index_failed', answer.detail)
  return answer
}

/** For the log and the tests. */
export type CodePackSource = Pick<CodePacks, 'ask' | 'read'>
export type { CodePackKind }
