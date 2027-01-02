/**
 * The cloud's part of the list of all work (CLI-8), kept up to date by asking: each organisation of the person by itself, so that one that
 * does not answer keeps back none of the others. In the web app it runs in the page, in the desktop app in its main process.
 *
 * It asks for what changed since the last answer. An organisation that does not answer is asked again later and later, and what it said last
 * stays. One that has the list switched off, or that is not there for this person, is left out without a word.
 */
import { countWaiting, whileAsleep, workKey } from './list.ts'
import type { WorkAnswer, WorkAnswerResult, WorkEntry, WorkItem, WorkKind, WorkSource } from './types.ts'

export interface CloudOrganisation {
  id: string
  slug: string
  name: string
}

interface CloudWorkspace {
  id: string
  name: string
  isAwake: boolean
  mayApprove: boolean
  mayStart: boolean
}

/** `AllWorkList` of `packages/platform-client`. */
export interface CloudWorkList {
  cursor: string
  isWhole: boolean
  hasMore: boolean
  workspaces: CloudWorkspace[]
  entries: Array<WorkEntry & { workspaceId: string }>
  gone: Array<{ workspaceId: string; kind: WorkKind; id: string }>
}

export interface CloudWorkOptions {
  list(orgId: string, query: { after?: string; words?: string }, signal: AbortSignal): Promise<CloudWorkList>
  waiting(orgId: string, signal: AbortSignal): Promise<number>
  answer(at: { orgId: string; workspaceId: string }, answer: { kind: WorkKind; id: string; askId: string; answer: WorkAnswer }): Promise<WorkAnswerResult>
  refusal(error: unknown): PlatformRefusal | null
  changed(): void
  timeScale?: number
  now?: () => number
}

/** `page`: somebody looks at the list. `count`: only the number of what waits is shown. */
export type CloudWorkPace = 'page' | 'count' | 'off'

const EVERY_MS = { page: 5_000, count: 60_000 } as const
/** Somebody can work for twenty organisations, in a browser, the desktop app and on a phone at once: together they are asked at most twice a second. */
const BETWEEN_TWO_MS = 500
const AGAIN_MAX_MS = 60_000
/** One that did not answer by then did not answer. */
const PATIENCE_MS = 20_000
/** So long an answer that was given counts, although the entry still asks: its workspace tells a moment later that it goes on. */
const ANSWERED_MS = 60_000

/** What the platform said; null where nobody answered. `reason`: that of its details. */
export interface PlatformRefusal { status: number; code: string; reason?: string }

/** `off`: this organisation has no list, or none for this person. `locked`: it lets nobody in like this, so the person has to go there. */
export function partAfter(refusal: PlatformRefusal | null): 'off' | 'locked' | 'failed' {
  if (!refusal) return 'failed'
  const { status, code } = refusal
  if (code === 'sso_required' || code === 'address_refused' || code === 'own_key_refused') return 'locked'
  return status === 403 || status === 404 ? 'off' : 'failed'
}

/** Why an answer did not arrive. The words are `allWork.refused.*`. */
export type AnswerRefusal = 'failed' | 'offline' | 'gone' | 'right' | 'starting' | 'outdated' | 'unavailable' | 'budget' | 'signIn'

export function answerRefusal(refusal: PlatformRefusal | null): AnswerRefusal {
  if (!refusal) return 'offline'
  const { status, code, reason } = refusal
  if (status === 401 || code === 'sso_required') return 'signIn'
  if (status === 404) return 'gone'
  if (status === 403) return 'right'
  if (reason === 'workspace_starting') return 'starting'
  if (reason === 'workspace_outdated') return 'outdated'
  if (reason === 'budget_ended') return 'budget'
  return reason === 'workspace_unavailable' ? 'unavailable' : 'failed'
}

