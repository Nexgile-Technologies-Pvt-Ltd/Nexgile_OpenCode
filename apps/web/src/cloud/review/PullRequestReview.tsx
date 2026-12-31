/**
 * PRQ-1: what the shared app draws under each card of a pull request: nothing while `cloud.auto_review` is off, else `ReviewPart`, which is loaded when the
 * first card asks for it.
 */
import { lazy, Suspense, type ComponentType } from 'react'
import type { HostPullRequestReviewProps } from '@/host/types'
import type { MemberStanding } from '@nexgile/platform-client'
import { useFlagOffByDefault } from '../../shell/flags'

// a part that cannot be loaded leaves the card as it was; the next page load tries again
const ReviewOfPullRequest = lazy((): Promise<{ default: ComponentType<HostPullRequestReviewProps & { orgId: string; who: MemberStanding }> }> => import('./ReviewPart').catch(() => ({ default: () => null })))

/** The component for one organisation, given to the shared app when it mounts. */
export function pullRequestReview({ orgId, who }: { orgId: string; who: MemberStanding }): ComponentType<HostPullRequestReviewProps> {
  return function PullRequestReview(props) {
    if (useFlagOffByDefault('cloud.auto_review', orgId) !== 'on') return null
    return (
      <Suspense fallback={null}>
        <ReviewOfPullRequest {...props} orgId={orgId} who={who} />
      </Suspense>
    )
  }
}
