/**
 * The version a change names, for pages that read themselves again as soon as somebody else changed what they show.
 * A dialog or a form that is open meanwhile still has the words from before: sent with the newest version, they would
 * replace the other person's without a word. So the version is the one from when the person began, until they are told.
 */
export class HeldVersion<V extends string | number> {
  private held: V | null = null

  /** What a change has to send: the page's version while nothing is begun, then the one it was begun with. */
  of(shown: V, begun: boolean): V {
    if (!begun || this.held === null) this.held = shown
    return this.held
  }

  /** The person knows that somebody was faster: their next change is one of the version they now see. */
  told(shown: V): void {
    this.held = shown
  }
}