/** What the address of its workspace asks for, so that this chat or thread is open there; `showsChanges`: with the changes of the thread. */
export function addressQueryOf({ kind, id, project }: Pick<WorkItem, 'kind' | 'id' | 'project'>, showsChanges = false): string {
  if (kind === 'chat' || !project) return `route=${encodeURIComponent(`allSessions/session/${id}`)}`
  return `route=${encodeURIComponent(`projects/project/${project.id}`)}&thread=${encodeURIComponent(id)}${showsChanges ? '&show=changes' : ''}`
}

/** Its page in the web app. */
export function cloudPathOf({ at, ...item }: Pick<WorkItem, 'kind' | 'id' | 'project' | 'at'>, showsChanges = false): string | null {
  return at.side === 'cloud' ? `/o/${encodeURIComponent(at.orgSlug)}/agents/w/${encodeURIComponent(at.workspaceId)}?${addressQueryOf(item, showsChanges)}` : null
}

const isSame = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other)

class Organisation {
  source: WorkSource
  items = new Map<string, WorkItem>()
  waiting = 0
  /** Null: nobody knows yet. */
  isOff: boolean | null = null
  timer: ReturnType<typeof setTimeout> | undefined
  asking: Promise<void> | null = null
  failures = 0
  readonly gone = new AbortController()

  private cursor: string | null = null
  private workspaces = new Map<string, CloudWorkspace>()
  private entries = new Map<string, WorkEntry & { workspaceId: string }>()
  private answered = new Map<string, { askId: string; until: number }>()

  constructor(readonly organisation: CloudOrganisation, private readonly o: CloudWorkOptions, private readonly now: () => number) {
    this.source = { id: organisation.id, name: organisation.name, state: 'reading', hasMore: false }
  }

  /** True when something is other than before. */
  async read(isPage: boolean): Promise<boolean> {
    const signal = AbortSignal.any([this.gone.signal, AbortSignal.timeout(PATIENCE_MS * (this.o.timeScale ?? 1))])
    const { id } = this.organisation
    if (!isPage) {
      const before = this.waiting
      this.waiting = await this.o.waiting(id, signal)
      return this.succeeded() || before !== this.waiting
    }
    const list = await this.o.list(id, this.cursor ? { after: this.cursor } : {}, signal)
    this.cursor = list.cursor
    if (list.isWhole) this.source = { ...this.source, hasMore: list.hasMore }
    const isChanged = this.take(list)
    return this.succeeded() || isChanged
  }

  private succeeded(): boolean {
    const isNews = this.source.state !== 'ok' || this.isOff !== false
    if (isNews) this.source = { ...this.source, state: 'ok' }
    this.isOff = false
    return isNews
  }

  failed(part: 'off' | 'locked' | 'failed'): boolean {
    if (part === 'off') {
      const isNews = this.isOff !== true
      this.isOff = true
      this.cursor = null
      this.entries.clear()
      this.items.clear()
      this.waiting = 0
      return isNews
    }
    const isNews = this.source.state !== part
    this.source = { ...this.source, state: part }
    return isNews
  }

  /** The person pressed "Try again": it says that it reads. */
  readAgain(): void {
    this.failures = 0
    if (this.source.state !== 'ok') this.source = { ...this.source, state: 'reading' }
  }

  private take(list: CloudWorkList): boolean {
    let isChanged = false
    const workspaces = new Map(list.workspaces.map(workspace => {
      const before = this.workspaces.get(workspace.id)
      return [workspace.id, before && isSame(before, workspace) ? before : workspace]
    }))
    const other = new Set([...workspaces].filter(([id, workspace]) => this.workspaces.get(id) !== workspace).map(([id]) => id))
    this.workspaces = workspaces
    const before = this.entries
    const changed = new Set<string>()
    if (list.isWhole) this.entries = new Map()
    for (const entry of list.entries) {
      const key = this.keyOf(entry)
      const known = before.get(key)
      const isKnown = known !== undefined && isSame(known, entry)
      if (!isKnown) changed.add(key)
      this.entries.set(key, isKnown ? known : entry)
    }
    for (const gone of list.gone) this.entries.delete(this.keyOf(gone))
    for (const [key, entry] of this.entries) {
      if (!workspaces.has(entry.workspaceId)) this.entries.delete(key)
      else if (changed.has(key) || other.has(entry.workspaceId) || this.answered.has(key) || !this.items.has(key)) {
        const item = this.itemOf(key, entry)
        if (isSame(this.items.get(key), item)) continue
        this.items.set(key, item)
        isChanged = true
      }
    }
    for (const key of this.items.keys()) {
      if (this.entries.has(key)) continue
      this.items.delete(key)
      isChanged = true
    }
    this.waiting = countWaiting([...this.items.values()])
    return isChanged
  }

