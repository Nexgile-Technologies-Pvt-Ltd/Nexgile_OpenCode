/**
 * Text of several lines or cells, pasted into a field of one line. A browser takes the line breaks out and joins the
 * words ("Save the basketShow the basket"), and leaves the tab that stands between two cells of a table: nobody sees it,
 * and the form then says that a title is one line. Here a break or a tab becomes one space, and those at the ends go, as
 * after a cell of Excel. One listener for every field of a page; a field that handles the paste by itself is left
 * alone, and so is the password of somebody's account.
 *
 * Signs that nobody sees, which a text brings along from a chat, a web page or a PDF, go too: a name with one is refused, a search with one
 * finds nothing, and nobody can take out what they do not see. Of a key and of an address, what stands around it goes as well (`pasted-key.ts`,
 * `pasted-address.ts`).
 *
 * It also puts in what a field reads out of the clipboard in another way (`paste-instead.ts`), and in every field an address that a mail
 * program wrapped as the one it leads to (`straight-address.ts`).
 */
import { insertAsStep } from './one-step'
import { textOfPaste } from './paste-instead'
import { pastedEmail, pastedWebAddress } from './pasted-address'
import { pastedKey, type PastedKey } from './pasted-key'
import { straightAddresses } from './straight-address'

const BREAK = /[\t\n\v\f\r\u0085\u2028\u2029]/
const FIELDS = new Set(['text', 'search', 'email', 'url', 'tel'])
/** A word as long as this that goes on in the next line is a key or an address that something broke in two. */
const LONG_WORD = 40

/** Marks that say where a line may break in Thai, and from which side a comma in Hebrew is read. A line of its own needs none, and a name with one is refused. */
const MARKS = /[\u061c\u200b\u200e\u200f]/g

/** What a person sees in a text that they copied: `asSeen` of `@nexgile/agent-spec/signs`, once the page has it. */
let seen = (text: string): string => text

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

const isFor = (field: HTMLInputElement, what: 'url' | 'email'): boolean => field.type === what || field.inputMode === what

/**
 * A field for the key of something else (`key-field.ts`): only there the browser may put nothing that it has saved. Also while the person looks at
 * what they wrote: then it is a field of type `text`. Firefox gives the property `autocomplete` only for some of the words.
 */
const isForKey = (field: EventTarget | null): field is HTMLInputElement => field instanceof HTMLInputElement && (field.type === 'password' || field.type === 'text') && field.getAttribute('autocomplete') === 'new-password'

/** The key that a paste puts in a field for one (`key-field.ts`); null for every other field, also for the password of an account. */
export function keyForField(event: ClipboardEvent): PastedKey | null {
  const field = event.target
  return !event.defaultPrevented && isForKey(field) && !field.readOnly && !field.disabled ? pastedKey(seen(textOfPaste(event))) : null
}

/** The text that a paste puts in the field it goes to; null where the page has taken the paste itself, or it is no field for text. */
export function textForField(event: ClipboardEvent): string | null {
  const key = keyForField(event)
  if (key) return key.text
  const line = oneLineField(event)
  if (line) {
    const text = oneLine(seen(straightAddresses(textOfPaste(event))).replace(MARKS, ''))
    return isFor(line, 'url') ? pastedWebAddress(text) : isFor(line, 'email') ? pastedEmail(text) : text
  }
  const field = event.target
  return !event.defaultPrevented && field instanceof HTMLTextAreaElement && !field.readOnly && !field.disabled ? straightAddresses(textOfPaste(event)) : null
}

export function installOneLinePaste(asSeen?: (text: string) => string): () => void {
  if (asSeen) seen = asSeen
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
