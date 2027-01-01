/**
 * The workspace's side of a chat that a person brings to their computer (CLI-6, docs/cloud/move-a-chat.md). platform-api's `chat-moves`
 * service asks for them:
 *
 * - `chatMoves:look`: what the chat holds and which commits it builds on, so that the computer can say which ones it has;
 * - `chatMoves:give`: the file is made with the code that the desktop app uses for the other way
 *   (`@nexgile/server-core/chat-moves/send`) and stored at platform-api in parts. It answers at once how far that is, and asked again
 *   for the same move it does nothing twice. An agent that works in the chat ends its step first, or stops now when the person says so;
 * - `chatMoves:gone`: the chat is on the computer, and the one here says so. It stays, and works on.
 *
 * What goes where is written down before the file is stored (`chat-moves-out`): should nobody say that the chat arrived, the chat that comes
 * back from the computer proves it, and then it is written into the one here (`arrivedWith`).
 *
 * Every key goes along: the person reads and changes all of it here already. Ignored files stay here, `.env` too. Logs carry ids, sizes and
 * reasons, never a name, a path or an address.
 */
import { createHash } from 'node:crypto'
import { mkdir, open, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  RunnerChatMoveBeginResponse, TRANSFER_CONTENT_TYPE,
  type ChatMovesGiveArgs, type ChatMovesGiveResult, type ChatMovesGoneArgs, type ChatMovesGoneResult, type ChatMovesLookArgs, type ChatMovesLookResult,
} from '@nexgile/platform-client/internal'
import { FolderChangedError } from '@nexgile/server-core/chat-moves/folders'
import { MoveGitError } from '@nexgile/server-core/chat-moves/git-call'
import { TooLargeError } from '@nexgile/server-core/chat-moves/pack-file'
import { FolderBlockedError, lookAndAsk, packMove } from '@nexgile/server-core/chat-moves/send'
import { NoRoomError } from '@nexgile/server-core/chat-moves/take'
import { atomicWriteJson } from './atomic-json.ts'
import { askPlatform, assertOn, engineOf, reasonOf, type RunnerChatMovesOptions } from './chat-moves.ts'
import { logEvent } from './log.ts'

/** What is written down of a chat that leaves. Thrown away when it arrived, or after this time. */
interface Leaving { moveId: string; chatId: string; lastMessageId: string | null }
const LEAVING_KEPT_MS = 90 * 86_400_000

interface Giving {
  chatId: string
  state: 'ending_step' | 'packing' | 'stored'
  stop: ChatMovesGiveArgs['stop']
  failure: Extract<ChatMovesGiveResult, { state: 'failed' }>['failure'] | null
  abort: AbortController
  done: Promise<void>
}

const PARTS_AT_ONCE = 3
/** A line that is away for a minute is waited for. */
const RETRIES = 9
const STEP_POLL_MS = 500

export class RunnerChatMovesOut {
  private readonly folder: string
  private readonly giving = new Map<string, Giving>()
  private readonly looking = new Map<string, Promise<ChatMovesLookResult>>()

  constructor(private readonly o: RunnerChatMovesOptions) {
    this.folder = join(o.configDir, 'chat-moves-out')
  }

  async look({ chatId }: ChatMovesLookArgs): Promise<ChatMovesLookResult> {
    assertOn()
    this.o.used()
    // Asked again while a large folder is read: it is read once
    const now = this.looking.get(chatId) ?? this.lookNow(chatId).finally(() => this.looking.delete(chatId))
    this.looking.set(chatId, now)
    return now
  }

  private async lookNow(chatId: string): Promise<ChatMovesLookResult> {
    const engine = engineOf(this.o)
    await engine.waitForSessionsLoaded()
    const chat = await engine.chatToMove(chatId, this.workspaceId(), { isLook: true })
    if (!chat) return { look: null }
    const { look: { keys: _, hiddenInChat: _hidden, notSearched: _searched, lacks: _lacks, ...look }, asks } = await lookAndAsk(chat, undefined, { keys: false })
    return { look: { ...look, asks, moves: chat.moves.filter(move => move.cameAs === undefined).map(({ id, lastMessageId }) => ({ id, lastMessageId })), isWorking: chat.isWorking } }
  }

