/**
 * EAS-3: going through feedback one after the other. The address of a message says which list it is gone through in:
 *
 * - `…/feedback/FB-12?status=new&q=checkout` (or `?view=list`): the list of all feedback with these filters, in its order;
 * - `…/feedback/FB-12?in=THM-3`: what people said in that theme, in the order of its page;
 * - `…/feedback/FB-12`, as links have it: all that are new.
 *
 * What was read last is where a person stands when they come back to the list (`components/walk/last-read.ts`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { THEME_KEY_PATTERN, type FeedbackItem, type SpecProjectDetail, type Theme } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { useNoteRead } from '../components/walk/last-read'
import { useWalk } from '../components/walk/WalkSteps'
import type { Walk, WalkRef, WalkSource, WalkState } from '../components/walk/walk-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useKept } from '../menu/menu-choices'
import { feedbackItemPath, feedbackPath, themePath } from '../paths'
import { ALL_FEEDBACK, asksForList, feedbackProblem, filtersOfSearch, NO_FILTERS, searchOfFilters, SOURCE_KEYS, STATUS_KEYS, type InboxFilters } from './model'

/** Which list a message is gone through in. */
export type WalkedList = { of: 'list'; filters: InboxFilters } | { of: 'theme'; themeKey: string } | { of: 'new' }

export function listOfSearch(search: string): WalkedList {
  if (asksForList(search)) return { of: 'list', filters: filtersOfSearch(search) }
  const themeKey = new URLSearchParams(search).get('in')
  return themeKey && THEME_KEY_PATTERN.test(themeKey) ? { of: 'theme', themeKey } : { of: 'new' }
}

/** What stands in the address of each message of the list. */
export function searchOfList(list: WalkedList): string {
  if (list.of === 'list') return searchOfFilters(list.filters) || ALL_FEEDBACK
  return list.of === 'theme' ? `?in=${encodeURIComponent(list.themeKey)}` : ''
}

/** The address of the list itself. */
export function pathOfList(orgSlug: string, projectKey: string, list: WalkedList): string {
  return list.of === 'theme' ? themePath(orgSlug, projectKey, list.themeKey) : feedbackPath(orgSlug, projectKey, searchOfList(list))
}

/** "Feedback: New, checkout". A theme that was not read yet, or is gone, is not named. */
export function nameOfList(list: WalkedList, themes: readonly Theme[] | null, t: TFunction): string {
  if (list.of === 'new') return t('specs.feedback.walk.new')
  if (list.of === 'theme') return themes?.find((theme) => theme.key === list.themeKey)?.title ?? list.themeKey
  const { status, theme, source, days, query } = list.filters
  const said = [
    status && t(STATUS_KEYS[status]),
    theme && (theme === 'none' ? t('specs.feedback.filters.noTheme') : (themes?.find((one) => one.id === theme)?.title ?? t('specs.feedback.walk.oneTheme'))),
    source && t(SOURCE_KEYS[source]),
    days && t('specs.feedback.filters.lastDays', { count: days }),
    query.trim(),
  ].filter(Boolean)
  return said.length === 0 ? t('specs.feedback.desk.menu.allFeedback') : t('specs.feedback.walk.filtered', { filters: said.join(', ') })
}

const refOf = ({ id, key, title }: WalkRef): WalkRef => ({ id, key, title })

export interface FeedbackWalk {
  walk: Walk<FeedbackItem>
  state: WalkState
  list: WalkedList
  /** Where the list is. */
  back: string
  name: string
  /** The page has read a message, or changed it. */
  onItem(item: FeedbackItem): void
}

/** What is read once and may change: whoever asks before it is there waits for it. */
class Known<T> {
  private now: T | null = null
  private readonly waiting: ((value: T) => void)[] = []
  is(value: T): void {
    this.now = value
    for (const go of this.waiting.splice(0)) go(value)
  }
  value(): Promise<T> {
    return this.now === null ? new Promise((go) => this.waiting.push(go)) : Promise.resolve(this.now)
  }
}

