/**
 * SHW-4, the runner's half: the platform has a copy of each chat that is shared alone, so that its readers wake nothing
 * (docs/cloud/share-a-chat.md, `packages/platform-client/src/internal/shared-chats.ts`), and what they write there comes into the chat.
 *
 * What the copy should be is made anew each time (`@nexgile/server-core/shared-chats/entries`: masked, and without what is left out) and compared with
 * what the platform took: a moment after something happened, and every 30 seconds in any case. The platform is asked what it has whenever that is not
 * known: at the start, after a call without an answer, and when it says that its copy is another one. So nothing is lost or there twice when a call or
 * this process is. A message of a reader is looked for in the chat before it is sent there, by its number.
 *
 * A file goes after the message that shows it, which says that it is coming. Logs carry numbers and reasons only.
 */
import {
  RunnerSharedChatCopy, RunnerSharedChatFileTaken, RunnerSharedChats, type RunnerSharedChat, type RunnerSharedChatTell, RunnerSharedChatTold, SHARED_CHAT_PER_CALL, SHARED_CHAT_TELL_BYTES,
  SHARED_CHATS_ROUTE, SharedChatGone, type SharedChatLooked, type SharedChatRunnerAnswer, type SharedChatTaken, type SharedChatWords, SharedChatWordsKnown, TRANSFER_CONTENT_TYPE, TRANSFER_PART_TIMEOUT_SECONDS,
} from '@nexgile/platform-client/internal'
import type { SharedChatEntry, SharedChatHides, SharedChatLook } from '@nexgile/platform-client'
import { CodedError } from '@nexgile/shared/protocol'
import { isFeatureDisabled, onDisabledFeaturesChanged } from '../disabled-features.ts'
import { logEvent } from '../log.ts'
import { errorCode, INTERNAL_RUNNER_PREFIX, PlatformApiError, type PlatformApi } from '../platform-api.ts'

export const SHARED_CHATS_FEATURE = 'cloud.shared_chats'

const AFTER_CHANGE_MS = 300
const EVERY_MS = 30_000
/** The organisation's rules are not known yet, or their worker is busy. */
const NOT_LOOKED_MS = 5_000
/** After a call that failed: twice as long each time. */
const AGAIN_MS = 3_000
const AGAIN_MAX_MS = 60_000
/** A platform that does not know the routes yet. */
const OLD_PLATFORM_MS = 60 * 60_000
/** What was looked at for a preview is kept so long, for the next one and for the copy. */
const LOOKED_KEPT_MS = 10 * 60_000
/** Room for the rest of a call beside its entries. */
const CHANGES_BYTES = SHARED_CHAT_TELL_BYTES - 64 * 1024

interface Reader { id: string; name: string; mayChange: boolean }

/** The parts of `@nexgile/server-core/shared-chats`, by their shape: platform-api's test of the two together does not read the sessions' code. */
export interface ChatsHere<Chat> {
  chat(workspaceId: string, chatId: string): Promise<Chat | null>
  say(workspaceId: string, chatId: string, words: { id: string; text: string; from: Reader }): Promise<'taken' | 'gone'>
  answer(workspaceId: string, chatId: string, askId: string, answer: { text: string } | { choices: string[][] }, by: Reader): Promise<'taken' | 'over'>
}
interface FileToSend { key: string; path: string; size: number }
interface Made { entry: SharedChatEntry; digest: string; files: readonly FileToSend[] }
export interface Copier<Chat> {
  copy(chat: Chat, hides: SharedChatHides): Promise<{ title: string; now: RunnerSharedChatTell['now']; entries: Made[] }>
  preview(chat: Chat, hides: SharedChatHides): Promise<SharedChatLook>
  forget(chatId: string): void
}

export interface SharedChatTellerOptions<Chat> {
  api: PlatformApi
  /** The runner's session token now. */
  token: () => string
  workspace: () => { id: string } | null
  /** Null while the chats are not known yet. */
  chats: () => ChatsHere<Chat> | null
  copier: Copier<Chat>
  /** The digest of an entry whose files are not there yet. */
  digest: (entry: SharedChatEntry) => string
  /** The pages of the chat's creations. */
  creations?: { forget(chatId: string): void }
  readFile: (path: string) => Blob
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  timeScale?: number
  now?: () => number
}

