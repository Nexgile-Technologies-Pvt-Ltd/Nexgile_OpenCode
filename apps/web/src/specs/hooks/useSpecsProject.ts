/**
 * The Specs pages' data (SPC-16 step 2), through `@nexgile/platform-client` and SPC-02's project event stream:
 *
 * - `useSpecsProjects(orgId)`: the organisation's projects, every page, read again on window focus and every 30 s
 *   (the event stream is per project, so the home polls: a project someone added you to shows without a reload);
 * - `useArchivedProjects(orgId)`: SPJ-2's archived projects the person may restore, read with the home's projects;
 * - `useSpecsProject(orgId, key)`: one project by its key (`GET …/spec-projects/by-key/:key`), with `allowed`;
 * - `useProjectSpecs(orgId, projectId)`: the project's specs, every page (500 at most);
 * - `useProjectEvents(orgId, projectId, onChange)`: `subscribeProjectEvents`, calling `onChange` (at most every
 *   250 ms, and every 3 s once they keep coming: `looks-in-a-row.ts`) after an event and after the stream reconnected
 *   (events may have been missed while it was down);
 * - `useAgentsAtWorkEvents(orgId, projectId, onChange)`: when something changes that agents do in the project (SHL-4), over the same stream;
 * - `useOwnRights` (use-own-rights.ts): the project is read again when the reader's role on it changes, and the page follows;
 * - `useProjectAccess(orgId, projectId, check)`: `check` runs when the server refused that stream, which is how an open
 *   page learns within seconds that the person's access to the project is over (docs/specs/guests.md, "Ending an access").
 *
 * The stores are kept per organisation (and project) for the tab, so going back to a page shows its rows at once and
 * reads them again; signing out forgets them all. Nothing is kept across organisations: every key holds the
 * organisation id.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { PlatformClient, Spec, SpecArchivedProjectItem, SpecProjectDetail, SpecProjectListItem } from '@nexgile/platform-client'
import { noteOwnRole, notePageIsAbout, subscribeProjectEvents, type ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { platform } from '../../shell/platform'
import { aheadOr, lookAhead } from '../../shell/read-ahead'
import { sessionStore } from '../../shell/session'
import { byTitle, compareNames } from '../by-name'
import { ListStore, ListStoreCache, type ListSnapshot } from '../list-store'
import { specsProblem } from '../specs-errors'
import { lookSoon } from './looks-in-a-row'
import { changesSpecs, useChoicesRound } from './use-choices'
import { useComesBack } from './use-comes-back'
import { useListNotRead } from './use-list-not-read'
import { useSpecsNotices } from './use-notices'

export type SpecsClient = Pick<PlatformClient, 'call'>

/** How often an open Specs home reads the projects again (and on focus). */
export const PROJECTS_REFRESH_MS = 30_000
/** 100 a page; SPC-01 allows 200 projects in an organisation, so three pages hold them all. */
export const PROJECT_PAGES_MAX = 3
/** 100 a page; SPC-01 allows 500 specs in a project. */
export const SPEC_PAGES_MAX = 10
export const specsCache = new ListStoreCache()

// Signing out (or a 401) forgets every organisation's projects and specs
sessionStore.subscribe(() => {
  if (sessionStore.snapshot().state === 'signed-out') specsCache.clear()
})

/** The projects, newest activity first; ties by name, then key. */
export function sortProjects(items: readonly SpecProjectListItem[]): SpecProjectListItem[] {
  return [...items].sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt) || compareNames(a.name, b.name) || a.key.localeCompare(b.key))
}

