/**
 * The table's data (SPC-11 steps 3 and 7), apart from React, so it is tested with a fake client:
 *
 * - the groups route's counts when the table is grouped, then each open section's pages of 200, read when the
 *   section's last row scrolls into view (`loadMore`);
 * - live changes (`recheck`): the items an event named are read again in one request with the view's own filters and
 *   their ids, then each goes back in its place in the section it belongs to now (`memberOf`, `mergeChanged`); the
 *   group counts are read again with them. More than 50 at once, or a stream that came back after a drop, reads the
 *   rows again from the top (`refresh`);
 * - an edit shows at once and is sent with the version read; the answer replaces it. A 409 puts the other person's
 *   change in place; a 503, a network error or no answer within 10 s puts the row back as it was and keeps the change
 *   for **Try again**; any other refusal puts it back and says why;
 * - a bulk edit (200 items at once, all or none; more in groups) is sent with an `Idempotency-Key` that a **Try again** reuses, so a
 *   retry after a lost answer replays the first answer instead of failing on the versions it changed;
 * - before an item is set to Done while something it waits for is open, the page asks (`confirmDone`); a No puts it back.
 * - the item that is open beside the list (`hold`) stays in its row until the person goes on, and what is changed there shows in
 *   the row at once (`show`).
 *
 * "My work" (no project) reads `specs.workItems.myWork` and is never grouped by the groups route.
 *
 * The board and the roadmap use the same store: the board's columns are sections (50 cards each, every open column
 * read at once) and a card's drop is `move` (shown at once, put back as it was when it fails, like an edit); the
 * roadmap reads every page of the window it shows (`readAll`, with the window as an `extra` filter) and saves a bar's
 * dates with `edit`.
 */
import {
  createIdempotencyKey,
  WORK_ITEM_QUERY_LIMITS,
  type BulkUpdateWorkItemsBody,
  type MoveWorkItemBody,
  type PlatformClient,
  type UpdateWorkItemBody,
  type WorkItemBefore,
  type WorkItemDetail,
  type WorkItemGroupField,
  type WorkItemGroups,
  type WorkItemListItem,
  type WorkItemQueryField,
  type WorkItemQueryPage,
  type WorkItemViewQuery,
} from '@nexgile/platform-client'
import { codeOf, isHandledBySession, reasonOf, statusOf } from '../../../shell/errors'
import { sendUnlessSo } from '../../hooks/already-so'
import { readOpenWaits, type ConfirmDone } from '../../items/done-waits'
import { neighboursAt } from './board-model'
import { bulkBackOf, type BulkBack } from './bulk-back'
import { GROUP_FIELDS } from './columns'
import { LIVE_MAX_IDS } from './live'
import { placeOf } from './order'
import { listQuery, viewSearch, withTimeZone, type ViewFilters } from './query-url'
import { emptySection, findItem, groupFilter, holdItem, keptInSection, memberOf, mergeChanged, patchItems, sectionsOfGroups, withPage, type Section, type Stray } from './sections'

export type TableClient = Pick<PlatformClient, 'call'>

/** Rows one read brings. */
export const TABLE_PAGE = WORK_ITEM_QUERY_LIMITS.pageMax
/** A write with no answer after this long is shown as not saved. */
export const WRITE_TIMEOUT_MS = 10_000
/** Sections read on a first look; the others start when their rows scroll into view. */
export const FIRST_SECTIONS = 4
/** So many rows fill a window: a list By phase opens with them, and the groups under them follow. */
export const FILLS_A_WINDOW = 30

/** Where the rows come from: a project's items, or (no project) the person's "My work". */
export interface TableScope {
  orgId: string
  projectId: string | null
}

export interface TableQuery {
  filters: ViewFilters
  sort: readonly string[]
  group: WorkItemGroupField | null
  fields: readonly WorkItemQueryField[]
  /** Filters of the page itself, on every read: the roadmap's window (`dates`), its Unscheduled list (`dated=false`). */
  extra?: Partial<WorkItemViewQuery>
}

export interface TableStoreOptions {
  /** Items a read brings (200; the board's columns 50). */
  pageSize?: number
  writeTimeoutMs?: number
  /** Sections read on a first look (4; the board reads every open column). */
  firstSections?: number
  /** Read every page of the open sections, not only the first (the roadmap's window; at most `READ_ALL_PAGES`). */
  readAll?: boolean
  /** Whether the held item keeps its place while its values belong elsewhere (yes; a card of the board goes to its new column). */
  keepsPlace?: boolean
  /** The groups By phase of every item that is not filtered, when the page asked for them before it was drawn. Taken once, by the first read. */
  phaseGroups?: () => Promise<WorkItemGroups | null> | null
  /** A write failed when nobody looks at the list any more: its person went to another page while it was on its way. */
  onUnheard?: (failure: WriteFailure) => void
}

/** The most pages `readAll` reads of one section (10,000 items of 200). */
export const READ_ALL_PAGES = 50

/** Where a card goes: a column (made when it was empty) and its place among the column's cards. */
export interface MoveTarget {
  sectionId: string
  value: string | null
  name: string | null
  index: number
}

