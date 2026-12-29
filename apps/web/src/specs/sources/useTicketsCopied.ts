/**
 * Whether a ticket can be named as a source here (JSY-3): tickets of the organisation's Jira are copied into the project, and
 * their words may be quoted. Asked only while a form is `open`; until the answer is there, and when there is none, it cannot.
 */
import { useEffect, useState } from 'react'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import type { SourcesClient } from './store'

export function useTicketsCopied(client: SourcesClient, orgId: string, projectId: string | null, open = true): boolean {
  const on = useFlag('specs.tracker_comments', orgId)
  // SGN-10: a guest is not told what the project is connected to
  const isGuest = useOptionalCurrentOrg()?.guest === true
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!on || !open || isGuest || projectId === null) return
    let here = true
    void client.call('specs.trackers.list', { params: { orgId, projectId } }).then(
      ({ enabled, trackers }) => here && setCopied(enabled && trackers.length > 0),
      () => undefined, // the other kinds of sources are there all the same
    )
    return () => {
      here = false
    }
  }, [client, isGuest, on, open, orgId, projectId])
  return on && projectId !== null && copied
}
