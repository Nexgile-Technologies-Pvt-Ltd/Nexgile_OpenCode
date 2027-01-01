/**
 * One question for two parts of the app that ask the same a moment apart, such as the frame that shows a page while it loads and the page
 * that takes its place. Who asks because something changed does not come here: their answer has to be newer than the change.
 */

/** An answer that was asked for this long ago is asked for again. */
export const SAME_MOMENT_MS = 1_000

export class ReadOnce<T> {
  private readonly under = new WeakMap<object, Map<string, { at: number; answer: Promise<T> }>>()

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** `of`: whom it is asked, the client; `key`: what. */
  read(of: object, key: string, ask: () => Promise<T>): Promise<T> {
    const mine = this.under.get(of) ?? new Map<string, { at: number; answer: Promise<T> }>()
    this.under.set(of, mine)
    const last = mine.get(key)
    if (last && this.now() - last.at < SAME_MOMENT_MS) return last.answer
    const asked = { at: this.now(), answer: ask() }
    mine.set(key, asked)
    // nothing is kept after the moment, and what failed is asked again at once
    const forget = () => mine.get(key) === asked && mine.delete(key)
    asked.answer.then(() => setTimeout(forget, SAME_MOMENT_MS), forget)
    return asked.answer
  }

  /** What was asked for is not true any more: the next one asks again. */
  forget(of: object, key: string): void {
    this.under.get(of)?.delete(key)
  }
}
