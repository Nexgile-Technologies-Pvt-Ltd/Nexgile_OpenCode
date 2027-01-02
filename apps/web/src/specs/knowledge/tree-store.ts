/**
 * KNW-1: what the tree of a project's knowledge shows, read a level at a time and kept while the person goes from page to page.
 *
 * - `need` says which levels show; those that are not there are read. A level that nobody shows any more is forgotten with the next refresh,
 *   so what is opened again is never old.
 * - A refresh reads everything that shows, and shows it all at once. Two of them are never on their way together, and after an event of the
 *   project they are at least `TREE_GAP_MS` apart: an upload of many files tells of each one.
 * - A level of which somebody asks for more files while it is read again keeps them, and is read once more after that.
 * - KNW-3: what the person keeps for themselves has a place of its own on the server, with its own id. It is asked for once it exists, and its
 *   levels stand among the others under `ONLY_YOU`.
 * - A move shows at once, and moves made quickly one after another are sent in order. What was asked for before one is thrown away, and
 *   everything is read again when the last is done, or refused.
 */
import type { KnowledgeFolder, KnowledgePlaceState, KnowledgeSourceList, KnowledgeTreeItem, PlatformClient } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { sessionStore } from '../../shell/session'
import { applyMove, levelKey, ONLY_YOU, OURS, type PlannedMove, type PrivateArea, type TreeLevel, type TreeLevels } from './tree-model'

export const TREE_GAP_MS = 2_000
/** Levels read at the same time. */
const AT_ONCE = 6
const STORES_KEPT = 4
/** While the person keeps nothing for themselves, it is asked at most this often whether they do by now, in another tab. */
const AREA_GAP_MS = 10_000

export interface KnowledgeTreeData {
  /** `failed`: not even the first level could be read. */
  state: 'loading' | 'ready' | 'failed'
  error: unknown
  levels: TreeLevels
  /** With what only the person sees. */
  place: KnowledgePlaceState | null
  folders: readonly KnowledgeFolder[]
  /** KNW-3: null while nobody said that the person can keep something for themselves here. */
  area: PrivateArea | null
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

/** A level that is read again, and how often somebody had been given more of it by then. */
type LevelAgain = ReadLevel & { longer: number }

/** What came of a move: why the server refused it, or the folder that it went into (null: the top). */
export type MoveAnswer = { refused: unknown } | { folderId: string | null }

const TOP = levelKey(OURS, null)
const PRIVATE_TOP = levelKey(ONLY_YOU, null)
const isPrivate = (key: string): boolean => key.startsWith(`${ONLY_YOU}/`)
const NOTHING: KnowledgeTreeData = { state: 'loading', error: null, levels: new Map(), place: null, folders: [], area: null, sources: null }
/** It is still arriving, or being read. */
export const isOnItsWay = (item: Pick<KnowledgeTreeItem, 'status'>): boolean => item.status === 'uploading' || item.status === 'processing'

export class KnowledgeTreeStore {
  private data = NOTHING
  private readonly listeners = new Set<() => void>()
  private readonly needs = new Map<string, readonly string[]>()
  private readonly asked = new Set<string>()
  /** The levels of which more files are on their way, and since which move; and how often each one got more. */
  private readonly adding = new Map<string, number>()
  private readonly longer = new Map<string, number>()
  /** Goes up with each move: an answer from before it is thrown away. */
  private turn = 0
  /** The moves that are not answered yet, and the last of them. */
  private moving = 0
  private lastMove: Promise<unknown> = Promise.resolve()
  private running: Promise<void> | null = null
  private isAgain = false
  private endedAt = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private areaAskedAt: number | null = null
  /** How it stands with the files of the project, and with those that only the person sees. */
  private places: { ours: KnowledgePlaceState | null; own: KnowledgePlaceState | null } = { ours: null, own: null }

  constructor(
    readonly client: Client,
    private readonly orgId: string,
    private readonly projectId: string,
  ) {}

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
    const hasArea = !!this.data.area?.id
    return [...new Set([TOP, ...(hasArea ? [PRIVATE_TOP] : []), ...[...this.needs.values()].flat().filter((key) => hasArea || !isPrivate(key))])]
  }

