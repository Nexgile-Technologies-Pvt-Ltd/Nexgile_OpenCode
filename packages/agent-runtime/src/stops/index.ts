/** The switches that stop runs, agents and tools (RTM-10). docs/agents/stops.md says what each of them does. */
export { covers, coveringStop, type RunsAround } from './covering.ts'
export { type Covered, coveredBy, goesByName, type NamesNow } from './named.ts'
export { StopKeeper, type StopKeeperOptions, type StopRound } from './keeper.ts'
export { type EachWeek, type PauseWindow, type PlannedTimes, untilWords, WEEKS_OF_MONTH, type WeekOfMonth } from './planned-times.ts'
export { FURTHEST_DAYS, LONGEST_PAUSE_DAYS, type NewPlan, type NoPlan, PauseKeeper, PausePlans, type PlannedPause } from './plans.ts'
export { stopIn, stoppedRunsIn, StoredStops, type StoredStopsOptions, stoppedEvent, toStop } from './stored-stops.ts'
export { changeUntilIn, liftStopIn, type NewStop, nameOf, type NoStop, type OpenStop, readName, setStopIn, type StoppedBy, StopSwitches, untilProblem } from './switches.ts'
export { untilContinued } from './waiting.ts'
