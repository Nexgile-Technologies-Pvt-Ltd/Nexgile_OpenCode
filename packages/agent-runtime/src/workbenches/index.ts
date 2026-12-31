/** The workbenches on which agents work (TOL-4, docs/agents/workbench.md). The step itself is in `../interpreter/workbenches.ts`, the box in `../box`. */
export {
  type BeginsBench, type BenchTaker, type BenchWatcher, type FolderEntryNow, QUIET_ON_BENCH_MS, type RepositoryNow, type RunningNow, StoredWorkbenches, WORKBENCH_REFUSALS, type WorkbenchesOptions, type WorkbenchNow, type WorkbenchRefusal
} from './desk.ts'
export { type Difference, type FileDifference, StoredChanges } from './changes.ts'
export { type TestsRun, testsIn } from './tests-run.ts'
export { WorkbenchGone, workbenchTools } from './tools.ts'
export { benchRules, benchSignal, WORKBENCH_TOOLS } from './words.ts'
export { type BenchPlace, type RepositoryOfWork, workOnBench, type WorkOnBench } from './work.ts'
