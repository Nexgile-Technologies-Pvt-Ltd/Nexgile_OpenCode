/**
 * Text of several lines or cells, pasted into a field of one line. A browser takes the line breaks out and joins the
 * words ("Save the basketShow the basket"), and leaves the tab that stands between two cells of a table: nobody sees it,
 * and the form then says that a title is one line. Here a break or a tab becomes one space, and those at the ends go, as
 * after a cell of Excel. One listener for every field of the web app; a field that handles the paste by itself is left
 * alone, and so are passwords.
 *
 * It also puts in what a field reads out of the clipboard in another way (`paste-instead.ts`), and in every field an address that a mail
 * program wrapped as the one it leads to (`straight-address.ts`).
 */
import { insertAsStep } from './one-step'
import { textOfPaste } from './paste-instead'
import { straightAddresses } from './straight-address'

const BREAK = /[\t\n\v\f\r\u0085\u2028\u2029]/
const FIELDS = new Set(['text', 'search', 'email', 'url', 'tel'])
/** A word as long as this that goes on in the next line is a key or an address that something broke in two. */
const LONG_WORD = 40

export function oneLine(text: string): string {
  if (!BREAK.test(text)) return text
  return text.replace(/[\s\u0085]+/g, (gap, at: number) => {
    if (!BREAK.test(gap)) return gap
    if (at === 0 || at + gap.length === text.length) return ''
    const before = text.slice(Math.max(0, at - LONG_WORD), at)
    return /^[\r\n]+$/.test(gap) && before.length === LONG_WORD && !/\s/.test(before) ? '' : ' '
  })
}

/** The field of one line that a paste goes to, where the page has not taken the paste itself. */
export function oneLineField(event: ClipboardEvent): HTMLInputElement | null {
  const field = event.target
  return !event.defaultPrevented && field instanceof HTMLInputElement && FIELDS.has(field.type) && !field.readOnly && !field.disabled ? field : null
}

/** The text that a paste puts in the field it goes to; null where the page has taken the paste itself, or it is no field for text. */
export function textForField(event: ClipboardEvent): string | null {
  if (oneLineField(event)) return oneLine(straightAddresses(textOfPaste(event)))
  const field = event.target
  return !event.defaultPrevented && field instanceof HTMLTextAreaElement && !field.readOnly && !field.disabled ? straightAddresses(textOfPaste(event)) : null
}

export function installOneLinePaste(): () => void {
  const pasted = (event: ClipboardEvent) => {
    const text = textForField(event)
    if (text === null || text === (event.clipboardData?.getData('text/plain') ?? '')) return
    // as if it was typed: the page hears of it, `maxLength` holds, and one step back takes it out again, and nothing else. A browser that
    // does not take it pastes in its own way.
    if (!text || insertAsStep(text)) event.preventDefault()
  }
  document.addEventListener('paste', pasted)
  return () => document.removeEventListener('paste', pasted)
}
