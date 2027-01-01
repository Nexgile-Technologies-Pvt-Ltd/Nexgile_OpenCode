/**
 * The list of all work of a computer (CLI-8, docs/cloud/all-work.md): the chats and threads of its own workspaces, and those of the cloud
 * workspaces that its cloud account may open. The desktop app's main process has one, for all windows.
 *
 * It is there as soon as one organisation of the account has the switch on, and it remembers that, so that the list is there without a line
 * too. Before that it reads nothing of the computer's chats. While no page shows the list it only counts what waits, for the menu and the icon.
 */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { PlatformClient } from '@nexgile/platform-client'
import { PlatformApiError } from '@nexgile/platform-client/errors'
import { changeOf, type WorkChange, type WorkList, type WorkReply } from '@nexgile/shared/all-work/change'
import { answerRefusal, CloudWork, type CloudOrganisation, type FoundWork, type PlatformRefusal } from '@nexgile/shared/all-work/cloud'
import { countWaiting, workKey } from '@nexgile/shared/all-work/list'
import type { WorkAnswer, WorkItem, WorkSource } from '@nexgile/shared/all-work/types'
import { CloudNotSignedInError } from '../cloud/cloud-account'
import type { MovesAccount } from '../chat-moves/cloud-line'
import type { WorkHere, WorkspaceHere } from './here'

/** A page says again and again that it is open; one that does not any more is closed. */
export const OPEN_MS = 60_000
const HERE_MS = { page: 250, count: 2_000 } as const
/** A branch or a pull request changes without a word of a chat. */
const SWEEP_MS = 30_000
const PROFILE_MS = 10 * 60_000
const PROFILE_AGAIN_MS = 60_000

export interface AllWorkOptions {
  account: MovesAccount
  work: Pick<WorkHere, 'entries' | 'answer'>
  workspaces(): WorkspaceHere[]
  /** Calls back when something of a chat or thread of the computer changed. */
  follow(changed: () => void): () => void
  push(change: WorkChange): void
  /** The number on the icon; null: the list is not there. */
  count(waiting: number | null): void
  /** Where the organisations with the list are kept. */
  file: string
  clientName: string
  log: { warn(message: string): void }
  fetch?: typeof fetch
  now?: () => number
  timeScale?: number
}

interface Kept { version: 1; address: string; organisations: CloudOrganisation[] }

const HERE = 'computer'

/** Null: nobody answered. */
function refusal(error: unknown): PlatformRefusal | null {
  if (error instanceof CloudNotSignedInError) return { status: 401, code: 'unauthenticated' }
  if (!(error instanceof PlatformApiError) || error.status === 0) return null
  return { status: error.status, code: error.code, reason: error.reason }
}

export class AllWork {
  private readonly cloud: CloudWork
  private readonly now: () => number
  private readonly scale: number
  private kept: Kept | null = null
  private isOffered = false
  private isSignedOut = false
  private here: WorkSource = { id: HERE, name: null, state: 'reading', hasMore: false }
  private hereItems = new Map<string, WorkItem>()
  private told: { n: number; items: Map<string, WorkItem>; sources: string } = { n: 0, items: new Map(), sources: '' }
  private counted: string | null = null
  private openUntil = 0
  private stopFollowing: (() => void) | null = null
  private readonly timers: { here?: ReturnType<typeof setTimeout>; closed?: ReturnType<typeof setTimeout>; sweep?: ReturnType<typeof setInterval>; profile?: ReturnType<typeof setTimeout> } = {}
  private reading: Promise<void> | null = null
  private isStale = false

  constructor(private readonly o: AllWorkOptions) {
    this.now = o.now ?? Date.now
    this.scale = o.timeScale ?? 1
    this.cloud = new CloudWork({
      list: async (orgId, query, signal) => (await this.client()).call('allWork.list', { params: { orgId }, query }, { signal, retry: false }),
      waiting: async (orgId, signal) => (await (await this.client()).call('allWork.waiting', { params: { orgId } }, { signal, retry: false })).waiting,
      answer: async ({ orgId, workspaceId }, body) => (await (await this.client()).call('allWork.answer', { params: { orgId, workspaceId }, body }, { retry: false })).result,
      refusal,
      changed: () => this.cloudChanged(),
      timeScale: o.timeScale, now: o.now,
    })
  }

  async start(): Promise<void> {
    try {
      const kept = JSON.parse(await readFile(this.o.file, 'utf8')) as Kept
      if (kept.version === 1 && kept.address === this.o.account.address()) {
        this.kept = kept
        this.offer(true)
        this.cloud.setOrganisations(kept.organisations)
      }
    } catch {
      // It was never there
    }
    await this.readAccount()
  }

