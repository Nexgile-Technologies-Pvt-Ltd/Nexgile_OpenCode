/**
 * What somebody just got is there without a reload (QAL): `onNotice` runs when a notification of Specs arrives for the person in this
 * organisation, such as the one that they were given a role on a project. The page of a link that said "Page not found" until then opens,
 * and the list of projects has it. A repeated one asks again, which changes nothing. With null the live connection was cut and is there again:
 * some may have come meanwhile, and nobody says which.
 */
import { useEffect, useRef } from 'react'
import type { NotificationItem } from '@nexgile/platform-client'
import { notificationCenter } from '../../notifications/runtime'
import type { CenterEvent, CenterListener } from '../../notifications/stream'

export interface NoticesFrom {
  subscribe(listener: CenterListener): () => void
}

/** The type of a notification of Specs in this organisation, null when some may have been missed, undefined for anything else. */
export function noticeFor(event: CenterEvent, orgId: string): NotificationItem['type'] | null | undefined {
  if (event.kind === 'resync') return null
  return event.kind === 'notification' && event.item.orgId === orgId && event.item.type.startsWith('specs.') ? event.item.type : undefined
}

/** `isOn` false: nothing is listened to. */
export function useSpecsNotices(orgId: string, isOn: boolean, onNotice: (type: NotificationItem['type'] | null) => void, from: NoticesFrom = notificationCenter): void {
  const latest = useRef(onNotice)
  latest.current = onNotice
  useEffect(
    () =>
      isOn
        ? from.subscribe((event) => {
            const notice = noticeFor(event, orgId)
            if (notice !== undefined) latest.current(notice)
          })
        : undefined,
    [orgId, isOn, from],
  )
}
