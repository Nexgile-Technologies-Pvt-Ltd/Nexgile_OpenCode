/**
 * What the reader may do in the project of the open page changes while it is open: somebody gives them another role in the
 * project or in the organisation, or the project's system is switched off. The page follows within a second, so that no button stays whose press is refused. Words that
 * the reader has just written are never taken away by that: while a field holds some, the page stays as it is and says so.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { tellProjectEvent, type ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { serverNow } from '../../server-clock'
import { sessionStore } from '../../shell/session'
import { isOwnRole, useProjectEventsOf } from '../design-docs/links-store'

/** The changes of the project itself that everybody's page shows: its name, who sees it, that it can only be read, and who has Security findings in the menu. */
const PROJECT_VERBS: ReadonlySet<string> = new Set(['specs.project.updated', 'specs.closing.closed', 'specs.closing.reopened', 'specs.security_contacts.changed'])

export const concernsReader = (event: Pick<ProjectEvent, 'objectType' | 'objectId' | 'verb'>, me?: string): boolean => isOwnRole(event, me) || PROJECT_VERBS.has(event.verb)

/** Whether two answers say the same of the project, apart from when it was changed last. */
export function isSameProject(a: SpecProjectDetail, b: SpecProjectDetail): boolean {
  const said = ({ updatedAt: _, ...project }: SpecProjectDetail) => JSON.stringify(project)
  return a === b || said(a) === said(b)
}

/** Something that was allowed is not any more, or only on a part of the project. */
export const losesRights = (before: SpecProjectDetail, now: SpecProjectDetail): boolean =>
  before.allowed.some((action) => !now.allowed.includes(action)) || (now.areas !== undefined && before.areas === undefined)

export interface RightsNews {
  /** What the server says now. */
  project: SpecProjectDetail
  about: 'role' | 'onlyRead' | 'canChange' | 'other'
  isLess: boolean
  /** The page still shows what was before, because of the words in its fields. */
  isWaiting: boolean
}

/** Says whether the reader may do something else in the project now: for an effect that reads an answer again which has rights of its own, such as `allowed` or `mayChoose`. */
export const rightsIn = ({ myRole, allowed, areas, switchedOff }: Pick<SpecProjectDetail, 'myRole' | 'allowed' | 'areas' | 'switchedOff'>): string => JSON.stringify([myRole, allowed, areas !== undefined, switchedOff !== undefined])

/** What to tell the reader, or null when nothing changed for them. */
export function newsOf(before: SpecProjectDetail, now: SpecProjectDetail, hasWords: boolean): RightsNews | null {
  const isLess = losesRights(before, now)
  const isMore = losesRights(now, before)
  if (!isLess && !isMore && before.myRole === now.myRole) return null
  const about = now.switchedOff && !before.switchedOff ? 'onlyRead' : before.switchedOff && !now.switchedOff ? 'canChange' : before.myRole !== now.myRole ? 'role' : 'other'
  return { project: now, about, isLess, isWaiting: isLess && hasWords }
}