/** A write that failed, as the page tells it. */
export interface WriteFailure {
  /** `notSaved`: no answer, 5xx or a network error (Try again); `conflict`: someone changed it first; `refused`: any other answer. */
  kind: 'notSaved' | 'conflict' | 'refused'
  error: unknown
  /** The items it named (the stale ones of a bulk edit). */
  keys: string[]
  /** Sends the same change again (`notSaved` only). */
  retry: (() => void) | null
  /** A card moved to Canceled whose task line has open sub-tasks: cancels them with it, once the person says so. */
  withChildren?: (() => void) | null
}

export interface TableSnapshot {
  /** The first read (or the read after a change of the query). */
  status: 'loading' | 'ready' | 'error'
  error: unknown
  sections: readonly Section[]
  /** Items that match the filters, when the table is grouped. */
  total: number | null
  /** More than 1,000 groups: the 1,000 with most items are shown. */
  truncated: boolean
  /** `readAll` ended at `READ_ALL_PAGES`: a section has more items than were read. */
  cutOff: boolean
  /** Items with an edit on its way. */
  saving: ReadonlySet<string>
  failure: WriteFailure | null
  /** A bulk edit is on its way. */
  bulkBusy: boolean
  /** Why the held item stands where its values no longer put it; null while it is in its own place. */
  stray: Stray | null
}

const INITIAL: TableSnapshot = { status: 'loading', error: null, sections: [], total: null, truncated: false, cutOff: false, saving: new Set(), failure: null, bulkBusy: false, stray: null }

/** Which kind of failure an error of a write is. */
export function failureKind(error: unknown): WriteFailure['kind'] {
  const code = codeOf(error)
  if (code === 'version_conflict') return 'conflict'
  if (isHandledBySession(error)) return 'refused'
  const status = statusOf(error)
  if (code === 'timeout' || code === 'network' || code === 'unavailable' || code === 'internal' || (status !== undefined && status >= 500)) return 'notSaved'
  if (status === undefined && code === undefined) return 'notSaved'
  return 'refused'
}

/** The keys of a bulk edit's 409 (`details.stale`). */
export function staleKeys(error: unknown): string[] {
  const details = (error as { details?: unknown } | null)?.details
  const stale = details && typeof details === 'object' ? (details as { stale?: unknown }).stale : undefined
  if (!Array.isArray(stale)) return []
  return stale.map((s) => (s && typeof s === 'object' ? (s as { key?: unknown }).key : undefined)).filter((k): k is string => typeof k === 'string')
}

/** The items of a bulk edit that were changed or deleted since: a deleted one is refused by its place among `keys`. */
function changedSince(error: unknown, keys: readonly string[]): string[] {
  if (codeOf(error) === 'version_conflict') return staleKeys(error).filter((key) => keys.includes(key))
  const details = (error as { details?: unknown } | null)?.details
  if (codeOf(error) !== 'validation_failed' || !Array.isArray(details)) return []
  return details.flatMap((d) => keys[Number(/^(?:body\.)?items\.(\d+)\.key$/.exec(String((d as { path?: unknown } | null)?.path))?.[1] ?? -1)] ?? [])
}

function timeoutError(): Error {
  return Object.assign(new Error('No answer within 10 seconds.'), { code: 'timeout' })
}

/** The fields of an answer that the listed item holds (the answer is the whole item; the list asked for some). */
function sameFields(item: WorkItemListItem, answer: Record<string, unknown>): Partial<WorkItemListItem> {
  const out: Record<string, unknown> = {}
  for (const k of new Set([...Object.keys(item), 'version', 'updatedAt'])) if (k in answer) out[k] = answer[k]
  // PAS-2: work that goes on again is no longer from the past, and the answer then says nothing of it
  if (item.fromPast && !('fromPast' in answer)) out.fromPast = undefined
  return out as Partial<WorkItemListItem>
}

export class TableStore {
  private state: TableSnapshot = INITIAL
  private listeners = new Set<() => void>()
  private round = 0
  private query: TableQuery | null = null
  private collapsed: ReadonlySet<string> = new Set()
  private held: string | null = null
  /** The first pages are on their way (`refresh`). */
  private isReadingAll = false
  private changedMeanwhile = new Set<string>()
  /** Every reading of single items gets the next number, and so does every change that was stored: the higher one is the newer one. */
  private turn = 0
  /** What each item shows comes from this turn, and what the groups count from that one: an older answer that comes late changes neither. */
  private shownSince = new Map<string, number>()
  private countedSince = 0
  /** The page's question before Done (none: nothing is asked). */
  confirmDone: ConfirmDone | null = null
  /** WRK-3: it is asked for lines of Done when without a test, or with a failed one, too. */
  asksForLines = false
  /** The first read began. */
  private hasRead = false
  /** WRK-4: the order in which the sections read their first rows (none: as the groups are ordered). */
  readingOrder: ((sections: readonly Section[]) => Section[]) | null = null
  /** The bulk edit saved last, as long as it can be taken back: what gives each item back what it had, and the version it got. */
  private lastBulk: { back: BulkBack; versions: Map<string, number>; ids: string[]; attempts: Map<string, string> } | null = null
  /** A change of one item is stored: the version that it named and the one that it made. */
  onStored: ((key: string, named: number, stored: number) => void) | null = null
  /** Hears of a bulk edit that was saved, or a part of it: how many items, and the ids of those that it did not come to. */
  onBulk: ((result: { changed: number; left: string[] }) => void) | null = null

