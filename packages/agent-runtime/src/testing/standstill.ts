/** How long the whole program stood still at the longest while this work was done: so long waited every other run, every person and the health check. */
export async function longestStop(work: () => Promise<unknown>): Promise<number> {
  let [last, longest, isOver] = [performance.now(), 0, false]
  const look = () => {
    const now = performance.now()
    longest = Math.max(longest, now - last)
    last = now
    if (!isOver) setImmediate(look)
  }
  look()
  await work()
  // what was done since the last look counts, too
  await new Promise((resolve) => setImmediate(resolve))
  look()
  isOver = true
  return longest
}