  stop(): void {
    this.cloud.end()
    this.offer(false)
    this.isStopped = true
    clearTimeout(this.timers.closed)
    clearTimeout(this.timers.profile)
  }

  /** `isOpen`: a page shows it now, and says so again within a minute for as long as it does. */
  async list(isOpen: boolean): Promise<WorkList> {
    if (isOpen) {
      const wasOpen = this.isOpen
      this.openUntil = this.now() + OPEN_MS * this.scale
      clearTimeout(this.timers.closed)
      this.timers.closed = setTimeout(() => this.setPace(), OPEN_MS * this.scale)
      this.timers.closed.unref?.()
      if (!wasOpen && this.isOffered) {
        this.setPace()
        await this.readHere()
      }
    }
    this.tell()
    return { n: this.told.n, isOffered: this.isOffered, isSignedOut: this.isSignedOut, waiting: this.waiting, sources: this.sources, items: [...this.told.items.values()] }
  }

  /** In the cloud only: the list has everything of the computer. */
  async find(words: string): Promise<FoundWork> {
    return this.isOffered ? this.cloud.find(words) : { items: [], hasMore: false, failed: [] }
  }

  /** Asks every organisation again now. */
  async readAgain(): Promise<void> {
    await this.readAccount()
    await this.cloud.readNow()
  }

  async reply(key: string, askId: string, answer: WorkAnswer): Promise<WorkReply> {
    const item = this.isOffered ? this.hereItems.get(key) ?? this.cloud.items.find(one => one.key === key) : undefined
    if (!item) return { result: 'over' }
    if (item.at.side === 'cloud') {
      try {
        return { result: await this.cloud.answer(item, askId, answer) }
      } catch (error) {
        const refused = answerRefusal(refusal(error))
        this.o.log.warn(`[all-work] an answer did not arrive in the cloud: ${refused}`)
        return { refused }
      }
    }
    const { workspaceId } = item.at
    const workspace = this.o.workspaces().find(({ id }) => id === workspaceId)
    if (!workspace) return { refused: 'gone' }
    const result = await this.o.work.answer(workspace, item.kind, item.id, askId, answer)
    await this.readHere()
    return { result }
  }

  /** Signed in, signed out, or to another address. */
  accountChanged(): void {
    const address = this.o.account.address()
    if (this.kept && this.kept.address !== address) {
      this.keep(null)
      this.cloud.setOrganisations([])
      this.offer(false)
    }
    void this.readAccount()
  }

  // ── the cloud ─────────────────────────────────────────────────────────────

  private async client(): Promise<PlatformClient> {
    const address = this.o.account.address()
    if (!address) throw new CloudNotSignedInError()
    const { fetch, clientName, account } = this.o
    const { createPlatformClient } = await import('@nexgile/platform-client')
    return createPlatformClient({ baseUrl: address.replace(/\/+$/, ''), auth: { type: 'token', token: () => account.token(address) }, clientName, timeoutMs: 120_000, ...(fetch ? { fetch } : {}) })
  }

  /** Which organisations the account has. Without a line those of before stay. */
  private async readAccount(): Promise<void> {
    clearTimeout(this.timers.profile)
    const isRead = await this.readOrganisations()
    if (this.isStopped) return
    clearTimeout(this.timers.profile)
    this.timers.profile = setTimeout(() => void this.readAccount(), (isRead ? PROFILE_MS : PROFILE_AGAIN_MS) * this.scale)
    this.timers.profile.unref?.()
  }
  private isStopped = false

  /** False: there is no line now. */
  private async readOrganisations(): Promise<boolean> {
    const address = this.o.account.address()
    try {
      const organisations = address ? await this.o.account.organisations(address) : null
      // Signed in elsewhere meanwhile: that is read by itself
      if (this.o.account.address() !== address || this.isStopped) return true
      this.isSignedOut = organisations === null
      if (!organisations) {
        if (!address) this.cloud.setOrganisations([])
        this.tell()
        return true
      }
      this.organisations = organisations.map(({ id, slug, name }) => ({ id, slug, name }))
      this.cloud.setOrganisations(this.organisations)
      // Counting asks each of them whether it has the list; the answer is `cloudChanged`
      this.setPace()
      this.cloudChanged()
      return true
    } catch {
      return false
    }
  }
  private organisations: CloudOrganisation[] = []

  private cloudChanged(): void {
    const { isOffered } = this.cloud
    const address = this.o.account.address()
    if (isOffered !== null && isOffered !== this.isOffered) {
      this.offer(isOffered)
      this.setPace()
    }
    if (isOffered === true && address && this.organisations.length > 0) {
      const kept: Kept = { version: 1, address, organisations: this.organisations }
      if (JSON.stringify(kept) !== JSON.stringify(this.kept)) this.keep(kept)
    } else if (isOffered === false && this.kept) this.keep(null)
    this.tell()
  }

