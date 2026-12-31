/**
 * The workspace's side of a chat that moves here from a person's computer (CLI-5, docs/cloud/move-a-chat.md). platform-api's
 * `chat-moves` service asks three things, for the person who sends:
 *
 * - `chatMoves:prepare`: which commits of the folders this workspace has, so that only the others are sent;
 * - `chatMoves:take`: the file is read piece by piece from platform-api, and `@nexgile/server-core/chat-moves/take` makes the
 *   folder and the chat from it, once for each move and whole or not at all;
 * - `chatMoves:drop`: what a move that did not end has made goes again.
 *
 * The other way (CLI-6) is in `chat-moves-out.ts`.
 *
 * **Where the folder goes.** A repository that is connected here gets a worktree of its checkout in `<config>/worktrees`, as a
 * thread does: it is trusted as long as the checkout is. A folder that nobody knows here goes below the workspace root into
 * `moved`, and is as little trusted as a repository that was just connected: the owner decides, in the same way
 * (`trust/service.ts` asks `MovedFolders` for them).
 *
 * The journal of a move and its file lie in the config folder, where no command of an agent writes. Logs carry ids, sizes and
 * reasons, never a name, a path or an address.
 */
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, open, readdir, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  ChatMovesDropArgs, ChatMovesGiveArgs, ChatMovesGoneArgs, ChatMovesLookArgs, ChatMovesPrepareArgs, ChatMovesTakeArgs, TRANSFER_CONTENT_TYPE, TRANSFER_PART_BYTES, TRANSFER_PART_TIMEOUT_SECONDS, TRANSFER_SIZE_HEADER,
  type ChatMovesDropResult, type ChatMovesPrepareResult, type ChatMovesTakeResult,
} from '@nexgile/platform-client/internal'
import { gitSays } from '@nexgile/server-core/chat-moves/git-call'
import { CannotTakeError } from '@nexgile/server-core/chat-moves/git-apply'
import { NewerMoveError } from '@nexgile/server-core/chat-moves/manifest'
import { PackFileError } from '@nexgile/server-core/chat-moves/pack-file'
import { dropMove, NoRoomError, takeChat, takenChat, tidyMoves, type MoreOfChat, type NewChat, type Partner, type TakeHost } from '@nexgile/server-core/chat-moves/take'
import type { ChatToMove } from '@nexgile/server-core/chat-moves/send'
import type { RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { ChatMoveMark } from '@nexgile/core/types'
import { isSameRepository } from '@nexgile/shared/chat-moves/addresses'
import type { PackedChat } from '@nexgile/shared/chat-moves/types'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { atomicWriteJson } from './atomic-json.ts'
import { isFeatureDisabled } from './disabled-features.ts'
import type { ConnectedCheckout } from './github/checkouts.ts'
import { logEvent } from './log.ts'
import { RunnerChatMovesOut } from './chat-moves-out.ts'
import { errorCode, INTERNAL_RUNNER_PREFIX } from './platform-api.ts'
import type { TrustCheckout } from './trust/service.ts'

/** The switch. */
export const CHAT_MOVES_FEATURE = 'cloud.handoff'
export const MOVED_FOLDERS_FILE = 'moved-folders.json'
/** Below the workspace root. */
const MOVED_FOLDER = 'moved'
/** The platform asks again for a move for a day at most. */
const JOURNAL_KEPT_MS = 2 * 86_400_000
const RETRIES = 4

/** The folders that came with a chat and that belong to no connected repository. Their owner may trust them like a checkout. */
export class MovedFolders {
  private readonly file: string

  constructor(configDir: string) {
    this.file = join(configDir, MOVED_FOLDERS_FILE)
  }

  all(): TrustCheckout[] {
    try {
      const { folders } = JSON.parse(readFileSync(this.file, 'utf8')) as { folders: string[] }
      return folders.filter(path => typeof path === 'string' && existsSync(path)).map(path => ({ nameWithOwner: basename(path), path, isMoved: true }))
    } catch {
      return []
    }
  }

  add(path: string): void {
    atomicWriteJson(this.file, { folders: [...new Set([...this.all().map(folder => folder.path), path])] })
  }
}

export interface ChatMovesEngine {
  waitForSessionsLoaded(): Promise<void>
  hasMovedChat(id: string, moveId: string): boolean
  makeMovedChat(workspaceId: string, chat: NewChat, personId?: string): Promise<void>
  deleteSession(id: string): Promise<void>
  /** The folder in which a chat works now. */
  foldersOfChat(id: string, workspaceId: string): string[] | null
  partnerOfMoves(workspaceId: string, moves: NonNullable<PackedChat['moves']>): Promise<Partner | null>
  joinMovedChat(workspaceId: string, chat: MoreOfChat): Promise<void>
  forgetMove(id: string, moveId: string): Promise<void>
  tellBeside(id: string, mark: ChatMoveMark): Promise<void>
  chatToMove(id: string, workspaceId: string, options?: { isLook?: boolean }): Promise<ChatToMove | null>
  endStep(id: string, how: 'after_step' | 'now' | null): Promise<boolean>
  markChatMoved(id: string, moveId: string, mark: ChatMoveMark | null): void
}

export interface RunnerChatMovesOptions {
  baseUrl: string
  /** The runner's session token now. */
  token: () => string
  configDir: string
  workspaceRoot: string
  workspace: () => { id: string; name: string } | null
  checkouts: () => readonly ConnectedCheckout[]
  engine: () => ChatMovesEngine | null
  newChatId: () => string
  /** The short names of the sources that work here. */
  sources: () => string[]
  moved: MovedFolders
  /** RUN-09's watcher: true while the volume is full. */
  diskFull: () => boolean
  /** A person waits for this: the workspace does not go to sleep now. */
  used: () => void
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  backoffMs?: number
}

export function assertOn(): void {
  if (isFeatureDisabled(CHAT_MOVES_FEATURE)) throw new CodedError('NOT_OFFERED_IN_CLOUD', 'Moving chats is switched off.')
}

export function engineOf(o: Pick<RunnerChatMovesOptions, 'engine'>): ChatMovesEngine {
  const engine = o.engine()
  if (!engine) throw new CodedError('HANDLER_ERROR', 'The workspace is still starting.', { reason: 'starting' })
  return engine
}

/** The platform does not have the file any more, or not for this workspace. */
export class ContentGoneError extends Error {}

export class RunnerChatMoves {
  private readonly folder: string
  private tidied: Promise<void> | null = null
  private readonly running = new Map<string, Promise<ChatMovesTakeResult>>()
  /** Chats that go from here to a computer. */
  readonly out: RunnerChatMovesOut

  constructor(private readonly o: RunnerChatMovesOptions) {
    this.folder = join(o.configDir, 'chat-moves')
    this.out = new RunnerChatMovesOut(o)
  }

  async prepare({ folders }: ChatMovesPrepareArgs): Promise<ChatMovesPrepareResult> {
    assertOn()
    this.o.used()
    const checkouts = folders.map(folder => (folder.inside === undefined ? this.checkoutOf(folder.remotes.map(remote => remote.url)) : null))
    const has = await Promise.all(folders.map(async (folder, i) => {
      // A submodule lies in the folder around it, in the checkout as here
      let place = checkouts[i]
      const inner: string[] = []
      for (let at = folder; at.inside !== undefined && at.inside < i; at = folders[at.inside]!) {
        inner.unshift(at.at ?? '')
        place = checkouts[at.inside] ?? place
      }
      const root = place && inner.length ? join(place, ...inner.flatMap(name => name.split('/'))) : place
      if (!root || inner.some(name => name.split('/').includes('..')) || !existsSync(join(root, '.git'))) return []
      const found: string[] = []
      for (const sha of folder.commits) if (await gitSays(root, ['cat-file', '-e', `${sha}^{commit}`])) found.push(sha)
      return found
    }))
    return { has, known: checkouts.map(checkout => checkout !== null), sources: this.o.sources() }
  }

  /** The platform asks again when it heard nothing: whoever asks while the chat is being made waits for the same answer. */
  async take(args: ChatMovesTakeArgs, personId: string): Promise<ChatMovesTakeResult> {
    assertOn()
    const { moveId } = args
    const work = this.running.get(moveId) ?? this.takeNow(args, personId).finally(() => this.running.delete(moveId))
    this.running.set(moveId, work)
    return work
  }

  private async takeNow({ moveId, sizeBytes }: ChatMovesTakeArgs, personId: string): Promise<ChatMovesTakeResult> {
    this.o.used()
    await this.tidy()
    const started = performance.now()
    const host = this.host(personId)
    const path = join(this.folder, `${moveId}.move`)
    try {
      const before = await takenChat(host, moveId)
      if (!before) {
        if (this.o.diskFull()) throw new NoRoomError(sizeBytes, 0)
        await this.load(moveId, sizeBytes, path)
      }
      const taken = before ?? (await takeChat(host, moveId, path))
      await rm(path, { force: true })
      logEvent('runner.chat_moved', { moveId, bytes: sizeBytes, differs: taken.differs.length, again: before !== null, ms: Math.round(performance.now() - started) })
      return { state: 'taken', chatId: taken.chatId, branchRenamed: taken.isRenamed, differs: taken.differs.length }
    } catch (error) {
      const failure = failureOf(error)
      logEvent('runner.chat_moved', { moveId, bytes: sizeBytes, result: failure ?? 'error', reason: reasonOf(error), ms: Math.round(performance.now() - started) }, 'warn')
      // What was read is read again: it may be what is wrong
      await rm(path, { force: true }).catch(() => {})
      if (failure) return { state: 'failed', failure }
      throw new CodedError('HANDLER_ERROR', 'The chat could not be made here.', { reason: reasonOf(error) })
    }
  }

  async drop({ moveId }: ChatMovesDropArgs): Promise<ChatMovesDropResult> {
    if (await this.out.drop(moveId)) return { chatId: null }
    await this.running.get(moveId)?.catch(() => {})
    await this.tidy()
    const host = this.host('')
    const isGone = await dropMove(host, moveId)
    await rm(join(this.folder, `${moveId}.move`), { force: true })
    return { chatId: isGone ? null : (await takenChat(host, moveId))?.chatId ?? null }
  }

  /** Once after a start, before the first move: what the runner left in the middle goes again. */
  tidy(): Promise<void> {
    this.tidied ??= this.tidyNow().catch(error => {
      this.tidied = null
      throw error
    })
    return this.tidied
  }

  private async tidyNow(): Promise<void> {
    await this.engine().waitForSessionsLoaded()
    const names = await readdir(this.folder).catch(() => [])
    const old = Date.now() - JOURNAL_KEPT_MS
    const cut: string[] = []
    for (const name of names) {
      const path = join(this.folder, name)
      if (!name.endsWith('.json')) await rm(path, { recursive: true, force: true })
      else if ((await stat(path)).mtimeMs < old && (await takenChat(this.host(''), name.slice(0, -5)))) await rm(path, { force: true })
      else cut.push(name.slice(0, -5))
    }
    await tidyMoves(this.host(''), cut)
  }

  private engine(): ChatMovesEngine {
    return engineOf(this.o)
  }

  private checkoutOf(urls: readonly string[]): string | null {
    const connected = this.o.checkouts().filter(checkout => !checkout.failed && !checkout.reading && !checkout.readOnlyCopy && existsSync(join(checkout.path, '.git')))
    return connected.find(checkout => urls.some(url => isSameRepository(url, checkout.cloneUrl)))?.path ?? null
  }

  private host(personId: string): TakeHost {
    const { o } = this
    const parent = join(o.workspaceRoot, MOVED_FOLDER)
    return {
      journal: this.folder, parent, worktrees: join(o.configDir, 'worktrees'), system: 'linux', side: 'cloud', name: o.workspace()?.name, other: { side: 'computer' }, now: Date.now,
      checkoutOf: async folder => this.checkoutOf(folder.git?.remotes.map(remote => remote.url) ?? []),
      sources: async () => new Set(o.sources()),
      // CLI-6: a chat that was here before goes on in the folder that it left, while nothing is open there. Nobody else works in it
      goOnIn: async (folder, partner) => {
        const [was] = partner && !partner.wentOn ? this.engine().foldersOfChat(partner.chatId, o.workspace()!.id) ?? [] : []
        return was && folder.git && (was.startsWith(`${join(o.configDir, 'worktrees')}/`) || was.startsWith(`${parent}/`)) ? { folder: was, orBeside: true } : null
      },
      folderMade: async folder => {
        if (folder.startsWith(`${parent}/`)) o.moved.add(folder)
      },
      chats: {
        newId: o.newChatId,
        has: (id, moveId) => this.engine().hasMovedChat(id, moveId),
        make: chat => this.engine().makeMovedChat(o.workspace()!.id, chat, personId),
        remove: id => this.engine().deleteSession(id),
        partnerOf: async moves => {
          await this.out.arrivedWith(moves.map(move => move.id))
          return o.workspace() ? this.engine().partnerOfMoves(o.workspace()!.id, moves) : null
        },
        join: chat => this.engine().joinMovedChat(o.workspace()!.id, chat),
        forget: (id, moveId) => this.engine().forgetMove(id, moveId),
        tellBeside: (id, mark) => this.engine().tellBeside(id, mark),
      },
    }
  }

  /** Reads the whole file. A piece that does not come is asked for again; what was read of an earlier try is not used. */
  private async load(moveId: string, sizeBytes: number, path: string): Promise<void> {
    await mkdir(this.folder, { recursive: true, mode: 0o700 })
    await rm(path, { force: true })
    const file = await open(path, 'wx', 0o600)
    try {
      for (let offset = 0; offset < sizeBytes;) {
        const bytes = await this.piece(moveId, offset, Math.min(TRANSFER_PART_BYTES, sizeBytes - offset), sizeBytes)
        if (this.o.diskFull()) throw new NoRoomError(sizeBytes, 0)
        await file.writeFile(bytes)
        offset += bytes.length
      }
    } finally {
      await file.close()
    }
  }

  private piece(moveId: string, offset: number, length: number, sizeBytes: number): Promise<Uint8Array> {
    return askPlatform(this.o, 'GET', `${moveId}/content?offset=${offset}`, { headers: { accept: TRANSFER_CONTENT_TYPE } }, async response => {
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.length !== length || response.headers.get(TRANSFER_SIZE_HEADER) !== String(sizeBytes)) throw new NotWholeError()
      return bytes
    })
  }
}

