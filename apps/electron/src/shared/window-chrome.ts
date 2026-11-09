/**
 * Window chrome geometry shared by the main process (window creation) and the renderer (layout).
 *
 * On Windows the native title bar is hidden: the 48px panel headers act as the title bar and
 * Windows draws its caption buttons (minimize / maximize / close) over their top-right corner.
 */

/** The title row: matches the 48px panel headers (PanelHeader `h-12`) */
export const TITLE_BAR_HEIGHT = 48

/** Caption-button strip height: 1px short of the row, so the row's bottom hairline runs under it */
export const TITLE_BAR_OVERLAY_HEIGHT = TITLE_BAR_HEIGHT - 1

/** Width Windows reserves for the three caption buttons at 100% zoom (3 × 46px) */
export const TITLE_BAR_OVERLAY_WIDTH = 138
