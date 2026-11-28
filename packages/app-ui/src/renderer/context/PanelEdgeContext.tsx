/**
 * PanelEdgeContext
 *
 * Whether the desktop column this content sits in touches the window's right edge. That column's
 * title row shares the window's top-right corner with the title-bar controls (TitleBarActions and,
 * on Windows, the caption buttons), so PanelHeaderRow keeps the corner free in its own layout.
 *
 * Set where the shell lays its columns out: PanelSlot (content panels), PanelStackContainer (the
 * sidebar and the list) and WorkbenchPane (the code editor). Compact layouts, dialogs rendered
 * outside a column, and content under a column's own title row (reset to false) read false.
 */

import { createContext, useContext } from 'react'

const PanelEdgeContext = createContext(false)

export const PanelRightEdgeProvider = PanelEdgeContext.Provider

/** True inside a desktop column at the window's right edge. */
export function useIsAtRightEdge(): boolean {
  return useContext(PanelEdgeContext)
}
