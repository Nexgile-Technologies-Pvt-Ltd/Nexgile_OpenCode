/**
 * What both ways of a chat between this computer and the cloud need (CLI-5, CLI-6): questions to Nexgile Cloud that are asked again
 * while nobody answers, what is written down of a move so that it goes on after the app was closed, and what a refusal means.
 */
import type { PlatformClient } from '@nexgile/platform-client'
import { PlatformApiError } from '@nexgile/platform-client/errors'
import { CHAT_MOVE_LIMITS, type ChatMoveFailure } from '@nexgile/platform-client/schemas/chat-moves'
import type { MoveProblem } from '@nexgile/shared/chat-moves/to-cloud'
import type { MoveSystem } from '@nexgile/shared/chat-moves/types'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CloudNotSignedInError, isCloudUnreachable } from '../cloud/cloud-account'
import { CloudOAuthError } from '../cloud/cloud-oauth'
import { ChatIsBusyError } from '../sessions/session-manager/moves'
import { FolderChangedError } from './folders'
import { CannotTakeError } from './git-apply'
import { MoveGitError } from './git-call'
import { NewerMoveError } from './manifest'
import { TooLargeError } from './pack-file'
import { FolderBlockedError, OpenQuestionsError } from './send'
import { NoRoomError } from './take'

export interface MovesAccount {
  /** Where this computer is signed in; null when it is not. */
  address(): string | null
  token(address: string): Promise<string>
  /** Null: the person has to sign in again. */
  organisations(address: string): Promise<Array<{ id: string; slug: string; name: string }> | null>
}

export interface MovesLog { info(message: string): void; warn(message: string): void }

export const PAUSES_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000]
/** How long it pauses without an answer before the person is asked to try. Not by the clock: a computer sleeps. */
const PATIENCE_MS = 30 * 60_000
export const PARTS_AT_ONCE = 3

/** A reason that the person reads. */
export class MoveStopped extends Error {
  constructor(readonly problem: MoveProblem, readonly canGoOn: boolean) {
    super(problem)
  }
}

export const FAILURES: Record<ChatMoveFailure, MoveProblem> = {
  no_room: 'no_room', outdated: 'workspace_outdated', damaged: 'failed', workspace: 'workspace_failed', failed: 'failed', too_large: 'too_large', folder: 'folder', no_chat: 'no_chat',
}

/** The page of a chat in the web app. */
export const chatAddress = (address: string, orgSlug: string, workspaceId: string, chatId: string): string =>
  `${address.replace(/\/+$/, '')}/o/${encodeURIComponent(orgSlug)}/agents/w/${encodeURIComponent(workspaceId)}?route=${encodeURIComponent(`allSessions/session/${chatId}`)}`

export function systemHere(): MoveSystem {
  return process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux'
}

export interface CloudLineOptions {
  account: MovesAccount
  clientName: string
  /** Nobody answers for this move at this moment, or somebody does again. */
  cutOff(id: string, isCutOff: boolean): void
  fetch?: typeof fetch
  /** Of the pauses, for tests. */
  timeScale?: number
}

export class CloudLine {
  constructor(private readonly o: CloudLineOptions) {}

