import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import type { WorkspaceAccess } from './types'

/** The lowest workspace role RUN-10's table gives a channel; undefined for a channel it does not limit. */
export function channelMinRole(channel: string): WorkspaceAccess | undefined {
  return cloudChannel(channel)?.minRole
}
