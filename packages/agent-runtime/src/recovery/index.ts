/** After a restore from a backup (SHP-2): the Runtime notices it, and lets no action leave that may have been done already. docs/agents/restore.md */
export { type ApartOptions, isSameAddress, type Place, setApart, type SetApart, workedElsewhere, worksHere } from './apart.ts'
export { checkRestored, isWhole, type RestoredArea, type RestoredOptions } from './check.ts'
export { handOver, type HandOverOptions, type LookedOver, lookOver, type ToHandOver } from './hand-over.ts'
export { askDatabaseBefore, type AskedBefore, type Done, type DoneSince, dropDoneSince, findDoneSince, readDoneSince } from './done-since.ts'
export { BEAT_EVERY_MS, type Beat, Installation, type InstallationDeps, type OtherRuns, SILENT_AFTER_MS } from './installation.ts'
export { type Mark, markForACopy, readMark, whatMarkSays, writeMark } from './mark.ts'
export { isNotOurs, OwnObjects } from './own-objects.ts'
export { type AreaRecovery, openArea, type Opened, type OperatorsWord, Recoveries, type RecoveriesDeps, recoveryOf } from './recoveries.ts'
