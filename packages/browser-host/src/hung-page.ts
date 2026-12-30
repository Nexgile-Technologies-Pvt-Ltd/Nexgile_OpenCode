/**
 * A page with a script that never ends answers nothing: not a click, not a snapshot, not even "load another page". Whoever asked it would
 * wait for as long as the chat lives. So while a call on a page is open, the page is asked now and then whether it still answers; when it does not, its
 * running script is stopped (as Chromium's own "Page unresponsive" offers it), and the call ends with what happened. The page can be
 * used again after that.
 *
 * A call that only takes long is left alone: a script that waits for something leaves the page free to answer.
 */

export interface HungPageLimits {
  /** How long a call is open before the page is asked for the first time, and between two times. */
  askAfterMs: number
  /** How long the page has for its answer. */
  answerMs: number
}

/** Forty seconds together: a page that computes for less is only slow. */
export const HUNG_PAGE_LIMITS: HungPageLimits = { askAfterMs: 10_000, answerMs: 30_000 }

export interface AskedPage {
  /** Asks the page for anything. An error is an answer too. */
  ask(): Promise<unknown>
  /** Stops the script that runs. */
  stopScript(): Promise<unknown>
  /** Whether the page waits for somebody (an open dialog), and may be silent. */
  waits(): boolean
}

export class HungPageError extends Error {
  constructor(readonly seconds: number, readonly stopped: boolean) {
    super(stopped
      ? `The page did not answer for ${seconds} seconds: a script of it ran without an end, and was stopped. What was done last probably started it. Look at the page again before you go on.`
      : `The page does not answer any more: a script of it runs without an end and could not be stopped. Close this browser (close) and open the page again.`)
    this.name = 'HungPageError'
  }
}

/** Whether `work` has an end within `ms`, a good or a bad one. */
export const settled = (work: Promise<unknown>, ms: number): Promise<boolean> => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(false), ms)
  const answered = () => {
    clearTimeout(timer)
    resolve(true)
  }
  work.then(answered, answered)
})

/** `work` on a page; ends with a `HungPageError` when the page stops answering meanwhile. */
export async function unlessItHangs<T>(work: Promise<T>, page: AskedPage, limits: HungPageLimits = HUNG_PAGE_LIMITS): Promise<T> {
  while (!(await settled(work, limits.askAfterMs))) {
    if (page.waits()) continue
    const answer = page.ask()
    if (await settled(Promise.race([work, answer]), limits.answerMs) || page.waits()) continue
    void page.stopScript().catch(() => {})
    const stopped = await settled(answer, Math.min(5_000, limits.answerMs))
    work.catch(() => {})
    throw new HungPageError(Math.round((limits.askAfterMs + limits.answerMs) / 1000), stopped)
  }
  return work
}
