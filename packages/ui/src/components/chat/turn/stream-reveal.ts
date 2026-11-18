/**
 * How a streaming answer comes into view, as in Claude's apps: a few words at a steady beat
 * rather than the text in lumps as it arrives. Each beat shows a fifth of what is still waiting
 * (at least one word), so a fast stream is caught up within about half a second and a slow one
 * reads word by word. The new words fade in (Markdown `streamingFade`).
 */

/** The beat, in ms; long answers take a slower one (each beat parses the whole answer again) */
export function streamRevealTickMs(textLength: number): number {
  return textLength > 20_000 ? 250 : 100
}

/** How much of the waiting text one beat shows: one part in this many */
const CATCH_UP_PARTS = 5

/**
 * The text shown after one more beat: `shown` and the next words of `target`. A `target` that
 * no longer starts with `shown` (the text was taken back or rewritten) is shown as it is.
 */
export function revealMore(target: string, shown: string): string {
  if (!target.startsWith(shown)) return target
  if (target.length === shown.length) return shown
  const pieces = target.slice(shown.length).match(/\s*\S+/g)
  if (!pieces) return target
  const take = Math.max(1, Math.ceil(pieces.length / CATCH_UP_PARTS))
  return shown + pieces.slice(0, take).join('')
}
