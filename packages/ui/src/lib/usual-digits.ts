/** The nought of each kind of digits that a keyboard writes: full-width (Japanese, Chinese, Korean), Arabic, Persian and Urdu, Hindi, Bengali, Thai. */
const NOUGHTS = [0xff10, 0x660, 0x6f0, 0x966, 0x9e6, 0xe50]
const OTHERS: Readonly<Record<string, string>> = { '．': '.', '，': ',', '－': '-', '−': '-', 'ー': '-', '＋': '+', '\u3000': ' ', '٫': '.', '٬': ',' }
const UNUSUAL = /[\uff10-\uff19\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\u09e6-\u09ef\u0e50-\u0e59．，－−ー＋\u3000٫٬]/g

/** `１２.５`, `٣٫٥` and `१२` with the digits that every reader of numbers here knows. The length stays the same. */
export const usualDigits = (text: string): string => text.replace(UNUSUAL, (sign) => {
  const nought = NOUGHTS.find((first) => sign.charCodeAt(0) >= first && sign.charCodeAt(0) <= first + 9)
  return nought === undefined ? OTHERS[sign]! : String(sign.charCodeAt(0) - nought)
})

/** A field for a number, or for the code of a sign-in: it says so itself, because a phone shows its keys by the same word. */
const isForNumbers = (target: EventTarget | null): target is HTMLInputElement => target instanceof HTMLInputElement && target.type === 'text' && (target.inputMode === 'numeric' || target.inputMode === 'decimal')

/**
 * Writes the digits of another keyboard as usual ones, while they are typed, pasted or chosen in an input method. Who writes Japanese gets `１２` from
 * the same keys that give `12`, and who writes Arabic `١٢`: it looks like a number to them, and "12" is what they mean. One listener for every
 * field of a page. A field that takes names or a text keeps what was written.
 */
export function installUsualDigits(target: Window = window): () => void {
  const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!
  const put = (field: HTMLInputElement): boolean => {
    const usual = usualDigits(field.value)
    if (usual === field.value) return false
    const { selectionStart, selectionEnd } = field
    // past what React keeps of the field, so that it hears of the new value with this event
    own.set!.call(field, usual)
    if (field === field.ownerDocument.activeElement) field.setSelectionRange(selectionStart, selectionEnd)
    return true
  }
  // a word that is still being chosen belongs to the input method
  const typed = (event: Event) => { if (!(event as InputEvent).isComposing && isForNumbers(event.target)) put(event.target) }
  const chosen = ({ target }: Event) => { if (isForNumbers(target) && put(target)) target.dispatchEvent(new InputEvent('input', { bubbles: true })) }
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
