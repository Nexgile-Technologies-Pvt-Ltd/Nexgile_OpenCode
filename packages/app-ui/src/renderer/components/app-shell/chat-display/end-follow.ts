/**
 * Whether a chat goes on standing at its end when more comes (sticky bottom).
 *
 * The person decides it by scrolling: up leaves the end, back to the end follows it again. But the chat's own smooth
 * scroll to the end sends the same scroll events, and what arrives while it is under way (a sign-in card right after the
 * answer) moves the end further down. Its steps are therefore no decision: the chat stays with the end, until the person
 * scrolls against that motion.
 */

/** This near the end counts as at the end. */
const AT_END_PX = 20

export interface ScrollPosition {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

export class EndFollow {
  /** Whether the chat stands at its end, or is on its way there. */
  follows = true
  private lastTop = 0
  /** The chat's own smooth scroll to the end is under way. */
  private moving = false

  /** The chat starts its own smooth scroll to the end from here. */
  startMove(at: ScrollPosition): void {
    this.moving = true
    this.lastTop = at.scrollTop
  }

  /** A scroll event, the person's or the chat's own. */
  scrolled(at: ScrollPosition): void {
    const atEnd = at.scrollHeight - at.scrollTop - at.clientHeight < AT_END_PX
    const ownStep = this.moving && at.scrollTop >= this.lastTop
    this.lastTop = at.scrollTop
    if (!atEnd && ownStep) return
    this.moving = false
    this.follows = atEnd
  }
}
