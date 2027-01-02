import { getStructuredInputMaxHeight } from './structured-height'

/** The freeform budget includes its action row, not just the editable text. */
export function getComposerMaxHeight(availableHeight: number, mode: 'freeform' | 'structured'): number {
  if (!Number.isFinite(availableHeight)) return mode === 'freeform' ? 584 : 480
  const available = Math.max(0, availableHeight)
  return mode === 'freeform'
    ? Math.min(584, Math.floor(available * 0.66))
    : Math.min(available, getStructuredInputMaxHeight(available))
}

/**
 * The most height of the text alone, where the chat scrolls as a whole: the rows around the text stand in full there, so the box as a whole
 * has no limit. Half of what the box may take anywhere else: two lines at least, as the box is told 255 px there or more.
 */
export function composerTextMaxHeight(composerMaxHeight: number): number {
  return Math.floor(composerMaxHeight / 2)
}

/** A one-line message box with its row of buttons, and a two-line notice above it. */
const COMPOSER_WITH_NOTICE_HEIGHT = 168

/**
 * Whether the notices about the folder (trust it, review its hooks) show above the message box. With the Browser
 * panel, the chat and the terminal in one narrow column the composer gets some 110 px: a notice there left no line to
 * type in. The notice is back as soon as there is room.
 */
export function composerFitsNotices(maxHeight: number): boolean {
  return maxHeight >= COMPOSER_WITH_NOTICE_HEIGHT
}

/**
 * The least that a box on a page of its own may take (the chat without a workspace). In a low window (a phone on its side, a page at
 * 200 %) the notice above it and the hint below it left some 100 px to the box and its row of buttons, and the line to type in was cut.
 * Such a page scrolls as a whole, so there is room; the chat pane of a workspace may be low beside other panels and keeps its share.
 */
export function composerOnPageMaxHeight(maxHeight: number): number {
  return Math.max(COMPOSER_WITH_NOTICE_HEIGHT, maxHeight)
}
