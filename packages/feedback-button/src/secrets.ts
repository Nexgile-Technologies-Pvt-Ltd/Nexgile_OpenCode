/**
 * What must not be seen in a picture of the page, found before the picture is made (picture.ts):
 *
 * - fields for passwords, cards and codes: by their type, by what `autocomplete` says, and by their name, label or words;
 * - a field that holds a card number, and a card number that stands on the page as text, also in several pieces;
 * - `data-private`, and what the customer lists (`private`, CSS selectors with commas);
 * - what a script cannot look into: frames, and a web component with a closed shadow root and nothing else in it.
 *
 * Shadow roots that are open are looked through like the page. A list of the customer that is no selector is an error, so
 * that there is no picture at all rather than one with something in it that they wanted covered. The same when the page has
 * changed what we look with (`querySelectorAll`, `getClientRects` and so on), so that a field of our own is not found.
 */
import { cardNumbers } from './card.ts'
import { h } from './dom.ts'

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface Secrets {
  /** Elements that are never drawn. */
  elements: Set<Element>
  /** Texts with a card number, with a `GAP` for each of its characters. */
  texts: Map<Text, string>
  /** Where they stand in the window. */
  boxes: Box[]
}

/** A text with digits, which may be a part of a number. */
interface Piece {
  node: Text
  words: string
  digits: number
}

const BY_KIND = '[data-private],[type=password i],[autocomplete*=cc- i],[autocomplete*=password i],[autocomplete*=one-time-code i],iframe,frame,embed,object'
/** Stands for a character that is not drawn. */
export const GAP = '\0'
const FIELDS = 'input,textarea,select,[contenteditable]'
const BY_NAME = /passw|passcode|passphrase|\bpass\b|\bpwd|kennwort|contrase|mot.?de.?passe|cvc|cvv|\bcsc\b|\bpin\b|\botp\b|card.?(?:n|holder|code)|karten.?nummer|pr(?:ü|ue)fziffer|tarjeta|carte (?:bancaire|de cr)|(?:security|sicherheits).?code|\biban\b|\bssn\b|secret|token|api.?key|पासवर्ड|कार्ड|كلمة (?:المرور|السر)|بطاقة/i

const LEAST_DIGITS = 13
/** One digit in each piece. */
const MOST_DIGITS = 19

/** `cardNumber` and `card_number` are the words `card number`. */
const wordsOf = (name: string): string => name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ')

function isSecretField(field: Element): boolean {
  const { labels, value } = field as HTMLInputElement
  const says = [field.id, ...['name', 'placeholder', 'aria-label', 'title', 'autocomplete'].map((name) => field.getAttribute(name)), ...Array.from(labels ?? [], (label) => label.textContent)]
  return says.some((text) => text && BY_NAME.test(wordsOf(text))) || (typeof value === 'string' && cardNumbers(value).length > 0)
}

/** A component that does not show what is inside it. */
const isClosed = (element: Element): boolean => element.localName.includes('-') && !element.shadowRoot && !element.childElementCount && customElements.get(element.localName) !== undefined

const isInWindow = (box: Box): boolean => box.width > 0 && box.height > 0 && box.x < innerWidth && box.y < innerHeight && box.x + box.width > 0 && box.y + box.height > 0

/** Looks through `root` and all open shadow roots in it, but for the elements of ours. */
function search(root: Document | ShadowRoot, kind: string, isOurs: (element: Element) => boolean): Secrets {
  const elements = new Set<Element>()
  const texts = new Map<Text, string>()
  const boxes: Box[] = []
  const range = document.createRange()
  const add = (rects: DOMRectList) => {
    for (const box of Array.from(rects)) if (isInWindow(box)) boxes.push(box)
  }
  /** The element, and all that is in it: a part of it may stand outside its own box. */
  const hide = (element: Element) => {
    elements.add(element)
    add(element.getClientRects())
    for (const inside of [element, element.shadowRoot]) {
      if (!inside) continue
      range.selectNodeContents(inside)
      add(range.getClientRects())
      inside.querySelectorAll('*').forEach((inner) => inner.shadowRoot && hide(inner))
    }
  }
  const hideText = (node: Text, from: number, to: number) => {
    range.setStart(node, from)
    range.setEnd(node, to)
    add(range.getClientRects())
    const text = texts.get(node) ?? node.data
    texts.set(node, text.slice(0, from) + GAP.repeat(to - from) + text.slice(to))
  }
  /** A number in one text, and one in several pieces beside each other (`<b>4111</b> <b>1111</b> …`). */
  const lookAtTexts = (inside: Document | ShadowRoot) => {
    const walker = document.createTreeWalker(inside, NodeFilter.SHOW_TEXT)
    let beside: Piece[] = []
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (!node.data.trim()) continue
      if (!/\d/.test(node.data)) {
        beside = []
        continue
      }
      for (const [from, to] of cardNumbers(node.data)) hideText(node, from, to)
      const words = node.data.trim()
      const last: Piece = { node, words, digits: words.replace(/\D/g, '').length }
      beside = [...beside, last].slice(-MOST_DIGITS)
      // all digits between the first and the last piece belong to the number: in a table of numbers that puts most aside
      let between = 0
      for (let first = beside.length - 2; first >= 0 && between < MOST_DIGITS - 1; first--) {
        const start = beside[first]!
        if (start.digits + between + last.digits >= LEAST_DIGITS) {
          const pieces = beside.slice(first)
          const isCard = ['', ' '].some((space) => {
            const joined = pieces.map((piece) => piece.words).join(space)
            return cardNumbers(joined).some(([from, to]) => from < start.words.length && to > joined.length - words.length)
          })
          if (isCard) for (const piece of pieces) hideText(piece.node, 0, piece.node.length)
        }
        between += start.digits
      }
    }
  }
  const look = (inside: Document | ShadowRoot) => {
    inside.querySelectorAll('*').forEach((element) => {
      if (isOurs(element)) return
      if (element.matches(kind) || isClosed(element) || (element.matches(FIELDS) && isSecretField(element))) hide(element)
      else if (element.shadowRoot) look(element.shadowRoot)
    })
    lookAtTexts(inside)
  }
  look(root)
  return { elements, texts, boxes }
}

/** Finds a field and a number of our own, at the place where we put them. */
function findsOurs(root: ShadowRoot): boolean {
  const field = h('input', { type: 'password', tabindex: -1 })
  const probe = h('div', { 'aria-hidden': 'true' }, field, h('span', { text: '4111 1111 1111 1111' }))
  probe.style.cssText = 'position:fixed;left:7px;top:9px;opacity:0;pointer-events:none'
  field.style.cssText = 'all:initial;position:fixed;left:7px;top:9px;width:11px;height:13px'
  root.append(probe)
  const found = search(root, BY_KIND, () => false)
  probe.remove()
  return found.elements.has(field) && [...found.texts.values()].some((text) => text === GAP.repeat(19)) && found.boxes.some((box) => box.x === 7 && box.y === 9 && box.width === 11 && box.height === 13)
}

/** `customers`: their own selectors. `host`: the element with our window; it and what `isOurs` names are no part of the page. */
export function findSecrets(customers: string, host: Element, isOurs: (element: Element) => boolean): Secrets {
  let sawHost = false
  const found = search(document, customers.trim() ? `${BY_KIND},${customers}` : BY_KIND, (element) => {
    if (element === host) sawHost = true
    return element === host || isOurs(element)
  })
  if (!sawHost || !findsOurs(host.shadowRoot!)) throw new Error('The page changed what is needed to cover its secrets')
  return found
}