  async give(args: ChatMovesGiveArgs): Promise<ChatMovesGiveResult> {
    assertOn()
    this.o.used()
    const { moveId, chatId, stop } = args
    let work = this.giving.get(moveId)
    if (!work) {
      work = { chatId, state: 'packing', stop, failure: null, abort: new AbortController(), done: Promise.resolve() }
      this.giving.set(moveId, work)
      work.done = this.make(args, work)
      // A small chat, or one that is gone: the answer is there in a moment
      await Promise.race([work.done, new Promise(resolve => setTimeout(resolve, 1_500))])
    } else if (stop === 'now') work.stop = 'now'
    if (work.failure) {
      // Its file is taken away first: asked again at once, the new try would lose its own to that
      await work.done
      // Told once: whoever asks after that wants it tried again
      this.giving.delete(moveId)
      return { state: 'failed', failure: work.failure }
    }
    return { state: work.state }
  }

  /** The chat is on the computer. */
  async gone({ moveId, chatId }: ChatMovesGoneArgs): Promise<ChatMovesGoneResult> {
    await engineOf(this.o).waitForSessionsLoaded()
    this.giving.delete(moveId)
    const leaving = await this.leaving(moveId)
    if (!leaving) return { isTold: false }
    await this.mark(leaving, chatId)
    await rm(this.pathOf(moveId), { force: true })
    return { isTold: true }
  }

  /** A chat that comes from a computer names the moves that brought it there. */
  async arrivedWith(moveIds: readonly string[]): Promise<void> {
    const there = new Set(await readdir(this.folder).catch(() => []))
    for (const moveId of moveIds) {
      if (!there.has(`${moveId}.json`)) continue
      const leaving = await this.leaving(moveId)
      if (leaving) await this.mark(leaving)
      await rm(this.pathOf(moveId), { force: true })
    }
  }

  /** The person stopped it. False: nothing goes out under this number. */
  async drop(moveId: string): Promise<boolean> {
    const work = this.giving.get(moveId)
    const leaving = await this.leaving(moveId)
    if (!work && !leaving) return false
    this.giving.delete(moveId)
    work?.abort.abort()
    await work?.done
    await rm(this.pathOf(moveId), { force: true })
    return true
  }

  /** It is on the disk when this ends: the record of the move goes after it. */
  private mark({ moveId, chatId, lastMessageId }: Leaving, there?: string): Promise<void> {
    return engineOf(this.o).markChatMoved(chatId, moveId, { id: moveId, way: 'out', at: Date.now(), lastMessageId, other: { side: 'computer', ...(there ? { chatId: there } : {}) } })
  }

  private pathOf(moveId: string, kind: 'json' | 'move' = 'json'): string {
    return join(this.folder, `${moveId}.${kind}`)
  }

  private async leaving(moveId: string): Promise<Leaving | null> {
    try {
      return JSON.parse(await readFile(this.pathOf(moveId), 'utf8')) as Leaving
    } catch {
      return null
    }
  }

  private workspaceId(): string {
    return this.o.workspace()?.id ?? ''
  }