  async pause(ms: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    await new Promise<void>((resolve, reject) => {
      const stop = () => {
        clearTimeout(timer)
        reject(signal.reason)
      }
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', stop)
        resolve()
      }, ms * (this.o.timeScale ?? 1))
      signal.addEventListener('abort', stop, { once: true })
    })
  }

  /** Refused when this computer is signed in elsewhere now. */
  async client(address: string): Promise<PlatformClient> {
    if (this.o.account.address() !== address) throw new CloudNotSignedInError()
    const { createPlatformClient } = await import('@nexgile/platform-client')
    return createPlatformClient({
      baseUrl: address.replace(/\/+$/, ''), auth: { type: 'token', token: () => this.o.account.token(address) }, clientName: this.o.clientName, timeoutMs: 60_000,
      ...(this.o.fetch ? { fetch: this.o.fetch } : {}),
    })
  }

  /** One question to the cloud, again and again while nobody answers. */
  async call<T>({ id, address }: { id: string; address: string }, signal: AbortSignal, ask: (client: PlatformClient) => Promise<T>): Promise<T> {
    let paused = 0
    try {
      for (let turn = 0; ; turn++) {
        signal.throwIfAborted()
        try {
          return await ask(await this.client(address))
        } catch (error) {
          signal.throwIfAborted()
          if (!isAgainLater(error)) throw error
          if (paused > PATIENCE_MS) throw new MoveStopped('unreachable', true)
          if (turn === 1) this.o.cutOff(id, true)
          const told = error instanceof PlatformApiError ? (error.retryAfterSeconds ?? 0) * 1_000 : 0
          const ms = Math.max(told, PAUSES_MS[Math.min(turn, PAUSES_MS.length - 1)]!)
          paused += ms
          await this.pause(ms, signal)
        }
      }
    } finally {
      this.o.cutOff(id, false)
    }
  }
}

/** What is written down of moves: a record (`<id>.json`) and the packed file (`<id>.move`), which only their owner can read. */
export class KeptMoves<Kept extends { version: 1; id: string }> {
  private readonly writing = new Map<string, Promise<void>>()

  constructor(readonly folder: string, private readonly log: MovesLog) {}

  pathOf(id: string, kind: 'json' | 'move'): string {
    return join(this.folder, `${id}.${kind}`)
  }

  /** Every record that can be read. Files without one are thrown away. */
  async load(): Promise<Kept[]> {
    const names = await readdir(this.folder).catch(() => [])
    const found: Kept[] = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      try {
        const move = JSON.parse(await readFile(join(this.folder, name), 'utf8')) as Kept
        if (move.version === 1 && `${move.id}.json` === name) found.push(move)
      } catch (error) {
        this.log.warn(`[chat-move] ${name} can not be read: ${error instanceof Error ? error.name : 'error'}`)
      }
    }
    for (const name of names) if (name.endsWith('.move') && !found.some(move => `${move.id}.move` === name)) await rm(join(this.folder, name), { force: true })
    return found
  }

  async write(move: Kept): Promise<void> {
    await this.inTurn(move.id, async () => {
      await mkdir(this.folder, { recursive: true, mode: 0o700 })
      const path = this.pathOf(move.id, 'json')
      await writeFile(`${path}.tmp`, JSON.stringify(move), { mode: 0o600 })
      await rename(`${path}.tmp`, path)
    })
  }

  async remove({ id }: Pick<Kept, 'id'>): Promise<void> {
    await this.inTurn(id, async () => {
      await Promise.all([rm(this.pathOf(id, 'json'), { force: true }), rm(this.pathOf(id, 'move'), { force: true })])
    })
  }

  /** What is written and removed of one move happens one after the other: somebody presses "Try again" while its failure is written down. */
  private async inTurn(id: string, work: () => Promise<void>): Promise<void> {
    const mine = (this.writing.get(id) ?? Promise.resolve()).catch(() => {}).then(work)
    this.writing.set(id, mine)
    try {
      await mine
    } finally {
      if (this.writing.get(id) === mine) this.writing.delete(id)
    }
  }
}

/** Nobody answered, or nobody could at this moment. A limit that names its reason is told to the person instead. */
export function isAgainLater(error: unknown): boolean {
  if (error instanceof CloudNotSignedInError) return false
  if (error instanceof CloudOAuthError) return (error.status ?? 500) >= 500
  // The sign-in is renewed without this client
  if (!(error instanceof PlatformApiError)) return isCloudUnreachable(error)
  if (error.status === 0) return error.code === 'network' || error.code === 'timeout'
  if (error.reason === 'too_many_under_way' || error.reason === 'hourly') return false
  // A part that was damaged on the way is sent again
  return error.status >= 500 || error.status === 429 || error.code === 'checksum_mismatch'
}

