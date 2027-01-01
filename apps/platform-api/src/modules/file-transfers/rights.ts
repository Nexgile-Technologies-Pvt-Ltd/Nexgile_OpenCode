/** SHW-8: who may put a file into a workspace, asked when an upload begins and again with every part of it: a right can end while a large file is on its way. */
import type { OrgTx } from '@nexgile/db'
import { mayThere, worksThere } from '@nexgile/platform-client'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { placeFor } from '../runners/access.ts'

export async function requireMayAddFiles(tx: OrgTx, workspaceId: string, userId: string): Promise<void> {
  const target = { workspace_id: workspaceId }
  const place = await placeFor(tx, workspaceId, userId)
  // Not on the access list (an organisation admin who was not added too): the workspace is not theirs to see.
  if (!place) throw new AuthzRefusal('workspace.connect', 'not_workspace_member', 'not_found', { target })
  if (mayThere(place, 'cowork.files.change') || mayThere(place, 'cowork.threads.start')) return
  const message = worksThere(place) ? 'Your roles in the organisation have neither the right "Change files" nor "Start threads", and adding a file needs one of them.' : 'Viewers cannot add files to this workspace.'
  throw new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message })
}
