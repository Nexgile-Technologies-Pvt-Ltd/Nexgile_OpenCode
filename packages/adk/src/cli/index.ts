/** For the program of the Runtime: it runs one command of this command line with the systems that only it can call. */
export type { Call, Command, Option, Surroundings } from './command.ts'
export { mapCheckWith, type OpenedSystems, type SystemCalls } from './commands/map-check.ts'
export { databaseFrom, type NamedDatabase } from './database.ts'
export { CommandError, EXIT, wrongUse } from './exit.ts'
export { runAlone, type Streams } from './frame.ts'
