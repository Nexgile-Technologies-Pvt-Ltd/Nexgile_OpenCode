/** Does something for each, a few at a time. */
export async function forEach<T>(items: readonly T[], atATime: number, act: (item: T) => Promise<void>): Promise<void> {
  const left = [...items]
  await Promise.all(Array.from({ length: Math.min(atATime, items.length) }, async () => {
    for (let item = left.shift(); item !== undefined; item = left.shift()) await act(item)
  }))
}
