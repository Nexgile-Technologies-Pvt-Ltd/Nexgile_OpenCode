/**
 * Runs one action at a time and leaves out what is asked for meanwhile: the second click of a double click on a
 * button whose action must happen once, where the button shows no state of its own while it runs.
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