/** What the platform has of one shared chat. */
interface Told {
  n: number
  entries: Array<{ id: string; digest: string }>
  files: Set<string>
  /** The title and what the chat does, as the platform took them last. */
  now: string | null
}
interface Share extends RunnerSharedChat {
  told: Told | null
  /** Files that the platform does not take, and why. */
  refused: Map<string, 'no_room' | 'gone'>
}

const isPassing = (status: number | null) => status === null || status >= 500 || status === 401 || status === 408 || status === 425 || status === 429

export class SharedChatTeller<Chat> {
  private readonly scale: number
  private readonly now: () => number
  private timer: ReturnType<typeof setTimeout> | undefined
  private dueAt = Infinity
  private round: Promise<void> | null = null
  private isStarted = false
  private hinted = false
  private failures = 0
  private listDue = true
  private listAt = -Infinity
  private readonly shares = new Map<string, Share>()
  /** Chats that somebody had a look at, and when. */
  private readonly looked = new Map<string, number>()
  private readonly saying = new Map<string, Promise<'taken' | 'gone'>>()
  private readonly stopping = new AbortController()
  private uploads: Promise<void> | null = null
  private readonly toUpload = new Map<string, { share: Share; file: FileToSend }>()
  private readonly stopListening: () => void

  constructor(private readonly o: SharedChatTellerOptions<Chat>) {
    this.scale = o.timeScale ?? 1
    this.now = o.now ?? Date.now
    let isOff = isFeatureDisabled(SHARED_CHATS_FEATURE)
    this.stopListening = onDisabledFeaturesChanged(() => {
      const before = isOff
      isOff = isFeatureDisabled(SHARED_CHATS_FEATURE)
      if (isOff && !before) for (const id of [...this.shares.keys()]) this.drop(id)
      if (!isOff && before) this.follow()
    })
  }

  start(): void {
    this.isStarted = true
    this.wait(0)
  }

  /** Something happened in a chat or a thread. */
  hint(): void {
    if (this.shares.size === 0) return
    this.hinted = true
    if (this.failures === 0) this.wait(AFTER_CHANGE_MS)
  }

  /** What is shared has changed. */
  follow(): void {
    this.listDue = true
    this.hinted = true
    this.failures = 0
    this.wait(0)
  }

  /** Sends what differs now, and waits until the platform took it or did not answer. */
  async tell(): Promise<void> {
    await this.round
    await this.begin()
  }

  stop(): void {
    this.isStarted = false
    clearTimeout(this.timer)
    this.stopping.abort()
    this.stopListening()
  }

  /** What would leave the workspace. */
  async look(chatId: string, hides: SharedChatHides): Promise<SharedChatLooked> {
    const here = this.hereOrStarting()
    if (!here) return { result: 'starting' }
    const chat = await here.chats.chat(here.workspaceId, chatId)
    if (!chat) return { result: 'gone' }
    this.looked.set(chatId, this.now())
    try {
      return { result: 'seen', look: await this.o.copier.preview(chat, hides) }
    } catch (error) {
      if (isNotLooked(error)) return { result: 'starting' }
      throw error
    }
  }

  /** Resolves once the message is kept in the chat. Two calls with the same one are one. */
  async say(words: SharedChatWords): Promise<SharedChatTaken> {
    const { workspaceId, chats } = this.here()
    let saying = this.saying.get(words.id)
    if (!saying) {
      const { id, chatId, text, from, mayChange } = words
      saying = chats.say(workspaceId, chatId, { id, text, from: { ...from, mayChange } }).finally(() => { this.saying.delete(id) })
      this.saying.set(id, saying)
    }
    const result = await saying
    logEvent('runner.shared_chat_said', { result })
    if (result === 'gone') this.follow()
    else this.hint()
    return { result }
  }

  /** Only what its readers see as a question now, with the choices that they see, is answered. */
  async answer({ chatId, askId, answer, from, mayChange }: SharedChatRunnerAnswer): Promise<{ result: 'taken' | 'over' }> {
    const { workspaceId, chats } = this.here()
    if (!this.ofChat(chatId)) await this.list()
    const share = this.ofChat(chatId)
    const chat = share && (await chats.chat(workspaceId, chatId))
    const ask = chat && (await this.o.copier.copy(chat, share.hides)).now.ask
    const isAsked = ask?.kind === 'question' && ask.id === askId
    const result = isAsked ? await chats.answer(workspaceId, chatId, askId, answer, { ...from, mayChange }) : 'over'
    logEvent('runner.shared_chat_answered', { result, with: 'text' in answer ? 'words' : 'choice' })
    this.hint()
    return { result }
  }

