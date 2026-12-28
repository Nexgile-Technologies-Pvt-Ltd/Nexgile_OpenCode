/** Different items in one basket. */
export const MAX_ITEMS = 100

export function isFull(items: readonly string[]): boolean {
  return new Set(items).size >= MAX_ITEMS
}
