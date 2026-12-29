/**
 * `run` for each of `items`, at most `limit` at a time, in their order. The first problem begins no other one, and is thrown once those
 * that had begun are through. So nothing goes on behind a run that has ended, and a place that asked for time is not asked for the next one.
 */
export async function eachAtOnce<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  const problems: unknown[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (problems.length === 0 && next < items.length) {
        const i = next++
        try {
          out[i] = await run(items[i]!)
        } catch (error) {
          problems.push(error)
        }
      }
    }),
  )
  if (problems.length > 0) throw problems[0]
  return out
}
