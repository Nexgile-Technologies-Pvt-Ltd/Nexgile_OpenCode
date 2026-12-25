/** Installed releases (RTM-6): install, activate, step back, retire, and open for a run. docs/agents/releases.md is the page. */
export type { ReleaseChange, ReleaseChanges } from './changes.ts'
export { connectionsOf, modelsOf, problemsOf } from './check.ts'
export { ReleaseFolder } from './folder.ts'
export { holdRunThatGoesOn } from './held-runs.ts'
export { StoredReleases } from './releases.ts'
export type { AreaModels, TestsOfRelease, TestsReason } from './tests-of.ts'
export { LARGEST_RELEASE } from './types.ts'
export type { ActivateResult, By, ChangeRefusal, InstallRefusal, InstallResult, Missing, Refused, ReleaseProblem, ReleasesOptions, RemoveResult, RetireResult } from './types.ts'
