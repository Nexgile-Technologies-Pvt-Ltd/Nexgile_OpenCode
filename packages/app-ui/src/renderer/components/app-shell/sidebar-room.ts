import { useCallback, useEffect, useReducer } from 'react'

/**
 * Whether the sidebar is open. While the host shows something of its own beside the app and the columns would get too narrow (`isTight`: the editor in the
 * browser, SHW-6), the sidebar makes room; it comes back when that goes. Somebody who opens or closes it meanwhile decides for themselves, and only what
 * they chose is `kept`.
 */
export interface SidebarRoom {
  kept: boolean
  makesRoom: boolean
  hasChosen: boolean
}
export type SidebarRoomNews = { choice: boolean | ((isVisible: boolean) => boolean) } | { isBeside: boolean; isTight: boolean }

export const sidebarIsVisible = ({ kept, makesRoom }: SidebarRoom): boolean => kept && !makesRoom

export function sidebarRoom(room: SidebarRoom, news: SidebarRoomNews): SidebarRoom {
  if ('choice' in news) {
    const { choice } = news
    return { kept: typeof choice === 'function' ? choice(sidebarIsVisible(room)) : choice, makesRoom: false, hasChosen: true }
  }
  if (!news.isBeside) return { ...room, makesRoom: false, hasChosen: false }
  return news.isTight && !room.hasChosen ? { ...room, makesRoom: true } : room
}

export function useSidebarRoom(first: () => boolean, { isBeside, isTight }: { isBeside: boolean; isTight: boolean }) {
  const [room, tell] = useReducer(sidebarRoom, null, () => ({ kept: first(), makesRoom: false, hasChosen: false }))
  useEffect(() => { tell({ isBeside, isTight }) }, [isBeside, isTight])
  const setVisible = useCallback((choice: boolean | ((isVisible: boolean) => boolean)) => { tell({ choice }) }, [])
  return { isVisible: sidebarIsVisible(room), kept: room.kept, setVisible }
}
