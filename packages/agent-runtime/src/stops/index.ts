/** The switches that stop runs, agents and tools (RTM-10). docs/agents/stops.md says what each of them does. */
export { covers, coveringStop, type RunsAround } from './covering.ts'
export { type Covered, coveredBy, goesByName, type NamesNow } from './named.ts'
export { StopKeeper, type StopKeeperOptions, type StopRound } from './keeper.ts'
export { stopIn, stoppedRunsIn, StoredStops, type StoredStopsOptions, stoppedEvent, toStop } from './stored-stops.ts'
export { liftStopIn, type NewStop, nameOf, type NoStop, type OpenStop, readName, setStopIn, type StoppedBy, StopSwitches } from './switches.ts'
export { untilContinued } from './waiting.ts'
