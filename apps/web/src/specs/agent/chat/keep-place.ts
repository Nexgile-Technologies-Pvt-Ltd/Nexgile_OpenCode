/**
 * LIV-2: a chat that changes while somebody reads it does not move what they read. An answer grows, its to-do list changes and
 * folds, its steps come: what stands at the top of the visible part stays where it is, and only a person who was at the end is
 * taken along with it.
 *
 * - At the end is who scrolled there, who just asked something, and who opened a chat and sees its end without scrolling.
 *   A new chat, where nobody asked yet, stays at its top. Its end may be far below what it offers to begin with: the first question
 *   is followed all the same.
 * - Who opens a chat whose agent is still writing, or waits for their answer to its questions, came for that: it begins at its end.
 * - Taken along means: just as far as the end of the answer shows. The question box under it makes room, so that it does not push
 *   the list out at the top.
 * - Of a question of the agent that is higher than the visible part, the beginning shows and not the end (EAS-2, #2276): who has to
 *   answer reads the question first, and then the choices.
 * - Who answers a question of the agent, or changes what they decided, has asked too: what the agent writes next is followed. What stands
 *   under an answer, such as the list of what was decided, takes at most half of the visible part: the end of the answer shows above it.
 * - While the person writes in the question box, the box is what stays. Where the box has a place of its own at the lower end (#1854,
 *   agent-drawer.css), it stays by itself: the text is kept, and what stands behind the box does not show.
 * - The chat scrolls in the drawer, or with the whole page (the Agent page): the nearest ancestor that scrolls.
 * - After a press on something in the chat (a fold that opens) the pressed thing stays, for a second: what opens may come late.
 * - What gets the focus does not stay behind that box: the panel knows how high it is (`keepDockSpace`, `--chat-dock-space`).
 *   The field for an own answer to a question stays whole over it while it grows, also for who is taken along (WLK-1).
 * - The browser's own way (`overflow-anchor`) is off there: it would do it a second time, and not every browser has it.
 */
import { useEffect, useState } from 'react'

/** This near to it is at the end. */
const END_PX = 24
/** What stands right under the last answer while it is written, with its Cancel. */
const UNDER_PX = 56
/** What stays free over a question of the agent that is higher than the visible part. */
const OVER_PX = 8
/** For so long the thing that was pressed stays where it is. */
const PRESSED_MS = 1_000

/** What of a chat somebody reads: questions and the blocks of an answer, before the cards around them. */
const TEXT = '[data-chat-message="person"], [data-answer-body] > *'
const ANY = '[data-chat-message]'
const OPEN_QUESTION = '[data-questions-state="open"]'
/** An answer that is being written, and questions of the agent that nobody answered yet. */
const GOES_ON = `[data-answer-status="streaming"], ${OPEN_QUESTION}`
/** The one question that waits, where the agent asks one at a time. */
const ONE_QUESTION = `${OPEN_QUESTION}:has([data-one-question])`
/** Where a person asks or answers besides that: the question box with its buttons, and the list of what was decided. */
const ASKS = '[data-chat-dock], [data-decided]'

export interface Place {
  /** The person was at the end: where the chat has to be scrolled at least to show the end of the last answer; null: they read elsewhere. */
  follow: number | null
  /** Where the thing that stays was, from the top of the visible part; null: there is none. */
  was: number | null
  /** Where it is now; null: it is gone. */
  is: number | null
  /** The person has just asked or answered: no further than this, or what is written for them is above the visible part. */
  most?: number | null
}

/** Where to scroll so that the person keeps their place; null: it is kept. */
export function scrollFor(place: Place, box: { scrollTop: number; scrollHeight: number; clientHeight: number }): number | null {
  const end = Math.max(0, box.scrollHeight - box.clientHeight)
  const kept = place.was !== null && place.is !== null ? box.scrollTop + place.is - place.was : box.scrollTop
  const to = Math.max(0, Math.min(end, place.most ?? end, Math.max(kept, place.follow ?? 0)))
  return Math.abs(to - box.scrollTop) < 1 ? null : to
}

/** The nearest ancestor that scrolls its content, or the page. */
export function scrollerOf(el: Element): HTMLElement {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at)
    if (overflowY === 'auto' || overflowY === 'scroll') return at
  }
  return (document.scrollingElement ?? document.documentElement) as HTMLElement
}

