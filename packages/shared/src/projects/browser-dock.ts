/**
 * The id of a project's own Browser panel (beside its chat). Until the coordinator has a chat of its own, the panel gives
 * this id where a chat's would stand, so what is done in it can still find the project. Browser-safe.
 */
const PREFIX = 'project:'

export const projectBrowserDockId = (workspaceId: string, projectId: string): string => `${PREFIX}${workspaceId}:${projectId}`

/** The project a panel's id names, or null for a chat's id. */
export function projectOfBrowserDock(id: string): string | null {
  if (!id.startsWith(PREFIX)) return null
  return id.slice(id.lastIndexOf(':') + 1) || null
}
