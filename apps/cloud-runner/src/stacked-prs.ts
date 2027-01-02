/**
 * Stacks of pull requests (PRQ-10, docs/cloud/stacked-pull-requests.md): on while the platform says that `cloud.stacked_prs` is on for the organisation. The
 * coordinator has its tool for them only then, so its list of tools is made anew when that changes.
 */
import type { setSessionRuntimeHooks } from '@nexgile/server-core/sessions'
import { invalidateToolLists } from '@nexgile/shared/code-graph'
import { isFeatureEnabled, onEnabledFeaturesChanged } from './disabled-features.ts'

const isOn = () => isFeatureEnabled('cloud.stacked_prs')

export function stackedPullRequests(): NonNullable<Parameters<typeof setSessionRuntimeHooks>[0]['stackedPullRequests']> {
  let wasOn = isOn()
  onEnabledFeaturesChanged(() => {
    if (isOn() === wasOn) return
    wasOn = !wasOn
    invalidateToolLists()
  })
  return { isOn }
}
