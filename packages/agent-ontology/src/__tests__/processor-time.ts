/**
 * Milliseconds that the processor has worked for this program. A test that says "this ends quickly" compares two of them, because the clock on
 * the wall also runs while other programs hold the computer.
 */
export const processorTime = (): number => {
  const { user, system } = process.cpuUsage()
  return (user + system) / 1_000
}
