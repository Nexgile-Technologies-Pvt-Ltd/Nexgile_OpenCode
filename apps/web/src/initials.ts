/** A letter or a digit of any script. */
const LETTER = /[\p{L}\p{N}]/u

/**
 * The words of a name an avatar takes its letters from: those that have a letter or a digit, each from its first one, so
 * that "Mira Okonkwo 🔭" is "MO" and "(Ada)" is "A". A name of signs alone keeps its words.
 */
export function wordsForInitials(name: string): string[] {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const lettered = words.flatMap((word) => {
    const at = word.search(LETTER)
    return at === -1 ? [] : [word.slice(at)]
  })
  return lettered.length > 0 ? lettered : words
}
