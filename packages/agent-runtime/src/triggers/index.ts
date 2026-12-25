/** How runs begin (RTM-7): by a person, by a program, by an event and by the clock. docs/agents/starts.md is the page. */
export { EventDoor, type EventDoorOptions, type EventFromSender, type EventResult } from './event-door.ts'
export { StartKeeper, type StartKeeperOptions, type StartRound } from './keeper.ts'
export { followRelease, triggerId } from './rows.ts'
export { nextTime } from './schedule.ts'
export { Schedules, type SchedulesOptions } from './schedules.ts'
export { LEAST_SECRET_BYTES, keyOfSecret, signatureOf } from './signature.ts'
export { Starts } from './starts.ts'
export type { EventStart, ScheduleStart, StartRefusal, StartRefused, StartRequest, StartResult, StartsOptions } from './types.ts'
