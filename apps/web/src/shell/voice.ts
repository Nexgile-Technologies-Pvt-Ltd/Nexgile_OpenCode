/**
 * What a person hears who does not see the page: the sentence that says what became of something they did, read out by the screen reader.
 *
 * These sentences stand all over the page, each in a place with `role="status"`. A browser has a screen reader read them where they stand, and
 * that is often not heard. Most buttons also move the focus, to the next entry or to the heading of what came, and what is read out there cuts
 * the sentence off. Firefox says nothing of a place that comes together with its sentence. So one voice reads all of them out: it waits until
 * the focus rests, and leaves out what the person has just heard with the focus.
 *
 * A place needs nothing for it but its role. With `data-aside` it is left out beside other sentences: how many entries a list has now, after
 * "You approved the rule". Places in a dialog are read out where they stand: nothing outside of an open dialog can be heard. So are those with
 * an `aria-live` of their own: an answer that comes sentence by sentence, of which none may be left out.
 */
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { BEHIND, IS_BEHIND } from '@nexgile/ui/silence-behind'

/** So long the focus has to rest. What the screen reader says of the new place comes first then. */
const REST_MS = 350
/** Nobody waits longer than that for a sentence, not even somebody who goes on and on with the keyboard. */
const LONGEST_MS = 2_000
/** After that, whoever goes through the page finds the sentence only in its own place. */
const GONE_MS = 10_000
/** A screen reader needs about so long for a letter, and for the place of the focus that it says before the sentence. */
const LETTER_MS = 70
const BEFORE_MS = 1_000

const PLACE = '[role="status"]'
/** What is part of the line that it stands in. Everything else is a sentence of its own, such as a link after the message. */
const IN_LINE = new Set(['b', 'bdi', 'code', 'em', 'i', 'mark', 'small', 'span', 'strong', 'time'])

/**
 * Orca, the screen reader of Linux, goes to the next place without a word in Firefox when what had the focus is taken off the page together
 * with it: a button that locks itself and then goes away with its form (`Button` in page-parts). What is `:disabled` had lost the focus before.
 */
const goesOnInSilence = (from: Element | null) => from !== null && !from.isConnected && !from.matches(':disabled') && CSS.supports('-moz-appearance', 'none')

/**
 * What Orca says of it when it gets the focus. Of a place with `role="status"` itself that is only that it is one, and no word of what stands in
 * it, in Chromium and in Firefox. A single paragraph in it is read.
 */
const heardWithFocus = (one: Element): string => (one.matches(PLACE) && !(one.childNodes.length === 1 && one.firstElementChild?.matches('p:not([role])')) ? '' : wordsOf(one))