  private hereOrStarting(): { workspaceId: string; chats: ChatsHere<Chat> } | null {
    if (isFeatureDisabled(SHARED_CHATS_FEATURE)) throw new CodedError('NOT_OFFERED_IN_CLOUD', 'Sharing one chat is switched off.')
    const [workspace, chats] = [this.o.workspace(), this.o.chats()]
    return workspace && chats ? { workspaceId: workspace.id, chats } : null
  }

  private here(): { workspaceId: string; chats: ChatsHere<Chat> } {
    const here = this.hereOrStarting()
    if (!here) throw new CodedError('HANDLER_ERROR', 'The workspace is still starting.')
    return here
  }

  private ofChat(chatId: string): Share | undefined {
    return [...this.shares.values()].find(share => share.chatId === chatId)
  }

  // ── when ──────────────────────────────────────────────────────────────────

  private wait(ms: number): void {
    if (!this.isStarted || this.round) return
    const at = this.now() + ms * this.scale
    if (at >= this.dueAt) return
    clearTimeout(this.timer)
    this.dueAt = at
    this.timer = setTimeout(() => void this.begin(), ms * this.scale)
    this.timer.unref?.()
  }

  private begin(): Promise<void> {
    if (this.round) return this.round
    clearTimeout(this.timer)
    this.dueAt = Infinity
    this.hinted = false
    this.round = this.run().then(next => {
      this.round = null
      this.wait(this.hinted && this.failures === 0 ? Math.min(next, this.listDue ? 0 : AFTER_CHANGE_MS) : next)
    })
    return this.round
  }

  /** How long until the next one. */
  private async run(): Promise<number> {
    const [workspace, chats] = [this.o.workspace(), this.o.chats()]
    if (!workspace || !chats || isFeatureDisabled(SHARED_CHATS_FEATURE)) return EVERY_MS
    let next = EVERY_MS
    try {
      if (this.listDue || this.now() - this.listAt >= EVERY_MS * this.scale * 0.9) await this.list()
      for (const share of [...this.shares.values()]) {
        try {
          await this.bring(workspace.id, chats, share)
        } catch (error) {
          if (!isNotLooked(error)) throw error
          next = NOT_LOOKED_MS
        }
      }
      this.failures = 0
      return next
    } catch (error) {
      const status = error instanceof PlatformApiError ? error.status : undefined
      // createPlatformApi logged a call that failed
      if (status === undefined) logEvent('runner.shared_chats', { result: 'not_read', reason: error instanceof Error ? error.name : 'unknown' }, 'warn')
      this.failures++
      this.listDue = true
      return status === 404 && this.listAt === -Infinity ? OLD_PLATFORM_MS : Math.min(AGAIN_MAX_MS, AGAIN_MS * 2 ** (this.failures - 1))
    }
  }

  // ── what is shared ────────────────────────────────────────────────────────

  private async list(): Promise<void> {
    this.listDue = false
    const list = await this.askList()
    this.listAt = this.now()
    const isThere = new Set(list.chats.map(({ id }) => id))
    for (const id of [...this.shares.keys()]) if (!isThere.has(id)) this.drop(id)
    for (const one of list.chats) {
      const known = this.shares.get(one.id)
      if (known) Object.assign(known, one)
      else this.shares.set(one.id, { ...one, told: null, refused: new Map() })
    }
    for (const [chatId, at] of this.looked) {
      if (this.now() - at < LOOKED_KEPT_MS * this.scale) continue
      this.looked.delete(chatId)
      if (!this.ofChat(chatId)) this.forget(chatId)
    }
    // What readers wrote while the workspace slept, or while a chat could not take it
    for (const words of list.words) void this.bringWords(words)
  }

  private askList(): Promise<RunnerSharedChats> {
    return this.o.api.call({ method: 'GET', route: SHARED_CHATS_ROUTE, token: this.o.token(), schema: RunnerSharedChats })
  }

