/**
 * What somebody just got is there without a reload (QAL): `onNotice` runs when a notification of Specs arrives for the person in this
 * organisation, such as the one that they were given a role on a project. The page of a link that said "Page not found" until then opens,
 * and the list of projects has it. A repeated one asks again, which changes nothing.
 */
import { useEffect, useRef } from 'react'
import type { NotificationItem } from '@nexgile/platform-client'
import { notificationCenter } from '../../notifications/runtime'
import type { CenterListener } from '../../notifications/stream'

export interface NoticesFrom {
  subscribe(listener: CenterListener): () => void
}

/** `isOn` false: nothing is listened to. */
export function useSpecsNotices(orgId: string, isOn: boolean, onNotice: (type: NotificationItem['type']) => void, from: NoticesFrom = notificationCenter): void {
  const latest = useRef(onNotice)
  latest.current = onNotice
  useEffect(
    () =>
      isOn
        ? from.subscribe((event) => {
            if (event.kind === 'notification' && event.item.orgId === orgId && event.item.type.startsWith('specs.')) latest.current(event.item.type)
          })
        : undefined,
    [orgId, isOn, from],
  )
}
