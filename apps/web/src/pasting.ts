/**
 * What happens to what somebody pastes into a field of the app, and the words about what does not go in; Ctrl+Z in a field in which the page has
 * written too; on a phone, a code that the keyboard leaves as it was typed, a window that stands above it, and a page that a thumb does not pull away from under what was written. It comes behind the first page, because nobody does either before it, and the start has little room (`scripts/check-web-bundle-budgets.ts`).
 */
import { asSeen } from '@nexgile/agent-spec/signs'
import { installAboveKeyboard } from '@nexgile/ui/above-keyboard'
import { installAsTyped } from '@nexgile/ui/as-typed'
import { installCutPasteNotice } from '@nexgile/ui/cut-paste'
import { installOneLinePaste } from '@nexgile/ui/one-line-paste'
import { installPulledDown } from '@nexgile/ui/pulled-down'
import { installTakeBack } from '@nexgile/ui/take-back'
import type { i18n as I18n } from 'i18next'
import { formatNumber } from './format'

export function installPasting(i18n: I18n): () => void {
  const removals = [
    installCutPasteNotice(
      (cut, max) => i18n.t('web.pasteCut', { count: cut, cut: formatNumber(cut), max: formatNumber(max) }),
      'm-0 max-w-[min(24rem,calc(100vw-1rem))] rounded-md border border-border bg-background px-3 py-2 text-label text-foreground shadow-elev-2',
      (left) => i18n.t('web.pasteLeft', { what: left.map((one) => one ?? i18n.t('web.pasteLeft.blank')).join(', ') }),
    ),
    installOneLinePaste(asSeen),
    installTakeBack(),
    installAsTyped(),
    installAboveKeyboard(),
    installPulledDown(),
  ]
  return () => removals.forEach((remove) => remove())
}
