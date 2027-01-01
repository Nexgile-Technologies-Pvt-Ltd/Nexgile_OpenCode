/** The people of the organisation, for a form that names one (`PersonInput`): read once `isWanted`, and again after a change of the place. */
import { useEffect, useState } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import type { PeopleLoad } from '../components/PersonPicker'
import { loadOrgPeople } from '../org-people'

export function useOrgPeople(client: Pick<PlatformClient, 'call'>, orgId: string, isWanted = true): PeopleLoad {
  const [people, setPeople] = useState<PeopleLoad>({ status: 'loading' })
  const [times, setTimes] = useState(0)
  useEffect(() => {
    if (!isWanted) return
    let live = true
    setPeople({ status: 'loading' })
    loadOrgPeople(client, orgId).then(
      (value) => live && setPeople({ status: 'ready', value }),
      (error: unknown) => live && setPeople({ status: 'error', error, again: () => setTimes((n) => n + 1) }),
    )
    return () => {
      live = false
    }
  }, [client, orgId, isWanted, times])
  return people
}
