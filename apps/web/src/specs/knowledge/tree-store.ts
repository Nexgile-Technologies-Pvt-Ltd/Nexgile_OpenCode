/**
 * KNW-1: what the tree of a project's knowledge shows, read a level at a time and kept while the person goes from page to page.
 *
 * - `need` says which levels show; those that are not there are read. A level that nobody shows any more is forgotten with the next refresh,
 *   so what is opened again is never old.
 * - A refresh reads everything that shows, and shows it all at once. Two of them are never on their way together, and after an event of the
 *   project they are at least `TREE_GAP_MS` apart: an upload of many files tells of each one.
 * - A move shows at once, and moves made quickly one after another are sent in order. What was asked for before one is thrown away, and
 *   everything is read again when the last is done, or refused.
 * - What the person keeps for themselves (KNW-3) is another place for the server, with a store of its own. `JoinedTree` shows both as one tree.
 */
import type { KnowledgeFolder, KnowledgePlaceState, KnowledgeSourceList, KnowledgeTreeItem, PlatformClient } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { sessionStore } from '../../shell/session'
import { applyMove, levelKey, MINE, OURS, type KeptBy, type PlannedMove, type TreeLevel, type TreeLevels } from './tree-model'

export const TREE_GAP_MS = 2_000
/** Levels read at the same time. */
const AT_ONCE = 6
const STORES_KEPT = 6

export interface KnowledgeTreeData {
  /** `failed`: not even the first level could be read. */
  state: 'loading' | 'ready' | 'failed'
  error: unknown
  levels: TreeLevels
  place: KnowledgePlaceState | null
  folders: readonly KnowledgeFolder[]
  sources: KnowledgeSourceList | null
}

type Client = Pick<PlatformClient, 'call'>
interface ReadLevel {
  items: KnowledgeTreeItem[]
  nextCursor: string | null
  place: KnowledgePlaceState | null
  hidden: number
  noPages: TreeLevel['noPages']
}

/** What came of a move: why the server refused it, or the folder that it went into (null: the top). */
export type MoveAnswer = { refused: unknown } | { folderId: string | null }

const NOTHING: KnowledgeTreeData = { state: 'loading', error: null, levels: new Map(), place: null, folders: [], sources: null }
/** It is still arriving, or being read. */
export const isOnItsWay = (item: Pick<KnowledgeTreeItem, 'status'>): boolean => item.status === 'uploading' || item.status === 'processing'

