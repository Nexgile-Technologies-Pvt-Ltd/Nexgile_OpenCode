import { expect, test } from 'bun:test'
import { KINDS, teachBy } from '../teach.ts'

/**
 * ONE-4 (#2444): at most 50 answers until 99 of 100 sure pairs are right. The program works it out again after 20 and after 40 answers. The lists are others than those with which the
 * way of learning was chosen (1 to 4), and the one who answers presses the wrong key once in a hundred times. Lists with few partners have few sure pairs, so several are counted together.
 */
test.each(KINDS.map(({ name, of }) => [name, of] as const))('%s: after 40 answers 99 of 100 sure pairs are right', (_name, of) => {
  const isHard = of.both !== undefined && of.left === undefined
  const all = (isHard ? [41, 42, 43, 44, 45, 46] : [41, 42]).map((seed) => teachBy({ seed, ...of }, { answers: 40, slips: 0.01 }))
  const share = (at: 0 | -1) => { const steps = all.map((one) => one.at(at)!); return steps.reduce((sum, { sureRight }) => sum + sureRight, 0) / steps.reduce((sum, { sure }) => sum + sure, 0) }
  expect(share(-1)).toBeGreaterThanOrEqual(0.99)
  // where it was not so before, it is the answers that did it
  if (isHard) { expect(share(0)).toBeLessThan(0.99); expect(share(-1) - share(0)).toBeGreaterThan(0.005) }
}, 30_000)
