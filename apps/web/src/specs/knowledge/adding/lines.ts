/**
 * EAS-4: one line of files for each place that somebody adds files to, whichever page of the app they are on. What was sent is found again
 * after the page was loaded anew and in another tab: the browser keeps since when files were added there, and how many each tab has not
 * sent yet. No names.
 *
 * The files themselves are in the hands of their tab only. So the browser asks before a tab is closed that has not sent all of them, and
 * whoever comes back after that is told how many are missing: the same folder can be added again, and what is here is not sent twice.
 * A tab that is still there holds a lock with its name (`navigator.locks`), which goes with it, however it ends.
 */
import { isLeavingOnPurpose } from '@nexgile/app-ui/shared/page-leave'
import i18n from 'i18next'
import { toast } from '@/lib/host-toast'
import { navigateShell } from '../../../shell/router'
import { sessionStore } from '../../../shell/session'
import { steadyStorage } from '../../../shell/steady-storage'
import { filesWait, sayFilesWait } from '../../../shell/unsent-files'
import { countsOf } from './entry-words'
import { AddLine, type AddClient, type AddLineDeps } from './line'

const KEPT_MS = 24 * 60 * 60 * 1000
export const KEPT_PREFIX = 'nexgile.knowledge.adding:'
/** Another tab says each file that it has sent: they are looked at together. */
const LOOK_AFTER_MS = 1_000
const LOCK_PREFIX = 'nexgile.knowledge.adding.tab:'

/** What the browser keeps of a place. */
interface Kept {
  /** Since when files were added, by the id of the project or of the person's own area; null: the organisation's. */
  since: Array<[string | null, string]>
  /** How many files each tab has not sent yet. */
  tabs: Record<string, number>
  at: number
}

/** Files that this tab does not have: another one sends them, or it was closed before they were sent. */
export interface FilesElsewhere {
  sending: number
  lost: number
}
export const NONE_ELSEWHERE: FilesElsewhere = { sending: 0, lost: 0 }

type LineStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export interface PlaceLineDeps extends Omit<AddLineDeps, 'client'> {
  storage?: LineStorage
  /** The names of the tabs that are there; null: the browser does not say it. */
  tabsThere?: () => Promise<ReadonlySet<string> | null>
  /** Says that this tab is there, until it is not. */
  sayHere?: (tab: string) => void
  tab?: string
}

export class PlaceLine {
  readonly line: AddLine
  private readonly storage: LineStorage
  private readonly tab: string
  private elsewhere = NONE_ELSEWHERE
  private readonly listeners = new Set<() => void>()
  private unsent = 0
  private isHere = false
  private isWorking = false
  private isAsked = false

  constructor(client: AddClient, orgId: string, private readonly key: string, private readonly deps: PlaceLineDeps = {}) {
    this.storage = deps.storage ?? steadyStorage('local')
    this.tab = deps.tab ?? tabName()
    this.line = new AddLine(client, orgId, deps, {
      since: (since) => this.keepSince(since),
      changed: () => {
        this.keepUnsent()
        this.tellElsewhere()
      },
    })
    void this.look(true).then(() => this.line.forgetIfDone())
  }

  readonly subscribe = (tell: () => void): (() => void) => {
    this.listeners.add(tell)
    return () => void this.listeners.delete(tell)
  }
  readonly snapshot = (): FilesElsewhere => this.elsewhere
  /** Where the list of these files is, for whoever is on another page of the app when they are read. */
  listHref: string | null = null

  /** Reads what this tab before, or another one, left behind or is doing now. */
  async look(isOpening = false): Promise<void> {
    const kept = this.read()
    const others = Object.entries(kept?.tabs ?? {}).filter(([tab, count]) => tab !== this.tab && count > 0)
    const there = others.length === 0 ? null : await (this.deps.tabsThere ?? tabsThere)()
    const count = (isThere: boolean) => others.reduce((sum, [tab, n]) => sum + ((there?.has(tab) ?? false) === isThere ? n : 0), 0)
    const [sending, lost] = [count(true), count(false)]
    if (sending !== this.elsewhere.sending || lost !== this.elsewhere.lost) {
      this.elsewhere = sending + lost === 0 ? NONE_ELSEWHERE : { sending, lost }
      for (const tell of [...this.listeners]) tell()
    }
    if (kept && kept.since.length > 0) await this.line.resume(new Map(kept.since), isOpening)
  }

  /** The person has read that files of a closed tab are missing. */
  async forgetLost(): Promise<void> {
    const there = await (this.deps.tabsThere ?? tabsThere)()
    const kept = this.read()
    if (kept) this.write({ ...kept, tabs: Object.fromEntries(Object.entries(kept.tabs).filter(([tab]) => tab === this.tab || there?.has(tab))) })
    await this.look()
  }

  private keepSince(since: ReadonlyMap<string | null, string>): void {
    const kept = this.read()
    this.write({ since: [...since], tabs: kept?.tabs ?? {}, at: 0 })
  }
  private keepUnsent(): void {
    const unsent = this.line.unsentCount()
    if (unsent === this.unsent) return
    this.unsent = unsent
    if (!this.isHere) {
      this.isHere = true
      ;(this.deps.sayHere ?? sayHere)(this.tab)
    }
    const { [this.tab]: _, ...tabs } = this.read()?.tabs ?? {}
    this.write({ since: this.read()?.since ?? [], tabs: unsent === 0 ? tabs : { ...tabs, [this.tab]: unsent }, at: 0 })
    askBeforeClosing()
  }

