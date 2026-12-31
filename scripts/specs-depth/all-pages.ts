/** Every item of a list that comes in pages. */
export async function all<T>(page: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor: string | null }>): Promise<T[]> {
  const items: T[] = []
  for (let cursor: string | undefined; ;) {
    const next = await page(cursor)
    items.push(...next.items)
    if (!next.nextCursor) return items
    cursor = next.nextCursor
  }
}