  /** The levels that `who` shows. */
  need(who: string, keys: readonly string[]): void {
    this.needs.set(who, keys)
    for (const key of keys) if (!this.data.levels.has(key)) void this.readNew(key)
  }

  /** A folder was deleted here: nobody asks for what was in it. */
  forget(folderId: string): void {
    const gone = [levelKey('', folderId), levelKey(ONLY_YOU, folderId)]
    for (const [who, keys] of this.needs) this.needs.set(who, keys.filter((key) => !gone.includes(key)))
  }

  /** The id of the person's own area, which is made when they keep something there for the first time. */
  async openArea(): Promise<string> {
    const known = this.data.area?.id
    if (known) return known
    const { area } = await this.client.call('specs.knowledge.private.open', { params: { orgId: this.orgId, projectId: this.projectId } })
    this.takeArea(area.id)
    return area.id
  }

  /** Something is kept in the person's own area, so there is one. */
  takeArea(id: string): void {
    if (!this.data.area?.id) this.set({ area: { id, folders: [] } })
  }

  /** Whether the person may have an area can be another answer now. */
  askAreaAgain(): void {
    this.areaAskedAt = null
  }

  /** What is known of the area: asked for until there is one. */
  private async askArea(): Promise<PrivateArea | null> {
    const { area } = this.data
    if (area?.id || (this.areaAskedAt !== null && Date.now() - this.areaAskedAt < AREA_GAP_MS)) return area
    this.areaAskedAt = Date.now()
    try {
      const found = await this.client.call('specs.knowledge.private.get', { params: { orgId: this.orgId, projectId: this.projectId } })
      return found.area ? { id: found.area.id, folders: [] } : found.mayHave ? { id: null, folders: [] } : null
    } catch {
      return area
    }
  }

