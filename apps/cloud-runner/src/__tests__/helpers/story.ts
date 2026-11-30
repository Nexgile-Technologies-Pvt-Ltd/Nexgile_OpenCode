/**
 * Tests that are one story on one runner: each works on what the ones before it in the file left (a branch, a
 * trusted checkout, a restart). `bun test --randomize` runs the tests of a file in any order, so each step of the
 * story first runs the steps before it, in the file's order, each step once, with the time they take added to its
 * own (DSK-13). A step that fails fails every step after it, as the story would.
 */
import { it } from 'bun:test'

/**
 * A test function for one story (one per `describe`): `step(name, body, ms)` adds the story's next step. A step
 * given `skip` is reported as skipped and left out of the story.
 */
export function storySteps(): (name: string, body: () => void | Promise<void>, ms?: number, skip?: boolean) => void {
  let lastStep: (() => Promise<void>) | undefined
  let storyMs = 0
  return (name, body, ms = 5_000, skip = false) => {
    if (skip) {
      it.skip(name, async () => { await body() })
      return
    }
    const before = lastStep
    let run: Promise<void> | null = null
    const step = () => (run ??= (async () => {
      await before?.()
      await body()
    })())
    lastStep = step
    storyMs += ms
    it(name, step, storyMs)
  }
}
