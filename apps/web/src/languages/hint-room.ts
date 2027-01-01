/**
 * EVR-5: room for the hint in a search field, which is cut where it does not fit. The fields have a width that holds the English hint; other languages need more.
 * In English this is nothing, so that the fields stay as they are.
 */
import type { CSSProperties } from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'

/** A sign of Chinese, Japanese or Korean is as wide as two letters. */
const WIDE = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/g

/** For the box around the field: a letter takes at most 0.5rem, its sign and its edges 3.5rem. It keeps a margin of its own on a phone. */
export function hintRoom(hint: string): CSSProperties | undefined {
  if (!shownLocale()) return undefined
  return { minWidth: `min(calc(100% - 2rem), ${(hint.length + (hint.match(WIDE)?.length ?? 0)) / 2 + 3.5}rem)` }
}