  private async read(key: string, atLeast: number, from: string | null = null, areaId = this.data.area?.id): Promise<ReadLevel> {
    const [asked, folderId] = key.split('/') as [string, string]
    const placeId = asked === ONLY_YOU ? areaId : this.projectId
    if (!placeId) return { items: [], nextCursor: null, place: null, hidden: 0, noPages: null }
    const of = asked === ONLY_YOU ? OURS : asked
    const items: KnowledgeTreeItem[] = []
    let cursor = from
    let place: KnowledgePlaceState | null = null
    let hidden = 0
    let noPages: TreeLevel['noPages'] = null
    do {
      const page = await this.client.call('specs.knowledge.tree.level', {
        params: { orgId: this.orgId, placeId },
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
    this.adding.set(key, turn)
    this.setLevel(key, { ...level, state: 'more' })
    try {
      const next = await this.read(key, 0, level.nextCursor)
      if (!this.isStill(turn)) return
      this.longer.set(key, this.longerOf(key) + 1)
      this.setLevel(key, levelOf({ ...next, items: [...level.items, ...notThere(level.items, next.items)] }))
    } catch {
      if (this.isStill(turn)) this.setLevel(key, { ...level, state: 'failed' })
    } finally {
      if (this.adding.get(key) === turn) this.adding.delete(key)
    }
  }

  private longerOf(key: string): number {
    return this.longer.get(key) ?? 0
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
    this.timer = setTimeout(() => {
      // also when everything is just being read: the next event must find no timer that is over
      this.timer = null
      void this.refresh()
    }, Math.max(0, this.endedAt + TREE_GAP_MS - Date.now()))
  }

  /** The files on their way, and the numbers of the place: while some are being read. */
  async refreshWaiting(): Promise<void> {
    if (this.running) return
    const { turn } = this
    const keys = this.shown().filter((key) => key === TOP || key === PRIVATE_TOP || this.data.levels.get(key)?.items.some(isOnItsWay))
    const read = await this.readLevels(keys)
    if (this.isStill(turn)) this.take(read, false)
  }

  /** What was asked for at `turn` is what there is: nothing was moved since, and nothing is on its way that it may not have in it. */
  private isStill(turn: number): boolean {
    return turn === this.turn && this.moving === 0
  }

  private async readLevels(keys: readonly string[], areaId = this.data.area?.id): Promise<Map<string, LevelAgain | { error: unknown }>> {
    const read = new Map<string, LevelAgain | { error: unknown }>()
    const left = [...keys]
    const reader = async () => {
      for (let key = left.shift(); key !== undefined; key = left.shift()) {
        const longer = this.longerOf(key)
        try {
          read.set(key, { ...(await this.read(key, this.data.levels.get(key)?.items.length ?? 0, null, areaId)), longer })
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
    const [levels, folders, sources, own] = await Promise.all([
      this.readLevels(keys.filter((key) => !isPrivate(key))),
      this.client.call('specs.knowledge.project.folders.list', { params }).catch(() => null),
      this.client.call('specs.knowledge.project.sources.list', { params }).catch(() => null),
      this.readArea(),
    ])
    // something was moved meanwhile: it asks for everything itself when it is done
    if (!this.isStill(turn)) return
    // it was made while this was read
    const area = own.area?.id ? own.area : (this.data.area ?? own.area)
    this.take(new Map([...levels, ...own.levels]), true, { ...(folders ? { folders: folders.folders } : {}), ...(sources ? { sources } : {}), area })
    for (const key of this.shown()) if (!this.data.levels.has(key)) void this.readNew(key)
  }

  private async readArea(): Promise<{ area: PrivateArea | null; levels: Awaited<ReturnType<KnowledgeTreeStore['readLevels']>> }> {
    const area = await this.askArea()
    if (!area?.id) return { area, levels: new Map() }
    const { id } = area
    const keys = [PRIVATE_TOP, ...[...this.needs.values()].flat().filter((key) => isPrivate(key) && key !== PRIVATE_TOP)]
    const [levels, folders] = await Promise.all([
      this.readLevels([...new Set(keys)], id),
      this.client.call('specs.knowledge.project.folders.list', { params: { orgId: this.orgId, projectId: id } }).catch(() => null),
    ])
    return { area: { id, folders: folders?.folders ?? area.folders }, levels }
  }

  /** `isAll`: a level that was not asked for shows nowhere any more. One that somebody opened meanwhile stays. */
  private take(read: Map<string, LevelAgain | { error: unknown }>, isAll: boolean, more: Partial<KnowledgeTreeData> = {}): void {
    const shown = new Set(this.shown())
    const levels = new Map([...this.data.levels].filter(([key]) => !isAll || shown.has(key)))
    for (const [key, level] of read) {
      // it has only the files that showed when it was asked for
      if ('items' in level && levels.has(key) && (level.longer !== this.longerOf(key) || this.adding.get(key) === this.turn)) this.refreshSoon()
      else if ('items' in level) levels.set(key, levelOf(level))
      else if (codeOf(level.error) === 'not_found' || !levels.has(key)) levels.set(key, levelWithout(level.error))
    }
    const [top, own] = [read.get(TOP), read.get(PRIVATE_TOP)]
    if (top && 'items' in top) this.places.ours = top.place
    if (own && 'items' in own) this.places.own = own.place
    if (top && 'items' in top) return this.set({ ...more, levels, place: together(this.places.ours, this.places.own), state: 'ready', error: null })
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
        const { folderId } = await this.client.call('specs.knowledge.tree.move', { params: { orgId: this.orgId, placeId: (isPrivate(move.from) && this.data.area?.id) || this.projectId }, body: move.body })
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

const NEEDS = ['secret', 'unread', 'personal_data', 'old'] as const
/** Both as one: the person sees the files of both. */
function together(ours: KnowledgePlaceState | null, own: KnowledgePlaceState | null): KnowledgePlaceState | null {
  if (!ours || !own) return ours ?? own
  const needs = { ...ours.needs }
  for (const need of NEEDS) needs[need] += own.needs[need]
  return { reading: ours.reading + own.reading, needs }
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

/** The tree of a project, the same one for every page of it. */
export function knowledgeTreeStore(client: Client, orgId: string, projectId: string): KnowledgeTreeStore {
  const key = `${sessionStore.snapshot().session?.user.id ?? ''}:${orgId}:${projectId}`
  const kept = stores.get(key)
  if (kept?.client === client) return kept
  const store = new KnowledgeTreeStore(client, orgId, projectId)
  stores.delete(key)
  stores.set(key, store)
  if (stores.size > STORES_KEPT) stores.delete(stores.keys().next().value!)
  return store
}