  private keep(kept: Kept | null): void {
    this.kept = kept
    const { file, log } = this.o
    const work = async () => {
      if (!kept) return rm(file, { force: true })
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      await writeFile(`${file}.tmp`, JSON.stringify(kept), { mode: 0o600 })
      await rename(`${file}.tmp`, file)
    }
    this.writing = this.writing.then(work).catch(error => log.warn(`[all-work] what is offered can not be kept: ${error instanceof Error ? error.name : 'error'}`))
  }
  private writing: Promise<unknown> = Promise.resolve()

  // ── the computer ──────────────────────────────────────────────────────────

  private offer(isOffered: boolean): void {
    if (isOffered === this.isOffered) return
    this.isOffered = isOffered
    if (isOffered) {
      this.stopFollowing = this.o.follow(() => this.hereChanged())
      this.timers.sweep = setInterval(() => void this.readHere(), SWEEP_MS * this.scale)
      this.timers.sweep.unref?.()
      void this.readHere()
    } else {
      this.stopFollowing?.()
      this.stopFollowing = null
      clearInterval(this.timers.sweep)
      clearTimeout(this.timers.here)
      this.timers.here = undefined
      this.hereItems = new Map()
      this.here = { ...this.here, state: 'reading' }
    }
  }

  private setPace(): void {
    this.cloud.setPace(this.isOpen && this.isOffered ? 'page' : 'count')
  }

  private get isOpen(): boolean {
    return this.now() < this.openUntil
  }

  private hereChanged(): void {
    this.timers.here ??= setTimeout(() => {
      this.timers.here = undefined
      void this.readHere()
    }, HERE_MS[this.isOpen ? 'page' : 'count'] * this.scale)
  }

  /** What is there now. A change while it is read is read once more. */
  private readHere(): Promise<void> {
    this.isStale = true
    this.reading ??= (async () => {
      while (this.isStale && this.isOffered) {
        this.isStale = false
        await this.readHereOnce()
      }
    })().finally(() => { this.reading = null })
    return this.reading
  }

  private async readHereOnce(): Promise<void> {
    const items = new Map<string, WorkItem>()
    let isFailed = false
    for (const workspace of this.o.workspaces()) {
      const at = { side: HERE, workspaceId: workspace.id, workspaceName: workspace.name } as const
      try {
        for (const entry of await this.o.work.entries(workspace)) {
          const key = workKey(at, entry.kind, entry.id)
          const item: WorkItem = { ...entry, key, at }
          const before = this.hereItems.get(key)
          items.set(key, before && JSON.stringify(before) === JSON.stringify(item) ? before : item)
        }
      } catch (error) {
        isFailed = true
        this.o.log.warn(`[all-work] a workspace of the computer can not be read: ${error instanceof Error ? error.name : 'error'}`)
        // What was read last stays
        for (const [key, item] of this.hereItems) if (item.at.workspaceId === workspace.id) items.set(key, item)
      }
    }
    if (!this.isOffered) return
    this.hereItems = items
    this.here = { ...this.here, state: isFailed ? 'failed' : 'ok' }
    this.tell()
  }

  // ── the windows ───────────────────────────────────────────────────────────

  private get sources(): WorkSource[] {
    return this.isOffered ? [this.here, ...this.cloud.sources] : []
  }

  private get waiting(): number {
    return this.isOffered ? countWaiting([...this.hereItems.values()]) + this.cloud.waiting : 0
  }

  private tell(): void {
    const { isOffered, waiting, isSignedOut, sources } = this
    let change: WorkChange['list'] = null
    // What a window has of before goes too when the list does
    if (isOffered ? this.isOpen : this.told.items.size > 0) {
      const items = isOffered ? new Map([...this.hereItems, ...this.cloud.items.map(item => [item.key, item] as const)]) : new Map<string, WorkItem>()
      const changed = changeOf(this.told.items, items)
      const said = JSON.stringify({ sources, isSignedOut })
      if (changed || said !== this.told.sources) {
        this.told = { n: this.told.n + 1, items, sources: said }
        change = { n: this.told.n, isSignedOut, sources, items: changed?.items ?? [], gone: changed?.gone ?? [] }
      }
    }
    const counted = `${isOffered}/${waiting}`
    if (!change && counted === this.counted) return
    if (counted !== this.counted) this.o.count(isOffered ? waiting : null)
    this.counted = counted
    this.o.push({ isOffered, waiting, list: change })
  }
}
