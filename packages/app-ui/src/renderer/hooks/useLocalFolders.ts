/** Folders of this computer for the cloud (CLI-7): only the desktop app has them, and every window of it shows the same. */
import * as React from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import type { FolderPlaces } from '@nexgile/shared/local-folders'
import { localFoldersAtom } from '@/atoms/local-folders'
import { useChannelAvailable } from './useChannelAvailable'

/** Once for each window. */
export function useWatchLocalFolders(): void {
  const isThere = useChannelAvailable('localFolders:getState')
  const set = useSetAtom(localFoldersAtom)
  React.useEffect(() => {
    const api = window.electronAPI
    if (!isThere || typeof api?.getLocalFolders !== 'function') return
    let isOver = false
    // a change that comes while the first answer is on its way is the newer one
    let isKnown = false
    const off = api.onLocalFoldersChanged(state => { isKnown = true; set(state) })
    void api.getLocalFolders().then(state => { if (!isOver && !isKnown) set(state) }, () => {})
    return () => {
      isOver = true
      off()
    }
  }, [isThere, set])
}

/** Where folders can be given to; null until it is known, and where nothing of it is offered. Asked again when the window comes to the front. */
export function useFolderPlaces(): { places: FolderPlaces | null; again: () => void } {
  const { isOffered, share } = useAtomValue(localFoldersAtom)
  const [places, setPlaces] = React.useState<FolderPlaces | null>(null)
  const [turn, setTurn] = React.useState(0)
  const again = React.useCallback(() => setTurn(current => current + 1), [])
  React.useEffect(() => {
    if (!isOffered) return
    let isOver = false
    const ask = () => void window.electronAPI.getPlacesForLocalFolders().then(answer => { if (!isOver) setPlaces(answer) }, () => {})
    ask()
    window.addEventListener('focus', ask)
    const off = window.electronAPI.onCloudSpecsChanged?.(changed => { if (changed === null) ask() })
    return () => {
      isOver = true
      window.removeEventListener('focus', ask)
      off?.()
    }
  }, [isOffered, turn, share?.id])
  return { places, again }
}
