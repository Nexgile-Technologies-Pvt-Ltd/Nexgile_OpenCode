import * as React from 'react'

/**
 * Asks again when a setting of the workspace was changed elsewhere: by somebody else who works in it, or in another window. Before, an open
 * page kept the modes, the suggestions for a first message and the folder that it had read at its start until it was loaded again.
 * The window that made the change is not told: its parts tell each other (`WORKSPACE_SETTINGS_CHANGED_EVENT`), and what somebody is
 * pressing right now must not jump back to what was saved a moment before.
 */
export function useSettingsOfOthers(workspaceId: string | null | undefined, readAgain: () => void): void {
  const latest = React.useRef(readAgain)
  latest.current = readAgain
  React.useEffect(() => {
    if (!workspaceId) return
    return window.electronAPI?.onWorkspaceSettingsChanged?.((changed) => { if (changed === workspaceId) latest.current() })
  }, [workspaceId])
}