export class KnowledgeTreeStore {
  private data = NOTHING
  private readonly listeners = new Set<() => void>()
  private readonly needs = new Map<string, readonly string[]>()
  private readonly asked = new Set<string>()
  /** Goes up with each move: an answer from before it is thrown away. */
  private turn = 0
  /** The moves that are not answered yet, and the last of them. */
  private moving = 0
  private lastMove: Promise<unknown> = Promise.resolve()
  private running: Promise<void> | null = null
  private isAgain = false
  private endedAt = 0
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    readonly client: Client,
    private readonly orgId: string,
    private readonly projectId: string,
    /** Whose place it is: `projectId` is the id of the person's own one for `MINE`. */
    private readonly of: KeptBy = OURS,
  ) {}

  private get top(): string {
    return levelKey(this.of, null)
  }

  readonly subscribe = (tell: () => void): (() => void) => {
    this.listeners.add(tell)
    return () => {
      this.listeners.delete(tell)
      if (this.listeners.size > 0 || !this.timer) return
      clearTimeout(this.timer)
      this.timer = null
    }
  }
  readonly snapshot = (): KnowledgeTreeData => this.data

  private set(change: Partial<KnowledgeTreeData>): void {
    this.data = { ...this.data, ...change }
    for (const tell of this.listeners) tell()
  }

  private setLevel(key: string, level: TreeLevel): void {
    this.set({ levels: new Map(this.data.levels).set(key, level) })
  }

  private shown(): string[] {
    return [...new Set([this.top, ...[...this.needs.values()].flat()])]
  }

  /** The levels that `who` shows. */
  need(who: string, keys: readonly string[]): void {
    this.needs.set(who, keys)
    for (const key of keys) if (!this.data.levels.has(key)) void this.readNew(key)
  }

  /** A folder was deleted here: nobody asks for what was in it. */
  forget(folderId: string): void {
    const gone = [levelKey('', folderId), levelKey(this.of, folderId)]
    for (const [who, keys] of this.needs) this.needs.set(who, keys.filter((key) => !gone.includes(key)))
  }

  private async read(key: string, atLeast: number, from: string | null = null): Promise<ReadLevel> {
    const [whose, folderId] = key.split('/') as [string, string]
    // there is nothing in the person's own place but what they keep
    const of = whose === MINE ? OURS : whose
    const items: KnowledgeTreeItem[] = []
    let cursor = from
    let place: KnowledgePlaceState | null = null
    let hidden = 0
    let noPages: TreeLevel['noPages'] = null
    do {
      const page = await this.client.call('specs.knowledge.tree.level', {
        params: { orgId: this.orgId, placeId: this.projectId },
        query: { ...(of ? { of } : {}), ...(folderId ? { in: folderId } : {}), ...(cursor ? { cursor } : {}) },
      })
      items.push(...notThere(items, page.items))
      place ??= page.place
      ;({ hidden, noPages } = page)
      cursor = page.nextCursor
    } while (cursor !== null && items.length < atLeast)
    return { items, nextCursor: cursor, place, hidden, noPages }
  }

  /** A level that was opened now. The first of all comes with the refresh that a page begins with. */
  private async readNew(key: string): Promise<void> {
    if (this.asked.has(key) || this.data.state === 'loading') return
    this.asked.add(key)
    const { turn } = this
    try {
      const level = await this.read(key, 0)
      if (this.isStill(turn)) this.setLevel(key, levelOf(level))
    } catch (error) {
      if (!this.isStill(turn)) return
      this.setLevel(key, levelWithout(error))
      // somebody deleted the folder: the level above it does not know that yet
      if (codeOf(error) === 'not_found') this.refreshSoon()
    } finally {
      this.asked.delete(key)
    }
  }

  /** The next files of a level, or all of one that could not be read. */
  async more(key: string): Promise<void> {
    const level = this.data.levels.get(key)
    if (!level || level.state === 'more') return
    const { turn } = this
    this.setLevel(key, { ...level, state: 'more' })
    try {
      const next = await this.read(key, 0, level.nextCursor)
      if (!this.isStill(turn)) return
      this.setLevel(key, levelOf({ ...next, items: [...level.items, ...notThere(level.items, next.items)] }))
    } catch {
      if (this.isStill(turn)) this.setLevel(key, { ...level, state: 'failed' })
    }
  }

  /** Reads everything that shows again. */
  refresh(): Promise<void> {
    if (this.running) {
      this.isAgain = true
      return this.running
    }
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.running = (async () => {
      do {
        this.isAgain = false
        await this.readAll(this.shown())
      } while (this.isAgain)
    })().finally(() => {
      this.running = null
      this.endedAt = Date.now()
    })
    return this.running
  }

  /** The same after an event of the project, not more often than every `TREE_GAP_MS`. */
  refreshSoon(): void {
    if (this.timer || this.listeners.size === 0) return
    this.timer = setTimeout(() => void this.refresh(), Math.max(0, this.endedAt + TREE_GAP_MS - Date.now()))
  }

  /** The files on their way, and the numbers of the place: while some are being read. */
  async refreshWaiting(): Promise<void> {
    if (this.running) return
    const { turn } = this
    const keys = this.shown().filter((key) => key === this.top || this.data.levels.get(key)?.items.some(isOnItsWay))
    const read = await this.readLevels(keys)
    if (this.isStill(turn)) this.take(read, false)
  }

  /** What was asked for at `turn` is what there is: nothing was moved since, and nothing is on its way that it may not have in it. */
  private isStill(turn: number): boolean {
    return turn === this.turn && this.moving === 0
  }

  private async readLevels(keys: readonly string[]): Promise<Map<string, ReadLevel | { error: unknown }>> {
    const read = new Map<string, ReadLevel | { error: unknown }>()
    const left = [...keys]
    const reader = async () => {
      for (let key = left.shift(); key !== undefined; key = left.shift()) {
        try {
          read.set(key, await this.read(key, this.data.levels.get(key)?.items.length ?? 0))
        } catch (error) {
          read.set(key, { error })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, left.length) }, reader))
    return read
  }

  private async readAll(keys: readonly string[]): Promise<void> {
    const { turn } = this
    const params = { orgId: this.orgId, projectId: this.projectId }
    const [levels, folders, sources] = await Promise.all([
      this.readLevels(keys),
      this.client.call('specs.knowledge.project.folders.list', { params }).catch(() => null),
      this.of === MINE ? null : this.client.call('specs.knowledge.project.sources.list', { params }).catch(() => null),
    ])
    // something was moved meanwhile: it asks for everything itself when it is done
    if (!this.isStill(turn)) return
    this.take(levels, true, { ...(folders ? { folders: folders.folders } : {}), ...(sources ? { sources } : {}) })
    for (const key of this.shown()) if (!this.data.levels.has(key)) void this.readNew(key)
  }

  /** `isAll`: a level that was not asked for shows nowhere any more. One that somebody opened meanwhile stays. */
  private take(read: Map<string, ReadLevel | { error: unknown }>, isAll: boolean, more: Partial<KnowledgeTreeData> = {}): void {
    const shown = new Set(this.shown())
    const levels = new Map([...this.data.levels].filter(([key]) => !isAll || shown.has(key)))
    for (const [key, level] of read) {
      if ('items' in level) levels.set(key, levelOf(level))
      else if (codeOf(level.error) === 'not_found' || !levels.has(key)) levels.set(key, levelWithout(level.error))
    }
    const top = read.get(this.top)
    if (top && 'items' in top) return this.set({ ...more, levels, place: top.place, state: 'ready', error: null })
    // what is there stays when it could only not be read again
    if (this.data.state !== 'ready') return this.set({ ...more, state: 'failed', error: top && 'error' in top ? top.error : null })
    this.set({ ...more, levels })
  }

  /** The sources as another part of the page has just read them. */
  takeSources(sources: KnowledgeSourceList): void {
    this.set({ sources })
  }

  /** Moves something with everything below it. */
  async move(move: PlannedMove): Promise<MoveAnswer> {
    this.turn += 1
    this.moving += 1
    this.set({ levels: applyMove(this.data.levels, move) })
    const send = async (): Promise<MoveAnswer> => {
      try {
        const { folderId } = await this.client.call('specs.knowledge.tree.move', { params: { orgId: this.orgId, placeId: this.projectId }, body: move.body })
        return { folderId }
      } catch (refused) {
        return { refused }
      }
    }
    const sent = this.lastMove.then(send)
    this.lastMove = sent
    const answer = await sent
    this.turn += 1
    this.moving -= 1
    if (this.moving === 0) await this.refresh()
    return answer
  }
}

