import { useEffect, useState } from 'react'
import type { SpecCodeOwners } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'

/** How long the list of people waits for the owners: they are a help, and a list that is read already does not change its order. */
export const OWNERS_WAIT_MS = 2_000

/**
 * RPO-12: the owners of the code that a spec speaks of, where somebody is asked to review it. Null while the answer is
 * waited for; none when there is no answer in time.
 */
export function useReviewOwners(client: Pick<SpecsClient, 'call'>, orgId: string, specId: string): SpecCodeOwners['owners'] | null {
  const [owners, setOwners] = useState<SpecCodeOwners['owners'] | null>(null)
  useEffect(() => {
    const say = (found: SpecCodeOwners['owners']) => setOwners((now) => now ?? found)
    let open = true
    const timer = window.setTimeout(() => say([]), OWNERS_WAIT_MS)
    client.call('specs.codeOwners.ofSpec', { params: { orgId, specId } }).then(
      (found) => open && say(found.owners),
      () => open && say([]),
    )
    return () => {
      open = false
      window.clearTimeout(timer)
    }
  }, [client, orgId, specId])
  return owners
}