  private async make(args: ChatMovesGiveArgs, work: Giving): Promise<void> {
    const { moveId, chatId } = args
    const started = performance.now()
    const engine = engineOf(this.o)
    const path = this.pathOf(moveId, 'move')
    const { signal } = work.abort
    try {
      await engine.waitForSessionsLoaded()
      await mkdir(this.folder, { recursive: true, mode: 0o700 })
      await this.tidy()
      while (!(await engine.endStep(chatId, work.stop))) {
        work.state = 'ending_step'
        this.o.used()
        await new Promise(resolve => setTimeout(resolve, STEP_POLL_MS * ((this.o.backoffMs ?? 1_000) / 1_000)))
        signal.throwIfAborted()
      }
      work.state = 'packing'
      const chat = await engine.chatToMove(chatId, this.workspaceId())
      if (!chat) {
        work.failure = 'no_chat'
        return
      }
      if (this.o.diskFull()) throw new NoRoomError(0, 0)
      await rm(path, { force: true })
      const { bytes, pack } = await packMove(chat, {
        id: moveId, path, from: { side: 'cloud', system: 'linux' }, answers: 'send', signal,
        // The folders may be others than the ones that the computer was asked about: only what belongs to this one counts
        ask: async folders => folders.map((folder, i) => folder.commits.filter(sha => args.has[i]?.includes(sha))),
      })
      // Before the platform has the file: from then on it can arrive without a word to this workspace
      atomicWriteJson(this.pathOf(moveId), { moveId, chatId, lastMessageId: pack.chat.lastMessageId } satisfies Leaving)
      await this.store(moveId, path, bytes, signal)
      work.state = 'stored'
      logEvent('runner.chat_given', { moveId, bytes, ms: Math.round(performance.now() - started) })
    } catch (error) {
      if (!signal.aborted) {
        work.failure = failureOf(error)
        logEvent('runner.chat_given', { moveId, result: work.failure, reason: reasonOf(error), ms: Math.round(performance.now() - started) }, 'warn')
      }
      await rm(this.pathOf(moveId), { force: true }).catch(() => {})
    } finally {
      await rm(path, { force: true }).catch(() => {})
      if (signal.aborted) await engine.endStep(chatId, null).catch(() => {})
    }
  }

  private async store(moveId: string, path: string, sizeBytes: number, signal: AbortSignal): Promise<void> {
    const json = { 'content-type': 'application/json' }
    const options = { retries: RETRIES, signal }
    const { partBytes, parts } = await askPlatform(this.o, 'POST', `${moveId}/begin`, { headers: json, body: JSON.stringify({ sizeBytes }) }, async response => RunnerChatMoveBeginResponse.parse(await response.json()), options)
    const together = new AbortController()
    const both = AbortSignal.any([signal, together.signal])
    const file = await open(path)
    try {
      let next = 1
      await Promise.all(Array.from({ length: Math.min(PARTS_AT_ONCE, parts) }, async () => {
        for (let part = next++; part <= parts; part = next++) {
          const bytes = new Uint8Array(Math.min(partBytes, sizeBytes - (part - 1) * partBytes))
          await file.read(bytes, 0, bytes.length, (part - 1) * partBytes)
          const sha256 = createHash('sha256').update(bytes).digest('hex')
          await askPlatform(this.o, 'PUT', `${moveId}/parts/${part}?sha256=${sha256}`, { headers: { 'content-type': TRANSFER_CONTENT_TYPE }, body: bytes }, response => response.json(), { retries: RETRIES, signal: both })
          this.o.used()
        }
      }))
    } catch (error) {
      together.abort()
      throw error
    } finally {
      await file.close()
    }
    await askPlatform(this.o, 'POST', `${moveId}/finish`, { headers: json }, response => response.json(), options)
  }

  /** Files that a runner left which ended in the middle, and notes that nobody asked for in a long time. */
  private async tidy(): Promise<void> {
    for (const name of await readdir(this.folder).catch(() => [])) {
      const path = join(this.folder, name)
      const id = name.replace(/\.(json|move)$/, '')
      const isOver = name.endsWith('.move') ? !this.giving.has(id) : ((await stat(path).catch(() => null))?.mtimeMs ?? Infinity) < Date.now() - LEAVING_KEPT_MS
      if (isOver) await rm(path, { recursive: true, force: true })
    }
  }
}

function failureOf(error: unknown): NonNullable<Giving['failure']> {
  const code = (error as NodeJS.ErrnoException | null)?.code
  if (error instanceof NoRoomError || code === 'ENOSPC' || code === 'EDQUOT') return 'no_room'
  if (error instanceof TooLargeError || (error instanceof FolderBlockedError && (error.why === 'too_large' || error.why === 'too_many_files'))) return 'too_large'
  if (error instanceof FolderBlockedError || error instanceof FolderChangedError || error instanceof MoveGitError) return 'folder'
  return 'failed'
}