  constructor(
    private readonly client: TableClient,
    readonly scope: TableScope,
    private readonly opts: TableStoreOptions = {},
  ) {}

  getSnapshot = (): TableSnapshot => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private set(next: Partial<TableSnapshot>): void {
    this.state = { ...this.state, ...next }
    for (const l of [...this.listeners]) l()
    if (next.failure && this.listeners.size === 0) this.opts.onUnheard?.(next.failure)
  }

  private setSections(change: (sections: readonly Section[]) => readonly Section[]): void {
    this.set({ sections: change(this.state.sections) })
  }

  /** Sections that were read again; the held item stays in the row it is in. */
  private readAgain(sections: readonly Section[], isMatch?: boolean): Pick<TableSnapshot, 'sections' | 'stray'> {
    if (this.held === null) return { sections, stray: null }
    return holdItem(this.state.sections, sections, this.held, { ...(this.opts.keepsPlace === undefined ? {} : { keepsPlace: this.opts.keepsPlace }), ...(isMatch === undefined ? {} : { isMatch }) })
  }

  /** The item that is open beside the list, or none. The one before goes where it belongs now. */
  hold(id: string | null): void {
    if (this.held === id) return
    const [before, { stray }] = [this.held, this.state]
    this.held = id
    if (before === null || stray === null) return
    this.set({ stray: null })
    void this.recheck(new Set([before]))
  }

  /** An item that was read or changed beside the list: its row shows it, and is read again when it was behind. Answers whether it was. */
  show(item: WorkItemDetail): boolean {
    const row = findItem(this.state.sections, item.id)
    if (!row || row.version >= item.version || this.state.saving.has(item.id)) return false
    this.isNewest(item.id)
    this.setSections((all) => patchItems(all, item.id, sameFields(row, item as unknown as Record<string, unknown>)))
    void this.recheck(new Set([item.id]))
    return true
  }

  /** The item shows what was stored just now; with `isMoved` its groups count it there too. */
  private isNewest(id: string, isMoved = false): void {
    this.shownSince.set(id, ++this.turn)
    if (isMoved) this.countedSince = this.turn
  }

  private updateSection(id: string, change: (s: Section) => Section): void {
    this.setSections((all) => all.map((s) => (s.id === id ? change(s) : s)))
  }

  private get fields(): WorkItemQueryField[] {
    const q = this.query
    if (!q) return []
    return [...new Set([...q.fields, ...(q.group ? GROUP_FIELDS[q.group] : [])])].sort()
  }

  /** Sets what the table shows. A changed query reads from the top; folding or opening groups reads nothing again. */
  setQuery(query: TableQuery, collapsed: ReadonlySet<string>): void {
    const same = this.query !== null && queryId(this.query) === queryId(query)
    this.collapsed = collapsed
    if (same) {
      this.setSections((all) => all.map((s) => (s.collapsed === collapsed.has(s.id) ? s : { ...s, collapsed: collapsed.has(s.id) })))
      return
    }
    this.query = query
    this.round++
    this.set({ status: 'loading', error: null, sections: [], total: null, truncated: false, cutOff: false, failure: null, stray: null })
    void this.refresh()
  }

  /** Reads the groups and the first page of the open sections again (the rows read past it go until scrolled to). */
  async refresh(): Promise<void> {
    const q = this.query
    if (!q) return
    const mine = ++this.round
    this.isReadingAll = true
    this.changedMeanwhile.clear()
    this.shownSince.clear()
    // only the first read takes them: later the items may have changed
    const ahead = this.hasRead ? null : this.opts.phaseGroups?.()
    this.hasRead = true
    try {
      let sections: Section[]
      let total: number | null = null
      let truncated = false
      if (q.group && this.scope.projectId) {
        const isPlain = q.group === 'phase' && !q.extra && Object.keys(q.filters).length === 0
        const g = (isPlain && (await ahead)) || (await this.client.call('specs.workItems.groups', {
          params: { orgId: this.scope.orgId, projectId: this.scope.projectId },
          query: withTimeZone({ ...q.filters, ...(q.extra ?? {}), groupBy: q.group }) as never,
        }))
        if (mine !== this.round) return
        sections = sectionsOfGroups(g.groups, [], this.collapsed)
        total = g.total
        truncated = g.truncated
      } else {
        sections = [emptySection()]
      }
      const first = (this.readingOrder?.(sections) ?? sections).filter((s) => !s.collapsed && !s.complete).slice(0, this.opts.firstSections ?? FIRST_SECTIONS)
      const reads = first.map((s) => this.list(q, s, null))
      const all = Promise.all(reads)
      if (this.readingOrder && this.state.status === 'loading' && first.length > 1) {
        // one that fails is told below, or by its own group
        all.catch(() => undefined)
        const top = await reads[0]!
        if (mine !== this.round) return
        if (top.items.length >= FILLS_A_WINDOW && this.held === null) return await this.openWith(q, sections, first, reads, { total, truncated })
      }
      const pages = await all
      if (mine !== this.round) return
      const read = new Map(first.map((s, i) => [s.id, pages[i]!]))
      // the folded sections as they are now: a fold or an opening while the pages were read is kept (WI-4's columns of
      // a project's own Done and Canceled fold once the statuses are read, which can be during this read)
      const folded = this.collapsed
      sections = sections.map((s) => {
        const page = read.get(s.id)
        const now = s.collapsed === folded.has(s.id) ? s : { ...s, collapsed: folded.has(s.id) }
        return page ? withPage(now, page.items, page.nextCursor, (item) => keptInSection(item, q.filters, q.group, now)) : now
      })
      // a row that was changed or read while the pages were on their way stays as it is, until it is read once more below
      const newer = new Set([...this.shownSince.keys(), ...this.state.saving].filter((id) => findItem(this.state.sections, id)))
      const shown = new Map(this.state.sections.map((s) => [s.id, s.items]))
      if (newer.size > 0) sections = sections.map((s) => mergeChanged(s, newer, (shown.get(s.id) ?? []).filter((i) => newer.has(i.id)), q.sort))
      this.isReadingAll = false
      this.set({ status: 'ready', error: null, ...this.readAgain(sections), total, truncated, cutOff: false })
      this.recheckMeanwhile()
      if (this.opts.readAll) await this.readRest(mine)
    } catch (error) {
      if (mine !== this.round) return
      this.isReadingAll = false
      // a quiet read again that fails keeps the rows shown; a group whose rows were still on their way can be asked for again
      if (this.state.status === 'ready') return this.setSections((all) => (all.some((s) => s.status === 'loading') ? all.map((s) => (s.status === 'loading' ? { ...s, status: 'error', error } : s)) : all))
      this.set({ status: 'error', error })
    }
  }

