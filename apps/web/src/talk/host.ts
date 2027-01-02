/** Who may talk with the agent (EVR-4), and the way to it from a chat of a workspace. Small: every page with a button loads it. */
import { memberAllows } from '@nexgile/platform-client'
import type { HostTalk } from '@/host/types'
import { useFlagOffByDefault } from '../shell/flags'
import { useCurrentOrg } from '../shell/OrgRoute'
import { navigateShell } from '../shell/router'
import { askToTalk, talkPath } from './way-in'

/** A talk costs the organisation money, and who only reads could tell an agent nothing: so it is for whoever may make a workspace, as at the platform. */
export function useMayTalk(): boolean {
  const org = useCurrentOrg()
  return useTalkSwitch(org.orgId) && !org.guest && memberAllows(org, 'workspace.create')
}
/** For a page that only those see who may make a workspace. */
export const useTalkSwitch = (orgId: string): boolean => useFlagOffByDefault('cloud.voice_talk', orgId) === 'on'

/** What the shared app of a workspace shows of it. `mayTalk`: known where the app is mounted, which has no organisation around it. */
export const hostTalk = (orgSlug: string, workspaceId: string, mayTalk: boolean): HostTalk => ({
  useIsOffered: () => mayTalk,
  open(about) {
    askToTalk()
    navigateShell(talkPath(orgSlug, { workspaceId, ...about }))
  },
})
