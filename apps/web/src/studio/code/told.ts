/**
 * What an editor told the page of the file that is open. The page comes back with each text a little later, on a slow machine after the person
 * has typed on. Such a text is older than what is in the editor, and putting it there would take away letters.
 */
import type { Undecided } from '@nexgile/agent-spec/merge'

/** The page is never so far behind. */
const MOST = 50
/** An editor makes the list of its places anew, also when there is none. */
export const samePlaces = (one: readonly Undecided[], other: readonly Undecided[]): boolean => one === other || one.length + other.length === 0

export class Told {
  /** From the first one that the page has not come back with. */
  private waiting: Array<{ text: string; places: readonly Undecided[] }> = []

  tell(text: string, places: readonly Undecided[]): void {
    this.waiting = [...this.waiting, { text, places }].slice(-MOST)
  }

  /** Whether the page came with a text of the editor itself, and a newer one is on its way to it. */
  isOlder(text: string, places: readonly Undecided[]): boolean {
    const at = this.waiting.findIndex((one) => one.text === text && samePlaces(one.places, places))
    // A text of somebody else: what the editor said before it is over
    this.waiting = at < 0 ? [] : this.waiting.slice(at + 1)
    return this.waiting.length > 0
  }

  /** Another file was opened. */
  clear(): void {
    this.waiting = []
  }
}