  /** A list that is opened shows its first group as soon as it is there. The groups after it stand under it, out of sight, and come together. */
  private async openWith(q: TableQuery, sections: readonly Section[], first: readonly Section[], reads: readonly Promise<WorkItemQueryPage>[], counts: Pick<TableSnapshot, 'total' | 'truncated'>): Promise<void> {
    const mine = this.round
    const place = new Map(first.map((s, i) => [s.id, i]))
    const filled = (s: Section, page: WorkItemQueryPage) => withPage(s, page.items, page.nextCursor, (item) => keptInSection(item, q.filters, q.group, s))
    const top = await reads[0]!
    this.set({
      ...counts, status: 'ready', error: null, stray: null, cutOff: false,
      sections: sections.map((s) => {
        const now = { ...s, collapsed: this.collapsed.has(s.id) }
        return place.get(s.id) === 0 ? filled(now, top) : place.has(s.id) ? { ...now, status: 'loading' as const } : now
      }),
    })
    const rest = await Promise.allSettled(reads)
    if (mine !== this.round) return
    this.isReadingAll = false
    this.setSections((all) => all.map((s) => {
      const answer = rest[place.get(s.id) ?? 0]!
      if (!place.get(s.id)) return s
      return answer.status === 'fulfilled' ? filled(s, answer.value) : { ...s, status: 'error', error: answer.reason }
    }))
    this.recheckMeanwhile()
  }

  /** `readAll`: the pages after the first of each open section, one section after another. */
  private async readRest(mine: number): Promise<void> {
    for (let page = 1; page < READ_ALL_PAGES; page++) {
      const next = this.state.sections.find((s) => !s.collapsed && !s.complete && s.status !== 'error')
      if (!next || mine !== this.round) return
      await this.loadMore(next.id)
    }
    if (mine === this.round && this.state.sections.some((s) => !s.collapsed && !s.complete && s.status !== 'error')) this.set({ cutOff: true })
  }

  /** Reads a section's next page (its "more" row came into view, or Retry). */
  async loadMore(sectionId: string): Promise<void> {
    const q = this.query
    const section = this.state.sections.find((s) => s.id === sectionId)
    if (!q || !section || section.complete || section.collapsed || section.status === 'loading') return
    const mine = this.round
    this.updateSection(sectionId, (s) => ({ ...s, status: 'loading', error: null }))
    try {
      const page = await this.list(q, section, section.cursor)
      if (mine !== this.round) return
      // The held item that stands somewhere else goes there when the person goes on
      const isElsewhere = (item: WorkItemListItem) => this.state.stray !== null && item.id === this.held
      this.updateSection(sectionId, (s) => withPage(s, page.items, page.nextCursor, (item) => keptInSection(item, q.filters, q.group, s) && !isElsewhere(item)))
      this.recheckMeanwhile()
    } catch (error) {
      if (mine !== this.round) return
      this.updateSection(sectionId, (s) => ({ ...s, status: 'error', error }))
    }
  }

  /** The items that changed while a page was on its way: the server may have read that page before the change, so they are read once more. */
  private recheckMeanwhile(): void {
    if (this.changedMeanwhile.size === 0 || this.isOnItsWay()) return
    const ids = new Set(this.changedMeanwhile)
    this.changedMeanwhile.clear()
    void this.recheck(ids)
  }

  private isOnItsWay(): boolean {
    return this.isReadingAll || this.state.sections.some((s) => s.status === 'loading')
  }

