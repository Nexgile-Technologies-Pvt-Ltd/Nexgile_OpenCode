/**
 * A list that somebody chooses from stands by name, as they look for an entry. The server gives specs with the last changed first: right
 * for a page that says what is new, and no order at all among 200 choices. People have their own, with their address (`people-order.ts`).
 */
/** `entries` by name, "Step 2" before "Step 10"; what has no name comes last. What has the same name keeps its order. */
export function byName<T>(entries: readonly T[], nameOf: (entry: T) => string | null | undefined): T[] {
  return [...entries].sort((a, b) => {
    const [one, other] = [nameOf(a)?.trim(), nameOf(b)?.trim()]
    if (!one || !other) return Number(!one) - Number(!other)
    return one.localeCompare(other, undefined, { numeric: true, sensitivity: 'base' })
  })
}

export const byTitle = <T extends { title: string }>(entries: readonly T[]): T[] => byName(entries, (entry) => entry.title)
