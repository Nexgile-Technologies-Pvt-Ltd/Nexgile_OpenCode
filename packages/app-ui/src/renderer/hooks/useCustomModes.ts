import * as React from 'react'
import { effectiveCustomModes, type ModeConfig, type ModesListing } from '@nexgile/shared/modes'
import { rememberCustomModeNames } from '@/components/app-shell/input/mode-text'

/** Sent on `window` after Settings → Modes changes a mode, so the composer's lists re-read them. */
export const MODES_CHANGED_EVENT = 'nexgile:modes-changed'

export function notifyModesChanged(): void {
  window.dispatchEvent(new CustomEvent(MODES_CHANGED_EVENT))
}

export interface UseCustomModesResult {
  listing: ModesListing | null
  /**
   * Custom modes and the built-in modes with changed texts: pass as `customModes` to
   * `getAllModes` (the mode picker, the `/` menu).
   */
  customModes: ModeConfig[]
  refresh: () => Promise<ModesListing | null>
}

/**
 * The custom modes of a workspace and folder (MSH-05): Global (`custom_modes.yaml`) and the
 * folder's `.nexgilemodes`, plus the agent files, `.roomodes` and `.kilocodemodes` (MSH-06). Re-read
 * when a mode file changes on disk, when the window regains focus and when Settings → Modes saves a change.
 */
export function useCustomModes(workspaceId: string | null | undefined, workingDirectory?: string): UseCustomModesResult {
  const [listing, setListing] = React.useState<ModesListing | null>(null)
  const requestRef = React.useRef(0)

  const refresh = React.useCallback(async (): Promise<ModesListing | null> => {
    if (!workspaceId || !window.electronAPI?.listModes) return null
    const request = ++requestRef.current
    try {
      const next = await window.electronAPI.listModes(workspaceId, workingDirectory)
      rememberCustomModeNames(next.customModes)
      if (request === requestRef.current) setListing(next)
      return next
    } catch (error) {
      console.warn('[useCustomModes] Failed to list modes:', error)
      return null
    }
  }, [workspaceId, workingDirectory])

  React.useEffect(() => {
    void refresh()
    const onChange = () => { void refresh() }
    window.addEventListener('focus', onChange)
    window.addEventListener(MODES_CHANGED_EVENT, onChange)
    // A mode file or rules folder changed on disk (MSH-06): the server watches them
    const stopWatching = window.electronAPI?.onModesChanged?.((changed) => { if (changed === workspaceId) onChange() })
    return () => {
      window.removeEventListener('focus', onChange)
      window.removeEventListener(MODES_CHANGED_EVENT, onChange)
      stopWatching?.()
    }
  }, [refresh, workspaceId])

  const customModes = React.useMemo(
    () => (listing ? effectiveCustomModes(listing.customModes, listing.modePrompts) : []),
    [listing],
  )

  return { listing, customModes, refresh }
}
