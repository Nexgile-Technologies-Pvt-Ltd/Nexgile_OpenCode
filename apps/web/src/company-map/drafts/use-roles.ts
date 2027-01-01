/** Roles that other entries of the map belong to, to choose one for the next. Without an answer the name of a role is typed. */
import { useEffect, useState } from 'react'
import { platform } from '../../shell/platform'

export function useRoles(orgId: string): readonly string[] {
  const [read, setRead] = useState<{ of: string; roles: string[] } | null>(null)
  useEffect(() => {
    const stop = new AbortController()
    platform.call('companyMap.list', { params: { orgId }, query: { limit: 1 } }, { signal: stop.signal })
      .then(({ facets }) => { if (!stop.signal.aborted) setRead({ of: orgId, roles: facets.owners.flatMap(({ value }) => (value?.startsWith('role:') ? [value] : [])) }) }, () => {})
    return () => stop.abort()
  }, [orgId])
  return read?.of === orgId ? read.roles : []
}
