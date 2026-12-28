/**
 * `text` within `max` characters, for people: whole sentences where they are most of it, else whole words, and "…" for the rest.
 * `cutText` counts what is missing, which helps an agent that can ask for it, and nobody who reads a page.
 */
export function cutForPeople(text: string, max: number): string {
  if (text.length <= max) return text
  const room = text.slice(0, max - 2)
  // `max - 1`: the sign after the point has to be seen, else a name with a point in it would end a sentence
  const sentences = /^[\s\S]*[.!?](?=\s)/.exec(text.slice(0, max - 1))?.[0]
  if (sentences && sentences.length >= max / 2) return `${sentences} …`
  const words = /\s/.test(text.charAt(room.length)) ? room : room.replace(/\s\S*$/, '')
  // A text without a gap is cut inside of it, and never inside of one sign
  return `${words.replace(/[\uD800-\uDBFF]$/, '').trimEnd()} …`
}