const codeOf = (error: unknown): string => (error as { code?: string } | null)?.code ?? ''

export const isNoRoomHere = (error: unknown): boolean =>
  error instanceof NoRoomError || ['ENOSPC', 'EDQUOT'].includes(codeOf(error)) || (error instanceof MoveGitError && /No space left on device|Disk quota exceeded|not enough space on the disk/i.test(error.message))

/** What stopped a move, as the person reads it. `canGoOn`: trying again can help. */
export function stoppedBy(error: unknown): { problem: MoveProblem; canGoOn: boolean } {
  if (error instanceof MoveStopped) return error
  if (error instanceof CloudNotSignedInError) return { problem: 'needs_sign_in', canGoOn: true }
  if (error instanceof ChatIsBusyError) return { problem: 'busy', canGoOn: true }
  if (isNoRoomHere(error)) return { problem: 'no_room_here', canGoOn: true }
  if (['EACCES', 'EPERM', 'EROFS'].includes(codeOf(error))) return { problem: 'no_access', canGoOn: true }
  if (error instanceof NewerMoveError) return { problem: 'app_outdated', canGoOn: true }
  if (error instanceof CannotTakeError && (error.code === 'not_clean' || error.code === 'in_the_way')) return { problem: error.code === 'not_clean' ? 'folder_changed' : 'in_the_way', canGoOn: true }
  if (error instanceof OpenQuestionsError) return { problem: 'new_key', canGoOn: false }
  if (error instanceof TooLargeError || (error instanceof FolderBlockedError && (error.why === 'too_large' || error.why === 'too_many_files'))) return { problem: 'too_large', canGoOn: false }
  if (error instanceof FolderBlockedError || error instanceof FolderChangedError || error instanceof MoveGitError) return { problem: 'folder', canGoOn: true }
  if (error instanceof PlatformApiError) {
    if (error.status === 401 || error.code === 'unauthenticated') return { problem: 'needs_sign_in', canGoOn: true }
    if (error.code === 'feature_disabled') return { problem: 'off', canGoOn: true }
    if (error.status === 429) return { problem: 'too_many', canGoOn: true }
    if (error.reason === 'workspace_outdated') return { problem: 'workspace_outdated', canGoOn: true }
    if (error.reason === 'workspace_unavailable') return { problem: 'workspace_failed', canGoOn: true }
    if (error.reason === 'no_chat') return { problem: 'no_chat', canGoOn: false }
    if (error.status === 403 || error.status === 404) return { problem: 'no_workspace', canGoOn: false }
    if (error.status === 0) return { problem: 'unreachable', canGoOn: true }
  } else if (error instanceof CloudOAuthError) return { problem: 'unreachable', canGoOn: true }
  return { problem: 'failed', canGoOn: true }
}

/** One line for the log: a kind, never the words of an error, which can hold a path. */
export const kindOf = (error: unknown): string => (error instanceof PlatformApiError ? `HTTP ${error.status} ${error.reason ?? error.code}` : error instanceof Error ? error.name : 'error')

export const partLength = (bytes: number, part: number, parts: number): number => (part < parts ? CHAT_MOVE_LIMITS.partBytes : bytes - (parts - 1) * CHAT_MOVE_LIMITS.partBytes)

/** Does `work` for each part, a few at a time. One that fails stops the others. */
export async function eachPart(parts: readonly number[], signal: AbortSignal, work: (part: number, signal: AbortSignal) => Promise<void>): Promise<void> {
  const left = [...parts]
  const together = new AbortController()
  const both = AbortSignal.any([signal, together.signal])
  try {
    await Promise.all(Array.from({ length: Math.min(PARTS_AT_ONCE, left.length) }, async () => {
      for (let part = left.shift(); part !== undefined; part = left.shift()) await work(part, both)
    }))
  } catch (error) {
    together.abort()
    throw error
  }
}
