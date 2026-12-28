/** What is open on the page of a document (PGE-6, `specs.alerts.get`), read again when something of the project changed, and after a while by itself. */
import { useCallback, useEffect, useRef } from 'react'
import type { PageAlerts, PlatformClient } from '@nexgile/platform-client'
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { useLoaded, type Loaded } from '../../settings/components/use-loaded'
import { onProjectEvent } from '../versions/store'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'

export type AlertsClient = Pick<PlatformClient, 'call'>

/** One press can tell of several changes. */
const SETTLE_MS = 250
/** While people type, a document tells of a change every few seconds: not each of them is a reason to ask. */
export const OWN_GAP_MS = 2_000
/** Another document of the project was written: a design is older than its requirements then, and it can wait. */
export const OTHER_GAP_MS = 15_000
/** A page is ready for approval once it was left alone, and a "Not now" is over some day: nothing tells of that. */
export const AGAIN_MS = 5 * 60_000

/** How long after the last read an event may wait; null: nothing beside this page changes with it. */
export function gapOf(event: Pick<ProjectEvent, 'type' | 'documentId'>, documentId: string): number | null {
  if (event.documentId === undefined || event.documentId === documentId) return OWN_GAP_MS
  return event.type === 'document.changed' || event.type === 'document.restored' ? OTHER_GAP_MS : null
}

export const NOTHING_OPEN: PageAlerts = { items: [], total: 0, hidden: [], missing: [] }

/** Whether the person works on the project of the page: what is open on it is not for who only got a link to it. */
export const hasPageAlerts = (ctx: Pick<SpecDocumentContext, 'shared' | 'guest'>): boolean => !ctx.shared && !ctx.guest

export interface OpenAlerts {
  state: Loaded<PageAlerts>
  reload(): void
  refresh(): void
  set(alerts: PageAlerts): void
}

export function usePageAlerts(client: AlertsClient, ctx: SpecDocumentContext): OpenAlerts {
  const { orgId, documentId } = ctx
  const isRead = hasPageAlerts(ctx)
  const { state, reload, refresh, set } = useLoaded<PageAlerts>(`page-alerts:${orgId}:${documentId}:${isRead}`, () =>
    isRead ? client.call('specs.alerts.get', { params: { orgId, documentId } }) : Promise.resolve(NOTHING_OPEN),
  )
  const projectId = isRead ? eventsProjectOf(ctx) : null
  const due = useRef<{ at: number; timer: ReturnType<typeof setTimeout> } | null>(null)
  const readAt = useRef(0)
  /** Soon, but not again before `gap` is over. */
  const again = useCallback(
    (gap: number) => {
      const now = Date.now()
      const at = Math.max(now + SETTLE_MS, readAt.current + gap)
      if (due.current && due.current.at <= at) return
      if (due.current) clearTimeout(due.current.timer)
      const timer = setTimeout(() => {
        due.current = null
        readAt.current = Date.now()
        refresh()
      }, at - now)
      due.current = { at, timer }
    },
    [refresh],
  )
  useEffect(() => {
    if (projectId === null) return
    let isDropped = false
    const stop = onProjectEvent(
      orgId,
      projectId,
      (event) => {
        const gap = gapOf(event, documentId)
        if (gap !== null) again(gap)
      },
      undefined,
      (status) => {
        if (status === 'reconnecting') isDropped = true
        else if (status === 'open' && isDropped) {
          isDropped = false
          again(OWN_GAP_MS)
        }
      },
    )
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') refresh()
    }, AGAIN_MS)
    // what somebody hid for themselves is told to nobody, so their other tab hears of it when they look at it
    const look = () => {
      if (document.visibilityState !== 'hidden') again(OWN_GAP_MS)
    }
    document.addEventListener('visibilitychange', look)
    return () => {
      stop()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
      if (due.current) clearTimeout(due.current.timer)
      due.current = null
    }
  }, [orgId, projectId, documentId, again, refresh])
  return { state, reload, refresh, set }
}