/** Another try may bring it whole. */
export class NotWholeError extends Error {}

/** One question about a move to the platform, asked again while nobody answers. `ContentGoneError`: it is over there. */
export async function askPlatform<T>(
  o: Pick<RunnerChatMovesOptions, 'baseUrl' | 'token' | 'fetch' | 'backoffMs'>, method: 'GET' | 'POST' | 'PUT', route: string, init: { headers?: Record<string, string>; body?: string | Uint8Array<ArrayBuffer> },
  read: (response: Response) => Promise<T>, { retries = RETRIES, signal }: { retries?: number; signal?: AbortSignal } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    signal?.throwIfAborted()
    let reason: string
    try {
      const response = await (o.fetch ?? fetch)(`${o.baseUrl.replace(/\/+$/, '')}${INTERNAL_RUNNER_PREFIX}chat-moves/${route}`, {
        method, body: init.body, headers: { ...init.headers, authorization: `Bearer ${o.token()}` },
        signal: AbortSignal.any([AbortSignal.timeout(TRANSFER_PART_TIMEOUT_SECONDS * 1000), ...(signal ? [signal] : [])]),
      })
      if (response.ok) return await read(response)
      reason = (await errorCode(response)) ?? String(response.status)
      if (response.status < 500 && response.status !== 429 && response.status !== 401) throw new ContentGoneError(reason)
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof ContentGoneError) throw error
      reason = error instanceof NotWholeError ? 'short_piece' : error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network'
    }
    logEvent('runner.platform_call', { route: `${method} ${INTERNAL_RUNNER_PREFIX}chat-moves/:id/${route.split('/')[1]!.split('?')[0]}`, status: reason, attempt }, 'warn')
    if (attempt > retries) throw new Error(`content_${reason}`)
    await new Promise(resolve => setTimeout(resolve, Math.min((o.backoffMs ?? 1_000) * 2 ** (attempt - 1), 15 * (o.backoffMs ?? 1_000)) * (0.5 + Math.random())))
  }
}