  private keyOf({ workspaceId, kind, id }: { workspaceId: string; kind: WorkKind; id: string }): string {
    return workKey({ side: 'cloud', workspaceId }, kind, id)
  }

  itemOf(key: string, { workspaceId, ...entry }: WorkEntry & { workspaceId: string }): WorkItem {
    const { name, isAwake, mayApprove, mayStart } = this.workspaces.get(workspaceId)!
    const { id: orgId, slug: orgSlug, name: orgName } = this.organisation
    const now = isAwake ? entry : whileAsleep(entry)
    const answered = this.answered.get(key)
    if (answered && (answered.askId !== now.ask?.id || answered.until < this.now())) this.answered.delete(key)
    const isAnswered = this.answered.has(key)
    return {
      ...(isAnswered ? { ...now, state: 'works', isWaiting: false, ask: null } : now),
      key, at: { side: 'cloud', orgId, orgSlug, orgName, workspaceId, workspaceName: name, isAsleep: !isAwake, mayApprove, mayStart },
    }
  }

  /** The question of an entry is over: it is not shown any more, although the platform hears of it a moment later. */
  settle(key: string, askId: string): void {
    this.answered.set(key, { askId, until: this.now() + ANSWERED_MS })
    const entry = this.entries.get(key)
    if (!entry) return
    this.items.set(key, this.itemOf(key, entry))
    this.waiting = countWaiting([...this.items.values()])
  }

  /** Items of what a search found; its workspaces are those that the list has, and new ones. */
  found(list: CloudWorkList): WorkItem[] {
    for (const workspace of list.workspaces) if (!this.workspaces.has(workspace.id)) this.workspaces.set(workspace.id, workspace)
    return list.entries.filter(({ workspaceId }) => this.workspaces.has(workspaceId)).map(entry => this.itemOf(this.keyOf(entry), entry))
  }

  end(): void {
    clearTimeout(this.timer)
    this.gone.abort()
  }
}

export interface FoundWork {
  items: WorkItem[]
  hasMore: boolean
  /** The organisations that did not answer. */
  failed: string[]
}

const OFF_MS = 10 * 60_000

export class CloudWork {
  private readonly organisations = new Map<string, Organisation>()
  private readonly now: () => number
  private pace: CloudWorkPace = 'off'
  private listed: WorkItem[] | null = null

  constructor(private readonly o: CloudWorkOptions) {
    this.now = o.now ?? Date.now
  }

  /** Those of the person who is signed in now; none when nobody is. */
  setOrganisations(organisations: readonly CloudOrganisation[]): void {
    const wanted = new Map(organisations.map(one => [one.id, one]))
    for (const [id, one] of this.organisations) {
      if (isSame(wanted.get(id), one.organisation)) continue
      one.end()
      this.organisations.delete(id)
    }
    for (const organisation of organisations) {
      if (this.organisations.has(organisation.id)) continue
      const one = new Organisation(organisation, this.o, this.now)
      this.organisations.set(organisation.id, one)
      if (this.pace !== 'off') void this.ask(one)
    }
    this.tell()
  }

  setPace(pace: CloudWorkPace): void {
    const before = this.pace
    if (pace === before) return
    this.pace = pace
    for (const one of this.organisations.values()) {
      clearTimeout(one.timer)
      if (pace === 'page' || (pace === 'count' && before === 'off')) void this.ask(one)
      else this.later(one)
    }
  }

