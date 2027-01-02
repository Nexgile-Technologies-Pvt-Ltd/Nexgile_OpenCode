/**
 * Seen with Spinnaker (#1111): a thread ran the repository's `typecheck`, which looks at the app package only, and the
 * tests, which Vitest runs without looking at types. Both passed, and the package it had changed did not build.
 * For Coding mode and for each thread that changes files. Model-facing.
 */
export const CHECKS_COVER_CHANGE_RULE =
  'The type check or build must cover the package you changed: a script at the root may look at one app only, and many test runners (Vitest, Jest with Babel, Bun) do not look at types. When in doubt, run what the pipeline (`.github/workflows`) runs for that folder.'

/**
 * Seen with a real model (#2305): asked for a small change in a chat, it changed the code, ran no test, and ended with "nothing left to do". Asked for the
 * tests it was honest about each of them. For every chat; a thread's report is held against its steps besides (`look-back/tests-seen.ts`). Model-facing.
 */
export const TESTED_OR_SAID_RULE =
  'After your last change to code, run the tests that cover it, if there are any. If you did not run them, could not, or one fails, say so in one sentence of your answer, with the reason.'
