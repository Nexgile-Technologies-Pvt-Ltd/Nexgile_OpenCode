/** RUL-3.2: the features and the people a dialog chooses from, read when one opens. */
import type { RuleCheckAreas } from '@nexgile/platform-client'
import { useLoaded } from '../../settings/components/use-loaded'
import type { SpecsClient } from '../hooks/useSpecsProject'

const NEVER = new Promise<never>(() => {})

export function useAreas(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string, wanted: boolean) {
  return useLoaded<RuleCheckAreas>(`rule-areas:${projectId}:${wanted}`, () => (wanted ? client.call('specs.ruleChecks.areas', { params: { orgId, projectId } }) : NEVER))
}