export function projectsStore(orgId: string, client: SpecsClient = platform): ListStore<SpecProjectListItem> {
  return specsCache.get(`projects:${orgId}`, () => new ListStore<SpecProjectListItem>(
    cursor => client.call('specs.projects.list', { params: { orgId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }),
    PROJECT_PAGES_MAX,
  ))
}

/** SPJ-2: the archived projects the person may restore (the server lists only those), newest archived first. */
export function archivedProjectsStore(orgId: string, client: SpecsClient = platform): ListStore<SpecArchivedProjectItem> {
  return specsCache.get(`archived-projects:${orgId}`, () => new ListStore<SpecArchivedProjectItem>(
    cursor => client.call('specs.projects.listArchived', { params: { orgId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }),
    PROJECT_PAGES_MAX,
  ))
}

export function specsStore(orgId: string, projectId: string, client: SpecsClient = platform): ListStore<Spec> {
  return specsCache.get(`specs:${orgId}:${projectId}`, () => new ListStore<Spec>(
    cursor => client.call('specs.specs.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }),
    SPEC_PAGES_MAX,
  ))
}

function useListStore<T>(store: ListStore<T>): ListSnapshot<T> {
  useEffect(() => {
    void store.start()
  }, [store])
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}

export function useSpecsProjects(orgId: string, client?: SpecsClient): { snapshot: ListSnapshot<SpecProjectListItem>; store: ListStore<SpecProjectListItem> } {
  const store = useMemo(() => projectsStore(orgId, client), [orgId, client])
  const snapshot = useListStore(store)
  usePeriodicRefresh(() => void store.refresh(), PROJECTS_REFRESH_MS)
  // somebody was given a role: the project is there at once
  useSpecsNotices(orgId, true, (type) => (type === null || type === 'specs.member.added') && void store.refresh())
  return { snapshot, store }
}

/** SPJ-2: the archived projects, read with the home's projects (on focus and every 30 s). */
export function useArchivedProjects(orgId: string, client?: SpecsClient): { snapshot: ListSnapshot<SpecArchivedProjectItem>; store: ListStore<SpecArchivedProjectItem> } {
  const store = useMemo(() => archivedProjectsStore(orgId, client), [orgId, client])
  const snapshot = useListStore(store)
  usePeriodicRefresh(() => void store.refresh(), PROJECTS_REFRESH_MS)
  return { snapshot, store }
}

export function useProjectSpecs(orgId: string, projectId: string, client?: SpecsClient): { snapshot: ListSnapshot<Spec>; store: ListStore<Spec> } {
  const store = useMemo(() => specsStore(orgId, projectId, client), [orgId, projectId, client])
  return { snapshot: useListStore(store), store }
}

/** The project's specs for a list to choose from: by name, and as they are called now. A form says in the place of the choice when they could not be read (`SpecsNotRead`). */
export function useSpecsByName(orgId: string, projectId: string, client?: SpecsClient): Spec[] {
  const { snapshot: { items }, store } = useProjectSpecs(orgId, projectId, client)
  useListNotRead(store, 'specs')
  const round = useChoicesRound(orgId, projectId, changesSpecs)
  useEffect(() => {
    if (round > 0) void store.refresh()
  }, [round, store])
  return useMemo(() => byTitle(items), [items])
}

export type ProjectState =
  | { status: 'loading' }
  | { status: 'ready'; project: SpecProjectDetail }
  /** No such key in the organisation, or a project the person may not see (both 404). */
  | { status: 'notFound' }
  | { status: 'error'; error: unknown }

/**
 * What a page shows after a reading of its project that failed; `now` itself when it stays as it is. A page that is open stays
 * while the server cannot be asked: with it would go what the person typed offline and the server did not take, and the only
 * offer to copy it (`UnsentChangesBanner`).
 */
export function afterFailedReading(now: ProjectState, error: unknown, isAgain: boolean): ProjectState {
  if (isAgain && now.status === 'ready' && specsProblem(error).retryable === true) return now
  return (error as { status?: unknown } | null)?.status === 404 ? { status: 'notFound' } : { status: 'error', error }
}

/**
 * Reads a project by key; `reload()` reads it again (after a 403, or after its settings changed), and once more until the server
 * answers. `look()` asks for it too, and changes the page only when the person may not open the project any more: any other
 * failure answers null. What it answers is not shown yet (`replace`). With `staysOpen` the page stays also then.
 */
export function useSpecsProject(orgId: string, key: string, client: SpecsClient = platform): { state: ProjectState; reload(): Promise<void>; look(staysOpen?: boolean): Promise<SpecProjectDetail | null>; replace(project: SpecProjectDetail): void } {
  const id = `${orgId}:${key}`
  // What the address asked for while this page was still on its way (read-ahead.ts) stands there from the first moment
  const [state, setState] = useState<{ id: string; value: ProjectState }>(() => {
    const project = lookAhead(client, 'project', id)
    return { id, value: project ? { status: 'ready', project } : { status: 'loading' } }
  })
  /** What the page shows may not hold any more: the last reading of it failed. */
  const [isOld, setIsOld] = useState(false)
  const sequence = useRef(0)
  const looks = useRef(0)

  const load = useCallback(async (quiet: boolean) => {
    const mine = ++sequence.current
    const read = () => client.call('specs.projects.getByKey', { params: { orgId, key } })
    if (!quiet && !lookAhead(client, 'project', id)) setState({ id, value: { status: 'loading' } })
    try {
      const project = quiet ? await read() : await aheadOr(client, 'project', id, read)
      if (mine !== sequence.current) return
      setState(now => (now.id === id && now.value.status === 'ready' && now.value.project === project ? now : { id, value: { status: 'ready', project } }))
      setIsOld(false)
    } catch (error) {
      if (mine !== sequence.current) return
      setState(now => {
        const shown: ProjectState = now.id === id ? now.value : { status: 'loading' }
        const value = afterFailedReading(shown, error, quiet)
        return value === shown ? now : { id, value }
      })
      setIsOld(true)
    }
  }, [client, id, key, orgId])

  const look = useCallback(async (staysOpen = false) => {
    const shown = sequence.current
    const mine = ++looks.current
    const isNewest = () => shown === sequence.current && mine === looks.current
    try {
      const project = await client.call('specs.projects.getByKey', { params: { orgId, key } })
      return isNewest() ? project : null
    } catch (error) {
      const status = (error as { status?: unknown } | null)?.status
      if (!staysOpen && isNewest() && (status === 404 || status === 403)) setState({ id, value: { status: 'notFound' } })
      return null
    }
  }, [client, id, key, orgId])

  useEffect(() => {
    void load(false)
  }, [load])
  // a page that shows the failure asks again itself
  useComesBack(isOld && state.id === id && state.value.status === 'ready' ? { key: 'specs.project.errors.unavailable' } : null, () => load(true))

  // A state of another project (the key changed) is never shown: loading until this one answers
  const shown: ProjectState = state.id === id ? state.value : { status: 'loading' }
  // before anything on the page opens the project's event stream, which happens in effects
  if (shown.status === 'ready') noteOwnRole(shown.project.id, shown.project.myRole)
  return {
    state: shown,
    reload: () => load(true),
    look,
    replace: (project) => {
      // an answer that is still on its way is older
      sequence.current++
      setState({ id, value: { status: 'ready', project } })
    },
  }
}

/** What `useProjectEvents` needs of SPC-02's `subscribeProjectEvents` (tests pass a fake). */
export type SubscribeEvents = typeof subscribeProjectEvents

/**
 * Calls `onChange` after events of the project (at most every 250 ms, and less often in a long row of them: `LooksInARow`) and after the
 * stream came back from a drop.
 * Does nothing where the browser has no `EventSource`. `readAt`: the server was asked for what the page shows
 * then, before the page could listen (`read-ahead.ts`; the page says so with `notePageRead`): it reads once more only when the stream does not
 * tell all that came since. `isAbout`: which changes it follows soonest where many people have the
 * project open (`crowd.ts`); without it the ones that the page is about (`usePageIsAbout`).
 */
export function useProjectEvents(orgId: string, projectId: string | null, onChange: () => void, subscribe: SubscribeEvents = subscribeProjectEvents, readAt?: number, isAbout?: (e: ProjectEvent) => boolean): void {
  const latest = useRef(onChange)
  latest.current = onChange
  const readBefore = useRef(readAt)
  // Asked at each event: a page that has just learned which thing it shows would drop the look that is about to come if it listened anew
  const about = useRef(isAbout)
  about.current = isAbout
  const knowsAbout = isAbout !== undefined
  useEffect(() => {
    if (!projectId || typeof (globalThis as { EventSource?: unknown }).EventSource !== 'function') return
    let dropped = false
    const at = readBefore.current
    readBefore.current = undefined
    const { soon, stop } = lookSoon(() => latest.current())
    const stream = subscribe(orgId, projectId, soon, {
      ...(knowsAbout ? { isAbout: (e: ProjectEvent) => about.current?.(e) ?? false } : {}),
      ...(at !== undefined ? { readAt: at } : {}),
      onStatus: (status) => {
        if (status === 'reconnecting') dropped = true
        if (status === 'open' && dropped) {
          dropped = false
          soon()
        }
      },
    })
    return () => {
      stop()
      stream.close()
    }
  }, [orgId, projectId, subscribe, knowsAbout])
}

/** For `isAbout`: sums over the whole project, such as the numbers in the menu. Each change may move them, and no single one is what the person waits for. */
export const isOnlySums = (): boolean => false

/** The page shows this one thing: where many people have the project open, it follows its changes sooner than all others. Ids that are not known yet are left out. */
export function usePageIsAbout(projectId: string, ids: ReadonlyArray<string | null | undefined>): void {
  const known = ids.filter((id) => id).join(' ')
  useEffect(() => (known ? notePageIsAbout(projectId, known.split(' ')) : undefined), [projectId, known])
}

/** Runs `check` each time the server refused the project's event stream; `projectId` null watches nothing. */
export function useProjectAccess(orgId: string, projectId: string | null, check: () => void, subscribe: SubscribeEvents = subscribeProjectEvents): void {
  const latest = useRef(check)
  latest.current = check
  useEffect(() => {
    if (!projectId || typeof (globalThis as { EventSource?: unknown }).EventSource !== 'function') return
    const stream = subscribe(orgId, projectId, () => {}, { onRefused: () => latest.current() })
    return () => stream.close()
  }, [orgId, projectId, subscribe])
}

/** Calls `onChange` at each change of what agents do in the project; `projectId` null hears nothing. After a drop of the stream `useProjectEvents` calls. */
export function useAgentsAtWorkEvents(orgId: string, projectId: string | null, onChange: () => void, subscribe: SubscribeEvents = subscribeProjectEvents): void {
  const latest = useRef(onChange)
  latest.current = onChange
  useEffect(() => {
    if (!projectId || typeof (globalThis as { EventSource?: unknown }).EventSource !== 'function') return
    const stream = subscribe(orgId, projectId, () => {}, { onAgentsAtWork: () => latest.current() })
    return () => stream.close()
  }, [orgId, projectId, subscribe])
}