/** Why it will not work the next time either; null: it may. */
function failureOf(error: unknown): Extract<ChatMovesTakeResult, { state: 'failed' }>['failure'] | null {
  const code = (error as NodeJS.ErrnoException | null)?.code
  if (error instanceof NoRoomError || code === 'ENOSPC' || code === 'EDQUOT' || /No space left on device|Disk quota exceeded/i.test(error instanceof Error ? error.message : '')) return 'no_room'
  if (error instanceof NewerMoveError) return 'outdated'
  if (error instanceof PackFileError || error instanceof CannotTakeError) return 'damaged'
  if (error instanceof ContentGoneError) return 'failed'
  return null
}

/** For the log: a kind, never the words of an error, which can hold a path. */
export function reasonOf(error: unknown): string {
  if (error instanceof CannotTakeError) return error.code
  const code = (error as NodeJS.ErrnoException | null)?.code
  if (typeof code === 'string') return code.slice(0, 64)
  return error instanceof Error ? (/^content_[a-z0-9_]+$/.test(error.message) ? error.message : error.name).slice(0, 64) : 'error'
}

/** The person that platform-api asks for. */
function personOf(ctx: RequestContext): string {
  const sub = ctx.principal?.kind === 'platform' ? ctx.principal.actingFor?.sub : undefined
  if (!sub || !/^[0-9a-f-]{36}$/i.test(sub)) throw new CodedError('HANDLER_ERROR', 'A chat moves for a person; this call has none.', { reason: 'no_person' })
  return sub
}

