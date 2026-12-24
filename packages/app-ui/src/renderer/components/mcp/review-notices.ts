/**
 * The notices that ask for a review of a folder's MCP servers: one for each folder and contents, up until somebody answered
 * it. In a shared workspace that is often a colleague in another browser, so it goes when the list says so, not only when
 * the review was closed here.
 */
export interface NoticeReview {
  projectRoot: string
  hash: string
  status: string
}

export class ReviewNotices {
  /** Folder and contents announced before, so that a refresh does not announce them again */
  private readonly announced = new Set<string>()
  /** The folders whose notice may be up */
  private up = new Set<string>()

  /** After the list changed: whose notice to show, and which folders' notice to take away. */
  next<T extends NoticeReview>(reviews: readonly T[]): { show: T[]; dismiss: string[] } {
    const pending = reviews.filter(review => review.status === 'pending')
    const show = pending.filter(review => {
      const key = `${review.projectRoot}\u0000${review.hash}`
      if (this.announced.has(key)) return false
      this.announced.add(key)
      return true
    })
    const waiting = new Set(pending.map(review => review.projectRoot))
    const dismiss = [...this.up].filter(folder => !waiting.has(folder))
    this.up = waiting
    return { show, dismiss }
  }
}
