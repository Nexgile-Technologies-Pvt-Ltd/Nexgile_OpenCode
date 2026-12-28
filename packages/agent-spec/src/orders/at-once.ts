/** Long work says with `yield` where it can rest. This does it without a rest, for whoever knows that it is short. */
export function atOnce<T>(work: Generator<void, T>): T {
  for (;;) {
    const step = work.next()
    if (step.done) return step.value
  }
}