const NO_WORDS: ReadonlySet<string> = new Set(['search', 'checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'hidden'])

/** A field with words that would be lost with it. What is looked for and what the agent is asked stay, and the live text keeps its own. */
function keepsWords(field: EventTarget | null): field is HTMLInputElement | HTMLTextAreaElement {
  if (field instanceof HTMLInputElement) {
    if (NO_WORDS.has(field.type) || ['searchbox', 'combobox'].includes(field.getAttribute('role') ?? '')) return false
  } else if (!(field instanceof HTMLTextAreaElement)) return false
  return !field.closest('search, [role="search"], [data-agent-drawer], [data-home-ask]')
}

/** Whether a field that the reader wrote in still holds words. */
function useWrittenWords(): () => boolean {
  const written = useRef(new Set<HTMLInputElement | HTMLTextAreaElement>())
  useEffect(() => {
    const onInput = ({ target }: Event) => {
      if (keepsWords(target)) written.current.add(target)
    }
    document.addEventListener('input', onInput, true)
    return () => document.removeEventListener('input', onInput, true)
  }, [])
  return useCallback(() => {
    for (const field of written.current) if (!field.isConnected || field.value.trim() === '') written.current.delete(field)
    return written.current.size > 0
  }, [])
}

export interface Hold {
  /** The page keeps what it shows because of the words in its fields, although the reader may do less. */
  isHeld: boolean
  /** What the reader may do in the project, as the page shows it. */
  shown: string
  /** A field that the reader wrote in still holds words. */
  hasWords(): boolean
}
export const RightsHold = createContext<Hold>({ isHeld: false, shown: '', hasWords: () => false })

/** Whether an answer allows less than the one before it: a list of actions, or a yes that became a no. */
export const allowsLess = (before: unknown, now: unknown): boolean =>
  Array.isArray(before) && Array.isArray(now) ? before.some((action) => !now.includes(action)) : before === true && now === false

/**
 * For a page whose own answers say what the reader may do: `now`, or what it was before while the page keeps what it shows. Such an answer may
 * know of a new role a moment before the project does, when the page was just read again for another reason: words are not taken away by that either.
 */
export function useHeldRights<T>(now: T): T {
  const { isHeld, shown, hasWords } = useContext(RightsHold)
  const before = useRef({ rights: now, shown })
  const isSooner = before.current.shown === shown && allowsLess(before.current.rights, now) && hasWords()
  if (!isHeld && !isSooner) before.current = { rights: now, shown }
  return before.current.rights
}

/** The open texts that are written live: they hear at once what the reader may do, and let the page follow when no word is at risk. */
let liveTexts = 0

/**
 * Called by the editor of such a text. `isTold`: the server says there what the reader may do. It says nothing new of a text that nobody can write
 * in now (approved, or writing together is off), whatever becomes of the reader's role: then the page finds out as the others do.
 */
export function useTellsRights(isTold: boolean): void {
  useEffect(() => {
    if (!isTold) return
    liveTexts++
    return () => void liveTexts--
  }, [isTold])
}

export interface OwnRights {
  news: RightsNews | null
  /** For `RightsHold`. */
  isHeld: boolean
  /** A field that the reader wrote in still holds words. */
  hasWords(): boolean
  /** Reads the project again and lets the page follow. `staysOpen`: a project that is gone changes nothing. */
  renew(staysOpen?: boolean): Promise<void>
  /** The same when no event says so, because the project's stream is refused: the lists of the page hear of a change here. */
  check(): Promise<void>
  /** The page follows although fields hold words. */
  update(): void
  close(): void
}

/**
 * `project`: what the page shows, null while it shows none. `look` asks the server, and answers null when there is nothing to
 * show. `isLiveText`: the page's text tells by itself what the reader may do, and the page stays when the project is gone.
 */
export function useOwnRights({ orgId, project, look, replace, isLiveText, renewSession = sessionStore.refresh }: {
  orgId: string
  project: SpecProjectDetail | null
  look: (staysOpen: boolean) => Promise<SpecProjectDetail | null>
  replace: (project: SpecProjectDetail) => void
  isLiveText: boolean
  /** Reads again who the reader is in their organisations: the role there may be what changed, and some buttons go by it. */
  renewSession?: () => Promise<void>
}): OwnRights {
  const [news, setNews] = useState<RightsNews | null>(null)
  const [isAsking, setAsking] = useState(false)
  const hasWords = useWrittenWords()
  const latest = useRef(project)
  latest.current = project
  /** Whether the reader may do something else now. */
  const readAgain = async (staysOpen = isLiveText): Promise<boolean> => {
    // the page's own lists hear of it in the same moment, and may answer sooner
    if (hasWords()) setAsking(true)
    const now = await look(staysOpen)
    setAsking(false)
    const before = latest.current
    if (!now || !before || now.id !== before.id) return false
    if (isSameProject(before, now)) {
      setNews((shown) => (shown?.isWaiting ? null : shown))
      return false
    }
    const next = newsOf(before, now, hasWords())
    if (!next?.isWaiting) replace(now)
    if (next && !next.isWaiting) void renewSession()
    if (next && (!isLiveText || next.isWaiting)) setNews(next)
    else setNews((shown) => (shown?.isWaiting ? null : shown))
    return next !== null
  }
  const renew = async (staysOpen?: boolean) => void (await readAgain(staysOpen))
  /** Beside an open text, which hears by itself what the reader may do: the page takes over what else changed, such as the project's name. */
  const follow = async () => {
    const now = await look(true)
    const before = latest.current
    if (now && before && now.id === before.id && !isSameProject(before, now) && newsOf(before, now, false) === null) replace(now)
  }
  useProjectEventsOf(orgId, typeof (globalThis as { EventSource?: unknown }).EventSource === 'function' ? project?.id ?? null : null, (event) => concernsReader(event), () => {
    void (isLiveText && liveTexts > 0 ? follow() : renew())
  })
  const shown = news && news.project.id === project?.id ? news : null
  return {
    news: shown,
    isHeld: isAsking || shown?.isWaiting === true,
    hasWords,
    renew,
    async check() {
      const isNews = await readAgain()
      const me = sessionStore.snapshot().session?.user.id
      if (!isNews || !latest.current || !me) return
      tellProjectEvent({ id: '1', type: 'member.changed', verb: 'specs.member.access_changed', objectType: 'member', objectId: me, at: new Date(serverNow()).toISOString() }, orgId, latest.current.id)
    },
    update() {
      if (!news) return
      replace(news.project)
      void renewSession()
      setNews(null)
    },
    close: () => setNews(null),
  }
}