/** Keeps the place in the chat around `list` until the returned function is called. */
export function keepPlace(list: HTMLElement): () => void {
  if (typeof ResizeObserver === 'undefined') return () => undefined
  const chat = list.closest<HTMLElement>('[data-agent-chat]') ?? list
  const scroller = scrollerOf(chat)
  const isPage = scroller === document.scrollingElement || scroller === document.documentElement
  const topOf = () => (isPage ? 0 : scroller.getBoundingClientRect().top)
  let follows = false
  /** They asked or answered, and did not scroll since. */
  let isLed = false
  let sawEnd = false
  let sawQuestion = false
  let asked = 0
  let stays: { el: Element; top: number } | null = null
  let pressedAt = -Infinity
  let own: number | null = null

  /** How much of the lower end the question box covers, where it keeps its place there. */
  const covered = (): number => {
    const dock = chat.querySelector<HTMLElement>('[data-chat-dock]')
    return dock && getComputedStyle(dock).position === 'sticky' ? dock.offsetHeight : 0
  }

  const firstVisible = (selector: string): Element | null => {
    const top = topOf()
    for (const el of list.querySelectorAll(selector)) {
      const box = el.getBoundingClientRect()
      if (box.height > 0 && box.bottom > top + 1) return box.top < top + scroller.clientHeight - covered() ? el : null
    }
    return null
  }
  const toEndOf = (el: Element, under: number) => el.getBoundingClientRect().bottom - topOf() + scroller.scrollTop + (under || UNDER_PX) - scroller.clientHeight
  /** How far the chat is scrolled at most while the end of the last answer shows in the upper half. */
  const mostShown = (under = covered()) => toEndOf(list, under) + (scroller.clientHeight - under) / 2
  /** How far the chat is scrolled at least when the end of the last answer shows, or the beginning of a question that is higher than the visible part. */
  const endShown = () => {
    const under = covered()
    // with the box in its place, also what belongs to the answer and stands under it: the documents it changed
    const end = (under > 0 && chat.querySelector('[data-chat-end]')) || list
    const shown = Math.min(toEndOf(end, under), mostShown(under))
    const question = [...list.querySelectorAll(ONE_QUESTION)].at(-1)
    return question ? Math.min(shown, question.getBoundingClientRect().top - topOf() + scroller.scrollTop - OVER_PX) : shown
  }
  /** The question box, while something is being written there. */
  const writtenIn = (): Element | null => {
    const at = document.activeElement
    if (!(at instanceof HTMLTextAreaElement) || !chat.contains(at) || at.value === '' || covered() > 0) return null
    const box = at.getBoundingClientRect()
    return box.bottom > topOf() && box.top < topOf() + scroller.clientHeight ? at : null
  }
  /** The field of a question, while one writes an own answer there and the question box covers the end of the chat. */
  const answeredIn = (): Element | null => {
    const at = document.activeElement
    return at instanceof HTMLTextAreaElement && list.contains(at) && covered() > 0 ? at : null
  }
  /** The person is where one asks or answers, or a question of the agent waited until now: what came is theirs, and they wait for the answer. */
  const isAsking = () => sawQuestion || (document.activeElement !== null && chat.contains(document.activeElement) && document.activeElement.closest(ASKS) !== null)
  const questions = () => list.querySelectorAll('[data-chat-message="person"]').length
  const seesEnd = () => scroller.scrollTop >= endShown() - END_PX
  const isAtEnd = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= END_PX || Math.abs(scroller.scrollTop - endShown()) <= END_PX
  const note = () => {
    const written = writtenIn()
    sawEnd = seesEnd()
    sawQuestion = list.querySelector(OPEN_QUESTION) !== null
    if (stays && performance.now() - pressedAt < PRESSED_MS && stays.el.isConnected) {
      stays.top = stays.el.getBoundingClientRect().top - topOf()
      return
    }
    const el = written ?? firstVisible(TEXT) ?? firstVisible(ANY)
    stays = el ? { el, top: el.getBoundingClientRect().top - topOf() } : null
  }
  const onScroll = () => {
    // the scroll that was made here
    if (own !== null && Math.abs(scroller.scrollTop - own) < 1) {
      own = null
      return
    }
    own = null
    pressedAt = -Infinity
    follows = isAtEnd()
    isLed = false
    note()
  }
  const onPress = (e: Event) => {
    const el = e.target instanceof Element ? e.target.closest('button, summary') : null
    if (!el || !list.contains(el)) return
    pressedAt = performance.now()
    stays = { el, top: el.getBoundingClientRect().top - topOf() }
  }
  const settle = () => {
    const answer = answeredIn()
    if (answer) {
      // what grows is what they write: that stays whole over the box, and the chat takes them nowhere else (WLK-1)
      const was = scroller.scrollTop
      answer.scrollIntoView({ block: 'nearest' })
      if (scroller.scrollTop !== was) own = scroller.scrollTop
      asked = questions()
      note()
      return
    }
    const is = stays?.el.isConnected ? stays.el.getBoundingClientRect().top - topOf() : null
    const now = questions()
    if (now > asked) {
      isLed = follows ||= sawEnd || asked === 0 || isAsking()
      // the press was the answer, and what it opens is written now
      if (isLed) pressedAt = -Infinity
    }
    asked = now
    const pressed = performance.now() - pressedAt < PRESSED_MS
    // a new chat has no end to be taken along to: it begins at its top, however much comes under it
    const follow = follows && list.querySelector(ANY) !== null && !writtenIn() && !(pressed && is !== null) ? endShown() : null
    const to = scrollFor({ follow, was: stays?.top ?? null, is, most: follow !== null && isLed ? mostShown() : null }, scroller)
    if (to !== null) {
      scroller.scrollTop = to
      own = scroller.scrollTop
    }
    note()
  }

  const before = scroller.style.overflowAnchor
  scroller.style.overflowAnchor = 'none'
  const target: HTMLElement | Window = isPage ? window : scroller
  target.addEventListener('scroll', onScroll, { passive: true })
  chat.addEventListener('click', onPress, true)
  chat.addEventListener('input', note)
  chat.addEventListener('focusin', note)
  const sizes = new ResizeObserver(settle)
  sizes.observe(chat)
  sizes.observe(list)
  asked = questions()
  follows = seesEnd() || list.querySelector(GOES_ON) !== null
  note()
  return () => {
    sizes.disconnect()
    target.removeEventListener('scroll', onScroll)
    chat.removeEventListener('click', onPress, true)
    chat.removeEventListener('input', note)
    chat.removeEventListener('focusin', note)
    scroller.style.overflowAnchor = before
  }
}