export function registerChatMoveHandlers(server: RpcServer, moves: Pick<RunnerChatMoves, 'prepare' | 'take' | 'drop'> & { out: Pick<RunnerChatMovesOut, 'look' | 'give' | 'gone'> } | null): void {
  const there = () => {
    if (!moves) throw new Error('This workspace takes no chats.')
    return moves
  }
  server.handle(RPC_CHANNELS.chatMoves.PREPARE, (_ctx, args: unknown) => there().prepare(ChatMovesPrepareArgs.parse(args)))
  server.handle(RPC_CHANNELS.chatMoves.TAKE, (ctx, args: unknown) => there().take(ChatMovesTakeArgs.parse(args), personOf(ctx)))
  server.handle(RPC_CHANNELS.chatMoves.DROP, (_ctx, args: unknown) => there().drop(ChatMovesDropArgs.parse(args)))
  server.handle(RPC_CHANNELS.chatMoves.LOOK, (ctx, args: unknown) => (personOf(ctx), there().out.look(ChatMovesLookArgs.parse(args))))
  server.handle(RPC_CHANNELS.chatMoves.GIVE, (ctx, args: unknown) => (personOf(ctx), there().out.give(ChatMovesGiveArgs.parse(args))))
  server.handle(RPC_CHANNELS.chatMoves.GONE, (ctx, args: unknown) => (personOf(ctx), there().out.gone(ChatMovesGoneArgs.parse(args))))
}
