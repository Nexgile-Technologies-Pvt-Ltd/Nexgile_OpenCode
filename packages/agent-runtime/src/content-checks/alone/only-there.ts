import { type OrganizationRules, type TriedGap, USUAL_CHECK_PLACES } from '@nexgile/agent-spec/content-rules'
import type { ContentPlace } from '../../contracts/index.ts'
import { OUTSIDE_PLACES } from '../kinds.ts'
import type { ContentPolicy } from '../policy.ts'

/** What only a Runtime can look for in this text: the subjects, which a model of its area finds, and the servers in the network of the company. */
export function onlyInARuntime(place: ContentPlace, policy: ContentPolicy, organization: OrganizationRules | null): TriedGap[] {
  const places: ContentPlace[] = OUTSIDE_PLACES.has(place) ? [place, 'to_model'] : [place]
  const isHere = (of: readonly ContentPlace[]): boolean => of.some((one) => places.includes(one))
  return [
    ...policy.topics.filter((topic) => isHere(topic.places)).map(({ name }): TriedGap => ({ gap: 'topic', name, why: 'not_here' })),
    ...Object.entries(organization?.checks ?? {}).filter(([, check]) => isHere(check.places ?? USUAL_CHECK_PLACES)).map(([name]): TriedGap => ({ gap: 'server', name, why: 'not_here' })),
  ]
}