/** What is read out of it, each line as a sentence: a title without a full stop would run into what follows. */
export function wordsOf(place: Element): string {
  let text = ''
  const read = (node: Node) => {
    if (node instanceof Text) text += node.data.replace(/\s+/g, ' ')
    if (!(node instanceof Element) || node.getAttribute('aria-hidden') === 'true') return
    const apart = IN_LINE.has(node.localName) ? '' : '\n'
    text += apart
    node.childNodes.forEach(read)
    text += apart
  }
  place.childNodes.forEach(read)
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  return lines.length < 2 ? lines.join('') : lines.map((line) => (/[.!?:…؟。]["”“»«]?$/.test(line) ? line : `${line}.`)).join(' ')
}

/**
 * The box that is read out. Its words are in no other place of the page, neither for a search in it nor for whoever goes through it. It has two
 * places that take turns, so that a sentence still stands when the next one comes: after a dialog over a long document Orca needs more than a
 * second for all that came back to the page. What is gone by then it leaves out, and of two that came into one place it reads the second alone.
 */
function makeBox(): { host: HTMLElement; show(words: string): void } {
  const host = document.createElement('div')
  host.dataset.voice = ''
  host.style.cssText = 'position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)'
  const places = [0, 1].map(() => {
    const place = document.createElement('div')
    place.setAttribute('role', 'status')
    return place
  })
  host.attachShadow({ mode: 'closed' }).append(...places)
  let isSecond = false
  let before = ''
  return {
    host,
    show(words) {
      // For whoever tests what is read out
      host.dataset.voice = words
      const isSame = words === before
      before = words
      if (words === '') return places.forEach((place) => place.replaceChildren())
      // A new element, so that the same words are read out again. Orca leaves out a sentence that it has just been given, and it was: by its
      // place, or by this box. A space at the end makes it another one
      isSecond = !isSecond
      const line = document.createElement('p')
      line.textContent = `${words}${isSecond ? '\u00a0\u00a0' : '\u00a0'}`
      places[isSecond ? 1 : 0]!.replaceChildren(line)
      if (isSame) places[isSecond ? 0 : 1]!.replaceChildren()
    },
  }
}

/** Reads out what the places in `area` say from now on. What stands there already is no news. Returns its end. */
export function speakFor(area: HTMLElement): () => void {
  let { host, show } = makeBox()
  document.body.append(host)
  /** What each place said last. */
  const last = new WeakMap<Element, string>()
  /** What was not read out yet, and since when. A newer sentence of the same place takes the place of the one before. */
  const waiting = new Map<Element, number>()
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Where the sentence stands that is read out while the focus has no place yet, and until when that takes. */
  let begun: { places: Element[]; until: number } | null = null
  /** What has the focus, and what had it before. */
  let focused = document.activeElement
  let before: Element | null = null
  /** What the person heard as the focus came there: what it says since then is news. */
  let heard = ''
  /** A dialog or a menu was open when the box was looked at last. */
  let wasAway = false

  /** A dialog or a menu is open. Nobody hears what is outside of it, and so the box too. */
  const isAway = () => document.querySelector('dialog:modal') !== null || host.matches(IS_BEHIND)
  // An editor puts back what somebody else changes in what is written in it
  const isOurs = (place: Element) => area.contains(place) && !place.closest('dialog, [contenteditable="true"]') && !place.hasAttribute(BEHIND) && ['off', null].includes(place.getAttribute('aria-live'))
  const inside = (node: Element) => [...(node.matches(PLACE) ? [node] : []), ...node.querySelectorAll(PLACE)].filter(isOurs)
  const know = (place: Element) => {
    // The browser is silent about it from now on
    place.setAttribute('aria-live', 'off')
    if (!last.has(place)) last.set(place, wordsOf(place))
  }

  const read = () => {
    if (isAway()) {
      wasAway = true
      for (const place of waiting.keys()) waiting.set(place, performance.now())
      return wait()
    }
    // A new box needs a moment before its first sentence: Firefox says nothing of a place that comes together with one
    if (wasAway) return comeBack()
    const { activeElement } = document
    const wasRead = activeElement !== null && !isFocusLost() && !goesOnInSilence(before)
    const news = [...waiting.keys()].filter((place) => {
      const words = last.get(place)
      if (!place.isConnected || !place.checkVisibility() || !words) return false
      // The focus is on it, and has read it out
      return !(wasRead && (place.contains(activeElement) || activeElement.contains(place)) && heard === words)
    })
    waiting.clear()
    const own = news.filter((place) => !place.hasAttribute('data-aside'))
    const places = own.length > 0 ? own : news
    const words = [...new Set(places.map((place) => last.get(place)!))].join(' ')
    show(words)
    begun = isFocusLost() ? { places, until: performance.now() + BEFORE_MS + words.length * LETTER_MS } : null
    timer = setTimeout(() => show(''), GONE_MS)
  }
  const wait = () => {
    clearTimeout(timer)
    const [first] = waiting.values()
    if (first !== undefined) timer = setTimeout(read, Math.max(0, Math.min(REST_MS, first + LONGEST_MS - performance.now())))
  }

  const observer = new MutationObserver((records) => {
    const changed = new Set<Element>()
    /** What came in one place of the page. */
    const came = new Map<Node, Element[]>()
    for (const { target, addedNodes } of records) {
      const place = (target instanceof Element ? target : target.parentElement)?.closest(PLACE)
      if (place && isOurs(place)) changed.add(place)
      const there = came.get(target) ?? []
      came.set(target, there)
      for (const node of addedNodes) if (node instanceof Element) there.push(node)
    }
    for (const nodes of came.values()) {
      const places = nodes.flatMap(inside)
      if (places.length === 0) continue
      const all = nodes.map(wordsOf).join('')
      for (const place of places) {
        // It came for its sentence alone, and not as a part of a page that has come
        if (!last.has(place) && wordsOf(place) === all) last.set(place, '')
        know(place)
        changed.add(place)
      }
    }
    let isNew = false
    for (const place of changed) {
      know(place)
      const words = wordsOf(place)
      if (words === last.get(place)) continue
      last.set(place, words)
      waiting.delete(place)
      if (words !== '') waiting.set(place, performance.now())
      isNew = true
    }
    if (isNew) wait()
  })
  const onFocus = ({ target }: FocusEvent) => {
    if (target !== focused) [before, focused] = [focused, target as Element]
    heard = heardWithFocus(focused!)
    // On a slow line the page that a press leads to is there long after the sentence, and takes the focus then. That cuts the sentence off, so
    // it comes once more
    if (begun && performance.now() < begun.until && !isAway()) for (const place of begun.places) if (!waiting.has(place)) waiting.set(place, performance.now())
    begun = null
    if (waiting.size > 0) wait()
    if (isAway()) leave()
    else comeBack()
  }
  /** What the box says is new to a browser when the dialog closes, and would be read out once more. */
  const leave = () => {
    wasAway = true
    if (host.dataset.voice) show('')
  }
  const hidden = new MutationObserver(() => (isAway() ? leave() : comeBack()))
  const watch = () => hidden.observe(host, { attributeFilter: ['aria-hidden', 'inert'] })
  /**
   * A new box after a dialog. While one is open the browser takes all that is behind it out of what a screen reader sees, and puts it back
   * afterwards. Orca may go on with what it knew of the old box, finds it in no page any more, and leaves out what comes in it.
   */
  const renew = () => {
    wasAway = false
    hidden.disconnect()
    host.remove()
    ;({ host, show } = makeBox())
    document.body.append(host)
    watch()
  }
  /** A dialog that is taken off the page does not say that it closes. The focus goes back then, or the next look finds it gone. */
  const comeBack = () => {
    if (!wasAway || isAway()) return
    renew()
    if (waiting.size > 0) wait()
  }
  /** Whoever goes on by themselves does not want to hear the rest. */
  const onPress = () => { begun = null }
  inside(area).forEach(know)
  watch()
  observer.observe(area, { childList: true, subtree: true, characterData: true })
  document.addEventListener('focusin', onFocus)
  document.addEventListener('close', comeBack, true)
  document.addEventListener('keydown', onPress, true)
  document.addEventListener('pointerdown', onPress, true)
  return () => {
    clearTimeout(timer)
    observer.disconnect()
    hidden.disconnect()
    document.removeEventListener('focusin', onFocus)
    document.removeEventListener('close', comeBack, true)
    document.removeEventListener('keydown', onPress, true)
    document.removeEventListener('pointerdown', onPress, true)
    for (const place of inside(area)) place.removeAttribute('aria-live')
    host.remove()
  }
}
