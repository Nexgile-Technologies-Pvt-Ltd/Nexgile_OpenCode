/** Tests of agents: they run a case and look at the true end state (EVL-1). docs/agents/tests.md is the guide. */
export { runnableOf } from './agent-alone.ts'
export { changesBetween, isTwin, sayChange, type Change } from './changes.ts'
export { CannotTest } from './check.ts'
export { JUDGE_ROLE, modelJudge } from './model-judge.ts'
export { runTest, type RunTestOptions } from './run-test.ts'
export { caseRunsOf, isGood, runTests, type RunTestsOptions, type TestReport } from './run-tests.ts'
export { testRelease, type ReleaseBench, type ReleaseRun, type TestReleaseOptions } from './test-release.ts'
export {
  CHECKS, type ActionChanges, type AttemptFact, type Bench, type CheckKind, type Failure, type FaultOrder, type GivenFiles, type Judge, type Look, type OpenAsk, type Room, type RunFacts, type TestResult, type TestSystem,
} from './types.ts'
