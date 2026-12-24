/**
 * What a cloud workspace lets a source reach (`setSourcePlace`, #1184): the folders of `sources:create`'s check and the
 * hosts of `cloud-workspace:check-egress`, for the sources that the agent adds by writing their files.
 */
import type { SourcePlace } from '@nexgile/shared/sources'
import type { AllowEntry } from '../egress-allow-list.ts'
import { gatewayAllowList } from '../providers/endpoint-check.ts'
import { checkedHostRefusal } from './check-egress.ts'
import { insideCloudWorkspace, ONLY_WORKSPACE_FOLDERS } from './local-folder-guard.ts'

export function cloudSourcePlace(workspaceRoot: () => string | null, allow: () => readonly AllowEntry[] = () => gatewayAllowList()): SourcePlace {
  return {
    refusesFolder: async path => ((await insideCloudWorkspace(path, workspaceRoot())) ? null : ONLY_WORKSPACE_FOLDERS),
    refusesHost: text => checkedHostRefusal(allow(), text),
  }
}
