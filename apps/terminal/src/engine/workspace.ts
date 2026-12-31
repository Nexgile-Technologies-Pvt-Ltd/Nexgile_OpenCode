/** The first start on a computer that never had the desktop app: the same first workspace as the app makes. Called by the process that holds the lock. */
import { join } from 'node:path'
import { addWorkspace, getWorkspaces } from '@nexgile/shared/config'
import { getDefaultWorkspacesDir } from '@nexgile/shared/workspaces'

export function ensureWorkspace(): void {
  if (getWorkspaces().length > 0) return
  addWorkspace({ rootPath: join(getDefaultWorkspacesDir(), 'my-workspace'), name: 'My Workspace' })
}