  /** Asks every one at once, also those that would be asked later because they did not answer. */
  async readNow(orgId?: string): Promise<void> {
    if (this.pace === 'off') return
    const some = [...this.organisations.values()].filter(one => !orgId || one.organisation.id === orgId)
    for (const one of some) one.readAgain()
    this.tell()
    await Promise.all(some.map(one => this.ask(one)))
  }

  /** Whether one of the organisations has the list; null while nobody knows. */
  get isOffered(): boolean | null {
    const all = [...this.organisations.values()]
    if (all.some(({ isOff }) => isOff === false)) return true
    return all.every(({ isOff }) => isOff === true) ? false : null
  }

  get sources(): WorkSource[] {
    return [...this.organisations.values()].filter(({ isOff }) => isOff !== true).map(({ source }) => source)
  }

  get items(): WorkItem[] {
    this.listed ??= [...this.organisations.values()].flatMap(({ items }) => [...items.values()])
    return this.listed
  }

  get waiting(): number {
    return [...this.organisations.values()].reduce((sum, { waiting }) => sum + waiting, 0)
  }

  /** Every entry in which the words stand, also those that are too old for the list. */
  async find(words: string): Promise<FoundWork> {
    const found: FoundWork = { items: [], hasMore: false, failed: [] }
    await Promise.all([...this.organisations.values()].filter(({ isOff }) => isOff !== true).map(async one => {
      const { id } = one.organisation
      try {
        const list = await this.o.list(id, { words }, AbortSignal.any([one.gone.signal, AbortSignal.timeout(PATIENCE_MS * (this.o.timeScale ?? 1))]))
        found.items.push(...one.found(list))
        found.hasMore ||= list.hasMore
      } catch (error) {
        if (partAfter(this.o.refusal(error)) !== 'off') found.failed.push(id)
      }
    }))
    return found
  }

  async answer({ key, kind, id, at }: Pick<WorkItem, 'key' | 'kind' | 'id' | 'at'>, askId: string, answer: WorkAnswer): Promise<WorkAnswerResult> {
    if (at.side !== 'cloud') throw new Error('Not in the cloud')
    const result = await this.o.answer({ orgId: at.orgId, workspaceId: at.workspaceId }, { kind, id, askId, answer })
    const one = this.organisations.get(at.orgId)
    if (one) {
      one.settle(key, askId)
      this.tell()
      void this.ask(one)
    }
    return result
  }

  end(): void {
    for (const one of this.organisations.values()) one.end()
    this.organisations.clear()
    this.listed = null
  }

  private ask(one: Organisation): Promise<void> {
    clearTimeout(one.timer)
    // An answer that is under way may be from before what happened now
    const before = one.asking
    const asking = (async () => {
      await before
      if (one.gone.signal.aborted || this.pace === 'off') return
      let isNews: boolean
      try {
        isNews = await one.read(this.pace === 'page')
        one.failures = 0
      } catch (error) {
        if (one.gone.signal.aborted) return
        const part = partAfter(this.o.refusal(error))
        one.failures = part === 'off' ? 0 : one.failures + 1
        isNews = one.failed(part)
      }
      if (isNews) this.tell()
    })()
    one.asking = asking
    return asking.finally(() => {
      if (one.asking !== asking) return
      one.asking = null
      this.later(one)
    })
  }

  private later(one: Organisation): void {
    clearTimeout(one.timer)
    if (this.pace === 'off' || one.gone.signal.aborted || one.asking) return
    const asked = [...this.organisations.values()].filter(({ isOff }) => isOff !== true).length
    const every = Math.max(EVERY_MS[this.pace], BETWEEN_TWO_MS * asked)
    const ms = one.isOff ? OFF_MS : one.failures > 0 ? Math.max(every, Math.min(AGAIN_MAX_MS, EVERY_MS.page * 2 ** (one.failures - 1))) : every
    one.timer = setTimeout(() => void this.ask(one), ms * (this.o.timeScale ?? 1))
    ;(one.timer as { unref?: () => void }).unref?.()
  }

  private tell(): void {
    this.listed = null
    this.o.changed()
  }
}
