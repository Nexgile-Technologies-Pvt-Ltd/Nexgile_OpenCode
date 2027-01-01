/**
 * A tab that does not read the entries itself (Sources, Drafts, Quality) says how many the map has and how many wait, as the other tabs do. `turn`: something came in, so they are read again.
 * They are too when something changes in the map while the tab is open: what somebody does on it, such as saying that a column has a new name, decides entries as well.
 */
import { useCallback, useMemo, useState } from 'react'
import { memberAllows } from '@nexgile/platform-client'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { useSayFacts } from './facts'
import { useMapEvents } from './live'
import { useStepFacts } from './use-step-facts'
import { useSeldom } from './versions/use-versions'

export function useSayCounts(turn: unknown = null): void {
  const org = useCurrentOrg()
  const mayWrite = memberAllows(org, 'company_map.write')
  const [changed, setChanged] = useState(0)
  useMapEvents(platform, org.orgId, useSeldom(useCallback(() => setChanged((last) => last + 1), [])))
  const either = useMemo(() => ({ turn, changed }), [turn, changed])
  const { entries, waiting } = useStepFacts(platform, org.orgId, false, either)
  useSayFacts(entries == null ? null : { entries, waiting: mayWrite || memberAllows(org, 'company_map.approve') ? waiting ?? null : null, mayWrite })
}
