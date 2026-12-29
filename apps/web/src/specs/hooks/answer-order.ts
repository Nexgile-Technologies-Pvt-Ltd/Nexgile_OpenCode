/**
 * The questions of one part of a page to the platform, in the order they were asked: an answer counts unless a later
 * question was answered before it. Answers may overtake each other, so without this a slow read that began before a change
 * shows the thing as it was before.
 */
import { useState } from 'react'

export class AnswerOrder {
  private asked = 0
  private answered = 0

  /** Before a question; what it returns says, with the answer, whether that still counts. */
  ask(): () => boolean {
    const mine = ++this.asked
    return () => {
      if (mine < this.answered) return false
      this.answered = mine
      return true
    }
  }

  /** With the answer of a change: it shows the thing as it is now, so no read that began before counts any more. */
  changed(): void {
    this.ask()()
  }
}

/** One order for as long as the part stands on the page. */
export function useAnswerOrder(): AnswerOrder {
  const [order] = useState(() => new AnswerOrder())
  return order
}