/** Those of `more` that are not among `items`: something that was moved while a level is read page by page can come twice. */
function notThere(items: readonly KnowledgeTreeItem[], more: readonly KnowledgeTreeItem[]): KnowledgeTreeItem[] {
  const had = new Set(items.map((item) => item.fileId ?? item.folderId))
  return more.filter((item) => !had.has(item.fileId ?? item.folderId))
}

const levelOf = ({ items, nextCursor, hidden, noPages }: Omit<ReadLevel, 'place'>): TreeLevel => ({ items, nextCursor, hidden, noPages, state: 'ready' })

/** What stands for a level that could not be read: its folder is gone, or it is asked for again. */
const levelWithout = (error: unknown): TreeLevel => ({ items: [], nextCursor: null, hidden: 0, noPages: null, state: codeOf(error) === 'not_found' ? 'gone' : 'failed' })

const stores = new Map<string, KnowledgeTreeStore>()
// what one person saw is not shown to the next one
sessionStore.subscribe(() => {
  if (sessionStore.snapshot().state === 'signed-out') stores.clear()
})

/** The tree of a project, the same one for every page of it; with `MINE` that of the person's own place with this id. */
export function knowledgeTreeStore(client: Client, orgId: string, projectId: string, of: KeptBy = OURS): KnowledgeTreeStore {
  const key = `${sessionStore.snapshot().session?.user.id ?? ''}:${orgId}:${projectId}`
  const kept = stores.get(key)
  if (kept?.client === client) return kept
  const store = new KnowledgeTreeStore(client, orgId, projectId, of)
  stores.delete(key)
  stores.set(key, store)
  if (stores.size > STORES_KEPT) stores.delete(stores.keys().next().value!)
  return store
}

/** What everybody has here and what the person keeps for themselves, as one tree. `mine` null: they keep nothing yet, or can have no such place. */
export class JoinedTree {
  constructor(
    private readonly ours: KnowledgeTreeStore,
    private readonly mine: KnowledgeTreeStore | null,
  ) {}

  private of(key: string): KnowledgeTreeStore {
    return this.mine && key.startsWith(`${MINE}/`) ? this.mine : this.ours
  }

  need(who: string, keys: readonly string[]): void {
    for (const store of this.both()) store.need(who, keys.filter((key) => this.of(key) === store))
  }

  forget({ of, folderId }: { of: KeptBy; folderId: string }): void {
    this.of(levelKey(of, null)).forget(folderId)
  }

  more(key: string): Promise<void> {
    return this.of(key).more(key)
  }

  async refresh(): Promise<void> {
    await Promise.all(this.both().map((store) => store.refresh()))
  }

  takeSources(sources: KnowledgeSourceList): void {
    this.ours.takeSources(sources)
  }

  move(move: PlannedMove): Promise<MoveAnswer> {
    return this.of(move.from).move(move)
  }

  private both(): KnowledgeTreeStore[] {
    return this.mine ? [this.ours, this.mine] : [this.ours]
  }
}
