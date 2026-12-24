/**
 * Whether a chat goes on standing at its end when more comes (sticky bottom).
 *
 * The person decides it by scrolling: up leaves the end, back to the end follows it again. But the same scroll events come
 * from motions that are nobody's decision:
 * - the chat's own smooth scroll to the end, or down to where the end was before more came. Going down never leaves the end;
 * - where the app or the browser put the chat without a person: the message box shrinks after sending, a list of steps folds
 *   up and the browser takes the chat back to what is left (`placed`);
 * - the browser moving the chat before `placed` is told, because what it shows changed its height: a row is replaced (the
 *   working line by the step that ran) and the chat is shorter for a moment, or it grew above what is on the screen.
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
  /** Where the chat was last known to stand. */
  private last: ScrollPosition | undefined

  /** The app or the browser put the chat here, or a smooth scroll to the end starts here: not the person's doing. */
  placed(at: ScrollPosition): void {
    this.last = { scrollTop: at.scrollTop, scrollHeight: at.scrollHeight, clientHeight: at.clientHeight }
  }

  /** The person was taken here at once, such as to a search result. */
  jumped(at: ScrollPosition): void {
    this.follows = isAtEnd(at)
    this.placed(at)
  }

  /** A scroll event, whoever caused it. */
  scrolled(at: ScrollPosition): void {
    const { last } = this
    const atEnd = isAtEnd(at)
    if (atEnd || !last || (at.scrollTop < last.scrollTop && at.scrollHeight === last.scrollHeight)) this.follows = atEnd
    this.placed(at)
  }
}

function isAtEnd(at: ScrollPosition): boolean {
  return at.scrollHeight - at.scrollTop - at.clientHeight < AT_END_PX
}
