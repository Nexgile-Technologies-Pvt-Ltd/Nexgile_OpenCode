/**
 * Runs one action at a time and leaves out what is asked for meanwhile: the second click of a double click on a
 * button whose action must happen once. (A disabled button comes a paint later, after the second click.)
 */
export function oneAtATime(): (action: () => Promise<void>) => Promise<void> {
  let running = false
  return async (action) => {
    if (running) return
    running = true
    try {
      await action()
    } finally {
      running = false
    }
  }
}
