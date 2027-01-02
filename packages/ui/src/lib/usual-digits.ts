/** The nought of each kind of digits that a keyboard writes: full-width (Japanese, Chinese, Korean), Arabic, Persian and Urdu, Hindi, Bengali, Thai. */
const NOUGHTS = [0xff10, 0x660, 0x6f0, 0x966, 0x9e6, 0xe50]
const OTHERS: Readonly<Record<string, string>> = { '．': '.', '，': ',', '－': '-', '−': '-', 'ー': '-', '＋': '+', '\u3000': ' ', '٫': '.', '٬': ',' }
const UNUSUAL = /[\uff10-\uff19\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\u09e6-\u09ef\u0e50-\u0e59．，－−ー＋\u3000٫٬]/g

/** `１２.５`, `٣٫٥` and `१२` with the digits that every reader of numbers here knows. The length stays the same. */
export const usualDigits = (text: string): string => text.replace(UNUSUAL, (sign) => {
  const nought = NOUGHTS.find((first) => sign.charCodeAt(0) >= first && sign.charCodeAt(0) <= first + 9)
  return nought === undefined ? OTHERS[sign]! : String(sign.charCodeAt(0) - nought)
})

/** A field for a number, or for the code of a sign-in: it says so itself, because a phone shows its keys by the same word. One that can take a minus says it apart (number-keys.ts). */
const isForNumbers = (target: EventTarget | null): target is HTMLInputElement => target instanceof HTMLInputElement && target.type === 'text' && (target.inputMode === 'numeric' || target.inputMode === 'decimal' || target.dataset.takesNumber !== undefined)

/** `ｏｗｎｅｒ＠ａｃｍｅ．ｔｅｓｔ` as an address is written. Letters of a name in another script stay, and so does the length. */
export const usualLetters = (text: string): string =>
  text.replace(/[\uff01-\uff5e]/g, (sign) => String.fromCharCode(sign.charCodeAt(0) - 0xfee0)).replace(/[。｡]/g, '.').replace(/\u3000/g, ' ')

const isForAddresses = (target: EventTarget | null): target is HTMLInputElement =>
  target instanceof HTMLInputElement && (['email', 'url'].includes(target.type) || (target.type === 'text' && ['email', 'url'].includes(target.inputMode)))

/**
 * Writes the digits of another keyboard as usual ones, while they are typed, pasted or chosen in an input method. Who writes Japanese gets `１２` from
 * the same keys that give `12`, and who writes Arabic `١٢`: it looks like a number to them, and "12" is what they mean. One listener for every
 * field of a page. A field that takes names or a text keeps what was written. A field for an email address or for one of the web takes the letters of
 * full width that somebody writes there as plain ones too; what is pasted into it stays, because a file behind an address may have such a letter in its name.
 */
export function installUsualDigits(target: Window = window): () => void {
  const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!
  const put = (field: HTMLInputElement, usual = usualDigits(field.value)): boolean => {
    if (usual === field.value) return false
    const { selectionStart, selectionEnd } = field
    // past what React keeps of the field, so that it hears of the new value with this event
    own.set!.call(field, usual)
    // a field of the type "email" does not say where the caret is, and takes no word about it
    if (field === field.ownerDocument.activeElement && selectionStart !== null) field.setSelectionRange(selectionStart, selectionEnd)
    return true
  }
  /** Only the word that was written now, where the field says where that stands. */
  const putLetters = (field: HTMLInputElement, word: string): boolean => {
    const { value, selectionStart: end } = field
    if (end === null) return put(field, usualLetters(value))
    const start = end - word.length
    return value.slice(start, end) === word && put(field, value.slice(0, start) + usualLetters(word) + value.slice(end))
  }
  // a word that is still being chosen belongs to the input method
  const typed = (event: Event) => { if (!(event as InputEvent).isComposing && isForNumbers(event.target)) put(event.target) }
  const chosen = ({ target, data }: CompositionEvent) => {
    if ((isForNumbers(target) && put(target)) || (isForAddresses(target) && putLetters(target, data))) target.dispatchEvent(new InputEvent('input', { bubbles: true }))
  }
  // `type="number"` does not take the digits of Arabic at all, and says nothing: its value is empty then
  const comes = (event: InputEvent) => {
    if (event.isComposing || !event.data || !(event.target instanceof HTMLInputElement) || event.target.type !== 'number') return
    const usual = usualDigits(event.data)
    if (usual === event.data) return
    event.preventDefault()
    document.execCommand('insertText', false, usual)
  }
  target.addEventListener('beforeinput', comes, { capture: true })
  target.addEventListener('input', typed, { capture: true })
  target.addEventListener('compositionend', chosen, { capture: true })
  return () => {
    target.removeEventListener('beforeinput', comes, { capture: true })
    target.removeEventListener('input', typed, { capture: true })
    target.removeEventListener('compositionend', chosen, { capture: true })
  }
}
