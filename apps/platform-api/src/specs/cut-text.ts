/** A text for a place that holds so many signs, with a … at the end where something was left out. Never half of a sign. */
export const cutText = (text: string, max: number): string => {
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`
}