  private async bringWords(words: SharedChatWords): Promise<void> {
    if (this.saying.has(words.id)) return
    try {
      const said: SharedChatTaken = await this.say(words)
      await this.o.api.call({ method: 'POST', route: `${SHARED_CHATS_ROUTE}/words/${words.id}/taken`, token: this.o.token(), body: said, schema: SharedChatWordsKnown })
    } catch (error) {
      // It is on the next list again
      if (!(error instanceof PlatformApiError)) logEvent('runner.shared_chat_said', { result: 'waits', reason: error instanceof Error ? error.name : 'unknown' }, 'warn')
    }
  }

  private drop(id: string): void {
    const share = this.shares.get(id)
    this.shares.delete(id)
    for (const [key, { share: of }] of this.toUpload) if (of.id === id) this.toUpload.delete(key)
    if (share && !this.looked.has(share.chatId)) this.forget(share.chatId)
  }

  private forget(chatId: string): void {
    this.o.copier.forget(chatId)
    this.o.creations?.forget(chatId)
  }

  // ── the copy ──────────────────────────────────────────────────────────────

  private async bring(workspaceId: string, chats: ChatsHere<Chat>, share: Share): Promise<void> {
    const chat = await chats.chat(workspaceId, share.chatId)
    if (!chat) {
      await this.o.api.call({ method: 'POST', route: `${SHARED_CHATS_ROUTE}/${share.id}/gone`, token: this.o.token(), body: {}, schema: SharedChatGone })
      return this.drop(share.id)
    }
    const { revision } = share
    const made = await this.o.copier.copy(chat, share.hides)
    // What is left out changed while it was made: this one is not the copy any more
    if (share.revision !== revision || !this.shares.has(share.id)) return this.hint()
    for (let tries = 0; tries < 3; tries++) {
      try {
        if (await this.bringOnce(share, made)) return
      } catch (error) {
        // Nobody knows whether it arrived
        share.told = null
        if (!(error instanceof PlatformApiError) || error.status !== 404 || !(await this.isOver(share))) throw error
        return
      }
      share.told = null
      // Somebody left something out meanwhile: the list says what
      if (tries === 0) {
        this.listDue = true
        this.hinted = true
        await this.refresh(share)
        if (share.revision !== revision) return
      }
    }
    throw new Error('The platform asks for the whole chat again and again')
  }

  /** A 404 of one chat: it is not shared any more. Of the list: this platform knows none. */
  private async isOver(share: Share): Promise<boolean> {
    await this.refresh(share)
    return !this.shares.has(share.id)
  }

  private async refresh(share: Share): Promise<void> {
    const { chats } = await this.askList()
    const now = chats.find(({ id }) => id === share.id)
    if (now) Object.assign(share, now)
    else this.drop(share.id)
  }

  /** False: the platform's copy is not the one that is known here. */
  private async bringOnce(share: Share, made: { title: string; now: RunnerSharedChatTell['now']; entries: Made[] }): Promise<boolean> {
    if (!share.told) {
      const { n, entries, files } = await this.o.api.call({ method: 'GET', route: `${SHARED_CHATS_ROUTE}/${share.id}`, token: this.o.token(), schema: RunnerSharedChatCopy })
      share.told = { n, entries, files: new Set(files), now: null }
    }
    const { told } = share
    const missing = new Map<string, FileToSend>()
    const wanted = made.entries.map(one => this.asFarAsThere(share, told, one, missing))
    const changes = wanted.flatMap(({ entry, digest }, place) => {
      const known = told.entries[place]
      return known?.digest === digest && known.id === entry.id ? [] : [{ place, digest, entry }]
    })
    const nowText = JSON.stringify([made.title, made.now])
    let isLast = changes.length === 0 && told.entries.length === wanted.length && told.now === nowText
    while (!isLast) {
      const some = takeFitting(changes)
      isLast = changes.length === 0
      const total = isLast ? wanted.length : Math.min(wanted.length, Math.max(told.entries.length, (some.at(-1)?.place ?? -1) + 1))
      const body: RunnerSharedChatTell = { after: told.n, revision: share.revision, title: made.title, total, now: made.now, changes: some }
      const { result, n } = await this.o.api.call({ method: 'POST', route: `${SHARED_CHATS_ROUTE}/${share.id}`, token: this.o.token(), body, schema: RunnerSharedChatTold })
      if (result === 'again') return false
      told.n = n
      told.entries.length = Math.min(told.entries.length, total)
      for (const { place, digest, entry } of some) told.entries[place] = { id: entry.id, digest }
      if (isLast) told.now = nowText
    }
    // One that arrived while the entries were told is there
    const toSend = [...missing.values()].filter(({ key }) => !told.files.has(key) && !share.refused.has(key))
    for (const file of toSend) this.toUpload.set(`${share.id}/${file.key}`, { share, file })
    if (toSend.length > 0) this.upload()
    return true
  }