  /** Somebody who went on working on another page is told once: when all of it is done, or when it waits for an answer of theirs. */
  private tellElsewhere(): void {
    const { entries, question } = this.line.snapshot()
    const wasWorking = this.isWorking
    const { looking, waits, sending, reading, done, need } = countsOf(entries)
    this.isWorking = looking + waits + sending + reading > 0
    if (this.line.isWatched()) return
    if (question === null) this.isAsked = false
    else if (!this.isAsked) {
      this.isAsked = true
      this.say(i18n.t('specs.knowledge.adding.toast.question'))
    }
    if (!wasWorking || this.isWorking) return
    this.say([...(done > 0 ? [i18n.t('specs.knowledge.adding.toast.done', { count: done })] : []), ...(need > 0 ? [`${i18n.t('specs.knowledge.adding.counts.need', { count: need })}.`] : [])].join(' '))
  }
  private say(words: string): void {
    const { listHref } = this
    if (words !== '') toast(words, listHref === null ? {} : { action: { label: i18n.t('specs.knowledge.adding.showList'), onClick: () => navigateShell(listHref) } })
  }

  private read(): Kept | null {
    try {
      const kept = JSON.parse(this.storage.getItem(KEPT_PREFIX + this.key) ?? 'null') as Kept | null
      if (kept && Array.isArray(kept.since) && typeof kept.tabs === 'object' && this.now() - kept.at < KEPT_MS) return kept
    } catch {
      // somebody wrote something else there
    }
    return null
  }
  private write(kept: Kept): void {
    if (kept.since.length === 0 && Object.keys(kept.tabs).length === 0) this.storage.removeItem(KEPT_PREFIX + this.key)
    else this.storage.setItem(KEPT_PREFIX + this.key, JSON.stringify({ ...kept, at: this.now() } satisfies Kept))
  }
  private now(): number {
    return (this.deps.now ?? Date.now)()
  }
}

// ── the tabs of this browser ─────────────────────────────────────────────────

let ownName: string | null = null
const tabName = (): string => (ownName ??= crypto.randomUUID())
let isSaid = false
function sayHere(tab: string): void {
  if (isSaid || typeof navigator === 'undefined' || !navigator.locks) return
  isSaid = true
  // held until the tab is gone
  navigator.locks.request(LOCK_PREFIX + tab, () => new Promise(() => {})).catch(() => {})
}
async function tabsThere(): Promise<ReadonlySet<string> | null> {
  if (typeof navigator === 'undefined' || !navigator.locks) return null
  const { held } = await navigator.locks.query()
  return new Set((held ?? []).flatMap(({ name }) => (name?.startsWith(LOCK_PREFIX) ? [name.slice(LOCK_PREFIX.length)] : [])))
}

// ── the lines of this tab ────────────────────────────────────────────────────

const lines = new Map<string, { place: PlaceLine; client: AddClient }>()
/** Lines of a page alone, such as those of a new change. */
const others = new Set<AddLine>()

const isUnsent = (): boolean => [...lines.values()].some(({ place }) => place.line.isUnsent()) || [...others].some((line) => line.isUnsent())
const ask = (event: BeforeUnloadEvent): void => {
  if (isUnsent() && !isLeavingOnPurpose()) event.preventDefault()
}
/** The browser keeps a page for Back only while nobody listens to its end. */
function askBeforeClosing(): void {
  const doWait = isUnsent()
  if (doWait === filesWait()) return
  sayFilesWait(doWait)
  if (typeof window === 'undefined') return
  if (doWait) window.addEventListener('beforeunload', ask)
  else window.removeEventListener('beforeunload', ask)
}

/** Resolves when somebody is signed in, in this tab or because they signed in in another one. */
const signedIn = (): Promise<void> =>
  new Promise((resolve) => {
    const isIn = () => sessionStore.snapshot().state === 'signed-in'
    // the refusal that led here comes before the page knows of it
    let isAsked = false
    const stop = sessionStore.subscribe(() => {
      if (!isIn()) isAsked = true
      else if (isAsked) end()
    })
    const timer = setTimeout(() => isIn() && end(), 5_000)
    const end = () => {
      stop()
      clearTimeout(timer)
      resolve()
    }
  })

if (typeof window !== 'undefined') {
  // another tab sent something, or began
  const looks = new Map<string, ReturnType<typeof setTimeout>>()
  window.addEventListener('storage', ({ key: name }) => {
    if (!name?.startsWith(KEPT_PREFIX)) return
    const key = name.slice(KEPT_PREFIX.length)
    if (!lines.has(key) || looks.has(key)) return
    looks.set(key, setTimeout(() => {
      looks.delete(key)
      void lines.get(key)?.place.look()
    }, LOOK_AFTER_MS))
  })
  // who signs out takes nothing further along; a session that ended by itself goes on after the sign-in
  sessionStore.subscribe(() => {
    const { state, ended } = sessionStore.snapshot()
    if (state !== 'signed-out' || ended) return
    for (const { place } of lines.values()) place.line.clear()
    lines.clear()
    askBeforeClosing()
  })
}

/** The line of a project's files, or (null) of the organisation's own, the same one for every page. */
export function placeLine(client: AddClient, orgId: string, projectId: string | null, deps: PlaceLineDeps = {}): PlaceLine {
  const key = `${sessionStore.snapshot().session?.user.id ?? ''}:${orgId}:${projectId ?? 'organisation'}`
  const kept = lines.get(key)
  if (kept?.client === client) return kept.place
  const place = new PlaceLine(client, orgId, key, { signedIn, ...deps })
  lines.set(key, { place, client })
  return place
}

/** A line for one page alone. What it has not sent is asked about like the others. */
export function ownLine(client: AddClient, orgId: string, deps: PlaceLineDeps = {}): AddLine {
  const line: AddLine = new AddLine(client, orgId, { signedIn, ...deps }, {
    changed: () => {
      if (line.isUnsent()) others.add(line)
      else others.delete(line)
      askBeforeClosing()
    },
  })
  return line
}
