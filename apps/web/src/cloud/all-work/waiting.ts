/** How many chats and threads wait for the person (CLI-8), beside the ways to the list of all work. What asks for it loads when it is shown. */
import { useEffect, useState } from 'react'
import type { HostAllWork } from '@/host/types'
import { useFlagOffByDefault } from '../../shell/flags'
import { navigateShell } from '../../shell/router'
import { useKnownSession, type Membership } from '../../shell/session'

const NONE: Membership[] = []

export const allWorkPath = (orgSlug: string, goesToNext = false): string => `/o/${encodeURIComponent(orgSlug)}/agents/work${goesToNext ? '?next' : ''}`

/** Null: this organisation has no such list. In all organisations of the person, as in the list. */
export function useWaiting(orgId: string): number | null {
  const isOffered = useFlagOffByDefault('cloud.handoff', orgId) === 'on'
  const memberships = useKnownSession().session?.memberships ?? NONE
  const [waiting, setWaiting] = useState(0)
  useEffect(() => {
    if (!isOffered) return
    let stop: (() => void) | null = null
    let isOver = false
    void import('./cloud-work').then(({ countWork }) => { if (!isOver) stop = countWork(orgId, memberships, setWaiting) }, () => { /* The number is missing, not the way there */ })
    return () => {
      isOver = true
      stop?.()
    }
  }, [isOffered, orgId, memberships])
  return isOffered ? waiting : null
}

/** What the shared app of a workspace shows of it. */
export const hostAllWork = (orgId: string, orgSlug: string): HostAllWork => ({
  useWaiting: () => useWaiting(orgId),
  open: goesToNext => navigateShell(allWorkPath(orgSlug, goesToNext)),
})
