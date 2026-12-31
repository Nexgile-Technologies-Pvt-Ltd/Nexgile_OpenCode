/** A long text is read in windows of so many characters: about a twentieth of a second each. */
export const WINDOW = 20_000

/** Where the window ends that begins at `from`: at the end of a paragraph, of a line or at least of a word. */
export function windowEnd(text: string, from: number): number {
  if (text.length - from <= WINDOW) return text.length
  const part = text.slice(from, from + WINDOW)
  for (const end of ['\n\n', '\n', '. ', ' ']) {
    const at = part.lastIndexOf(end)
    if (at > WINDOW / 2) return from + at + end.length
  }
  return from + WINDOW
}
