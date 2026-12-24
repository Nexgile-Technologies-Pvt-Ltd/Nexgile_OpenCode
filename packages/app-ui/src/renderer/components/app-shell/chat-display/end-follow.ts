/**
 * Whether a chat goes on standing at its end when more comes (sticky bottom).
 *
 * The person decides it by scrolling: up leaves the end, back to the end follows it again. But the same scroll events come
 * from motions that are nobody's decision, and what arrives meanwhile (a sign-in card right after the answer) has moved the
 * end further down by then:
 * - the chat's own smooth scroll to the end (`startMove`);
 * - where the app or the browser put the chat without a person: the message box shrinks after sending, a list of steps folds
 *   up and the browser takes the chat back to what is left (`placed`);
 * - the browser taking the chat back to what is left before `placed` is told: a row is replaced (the working line by the
 *   step that ran), and for a moment the chat is shorter than before and after.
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
  /** Where the chat was known to stand, after a scroll event or a motion that was not the person's. */
  private lastTop = 0
  /** How high the chat's content was then. */
  private lastHeight = 0
  /** The chat's own smooth scroll to the end is under way. */
  private moving = false

  /** The chat starts its own smooth scroll to the end from here. */
  startMove(at: ScrollPosition): void {
    this.moving = true
    this.stands(at)
  }

  /** The app or the browser put the chat here: the scroll event that follows is not the person's. */
  placed(at: ScrollPosition): void {
    this.stands(at)
  }

  /** A scroll event, whoever caused it. */
  scrolled(at: ScrollPosition): void {
    const atEnd = at.scrollHeight - at.scrollTop - at.clientHeight < AT_END_PX
    const ownStep = this.moving && at.scrollTop > this.lastTop
    const placed = at.scrollTop === this.lastTop
    const takenBack = at.scrollTop < this.lastTop && at.scrollHeight < this.lastHeight
    this.stands(at)
    if (!atEnd && (ownStep || placed || takenBack)) return
    this.moving = false
    this.follows = atEnd
  }

  private stands(at: ScrollPosition): void {
    this.lastTop = at.scrollTop
    this.lastHeight = at.scrollHeight
  }
}