  /** The entry with the files that the platform has; the others are coming. */
  private asFarAsThere(share: Share, told: Told, made: Made, missing: Map<string, FileToSend>): { entry: SharedChatEntry; digest: string } {
    const { entry, files } = made
    if (files.length === 0 || files.every(({ key }) => told.files.has(key))) return made
    const next: SharedChatEntry = {
      ...entry,
      files: entry.files?.map(file => {
        if (file.key === null || told.files.has(file.key)) return file
        const why = share.refused.get(file.key)
        const here = files.find(({ key }) => key === file.key)
        if (!why && here) missing.set(here.key, here)
        return { ...file, key: null, why: why ?? 'coming' }
      }),
    }
    return { entry: next, digest: this.o.digest(next) }
  }

  // ── files ─────────────────────────────────────────────────────────────────

  /** One after another, beside the messages, which wait for none of them. */
  private upload(): void {
    this.uploads ??= (async () => {
      for (let failures = 0; this.toUpload.size > 0 && !this.stopping.signal.aborted;) {
        const [key, { share, file }] = this.toUpload.entries().next().value!
        const result = await this.put(share.id, file)
        if (result === 'later') {
          await new Promise<void>(resolve => { setTimeout(resolve, Math.min(AGAIN_MAX_MS, AGAIN_MS * 2 ** failures++) * this.scale).unref?.() })
          continue
        }
        failures = 0
        this.toUpload.delete(key)
        if (result === 'taken') share.told?.files.add(file.key)
        else share.refused.set(file.key, result)
        this.hint()
      }
    })().finally(() => {
      this.uploads = null
      if (this.toUpload.size > 0 && !this.stopping.signal.aborted) this.upload()
    })
  }

  private async put(shareId: string, { key, path, size }: FileToSend): Promise<'taken' | 'no_room' | 'gone' | 'later'> {
    const started = performance.now()
    let response: Response
    try {
      const file = this.o.readFile(path)
      response = await (this.o.fetch ?? fetch)(`${this.o.api.baseUrl}${INTERNAL_RUNNER_PREFIX}${SHARED_CHATS_ROUTE}/${shareId}/files/${key}`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${this.o.token()}`, accept: 'application/json', 'content-type': TRANSFER_CONTENT_TYPE },
        body: file,
        signal: AbortSignal.any([AbortSignal.timeout(TRANSFER_PART_TIMEOUT_SECONDS * 1000), this.stopping.signal]),
      })
    } catch (error) {
      // Gone since it was looked at, or no answer
      const isGone = (error as { code?: unknown } | null)?.code === 'ENOENT'
      logEvent('runner.shared_chat_file', { result: isGone ? 'gone' : 'no_answer', bytes: size, ms: Math.round(performance.now() - started) }, 'warn')
      return isGone ? 'gone' : 'later'
    }
    if (response.ok) {
      const answer = RunnerSharedChatFileTaken.safeParse(await response.json().catch(() => null))
      logEvent('runner.shared_chat_file', { result: answer.success ? answer.data.result : 'invalid', bytes: size, ms: Math.round(performance.now() - started) })
      return answer.success ? answer.data.result : 'later'
    }
    const code = await errorCode(response)
    logEvent('runner.shared_chat_file', { result: 'refused', status: response.status, bytes: size, ...(code ? { code } : {}) }, 'warn')
    // It is not shared any more: the next list says so. Another file than the one that was looked at is none
    return isPassing(response.status) ? 'later' : 'gone'
  }
}

/** The first ones that fit into one call, taken out of `changes`. */
function takeFitting(changes: RunnerSharedChatTell['changes']): RunnerSharedChatTell['changes'] {
  let bytes = 0
  let count = 0
  while (count < changes.length && count < SHARED_CHAT_PER_CALL) {
    bytes += Buffer.byteLength(JSON.stringify(changes[count]!))
    if (count > 0 && bytes > CHANGES_BYTES) break
    count++
  }
  return changes.splice(0, count)
}

const isNotLooked = (error: unknown): boolean => error instanceof Error && error.name === 'NotLookedAt'
