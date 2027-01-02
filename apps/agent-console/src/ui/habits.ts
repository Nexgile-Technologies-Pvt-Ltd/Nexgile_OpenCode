/**
 * What the whole Console does for the ways in which people use it: how they write, click and read. It comes a moment after the page, because a start has little room
 * (`scripts/size-budget.ts`), and nobody does any of it that early.
 */
import { asSeen } from '@nexgile/agent-spec/signs'
import { installAboveKeyboard } from '@nexgile/ui/above-keyboard'
import { installAnswerInSight } from '@nexgile/ui/answer-in-sight'
import { installAsTyped } from '@nexgile/ui/as-typed'
import { installCutPasteNotice } from '@nexgile/ui/cut-paste'
import { installFieldHistory } from '@nexgile/ui/field-history'
import { installFocusWhileTyping } from '@nexgile/ui/focus-soon'
import { installFrameFocus } from '@nexgile/ui/frame-focus'
import { installHalfDates, type HalfDate } from '@nexgile/ui/half-dates'
import { installInputMethodKeys } from '@nexgile/ui/input-method'
import { watchMovedUnder } from '@nexgile/ui/moved-under'
import { installNumberWheel } from '@nexgile/ui/number-wheel'
import { installOneLinePaste } from '@nexgile/ui/one-line-paste'
import { installPlainCopy } from '@nexgile/ui/plain-copy'
import { installPressThatMoved } from '@nexgile/ui/press-that-moved'
import { installPulledDown } from '@nexgile/ui/pulled-down'
import { watchSecondClick } from '@nexgile/ui/second-click'
import { installRefusedField } from '@nexgile/ui/refused-field'
import { installStrayFiles } from '@nexgile/ui/stray-files'
import { installTakeBack } from '@nexgile/ui/take-back'
import { installTranslatedPage } from '@nexgile/ui/translated-page'
import { installUsualDigits } from '@nexgile/ui/usual-digits'
import type { Address } from '../state/address.ts'
import { watchComingBack } from './came-back.ts'
import './habits.css'

/** `leftOut`: what came along with a key that somebody pasted. Null: a blank. `half`: what a day or a time that is typed half needs. */
export function lookAfterHabits(address: Address, cut: (characters: number, max: number) => string, leftOut: (left: Array<string | null>) => string, half: (what: HalfDate) => string): void {
  // Whoever opens something and goes back finds the page as they left it
  watchComingBack(address)
  // The browser translates the page for whoever reads neither English nor German
  installTranslatedPage()
  installFrameFocus()
  // Somebody presses "Save" and types on in the next field: when the answer comes, the page does not take the keyboard to what came of it
  installFocusWhileTyping()
  // The next person at this computer is not offered what this one looked for
  installFieldHistory()
  // Why something was not done stands below its form, which can be below the window
  installAnswerInSight()
  // A name that is taken is marked at its field, a moment after the press: the keyboard goes there, and its words are read out
  installRefusedField()
  // A 31 February, or a day without its year, is nothing for the browser, and a form would save "no end"
  installHalfDates(half, { below: 'mt-1 max-w-72 text-label font-medium text-destructive', over: 'max-w-72 rounded-lg border border-control bg-paper px-3 py-2 text-label' })
  watchSecondClick()
  // A line that comes into a list by itself moves the next button under the hand
  watchMovedUnder()
  // Whoever leaves a field by pressing "Save" reads what is wrong with it, and those words push the button away while it is held: the press counts
  installPressThatMoved()
  // Who writes Japanese or Chinese picks a word with Enter and gives it up with Escape: neither sends a message nor closes a window
  installInputMethodKeys()
  // and writes 12 as １２, or in Arabic as ١٢
  installUsualDigits()
  // Ctrl+Z brings somebody's own words back after a press that wrote over them
  installTakeBack()
  // The keyboard of a telephone corrects sentences, and no code, no address and no name of a column
  installAsTyped()
  // and an iPhone lays it over the lower half of a dialog
  installAboveKeyboard()
  // A thumb that pulls the page down does not load it again over what was written
  installPulledDown()
  // The wheel of the mouse moves the page, and not the number that the pointer stands on
  installNumberWheel()
  // A file that falls beside its field stays out, instead of taking the place of the page with everything that was written
  installStrayFiles()
  // A name in Arabic is copied without the signs that hold it in its place
  installPlainCopy()
  // Two lines or cells for a field of one line stay two words, a sign that nobody sees does not come along, and a text that is too long does
  // not lose its end without a word. The notice goes first: it looks at what was copied, before the other one puts something else in its place
  installCutPasteNotice(cut, 'm-0 max-w-[min(24rem,calc(100vw-1rem))] rounded-lg border border-subtle bg-floating px-3 py-2 text-label shadow-elev-3', leftOut)
  installOneLinePaste(asSeen)
}
