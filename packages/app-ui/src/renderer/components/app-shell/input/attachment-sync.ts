/**
 * The files of the message box are held twice: by the box itself, and by the chat's page, which keeps them with the
 * draft and hands them back (another chat, a draft read late, a message that did not reach the workspace). This says,
 * after each render, which of the two has news for the other.
 *
 * The page's news wins when both have some at once. Taking its list and saving the box's own in the same moment
 * exchanged the two lists for ever: the files came and went in the box, and whether they were sent was chance.
 */
export interface AttachmentStep<T> {
  /** The box takes this list from the page. */
  take?: T[]
  /** The page gets this list, a change that the person made in the box. */
  save?: T[]
}

export function createAttachmentSync<T extends { path: string }>(initial: T[]) {
  let own = initial
  let fromPage: T[] | undefined = initial
  const saved = new WeakSet<T[]>()
  return {
    /** `box` and `page` as they were just rendered; the page has no list when it does not keep drafts. */
    rendered(box: T[], page: T[] | undefined): AttachmentStep<T> {
      const changed = box !== own
      own = box
      const news = page !== fromPage
      fromPage = page
      // What the box saved comes back from the page: no news
      if (news && page && page !== box && !saved.has(page) && keyOf(page) !== keyOf(box)) {
        own = page
        return { take: page }
      }
      if (!changed) return {}
      saved.add(box)
      return { save: box }
    },
  }
}

const keyOf = (list: Array<{ path: string }>) => list.map(file => file.path).join('|')
