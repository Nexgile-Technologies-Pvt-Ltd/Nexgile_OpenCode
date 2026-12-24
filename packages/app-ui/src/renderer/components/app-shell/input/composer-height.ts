import { getStructuredInputMaxHeight } from './structured-height'

/** The freeform budget includes its action row, not just the editable text. */
export function getComposerMaxHeight(availableHeight: number, mode: 'freeform' | 'structured'): number {
  if (!Number.isFinite(availableHeight)) return mode === 'freeform' ? 584 : 480
  const available = Math.max(0, availableHeight)
  return mode === 'freeform'
    ? Math.min(584, Math.floor(available * 0.66))
    : Math.min(available, getStructuredInputMaxHeight(available))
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
