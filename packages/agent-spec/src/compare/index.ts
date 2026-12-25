/** Compares two versions of a package in a fair way (EVL-2). `docs/agents/compare-versions.md` says how to read the answer. */
export { compareVersions, COMPARE_DEFAULTS, type CaseRuns, type ComparedCase, type CompareOptions, type Comparison, type RunCounts, type RunResult, type Shares, type Verdict } from './compare.ts'
export { casesNeeded, CONFIDENCE, errorRateBelow, mcnemarExact, type CasesNeeded } from './counts.ts'
