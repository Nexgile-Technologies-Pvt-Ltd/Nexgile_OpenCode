/**
 * Whether the pages of a project have an agent for this person: not in an organisation that uses no AI (Settings > AI), and not for a guest
 * whose organisation lets its guests work without it (SGN-10). Everything that leads to the agent goes by this one answer: its panel, the
 * button in the bar, its key and the question box of the home.
 */
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { guestMayAsk, useAgentReadiness, type ReadinessClient } from './readiness'

export function useMayAsk(org: Pick<CurrentOrg, 'orgId' | 'guest'> | null, projectId: string, client: ReadinessClient = platform): boolean {
  const usesAi = useFlag('cloud.ai', org?.orgId ?? null)
  const readiness = useAgentReadiness(org?.guest ? client : null, org?.orgId ?? '', projectId)
  return usesAi && guestMayAsk(org?.guest, readiness)
}
