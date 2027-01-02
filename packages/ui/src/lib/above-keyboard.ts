/**
 * The keyboard on the screen of a telephone takes half of it. A page that says `interactive-widget=resizes-content` gets a lower window on Android, and everything
 * that counts in `dvh` has its room again. An iPhone and an iPad lay the keyboard over the window instead: for the page nothing has changed, and the lower half of a
 * dialog, with the button that sends, lies behind it. Here the page says then how much is seen: `--seen` (the height that is left), `--seen-top` and `--seen-below`
 * (what is out of sight above and below it) stand on the root, and a dialog takes its room from them (`data-above-keyboard`).
 *
 * In both, `data-keyboard` stands on the root as long as it is open, for what has to go out of the way of somebody who writes. And a part that scrolls is lower
 * then, so the line that somebody writes in can lie outside of it: it comes back into sight.
 */
import { isTypedIn } from './typed-in'

/** Lower than the lowest keyboard of a telephone on its side, higher than the bars of a browser that come and go. */
const KEYBOARD_PX = 130
/** Two fingers have made the page larger: then less of it is seen, and no keyboard has to be there. */
const LARGER = 1.02
const ROOM_PX = 8
const PLACES = ['--seen', '--seen-top', '--seen-below']

export function installAboveKeyboard(): () => void {
  const seen = window.visualViewport
  if (!seen || !window.matchMedia?.('(pointer: coarse)').matches) return () => {}
  const root = document.documentElement
  // what stands at a fixed place has its room from this, and no number of the window says it while the bars of Safari come and go
  const whole = document.createElement('i')
  whole.setAttribute('aria-hidden', 'true')
  whole.style.cssText = 'position:fixed;inset-block:0;inset-inline-start:0;width:0;visibility:hidden;pointer-events:none'
  document.body.append(whole)
  let last = ''
  let written: Element | null = null
  let [width, highest, before] = [0, 0, seen.height]
  const update = (): void => {
    if (seen.scale >= LARGER) return
    const field = document.activeElement
    const isWriting = isTypedIn(field)
    if (root.clientWidth !== width) [width, highest] = [root.clientWidth, 0]
    highest = Math.max(highest, seen.height)
    const isOpen = isWriting && highest - seen.height >= KEYBOARD_PX
    const over = isOpen ? whole.getBoundingClientRect().height - seen.height : 0
    const places = over < KEYBOARD_PX ? [] : [seen.height, seen.offsetTop, Math.max(0, over - seen.offsetTop)].map((px) => `${Math.round(px)}px`)
    const now = `${isOpen} ${places.join(' ')}`
    const isLower = seen.height < before - 1
    const isNext = field !== written
    ;[before, written] = [seen.height, field]
    if (now !== last) {
      last = now
      root.toggleAttribute('data-keyboard', isOpen)
      root.toggleAttribute('data-above-keyboard', places.length > 0)
      for (const [at, name] of PLACES.entries()) {
        if (places[at] === undefined) root.style.removeProperty(name)
        else root.style.setProperty(name, places[at])
      }
    } else if (!isLower && !isNext) return
    if (!isOpen) return
    bringBack(field as HTMLElement)
    // a page that gives its frame the height that is seen does so with the next picture (`viewport.ts` of the web app)
    requestAnimationFrame(() => requestAnimationFrame(() => { if (document.activeElement === field) bringBack(field as HTMLElement) }))
  }
  // the focus goes from one field to the next, and for a moment nothing has it
  const later = (): void => void setTimeout(update)
  for (const kind of ['resize', 'scroll'] as const) seen.addEventListener(kind, update)
  document.addEventListener('focusin', later)
  document.addEventListener('focusout', later)
  update()
  return () => {
    for (const kind of ['resize', 'scroll'] as const) seen.removeEventListener(kind, update)
    document.removeEventListener('focusin', later)
    document.removeEventListener('focusout', later)
    whole.remove()
    for (const name of ['data-keyboard', 'data-above-keyboard']) root.removeAttribute(name)
    for (const name of PLACES) root.style.removeProperty(name)
  }
}

/** Where somebody writes: the field, and in a text with headings and lists, which can have 300 pages, the line of the cursor. `null`: nobody can tell. */
function placeOf(field: HTMLElement): DOMRect | null {
  if (!field.isContentEditable) return field.getBoundingClientRect()
  const chosen = document.getSelection()
  if (!chosen?.focusNode || !field.contains(chosen.focusNode)) return null
  const at = document.createRange()
  at.setStart(chosen.focusNode, chosen.focusOffset)
  // an empty line has no letters to measure, and a cursor between two parts none either
  const beside = chosen.focusNode.childNodes[chosen.focusOffset] ?? chosen.focusNode
  const block = beside instanceof Element ? beside : beside.parentElement
  return at.getClientRects()[0] ?? (block && block !== field ? block.getBoundingClientRect() : null)
}

/** Each part around the field that scrolls moves as far as needed: a table, and the page that it stands in. A field that is higher than it shows its end, where somebody writes on. The page itself is moved by the browser. */
function bringBack(field: HTMLElement): void {
  for (let box = field.parentElement; box && box !== document.body; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue
    const [inside, room] = [placeOf(field), box.getBoundingClientRect()]
    if (!inside) return
    if (inside.bottom + ROOM_PX > room.bottom) box.scrollTop += inside.bottom + ROOM_PX - room.bottom
    else if (inside.top - ROOM_PX < room.top && inside.height < room.height) box.scrollTop -= room.top + ROOM_PX - inside.top
    // a bar with Save, or the head of a table, can stay over the part that scrolls
    const line = placeOf(field)!
    const [over, under] = [barAt(field, line, line.top + 3), barAt(field, line, line.bottom - 3)]
    if (under) box.scrollTop += line.bottom + ROOM_PX - under.top
    else if (over) box.scrollTop -= over.bottom + ROOM_PX - line.top
  }
}

/** What stays at its place and lies over `line` at the height `y`. */
function barAt(field: HTMLElement, line: DOMRect, y: number): DOMRect | null {
  for (let one = document.elementFromPoint(line.left + line.width / 2, y); one && !one.contains(field) && !field.contains(one); one = one.parentElement) {
    if (/sticky|fixed/.test(getComputedStyle(one).position)) return one.getBoundingClientRect()
  }
  return null
}