  /**
   * Items another person (or this one) changed: read again and put in place; too many reads every row again. The group
   * counts are read again too (with no ids: only them, after a phase changed).
   */
  async recheck(ids: ReadonlySet<string>): Promise<void> {
    const q = this.query
    if (!q || (ids.size === 0 && !q.group)) return
    if (ids.size > LIVE_MAX_IDS) return this.refresh()
    if (this.isOnItsWay()) for (const id of ids) this.changedMeanwhile.add(id)
    const mine = this.round
    const turn = ++this.turn
    try {
      const [page, groups] = await Promise.all([
        ids.size > 0 ? this.read(q, { id: [...ids] }, null, LIVE_MAX_IDS) : Promise.resolve<WorkItemQueryPage>({ items: [], nextCursor: null }),
        q.group && this.scope.projectId
          ? this.client.call('specs.workItems.groups', { params: { orgId: this.scope.orgId, projectId: this.scope.projectId }, query: withTimeZone({ ...q.filters, ...(q.extra ?? {}), groupBy: q.group }) as never })
          : Promise.resolve(null),
      ])
      if (mine !== this.round) return
      // answers can overtake each other: what a newer one showed, or a change that was stored since, stays
      const left = [...ids].filter((id) => (this.shownSince.get(id) ?? 0) < turn)
      if (groups && this.countedSince > turn) return left.length > 0 ? await this.recheck(new Set(left)) : undefined
      // an item with an edit on its way keeps the edit shown: the edit's own answer reads it again
      const named = new Set(left.filter((id) => !this.state.saving.has(id)))
      // in the cards' own order, a changed card with a key among cards read without one means the server gave every
      // card a key (someone's first reorder): the others' keys are new too, so everything is read again
      if (q.sort.includes('order') && page.items.some((i) => named.has(i.id) && i.orderKey) && this.state.sections.some((s) => s.items.some((i) => !named.has(i.id) && !i.orderKey))) {
        return this.refresh()
      }
      const all = this.state.sections
      const base = groups ? sectionsOfGroups(groups.groups, all, this.collapsed) : all
      const { held } = this
      const isMatch = held !== null && named.has(held) ? page.items.some((i) => i.id === held) : undefined
      this.set(this.readAgain(base.map((s) => mergeChanged(s, named, page.items.filter((i) => memberOf(i, q.group, s) && keptInSection(i, q.filters, q.group, s)), q.sort)), isMatch))
      for (const id of named) this.shownSince.set(id, turn)
      if (!groups) return
      this.countedSince = turn
      this.set({ total: groups.total, truncated: groups.truncated })
    } catch {
      // the next event, the next minute or a reload reads them again
    }
  }

