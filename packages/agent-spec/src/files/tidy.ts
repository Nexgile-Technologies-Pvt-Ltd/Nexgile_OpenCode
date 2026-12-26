/**
 * For a program that may have only so much memory (#1705). Reading and checking a large package takes seconds without a break, and what was
 * used and is needed no more stays meanwhile: it can be five times what the package needs.
 */

/** So much a program grows until it tidies up. More often takes time and saves nothing. */
const GROWN = 50 * 1024 * 1024

let tidyUp: () => void = () => {}

/**
 * From now on this program tidies up while it works with packages. `used` says how much memory it has, in bytes, and `tidy` gives back what
 * it needs no more: each language engine has its own way, so nothing happens by itself. Returns what ends it.
 */
export function tidiesUp(used: () => number, tidy: () => void): () => void {
  let before = used()
  tidyUp = () => {
    if (used() - before < GROWN) return
    tidy()
    before = used()
  }
  return () => {
    tidyUp = () => {}
  }
}

/** Between two pieces of work, each of which takes a moment. */
export const between = (): void => tidyUp()