/** `themes`: those of the project, for the name of the list and the id of a theme; null while they are read. */
export function useFeedbackWalk({ org, project, client, itemKey, search, themes }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; itemKey: string; search: string; themes: readonly Theme[] | null }): FeedbackWalk {
  const { t } = useTranslation()
  const { orgId, slug } = org
  const { id: projectId, key: projectKey } = project
  const list = useMemo(() => listOfSearch(search), [search])
  // The walk stays the same one when the themes come: another one would forget what was pressed until then
  const [known] = useState(() => new Known<readonly Theme[]>())
  useEffect(() => {
    if (themes) known.is(themes)
  }, [known, themes])
  const source = useMemo((): WalkSource<FeedbackItem> => {
    const { status, theme, source: way, days, query } = list.of === 'list' ? list.filters : { ...NO_FILTERS, ...(list.of === 'new' ? { status: 'new' as const } : {}) }
    const filters = { ...(status ? { status } : {}), ...(theme ? { theme } : {}), ...(way ? { source: way } : {}), ...(days ? { days } : {}), ...(query.trim() ? { query: query.trim() } : {}) }
    return {
      async around(at) {
        const themeId = list.of === 'theme' ? ((await known.value()).find((theme) => theme.key === list.themeKey)?.id ?? null) : null
        // the list of a theme that is gone has nothing in it
        if (list.of === 'theme' && themeId === null) return { total: 0, ahead: 0, isIn: false, previous: [], next: [] }
        return client.call('specs.feedback.around', { params: { orgId, projectId }, query: { at, ...(themeId ? { saidIn: themeId } : filters) } })
      },
      async read(ref) {
        try {
          return (await client.call('specs.feedback.get', { params: { orgId, itemId: ref.id } })).item
        } catch (error) {
          const found = feedbackProblem(error)
          if (found.gone || found.notAllowed) return null
          throw error
        }
      },
      // Back leads to the list, not through all that was read
      open: (key) => navigateShell(feedbackItemPath(slug, projectKey, key, search), { replace: true, byLink: true }),
    }
  }, [client, orgId, projectId, slug, projectKey, list, search, known])
  const [walk, state] = useWalk(source, itemKey)
  // its theme is gone, or came back
  const isThere = list.of !== 'theme' || themes === null || themes.some((theme) => theme.key === list.themeKey)
  useEffect(() => {
    if (walk.snapshot().place !== null) void walk.look()
  }, [walk, isThere])
  const back = pathOfList(slug, projectKey, list)
  useNoteRead(back, itemKey, state.key === itemKey ? state.place : null)
  const onItem = useCallback((item: FeedbackItem) => walk.knows(refOf(item), item), [walk])
  return { walk, state, list, back, name: nameOfList(list, themes, t), onItem }
}

/** Whether the next message opens by itself once this one is decided. On, until the person says otherwise; it is kept in this browser. */
export function useOpensNext(): [boolean, (on: boolean) => void] {
  const { session } = useSession()
  const userId = session?.user.id
  const [value, set] = useKept(userId ? `nexgile.specs.feedbackNext.${userId}` : null)
  return [value !== 'off', useCallback((on: boolean) => set(on ? 'on' : 'off'), [set])]
}

/** The themes of the project, once more after each `round`. */
export function useThemes(client: SpecsClient, orgId: string, projectId: string, round?: unknown): readonly Theme[] | null {
  const [themes, setThemes] = useState<readonly Theme[] | null>(null)
  const mine = useRef(0)
  useEffect(() => {
    const asked = ++mine.current
    client.call('specs.themes.list', { params: { orgId, projectId }, query: {} }).then(
      (answer) => { if (asked === mine.current) setThemes(answer.items) },
      () => {},
    )
    return () => { mine.current++ }
  }, [client, orgId, projectId, round])
  return themes
}
