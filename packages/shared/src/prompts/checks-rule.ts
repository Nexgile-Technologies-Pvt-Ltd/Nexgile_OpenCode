/**
 * Seen with Spinnaker (#1111): a thread ran the repository's `typecheck`, which looks at the app package only, and the
 * tests, which Vitest runs without looking at types. Both passed, and the package it had changed did not build.
 * For Coding mode and for each thread that changes files. Model-facing.
 */
export const CHECKS_COVER_CHANGE_RULE =
  'The type check or build must cover the package you changed: a script at the root may look at one app only, and many test runners (Vitest, Jest with Babel, Bun) do not look at types. When in doubt, run what the pipeline (`.github/workflows`) runs for that folder.'
