/**
 * What was read from a text, kept for the next question: the lists of a project's documents and skills say what stands in the front
 * matter of each, and reading the YAML of a thousand of them takes 60 ms in which nobody else is answered. Only for a function whose
 * answer rests on the text alone. The answers are shared, so nobody may change them.
 */

/** Characters of the texts that one function keeps. */
const KEPT_CHARS = 8_000_000
/** A longer text is read again each time: a few of them would push out all others. */
const LONGEST = 100_000

export function readOnce<T>(read: (text: string) => T, { chars: most = KEPT_CHARS, longest = LONGEST } = {}): (text: string) => T {
  /** The one that was asked for last stands last. */
  const kept = new Map<string, { answer: T }>()
  let chars = 0
  return (text) => {
    if (text.length > longest) return read(text)
    let known = kept.get(text)
    if (known) kept.delete(text)
    else {
      known = { answer: read(text) }
      chars += text.length
    }
    kept.set(text, known)
    for (const oldest of kept.keys()) {
      if (chars <= most) break
      kept.delete(oldest)
      chars -= oldest.length
    }
    return known.answer
  }
}
