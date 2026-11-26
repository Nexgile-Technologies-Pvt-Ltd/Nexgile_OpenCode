import { createContext } from 'react'

/** Portal destination shared by a popup and any nested menus it opens. */
export const PopupPortalContainer = createContext<HTMLElement | undefined>(undefined)
