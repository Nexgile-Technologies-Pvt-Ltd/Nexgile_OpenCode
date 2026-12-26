import type { ConnectionMember } from '@nexgile/shared/protocol'
import { staysLocal } from '../../../transport/routed-client'
import type { ElectronAPI } from '../../../shared/types'
import { channelMinRole } from '../channel-roles'
import type { AppHost } from '../types'

/**
 * Who the person is in the window's workspace (HND-05). Several people share a cloud workspace, so the desktop needs
 * there what the web app's page knows: the person, to tell their own messages, empty chats and returned words from a
 * colleague's, and their role, to hide what the runner would refuse. The runner gateway names both when the window
 * connects. A workspace on this computer has neither, and every control.
 */
export function createDesktopMember(
  api: Pick<ElectronAPI, 'getActiveCloudMember' | 'onActiveCloudWorkspaceChanged' | 'onTransportConnectionStateChanged'>,
): Pick<AppHost, 'workspaceAccess' | 'memberId' | 'minRoleOf' | 'onMemberChanged'> {
  let member: ConnectionMember | null = api.getActiveCloudMember?.() ?? null
  const listeners = new Set<() => void>()
  const read = () => {
    const next = api.getActiveCloudMember?.() ?? null
    if (next?.id === member?.id && next?.role === member?.role) return
    member = next
    for (const listener of listeners) listener()
  }
  api.onActiveCloudWorkspaceChanged?.(read)
  api.onTransportConnectionStateChanged?.(read)
  return {
    get workspaceAccess() { return member?.role },
    get memberId() { return member?.id },
    // A channel this computer answers is the person's own, whatever their role in the workspace
    minRoleOf: (channel) => (staysLocal(channel) ? undefined : channelMinRole(channel)),
    onMemberChanged: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