  /** Whether these items may be set to Done: nothing they wait for is open, or the person said so. */
  private async mayBeDone(items: readonly WorkItemListItem[]): Promise<boolean> {
    const ask = this.confirmDone
    const now = items.filter((i) => i.status !== 'done')
    if (!ask || now.length === 0) return true
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(timeoutError()), this.opts.writeTimeoutMs ?? WRITE_TIMEOUT_MS)
    const waits = await readOpenWaits(this.client, this.scope, now, { signal: ctl.signal, withLines: this.asksForLines }).finally(() => clearTimeout(timer))
    return waits.length === 0 || (await ask(waits))
  }

  /**
   * One item's change, shown at once (`shown`) and sent with the version read. Resolves whether it was saved.
   * `toDone`: it sets the item to Done, which is asked first when it waits for something (a Try again does not ask again).
   * `seen`: the version that the person began from, when a colleague's change came while they typed (as for a card).
   */
  async edit(id: string, change: Omit<UpdateWorkItemBody, 'version'>, shown: Partial<WorkItemListItem>, toDone: boolean = shown.status === 'done', seen?: number): Promise<boolean> {
    const item = findItem(this.state.sections, id)
    if (!item || this.state.saving.has(id)) return false
    const before = Object.fromEntries(Object.keys(shown).map((k) => [k, (item as Record<string, unknown>)[k]])) as Partial<WorkItemListItem>
    this.set({ saving: new Set([...this.state.saving, id]), failure: null, sections: patchItems(this.state.sections, id, shown) })
    const done = () => new Set([...this.state.saving].filter((x) => x !== id))
    if (toDone && !(await this.mayBeDone([item]))) {
      this.set({ saving: done(), sections: patchItems(this.state.sections, id, before) })
      void this.recheck(new Set([id]))
      return false
    }
    try {
      const answer = await this.store(item.key, change, seen ?? item.version)
      this.onStored?.(item.key, seen ?? item.version, answer.version)
      this.isNewest(id)
      this.set({ saving: done(), sections: patchItems(this.state.sections, id, sameFields(item, answer as unknown as Record<string, unknown>)) })
      // it may belong elsewhere now (another group, another place, out of the filters)
      void this.recheck(new Set([id]))
      return true
    } catch (error) {
      const kind = failureKind(error)
      this.set({
        saving: done(),
        sections: patchItems(this.state.sections, id, before),
        failure: { kind, error, keys: [item.key], retry: kind === 'notSaved' ? () => void this.edit(id, change, shown, false, seen) : null },
      })
      if (kind === 'conflict') void this.recheck(new Set([id]))
      return false
    }
  }

  /** WRK-4: a change of an item that the list does not show now (its group is folded, or the filters leave it out). */
  async changeUnseen(item: WorkItemListItem, change: Omit<UpdateWorkItemBody, 'version'>, seen?: number): Promise<WorkItemDetail | null> {
    this.set({ failure: null })
    try {
      const answer = await this.store(item.key, change, seen ?? item.version)
      this.onStored?.(item.key, seen ?? item.version, answer.version)
      void this.recheck(new Set([item.id]))
      return answer
    } catch (error) {
      const kind = failureKind(error)
      this.set({ failure: { kind, error, keys: [item.key], retry: kind === 'notSaved' ? () => void this.changeUnseen(item, change, seen) : null } })
      if (kind === 'conflict') void this.recheck(new Set([item.id]))
      return null
    }
  }

  /**
   * One change to many items of the project. A call takes 200 items and changes all of them or none; more go in groups, one after the other,
   * and the first group that is refused stops the rest. Resolves whether all were saved; `onBulk` hears what was. `toDone`: as for `edit`.
   */
  async bulk(ids: readonly string[], set: BulkUpdateWorkItemsBody['set'], idempotencyKey: string = createIdempotencyKey(), toDone: boolean = set.status === 'done'): Promise<boolean> {
    const items = ids.map((id) => findItem(this.state.sections, id)).filter((i): i is WorkItemListItem => i !== null)
    if (!this.scope.projectId || items.length === 0 || this.state.bulkBusy) return false
    this.set({ bulkBusy: true, failure: null })
    this.lastBulk = null
    if (toDone && !(await this.mayBeDone(items))) {
      this.set({ bulkBusy: false })
      return false
    }
    return this.sendBulk(items, set, idempotencyKey, { ids: [], before: [], versions: new Map() })
  }

  /** `saved`: what came of the groups before, so that Undo takes back all of it, also after a Try again. */
  private async sendBulk(items: readonly WorkItemListItem[], set: BulkUpdateWorkItemsBody['set'], firstKey: string, saved: { ids: string[]; before: WorkItemBefore[]; versions: Map<string, number> }): Promise<boolean> {
    const params = { orgId: this.scope.orgId, projectId: this.scope.projectId! }
    let left = items
    let idempotencyKey = firstKey
    let failure: WriteFailure | null = null
    this.set({ bulkBusy: true, failure: null })
    try {
      while (left.length > 0) {
        const group = left.slice(0, WORK_ITEM_QUERY_LIMITS.bulkItems)
        const body = { items: group.map((i) => ({ key: i.key, version: i.version })), set }
        const answer = await this.write((signal) => this.client.call('specs.workItems.bulk', { params, body }, { signal, idempotencyKey }))
        saved.before.push(...(answer.before ?? []))
        saved.ids.push(...group.map((i) => i.id))
        for (const item of answer.items) saved.versions.set(item.key, item.version)
        left = left.slice(group.length)
        idempotencyKey = createIdempotencyKey()
      }
    } catch (error) {
      const kind = failureKind(error)
      const [rest, key] = [left, idempotencyKey]
      failure = { kind, error, keys: kind === 'conflict' ? staleKeys(error) : [], retry: kind === 'notSaved' ? () => void (this.state.bulkBusy || this.sendBulk(rest, set, key, saved)) : null }
    }
    const back = bulkBackOf(saved.before, set)
    this.lastBulk = back && { back, versions: saved.versions, ids: saved.ids, attempts: new Map() }
    this.set({ bulkBusy: false, failure })
    const stale = failure?.keys ?? []
    const again = [...saved.ids, ...left.filter((i) => stale.includes(i.key)).map((i) => i.id)]
    if (again.length > 0) void this.recheck(new Set(again))
    if (saved.ids.length > 0) this.onBulk?.({ changed: saved.ids.length, left: left.map((i) => i.id) })
    return failure === null
  }

  /** Whether the bulk edit saved last changed something that can be given back. */
  get canTakeBack(): boolean {
    return this.lastBulk !== null
  }

  /**
   * Takes the bulk edit saved last back (#1865): each item gets what it had. An item that somebody changed or deleted since keeps what they
   * did, and its key is in `kept`. Null when not all of it could be saved: the message says why, and Undo goes on with what is left.
   */
  async takeBack(): Promise<{ kept: string[] } | null> {
    const last = this.lastBulk
    const projectId = this.scope.projectId
    if (!last || !projectId || this.state.bulkBusy) return null
    this.set({ bulkBusy: true, failure: null })
    const kept = new Set<string>()
    try {
      while (last.back.groups.length > 0) {
        const { keys, set } = last.back.groups[0]!
        const left = keys.filter((key) => !kept.has(key)).slice(0, WORK_ITEM_QUERY_LIMITS.bulkItems)
        if (left.length > 0) {
          const body = { items: left.map((key) => ({ key, version: last.versions.get(key)! })), set }
          // the same attempt again after a lost answer, never a second change
          const id = JSON.stringify(body)
          const idempotencyKey = last.attempts.get(id) ?? createIdempotencyKey()
          last.attempts.set(id, idempotencyKey)
          try {
            const answer = await this.write((signal) => this.client.call('specs.workItems.bulk', { params: { orgId: this.scope.orgId, projectId }, body }, { signal, idempotencyKey }))
            for (const item of answer.items) last.versions.set(item.key, item.version)
          } catch (error) {
            const gone = changedSince(error, left)
            if (gone.length === 0) throw error
            for (const key of gone) kept.add(key)
            continue
          }
        }
        const rest = keys.filter((key) => !kept.has(key) && !left.includes(key))
        if (rest.length > 0) last.back.groups[0] = { keys: rest, set }
        else last.back.groups.shift()
      }
      while (last.back.canceled.length > 0) {
        const key = last.back.canceled[0]!
        try {
          if (!kept.has(key)) await this.write((signal) => this.client.call('specs.workItems.update', { params: { orgId: this.scope.orgId, key }, body: { status: 'canceled', version: last.versions.get(key)! } }, { signal }))
        } catch (error) {
          if (failureKind(error) !== 'conflict' && statusOf(error) !== 404) throw error
          kept.add(key)
        }
        last.back.canceled.shift()
      }
      this.lastBulk = null
      this.set({ bulkBusy: false })
      return { kept: [...kept] }
    } catch (error) {
      const kind = failureKind(error)
      this.set({ bulkBusy: false, failure: { kind, error, keys: [], retry: null } })
      return null
    } finally {
      void this.recheck(new Set(last.ids))
    }
  }

  /**
   * A card dropped into a column, or moved with "Move to…": shown there at once and sent with the version read, its
   * new neighbours (`after`, `before`) and the column's field (`change`). A failure puts it back where it was; a 409
   * reads it again, so it lands where the other person's change put it.
   *
   * `seen`: the version the person saw when they picked the card up (or opened "Move to…"). A live update that came
   * during the drag (someone else's move of the same card) does not make the drop win over it: it is sent with what the
   * person saw, and the 409 puts the card where the other move put it, with the message (AC14). `toDone`: as for `edit`.
   */
  async move(id: string, to: MoveTarget, change: Partial<MoveWorkItemBody>, shown: Partial<WorkItemListItem>, idempotencyKey: string = createIdempotencyKey(), seen?: number, toDone: boolean = shown.status === 'done'): Promise<boolean> {
    const item = findItem(this.state.sections, id)
    const from = this.state.sections.find((s) => s.items.some((i) => i.id === id))
    if (!item || !from || this.state.saving.has(id)) return false
    const fromIndex = from.items.findIndex((i) => i.id === id)
    const target = this.state.sections.find((s) => s.id === to.sectionId) ?? { ...emptySection(to.sectionId, to.value, to.name, 0), complete: true }
    const { after, before, index: at } = neighboursAt(target.items, id, to.index)
    const moved = { ...item, ...shown }
    const across = from.id !== target.id
    this.set({
      saving: new Set([...this.state.saving, id]),
      failure: null,
      sections: placeCard(this.state.sections, from.id, target, id, moved, at, across),
    })
    const done = () => new Set([...this.state.saving].filter((x) => x !== id))
    const putBack = () => {
      const current = this.state.sections.find((s) => s.items.some((i) => i.id === id))
      const home = this.state.sections.find((s) => s.id === from.id) ?? from
      return current ? placeCard(this.state.sections, current.id, home, id, item, fromIndex, current.id !== home.id) : this.state.sections
    }
    if (toDone && !(await this.mayBeDone([item]))) {
      this.set({ saving: done(), sections: putBack() })
      void this.recheck(new Set([id]))
      return false
    }
    try {
      const answer = await this.write((signal) =>
        this.client.call(
          'specs.workItems.move',
          { params: { orgId: this.scope.orgId, key: item.key }, body: { version: seen ?? item.version, ...(after ? { after } : {}), ...(before ? { before } : {}), ...change } as MoveWorkItemBody },
          { signal, idempotencyKey },
        ),
      )
      this.onStored?.(item.key, seen ?? item.version, answer.version)
      this.isNewest(id, true)
      this.set({ saving: done(), sections: patchItems(this.state.sections, id, sameFields(moved, answer as unknown as Record<string, unknown>)) })
      // a place among other cards may have given every card of the project a new key (the server spreads the keys when
      // a neighbour has none yet, or when they grow too long), so the card's column is read again, not the card alone
      const placed = after !== undefined || before !== undefined
      const column = placed ? this.state.sections.find((s) => s.items.some((i) => i.id === id)) : undefined
      void this.recheck(new Set(column ? column.items.map((i) => i.id) : [id]))
      return true
    } catch (error) {
      const kind = failureKind(error)
      this.set({
        saving: done(),
        sections: putBack(),
        failure: {
          kind,
          error,
          keys: [item.key],
          retry: kind === 'notSaved' ? () => void this.move(id, to, change, shown, idempotencyKey, seen, false) : null,
          withChildren: change.status === 'canceled' && !change.children && reasonOf(error) === 'has_children' ? () => void this.move(id, to, { ...change, children: true }, shown, undefined, seen) : null,
        },
      })
      if (kind === 'conflict') void this.recheck(new Set([id]))
      return false
    }
  }

  /**
   * WRK-4: an item goes into another group of the list: it stands there at once, at the place its order gives it, and is put back when
   * the change is refused. The project's own order of the items, which the board shows, stays as it is. `seen`, `toDone`: as for `edit`.
   */
  async regroup(id: string, to: Omit<MoveTarget, 'index'>, change: Omit<UpdateWorkItemBody, 'version'>, shown: Partial<WorkItemListItem>, seen?: number, toDone: boolean = shown.status === 'done'): Promise<WorkItemDetail | null> {
    const item = findItem(this.state.sections, id)
    const from = this.state.sections.find((s) => s.items.some((i) => i.id === id))
    if (!item || !from || this.state.saving.has(id)) return null
    const target = this.state.sections.find((s) => s.id === to.sectionId) ?? { ...emptySection(to.sectionId, to.value, to.name, 0), complete: true }
    const moved = { ...item, ...shown }
    const sort = this.query?.sort ?? []
    this.set({ saving: new Set([...this.state.saving, id]), failure: null, sections: placeCard(this.state.sections, from.id, target, id, moved, placeOf(target.items, moved, sort), from.id !== target.id) })
    const done = () => new Set([...this.state.saving].filter((x) => x !== id))
    const putBack = () => {
      const current = this.state.sections.find((s) => s.items.some((i) => i.id === id))
      const home = this.state.sections.find((s) => s.id === from.id) ?? from
      return current ? placeCard(this.state.sections, current.id, home, id, item, placeOf(home.items.filter((i) => i.id !== id), item, sort), current.id !== home.id) : this.state.sections
    }
    if (toDone && !(await this.mayBeDone([item]))) {
      this.set({ saving: done(), sections: putBack() })
      void this.recheck(new Set([id]))
      return null
    }
    try {
      const answer = await this.store(item.key, change, seen ?? item.version)
      this.onStored?.(item.key, seen ?? item.version, answer.version)
      this.isNewest(id, true)
      this.set({ saving: done(), sections: patchItems(this.state.sections, id, sameFields(moved, answer as unknown as Record<string, unknown>)) })
      void this.recheck(new Set([id]))
      return answer
    } catch (error) {
      const kind = failureKind(error)
      this.set({ saving: done(), sections: putBack(), failure: { kind, error, keys: [item.key], retry: kind === 'notSaved' ? () => void this.regroup(id, to, change, shown, seen, false) : null } })
      if (kind === 'conflict') void this.recheck(new Set([id]))
      return null
    }
  }

  dismissFailure(): void {
    if (this.state.failure) this.set({ failure: null })
  }

  /** One item's change. A Try again after a lost answer finds it stored already, which is no conflict. */
  private store(key: string, change: Omit<UpdateWorkItemBody, 'version'>, version: number): Promise<WorkItemDetail> {
    const params = { orgId: this.scope.orgId, key }
    return sendUnlessSo(
      change,
      () => this.write((signal) => this.client.call('specs.workItems.update', { params, body: { ...change, version } as UpdateWorkItemBody }, { signal })),
      () => this.write((signal) => this.client.call('specs.workItems.get', { params }, { signal })),
    )
  }

  private async write<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(timeoutError()), this.opts.writeTimeoutMs ?? WRITE_TIMEOUT_MS)
    try {
      return await run(ctl.signal)
    } catch (error) {
      throw ctl.signal.aborted ? (ctl.signal.reason ?? timeoutError()) : error
    } finally {
      clearTimeout(timer)
    }
  }

  /** A section's page: the view's filters and the group's value. */
  private list(q: TableQuery, section: Section, cursor: string | null): Promise<WorkItemQueryPage> {
    return this.read(q, q.group ? groupFilter(q.group, section) : {}, cursor, this.opts.pageSize ?? TABLE_PAGE)
  }

  private read(q: TableQuery, filters: Record<string, unknown>, cursor: string | null, limit: number): Promise<WorkItemQueryPage> {
    const query = listQuery(q, this.fields, limit, { cursor, filters: { ...(q.extra ?? {}), ...filters } })
    return this.scope.projectId
      ? this.client.call('specs.workItems.list', { params: { orgId: this.scope.orgId, projectId: this.scope.projectId }, query })
      : this.client.call('specs.workItems.myWork', { params: { orgId: this.scope.orgId }, query })
  }
}

/** What makes two queries read the same rows. */
function queryId(q: TableQuery): string {
  return `${viewSearch({ view: null, filters: q.filters, sort: [...q.sort], group: q.group })}|${[...q.fields].sort().join(',')}|${JSON.stringify(q.extra ?? {})}`
}

/**
 * The sections with a card taken out of `fromId` and put at `index` of `target` (added when it was not there), the
 * counts moved with it when it changed column.
 */
function placeCard(sections: readonly Section[], fromId: string, target: Section, id: string, card: WorkItemListItem, index: number, across: boolean): Section[] {
  const withTarget = sections.some((s) => s.id === target.id) ? [...sections] : [...sections, target]
  return withTarget.map((s) => {
    let items = s.items
    let count = s.count
    if (s.id === fromId) {
      items = items.filter((i) => i.id !== id)
      if (across && count !== null) count = Math.max(0, count - 1)
    }
    if (s.id === target.id) {
      const rest = items.filter((i) => i.id !== id)
      items = [...rest.slice(0, index), card, ...rest.slice(index)]
      if (across && count !== null) count += 1
    }
    return items === s.items && count === s.count ? s : { ...s, items, count }
  })
}
