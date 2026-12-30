/**
 * What every field of the Console does for whoever writes in it. It comes a moment after the page, because a start has little room
 * (`scripts/size-budget.ts`), and nobody writes that early.
 */
import { installCutPasteNotice } from '@nexgile/ui/cut-paste'
import { installInputMethodKeys } from '@nexgile/ui/input-method'
import { installOneLinePaste } from '@nexgile/ui/one-line-paste'
import { installUsualDigits } from '@nexgile/ui/usual-digits'

export function lookAfterWriting(cut: (characters: number, max: number) => string): void {
  // Who writes Japanese or Chinese picks a word with Enter and gives it up with Escape: neither sends a message nor closes a window
  installInputMethodKeys()
  // and writes 12 as １２, or in Arabic as ١٢
  installUsualDigits()
  // Two lines or cells for a field of one line stay two words, and a text that is too long does not lose its end without a word
  installOneLinePaste()
  installCutPasteNotice(cut, 'm-0 max-w-[min(24rem,calc(100vw-1rem))] rounded-lg border border-subtle bg-floating px-3 py-2 text-label shadow-elev-3')
}