/**
 * Tells what scrolls around the question box how much of its lower end the box covers, until the returned function is called. Of a field of text the
 * browser shows the place where one writes, and does not ask what covers it: whoever came with Tab to "Or say it in your own words" wrote behind the box
 * (WLK-1). So such a field is brought into view here, and again while it grows.
 */
export function keepDockSpace(dock: HTMLElement): () => void {
  if (typeof ResizeObserver === 'undefined') return () => undefined
  const scroller = scrollerOf(dock)
  const sizes = new ResizeObserver(() => {
    const covers = getComputedStyle(dock).position === 'sticky' ? dock.offsetHeight : 0
    scroller.style.setProperty('--chat-dock-space', `${covers}px`)
  })
  sizes.observe(dock)
  sizes.observe(scroller)
  const uncover = (event: Event) => {
    const field = event.target
    if (!(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) || field.type === 'radio' || dock.contains(field) || !scroller.contains(field)) return
    requestAnimationFrame(() => {
      if (document.activeElement === field) field.scrollIntoView({ block: 'nearest' })
    })
  }
  scroller.addEventListener('focusin', uncover)
  scroller.addEventListener('input', uncover)
  return () => {
    sizes.disconnect()
    scroller.removeEventListener('focusin', uncover)
    scroller.removeEventListener('input', uncover)
    scroller.style.removeProperty('--chat-dock-space')
  }
}

/** The ref of the question box: what it covers is kept free while `on`. */
export function useDockSpace(on: boolean): (dock: HTMLElement | null) => void {
  const [dock, setDock] = useState<HTMLElement | null>(null)
  useEffect(() => (dock && on ? keepDockSpace(dock) : undefined), [dock, on])
  return setDock
}

/** The ref of the chat's list of messages: its place is kept while `on`. */
export function useKeepPlace(on: boolean): (list: HTMLElement | null) => void {
  const [list, setList] = useState<HTMLElement | null>(null)
  useEffect(() => (list && on ? keepPlace(list) : undefined), [list, on])
  return setList
}
