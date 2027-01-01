/** The tab Drafts says how many entries the map has and how many wait, as the other tabs do. `turn`: something came in, so they are read again. */
import { memberAllows } from '@nexgile/platform-client'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useSayFacts } from '../facts'
import { useStepFacts } from '../use-step-facts'

export function useSayCounts(turn: unknown = null): void {
  const org = useCurrentOrg()
  const mayWrite = memberAllows(org, 'company_map.write')
  const { entries, waiting } = useStepFacts(platform, org.orgId, false, turn)
  useSayFacts(entries == null ? null : { entries, waiting: mayWrite ? waiting ?? null : null, mayWrite })
}
