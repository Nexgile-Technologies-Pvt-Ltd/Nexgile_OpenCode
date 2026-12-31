/** Where dictated words go (EVR-3): at the caret, with a space where one belongs, whether the field is React's or an editor's. */
import { joinSpoken } from '@nexgile/shared/dictation'
import type { Words } from './session'

/** Goes on with a word: no space between it and the words before the caret. */
const OPENS = /[(["'“„‘«¿¡/@#-]$/

/**
 * What is written at the caret for `words`. `before` is what stands before it, `last` what was dictated last: the end of its sentence is written only
 * while it still stands right there, so a full stop never lands in something that was typed meanwhile.
 */
export function wordsAt(before: string, after: string, { end, text }: Words, last: string): string {
  const closing = end && last && before.endsWith(last) ? end : ''
  if (!text) return closing
  const front = before + closing
  const joined = OPENS.test(front) ? front + text : joinSpoken(front, text)
  const added = joined.slice(before.length)
  return /^[\p{L}\p{N}]/u.test(after) ? joinSpoken(added, after.charAt(0)).slice(0, -1) : added
}

/** `value` with the words at `at`, and where the caret is then. */
export function insertWords(value: string, at: number, words: Words, last: string): { value: string; at: number; added: string } {
  const added = wordsAt(value.slice(0, at), value.slice(at), words, last)
  return { value: value.slice(0, at) + added + value.slice(at), at: at + added.length, added }
}

export type Field = HTMLTextAreaElement | HTMLInputElement | HTMLElement

const isTextControl = (field: Field): field is HTMLTextAreaElement | HTMLInputElement => field.tagName === 'TEXTAREA' || field.tagName === 'INPUT'

/** The text around the caret of an editor, in the paragraph where it is. */
function aroundCaret(field: HTMLElement): { before: string; after: string } {
  const selection = field.ownerDocument.getSelection()
  if (!selection?.rangeCount || !field.contains(selection.anchorNode)) return { before: field.textContent ?? '', after: '' }
  const caret = selection.getRangeAt(0)
  const start = caret.startContainer
  const near = start.nodeType === Node.ELEMENT_NODE ? (start as Element) : start.parentElement
  const block = near?.closest('p,li,h1,h2,h3,h4,h5,h6,td,th,blockquote,pre,div') ?? field
  const place = field.contains(block) ? block : field
  const range = field.ownerDocument.createRange()
  range.selectNodeContents(place)
  range.setEnd(caret.startContainer, caret.startOffset)
  const before = range.toString()
  range.selectNodeContents(place)
  range.setStart(caret.endContainer, caret.endOffset)
  return { before, after: range.toString() }
}

/** Writes the words into the field and answers what was written. The page hears of it as of typing, and one step of undo takes it back. */
export function insertIntoField(field: Field, words: Words, last: string): string {
  if (!field.isConnected) return ''
  const isFocused = field.ownerDocument.activeElement === field
  if (isTextControl(field)) {
    const from = field.selectionStart ?? field.value.length
    const to = field.selectionEnd ?? from
    const added = wordsAt(field.value.slice(0, from), field.value.slice(to), words, last)
    if (!added) return ''
    // A field that is not focused, and a browser without the command, get the words as a program writes them
    if (!isFocused || !field.ownerDocument.execCommand('insertText', false, added)) {
      field.setRangeText(added, from, to, 'end')
      field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: added }))
    }
    return added
  }
  const { before, after } = aroundCaret(field)
  const added = wordsAt(before, after, words, last)
  if (!added) return ''
  if (!isFocused) field.focus({ preventScroll: true })
  field.ownerDocument.execCommand('insertText', false, added)
  return added
}
